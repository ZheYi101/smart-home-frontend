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
const { useSessionStore } = await moduleFor('stores/session')
const { inventoryFloors, inventoryRows, matchesRow, categoryId, categoryLabel } = await moduleFor('utils/inventory')
const { starterPlan } = await moduleFor('utils/starterPlan')
const { useDrawing } = await moduleFor('pages/PlanPage/Plan2D/useDrawing')
const { backdropTap } = await moduleFor('components/ui/AppDialog/backdrop')
const { touchViewport } = await moduleFor('pages/PlanPage/Plan2D/touchViewport')
const { delayLabel, actionSummary, sceneActionLabels, ROBOT_ACTIONS, ROBOT_TYPE_ID, robotActionLabels } = await moduleFor('components/scenes/sceneLabels')
const { useSceneControls } = await moduleFor('components/scenes/useSceneControls')
const { useLayoutStore } = await moduleFor('stores/layout')
const { useDeviceStore } = await moduleFor('stores/devices')
const { useSceneStore } = await moduleFor('stores/scenes')
const { mergeFloor } = await moduleFor('utils/layoutMerge')
const { itemCenter, itemFootprint, doorwayRoomPair, wallRoomForSide } = await moduleFor('utils/geometry')
const { slabGeometry, placeTags } = await moduleFor('utils/planProjection')
const { renderCadence } = await moduleFor('components/layout/Plan3D/renderCadence')
const { placeControls, visibleAnchor, sliderValue, interlock, CARD_WIDTH, framingOffset, controlRows } = await moduleFor('utils/sceneControls')
const { acceptsReading, isStale, presetSample, ruleError, duration } = await moduleFor('utils/roomEnvironment')
const { missingAwayDevices, awayTarget } = await moduleFor('utils/awayActions')
const { editableSchema, propertyKind, propertyOptions, propertyProblem } = await moduleFor('utils/templateProperties')
const { placementHints } = await moduleFor('utils/layoutHints')
const { needsConfirmation, deviceSummary, valueLabel } = await moduleFor('utils/deviceDisplay')
const { wallPanels, surface, doorPose, slidingPanels, pleats } = await moduleFor('utils/sceneGeometry')
const { copyDraft, houseInput, settingsFor, moveLevel, renumber } = await moduleFor('utils/house')
const { copyItem, readItems, importProblem } = await moduleFor('utils/itemTransfer')
const { parseCommand } = await moduleFor('utils/voiceCommand')
const { HttpError } = await moduleFor('services/http/client')
const { drawingSnap, missingWallParts, pointIssue, rectangle, roomIssue, roomsOverlap, wallIssue } = await moduleFor('utils/drawing')
const { detectClosedRooms, filterNewRooms } = await moduleFor('utils/roomDetection')
const { itemValid } = await moduleFor('utils/roomGeometry')
const { mergeWalls } = await moduleFor('utils/wallMerge')
const { openingFromDrag, openingFromResize, MIN_OPENING_WIDTH_CM } = await moduleFor('utils/openings')
const { polygonArea } = await moduleFor('utils/geometry')
const { levelsOf, locationLabel, sceneFrame, insideNormal } = await moduleFor('utils/panorama')
const { TRAIL_LIMIT, ROBOT_STATUS_TEXT } = await moduleFor('types/robot')
const {
  mergeRobotState, atDock, robotActions, actionHint, scopeLabel, toggleRoom, scopeIsEmpty, taskActive, areaM2, formatDuration,
  polylinePoints, zoneFromPoints, zoneLabel,
} = await moduleFor('utils/robotOverlay')
const { trailRibbon } = await moduleFor('utils/trailRibbon')

const { cornersIssue, rectifyPixels } = await moduleFor('utils/vision/perspective')
const { detectLinePlan } = await moduleFor('utils/vision/linePlan')
const { freeFrames, suggestPhotoRoom, turnFurniture } = await moduleFor('utils/vision/photoRoom')
const { matchRooms, matchType, retargetRoom } = await moduleFor('utils/vision/matching')
const { buildProposal } = await moduleFor('utils/vision/proposal')
const { savePreferences, clearVisionKey, readPreferences, hasKey } = await moduleFor('services/vision/index')
const { bindAccount } = await moduleFor('services/http/client')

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

