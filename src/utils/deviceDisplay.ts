import type { DeviceSnapshot } from '@/types/device'
import type { DeviceCapability } from '@/types/layout'
import { ROBOT_STATUS_TEXT, ROBOT_TYPE_ID, type RobotStatus } from '@/types/robot'

const labels: Record<string, string> = {
  power: '开关', brightness: '亮度', colorTemperature: '色温', targetTemperature: '目标温度',
  mode: '模式', fanSpeed: '风速', opening: '开合度', open: '开合', locked: '门窗锁',
  status: '状态', batteryPercent: '电量',
}
const options: Record<string, string> = {
  cool: '制冷', heat: '制热', fan: '送风', dry: '除湿', auto: '自动', low: '低', medium: '中', high: '高',
}

export const capabilityLabel = (key: string) => labels[key] ?? key
// 机器人状态值与清扫面板共用一份中文文案，避免两处各写一套。
export const optionLabel = (value: string) =>
  ROBOT_STATUS_TEXT[value as RobotStatus] ?? options[value] ?? value

export function valueLabel(capability: DeviceCapability, value: unknown) {
  if (value === undefined || value === null) return '—'
  if (capability.key === 'locked') return value ? '已锁' : '未锁'
  if (capability.key === 'batteryPercent') return Math.round(Number(value)) + (capability.unit ?? '')
  if (typeof value === 'boolean') return value ? '开' : '关'
  return optionLabel(String(value)) + (capability.unit ?? '')
}

export function needsConfirmation(typeId: string, key: string, value: unknown) {
  return (key === 'locked' && value === false) || (key === 'open' && value === true)
    || (typeId === 'builtin.motorized-window' && key === 'opening' && Number(value) > 0)
}

export function confirmationLabel(cap: DeviceCapability, value: unknown) {
  if (cap.key === 'locked') return '解锁'
  if (cap.key === 'open') return '开门'
  return '开窗至 ' + valueLabel(cap, value)
}

export function deviceSummary(device?: DeviceSnapshot) {
  if (!device) return '暂无状态'
  if (!device.online) return '离线'
  const values = device.values
  const parts: string[] = []
  if (device.typeId === ROBOT_TYPE_ID) {
    // 机器人没有「开关」可说：标签写它正在做什么（待机 / 清扫中 / 回充中…），和清扫面板用同一套词。
    if (typeof values.status === 'string') parts.push(optionLabel(values.status))
    if (typeof values.batteryPercent === 'number') parts.push('电量 ' + Math.round(values.batteryPercent) + '%')
    return parts.join(' · ') || '在线'
  }
  if (typeof values.power === 'boolean') parts.push(values.power ? '开' : '关')
  if (typeof values.batteryPercent === 'number') parts.push('电量 ' + Math.round(values.batteryPercent) + '%')
  if (typeof values.open === 'boolean') parts.push(values.open ? '已开' : '已关')
  if (typeof values.opening === 'number') parts.push(values.opening + '%')
  if (typeof values.locked === 'boolean') parts.push(values.locked ? '已锁' : '未锁')
  if (typeof values.brightness === 'number' && values.power !== false) parts.push(values.brightness + '%')
  if (typeof values.targetTemperature === 'number' && values.power !== false) {
    const label = optionLabel(String(values.mode ?? ''))
    parts.push(values.mode === 'dry' || values.mode === 'fan' ? label : label + values.targetTemperature + '°C')
  }
  return parts.join(' · ') || '在线'
}
