import type { SceneAction, SceneActionType } from '@/types/scene'

// 与场景编辑器下拉里的叫法保持一致：用户选的是“设备命令 / 动态温控 / 停止温控 / 机器人指令”，卡片与时间线不能另起名字。
export const sceneActionLabels: Record<SceneActionType, string> = {
  device_command: '设备命令',
  dynamic_temperature: '动态温控',
  stop_temperature: '停止温控',
  robot_command: '机器人指令',
}

// 扫地机器人指令与设备类型标识：与后端 RobotAction / ROBOT_TYPE 一一对应。
export const ROBOT_TYPE_ID = 'builtin.robot_vacuum'
export const ROBOT_ACTIONS = ['start', 'pause', 'resume', 'stop', 'dock'] as const
export type RobotSceneAction = (typeof ROBOT_ACTIONS)[number]
export const robotActionLabels: Record<string, string> = {
  start: '开始清扫',
  pause: '暂停清扫',
  resume: '继续清扫',
  stop: '停止清扫',
  dock: '回充',
}

const capabilityLabels: Record<string, string> = {
  power: '开关',
  brightness: '亮度',
  colorTemperature: '色温',
  targetTemperature: '目标温度',
  mode: '工作模式',
  fanSpeed: '风速',
  opening: '开合度',
  open: '开合',
  locked: '门窗锁',
}

export const modeLabels: Record<string, string> = {
  cool: '制冷',
  heat: '制热',
  fan: '送风',
  dry: '除湿',
  auto: '自动',
}

const fanSpeedLabels: Record<string, string> = {
  low: '低风',
  medium: '中风',
  high: '高风',
  auto: '自动',
}

export function capabilityLabel(key: string): string {
  return capabilityLabels[key] ?? key
}

export function valueLabel(key: string | null | undefined, value: unknown): string {
  if (value == null) return '—'
  if (key === 'locked') return value ? '上锁' : '解锁'
  if (typeof value === 'boolean') return value ? '开启' : '关闭'
  if (key === 'brightness' || key === 'opening') return `${value}%`
  if (key === 'colorTemperature') return `${value} K`
  if (key === 'targetTemperature') return `${value}°C`
  if (key === 'mode') return modeLabels[String(value)] ?? String(value)
  if (key === 'fanSpeed') return fanSpeedLabels[String(value)] ?? String(value)
  return String(value)
}

export function delayLabel(milliseconds: unknown): string {
  if (typeof milliseconds !== 'number' || !Number.isFinite(milliseconds) || milliseconds <= 0) return ''
  return milliseconds < 1000 ? `延时 ${milliseconds} 毫秒` : `延时 ${milliseconds / 1000} 秒`
}

export function actionSummary(
  action: SceneAction,
  rooms?: readonly { id: string; name: string }[],
): string {
  if (action.actionType === 'dynamic_temperature') {
    const strategy = action.parameters.strategy as Record<string, number> | undefined
    return '夏 ' + (strategy?.coolTargetC ?? 26) + '°C · 冬 ' + (strategy?.heatTargetC ?? 20) + '°C'
  }
  if (action.actionType === 'stop_temperature') {
    // 摘要自带动作名：首页 SceneDock 只渲染摘要、不带类型名，这里不能省成“并关机”。
    return action.parameters.powerOff === false ? '停止温控' : '停止温控并关机'
  }
  if (action.actionType === 'robot_command') {
    const label = robotActionLabels[action.capability ?? ''] ?? action.capability ?? ''
    if (action.capability !== 'start') return label
    // 清扫范围：roomIds 缺省或为空表示整层；给不出房间名时退回到数量；划区按块数说。
    const raw = action.parameters.roomIds
    const roomIds = Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : []
    const zones = Array.isArray(action.parameters.zones) ? action.parameters.zones.length : 0
    const parts: string[] = []
    if (roomIds.length) {
      const names = roomIds.map(id => rooms?.find(room => room.id === id)?.name)
      const unknown = names.filter(name => !name).length
      const known = names.filter((name): name is string => Boolean(name))
      // 布局已经加载、却找不到这个房间，才说「已不在」；布局还没出来时只说数量，免得冤枉房间。
      const gone = rooms?.length ? ' 个已不在的房间' : ' 个房间'
      parts.push(unknown ? [...known, unknown + gone].join('、') : known.join('、'))
    }
    if (zones) parts.push('划区 ' + zones + ' 处')
    return label + ' · ' + (parts.length ? parts.join('、') : '整层')
  }
  return `${capabilityLabel(action.capability ?? '')} · ${valueLabel(action.capability, action.value)}`
}