test('场景按步骤快照标明延时，立即执行与旧记录不显示假等待', () => {
  for (const value of [undefined, null, 0, -1, NaN, '5000']) assert.equal(delayLabel(value), '')
  assert.equal(delayLabel(200), '延时 200 毫秒')
  assert.equal(delayLabel(1500), '延时 1.5 秒')
  assert.equal(delayLabel(5000), '延时 5 秒')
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
  assert.equal(store.home.revision, 3)
  assert.equal(store.floors[0].rooms[0].name, '甲')
  assert.equal(store.floors[0].items.length, 0)
  assert.equal(await store.setFloor('other'), false)
  assert.equal(store.items[0].deviceId, 'd1')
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

test('全景小圆点按投影错开，保留原始锚点，邻近但不重叠的设备留在原位', () => {
  const targets = ['台灯', '吊灯', '窗帘', '空调', '壁灯'].map(label => ({ x: 190, y: 170, label }))
  const tags = placeTags([...targets, { x: 290, y: 170, label: '洗衣机' }], 390, 360, true)
  for (const tag of tags.slice(0, 5)) {
    assert.deepEqual([tag.anchorX, tag.anchorY], [190, 170])
    assert.ok(Math.hypot(tag.x - 190, tag.y - 170) <= 35)
    for (const other of tags) if (other !== tag) assert.ok(Math.hypot(tag.x - other.x, tag.y - other.y) >= 30)
  }
  assert.deepEqual([tags.at(-1).x, tags.at(-1).y], [290, 170])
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

test('中文指令控制扫地机器人，设备名、房间与整层说法均可解析', () => {
  const level = floor()
  level.rooms[0].name = '客厅'
  level.rooms[1].name = '卧室'
  const robot = { deviceId: 'r1', roomId: '乙', floorId: 'f', typeId: 'builtin.robot_vacuum', name: '扫地机器人' }
  const light = { deviceId: 'l1', roomId: '甲', floorId: 'f', typeId: 'builtin.light', name: '智能灯' }
  const types = new Map([['builtin.light', { capabilities: [{ key: 'power', valueType: 'boolean', writable: true }] }]])
  const parse = text => parseCommand(text, [robot, light], [level], types)
  const start = parse('扫地机器人开始打扫')[0]
  assert.equal(start.key, 'robot')
  assert.equal(start.value, 'start')
  assert.deepEqual(start.scope, { roomIds: [] })
  assert.equal(start.sensitive, false)
  assert.equal(start.description, '开始清扫（整层）')
  assert.equal(parse('开始打扫扫地机器人')[0].value, 'start')
  assert.equal(parse('扫地机器人回充')[0].value, 'dock')
  assert.equal(parse('扫地机器人回充')[0].description, '返回充电座')
  assert.equal(parse('扫地机暂停')[0].value, 'pause')
  const bedroom = parse('打扫卧室')[0]
  assert.equal(bedroom.device.deviceId, 'r1')
  assert.equal(bedroom.value, 'start')
  assert.deepEqual(bedroom.scope, { roomIds: ['乙'] })
  assert.equal(bedroom.location, '一层 · 卧室')
  assert.equal(parse('扫一下卧室')[0].scope.roomIds[0], '乙')
  // 点了名再说房间：范围是这间房，机器人就是点到的那台。
  const named = parse('扫地机器人打扫卧室')[0]
  assert.equal(named.device.deviceId, 'r1')
  assert.equal(named.value, 'start')
  assert.deepEqual(named.scope, { roomIds: ['乙'] })
  assert.equal(named.description, '开始清扫（卧室）')
  assert.equal(parse('扫地机扫一下卧室')[0].scope.roomIds[0], '乙')
  const whole = parse('开始打扫')[0]
  assert.equal(whole.value, 'start')
  assert.deepEqual(whole.scope, { roomIds: [] })
  assert.equal(parse('暂停清扫')[0].value, 'pause')
  assert.equal(parse('继续打扫')[0].value, 'resume')
  assert.equal(parse('回去充电')[0].value, 'dock')
  const upstairs = { ...floor(), id: 'g', name: '二层', rooms: [room('丙', 0, 800)] }
  upstairs.rooms[0].name = '书房'
  assert.throws(() => parseCommand('打扫书房', [robot], [level, upstairs], types), /这个楼层没有扫地机器人/)
  assert.throws(() => parseCommand('扫地机器人打扫书房', [robot], [level, upstairs], types), /这个楼层没有扫地机器人/)
  assert.throws(() => parseCommand('打扫卧室', [robot, { ...robot, deviceId: 'r2' }], [level], types), /这个楼层有多台扫地机器人/)
  assert.throws(() => parseCommand('开始打扫', [light], [level], types), /家里没有扫地机器人/)
  assert.throws(() => parseCommand('开始打扫', [robot, { ...robot, deviceId: 'r2' }], [level], types), /有多台扫地机器人/)
  assert.throws(() => parse('打扫厨房'), /没有找到叫“厨房”的房间/)
  assert.throws(() => parse('扫地机器人打扫厨房'), /没有找到叫“厨房”的房间/)
  assert.equal(parse('打开客厅灯')[0].key, 'power')
  assert.equal(parse('打开客厅灯')[0].value, true)
  assert.equal(parse('打开客厅灯')[0].device.deviceId, 'l1')
})


function emptyFloor() {
  house = home({ ...floor(), walls: [], rooms: [] })
  return store.reload()
}

test('拖出相邻矩形自动复用共墙，各房间与新增墙体一次撤销', async () => {
  await emptyFloor()
  store.addRoom(rect(0, 400), '客厅', true)
  const ids = store.walls.map(w => w.id)
  store.addRoom(rect(400, 800).reverse(), '卧室', true)
  assert.equal(store.walls.length, 7)
  assert.equal(store.detectRooms().added, 0)
  assert.equal(store.rooms.length, 2)
  store.undo()
  assert.deepEqual(store.walls.map(w => w.id), ids)
  assert.equal(store.rooms.length, 1)
  store.redo()
  assert.equal(store.walls.length, 7)
  assert.equal(store.addRoom(rect(400, 800), '重叠', true), null)
  assert.equal(store.walls.length, 7)
})

test('局部共墙只补空段，反向重复、零长度与穿出凹形楼层的墙被拒绝', () => {
  const middle = { ...wall('p', 100), start: pt(100, 300), end: pt(100, 150) }
  assert.deepEqual(missingWallParts(pt(100, 0), pt(100, 600), [middle]),
    [{ start: pt(100, 0), end: pt(100, 150) }, { start: pt(100, 300), end: pt(100, 600) }])
  assert.match(wallIssue(middle.end, middle.start, rect(0, 800), [middle]), /已有/)
  assert.match(wallIssue(middle.end, middle.end, rect(0, 800), []), /10 cm/)
  const concave = [pt(0, 0), pt(800, 0), pt(800, 600), pt(600, 600), pt(600, 300), pt(400, 300), pt(400, 600), pt(0, 600)]
  assert.match(wallIssue(pt(100, 500), pt(700, 500), concave, []), /轮廓/)
  assert.match(pointIssue([pt(100, 500)], pt(700, 500), concave), /穿出/)
})

test('楼层边界、起点、水平约束和非网格墙中点均可吸附', () => {
  const opts = { walls: [wall('off', 305)], rooms: [], boundary: rect(0, 800), tolerance: 12, grid: true }
  assert.deepEqual(drawingSnap(pt(300, 211), opts).point, pt(305, 220))
  assert.deepEqual(drawingSnap(pt(199, -3), opts).point, pt(200, 0))
  assert.deepEqual(drawingSnap(pt(108, 129), { ...opts, first: pt(104, 134) }).point, pt(104, 134))
  assert.deepEqual(drawingSnap(pt(448, 341), { ...opts, origin: pt(200, 303), lockAxis: true }).point, pt(440, 303))
  assert.deepEqual(drawingSnap(pt(298, 211), { ...opts, free: true }).point, pt(298, 211))
})

test('点绘防止自交、轮廓重叠与顶点重复，允许同边和凹口内独立房间', () => {
  const around = [pt(0, 0), pt(700, 0), pt(700, 600), pt(580, 600), pt(580, 90), pt(120, 90), pt(120, 600), pt(0, 600)]
  const inside = rectangle(pt(120, 90), pt(580, 600))
  assert.equal(roomsOverlap(around, inside), false)
  assert.equal(filterNewRooms([inside, around], []).length, 2)
  assert.equal(roomsOverlap(around, rect(100, 130)), true)
  assert.equal(roomsOverlap(inside, [...inside].reverse()), true)
  assert.equal(roomsOverlap(rect(40, 200), rect(180, 350)), true)
  assert.equal(roomsOverlap(rect(40, 200), rect(200, 350)), false)
  const path = [pt(0, 0), pt(200, 200), pt(200, 0)]
  assert.match(pointIssue(path, pt(0, 200), rect(0, 800)), /相交/)
  assert.match(pointIssue(path, pt(200, 0), rect(0, 800)), /已经/)
  assert.match(roomIssue([...path, pt(0, 200)], rect(0, 800), []), /交叉/)
  assert.match(roomIssue(rect(398, 500), rect(0, 800), [floor().rooms[0]]), /甲/)
})

test('外墙和十字隔墙识别四室，悬空支线不丢面，重复识别无副作用', async () => {
  await emptyFloor()
  assert.equal(store.addOuterWalls(), 4)
  assert.equal(store.addOuterWalls(), 0)
  store.addWall(pt(400, 600), pt(400, 0))
  store.addWall(pt(800, 300), pt(0, 300))
  store.addWall(pt(120, 120), pt(120, 300))
  const faces = detectClosedRooms([...store.walls].reverse())
  assert.equal(faces.length, 4)
  assert.equal(faces.reduce((total, p) => total + polygonArea(p), 0), 480000)
  assert.equal(store.detectRooms().added, 4)
  assert.equal(store.detectRooms().added, 0)
  store.undo()
  assert.equal(store.rooms.length, 0)
  assert.equal(store.walls.length, 7)
})

test('隔墙分间保留大房间编号并调整物品归属，穿过家具时保留原房间', async () => {
  await emptyFloor()
  const original = store.addRoom(rect(0, 800), '起居室', true)
  const item = store.addItem(type('floor'), { point: pt(690, 250) }).value
  store.addWall(pt(500, 0), pt(500, 600))
  const split = store.detectRooms()
  assert.deepEqual(split.divided, ['起居室'])
  assert.equal(store.rooms[0].id, original.id)
  assert.equal(store.rooms[1].id, store.items[0].roomId)
  assert.equal(store.items[0].id, item.id)
  store.undo()
  assert.equal(store.items[0].roomId, original.id)
  store.undo()
  store.addWall(pt(690, 0), pt(690, 600))
  const blocked = store.detectRooms()
  assert.equal(blocked.added, 0)
  assert.match(blocked.blocked[0], /测试物品/)
  assert.equal(store.rooms.length, 1)
  assert.equal(store.items[0].roomId, original.id)
})

test('多层新建直接进入新楼层，保留底层和各层真实标高', async () => {
  const settings = settingsFor(house)
  settings.levels.push({ id: 'upper', name: '阁楼', heightCm: 250, inherit: true, boundary: [] })
  const input = houseInput(house, settings)
  request = (path, method, body) => {
    assert.equal(path, '/api/home')
    assert.equal(method, 'PUT')
    house = { ...house, revision: 2, floors: body.floors.map((f, i) => ({
      ...f, level: i, elevationCm: i ? 280 : 0, revision: i ? 0 : 2, homeRevision: 2,
    })) }
    return response(house)
  }
  await store.updateHouse(input, 'upper')
  assert.equal(store.floor.id, 'upper')
  assert.equal(store.floor.elevationCm, 280)
  assert.equal(store.floorHeightCm, 250)
  assert.equal(store.rooms.length, 0)
  assert.equal(await store.setFloor('f'), true)
  assert.equal(store.rooms.length, 2)
})

test('拖动房间顶点同步相邻墙角，拒绝越界和交叉，丁字端点沿长墙滑动', async () => {
  await emptyFloor()
  store.addRoom(rect(0, 400), '客厅', true)
  store.addRoom(rect(400, 800), '卧室', true)
  store.beginGesture()
  store.moveVertex(pt(400, 0), pt(500, 0))
  assert.deepEqual(store.rooms[0].vertices[1], pt(500, 0))
  assert.deepEqual(store.rooms[1].vertices[0], pt(500, 0))
  assert.equal(store.walls.filter(w => w.start.xCm === 500 || w.end.xCm === 500).length, 3)
  store.moveVertex(pt(500, 0), pt(500, -100))
  assert.equal(store.rooms[0].vertices[1].yCm, 0)
  assert.match(store.error, /超出/)
  store.endGesture()
  store.undo()
  assert.deepEqual(store.rooms[0].vertices[1], pt(400, 0))
  store.addWall(pt(400, 250), pt(800, 250))
  store.detectRooms()
  assert.equal(store.rooms[2].name, '房间 3')
  store.moveVertex(pt(400, 250), pt(500, 260))
  assert.deepEqual(store.walls.at(-1).start, pt(400, 260))
})

test('全屋使用每层真实标高，分层间距只改变预览，俯视切回单层不叠影', () => {
  const lower = floor()
  const upper = { ...floor(), id: 'attic', level: 1, elevationCm: 280, name: '阁楼',
    rooms: [room('书房', 0, 600)], items: [lamp] }
  const snapshot = JSON.stringify([lower, upper])
  const combined = levelsOf([lower, upper], false)
  const apart = levelsOf([lower, upper], true)
  assert.deepEqual(combined.map(layer => layer.lift), [0, 280])
  assert.ok(apart[1].lift > combined[1].lift)
  assert.equal(levelsOf([upper], true)[0].lift, 0)
  assert.equal(locationLabel([lower, upper], { floorId: 'attic', roomId: '书房' }), '阁楼 · 书房')
  assert.equal(sceneFrame(apart, 1340, 640, false, true).x, 4)
  assert.ok(sceneFrame(apart, 320, 640, false, true).radius > sceneFrame(apart, 1340, 640, false, true).radius)
  assert.equal(JSON.stringify([lower, upper]), snapshot)
})

test('初次进入不写库，成员不能建家，管理员选择两层参考户型后仍须保存', async () => {
  setActivePinia(createPinia())
  const layout = useLayoutStore()
  const session = useSessionStore()
  const calls = []
  globalThis.fetch = async (path, options) => {
    assert.equal(path, '/api/home')
    calls.push(options.method)
    if (options.method === 'GET') return response({}, 404)
    assert.equal(JSON.parse(options.body).floorCount, 2)
    const empty = { ...floor(), rooms: [], walls: [] }
    return response({ ...home(empty), floors: [empty, { ...empty, id: 'second', level: 1 }] })
  }
  await layout.initialize()
  assert.equal(layout.status, 'empty')
  session.user = { role: 'member' }
  assert.equal(await layout.provision({}), false)
  assert.deepEqual(calls, ['GET'])
  session.user = { role: 'admin' }
  const starter = starterPlan()
  assert.equal(await layout.provision({ floorCount: 2 }, starter), true)
  assert.deepEqual(calls, ['GET', 'POST'])
  assert.equal(layout.floors.length, 2)
  assert.equal(layout.floors[0].rooms.length, 0)
  assert.equal(layout.floors[1].rooms.length, 0)
  assert.equal(layout.rooms.length, 3)
  assert.ok(layout.items.every(i => !i.deviceId))
  assert.equal(layout.dirty, true)
  layout.undo()
  assert.equal(layout.rooms.length, 0)
  assert.equal(layout.dirty, false)
})

test('另一位管理员已创建的房屋不套用参考户型', async () => {
  setActivePinia(createPinia())
  const layout = useLayoutStore()
  useSessionStore().user = { role: 'admin' }
  let created = false
  globalThis.fetch = async (_, options) => {
    if (options.method === 'POST') { created = true; return response({}, 409) }
    return created ? response(home()) : response({}, 404)
  }
  await layout.initialize()
  assert.equal(await layout.provision({}, starterPlan()), true)
  assert.equal(layout.dirty, false)
  assert.equal(layout.rooms[0].name, '甲')
})

test('首页与场景管理共用无人确认，动作更新、停用和正在执行均不重复下发', () => {
  const scenes = useSceneStore()
  const controls = useSceneControls()
  const sent = []
  scenes.execute = async (id, context) => { sent.push({ id, context }); return { id: 'run' } }
  const away = { id: 'a', name: '离家', enabled: true, conditions: { requireConfirmedEmpty: true },
    actions: [{ deviceId: 'lamp' }], updatedAt: 'now', kind: 'away' }
  scenes.scenes = [away]
  controls.requestRun(away)
  assert.equal(controls.awaitingConfirmation.value.id, 'a')
  assert.equal(sent.length, 0)
  scenes.scenes = [{ ...away, actions: [{ deviceId: 'new' }] }]
  controls.confirmEmpty()
  assert.equal(sent.length, 0)
  assert.match(controls.notice.value, /已更新/)
  controls.requestRun({ ...away, enabled: false })
  controls.requestRun({ ...away, actions: [] })
  scenes.running = { a: true }
  controls.requestRun(away)
  assert.equal(controls.awaitingConfirmation.value, null)
  scenes.running = {}
  controls.requestRun(scenes.scenes[0])
  controls.confirmEmpty()
  controls.confirmEmpty()
  assert.deepEqual(sent, [{ id: 'a', context: { confirmedEmpty: true } }])
})

test('全屋清单按所属楼层列出，门只占一行且可从两侧房间、设备类型和模板查找', () => {
  const lower = starterPlan()
  const other = { ...floor(), id: 'upper', name: '楼上', items: [{ ...lamp, roomId: '甲' }] }
  const types = new Map([['builtin.smart-door', { name: '主卧门型', category: 'opening', deviceTypeId: 'smart' }]])
  const data = inventoryRows([lower, other], types)
  const query = {
    floor: 'preview', room: 'living', kind: '', category: '门窗', type: 'builtin.smart-door',
    deviceType: 'smart', keyword: '主卧门型', devices: true,
  }
  const doors = data.filter(row => matchesRow(row, query))
  assert.equal(doors.length, 1)
  assert.equal(doors[0].room, '客厅 / 卧室')
  assert.equal(matchesRow(doors[0], { ...query, room: 'bedroom' }), true)
  assert.equal(matchesRow(doors[0], { ...query, floor: 'upper' }), false)
  assert.equal(data.at(-1).floorName, '楼上')
  assert.equal(data.at(-1).deviceId, 'd1')
})

test('清单只合入当前编辑楼层草稿，控制设备与三维首页保持已保存位置', () => {
  const lower = floor()
  const upper = { ...floor(), id: 'upper', name: '二层' }
  const draft = { rooms: lower.rooms, walls: lower.walls, windows: [], doorways: [], items: [lamp] }
  const projected = inventoryFloors([lower, upper], lower, draft)
  assert.equal(projected[0].items.length, 1)
  assert.equal(projected[1], upper)
  assert.equal(lower.items.length, 0)
  assert.equal(inventoryFloors([lower, upper], lower, null)[0], lower)
})

function pointerDrawing(tool, withWalls = true, autoRooms = true) {
  let now = 100
  const status = []
  const draw = useDrawing({ tool, withWalls, snapEnabled: true, autoRooms }, () => 1, msg => status.push(msg), () => {})
  function gesture(a, b = a, key = {}) {
    const pointer = (at, type) => ({ pointerId: 1, isPrimary: true, clientX: at.xCm, clientY: at.yCm,
      timeStamp: now += 50, type, ...key })
    draw.begin(pointer(a, 'pointerdown'), a)
    draw.move(pointer(b, 'pointermove'), b)
    draw.release(pointer(b, 'pointerup'), b)
  }
  return { draw, status, gesture }
}

test('连续拖两道平行墙不串线，连续点击才续接，混合拖动独立撤销', async () => {
  house = home({ ...floor(), rooms: [], walls: [] })
  await store.initialize(true)
  store.addOuterWalls()
  const { gesture, draw } = pointerDrawing('wall')
  gesture(pt(240, 0), pt(240, 600))
  gesture(pt(560, 0), pt(560, 600))
  assert.deepEqual(store.walls.slice(4).map(({ start, end }) => [start, end]), [
    [pt(240, 0), pt(240, 600)], [pt(560, 0), pt(560, 600)],
  ])
  assert.equal(draw.path.value.length, 0)
  gesture(pt(560, 600), pt(560, 0))
  assert.match(draw.warning.value, /已有墙/)
  assert.equal(store.walls.length, 6)
  gesture(pt(0, 200))
  gesture(pt(240, 200))
  gesture(pt(560, 200))
  assert.equal(draw.path.value.length, 3)
  gesture(pt(0, 400), pt(800, 400))
  assert.equal(draw.path.value.length, 0)
  assert.deepEqual(store.walls.at(-1).start, pt(0, 400))
  store.undo()
  assert.equal(store.walls.length, 8)
  assert.deepEqual(store.walls.at(-1).end, pt(560, 200))
})

test('拖房、重复闭合与退点不误开下一间，自交和越界不添加墙体', async () => {
  house = home({ ...floor(), rooms: [], walls: [] })
  await store.initialize(true)
  const { gesture, draw } = pointerDrawing('room')
  gesture(pt(0, 0), pt(400, 600))
  gesture(pt(80, 80), pt(600, 240))
  assert.match(draw.warning.value, /重叠/)
  assert.equal(store.walls.length, 4)
  gesture(pt(400, 0))
  gesture(pt(800, 600))
  gesture(pt(800, 0))
  gesture(pt(400, 600))
  assert.match(draw.warning.value, /相交/)
  assert.equal(draw.path.value.length, 3)
  draw.back()
  draw.back()
  gesture(pt(840, 0))
  assert.match(draw.warning.value, /轮廓/)
  gesture(pt(800, 0))
  gesture(pt(800, 600))
  assert.match(draw.measure.value, /上段 600 cm/)
  gesture(pt(400, 600))
  gesture(pt(400, 0))
  gesture(pt(400, 0))
  assert.equal(draw.path.value.length, 0)
  assert.equal(store.rooms.length, 2)
  assert.equal(store.walls.length, 7)
})

test('外墙随视角升降，反向画墙的室内方向相同，共墙始终能看清两侧房间', () => {
  const level = floor()
  const [left, middle, right] = level.walls
  assert.equal(insideNormal(level, left).x, 1)
  assert.equal(insideNormal(level, right).x, -1)
  assert.equal(insideNormal(level, { ...right, start: right.end, end: right.start }).x, -1)
  assert.equal(insideNormal(level, middle), null)
})

const imageFrame = { xCm: 0, yCm: 0, widthCm: 800, depthCm: 600 }
const emptyPlan = () => ({ walls: [], rooms: [], doorways: [], windows: [], items: [] })
const detectedRoom = () => ({
  name: '客厅', roomType: 'living', confidence: .9,
  outline: [[0, 0], [1000, 0], [1000, 1000], [0, 1000]],
  furniture: [{ name: '沙发', center: [500, 500], kind: 'sofa', rotation: 0, confidence: .9 }],
})
const couch = { ...type('floor', 80), id: 'builtin.sofa', widthCm: 160, depthCm: 80, name: '基础沙发' }
const air = { ...type('wall'), id: 'builtin.air-conditioner', deviceTypeId: 'builtin.ac', name: '空调' }

function scanDrawing() {
  const data = new Uint8ClampedArray(440 * 340 * 4).fill(255)
  const stroke = (left, top, right, bottom) => {
    for (let y = top - 2; y <= bottom + 2; y++)
      for (let x = left - 2; x <= right + 2; x++) data.fill(20, (y * 440 + x) * 4, (y * 440 + x) * 4 + 3)
  }
  for (const x of [20, 220, 420]) stroke(x, 20, x, 320)
  for (const y of [20, 320]) stroke(20, y, 420, y)
  stroke(220, 170, 310, 170)
  stroke(324, 170, 420, 170)
  return { data, width: 440, height: 340 }
}

function tiltedPaper() {
  const width = 681, height = 521
  const data = new Uint8ClampedArray(width * height * 4)
  // 梯形纸张近边宽 600，远边宽 500。用参数方程生成试纸，独立于校正算法。
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const v = (y - 60) / 400
    const paperX = .5 + (x - 340) / (500 + 100 * v)
    const paperY = 1.2 * v / (1 + .2 * v)
    const onPaper = Math.min(paperX, paperY) >= 0 && Math.max(paperX, paperY) <= 1
    const line = (a, b) => Math.abs(a - b) <= .008
    const ink = paperX >= .052 && paperX <= .948 && paperY >= .052 && paperY <= .948 && (
      line(paperX, .06) || line(paperX, .94) || line(paperX, .5) ||
      line(paperY, .06) || line(paperY, .94) || (paperX >= .5 && line(paperY, .5)))
    const index = (y * width + x) * 4
    data.fill(ink ? 20 : onPaper ? 255 : 168, index, index + 3)
    data[index + 3] = 255
  }
  return { width, height, data }
}

test('校正倾斜纸张后找回三间房的面积比例，拒绝交叉或退化的角点', () => {
  const paper = tiltedPaper()
  const quad = [{ x: 90, y: 60 }, { x: 590, y: 60 }, { x: 640, y: 460 }, { x: 40, y: 460 }]
  const corrected = rectifyPixels(paper, quad)
  const { result } = detectLinePlan(corrected)
  assert.equal(result.rooms.length, 3)
  const reviews = matchRooms(result, emptyPlan(), [], imageFrame, 'floorplan')
  const proposed = buildProposal(emptyPlan(), rect(0, 800), 280, reviews, imageFrame, [], true)
  assert.equal(proposed.valid, true)
  const areas = proposed.next.rooms.map(r => Math.round(polygonArea(r.vertices) / 10000)).sort((a, b) => b - a)
  assert.deepEqual(areas, [24, 12, 12])
  assert.match(cornersIssue([quad[0], quad[2], quad[1], quad[3]], paper.width, paper.height), /交叉/)
  assert.throws(() => rectifyPixels(paper, [quad[0], quad[0], quad[2], quad[3]]), /太小/)
  assert.throws(() => rectifyPixels(paper, [{ x: -1, y: 0 }, ...quad.slice(1)]), /图片内/)
})

test('从对比线图检测相邻空间、补齐小断口、去白边并共用墙线', () => {
  const { result, crop } = detectLinePlan(scanDrawing())
  assert.equal(result.rooms.length, 3)
  assert.ok(Math.abs(crop.left - 20 / 440) < 1e-6)
  const plan = emptyPlan()
  const review = matchRooms(result, plan, [], imageFrame, 'floorplan')
  const proposed = buildProposal(plan, rect(0, 800), 280, review, imageFrame, [], true)
  assert.equal(proposed.valid, true)
  assert.equal(proposed.newRooms, 3)
  assert.deepEqual(proposed.next.rooms.map(r => Math.round(polygonArea(r.vertices))), [240000, 120000, 120000])
  const length = proposed.next.walls.reduce((n, w) => n + Math.hypot(w.start.xCm - w.end.xCm, w.start.yCm - w.end.yCm), 0)
  assert.equal(Math.round(length), 3800)
  assert.deepEqual(plan, emptyPlan())
  const blank = scanDrawing()
  blank.data.fill(255)
  assert.throws(() => detectLinePlan(blank), /没有找到闭合房间/)
})

test('照片按用途匹配已有房间并保留墙体、房名、原物品和设备标识', () => {
  const plan = floor()
  plan.rooms[0].roomType = 'living'
  plan.items.push(lamp)
  const review = matchRooms({ rooms: [detectedRoom()] }, plan, [couch], imageFrame, 'photo')
  assert.equal(review[0].targetId, '甲')
  const proposed = buildProposal(plan, plan.boundary, 280, review, imageFrame, [couch], true)
  assert.equal(proposed.valid, true)
  assert.equal(proposed.newRooms, 0)
  assert.equal(proposed.newItems, 1)
  assert.deepEqual(proposed.next.rooms, plan.rooms)
  assert.deepEqual(proposed.next.walls, plan.walls)
  assert.equal(proposed.next.items[0].deviceId, 'd1')
  assert.equal(proposed.next.items[1].itemTypeId, 'builtin.sofa')
  assert.equal(proposed.next.items[1].roomId, '甲')
  assert.equal(proposed.next.items[1].deviceId, null)
  const again = matchRooms({ rooms: [detectedRoom()] }, proposed.next, [couch], imageFrame, 'photo')
  assert.equal(again[0].furniture[0].enabled, false)
})

test('连续拍照避开已有房间与凹口，保留手调尺寸，没有空地时拒绝覆盖', () => {
  const { boundary, rooms } = floor()
  const target = suggestPhotoRoom(boundary, [rooms[0]])
  assert.deepEqual(target, { xCm: 400, yCm: 0, widthCm: 400, depthCm: 300 })
  const available = freeFrames(boundary, [rooms[0]], 350, 270)
  assert.equal(available.length, 4)
  assert.ok(available.every(f => f.xCm >= 400 && f.widthCm === 350 && f.depthCm === 270))
  assert.deepEqual(freeFrames(boundary, rooms, 400, 300), [])
  assert.deepEqual(freeFrames(boundary, [], '', 300), [])
  const corner = [pt(0, 300), pt(400, 300), pt(400, 0), pt(800, 0), pt(800, 600), pt(0, 600)]
  assert.deepEqual(suggestPhotoRoom(corner, []), target)
  const plan = { ...floor(), rooms: [rooms[0]] }
  const match = matchRooms({ rooms: [detectedRoom()] }, plan, [couch], target, 'photo')
  const proposed = buildProposal(plan, boundary, 280, match, target, [couch], true)
  assert.equal(proposed.valid, true)
  assert.equal(proposed.newRooms, 1)
  assert.equal(proposed.next.walls.length - plan.walls.length, 2)
})

test('识图候选能改朝向，换房恢复原先因重复而跳过的家具，保留手动取消并重新确认智能物品', () => {
  const plan = floor()
  plan.items.push({ roomId: '甲', itemTypeId: couch.id })
  const seen = detectedRoom()
  seen.furniture.push({ ...seen.furniture[0], name: '空调', kind: 'ac', center: [200, 100] })
  const reviews = matchRooms({ rooms: [seen] }, plan, [couch, air], imageFrame, 'photo', '甲')
  const [sofaItem, device] = reviews[0].furniture
  assert.equal(sofaItem.enabled, false)
  device.enabled = true
  turnFurniture(reviews)
  assert.equal(sofaItem.rotation, 90)
  assert.deepEqual(device.center, [900, 200])
  for (let i = 0; i < 3; i++) turnFurniture(reviews)
  assert.equal(sofaItem.rotation, 0)
  assert.deepEqual(device.center, [200, 100])
  retargetRoom(reviews[0], '', plan, [couch, air])
  assert.equal(sofaItem.enabled, true)
  assert.equal(device.enabled, false)
  sofaItem.excluded = true
  retargetRoom(reviews[0], '乙', plan, [couch, air])
  assert.equal(sofaItem.enabled, false)
})

test('模板尺寸、设备确认和重叠保护决定识图草稿能否应用', () => {
  const candidate = detectedRoom()
  candidate.furniture.push({ ...candidate.furniture[0] }, { name: '空调', kind: 'ac', center: [100, 0], confidence: .9, rotation: 0 })
  const plan = emptyPlan()
  const review = matchRooms({ rooms: [candidate] }, plan, [couch, air], imageFrame, 'floorplan')
  const ac = review[0].furniture[2]
  assert.equal(ac.enabled, false)
  assert.equal(ac.typeId, air.id)
  ac.enabled = true
  const proposed = buildProposal(plan, rect(0, 800), 280, review, imageFrame, [couch, air], true)
  assert.equal(proposed.newItems, 3)
  assert.equal(proposed.valid, true)
  assert.ok(proposed.next.items[2].wallId)
  assert.notDeepEqual(proposed.next.items[0].position, proposed.next.items[1].position)
  const tooSmall = buildProposal(plan, rect(0, 800), 280, review, { ...imageFrame, widthCm: 110 }, [couch, air], true)
  assert.equal(tooSmall.valid, false)
  assert.match(tooSmall.checks[0].items[0], /位置/)
  const collision = buildProposal(floor(), rect(0, 800), 280, review, imageFrame, [couch, air], true)
  assert.equal(collision.valid, false)
  assert.match(collision.checks[0].error, /重叠/)
  assert.equal(matchType({ name: '其他', kind: 'other' }, [air, couch]), undefined)
})

test('识图只能一次加入当前草稿，可整批撤销，之前打开的预览不能覆盖新草稿', () => {
  useSessionStore().user = { id: 'test', role: 'admin' }
  const old = store.draft
  const review = matchRooms({ rooms: [detectedRoom()] }, old, [couch], imageFrame, 'photo', '乙')
  const proposed = buildProposal(old, store.boundary, 280, review, imageFrame, [couch], true)
  assert.equal(store.acceptRecognition(old, proposed.next), true)
  assert.equal(store.items[0].roomId, '乙')
  assert.equal(store.dirty, true)
  store.undo()
  assert.equal(store.dirty, false)
  assert.equal(store.items.length, 0)
  assert.equal(store.acceptRecognition(old, proposed.next), false)
})

test('识图密钥限定当前账号和目标服务，不写入本地存储', () => {
  const saved = new Map()
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    setItem: (k, v) => saved.set(k, v), getItem: k => saved.get(k) ?? null,
  } })
  try {
    const conf = { model: 'vision-test', baseUrl: 'https://example.org/v1', workspace: '' }
    bindAccount('a')
    savePreferences(conf, 'test-only')
    assert.equal(hasKey(conf), true)
    assert.equal(hasKey({ ...conf, baseUrl: 'https://example.net/v1' }), false)
    assert.equal([...saved.values()][0], JSON.stringify({ baseUrl: conf.baseUrl, workspace: '', model: conf.model }))
    bindAccount('b')
    assert.equal(hasKey(conf), false)
    assert.equal(readPreferences().model, '')
  } finally {
    clearVisionKey()
    bindAccount('')
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  }
})

