import assert from 'node:assert/strict'
import { test, after, beforeEach } from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { createServer } from 'vite'

const vite = await createServer({
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
})
const moduleFor = name => vite.ssrLoadModule('/src/' + name + '.ts')
const { useLayoutStore } = await moduleFor('stores/layout')
const { useDeviceStore } = await moduleFor('stores/devices')
const { useSceneStore } = await moduleFor('stores/scenes')
const { mergeFloor } = await moduleFor('utils/layoutMerge')
const { itemCenter, itemFootprint, doorwayRoomPair } = await moduleFor('utils/geometry')
const { slabGeometry, placeTags } = await moduleFor('utils/planProjection')
const { wallPanels, surface } = await moduleFor('utils/sceneGeometry')
const { houseInput, settingsFor } = await moduleFor('utils/house')
const { copyItem, readItems, importProblem } = await moduleFor('utils/itemTransfer')
const { parseCommand } = await moduleFor('utils/voiceCommand')
const { HttpError } = await moduleFor('services/http/client')

const nativeFetch = globalThis.fetch
const previousWindow = globalThis.window
globalThis.window = globalThis
after(async () => {
  globalThis.fetch = nativeFetch
  globalThis.window = previousWindow
  await vite.close()
})

const pt = (xCm, yCm) => ({ xCm, yCm })
const rect = (left, right) => [pt(left, 0), pt(right, 0), pt(right, 600), pt(left, 600)]
const room = (id, left, right) => ({
  id, name: id, roomType: 'other', floorOffsetCm: 0, ceilingHeightCm: 280, vertices: rect(left, right),
})
const wall = (id, x) => ({
  id, start: pt(x, 0), end: pt(x, 600), heightCm: 280, thicknessCm: 12,
})
const floor = () => ({
  id: 'f', name: '一层', level: 0, revision: 1, homeRevision: 1, heightCm: 280, elevationCm: 0,
  boundary: rect(0, 800), rooms: [room('甲', 0, 400), room('乙', 400, 800)],
  walls: [wall('left', 0), wall('middle', 400), wall('right', 800)], items: [], windows: [], doorways: [],
})
const home = (level = floor()) => ({
  id: 'home', name: '家', defaultFloorHeightCm: 280, totalHeightCm: 280, revision: level.homeRevision,
  boundary: rect(0, 800), floors: [level],
})
const type = (defaultAnchorType, heightCm = 20) => ({
  id: 'template', name: '测试物品', elementKind: 'item', widthCm: 70, depthCm: 28, heightCm,
  defaultAnchorType, configSchema: { properties: [] },
})
const lamp = {
  id: 'lamp', elementKind: 'item', name: '灯', deviceId: 'd1', roomId: '甲', itemTypeId: 'lamp',
  anchorType: 'ceiling', position: { ...pt(100, 120), offsetFromCeilingCm: 10 },
  dimensions: { widthCm: 20, depthCm: 20, heightCm: 20 }, properties: {}, rotationDeg: 0,
}
const snapshot = (id, version, power) => ({
  deviceId: id, version, name: '灯', typeId: 'light', values: { power, brightness: 78 }, online: true,
})
const response = (data, status = 200) => new Response(JSON.stringify(data), { status })
let house
let store
let request
beforeEach(async () => {
  setActivePinia(createPinia())
  house = home()
  request = () => { throw new Error('存在未模拟的请求') }
  globalThis.fetch = async (path, options) => {
    if (path === '/api/home' && options.method === 'GET') return response(house)
    if (path === '/api/devices') return response({ items: house.floors[0].items.map(i => snapshot(i.deviceId, 1, false)) })
    return request(path, options.method, options.body && JSON.parse(options.body))
  }
  store = useLayoutStore()
  await store.initialize()
  assert.equal(store.floor?.id, 'f')
})

test('409 后重提同时保留他人新增设备和本地房间名', async () => {
  store.updateRoom('甲', { name: '新客厅' })
  house = home({ ...floor(), revision: 2, homeRevision: 3, items: [lamp] })
  request = () => response({ code: 'REVISION_CONFLICT' }, 409)
  assert.equal(await store.save(), false)
  assert.equal(store.conflict.collisions.length, 0)
  assert.equal(store.combineChanges(), true)
  assert.equal(store.dirty, true)
  assert.equal(store.items[0].deviceId, 'd1')
  assert.equal(store.rooms[0].name, '新客厅')
  request = (_, method, body) => {
    assert.equal(method, 'PUT')
    assert.equal(body.homeRevision, 3)
    assert.equal(body.revision, 2)
    assert.equal(body.items[0].deviceId, 'd1')
    return response({ ...floor(), ...body, revision: 3, homeRevision: 4 })
  }
  assert.equal(await store.save(), true)
  assert.equal(store.dirty, false)
  assert.equal(useDeviceStore().deviceList[0].deviceId, 'd1')
})

