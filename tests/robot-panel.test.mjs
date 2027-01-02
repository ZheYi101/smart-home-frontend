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

const { SUCTION_LEVELS, SUCTION_LABELS, suctionLabel, isSuctionLevel } = await moduleFor('utils/robotSuction')
const { runTimeLabel, runStatusLabel, runStatusClass } = await moduleFor('utils/robotRuns')
const { useRobotStore } = await moduleFor('stores/robots')
const { useDeviceStore } = await moduleFor('stores/devices')
const { robotActions, actionHint, resumeLeg, sameScope, areaM2 } = await moduleFor('utils/robotOverlay')
const { ROBOT_STATUS_TEXT } = await moduleFor('types/robot')

const nativeFetch = globalThis.fetch
const previousWindow = globalThis.window
globalThis.window = globalThis
after(async () => {
  globalThis.fetch = nativeFetch
  globalThis.window = previousWindow
  await vite.close()
})

const response = (data, status = 200) => new Response(JSON.stringify(data), { status })
const robotState = over => ({
  deviceId: 'r1', itemId: 'i1', floorId: 'f', name: '扫地机器人', xCm: 0, yCm: 0, headingDeg: 0,
  batteryPercent: 80, status: 'idle', coveragePercent: 0, coveredCells: 0, totalCells: 100,
  scope: null, path: [], trail: [], message: '', version: 1, updatedAt: '2027-01-02T10:00:00', ...over,
})
const runRecord = over => ({
  id: 'run-1', deviceId: 'r1', floorId: 'f',
  startedAt: '2027-01-02T14:00:00', finishedAt: '2027-01-02T14:30:00',
  status: 'completed', scope: { roomIds: ['甲'] }, coveredCells: 400, totalCells: 400,
  unreachableCells: 0, cellCm: 25, durationSeconds: 1800, message: '清扫完成', ...over,
})
const flush = () => new Promise(resolve => setImmediate(resolve))
let request
beforeEach(() => {
  setActivePinia(createPinia())
  request = () => { throw new Error('存在未模拟的请求') }
  globalThis.fetch = async (path, options = {}) =>
    request(path, options.method, options.body && JSON.parse(options.body))
})

test('吸力档位只有三档，未知或缺失一律按标准档显示', () => {
  assert.deepEqual([...SUCTION_LEVELS], ['quiet', 'standard', 'strong'])
  assert.deepEqual({ ...SUCTION_LABELS }, { quiet: '安静', standard: '标准', strong: '强力' })
  for (const level of SUCTION_LEVELS) assert.equal(suctionLabel(level), SUCTION_LABELS[level])
  for (const bad of ['turbo', '', null, undefined, 2, {}, '标准']) {
    assert.equal(suctionLabel(bad), '标准')
    assert.equal(isSuctionLevel(bad), false)
  }
  for (const level of SUCTION_LEVELS) assert.equal(isSuctionLevel(level), true)
})

test('清扫记录时间按中文相对日期显示，昨天与跨月跨年都对', () => {
  const now = new Date(2027, 0, 2, 15, 0)
  assert.equal(runTimeLabel('2027-01-02T14:32:00', now), '今天 14:32')
  assert.equal(runTimeLabel('2027-01-02T00:05:00', now), '今天 00:05')
  assert.equal(runTimeLabel('2027-01-01T09:10:00', now), '昨天 09:10')
  // 「昨天」跨月与跨年都按本地日历算。
  assert.equal(runTimeLabel('2027-03-01T08:00:00', new Date(2027, 2, 2, 12, 0)), '昨天 08:00')
  assert.equal(runTimeLabel('2026-12-31T23:59:00', new Date(2027, 0, 1, 0, 30)), '昨天 23:59')
  // 同一年的旧日期不带年份，跨年才补。
  assert.equal(runTimeLabel('2027-01-01T20:05:00', new Date(2027, 5, 1, 8, 0)), '1 月 1 日 20:05')
  assert.equal(runTimeLabel('2026-06-15T20:05:00', now), '2026 年 6 月 15 日 20:05')
  assert.equal(runTimeLabel('2025-01-01T20:05:00', now), '2025 年 1 月 1 日 20:05')
  assert.equal(runTimeLabel('', now), '')
  assert.equal(runTimeLabel(null, now), '')
  assert.equal(runTimeLabel('not-a-date', now), 'not-a-date')
})