test('重排和删除按楼层标识绑定原物品与版本，默认层名跟随编号', () => {
  house.floors[0].name = '1 层'
  house.floors[0].items.push(lamp)
  house.floors.push({ ...floor(), id: 'b', name: '阁楼', revision: 9, rooms: [], walls: [], items: [] })
  const settings = settingsFor(house)
  moveLevel(settings.levels, 0, 1)
  const input = houseInput(house, settings)
  assert.deepEqual(input.floors.map(f => [f.id, f.name, f.revision]), [['b', '阁楼', 9], ['f', '2 层', 1]])
  assert.deepEqual(input.floors[0].items, [])
  assert.equal(input.floors[1].items[0].deviceId, 'd1')
  settings.levels.splice(0, 1)
  renumber(settings.levels)
  assert.equal(settings.levels[0].name, '1 层')
  assert.deepEqual(houseInput(house, settings).removedFloorIds, ['b'])
  settings.levels[0].id = 'new'
  assert.throws(() => houseInput(house, settings), /至少保留/)
})

test('跨层保存发生版本跳跃后补读整屋，其他楼层同步不替换当前草稿', async () => {
  store.updateRoom('甲', { name: '本地修改' })
  const old = store.draft
  house = { ...home({ ...floor(), homeRevision: 2 }), floors: [
    { ...floor(), homeRevision: 2 }, { ...floor(), id: 'b', revision: 8, homeRevision: 2 },
  ] }
  await store.syncHome()
  assert.equal(store.draft, old)
  assert.equal(store.canUndo, true)
  request = (_, method, body) => {
    assert.equal(method, 'PUT')
    const result = { ...floor(), ...body, revision: 2, homeRevision: 4 }
    house = { ...home(result), floors: [result, { ...floor(), id: 'b', revision: 9, homeRevision: 4 }] }
    return response(result)
  }
  assert.ok(await store.save())
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(store.home.revision, 4)
  assert.equal(store.floors[1].revision, 9)
  assert.equal(store.rooms[0].name, '本地修改')
})