test('同对象冲突必须明确选择，已归档编号不可覆盖', () => {
  const base = floor()
  base.items.push(lamp)
  const local = structuredClone(base)
  const remote = structuredClone(base)
  local.rooms[0].name = '卧室'
  remote.rooms[0].name = '书房'
  local.items[0].name = '吊灯'
  remote.items = []
  const first = mergeFloor(base, local, remote)
  assert.equal(first.collisions.length, 2)
  assert.equal(first.collisions.find(c => c.key === 'items/lamp').allowLocal, false)
  const blocked = mergeFloor(base, local, remote, { 'rooms/甲': 'local', 'items/lamp': 'local' })
  assert.equal(blocked.collisions.length, 1)
  const resolved = mergeFloor(base, local, remote, { 'rooms/甲': 'local', 'items/lamp': 'remote' })
  assert.equal(resolved.collisions.length, 0)
  assert.equal(resolved.merged.rooms[0].name, '卧室')
  assert.deepEqual(resolved.merged.items, [])
})

test('保存响应不会清除在途编辑，补回设备编号且能撤销到确认版', async () => {
  let release
  let sent
  const result = new Promise(resolve => { release = resolve })
  request = (_, method, body) => { sent = body; return result }
  store.updateRoom('甲', { name: 'A1' })
  const { value: added } = store.addItem(type('ceiling'), { point: pt(200, 200) })
  const saving = store.save()
  store.updateRoom('甲', { name: 'A2' })
  store.updateItem(added.id, { name: '新灯名' })
  assert.equal(await store.setFloor('other'), false)
  assert.equal(sent.rooms[0].name, 'A1')
  house = home({ ...floor(), ...sent, items: [{ ...sent.items[0], deviceId: 'assigned' }], revision: 2, homeRevision: 2 })
  release(response(house.floors[0]))
  assert.equal(await saving, true)
  assert.equal(store.rooms[0].name, 'A2')
  assert.equal(store.items[0].name, '新灯名')
  assert.equal(store.items[0].deviceId, 'assigned')
  assert.equal(store.dirty, true)
  store.undo()
  assert.equal(store.dirty, false)
  assert.equal(store.rooms[0].name, 'A1')
  store.redo()
  assert.equal(store.dirty, true)
  assert.equal(store.rooms[0].name, 'A2')
})

test('撤销到服务器内容、改回原值和接受冲突远端项后不再误报待保存', async () => {
  store.updateRoom('甲', { name: '临时' })
  assert.equal(store.dirty, true)
  store.undo()
  assert.equal(store.dirty, false)
  store.redo()
  assert.equal(store.dirty, true)
  store.updateRoom('甲', { name: '甲' })
  assert.equal(store.dirty, false)
  store.updateRoom('甲', { name: '临时' })
  house.floors[0].rooms[0].name = '线上'
  house.floors[0].revision = 2
  house.floors[0].homeRevision = 2
  house.revision = 2
  request = () => response({ code: 'REVISION_CONFLICT' }, 409)
  assert.equal(await store.save(), false)
  assert.ok(store.combineChanges({ 'rooms/甲': 'remote' }))
  assert.equal(store.rooms[0].name, '线上')
  assert.equal(store.dirty, false)
  assert.equal(store.canUndo, false)
})

test('远端布局刷新不得覆盖本地未保存草稿', async () => {
  house = home({ ...floor(), revision: 2, homeRevision: 2, items: [lamp] })
  await store.syncHome()
  assert.equal(store.items[0].deviceId, 'd1')
  store.updateRoom('甲', { name: '保留我' })
  house = home({ ...floor(), revision: 3, homeRevision: 3 })
  await store.syncHome()
  assert.equal(store.rooms[0].name, '保留我')
  assert.equal(store.floor.revision, 2)
})

test('抬高 30 cm 后落地与吊顶都以房间为基准', () => {
  store.updateRoom('甲', { floorOffsetCm: 30, ceilingHeightCm: 250 })
  const low = store.addItem(type('floor', 240), { point: pt(150, 150) })
  assert.equal(low.value.position.zCm, 120)
  const high = store.addItem(type('ceiling', 20), { point: pt(150, 300) })
  assert.equal(high.value.position.offsetFromCeilingCm, 10)
  assert.ok(store.addItem(type('floor', 270), { point: pt(200, 200) }).error)
})

