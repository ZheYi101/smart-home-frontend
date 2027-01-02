import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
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
  let subscribed = false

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

  function subscribe(): () => void {
    if (!subscribed) {
      subscribed = true
      const devices = useDeviceStore()
      devices.subscribe(event => {
        if (event.type === 'robot.state') applyState(event.data)
      })
      // 断线期间会错过 tick 和状态迁移，长连接恢复后用 REST 快照补齐，再由新事件续上。
      watch(() => devices.connection, value => {
        if (value === 'open') void load()
      })
    }
    return () => { /* 全局事件总线随设备长连接存活 */ }
  }

  function forFloor(floorId: string | undefined): RobotState[] {
    return floorId ? list.value.filter(robot => robot.floorId === floorId) : list.value
  }

  async function load(): Promise<void> {
    try {
      const response = await fetchRobots()
      const next: Record<string, RobotState> = {}
      for (const state of response.items) {
        const current = states.value[state.deviceId]
        next[state.deviceId] = current && current.version > state.version ? current : state
      }
      // 整体替换，避免切换账号或移除机器人后残留旧状态；预览也只保留仍在列表里的机器人。
      states.value = next
      const alive = new Set(Object.keys(next))
      plans.value = Object.fromEntries(Object.entries(plans.value).filter(([id]) => alive.has(id)))
      error.value = ''
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '机器人状态加载失败'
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

  async function preview(deviceId: string, scope?: RobotScope | null): Promise<CoveragePlan | null> {
    busy.value = deviceId
    try {
      const plan = await fetchRobotPlan(deviceId, scope)
      plans.value = { ...plans.value, [deviceId]: plan }
      error.value = ''
      return plan
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '路径规划失败'
      return null
    } finally {
      busy.value = null
    }
  }

  function forgetPlan(deviceId: string): void {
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
    states, plans, runs, list, busy, error, subscribe, forFloor, load, preview, forgetPlan, command, loadRuns, applyState,
  }
})