test('归档时空闲窗口切到保留层，脏草稿允许另存且不复用旧身份', async () => {
  const saved = house
  house = home({ ...floor(), id: 'b', name: '书房', homeRevision: 2 })
  await store.syncHome()
  assert.equal(store.floor.id, 'b')
  assert.equal(store.archived, false)
  store.updateRoom('甲', { name: '想保留的名字' })
  house = home({ ...saved.floors[0], revision: 2, homeRevision: 3 })
  await store.syncHome()
  assert.equal(store.archived, true)
  assert.equal(store.dirty, true)
  assert.equal(await store.save(), false)
  request = (path, method, body) => {
    assert.equal(path, '/api/home')
    assert.equal(method, 'PUT')
    assert.equal(body.revision, 3)
    assert.equal(body.floors[0].id, 'f')
    assert.notEqual(body.floors[1].id, 'b')
    assert.notEqual(body.floors[1].rooms[0].id, '甲')
    house = { ...house, revision: 4, floors: body.floors.map(f => ({ ...f, homeRevision: 4, revision: 3 })) }
    return response(house)
  }
  assert.ok(await store.recoverDraft())
  assert.equal(store.archived, false)
  assert.equal(store.dirty, false)
  assert.equal(store.rooms[0].name, '想保留的名字')
  assert.equal(store.floor.id, house.floors[1].id)
})

test('重建已归档层的草稿副本时，房间、墙和门窗引用指向副本，设备不复用', () => {
  const initial = floor()
  initial.items.push(lamp)
  initial.doorways.push({ id: 'd', wallId: 'middle', roomIds: ['甲', '乙'], deviceId: 'old' })
  initial.windows.push({ id: 'w', wallId: 'right', roomId: '乙' })
  const copy = copyDraft(initial, initial)
  assert.notEqual(copy.id, initial.id)
  assert.equal(copy.items[0].deviceId, null)
  assert.equal(copy.items[0].roomId, copy.rooms[0].id)
  assert.equal(copy.doorways[0].deviceId, null)
  assert.equal(copy.doorways[0].wallId, copy.walls[1].id)
  assert.deepEqual(copy.doorways[0].roomIds, copy.rooms.map(r => r.id))
  assert.equal(copy.windows[0].roomId, copy.rooms[1].id)
  assert.equal(copy.windows[0].wallId, copy.walls[2].id)
})

test('灯罩和光斑响应色温、亮度，关灯、零亮度或离线熄灭', () => {
  const state = (brightness, colorTemperature, power = true, online = true) =>
    surface(lamp, { online, values: { power, brightness, colorTemperature } })
  const warm = state(60, 2700)
  const cool = state(60, 6500)
  assert.notEqual(warm.color, cool.color)
  assert.equal(warm.glow, cool.glow)
  assert.ok(warm.glow > state(20, 2700).glow)
  assert.equal(state(0, 2700).glow, 0)
  assert.equal(state(85, 2700, false).glow, 0)
  assert.equal(state(85, 6500, true, false).glow, 0)
})

test('画外、无效投影和相机背后的设备没有操作入口，重新入画后恢复', () => {
  for (const [x, y, z] of [[-1, 2, .2], [391, 0, .5], [50, 671, .8], [200, 300, 1.01], [0, 0, -.1], [NaN, 0, .5]]) {
    assert.equal(visibleAnchor({ x, y, z }, 390, 670), null)
  }
  assert.deepEqual(visibleAnchor({ x: 10, y: 60, z: .99 }, 390, 670), { x: 10, y: 60, width: 390, height: 670 })
})

test('画面四角的控件不越界，竖屏向上展开，横屏小幅旋转不来回跳', () => {
  for (const [width, height] of [[320, 402], [390, 678], [384, 580], [780, 270], [1280, 568]]) {
    for (const x of [4, width / 2, width - 4]) for (const y of [2, height / 2, height - 4]) {
      const p = placeControls({ x, y, width, height }, 268, true, true)
      assert.ok(p.x >= 0 && p.x + CARD_WIDTH * p.scale <= width)
      assert.ok(p.y >= 0 && p.y + 268 * p.scale <= height)
      assert.ok(p.path.startsWith('M ' + x + ' ' + y + ' C '))
    }
  }
  const phone = { width: 390, height: 678, x: 332, y: 436 }
  const desktop = { width: 1280, height: 570, x: 630, y: 317 }
  const side = placeControls(desktop, 216, true, true).side
  assert.equal(placeControls(phone, 216, true, true).side, 'top')
  assert.equal(side, 'left')
  assert.equal(placeControls({ ...desktop, x: 651 }, 216, true, true, side).side, side)
  assert.equal(placeControls({ ...desktop, x: 50 }, 216, true, true, side).side, 'right')
})

test('标注避开模型，滑杆按能力范围取整和限幅', () => {
  const tags = placeTags([{ x: 60, y: 160, label: '灯' }, { x: 140, y: 42, label: '门' }], 390, 600, true, 38)
  assert.equal(tags[0].anchorY - tags[0].y, 38)
  assert.equal(tags[1].y - tags[1].anchorY, 38)
  const kelvin = { key: 'colorTemperature', minimum: 2700, maximum: 6500 }
  assert.deepEqual([-.1, .51, 1.5].map(v => sliderValue(kelvin, v)), [2700, 4650, 6500])
  assert.equal(sliderValue({ key: 'targetTemperature', minimum: 16, maximum: 30 }, .5), 23)
  assert.equal(sliderValue({ key: 'brightness', minimum: 0, maximum: 100 }, .778), 78)
})

test('门窗互锁，打开及解锁与中文指令共用确认条件', () => {
  for (const key of ['open', 'opening']) assert.ok(interlock(key, { locked: true }))
  for (const values of [{ open: true }, { opening: 12 }]) assert.ok(interlock('locked', values))
  assert.equal(interlock('locked', { opening: 0 }), '')
  assert.equal(needsConfirmation('builtin.smart-door', 'open', true), true)
  assert.equal(needsConfirmation('builtin.smart-door', 'locked', false), true)
  assert.equal(needsConfirmation('builtin.motorized-window', 'opening', 40), true)
  assert.equal(needsConfirmation('builtin.motorized-window', 'opening', 0), false)
  assert.equal(needsConfirmation('builtin.curtain', 'opening', 50), false)
})

const touchPoint = (pointerId, clientX, clientY, type = 'pointerup') =>
  ({ pointerId, clientX, clientY, type, pointerType: 'touch', isPrimary: pointerId === 1 })

test('双指缩放和平移保持指间世界点，抬起最后一指也不落笔，下一笔仍可画', () => {
  const box = { value: { x: 0, y: 0, width: 800, height: 600 } }
  const world = p => pt(box.value.x + p.clientX * box.value.width / 400, box.value.y + p.clientY * box.value.height / 300)
  let interrupted = 0
  const touch = touchViewport(box, world, () => box.value.width / 400, () => interrupted++)
  assert.equal(touch.down(touchPoint(1, 100, 100)), false)
  assert.equal(touch.move(touchPoint(1, 102, 100)), true)
  assert.equal(touch.move(touchPoint(1, 100, 100)), true)
  assert.equal(touch.down(touchPoint(2, 200, 100)), true)
  assert.equal(interrupted, 1)
  touch.move(touchPoint(1, 80, 120))
  touch.move(touchPoint(2, 280, 120))
  assert.deepEqual(box.value, { x: 120, y: 80, width: 400, height: 300 })
  assert.deepEqual(world({ clientX: 180, clientY: 120 }), pt(300, 200))
  assert.equal(touch.up(touchPoint(2, 280, 120)), true)
  assert.equal(touch.move(touchPoint(1, 94, 150)), true)
  assert.equal(touch.up(touchPoint(1, 94, 150)), true)
  assert.equal(touch.down(touchPoint(3, 88, 70)), false)
  assert.equal(touch.up(touchPoint(3, 88, 70)), false)
  assert.equal(touch.down(touchPoint(4, 88, 70)), false)
  assert.equal(touch.up(touchPoint(4, 88, 70, 'pointercancel')), true)
  assert.equal(interrupted, 2)
})

test('双指接管不提交正在画的房间，也不丢失已经点下的顶点', async () => {
  house = home({ ...floor(), rooms: [], walls: [] })
  await store.initialize(true)
  const { gesture, draw } = pointerDrawing('room')
  gesture(pt(100, 100))
  const pointer = touchPoint(1, 360, 120)
  draw.begin(pointer, pt(360, 120))
  draw.interrupt()
  draw.release(pointer, pt(360, 120))
  assert.deepEqual(draw.path.value, [pt(100, 100)])
  assert.equal(store.dirty, false)
  assert.equal(store.rooms.length, 0)
})

test('双指接管撤回误拖，不丢弃上次重做；一次正常拖动仍只占一步撤销', async () => {
  house = home({ ...floor(), items: [lamp] })
  await store.initialize(true)
  store.updateRoom('甲', { name: '书房' })
  store.undo()
  assert.equal(store.canRedo, true)
  store.beginGesture()
  store.moveItem('lamp', { ...lamp.position, xCm: 140 })
  assert.equal(store.items[0].position.xCm, 140)
  store.endGesture(true)
  assert.equal(store.items[0].position.xCm, 100)
  assert.equal(store.canUndo, false)
  assert.equal(store.dirty, false)
  store.redo()
  assert.equal(store.rooms[0].name, '书房')
  store.beginGesture()
  store.moveItem('lamp', { ...lamp.position, xCm: 180 })
  store.moveItem('lamp', { ...lamp.position, xCm: 200 })
  store.endGesture()
  store.undo()
  assert.equal(store.items[0].position.xCm, 100)
  assert.equal(store.rooms[0].name, '书房')
})

test('手机横竖屏和编辑分屏给灯留位，多组控制保持可点', () => {
  for (const [width, height] of [[494, 221], [770, 291], [320, 386], [390, 495], [390, 659], [320, 383]]) {
    for (const x of [width * .22, width * .5, width * .86]) {
      const center = { width, height, x, y: height * .48 }
      const offset = framingOffset(center)
      const anchor = { ...center, x: x + offset.x, y: center.y + offset.y }
      for (const count of [2, 3, 9]) {
        const perPage = controlRows(height, count)
        assert.ok(perPage >= 1 && perPage <= Math.min(4, count))
        const h = 112 + perPage * 52 + (perPage < count ? 42 : 0)
        const p = placeControls(anchor, h, true, true, undefined, true)
        assert.ok(p.scale >= .88, JSON.stringify({ width, height, x, count, p }))
        const visible = p.x + CARD_WIDTH * p.scale < anchor.x - 12 || p.x > anchor.x + 12 ||
          p.y + h * p.scale < anchor.y - 12 || p.y > anchor.y + 12
        assert.ok(visible)
      }
    }
  }
  assert.equal(controlRows(400, 0), 0)
  assert.equal(controlRows(221, 2), 2)
  assert.equal(controlRows(221, 3), 1)
  assert.equal(controlRows(659, 3), 3)
})

