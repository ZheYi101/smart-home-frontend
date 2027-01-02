import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
})
const moduleFor = name => vite.ssrLoadModule('/src/' + name + '.ts')

const nativeFetch = globalThis.fetch
const previousWindow = globalThis.window
globalThis.window = globalThis
after(async () => {
  globalThis.fetch = nativeFetch
  globalThis.window = previousWindow
  await vite.close()
})

const {
  zonesLabel, zoneLabel, scopeIsEmpty, scopeLabel, toggleRoom,
} = await moduleFor('utils/robotOverlay')
const {
  savedZoneKey, loadSavedZones, saveSavedZone, removeSavedZone, writeSavedZones,
} = await moduleFor('utils/savedZones')
const { coveredCells, cellsToPath, gridOrigin } = await moduleFor('utils/robotCoverage')

const zone = (xCm, yCm, widthCm, depthCm) => ({ xCm, yCm, widthCm, depthCm })
const rooms = [{ id: 'living', name: '客厅' }, { id: 'bed', name: '卧室' }]
const tp = (xCm, yCm) => ({ xCm, yCm, headingDeg: 90, at: '2027-01-02T00:00:00Z' })
const fakeStorage = () => {
  const map = new Map()
  return {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value) },
  }
}

test('zonesLabel：一块沿用单框文案，多块给数量与尺寸，超过三块以「等」收尾', () => {
  const a = zone(0, 0, 300, 270)
  const b = zone(0, 0, 200, 150)
  const c = zone(0, 0, 100, 100)
  assert.equal(zonesLabel([a]), '划区 3×2.7 m')
  assert.equal(zonesLabel([a, b]), '划区 2 处 · 3×2.7 m、2×1.5 m')
  assert.equal(zonesLabel([a, b, c]), '划区 3 处 · 3×2.7 m、2×1.5 m、1×1 m')
  assert.equal(zonesLabel([a, b, c, zone(0, 0, 50, 50), zone(0, 0, 60, 60)]),
    '划区 5 处 · 3×2.7 m、2×1.5 m、1×1 m 等')
  // 单框与 zoneLabel 完全一致
  assert.equal(zonesLabel([a]), zoneLabel(a))
})

test('scopeIsEmpty 认得 zones；scopeLabel 合并房间名与多框；toggleRoom 切房间时丢掉 zone 与 zones', () => {
  const a = zone(0, 0, 300, 270)
  const b = zone(0, 0, 200, 150)
  assert.equal(scopeIsEmpty({ roomIds: [], zones: [] }), true)
  assert.equal(scopeIsEmpty({ zones: [a] }), false)
  assert.equal(scopeIsEmpty({ roomIds: ['living'], zones: [] }), false)
  assert.equal(scopeLabel({ zones: [a, b] }, rooms), '划区 2 处 · 3×2.7 m、2×1.5 m')
  assert.equal(scopeLabel({ roomIds: ['living'], zones: [a, b] }, rooms), '客厅、划区 2 处 · 3×2.7 m、2×1.5 m')
  assert.equal(scopeLabel({ roomIds: ['living'], zone: b }, rooms), '客厅、划区 2×1.5 m')
  // 单框旧结果保持不变
  assert.equal(scopeLabel({ zone: b }, rooms), '划区 2×1.5 m')
  assert.deepEqual(toggleRoom({ zones: [a] }, 'bed'), { roomIds: ['bed'] })
  assert.deepEqual(toggleRoom({ zone: a, zones: [a] }, 'bed'), { roomIds: ['bed'] })
  // 有框时先清掉框和旧房间，再切换点中的房间
  assert.deepEqual(toggleRoom({ roomIds: ['living'], zones: [a] }, 'living'), { roomIds: ['living'] })
  assert.deepEqual(toggleRoom({ roomIds: ['bed'] }, 'living'), { roomIds: ['bed', 'living'] })
})

test('savedZoneKey 区分账号与楼层，匿名共用一个前缀', () => {
  assert.equal(savedZoneKey('u1', 'floor1'), 'smart-home.saved-zones.u1.floor1')
  assert.equal(savedZoneKey(null, 'floor1'), savedZoneKey(undefined, 'floor1'))
  assert.notEqual(savedZoneKey('u1', 'floor1'), savedZoneKey('u1', 'floor2'))
})

