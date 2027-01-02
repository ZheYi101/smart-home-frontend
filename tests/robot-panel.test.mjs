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