test('相邻楼层投影中，门锁的触摸范围避开空调本体和空调图标', () => {
  const models = [{ x: 213, y: 327, label: '空调' }, { x: 223, y: 378, label: '卧室门' }]
  const tags = placeTags(models, 390, 659, true, 42)
  assert.equal(tags.length, models.length)
  for (const tag of tags) {
    for (const model of models) assert.ok(Math.hypot(tag.x - model.x, tag.y - model.y) >= 28)
  }
  assert.ok(Math.hypot(tags[1].x - tags[0].x, tags[1].y - tags[0].y) >= 45)
})

test('遮罩只响应完整轻点，弹窗内留白、跨界拖动、滚动取消、忙碌和第二指均不关闭', () => {
  const dialog = { getBoundingClientRect: () => ({ left: 0, right: 390, top: 76, bottom: 844 }) }
  const tap = backdropTap()
  const mask = { target: dialog, clientX: 190, clientY: 35, button: 0, isPrimary: true }
  const inside = { ...mask, clientY: 78 }
  tap.start(dialog, mask, false)
  assert.equal(tap.finish(dialog, { ...mask, clientX: 194 }), true)
  assert.equal(tap.finish(dialog, mask), false)
  for (const event of [inside, { ...mask, target: {} }, { ...mask, button: 2 }, { ...mask, isPrimary: false }]) {
    tap.start(dialog, event, false)
    assert.equal(tap.finish(dialog, mask), false)
  }
  tap.start(dialog, mask, false)
  assert.equal(tap.finish(dialog, inside), false)
  tap.start(dialog, mask, true)
  assert.equal(tap.finish(dialog, mask), false)
  tap.start(dialog, mask, false)
  tap.move({ ...mask, clientX: 230 })
  assert.equal(tap.finish(dialog, mask), false)
  tap.start(dialog, mask, false)
  tap.cancel()
  assert.equal(tap.finish(dialog, mask), false)
})

test('同一笔的隔墙与同步生成房间一步撤销重做，单独识别仍可单独撤销', async () => {
  house = home({ ...floor(), rooms: [], walls: [] })
  await store.initialize(true)
  store.addOuterWalls()
  store.commitStroke(() => {
    store.addWall(pt(400, 0), pt(400, 600))
    assert.equal(store.detectRooms().added, 2)
  })
  assert.deepEqual([store.walls.length, store.rooms.length], [5, 2])
  store.undo()
  assert.deepEqual([store.walls.length, store.rooms.length], [4, 0])
  store.redo()
  assert.deepEqual([store.walls.length, store.rooms.length], [5, 2])
  store.undo()
  store.commitStroke(() => {})
  assert.equal(store.canRedo, true)
  store.addWall(pt(400, 0), pt(400, 600))
  store.detectRooms()
  store.undo()
  assert.deepEqual([store.walls.length, store.rooms.length], [5, 0])
})

test('触屏三维静止后限制补绘，按下、相机惯性和设备更新可立即恢复', () => {
  const frames = renderCadence()
  assert.equal(frames.shouldDraw(0, true, true), true)
  assert.equal(frames.shouldDraw(400, true, false), true)
  assert.equal(frames.shouldDraw(480, true, false), false)
  assert.equal(frames.shouldDraw(900, true, false), true)
  assert.equal(frames.shouldDraw(917, true, false), false)
  frames.wake(923)
  assert.equal(frames.shouldDraw(934, true, false), true)
  frames.wake(1340)
  assert.equal(frames.shouldDraw(1720, true, false), true)
  assert.equal(frames.shouldDraw(1960, true, false), false)
  assert.equal(frames.shouldDraw(1970, true, true), true)
  assert.equal(frames.shouldDraw(2400, true, false), true)
  assert.equal(frames.shouldDraw(2450, false, false), true)
})

test('画墙闭环只识别本笔围出的空间，旧空区不补画，分墙跟着一次撤销', async () => {
  house = home({ ...floor(), rooms: [], walls: [] })
  await store.initialize(true)
  const unused = rect(0, 200)
  unused.forEach((start, i) => store.addWall(start, unused[(i + 1) % 4]))
  const { gesture } = pointerDrawing('wall')
  const active = rect(360, 800)
  active.forEach((start, i) => gesture(start, active[(i + 1) % 4]))
  assert.equal(store.rooms.length, 1)
  assert.ok(store.rooms[0].vertices.every(p => p.xCm >= 360))
  store.undo()
  assert.deepEqual([store.walls.length, store.rooms.length], [7, 0])
  store.redo()
  const previous = store.rooms[0].id
  gesture(pt(560, 0), pt(560, 600))
  assert.equal(store.rooms.length, 2)
  store.undo()
  assert.deepEqual(store.rooms.map(r => r.id), [previous])
  store.redo()
  assert.equal(store.rooms.length, 2)
})

test('连续点墙闭合也创建房间，可关闭自动识别只画轮廓', async () => {
  house = home({ ...floor(), rooms: [], walls: [] })
  await store.initialize(true)
  const multi = [...rect(0, 400), pt(0, 0)]
  const { gesture } = pointerDrawing('wall', true, false)
  for (const p of multi) gesture(p)
  assert.deepEqual([store.walls.length, store.rooms.length], [4, 0])
  await store.initialize(true)
  const { gesture: click } = pointerDrawing('wall')
  for (const p of multi) click(p)
  assert.deepEqual([store.walls.length, store.rooms.length], [4, 1])
  store.undo()
  assert.deepEqual([store.walls.length, store.rooms.length], [3, 0])
})

test('家具挡住通道、窗帘没有同侧窗时给建议，移开与配窗后消失', () => {
  const level = floor()
  level.doorways = [{ id: 'door', name: '主门', wallId: 'middle', roomIds: ['甲', '乙'], widthCm: 90, offsetCm: 300 }]
  const furniture = { ...lamp, id: 'desk', anchorType: 'floor', position: pt(350, 300) }
  const curtain = { ...lamp, id: 'fabric', itemTypeId: 'builtin.curtain', wallId: 'left',
    anchorType: 'wall', position: { offsetCm: 120, zCm: 115 } }
  level.items = [furniture, curtain, lamp]
  assert.deepEqual(placementHints(level).map(h => h.id), ['desk', 'fabric'])
  furniture.position = pt(200, 300)
  level.windows = [{ id: 'w', roomId: '乙', wallId: 'left', widthCm: 90, offsetCm: 120 }]
  assert.deepEqual(placementHints(level).map(h => h.id), ['fabric'])
  level.windows[0].roomId = '甲'
  assert.deepEqual(placementHints(level), [])
})

test('新空调按墙顶与净高限制自动挂高，普通挂件保持原始放置方式', () => {
  const ac = { ...type('wall', 30), deviceTypeId: 'builtin.air_conditioner' }
  const place = (template, offsetCm, heightCm) => store.addItem(template, {
    wall: { ...store.walls[0], heightCm }, offsetCm,
  }).value.position.zCm
  assert.equal(place(ac, 100, 280), 210)
  assert.equal(place(ac, 300, 200), 185)
  assert.equal(place(type('wall', 30), 500, 280), 15)
})

test('第 3 版混合清单不继承设备，旧格式禁止混入门窗，逐件定位损坏的数据', () => {
  const window = { ...lamp, id: 'window', elementKind: 'window', widthCm: 90, heightCm: 110, bottomCm: 80, offsetCm: 150 }
  const door = { ...window, id: 'door', elementKind: 'doorway', bottomCm: 0 }
  const file = (formatVersion, ...items) => JSON.stringify({ formatVersion, items })
  const parsed = readItems(file(3, lamp, door, window))
  assert.deepEqual(parsed.map(i => i.elementKind), ['item', 'doorway', 'window'])
  assert.ok(parsed.every(i => i.deviceId === null && copyItem(i).id !== i.id))
  assert.throws(() => readItems(file(2, lamp, window)), /第 2 件/)
  assert.throws(() => readItems(file(3, door, lamp, { ...window, bottomCm: -1 })), /第 3 件/)
})

test('离家补全仅推荐尚未添加的灯、空调、窗帘，保留手工动作，绝不动门锁', () => {
  const devices = ['curtain', 'smart_door', 'air_conditioner', 'light', 'motorized_window', 'light']
    .map((name, i) => ({ deviceId: 'd' + i, typeId: 'builtin.' + name }))
  const manual = [{ deviceId: 'd3', capability: 'brightness', value: 15 }]
  const missing = missingAwayDevices(devices, manual)
  assert.deepEqual(missing.map(d => d.deviceId), ['d5', 'd2', 'd0'])
  const additions = missing.map(awayTarget)
  assert.deepEqual(additions.map(a => [a.actionType, a.capability, a.value]), [
    ['device_command', 'power', false], ['stop_temperature', '', null], ['device_command', 'opening', 0],
  ])
  assert.deepEqual(missingAwayDevices(devices, [...manual, ...additions]), [])
  assert.equal(manual[0].value, 15)
})

test('环境模拟适应最小和最大阈值，保持气温季节，模拟无人同时产生相反需求', () => {
  for (const [lightBelowLux, dryAtPercent] of [[1, 40], [150, 70], [5000, 95]]) {
    const settings = { lightBelowLux, dryAtPercent, manualMinutes: 1, enabled: true, vacantOff: true }
    const base = { indoorTemperature: 17, outdoorTemperature: 0, season: 'winter' }
    const make = name => presetSample(name, '甲', settings, base)
    assert.ok(make('dim').illuminanceLux < lightBelowLux)
    assert.ok(make('wet').humidityPercent >= dryAtPercent && make('wet').humidityPercent <= 100)
    assert.ok(make('clear').illuminanceLux >= lightBelowLux + 50)
    assert.ok(make('clear').humidityPercent <= dryAtPercent - 5)
    assert.deepEqual(make('away'), {
      ...base, roomId: '甲', occupied: false, illuminanceLux: make('dim').illuminanceLux,
      humidityPercent: make('wet').humidityPercent,
    })
    assert.equal(ruleError(settings), '')
    for (const patch of [{ manualMinutes: 0 }, { manualMinutes: 1.1 }, { lightBelowLux: 0 },
      { dryAtPercent: 96 }, { vacantOff: false }]) assert.ok(ruleError({ ...settings, ...patch }))
  }
})

test('较旧的推送和失序 HTTP 回包不能覆盖新规则、新采样或刚确认的接管', () => {
  const now = Date.parse('2026-12-30T00:00:00.000Z')
  const at = ms => new Date(now + ms).toISOString()
  const current = { automation: { version: 3 }, sampleId: 15, observedAt: at(-1000), asOf: at(0) }
  assert.equal(acceptsReading(undefined, current), true)
  for (const change of [{ automation: { version: 2 } }, { sampleId: 14 }, { asOf: at(-10) }, { observedAt: at(-2000) }]) {
    assert.equal(acceptsReading(current, { ...current, ...change }), false)
  }
  assert.equal(acceptsReading(current, { ...current, asOf: at(5) }), true)
  assert.equal(isStale(current, now), false)
  assert.equal(isStale(current, now + 30 * 60_000), true)
  assert.equal(duration(at(60_008), now, 1), '1:00')
  assert.equal(duration(at(3001), now, 1), '0:04')
  assert.equal(duration(at(-1), now, 1), '0:00')
})

test('空调除湿和送风不展示无效的目标温度，异常开锁状态仍允许解锁', () => {
  const display = mode => deviceSummary({ online: true, values: { power: true, mode, targetTemperature: 25 } })
  assert.equal(display('dry'), '开 · 除湿')
  assert.equal(display('fan'), '开 · 送风')
  assert.equal(display('cool'), '开 · 制冷25°C')
  assert.equal(deviceSummary({ online: true, values: { power: true, batteryPercent: 87.6 } }), '开 · 电量 88%')
  // 机器人的标签写任务状态而不是「开 / 关」。
  assert.equal(deviceSummary({ online: true, typeId: 'builtin.robot_vacuum', values: { power: true, status: 'cleaning', batteryPercent: 86.2 } }), '清扫中 · 电量 86%')
  assert.equal(deviceSummary({ online: true, typeId: 'builtin.robot_vacuum', values: { power: false, status: 'idle', batteryPercent: 100 } }), '待机 · 电量 100%')
  assert.equal(valueLabel({ key: 'batteryPercent', unit: '%' }, 87.6), '88%')
  assert.equal(valueLabel({ key: 'status' }, 'cleaning'), '清扫中')
  assert.equal(interlock('locked', { locked: true, opening: 10 }), '')
})

