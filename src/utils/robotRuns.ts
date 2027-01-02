/** 清扫记录的面板文案：开始时间用中文相对日期，状态给短标签与胶囊配色。 */

const pad = (value: number): string => String(value).padStart(2, '0')
const dayKey = (date: Date): number => date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate()
const clock = (date: Date): string => `${pad(date.getHours())}:${pad(date.getMinutes())}`

/**
 * 开始时间的中文标签：今天 14:32 / 昨天 09:10；今年内的更早日期给「1 月 1 日 20:05」，
 * 跨年再补上年份。解析失败时原样返回，别让一条坏记录打断整个列表。
 */
export function runTimeLabel(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const key = dayKey(date)
  if (key === dayKey(now)) return `今天 ${clock(date)}`
  if (key === dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return `昨天 ${clock(date)}`
  const day = `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${clock(date)}`
  return date.getFullYear() === now.getFullYear() ? day : `${date.getFullYear()} 年 ${day}`
}

/** 清扫结果的短标签；未知状态原样显示，避免新枚举在前端被吞掉。 */
export function runStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    completed: '完成',
    partial: '部分完成',
    stopped: '已停止',
    interrupted: '中断',
  }
  return labels[status] ?? status
}

/** 状态胶囊配色（复用全局 pill）：完成绿、部分完成琥珀、主动停止中性、被打断红。 */
export function runStatusClass(status: string): string {
  if (status === 'completed') return 'pill pill--good'
  if (status === 'partial') return 'pill pill--warn'
  if (status === 'interrupted') return 'pill pill--danger'
  return 'pill'
}