test('loadSavedZones 容忍坏 JSON 与坏条目', () => {
  const storage = fakeStorage()
  storage.setItem('k', '{not json')
  assert.deepEqual(loadSavedZones(storage, 'k'), [])
  storage.setItem('k', '')
  assert.deepEqual(loadSavedZones(storage, 'k'), [])
  storage.setItem('k', JSON.stringify({ oops: 1 }))
  assert.deepEqual(loadSavedZones(storage, 'k'), [])
  storage.setItem('k', JSON.stringify([
    { id: 'a', name: '客厅两块', zones: [zone(0, 0, 100, 100)], roomIds: ['bedroom', 'bedroom', 42, ''] },
    { id: 'b', name: '啥都没有的', zones: [] },
    { id: 'c', name: '缺数字的', zones: [{ xCm: 0, yCm: 0, widthCm: 'w', depthCm: 1 }] },
    { id: 'd', name: '只有卧室', zones: [], roomIds: ['bedroom'] },
    { id: 'e', name: '旧存储没有房间', zones: [zone(0, 0, 100, 100)] },
    'junk',
  ]))
  const loaded = loadSavedZones(storage, 'k')
  assert.deepEqual(loaded.map(saved => saved.id), ['a', 'd', 'e'])
  assert.deepEqual(loaded[0].zones, [zone(0, 0, 100, 100)])
  // 房间去重、丢掉非字符串；只有房间也算一条；旧存储没有房间字段按空处理
  assert.deepEqual(loaded[0].roomIds, ['bedroom'])
  assert.deepEqual(loaded[1].zones, [])
  assert.deepEqual(loaded[1].roomIds, ['bedroom'])
  assert.deepEqual(loaded[2].roomIds, [])
})

test('saveSavedZone 新条目排最前、补 id、超出上限裁掉', () => {
  const first = saveSavedZone([], { name: '甲', zones: [zone(0, 0, 100, 100)] }, 2)
  assert.equal(first.length, 1)
  assert.ok(first[0].id)
  const second = saveSavedZone(first, { name: '乙', zones: [zone(0, 0, 50, 50)] }, 2)
  assert.deepEqual(second.map(saved => saved.name), ['乙', '甲'])
  const third = saveSavedZone(second, { name: '丙', zones: [zone(0, 0, 60, 60)] }, 2)
  assert.deepEqual(third.map(saved => saved.name), ['丙', '乙'])
  // 自带 id 的条目沿用原 id；既没矩形也没房间的条目不保存
  assert.equal(saveSavedZone([], { id: 'fixed', name: '丁', zones: [zone(0, 0, 10, 10)] })[0].id, 'fixed')
  assert.deepEqual(saveSavedZone(first, { name: '戊', zones: [] }, 2).map(saved => saved.name), ['甲'])
  // 矩形和点选的房间一起存；只有房间也能存
  const both = saveSavedZone([], { name: '卧室加两块', zones: [zone(0, 0, 10, 10)], roomIds: ['bedroom', 'study'] })
  assert.deepEqual(both[0].roomIds, ['bedroom', 'study'])
  assert.deepEqual(both[0].zones, [zone(0, 0, 10, 10)])
  const roomsOnly = saveSavedZone([], { name: '只扫卧室', zones: [], roomIds: ['bedroom'] })
  assert.equal(roomsOnly.length, 1)
  assert.deepEqual(roomsOnly[0].roomIds, ['bedroom'])
})

test('removeSavedZone 按 id 删除；writeSavedZones 写入后能读回', () => {
  const storage = fakeStorage()
  let list = saveSavedZone([], { name: '甲', zones: [zone(0, 0, 100, 100)] })
  list = saveSavedZone(list, { name: '乙', zones: [zone(0, 0, 50, 50)] })
  list = saveSavedZone(list, { name: '卧室加两块', zones: [zone(0, 0, 50, 50)], roomIds: ['bedroom'] })
  writeSavedZones(storage, 'k', list)
  assert.deepEqual(loadSavedZones(storage, 'k').map(saved => saved.name), ['卧室加两块', '乙', '甲'])
  assert.deepEqual(loadSavedZones(storage, 'k')[0].roomIds, ['bedroom'])
  const kept = removeSavedZone(list, list[0].id)
  assert.deepEqual(kept.map(saved => saved.name), ['乙', '甲'])
  writeSavedZones(storage, 'k', kept)
  assert.deepEqual(loadSavedZones(storage, 'k').map(saved => saved.name), ['乙', '甲'])
})