test('开门时铰链固定，斜墙回合后复原，窗扇推到底、对开帘不会越过轨道', () => {
  for (const angle of [0, Math.PI / 2, Math.PI * -.37, Math.PI]) {
    for (const side of [-1, 1]) {
      const pose = doorPose(1.4, 2.1, .9, angle, side, true)
      assert.ok(Math.abs(pose.x - Math.cos(pose.angle) * .45 - (1.4 - Math.cos(angle) * .45)) < 1e-8)
      assert.ok(Math.abs(pose.z + Math.sin(pose.angle) * .45 - (2.1 + Math.sin(angle) * .45)) < 1e-8)
      assert.deepEqual(doorPose(1.4, 2.1, .9, angle, side, false), { x: 1.4, z: 2.1, angle })
    }
  }
  assert.equal(slidingPanels(100)[0].x, slidingPanels(100)[1].x)
  assert.notEqual(slidingPanels(100)[0].z, slidingPanels(100)[1].z)
  assert.equal(slidingPanels(50)[1].x, 0)
  assert.deepEqual(slidingPanels(-5), slidingPanels(0))
  assert.deepEqual(pleats(110), pleats(100))
  for (const amount of [0, 50, 73, 100]) {
    const fabric = pleats(amount)
    assert.equal(fabric.length, 16)
    assert.ok(fabric.every(({ x, width }) => Math.abs(x) + width / 2 <= .500001))
    assert.ok(Math.abs(fabric[8].x - fabric[7].x - fabric[8].width - amount * .0084) < 1e-9)
  }
})

test('模板表单保留属性键，切类型不带入旧约束，单选去重并修正失效默认值', () => {
  const number = { ...propertyKind('n', '承重', 'number'), default: 50, minimum: 5, maximum: 40 }
  assert.match(propertyProblem({ properties: [number] }), /超出范围/)
  const field = propertyKind(number.key, number.label, 'boolean')
  assert.deepEqual(field, { key: 'n', label: '承重', type: 'boolean', default: false })
  const choices = propertyOptions('木、木，布, 皮', '布')
  assert.deepEqual(choices, { options: ['木', '布', '皮'], default: '布' })
  assert.equal(propertyOptions('木、皮', '布').default, '木')
  assert.equal(propertyProblem({ properties: [field] }), '')
  assert.equal(editableSchema('{"properties":[null]}'), null)
  assert.equal(editableSchema('{"properties":['), null)
  assert.equal(editableSchema(JSON.stringify({ properties: [field] })).properties[0].default, false)
})

test('自定义外观跟随实例颜色，编辑时显示中文分类且保持已保存的分类键', () => {
  assert.equal(categoryId(categoryLabel('lighting')), 'lighting')
  assert.equal(categoryId('其他', 'other'), 'other')
  assert.equal(categoryId('办公椅'), '办公椅')
  assert.equal(categoryLabel('constructor'), 'constructor')
  const item = { ...lamp, deviceId: null, itemTypeId: 'builtin.bed', properties: { fabric: '#345678' } }
  assert.equal(surface(item, undefined, 'fabric').color, '#345678')
  assert.equal(surface(item).color, '#F6ECD8')
})

test('墙体节点让房间轮廓增减顶点，保存时共线墙段归并并保留门窗偏移', async () => {
  useSessionStore().user = { id: 'test', role: 'admin' }
  await emptyFloor()
  store.addRoom(rect(0, 800), '客厅', true)
  const top = store.walls.find(w => w.start.yCm === 0 && w.end.yCm === 0)
  assert.equal(store.rooms[0].vertices.length, 4)
  assert.equal(store.splitWall(top.id, pt(400, 0)), true)
  assert.equal(store.walls.length, 5)
  assert.equal(store.rooms[0].vertices.length, 5)
  assert.ok(store.rooms[0].vertices.some(p => p.xCm === 400 && p.yCm === 0))
  store.addWindow({ ...type('wall', 120), elementKind: 'window', id: 'window-type' },
    store.walls.find(w => w.start.xCm === 0 && w.end.xCm === 400), 100)
  const merged = mergeWalls(store.draft)
  assert.equal(merged.contents.walls.length, 4)
  assert.equal(merged.contents.rooms[0].vertices.length, 4)
  assert.equal(merged.contents.windows.length, 1)
  assert.equal(merged.contents.windows[0].offsetCm, 100)
  request = (_, method, body) => {
    assert.equal(method, 'PUT')
    assert.equal(body.walls.length, 4)
    assert.equal(body.rooms[0].vertices.length, 4)
    assert.equal(body.windows[0].offsetCm, 100)
    return response({ ...floor(), ...body, revision: 2, homeRevision: 2 })
  }
  assert.equal(await store.save(), true)
  assert.equal(store.dirty, false)
})

test('拒绝将节点移动到不相连的墙体上，允许移动到房屋边界及空白区域并保持房间顶点数', async () => {
  useSessionStore().user = { id: 'test', role: 'admin' }
  await emptyFloor()
  store.addRoom(rect(0, 800), '客厅', true)
  const top = store.walls.find(w => w.start.yCm === 0 && w.end.yCm === 0)
  assert.equal(store.splitWall(top.id, pt(400, 0)), true)
  assert.equal(store.walls.length, 5)
  assert.equal(store.rooms[0].vertices.length, 5)
  // 右侧墙与当前节点不相连，拒绝吸附/移动到其上。
  assert.equal(store.moveNode(pt(400, 0), pt(800, 300)), false)
  assert.match(store.error, /不相连/)
  assert.equal(store.rooms[0].vertices.length, 5)
  // 空白区域允许移动，房间顶点数和顺序保持。
  assert.equal(store.moveNode(pt(400, 0), pt(760, 120)), true)
  assert.equal(store.moveNode(pt(760, 120), pt(760, 300)), true)
  const hasEndpoint = (xCm, yCm) => store.walls.some(wall =>
    (wall.start.xCm === xCm && wall.start.yCm === yCm)
    || (wall.end.xCm === xCm && wall.end.yCm === yCm))
  assert.equal(hasEndpoint(760, 300), true)
  assert.equal(hasEndpoint(800, 300), false)
  assert.equal(store.rooms[0].vertices.length, 5)
  // 房屋边界不是墙体，允许把节点移动到边界上，仍由几何校验拦截越界。
  assert.equal(store.moveNode(pt(760, 300), pt(400, 0)), true)
  assert.equal(hasEndpoint(400, 0), true)
  assert.equal(store.moveNode(pt(400, 0), pt(400, -20)), false)
  assert.equal(store.rooms[0].vertices.length, 5)
})

test('移动墙体时房间内物品随房间收拢，不会留在房间外', () => {
  const { value: item } = store.addItem(type('floor'), { point: pt(350, 300) })
  assert.equal(itemValid(item, store.draft), true)
  store.updateWall('middle', { start: pt(300, 0), end: pt(300, 600) })
  assert.equal(store.rooms[0].vertices[1].xCm, 300)
  assert.equal(store.rooms[1].vertices[0].xCm, 300)
  assert.equal(store.items[0].roomId, '甲')
  assert.equal(itemValid(store.items[0], store.draft), true)
  assert.ok(store.items[0].position.xCm <= 300 - store.items[0].dimensions.widthCm / 2 + .01)
  store.undo()
  assert.equal(store.items[0].position.xCm, 350)
})

test('放弃修改恢复为上次确认的楼层内容并清空历史', () => {
  store.updateRoom('甲', { name: '临时客厅' })
  store.updateWall('middle', { start: pt(420, 0), end: pt(420, 600) })
  assert.equal(store.dirty, true)
  assert.equal(store.canUndo, true)
  assert.equal(store.discardChanges(), true)
  assert.equal(store.dirty, false)
  assert.equal(store.canUndo, false)
  assert.equal(store.rooms[0].name, '甲')
  assert.equal(store.walls[1].start.xCm, 400)
})

test('挂墙家具避开门窗，窗帘仍可覆盖窗户', () => {
  const win = { ...type('wall', 120), elementKind: 'window', id: 'window-type', name: '客厅窗' }
  assert.ok(store.addWindow(win, store.walls[0], 100).value)
  const ac = { ...type('wall', 30), deviceTypeId: 'builtin.air_conditioner', name: '空调' }
  assert.match(store.addItem(ac, { wall: store.walls[0], offsetCm: 100 }).error || '', /客厅窗/)
  const other = store.addItem(ac, { wall: store.walls[0], offsetCm: 400 }).value
  assert.equal(store.moveItem(other.id, { offsetCm: 100, zCm: 210 }, store.walls[0].id), false)
  assert.match(store.error, /客厅窗/)
  const curtain = { ...type('wall', 200), id: 'builtin.curtain', name: '窗帘' }
  assert.ok(store.addItem(curtain, { wall: store.walls[0], offsetCm: 100 }).value)
})

test('共墙两侧均可挂置家具并可按侧切换', () => {
  const wall = store.walls[1]
  const options = { widthCm: 70, depthCm: 28 }
  assert.equal(wallRoomForSide(store.rooms, wall, 300, options.widthCm, options.depthCm, 1)?.id, '甲')
  assert.equal(wallRoomForSide(store.rooms, wall, 300, options.widthCm, options.depthCm, -1)?.id, '乙')
  const { value: item } = store.addItem(type('wall'), { wall, offsetCm: 300, roomId: '甲' })
  assert.equal(item.roomId, '甲')
  assert.equal(itemCenter(item, wall, store.rooms[0]).xCm, 380)
  assert.equal(store.moveItem(item.id, { offsetCm: 300, zCm: item.position.zCm }, wall.id, false, '乙'), true)
  assert.equal(store.items[0].roomId, '乙')
  assert.equal(itemCenter(store.items[0], wall, store.rooms[1]).xCm, 420)
})

test('门窗沿墙拉伸保持最小宽度与墙段边界，并可校验后调整尺寸', () => {
  assert.deepEqual(openingFromDrag(200, 290, 600), { offsetCm: 245, widthCm: 90 })
  assert.deepEqual(openingFromDrag(580, 590, 600), { offsetCm: 580, widthCm: 40 })
  assert.deepEqual(openingFromResize(400, 320, 'start', 600), { offsetCm: 360, widthCm: 80 })
  assert.deepEqual(openingFromResize(200, 360, 'end', 600), { offsetCm: 280, widthCm: 160 })
  assert.equal(MIN_OPENING_WIDTH_CM, 40)

  const wall = store.walls[1]
  const door = store.createOpening('doorway', wall, 200, 90)
  assert.equal(door.error, undefined)
  assert.deepEqual(door.value.roomIds, ['甲', '乙'])
  assert.equal(store.resizeOpening('doorway', door.value.id, 200, 120), true)
  assert.equal(store.doorways[0].widthCm, 120)
  assert.equal(store.resizeOpening('doorway', door.value.id, 200, 30), false)
  assert.match(store.error, /至少 40 cm/)
  assert.equal(store.doorways[0].widthCm, 120)
  assert.equal(store.createOpening('window', wall, 260, 100).error?.length > 0, true)
  assert.equal(store.windows.length, 0)

  const win = store.createOpening('window', store.walls[0], 120, 100)
  assert.equal(win.error, undefined)
  assert.equal(store.windows[0].bottomCm, 90)
  assert.equal(store.resizeOpening('window', win.value.id, 120, 200), true)
  assert.equal(store.windows[0].widthCm, 200)
})

test('删除墙体不影响关联房间边数，并级联删除墙上的普通门窗，一次撤销恢复', () => {
  useSessionStore().user = { id: 'test', role: 'admin' }
  assert.equal(store.splitWall('middle', pt(400, 300)), true)
  assert.equal(store.rooms[0].vertices.length, 5)
  assert.equal(store.rooms[1].vertices.length, 5)
  const door = store.createOpening('doorway', store.walls.find(w => w.id === 'middle'), 150, 90).value
  const otherHalf = store.walls.find(w => w.start.yCm === 300 && w.start.xCm === 400)
  const win = store.createOpening('window', otherHalf, 150, 90).value
  assert.equal(store.doorways.length, 1)
  assert.equal(store.windows.length, 1)
  store.removeWall(door.wallId)
  assert.equal(store.walls.some(w => w.id === 'middle'), false)
  assert.equal(store.doorways.length, 0)
  assert.equal(store.windows.length, 1)
  assert.notEqual(win.id, door.id)
  assert.equal(store.rooms[0].vertices.length, 5)
  assert.equal(store.rooms[1].vertices.length, 5)
  store.removeWall(win.wallId)
  assert.equal(store.windows.length, 0)
  store.undo()
  assert.equal(store.walls.some(w => w.id === 'middle'), false)
  assert.equal(store.windows.length, 1)
  store.undo()
  assert.equal(store.walls.some(w => w.id === 'middle'), true)
  assert.equal(store.doorways.length, 1)
  assert.equal(store.windows.length, 1)
  store.removeWall('middle')
  assert.equal(store.rooms[0].vertices.length, 5)
})