test('空调换墙更新房间；厚 12 深 28 的墙挂中心向内偏移 20 cm', () => {
  const { value } = store.addItem(type('wall'), { wall: store.walls[0], offsetCm: 120 })
  assert.equal(value.roomId, '甲')
  assert.equal(itemCenter(value, store.walls[0], store.rooms[0]).xCm, 20)
  assert.equal(store.moveItem(value.id, { offsetCm: 300, zCm: 100 }, 'right'), true)
  const moved = store.items[0]
  assert.equal(moved.roomId, '乙')
  assert.equal(itemCenter(moved, store.walls[2], store.rooms[1]).xCm, 780)
  assert.equal(Math.max(...itemFootprint(moved, store.walls[2], store.rooms[1]).map(p => p.xCm)), 794)
})

test('门洞沿全宽验证，拒绝原三个采样点之间的凹口', () => {
  const { rooms, walls } = floor()
  assert.deepEqual(doorwayRoomPair(rooms, walls[1], 300, 90), ['甲', '乙'])
  rooms[1].vertices.push(pt(400, 285), pt(430, 285), pt(430, 270), pt(400, 270))
  assert.equal(doorwayRoomPair(rooms, walls[1], 300, 90), null)
})

test('移动共用墙联动两侧顶点、关联墙和门窗挂件，一次撤销恢复', () => {
  store.addWall(pt(0, 0), pt(400, 0))
  const { value } = store.addItem(type('wall'), { wall: store.walls[1], offsetCm: 120 })
  store.addDoorway({ ...type('wall', 200), elementKind: 'doorway' }, store.walls[1], 320)
  store.updateWall('middle', { start: pt(460, 0), end: pt(460, 600) })
  assert.equal(store.rooms[0].vertices[1].xCm, 460)
  assert.equal(store.rooms[1].vertices[0].xCm, 460)
  assert.equal(store.walls[3].end.xCm, 460)
  assert.equal(store.doorways[0].wallId, 'middle')
  assert.equal(itemCenter(value, store.walls[1], store.rooms[0]).xCm, 440)
  store.undo()
  assert.equal(store.rooms[1].vertices[0].xCm, 400)
})

test('三维墙面扣掉同一位置上下分离的门窗，不遮挡拾取', () => {
  const holes = [ { offsetCm: 300, widthCm: 90, bottomCm: 0, heightCm: 200 },
    { offsetCm: 300, widthCm: 90, bottomCm: 225, heightCm: 40 } ]
  const area = wallPanels(wall('wall', 0), holes)
    .reduce((sum, b) => sum + (b.end - b.start) * (b.top - b.bottom), 0)
  assert.equal(area, 600 * 280 - 90 * 240)
})

test('凹多边形按实际轮廓铺地，绕序不影响面积，抬高只计一次', () => {
  const points = [pt(0, 0), pt(800, 0), pt(800, 600), pt(500, 600),
    pt(500, 300), pt(300, 300), pt(300, 600), pt(0, 600)]
  for (const outline of [points, [...points].reverse()]) {
    const { indices, normals, positions } = slabGeometry(outline, -.5, 30)
    let area = 0
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = indices.slice(i, i + 3).map(id => id * 3)
      if (normals[a + 1] !== 1) continue
      for (const k of [a, b, c]) assert.equal(positions[k + 1], .3)
      const x = (positions[a] + positions[b] + positions[c]) / 3
      const z = (positions[a + 2] + positions[b + 2] + positions[c + 2]) / 3
      assert.ok(!(x > 3 && x < 5 && z > 3), '凹口不应有地板')
      area += Math.abs((positions[b] - positions[a]) * (positions[c + 2] - positions[a + 2])
        - (positions[c] - positions[a]) * (positions[b + 2] - positions[a + 2])) / 2
    }
    assert.equal(area, 42)
  }
})

test('三维标注在同一投影位置就近避让，保留拾取引线与边界', () => {
  const tags = placeTags(['主灯', '壁角灯', '空调'].map(label => ({ x: 4, y: 160, label })), 350, 320)
  for (const tag of tags) {
    assert.ok(tag.x >= 30 && tag.anchorX === 4)
    assert.equal(tag.anchorY, 160)
    for (const other of tags) if (other !== tag) assert.ok(Math.abs(other.y - tag.y) >= 34)
  }
})

test('同款灯独立着色，断线状态不发光', () => {
  const on = surface(lamp, snapshot('d1', 3, true))
  const off = surface({ ...lamp, deviceId: 'd2' }, snapshot('d2', 1, false))
  assert.notEqual(on.key, off.key)
  assert.notEqual(on.color, off.color)
  assert.ok(on.glow > off.glow)
  assert.equal(surface(lamp, { ...snapshot('d1', 3, true), online: false }).glow, 0)
})

