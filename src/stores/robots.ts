import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { fetchRobotPlan, fetchRobots, sendRobotCommand } from '@/services/robots'
import { useDeviceStore } from '@/stores/devices'
import type { CoveragePlan, RobotAction, RobotState } from '@/types/robot'

export const useRobotStore = defineStore('robots', () => {
  const states = ref<Record<string, RobotState>>({})
  const plans = ref<Record<string, CoveragePlan>>({})
  const busy = ref<string | null>(null)
  const error = ref('')
  let subscribed = false

  const list = computed(() => Object.values(states.value).sort((a, b) => a.name.localeCompare(b.name)))

  function applyState(state: RobotState): void {
    const current = states.value[state.deviceId]
    if (current && current.version > state.version) return
    states.value = { ...states.value, [state.deviceId]: state }
  }

  function subscribe(): () => void {
    if (!subscribed) {
      subscribed = true
      useDeviceStore().subscribe(event => {
        if (event.type === 'robot.state') applyState(event.data)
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
      // 整体替换，避免切换账号或移除机器人后残留旧状态。
      states.value = next
      error.value = ''
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '机器人状态加载失败'
    }
  }

  async function preview(deviceId: string): Promise<CoveragePlan | null> {
    busy.value = deviceId
    try {
      const plan = await fetchRobotPlan(deviceId)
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

  async function command(deviceId: string, action: RobotAction): Promise<RobotState | null> {
    busy.value = deviceId
    try {
      const state = await sendRobotCommand(deviceId, action)
      applyState(state)
      error.value = ''
      return state
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '机器人指令发送失败'
      return null
    } finally {
      busy.value = null
    }
  }

  return { states, plans, list, busy, error, subscribe, forFloor, load, preview, command }
})