test('普通门窗可直接删除，智能门窗及承载它的墙体不可删除，但可调整位置和大小', () => {
  const door = store.createOpening('doorway', store.walls[1], 200, 90).value
  const win = store.createOpening('window', store.walls[0], 120, 100).value
  store.removeOpening('doorway', door.id)
  assert.equal(store.doorways.length, 0)
  store.removeOpening('window', win.id)
  assert.equal(store.windows.length, 0)
  store.undo()
  store.undo()
  assert.equal(store.doorways.length, 1)
  assert.equal(store.windows.length, 1)

  store.updateDoorway(door.id, { itemTypeId: 'builtin.smart-door', name: '智能门', properties: {} })
  store.updateWindow(win.id, { itemTypeId: 'builtin.motorized-window', name: '电动窗', properties: {} })
  assert.equal(store.isSmartOpening(store.doorways[0]), true)
  assert.equal(store.isSmartOpening(store.windows[0]), true)
  assert.equal(store.draft.doorways[0].id, door.id)
  assert.equal(store.draft.windows[0].id, win.id)

  store.removeOpening('doorway', door.id)
  assert.match(store.error, /不可删除/)
  assert.equal(store.doorways.length, 1)
  store.removeOpening('window', win.id)
  assert.match(store.error, /不可删除/)
  assert.equal(store.windows.length, 1)
  store.removeWall('middle')
  assert.match(store.error, /智能门窗不可删除/)
  assert.equal(store.walls.some(w => w.id === 'middle'), true)
  assert.equal(store.moveOpening('doorway', door.id, store.walls[1], 260, true), true)
  assert.equal(store.doorways[0].offsetCm, 260)
  assert.equal(store.resizeOpening('doorway', door.id, 260, 110), true)
  assert.equal(store.doorways[0].widthCm, 110)
  assert.equal(store.resizeOpening('window', win.id, 120, 140), true)
  assert.equal(store.windows[0].widthCm, 140)
})

test('第二阶段智能门窗继承普通门窗位置与大小并替换开口，属性仅取智能模板默认键', () => {
  const smartDoorType = {
    id: 'builtin.smart-door', name: '智能门', elementKind: 'doorway', category: 'opening',
    widthCm: 90, depthCm: 14, heightCm: 210, defaultAnchorType: 'wall',
    configSchema: { properties: [{ key: 'locked', label: '锁定', type: 'boolean', default: false }] },
  }
  const motorWindowType = {
    id: 'builtin.motorized-window', name: '电动窗', elementKind: 'window', category: 'opening',
    widthCm: 180, depthCm: 14, heightCm: 120, defaultAnchorType: 'wall',
    configSchema: { properties: [{ key: 'opening', label: '开度', type: 'number', default: 0 }] },
  }
  assert.match(store.upgradeOpening(smartDoorType).error || '', /没有可替换的普通门洞/)

  const plainDoor = store.addDoorway({ ...type('wall', 210), elementKind: 'doorway', id: 'builtin.doorway',
    name: '门洞', properties: { legacy: true } }, store.walls[1], 220, 100).value
  const plainWindow = store.addWindow({ ...type('wall', 120), elementKind: 'window', id: 'builtin.window',
    name: '窗户', properties: { legacy: true } }, store.walls[0], 150, 160).value
  const upgradedDoor = store.upgradeOpening(smartDoorType)
  assert.equal(upgradedDoor.error, undefined)
  assert.equal(upgradedDoor.value.id, plainDoor.id)
  assert.equal(upgradedDoor.value.itemTypeId, 'builtin.smart-door')
  assert.equal(upgradedDoor.value.name, '智能门')
  assert.equal(upgradedDoor.value.offsetCm, 220)
  assert.equal(upgradedDoor.value.widthCm, 100)
  assert.equal(upgradedDoor.value.wallId, 'middle')
  assert.deepEqual(upgradedDoor.value.roomIds, ['甲', '乙'])
  assert.deepEqual(upgradedDoor.value.properties, { locked: false })
  assert.equal(store.selection?.id, plainDoor.id)

  const upgradedWindow = store.upgradeOpening(motorWindowType)
  assert.equal(upgradedWindow.error, undefined)
  assert.equal(upgradedWindow.value.id, plainWindow.id)
  assert.equal(upgradedWindow.value.itemTypeId, 'builtin.motorized-window')
  assert.equal(upgradedWindow.value.offsetCm, 150)
  assert.equal(upgradedWindow.value.widthCm, 160)
  assert.equal(upgradedWindow.value.bottomCm, 90)
  assert.deepEqual(upgradedWindow.value.properties, { opening: 0 })
  assert.equal(store.doorways.length, 1)
  assert.equal(store.windows.length, 1)
  assert.match(store.upgradeOpening(smartDoorType).error || '', /没有可替换的普通门洞/)

  const extraDoor = store.addDoorway({ ...type('wall', 210), elementKind: 'doorway', id: 'builtin.doorway',
    name: '门洞2', properties: {} }, store.walls[1], 380, 90).value
  const anotherDoor = store.addDoorway({ ...type('wall', 210), elementKind: 'doorway', id: 'builtin.doorway',
    name: '门洞3', properties: {} }, store.walls[1], 520, 90).value
  const pending = store.upgradeOpening(smartDoorType)
  assert.equal(pending.needsSelection, true)
  assert.equal(store.doorways.filter(d => d.itemTypeId === 'builtin.doorway').length, 2)
  const picked = store.upgradeOpening(smartDoorType, anotherDoor.id)
  assert.equal(picked.error, undefined)
  assert.equal(picked.value.id, anotherDoor.id)
  assert.equal(picked.value.offsetCm, 520)
  assert.equal(store.doorways.filter(d => d.itemTypeId === 'builtin.smart-door').length, 2)
  assert.equal(store.doorways.filter(d => d.itemTypeId === 'builtin.doorway').length, 1)
  assert.equal(extraDoor.id !== picked.value.id, true)
})

test('移动墙段节点后房间按周围墙体节点增减顶点，保存归并后再次收敛', async () => {
  useSessionStore().user = { id: 'test', role: 'admin' }
  await emptyFloor()
  store.addRoom(rect(0, 800), '客厅', true)
  const top = store.walls.find(w => w.start.yCm === 0 && w.end.yCm === 0)
  assert.equal(store.splitWall(top.id, pt(400, 0)), true)
  assert.equal(store.rooms[0].vertices.length, 5)
  assert.equal(store.moveNode(pt(400, 0), pt(400, 200)), true)
  assert.equal(store.rooms[0].vertices.length, 5)
  assert.ok(store.rooms[0].vertices.some(p => p.xCm === 400 && p.yCm === 200))
  assert.equal(store.moveNode(pt(400, 200), pt(400, 0)), true)
  assert.equal(store.rooms[0].vertices.length, 5)
  const merged = mergeWalls(store.draft)
  assert.equal(merged.contents.walls.length, 4)
  assert.equal(merged.contents.rooms[0].vertices.length, 4)
})

test('删除房间仅在房间没有关联物品、门窗和设备时允许', () => {
  const door = store.createOpening('doorway', store.walls[1], 200, 90).value
  const win = store.createOpening('window', store.walls[0], 120, 100).value
  const item = store.addItem(type('floor'), { point: pt(200, 200) }).value
  store.removeRoom('甲')
  assert.match(store.error, /物品或门窗/)
  assert.equal(store.rooms.length, 2)

  store.removeItem(item.id)
  store.removeOpening('doorway', door.id)
  store.removeOpening('window', win.id)
  assert.equal(store.items.length, 0)
  assert.equal(store.doorways.length, 0)
  assert.equal(store.windows.length, 0)
  store.removeRoom('甲')
  assert.equal(store.rooms.length, 1)
  assert.equal(store.rooms[0].id, '乙')
})

test('机器人增量事件合并：缺省字段沿用旧值，轨迹按 trailAppend 追加并截断，旧版本丢弃', () => {
  const base = {
    deviceId: 'r1', itemId: 'i', floorId: 'f', name: '机器人', xCm: 100, yCm: 200, dockXCm: 100, dockYCm: 200,
    headingDeg: 0, batteryPercent: 100, status: 'cleaning', coveragePercent: 0, coveredCells: 0, totalCells: 100,
    scope: null, path: [{ xCm: 100, yCm: 200 }, { xCm: 125, yCm: 200 }],
    trail: [{ xCm: 100, yCm: 200, headingDeg: 0, at: 't' }], message: '', version: 3, updatedAt: 't',
  }
  const delta = mergeRobotState(base, {
    deviceId: 'r1', version: 3, xCm: 120, batteryPercent: 99.8,
    trailAppend: [{ xCm: 120, yCm: 200, headingDeg: 0, at: 't2' }],
  })
  assert.equal(delta.xCm, 120)
  assert.equal(delta.batteryPercent, 99.8)
  assert.equal(delta.path, base.path)
  assert.equal(delta.yCm, 200)
  assert.equal(delta.trail.length, 2)
  assert.equal(delta.trailAppend, undefined)
  const full = mergeRobotState(delta, { ...base, version: 4, xCm: 50, trail: [] })
  assert.equal(full.xCm, 50)
  assert.equal(full.trail.length, 0)
  assert.equal(mergeRobotState(full, { deviceId: 'r1', version: 2, xCm: 999 }), full)
  const long = { ...base, trail: Array.from({ length: TRAIL_LIMIT }, (_, i) => ({ xCm: i, yCm: 0, headingDeg: 0, at: 't' })) }
  const capped = mergeRobotState(long, { deviceId: 'r1', version: 3, trailAppend: [{ xCm: 1, yCm: 1, headingDeg: 0, at: 't' }] })
  assert.equal(capped.trail.length, TRAIL_LIMIT)
  assert.equal(capped.trail.at(-1).xCm, 1)
  assert.equal(mergeRobotState(undefined, { ...base, version: 1 }).name, '机器人')
  assert.deepEqual(Object.keys(ROBOT_STATUS_TEXT).sort(), ['charging', 'cleaning', 'idle', 'paused', 'returning', 'unreachable'])
  assert.equal(valueLabel({ key: 'status', unit: '' }, 'unreachable'), ROBOT_STATUS_TEXT.unreachable)
})

test('面板按钮规则随状态、在线与电量变化，禁用时给出原因', () => {
  const docked = { status: 'idle', batteryPercent: 100, xCm: 110, yCm: 640, dockXCm: 110, dockYCm: 640 }
  assert.equal(atDock(docked), true)
  assert.deepEqual(robotActions(docked, true), { start: 'ready', pause: 'hidden', resume: 'hidden', stop: 'hidden', dock: 'disabled', suction: 'hidden' })
  assert.equal(actionHint(docked, 'dock', true), '电量充足，无需回充')
  assert.equal(robotActions({ ...docked, status: 'idle', batteryPercent: 10 }, true).start, 'disabled')
  assert.match(actionHint({ ...docked, batteryPercent: 10 }, 'start', true), /15%/)
  assert.equal(robotActions(docked, false).start, 'disabled')
  assert.equal(actionHint(docked, 'start', false), '设备离线')
  assert.deepEqual(robotActions({ ...docked, status: 'cleaning', batteryPercent: 60 }, true),
    { start: 'hidden', pause: 'ready', resume: 'hidden', stop: 'ready', dock: 'ready', suction: 'hidden' })
  assert.equal(robotActions({ ...docked, status: 'paused', xCm: 300 }, false).resume, 'disabled')
  assert.equal(robotActions({ ...docked, status: 'charging', xCm: 110 }, true).dock, 'disabled')
  assert.equal(robotActions({ ...docked, status: 'charging', xCm: 110 }, true).stop, 'ready')
  // 回充途中（含扫完自动回座）已经在回去了，再点回充没有意义；提示说明原因。
  assert.equal(robotActions({ ...docked, status: 'returning', xCm: 300 }, true).dock, 'disabled')
  assert.equal(actionHint({ ...docked, status: 'returning' }, 'dock', true), '正在返回充电座')
  assert.equal(robotActions({ ...docked, status: 'unreachable', xCm: 300 }, true).start, 'ready')
  // 成员账号：所有操作按钮禁用并说明原因，不再等到后端 403。
  assert.equal(robotActions(docked, true, false).start, 'disabled')
  assert.equal(actionHint(docked, 'start', true, false), '只有住宅所有者能操作机器人')
  const running = { ...docked, status: 'cleaning', batteryPercent: 60, xCm: 300 }
  assert.deepEqual(robotActions(running, true, false),
    { start: 'hidden', pause: 'disabled', resume: 'hidden', stop: 'disabled', dock: 'disabled', suction: 'hidden' })
  assert.equal(robotActions(running, true, false).pause, 'disabled')
})

