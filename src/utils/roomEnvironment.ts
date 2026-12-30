import type {
  AdaptiveDecision, AutomationRun, EnvironmentReading, InjectEnvironmentPayload, RoomAutomation, Season,
} from '@/types/scene'

export const outcomeText: Record<AdaptiveDecision['outcome'], string> = {
  applied: '已执行', kept: '保持', skipped: '已跳过', manual: '手动接管',
  temperature: '优先温控', failed: '未完成', cancelled: '已取消',
}
export const triggerText: Record<AutomationRun['trigger'], string> = {
  once: '单次联动', reading: '新读数', settings: '规则更新', resume: '恢复自动', expired: '接管到期',
}
export const seasonText: Record<Season, string> = { summer: '夏季', winter: '冬季', transition: '过渡季' }

export function acceptsReading(current: EnvironmentReading | undefined, next: EnvironmentReading): boolean {
  if (!current) return true
  if ((current.automation?.version ?? 0) > (next.automation?.version ?? 0)) return false
  if (current.asOf && next.asOf && current.asOf > next.asOf) return false
  if (current.sampleId && current.sampleId > (next.sampleId ?? 0)) return false
  return !current.observedAt || (!!next.observedAt && current.observedAt <= next.observedAt)
}

export function isStale(reading: EnvironmentReading, now: number): boolean {
  if (reading.stale || !reading.observedAt) return true
  return now - Date.parse(reading.observedAt) > 30 * 60_000
}

export function duration(until: string, now: number, limitMinutes: number): string {
  const seconds = Math.min(limitMinutes * 60, Math.max(0, Math.ceil((Date.parse(until) - now) / 1000)))
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

export function timeLabel(at?: string | null, date = false) {
  if (!at) return '暂无读数'
  const d = new Date(at)
  return (date ? (d.getMonth() + 1) + '月' + d.getDate() + '日 ' : '') +
    d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
}

export const presets = [
  { key: 'dim', title: '昏暗', icon: 'sleep' },
  { key: 'wet', title: '潮湿', icon: 'droplet' },
  { key: 'clear', title: '明亮', icon: 'sun' },
  { key: 'away', title: '无人', icon: 'away' },
] as const

// 每个预设只生成传感器读数。最终是否下发、下发给谁，都由服务端决定。
export function presetSample(
  key: typeof presets[number]['key'], roomId: string, rules: RoomAutomation, reading?: EnvironmentReading,
): InjectEnvironmentPayload {
  const dark = Math.min(45, Math.max(0, rules.lightBelowLux - 20))
  const bright = Math.max(380, rules.lightBelowLux + 75)
  const dry = Math.min(52, rules.dryAtPercent - 8)
  const wet = Math.min(100, Math.max(82, rules.dryAtPercent + 5))
  return {
    roomId, indoorTemperature: reading?.indoorTemperature ?? 26,
    outdoorTemperature: reading?.outdoorTemperature ?? 32,
    season: reading?.season ?? 'summer',
    occupied: key !== 'away',
    illuminanceLux: key === 'dim' || key === 'away' ? dark : bright,
    humidityPercent: key === 'wet' || key === 'away' ? wet : dry,
  }
}

export function ruleError(rules: RoomAutomation): string {
  if (!rules.lighting && !rules.drying && !rules.vacantOff && rules.enabled) return '开启联动前请至少选择一条规则。'
  const valid = (n: number, lo: number, hi: number) => Number.isInteger(n) && n >= lo && n <= hi
  if (!valid(rules.lightBelowLux, 1, 5000)) return '光照阈值需为 1 到 5000 之间的整数。'
  if (!valid(rules.dryAtPercent, 40, 95)) return '湿度阈值需为 40 到 95 之间的整数。'
  if (!valid(rules.manualMinutes, 1, 120)) return '接管时长需为 1 到 120 分钟的整数。'
  return ''
}
