export type RobotStatus = 'idle' | 'cleaning' | 'paused' | 'returning' | 'charging' | 'unreachable'
export type RobotAction = 'start' | 'pause' | 'resume' | 'stop' | 'dock' | 'suction'
/** 吸力档位，从弱到强；影响行进速度与耗电。 */
export type SuctionLevel = 'quiet' | 'standard' | 'strong'

export interface GridPoint {
  xCm: number
  yCm: number
}

export interface TrailPoint extends GridPoint {
  headingDeg: number
  at: string
}

/** 画布上框出的矩形清扫区域，左上角原点，单位厘米。 */
export interface RobotZone {
  xCm: number
  yCm: number
  widthCm: number
  depthCm: number
}

/** 一次清扫的范围：按房间或按区域；都为空表示整层。 */
export interface RobotScope {
  roomIds?: string[]
  /** 只框一块的旧写法；新代码统一读 zones（后端 zones 为空时退回 zone）。 */
  zone?: RobotZone | null
  /** 划区的完整形式：一次可以框好几块。 */
  zones?: RobotZone[]
}

/** 一次清扫任务收尾后的记录（清扫记录）。 */
export interface RobotRun {
  id: string
  deviceId: string
  floorId: string
  startedAt: string
  finishedAt: string
  status: 'completed' | 'partial' | 'stopped' | 'interrupted'
  scope?: RobotScope | null
  coveredCells: number
  totalCells: number
  unreachableCells: number
  cellCm?: number
  durationSeconds: number
  message: string
}

export interface RobotRunList {
  items: RobotRun[]
}

export interface RobotState {
  deviceId: string
  itemId: string
  floorId: string
  name: string
  xCm: number
  yCm: number
  dockXCm?: number | null
  dockYCm?: number | null
  headingDeg: number
  batteryPercent: number
  status: RobotStatus
  coveragePercent: number
  coveredCells: number
  totalCells: number
  unreachableCells?: number
  scope?: RobotScope | null
  /** 栅格边长（厘米）：面积 = 格数 × 边长²。 */
  cellCm?: number
  /** 吸力档位；缺省视为 standard。 */
  suction?: SuctionLevel
  /** 暂停前所在的段（cleaning / returning / charging）：「继续」回到哪一段由它决定；回座、充电段的继续不看电量。 */
  pausedFrom?: 'cleaning' | 'returning' | 'charging' | '' | null
  /** 当前任务的开始时刻（ISO），暂停与回充续扫都算同一个任务；待机时为空。 */
  startedAt?: string | null
  /** 按当前推进方式估算的剩余秒数：行进看剩余路径，充电看差多少电量；暂停与待机为空。 */
  etaSeconds?: number | null
  /** 规划时关着的智能门名称；有不可达格时后端据此点名门，前端据此提示「请先开门」。 */
  closedDoors?: string[]
  path: GridPoint[]
  trail: TrailPoint[]
  message: string
  version: number
  updatedAt: string
}

/**
 * tick 之间的增量事件：省略未变化的 path 与 trail，trailAppend 只带本 tick 新增的轨迹点。
 * 状态迁移、重规划与指令回执仍发送完整 RobotState。
 */
export type RobotStateUpdate = Partial<Omit<RobotState, 'trail'>> & Pick<RobotState, 'deviceId' | 'version'> & {
  trail?: TrailPoint[]
  trailAppend?: TrailPoint[]
}

export interface CoveragePlan {
  floorId: string
  cellCm: number
  columns: number
  rows: number
  freeCells: number
  reachableCells: number
  unreachableCells: number
  targetCells: number
  path: GridPoint[]
  coveragePercent: number
  reachable: boolean
  message: string
  scope?: RobotScope | null
  closedDoors?: string[]
}

export interface RobotList {
  items: RobotState[]
}

export const ROBOT_STATUS_TEXT: Record<RobotStatus, string> = {
  idle: '待机',
  cleaning: '清扫中',
  paused: '已暂停',
  returning: '回充中',
  charging: '充电中',
  // 只在整个任务无法推进时出现（目标一格都到不了），不存在「部分」；部分不可达的任务照常清扫，只在消息里点名。
  unreachable: '不可达',
}

/** 扫地机器人的设备类型标识，与后端 ROBOT_TYPE 一致。 */
export const ROBOT_TYPE_ID = 'builtin.robot_vacuum'
/** 后端自动回充与允许开始清扫的电量下限（%）。 */
export const LOW_BATTERY_PERCENT = 15
/** 与后端 TRAIL_LIMIT 一致：增量追加时按同一上限截断。 */
export const TRAIL_LIMIT = 1200