test('清扫记录状态有短标签与胶囊配色，未知状态原样显示', () => {
  assert.equal(runStatusLabel('completed'), '完成')
  assert.equal(runStatusLabel('partial'), '部分完成')
  assert.equal(runStatusLabel('stopped'), '已停止')
  assert.equal(runStatusLabel('interrupted'), '中断')
  assert.equal(runStatusLabel('mystery'), 'mystery')
  assert.equal(runStatusClass('completed'), 'pill pill--good')
  assert.equal(runStatusClass('partial'), 'pill pill--warn')
  assert.equal(runStatusClass('stopped'), 'pill')
  assert.equal(runStatusClass('interrupted'), 'pill pill--danger')
  assert.equal(runStatusClass('mystery'), 'pill')
})

test('吸力指令以 { action, suction } 下发，成功应用快照，失败返回 null 并留错误', async () => {
  const robots = useRobotStore()
  let sent = null
  request = (path, method, body) => {
    if (path === '/api/robots/r1/commands' && method === 'POST') {
      sent = body
      return response(robotState({ suction: 'strong', version: 2 }))
    }
    throw new Error('存在未模拟的请求：' + path)
  }
  const state = await robots.command('r1', 'suction', null, 'strong')
  assert.deepEqual(sent, { action: 'suction', suction: 'strong' })
  assert.equal(state?.suction, 'strong')
  assert.equal(robots.states.r1.suction, 'strong')
  assert.equal(robots.error, '')
  assert.equal(robots.busy, null)
  sent = null
  request = () => response({ code: 'SUCTION_REQUIRED', message: '请选择吸力档位' }, 422)
  assert.equal(await robots.command('r1', 'suction', null, 'quiet'), null)
  assert.equal(sent, null)
  assert.match(robots.error, /请选择吸力档位/)
  // 失败不改快照，busy 也要复位。
  assert.equal(robots.states.r1.suction, 'strong')
  assert.equal(robots.busy, null)
})

test('清扫段结束与任务收尾时自动补拉清扫记录，进行中与重复、迟到的快照不发请求', async () => {
  const robots = useRobotStore()
  let runCalls = 0
  request = (path, method) => {
    if (path === '/api/robots/r1/runs?limit=10' && method === 'GET') {
      runCalls += 1
      return response({ items: [runRecord()] })
    }
    throw new Error('存在未模拟的请求：' + path)
  }
  robots.applyState(robotState({ status: 'cleaning', version: 2 }))
  robots.applyState(robotState({ status: 'paused', version: 3 }))
  robots.applyState(robotState({ status: 'returning', version: 4 }))
  robots.applyState(robotState({ status: 'charging', version: 5 }))
  await flush()
  assert.equal(runCalls, 0)
  robots.applyState(robotState({ status: 'idle', version: 6 }))
  await flush()
  assert.equal(runCalls, 1)
  assert.deepEqual(robots.runs.r1, [runRecord()])
  // 同一终态的重复快照不再触发；迟到的旧版本被丢弃。
  robots.applyState(robotState({ status: 'idle', version: 7 }))
  robots.applyState(robotState({ status: 'cleaning', version: 3 }))
  await flush()
  assert.equal(runCalls, 1)
  // 收尾到不可达同样算任务结束。
  robots.applyState(robotState({ status: 'cleaning', version: 8 }))
  robots.applyState(robotState({ status: 'unreachable', version: 9 }))
  await flush()
  assert.equal(runCalls, 2)
  // 扫完转入回充那一刻后端已写下记录：回充途中面板就能看到这一条。
  robots.applyState(robotState({ status: 'cleaning', version: 10 }))
  robots.applyState(robotState({ status: 'returning', version: 11 }))
  await flush()
  assert.equal(runCalls, 3)
})

