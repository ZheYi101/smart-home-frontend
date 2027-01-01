import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { fetchRobotPlan, fetchRobots, sendRobotCommand } from '@/services/robots'
import { useDeviceStore } from '@/stores/devices'
import type { CoveragePlan, RobotAction, RobotScope, RobotState, RobotStateUpdate } from '@/types/robot'
import { mergeRobotState } from '@/utils/robotOverlay'

export const useRobotStore = defineStore('robots', () => {
  const states = ref<Record<string, RobotState>>({})
  const plans = ref<Record<string, CoveragePlan>>({})
  const busy = ref<string | null>(null)
  const error = ref('')
  let subscribed = false

  const list = computed(() => Object.values(states.value).sort((a, b) => a.name.localeCompare(b.name)))

  function applyState(update: RobotStateUpdate): void {
    const current = states.value[update.deviceId]
    const merged = mergeRobotState(current, update)
    if (merged === current) return
    states.value = { ...states.value, [update.deviceId]: merged }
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

  async function command(deviceId: string, action: RobotAction, scope?: RobotScope | null): Promise<RobotState | null> {
    busy.value = deviceId
    try {
      const state = await sendRobotCommand(deviceId, action, scope)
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

  return { states, plans, list, busy, error, subscribe, forFloor, load, preview, forgetPlan, command }
})
