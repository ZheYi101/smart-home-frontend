import type { SceneAction, SceneActionType } from '@/types/scene'

export const sceneActionLabels: Record<SceneActionType, string> = {
  device_command: '控制设备',
  dynamic_temperature: '启动自动温控',
  stop_temperature: '结束自动温控',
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

export function actionSummary(action: SceneAction): string {
  if (action.actionType === 'dynamic_temperature') {
    const strategy = action.parameters.strategy as Record<string, number> | undefined
    return '夏 ' + (strategy?.coolTargetC ?? 26) + '°C · 冬 ' + (strategy?.heatTargetC ?? 20) + '°C'
  }
  if (action.actionType === 'stop_temperature') {
    return action.parameters.powerOff === false ? '结束自动温控' : '结束温控并关机'
  }
  return `${capabilityLabel(action.capability ?? '')} · ${valueLabel(action.capability, action.value)}`
}