test('清扫记录接口不可用时保持安静，可用时按 limit 拉取', async () => {
  const robots = useRobotStore()
  request = () => response({}, 404)
  await robots.loadRuns('r1', 8)
  assert.equal(robots.runs.r1, undefined)
  assert.equal(robots.error, '')
  request = (path, method) => {
    assert.equal(path, '/api/robots/r1/runs?limit=8')
    assert.equal(method, 'GET')
    return response({ items: [runRecord({ id: 'run-2' })] })
  }
  await robots.loadRuns('r1', 8)
  assert.equal(robots.runs.r1.length, 1)
  assert.equal(robots.runs.r1[0].id, 'run-2')
  await robots.loadRuns('r1')
  assert.equal(robots.runs.r1.length, 1)
})

test('回座 / 充电段暂停后的「继续」不看电量，清扫段仍卡 15%；不可达状态文案不再说「部分」', () => {
  const low = { batteryPercent: 8, xCm: 0, yCm: 0 }
  assert.equal(ROBOT_STATUS_TEXT.unreachable, '不可达')
  // 清扫段暂停：低电禁用并提示先回充。
  const cleaning = { ...low, status: 'paused', pausedFrom: 'cleaning' }
  assert.equal(robotActions(cleaning, true).resume, 'disabled')
  assert.match(actionHint(cleaning, 'resume', true), /电量低于 15%/)
  // 旧快照没有 pausedFrom：按清扫段算。
  assert.equal(resumeLeg({ status: 'paused' }), 'cleaning')
  // 回座段 / 充电段暂停：低电也能继续，提示不再把人引向「回充」（那会放弃续扫）。
  for (const pausedFrom of ['returning', 'charging']) {
    const state = { ...low, status: 'paused', pausedFrom }
    assert.equal(resumeLeg(state), pausedFrom)
    assert.equal(robotActions(state, true).resume, 'ready')
    assert.equal(actionHint(state, 'resume', true), '')
    // 回充按钮给出口头说明：手动回充会放弃当前断点。
    assert.match(actionHint(state, 'dock', true), /手动回充/)
    // 开始仍按规则：待机低电禁用。
    assert.equal(robotActions({ ...low, status: 'idle' }, true).start, 'disabled')
    assert.equal(robotActions({ ...low, status: 'idle' }, true).resume, 'hidden')
  }
  // 成员与离线照旧优先禁用。
  assert.equal(robotActions({ ...low, status: 'paused', pausedFrom: 'returning' }, true, false).resume, 'disabled')
  assert.equal(robotActions({ ...low, status: 'paused', pausedFrom: 'charging' }, false).resume, 'disabled')
})

test('sameScope 按集合比较房间与划区：顺序、重复、单块 zone 旧写法都算同一范围', () => {
  const box = (xCm, yCm, widthCm, depthCm) => ({ xCm, yCm, widthCm, depthCm })
  assert.equal(sameScope(null, undefined), true)
  assert.equal(sameScope({ roomIds: [] }, {}), true)
  assert.equal(sameScope({ roomIds: ['a', 'b'] }, { roomIds: ['b', 'a'] }), true)
  assert.equal(sameScope({ roomIds: ['a', 'a'] }, { roomIds: ['a'] }), true)
  assert.equal(sameScope({ roomIds: ['a'] }, { roomIds: ['a', 'b'] }), false)
  assert.equal(sameScope({ zone: box(0, 0, 100, 100) }, { zones: [box(0, 0, 100, 100)] }), true)
  assert.equal(sameScope({ zones: [box(0, 0, 10, 10), box(50, 50, 20, 20)] }, { zones: [box(50, 50, 20, 20), box(0, 0, 10, 10)] }), true)
  assert.equal(sameScope({ zones: [box(0, 0, 10, 10)] }, { zones: [box(0, 0, 10, 11)] }), false)
  assert.equal(sameScope({ roomIds: ['a'], zones: [box(0, 0, 10, 10)] }, { roomIds: ['a'] }), false)
  assert.equal(areaM2(126, 25), 7.9)
})

