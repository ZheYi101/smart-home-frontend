import type { DeviceSnapshot } from '@/types/device'
import type { DeviceCapability } from '@/types/layout'

const labels: Record<string, string> = {
  power: '开关', brightness: '亮度', colorTemperature: '色温', targetTemperature: '目标温度',
  mode: '模式', fanSpeed: '风速', opening: '开合度', open: '开合', locked: '门窗锁',
  status: '状态', batteryPercent: '电量',
}
const options: Record<string, string> = {
  cool: '制冷', heat: '制热', fan: '送风', dry: '除湿', auto: '自动', low: '低', medium: '中', high: '高',
  idle: '待机', cleaning: '清扫中', paused: '已暂停', returning: '回充中', charging: '充电中', unreachable: '不可达',
}

export const capabilityLabel = (key: string) => labels[key] ?? key
export const optionLabel = (value: string) => options[value] ?? value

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
