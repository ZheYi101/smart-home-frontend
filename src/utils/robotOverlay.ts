import {
  LOW_BATTERY_PERCENT,
  ROBOT_STATUS_TEXT,
  TRAIL_LIMIT,
  type GridPoint,
  type RobotAction,
  type RobotScope,
  type RobotState,
  type RobotStateUpdate,
  type RobotStatus,
  type RobotZone,
} from '@/types/robot'

export interface RoomOption {
  id: string
  name: string
}

export interface PointLike {
  xCm: number
  yCm: number
}

const polylineCache = new WeakMap<readonly GridPoint[], string>()

/** 把点列拼成 SVG polyline 的 points 字符串。按数组引用缓存：path 不变就不重新拼接上千个点。 */
export function polylinePoints(points: readonly GridPoint[] | undefined | null): string {
  if (!points || points.length === 0) return ''
  const hit = polylineCache.get(points)
  if (hit !== undefined) return hit
  const value = points.map(point => `${point.xCm},${point.yCm}`).join(' ')
  polylineCache.set(points, value)
  return value
}

/**
 * 合并一条 robot.state：完整快照直接覆盖，增量只覆盖携带的字段，
 * trailAppend 追加到现有轨迹末尾并按上限截断。迟到的旧版本直接丢弃。
 */
export function mergeRobotState(current: RobotState | undefined, update: RobotStateUpdate): RobotState {
  if (current && current.version > update.version) return current
  const merged: RobotState = { ...(current ?? (update as RobotState)), ...update }
  if (update.trail === undefined && update.trailAppend) {
    merged.trail = [...(current?.trail ?? []), ...update.trailAppend].slice(-TRAIL_LIMIT)
  }
  delete (merged as { trailAppend?: unknown }).trailAppend
  return merged
}

/** 实时位置是否停在充电座上（允许 2 cm 的吸附误差）。 */
export function atDock(state: Pick<RobotState, 'xCm' | 'yCm' | 'dockXCm' | 'dockYCm'>): boolean {
  if (state.dockXCm == null || state.dockYCm == null) return false
  return Math.hypot(state.xCm - state.dockXCm, state.yCm - state.dockYCm) < 2
}

export type ActionState = 'hidden' | 'disabled' | 'ready'

/** 暂停前所在的段；旧快照没有 pausedFrom 时按清扫段算。 */
export type ResumeLeg = 'cleaning' | 'returning' | 'charging'

/** 「继续」会回到哪一段：回座 / 充电段的继续不费电，不受电量下限约束。 */
export function resumeLeg(state: Pick<RobotState, 'status'> & Partial<Pick<RobotState, 'pausedFrom'>>): ResumeLeg {
  return state.pausedFrom === 'returning' || state.pausedFrom === 'charging' ? state.pausedFrom : 'cleaning'
}

/** 面板按钮规则：按状态决定显隐，按权限、在线与电量决定可用。 */
export function robotActions(
  state: Pick<RobotState, 'status' | 'batteryPercent' | 'xCm' | 'yCm' | 'dockXCm' | 'dockYCm'>
    & Partial<Pick<RobotState, 'pausedFrom'>>,
  online: boolean,
  canOperate = true,
): Record<RobotAction, ActionState> {
  const idle = state.status === 'idle' || state.status === 'unreachable'
  const low = state.batteryPercent < LOW_BATTERY_PERCENT
  const docked = idle && atDock(state) && state.batteryPercent >= 99
  // 只有继续清扫才费电：回座 / 充电途中暂停后，电量再低也放行（后端同样只卡清扫段）。
  const lowForResume = low && resumeLeg(state) === 'cleaning'
  // 成员只能看：后端对机器人指令要求管理员，这里提前把按钮禁用并说明原因，而不是等 403。
  const act = (allowed: boolean): ActionState => !canOperate || !allowed ? 'disabled' : 'ready'
  return {
    start: idle ? act(online && !low) : 'hidden',
    pause: state.status === 'cleaning' || state.status === 'returning' ? act(true) : 'hidden',
    resume: state.status === 'paused' ? act(online && !lowForResume) : 'hidden',
    stop: idle ? 'hidden' : act(true),
    // 吸力档位不是面板上的动作按钮，由专门的档位选择器下发。
    suction: 'hidden',
    // 回充中已经在回座的路上了，再点回充没有意义。
    dock: act(online && state.status !== 'charging' && state.status !== 'returning' && !docked),
  }
}

/** 禁用按钮的原因，用作 title 提示；可用时返回空串。 */
export function actionHint(
  state: Pick<RobotState, 'status' | 'batteryPercent'> & Partial<Pick<RobotState, 'pausedFrom'>>,
  action: RobotAction,
  online: boolean,
  canOperate = true,
): string {
  if (!canOperate) return '只有住宅所有者能操作机器人'
  if (!online) return '设备离线'
  if (action === 'start' || (action === 'resume' && resumeLeg(state) === 'cleaning')) {
    if (state.batteryPercent < LOW_BATTERY_PERCENT) return `电量低于 ${LOW_BATTERY_PERCENT}%，请先回充`
  }
  if (action === 'dock') {
    if (state.status === 'charging') return '正在充电'
    if (state.status === 'returning') return '正在返回充电座'
    if (state.status === 'idle' && state.batteryPercent >= 99) return '电量充足，无需回充'
    // 暂停中点回充是手动回充：只充电不续扫，会放弃当前任务的断点（回座段暂停时尤其容易误点）。
    if (state.status === 'paused') return '手动回充只充电、不再继续清扫'
  }
  return ''
}