test('三维轨迹带：每点向两侧扩半宽，拐角不翻面，三角形从上方看为正面，重复点被去掉', () => {
  const trail = [
    { xCm: 0, yCm: 0, headingDeg: 0, at: 't' },
    { xCm: 100, yCm: 0, headingDeg: 0, at: 't' },
    { xCm: 100, yCm: 0, headingDeg: 90, at: 't' },   // 与上一点重合：tick 末位置与转折点重合时的真实数据
    { xCm: 100, yCm: 100, headingDeg: 90, at: 't' },
  ]
  const { positions, normals, indices } = trailRibbon(trail, 0.1, 0.012)
  // 重复点被去掉后是 3 个点、2 个四边形。
  assert.equal(positions.length, 3 * 2 * 3)
  assert.ok(positions.every(Number.isFinite), '重复点不应产生 NaN')
  assert.equal(normals.length, positions.length)
  assert.ok(normals.every((value, i) => (i % 3 === 1 ? value === 1 : value === 0)))
  assert.equal(indices.length, 2 * 2 * 3)
  // 沿 +x 行进：左法向 (-dz, dx) 落在 +z 一侧，所以点 0 的两个顶点分别在 z=+0.05 与 z=-0.05。
  assert.deepEqual([...positions.slice(0, 6)].map(v => +v.toFixed(3)), [0, 0.012, 0.05, 0, 0.012, -0.05])
  // 拐角点 (1, 0)：角平分线按 1/cos(θ/2) 放大会宽，拐角顶点沿前后两段法向的投影都仍是半宽 0.05，
  // 这样带子在拐角两侧的垂直宽度不变（90° 拐角时顶点到拐角的距离是 0.05/cos45° ≈ 0.0707）。
  const corner = positions.slice(6, 12)
  const cornerLeft = [corner[0] - 1, corner[2]], cornerRight = [corner[3] - 1, corner[5]]
  const beforeNormal = [0, 1], afterNormal = [-1, 0]   // 沿 +x 段的左法向是 +z，沿 +z 段的左法向是 -x
  for (const normal of [beforeNormal, afterNormal]) {
    assert.ok(Math.abs(cornerLeft[0] * normal[0] + cornerLeft[1] * normal[1] - 0.05) < 1e-9, '拐角左顶点沿两段法向的投影应等于半宽')
    assert.ok(Math.abs(cornerRight[0] * normal[0] + cornerRight[1] * normal[1] + 0.05) < 1e-9, '拐角右顶点沿两段法向的投影应等于负半宽')
  }
  // 每个三角形从上方看都是正面：在 xz 平面上按 (a,b,c) 的叉积为正——这是在 Babylon 里开启背面剔除时实测可见的绕序。
  const tri = (i, j, k) => {
    const ax = positions[i * 3], az = positions[i * 3 + 2], bx = positions[j * 3], bz = positions[j * 3 + 2], cx = positions[k * 3], cz = positions[k * 3 + 2]
    return (bx - ax) * (cz - az) - (bz - az) * (cx - ax)
  }
  for (let t = 0; t < indices.length; t += 3) assert.ok(tri(indices[t], indices[t + 1], indices[t + 2]) > 0, `三角形 ${t / 3} 绕序应为从上方看的正面`)
  assert.deepEqual(trailRibbon([], 0.1, 0), { positions: [], normals: [], indices: [] })
  assert.deepEqual(trailRibbon(trail.slice(0, 1), 0.1, 0), { positions: [], normals: [], indices: [] })
  assert.deepEqual(trailRibbon([trail[0], { ...trail[0] }], 0.1, 0), { positions: [], normals: [], indices: [] })
})

test('三维轨迹带：八邻域规划出的 45° 斜行与直行相接时，拐角同样等宽、不翻面', () => {
  const trail = [
    { xCm: 0, yCm: 0, headingDeg: 45, at: 't' },
    { xCm: 100, yCm: 100, headingDeg: 45, at: 't' },
    { xCm: 200, yCm: 100, headingDeg: 0, at: 't' },
    { xCm: 200, yCm: 0, headingDeg: -90, at: 't' },
  ]
  const { positions, indices } = trailRibbon(trail, 0.1, 0.012)
  assert.equal(positions.length, 4 * 2 * 3)
  assert.ok(positions.every(Number.isFinite))
  const leftNormal = (a, b) => {
    const dx = b.xCm - a.xCm, dz = b.yCm - a.yCm, length = Math.hypot(dx, dz)
    return [-dz / length, dx / length]
  }
  // 每个拐角的一对顶点沿前后两段法向的投影都仍是 ±半宽：斜行接入直行不会变窄或翻面。
  for (let i = 1; i < trail.length - 1; i++) {
    const left = [positions[i * 6] - trail[i].xCm / 100, positions[i * 6 + 2] - trail[i].yCm / 100]
    const right = [positions[i * 6 + 3] - trail[i].xCm / 100, positions[i * 6 + 5] - trail[i].yCm / 100]
    for (const normal of [leftNormal(trail[i - 1], trail[i]), leftNormal(trail[i], trail[i + 1])]) {
      assert.ok(Math.abs(left[0] * normal[0] + left[1] * normal[1] - 0.05) < 1e-9, `拐角 ${i} 左顶点`)
      assert.ok(Math.abs(right[0] * normal[0] + right[1] * normal[1] + 0.05) < 1e-9, `拐角 ${i} 右顶点`)
    }
  }
  const tri = (i, j, k) => {
    const ax = positions[i * 3], az = positions[i * 3 + 2], bx = positions[j * 3], bz = positions[j * 3 + 2], cx = positions[k * 3], cz = positions[k * 3 + 2]
    return (bx - ax) * (cz - az) - (bz - az) * (cx - ax)
  }
  for (let t = 0; t < indices.length; t += 3) assert.ok(tri(indices[t], indices[t + 1], indices[t + 2]) > 0, `三角形 ${t / 3} 绕序应为从上方看的正面`)
})

test('清扫范围：整层、房间名与划区尺寸的文案，房间切换', () => {
  const rooms = [{ id: 'living', name: '客厅' }, { id: 'bed', name: '卧室' }]
  assert.equal(scopeIsEmpty(null), true)
  assert.equal(scopeIsEmpty({ roomIds: [] }), true)
  assert.equal(scopeLabel(null, rooms), '整层')
  assert.equal(scopeLabel({ roomIds: ['bed', 'living'] }, rooms), '卧室、客厅')
  assert.equal(scopeLabel({ roomIds: ['ghost'] }, rooms), '1 个房间')
  assert.equal(scopeLabel({ zone: { xCm: 0, yCm: 0, widthCm: 200, depthCm: 150 } }, rooms), '划区 2×1.5 m')
  assert.equal(scopeIsEmpty({ zone: { xCm: 0, yCm: 0, widthCm: 200, depthCm: 150 } }), false)
  assert.deepEqual(toggleRoom(null, 'bed'), { roomIds: ['bed'] })
  assert.deepEqual(toggleRoom({ roomIds: ['bed'] }, 'bed'), { roomIds: [] })
  assert.deepEqual(toggleRoom({ roomIds: ['bed'] }, 'living'), { roomIds: ['bed', 'living'] })
  assert.deepEqual(toggleRoom({ zone: { xCm: 0, yCm: 0, widthCm: 10, depthCm: 10 } }, 'bed'), { roomIds: ['bed'] })
})

test('任务进行中的状态才算运行中；格数按边长换算面积；秒数格式化为 m:ss', () => {
  assert.deepEqual(
    ['idle', 'cleaning', 'paused', 'returning', 'charging', 'unreachable', undefined].map(taskActive),
    [false, true, true, true, true, false, false])
  // 参考户型 763 格、25 cm 栅格 ≈ 47.7 m²；边长不同面积随之变化。
  assert.equal(areaM2(763), 47.7)
  assert.equal(areaM2(0), 0)
  assert.equal(areaM2(100, 50), 25)
  assert.equal(formatDuration(0), '0:00')
  assert.equal(formatDuration(8.6), '0:08')
  assert.equal(formatDuration(65), '1:05')
  assert.equal(formatDuration(3905), '65:05')
  assert.equal(formatDuration(-3), '0:00')
  assert.equal(formatDuration(Number.NaN), '0:00')
})

test('俯视图层：点列按数组引用缓存拼接；划区由两点归一化，点击不算划区', () => {
  const points = [{ xCm: 12.5, yCm: 0 }, { xCm: 100, yCm: 37.5 }]
  assert.equal(polylinePoints(points), '12.5,0 100,37.5')
  assert.equal(polylinePoints(undefined), '')
  assert.equal(polylinePoints([]), '')
  // 同一引用命中缓存（调用方不改数组，store 每次都给新数组）；新引用才重新拼接。
  points.push({ xCm: 7, yCm: 7 })
  assert.equal(polylinePoints(points), '12.5,0 100,37.5')
  assert.equal(polylinePoints([...points]), '12.5,0 100,37.5 7,7')
  // 反向拖拽（右下 → 左上）归一化为左上角原点的矩形。
  assert.deepEqual(zoneFromPoints({ xCm: 450.4, yCm: 300 }, { xCm: 150, yCm: 120.6 }),
    { xCm: 150, yCm: 121, widthCm: 300, depthCm: 179 })
  // 很细的一条按最小边长补成一格宽；长宽都不够视为点击，返回 null。
  assert.deepEqual(zoneFromPoints({ xCm: 0, yCm: 0 }, { xCm: 120, yCm: 10 }), { xCm: 0, yCm: 0, widthCm: 120, depthCm: 25 })
  assert.equal(zoneFromPoints({ xCm: 100, yCm: 100 }, { xCm: 110, yCm: 112 }), null)
  // 拖动中的草框不设最小尺寸。
  assert.deepEqual(zoneFromPoints({ xCm: 100, yCm: 100 }, { xCm: 110, yCm: 112 }, 0), { xCm: 100, yCm: 100, widthCm: 10, depthCm: 12 })
  assert.equal(zoneLabel({ xCm: 0, yCm: 0, widthCm: 300, depthCm: 267 }), '划区 3×2.7 m')
})

test('场景动作摘要：机器人指令带中文指令名与清扫范围', () => {
  const rooms = [{ id: 'r1', name: '卧室' }, { id: 'r2', name: '客厅' }]
  const start = roomIds => ({ actionType: 'robot_command', capability: 'start', parameters: { roomIds } })
  // 不选房间即整层；roomIds 缺省同样按整层展示。
  assert.equal(actionSummary({ actionType: 'robot_command', capability: 'start', parameters: {} }), '开始清扫 · 整层')
  assert.equal(actionSummary(start(undefined)), '开始清扫 · 整层')
  assert.equal(actionSummary(start([])), '开始清扫 · 整层')
  assert.equal(actionSummary(start(['r1', 'r2']), rooms), '开始清扫 · 卧室、客厅')
  // 陌生房间 id 退回到数量：布局已加载时说明这些房间已经不在了；布局还没出来（没有房间表）时只说数量，不能冤枉房间。
  assert.equal(actionSummary(start(['x1', 'x2']), rooms), '开始清扫 · 2 个已不在的房间')
  assert.equal(actionSummary(start(['x1', 'x2'])), '开始清扫 · 2 个房间')
  assert.equal(actionSummary(start(['x1', 'x2']), []), '开始清扫 · 2 个房间')
  assert.equal(actionSummary(start(['r1', 'x9']), rooms), '开始清扫 · 卧室、1 个已不在的房间')
  // 划区按块数说，可以和房间同时出现。
  const zones = [{ xCm: 0, yCm: 0, widthCm: 100, depthCm: 100 }]
  assert.equal(actionSummary({ actionType: 'robot_command', capability: 'start', parameters: { zones } }), '开始清扫 · 划区 1 处')
  assert.equal(actionSummary({ actionType: 'robot_command', capability: 'start', parameters: { roomIds: ['r1'], zones } }, rooms), '开始清扫 · 卧室、划区 1 处')
  assert.equal(actionSummary(start(['r1']), rooms), '开始清扫 · 卧室')
  // 非开始指令没有清扫范围。
  assert.equal(actionSummary({ actionType: 'robot_command', capability: 'dock', parameters: {} }), '回充')
  assert.equal(actionSummary({ actionType: 'robot_command', capability: 'pause', parameters: {} }), '暂停清扫')
  // 未知指令退回到原始 capability 文案。
  assert.equal(actionSummary({ actionType: 'robot_command', capability: 'fly', parameters: {} }), 'fly')
  // 动作类型名与场景编辑器下拉一致（卡片、时间线、场景坞不另起名字）。
  assert.equal(sceneActionLabels.robot_command, '机器人指令')
  assert.equal(sceneActionLabels.device_command, '设备命令')
  assert.deepEqual([...ROBOT_ACTIONS], ['start', 'pause', 'resume', 'stop', 'dock'])
  assert.equal(ROBOT_TYPE_ID, 'builtin.robot_vacuum')
  assert.equal(robotActionLabels.resume, '继续清扫')
  assert.equal(robotActionLabels.stop, '停止清扫')
})

test('离家补全忽略扫地机器人：它没有可写能力，不能进设备命令或温控场景', () => {
  const devices = [
    { deviceId: 'r', typeId: 'builtin.robot_vacuum' },
    { deviceId: 'l', typeId: 'builtin.light' },
    { deviceId: 'a', typeId: 'builtin.air_conditioner' },
  ]
  const missing = missingAwayDevices(devices, [])
  assert.deepEqual(missing.map(d => d.deviceId), ['l', 'a'])
  // 全是机器人时没有建议，也就不会有人对机器人调用 awayTarget。
  assert.deepEqual(missingAwayDevices([{ deviceId: 'r', typeId: 'builtin.robot_vacuum' }], [])
    .map(d => d.deviceId), [])
})