test('整屋调高按差额分摊，保留原楼层和身份，短墙不拉高', () => {
  house.floors[0].walls[0].heightCm = 180
  house.floors[0].items.push(lamp)
  const settings = settingsFor(house)
  settings.levels.push({ id: 'new', name: '二楼', heightCm: 300, inherit: true, boundary: [] })
  settings.target = 620
  const input = houseInput(house, settings)
  assert.equal(input.floors[0].walls[0].heightCm, 180)
  assert.equal(input.floors[0].walls[1].heightCm, 300)
  assert.equal(input.floors[0].rooms[0].ceilingHeightCm, 300)
  assert.equal(input.floors[0].items[0].deviceId, 'd1')
  assert.equal(input.floors[1].revision, undefined)
  assert.equal(input.floors[1].rooms.length, 0)
  settings.boundary = rect(0, 500)
  assert.throws(() => houseInput(house, settings), /超出楼层/)
})

test('导入副本更换编号、清空设备绑定并按报错编号定位行', () => {
  const source = readItems(JSON.stringify({ formatVersion: 2, items: [lamp] }))[0]
  const copy = copyItem(source)
  assert.notEqual(copy.id, source.id)
  assert.equal(copy.deviceId, null)
  const error = new HttpError(422, 'INVALID_PROPERTY', '颜色错误', { itemId: copy.id })
  assert.match(importProblem(error, [source, copy]), /第 2 件/)
  assert.throws(() => readItems('{"formatVersion":2,"items":[null]}'), /第 1 件/)
})

test('场景运行按版本更新详情，迟到的执行中不能覆盖终态', () => {
  const scenes = useSceneStore()
  const run = { id: 'run1', sceneId: 'away', createdAt: '2026-01-01', version: 2, status: 'running' }
  scenes.applyRun(run)
  assert.equal(scenes.latestRunFor('away').status, 'running')
  scenes.applyRun({ ...run, status: 'succeeded', version: 5 })
  scenes.applyRun(run)
  assert.equal(scenes.latestRunFor('away').status, 'succeeded')
})

test('中文指令按房间和能力解析，重名不默认选中，越界和多意图拒绝', () => {
  const level = floor()
  level.rooms[0].name = '客厅'
  level.rooms[1].name = '小客厅'
  const lights = ['甲', '甲', '乙'].map((roomId, i) => ({
    deviceId: String(i), roomId, floorId: 'f', typeId: 'builtin.light', name: '智能灯',
  }))
  const ac = { deviceId: 'ac', roomId: '乙', floorId: 'f', typeId: 'builtin.air_conditioner', name: '空调' }
  const types = new Map([
    ['builtin.light', { capabilities: [
      { key: 'brightness', valueType: 'number', writable: true, minimum: 0, maximum: 100 },
      { key: 'power', valueType: 'boolean', writable: true },
    ] }],
    ['builtin.air_conditioner', { capabilities: [
      { key: 'targetTemperature', valueType: 'number', writable: true, minimum: 16, maximum: 30 },
      { key: 'mode', valueType: 'enum', writable: true, options: ['cool', 'heat'] },
    ] }],
  ])
  const parse = text => parseCommand(text, [...lights, ac], [level], types)
  assert.equal(parse('请帮我打开客厅的灯').length, 2)
  assert.equal(parse('把小客厅的灯亮度调到百分之六十')[0].value, 60)
  assert.equal(parse('小客厅灯调到七成')[0].device.deviceId, '2')
  assert.equal(parse('小客厅空调设为二十六度')[0].value, 26)
  assert.equal(parse('空调切换到制冷模式')[0].value, 'cool')
  assert.throws(() => parse('灯亮度调到120%'), /超出范围/)
  assert.throws(() => parse('关闭客厅灯然后打开小客厅灯'))
  assert.throws(() => parse('不要打开灯'))
  assert.throws(() => parse('空调温度设为25%'))
  assert.throws(() => parse('空调切换到除湿模式'))
  assert.throws(() => parse('所有灯关闭'))
})

test('门锁和开门指令标记为二次确认，未授权的能力不可下发', () => {
  const level = floor()
  level.doorways.push({ id: 'door', roomIds: ['甲', '乙'] })
  const door = { typeId: 'builtin.smart-door', floorId: 'f', name: '智能门', itemId: 'door' }
  const caps = [{ key: 'locked', valueType: 'boolean', writable: true }, { key: 'open', valueType: 'boolean', writable: true }]
  const parse = text => parseCommand(text, [door], [level], new Map([[door.typeId, { capabilities: caps }]]))[0]
  assert.equal(parse('甲的智能门解锁').sensitive, true)
  assert.equal(parse('打开乙的门').sensitive, true)
  assert.equal(parse('上锁智能门').sensitive, false)
  caps[0].writable = false
  assert.throws(() => parse('解锁智能门'))
})