export const statusText = (status: RobotStatus) => ROBOT_STATUS_TEXT[status] ?? status

/** 画布状态色：清扫绿、暂停灰、回充琥珀、充电蓝、不可达红。 */
const STATUS_TONE: Record<RobotStatus, string> = {
  idle: 'idle', cleaning: 'cleaning', paused: 'paused', returning: 'returning', charging: 'charging', unreachable: 'unreachable',
}
export const statusTone = (status: RobotStatus) => STATUS_TONE[status] ?? 'idle'

/** 任务尚未收尾的状态（含暂停）：面板按此显示「已运行」时长，首页按此判断何时弹收尾提示。 */
export const taskActive = (status: RobotStatus | undefined) =>
  status === 'cleaning' || status === 'paused' || status === 'returning' || status === 'charging'

/** 格数换算成面积（平方米，保留一位小数）。 */
export function areaM2(cells: number, cellCm = 25): number {
  return Math.round(cells * (cellCm / 100) ** 2 * 10) / 10
}

/** 秒数格式化为 m:ss；超过一小时也继续累加分（如 65:05），够演示与日常看。 */
export function formatDuration(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

export function scopeIsEmpty(scope?: RobotScope | null): boolean {
  return !scope || (!scope.roomIds?.length && !scope.zone && !scope.zones?.length)
}

export function scopeRooms(scope: RobotScope | null | undefined): string[] {
  return scope?.roomIds ?? []
}

const meters = (cm: number) => Math.round(cm / 10) / 10

export function zoneLabel(zone: RobotZone): string {
  return `划区 ${meters(zone.widthCm)}×${meters(zone.depthCm)} m`
}

/** 范围里的全部矩形：优先读 zones，旧状态只有单块 zone 时包成一块。 */
export function scopeZones(scope: RobotScope | null | undefined): RobotZone[] {
  if (scope?.zones?.length) return scope.zones
  return scope?.zone ? [scope.zone] : []
}

/** 两个范围是否同一块地：房间 id 与划区都按集合比（顺序无关、重复不计），都为空就是同一整层。 */
export function sameScope(a: RobotScope | null | undefined, b: RobotScope | null | undefined): boolean {
  const rooms = (scope: RobotScope | null | undefined) => [...new Set(scopeRooms(scope))].sort().join('\u0000')
  const boxes = (scope: RobotScope | null | undefined) => scopeZones(scope)
    .map(zone => [zone.xCm, zone.yCm, zone.widthCm, zone.depthCm].join(',')).sort().join(';')
  return rooms(a) === rooms(b) && boxes(a) === boxes(b)
}

/** 多块划区的合并文案：一块沿用单框写法；多块给数量，超过三块只列前三块并以「等」收尾。 */
export function zonesLabel(zones: readonly RobotZone[]): string {
  if (!zones?.length) return ''
  if (zones.length === 1) return zoneLabel(zones[0])
  const listed = zones.slice(0, 3).map(zone => `${meters(zone.widthCm)}×${meters(zone.depthCm)} m`)
  return `划区 ${zones.length} 处 · ${listed.join('、')}${zones.length > 3 ? ' 等' : ''}`
}

/** 范围的中文描述：整层 / 房间名 / 划区尺寸；房间与划区同时给定时合并列出。 */
export function scopeLabel(scope: RobotScope | null | undefined, rooms: readonly RoomOption[]): string {
  if (scopeIsEmpty(scope)) return '整层'
  const zones = scopeZones(scope)
  const names = new Map(rooms.map(room => [room.id, room.name]))
  const listed = (scope?.roomIds ?? []).map(id => names.get(id) ?? '').filter(Boolean)
  const parts = [
    ...(listed.length ? [listed.join('、')] : []),
    ...(zones.length ? [zonesLabel(zones)] : []),
  ]
  if (parts.length) return parts.join('、')
  const count = scope?.roomIds?.length ?? 0
  return count ? `${count} 个房间` : '整层'
}

/**
 * 由按下与松开两点得到归一化的划区矩形；宽高都小于 minCm 视为点击，返回 null。
 */
export function zoneFromPoints(a: PointLike, b: PointLike, minCm = 25): RobotZone | null {
  const width = Math.abs(b.xCm - a.xCm)
  const depth = Math.abs(b.yCm - a.yCm)
  if (width < minCm && depth < minCm) return null
  return {
    xCm: Math.round(Math.min(a.xCm, b.xCm)),
    yCm: Math.round(Math.min(a.yCm, b.yCm)),
    widthCm: Math.round(Math.max(width, minCm)),
    depthCm: Math.round(Math.max(depth, minCm)),
  }
}

/** 房间切换：已选则取消，否则加入；清空表示整层。切到房间时丢掉已框的矩形。 */
export function toggleRoom(scope: RobotScope | null | undefined, roomId: string): RobotScope {
  const current = scope?.zone || scope?.zones?.length ? [] : scopeRooms(scope)
  const next = current.includes(roomId) ? current.filter(id => id !== roomId) : [...current, roomId]
  return { roomIds: next }
}

export const wholeFloorScope = (): RobotScope => ({ roomIds: [] })