test('预览请求乱序：只采纳最新一次，旧响应不写 plans 与 error；forgetPlan 作废在途请求并复位 busy', async () => {
  const robots = useRobotStore()
  const pending = []
  request = (path, method, body) => {
    if (path === '/api/robots/r1/plan' && method === 'POST') {
      return new Promise((resolve, reject) => pending.push({ body, resolve, reject }))
    }
    throw new Error('存在未模拟的请求：' + path)
  }
  const plan = over => ({ floorId: 'f', cellCm: 25, columns: 1, rows: 1, freeCells: 1, reachableCells: 1,
    unreachableCells: 0, targetCells: 1, path: [], coveragePercent: 0, reachable: true, message: '', ...over })
  const first = robots.preview('r1', { zones: [{ xCm: 0, yCm: 0, widthCm: 10, depthCm: 10 }] })
  const second = robots.preview('r1', { roomIds: ['甲'] })
  assert.equal(robots.busy, 'r1')
  // 第二次请求先回：采纳；第一次后到：丢弃。
  pending[1].resolve(response(plan({ targetCells: 2, scope: { roomIds: ['甲'] } })))
  assert.equal((await second).targetCells, 2)
  assert.equal(robots.busy, null)
  pending[0].reject(new Error('路径规划失败'))
  assert.equal(await first, null)
  assert.equal(robots.plans.r1.targetCells, 2)
  assert.equal(robots.error, '')
  // 划区中途取消：在途的预览晚到不再把旧范围画回来，busy 也不会卡住。
  const third = robots.preview('r1', { roomIds: ['乙'] })
  assert.equal(robots.busy, 'r1')
  robots.forgetPlan('r1')
  assert.equal(robots.busy, null)
  pending[2].resolve(response(plan({ targetCells: 3 })))
  assert.equal(await third, null)
  assert.equal(robots.plans.r1, undefined)
  // 最新一次失败才写 error。
  const fourth = robots.preview('r1', null)
  pending[3].reject(new Error('网络抖动'))
  await fourth
  assert.equal(robots.error, '网络抖动')
  assert.equal(robots.busy, null)
})

test('load()：同版本不让 REST 覆盖 WS 已推进的状态，重连补拉以 REST 为准，读过一次后 loaded 置真', async () => {
  const robots = useRobotStore()
  request = () => response({ items: [robotState({ xCm: 40, version: 5 })] })
  await robots.load()
  assert.equal(robots.loaded, true)
  assert.equal(robots.states.r1.xCm, 40)
  // WS 增量把位置推进到 90（版本不变，后端只在落库时递增）。
  robots.applyState({ deviceId: 'r1', version: 5, xCm: 90, trailAppend: [] })
  request = () => response({ items: [robotState({ xCm: 40, version: 5 })] })
  await robots.load()
  assert.equal(robots.states.r1.xCm, 90)
  // 重连补拉：同版本以 REST 为准；本地版本更新时仍保留本地。
  await robots.load({ force: true })
  assert.equal(robots.states.r1.xCm, 40)
  robots.applyState({ deviceId: 'r1', version: 6, xCm: 120 })
  await robots.load({ force: true })
  assert.equal(robots.states.r1.xCm, 120)
  // REST 版本更新时平时也覆盖；失败同样算读过一次。
  request = () => response({ items: [robotState({ xCm: 10, version: 7 })] })
  await robots.load()
  assert.equal(robots.states.r1.xCm, 10)
  request = () => response({ code: 'X', message: '机器人状态加载失败' }, 500)
  await robots.load()
  assert.equal(robots.loaded, true)
  assert.match(robots.error, /机器人状态加载失败/)
})

test('subscribe() 建在 store 作用域：调用方作用域停掉后，长连接恢复仍会补拉', async () => {
  const robots = useRobotStore()
  const devices = useDeviceStore()
  let loads = 0
  request = (path, method) => {
    if (path === '/api/robots' && method === 'GET') {
      loads += 1
      return response({ items: [robotState()] })
    }
    throw new Error('存在未模拟的请求：' + path)
  }
  const { effectScope, nextTick } = await import('vue')
  const owner = effectScope()
  const unsubscribe = owner.run(() => robots.subscribe())
  assert.equal(typeof unsubscribe, 'function')
  owner.stop()
  devices.connection = 'open'
  await nextTick()
  await flush()
  assert.equal(loads, 1)
  assert.equal(robots.states.r1.deviceId, 'r1')
  // 再次调用不重复建订阅；非 open 的变化不触发补拉。
  robots.subscribe()
  devices.connection = 'closed'
  await nextTick()
  await flush()
  assert.equal(loads, 1)
})
