export type RobotStatus = 'idle' | 'cleaning' | 'paused' | 'returning' | 'charging' | 'unreachable'
export type RobotAction = 'start' | 'pause' | 'resume' | 'stop' | 'dock'

export interface GridPoint {
  xCm: number
  yCm: number
}

export interface TrailPoint extends GridPoint {
  headingDeg: number
  at: string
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
  path: GridPoint[]
  trail: TrailPoint[]
  message: string
  version: number
  updatedAt: string
}

export interface CoveragePlan {
  floorId: string
  cellCm: number
  columns: number
  rows: number
  freeCells: number
  reachableCells: number
  unreachableCells: number
  path: GridPoint[]
  coveragePercent: number
  reachable: boolean
  message: string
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
  unreachable: '部分不可达',
}
