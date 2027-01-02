import { defineStore } from 'pinia'
import { computed, getCurrentScope, ref, watch } from 'vue'
import { fetchRobotPlan, fetchRobotRuns, fetchRobots, sendRobotCommand } from '@/services/robots'
import { useDeviceStore } from '@/stores/devices'
import type {
  CoveragePlan, RobotAction, RobotRun, RobotScope, RobotState, RobotStateUpdate, SuctionLevel,
} from '@/types/robot'
import { mergeRobotState, taskActive } from '@/utils/robotOverlay'

export const useRobotStore = defineStore('robots', () => {
  const states = ref<Record<string, RobotState>>({})
  const plans = ref<Record<string, CoveragePlan>>({})
  const runs = ref<Record<string, RobotRun[]>>({})
  const busy = ref<string | null>(null)
  const error = ref('')
  /** 首次 load() 成功或失败后置真：面板据此区分「还没读到」与「确实没有机器人」。 */
  const loaded = ref(false)
  let subscribed = false
  // 预览请求序号与持有 busy 的那一次预览：序号只增，晚到的旧响应按序号丢弃。
  let previewSequence = 0
  let previewBusy: number | null = null
  // 订阅与重连补拉的 watch 挂在 store 自己的作用域上（随 pinia 一起回收），与调用 subscribe() 的组件无关。
  const storeScope = getCurrentScope()

  const list = computed(() => Object.values(states.value).sort((a, b) => a.name.localeCompare(b.name)))

  function applyState(update: RobotStateUpdate): void {
    const current = states.value[update.deviceId]
    const merged = mergeRobotState(current, update)
    if (merged === current) return
    states.value = { ...states.value, [update.deviceId]: merged }
    // 后端在任务收尾时写清扫记录：扫完的那条在转入回充 / 充电那一刻写下，叫停、被打断的在指令或收尾里写下。
    // 所以清扫段结束与整个任务转出进行态时各补拉一次历史；暂停、进行中的迁移与重复、迟到的快照都不会触发请求。
    const swept = current?.status === 'cleaning' && (merged.status === 'returning' || merged.status === 'charging')
    if (current && (swept || (taskActive(current.status) && !taskActive(merged.status)))) void loadRuns(update.deviceId)
  }

  /** 只建一次订阅；组件卸载不会让它失效（早先 watch 建在第一个调用它的组件作用域里，卸载后重连就不再补拉）。 */
  function subscribe(): () => void {
    if (!subscribed) {
      subscribed = true
      const devices = useDeviceStore()
      const bind = () => {
        devices.subscribe(event => {
          if (event.type === 'robot.state') applyState(event.data)
        })
        // 断线期间会错过 tick 和状态迁移，长连接恢复后用 REST 快照补齐，再由新事件续上。
        watch(() => devices.connection, value => {
          if (value === 'open') void load({ force: true })
        })
      }
      // 组件作用域可能正处在激活状态（onMounted 里调用），显式切到 store 作用域再建 watch。
      if (storeScope) storeScope.run(bind)
      else bind()
    }
    return () => { /* 全局事件总线随设备长连接存活 */ }
  }

  function forFloor(floorId: string | undefined): RobotState[] {
    return floorId ? list.value.filter(robot => robot.floorId === floorId) : list.value
  }

  /**
   * REST 快照合并进本地状态。后端只在落库时递增版本号（每 8 个 tick 一次），WS 增量事件与 REST 快照
   * 常是同一版本但内容不同——WS 的更新。所以平时只在 REST 版本严格更新时才覆盖；
   * 重连补拉（force）以 REST 为准，除非本地版本更新。
   */
  async function load(options: { force?: boolean } = {}): Promise<void> {
    try {
      const response = await fetchRobots()
      const next: Record<string, RobotState> = {}
      for (const state of response.items) {
        const current = states.value[state.deviceId]
        const stale = current && (current.version > state.version
          || (current.version === state.version && !options.force))
        next[state.deviceId] = stale ? current : state
      }
      // 整体替换，避免切换账号或移除机器人后残留旧状态；预览也只保留仍在列表里的机器人。
      states.value = next
      const alive = new Set(Object.keys(next))
      plans.value = Object.fromEntries(Object.entries(plans.value).filter(([id]) => alive.has(id)))
      error.value = ''
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '机器人状态加载失败'
    } finally {
      // 成功或失败都算「读过一次」，面板不再把没加载完显示成「还没有机器人」。
      loaded.value = true
    }
  }

  /** 拉取某台机器人的清扫记录；接口没部署或临时失败都保持安静，面板自会显示空态。 */
  async function loadRuns(deviceId: string, limit = 10): Promise<void> {
    try {
      const list = await fetchRobotRuns(deviceId, limit)
      runs.value = { ...runs.value, [deviceId]: list.items }
    } catch {
      // 历史记录是辅助信息，不值得为它弹错误横幅。
    }
  }

  /** 预览覆盖路径。多框划区每追加一块就重发一次，只采纳最新一次请求的结果，旧响应晚到直接丢弃。 */
  async function preview(deviceId: string, scope?: RobotScope | null): Promise<CoveragePlan | null> {
    const sequence = ++previewSequence
    busy.value = deviceId
    previewBusy = sequence
    try {
      const plan = await fetchRobotPlan(deviceId, scope)
      if (sequence !== previewSequence) return null
      plans.value = { ...plans.value, [deviceId]: plan }
      error.value = ''
      return plan
    } catch (cause) {
      if (sequence !== previewSequence) return null
      error.value = cause instanceof Error ? cause.message : '路径规划失败'
      return null
    } finally {
      // busy 跟着最新请求走：被丢弃的旧请求不复位、也不延长；被 forgetPlan 作废的那次由 forgetPlan 复位。
      if (previewBusy === sequence) {
        previewBusy = null
        busy.value = null
      }
    }
  }

  /** 清掉预览；在途的预览请求一并作废，免得清掉之后晚到的响应又把旧范围画回来。 */
  function forgetPlan(deviceId: string): void {
    ++previewSequence
    if (previewBusy !== null && busy.value === deviceId) {
      // 作废的请求不会再走复位，这里替它把 busy 放掉。
      previewBusy = null
      busy.value = null
    }
    if (!(deviceId in plans.value)) return
    const next = { ...plans.value }
    delete next[deviceId]
    plans.value = next
  }

  async function command(
    deviceId: string, action: RobotAction, scope?: RobotScope | null, suction?: SuctionLevel,
  ): Promise<RobotState | null> {
    busy.value = deviceId
    try {
      const state = await sendRobotCommand(deviceId, action, scope, suction)
      applyState(state)
      error.value = ''
      // 任务一开始预览就没有意义了：画布上的预览虚线要让位给真实路径，面板也改显示进度。
      if (action === 'start') forgetPlan(deviceId)
      return state
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '机器人指令发送失败'
      return null
    } finally {
      busy.value = null
    }
  }

  // applyState 暴露给事件与测试使用（同 scenes.applyRun 的先例）。
  return {
    states, plans, runs, list, busy, error, loaded, subscribe, forFloor, load, preview, forgetPlan, command, loadRuns,
    applyState,
  }
})