test('直线 2 m 轨迹覆盖沿途与 14 cm 内的相邻格，不波及更远的格子', () => {
  const trail = [tp(0, 100), tp(100, 100), tp(200, 100)]
  const cells = coveredCells(trail)
  const expected = []
  for (let col = 0; col <= 7; col++) for (const row of [3, 4]) expected.push(`${col},${row}`)
  assert.deepEqual([...cells].sort(), expected.sort())
  // 20 cm 外的格子不被波及
  assert.equal(cells.has('0,2'), false)
  assert.equal(cells.has('4,5'), false)
  assert.equal(cells.has('8,3'), false)
  assert.equal(cells.has('8,4'), false)
})

test('直角拐弯处两段都覆盖，拐点斜对角的格心超出 14 cm 不算', () => {
  const trail = [tp(100, 100), tp(100, 200), tp(200, 200)]
  const cells = coveredCells(trail)
  // 竖段：列 3/4、行 4..7；横段：行 7/8、列 4..7
  for (const key of ['4,4', '3,5', '4,6', '3,7', '4,7', '5,8', '6,8', '7,7', '7,8']) {
    assert.equal(cells.has(key), true, `应有 ${key}`)
  }
  // 拐点 (100,100) 斜对角格心距 17.7 cm，以及拐弯外象限
  for (const key of ['3,3', '8,3', '3,8', '8,9', '9,8', '0,0']) {
    assert.equal(cells.has(key), false, `不应有 ${key}`)
  }
})

test('没有轨迹时不产生格子', () => {
  assert.equal(coveredCells([]).size, 0)
  assert.equal(coveredCells(undefined).size, 0)
})

test('增量轨迹沿用旧前缀缓存，结果与全量重算一致；同一数组命中缓存；前缀不同则重算', () => {
  const p1 = tp(300, 300)
  const p2 = tp(400, 300)
  const p3 = tp(500, 300)
  const p4 = tp(500, 400)
  // 全量重算的参照先算，避免被增量缓存污染
  const full = coveredCells([p1, p2, p3, p4])
  const prefix = [p1, p2, p3]
  const first = coveredCells(prefix)
  assert.equal(coveredCells(prefix), first)
  const extended = [p1, p2, p3, p4]
  const grown = coveredCells(extended)
  assert.deepEqual([...grown].sort(), [...full].sort())
  assert.equal(coveredCells(extended), grown)
  // 前缀不同（第二个点不同）：重算，不残留旧轨迹的格子
  const other = coveredCells([p1, tp(300, 400), p4])
  assert.deepEqual([...other].sort(), [...coveredCells([p1, tp(300, 400), p4])].sort())
  assert.equal(other.has('19,12'), false)
  assert.equal(other.has('20,13'), false)
  assert.equal(other.has('11,13'), true)
})

test('cellsToPath 拼出一条 path：M 开头，每格一段 h…v…h…z，支持原点偏移', () => {
  const cells = new Set(['0,0', '2,1'])
  const d = cellsToPath(cells, 25, { xCm: 0, yCm: 0 })
  assert.equal(d.startsWith('M'), true)
  assert.equal(d.split('z').length - 1, 2)
  assert.match(d, /M0 0h25v25h-25z/)
  assert.match(d, /M50 25h25v25h-25z/)
  assert.equal(cellsToPath(new Set(['0,0']), 25, { xCm: 100, yCm: 50 }), 'M100 50h25v25h-25z')
  assert.equal(cellsToPath(new Set(), 25, { xCm: 0, yCm: 0 }), '')
})

test('gridOrigin 取房间顶点的最小值，没有房间退回 (0,0)', () => {
  assert.deepEqual(
    gridOrigin([
      { vertices: [{ xCm: 20, yCm: 40 }, { xCm: -10, yCm: 5 }] },
      { vertices: [{ xCm: 5, yCm: -3 }] },
    ]),
    { xCm: -10, yCm: -3 },
  )
  assert.deepEqual(gridOrigin([]), { xCm: 0, yCm: 0 })
})
