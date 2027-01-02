import type { RobotStateUpdate } from './robot'
import type {
  EnvironmentMessage,
  SceneRunMessage,
  TemperatureSessionMessage,
} from './scene'

export type CommandStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'timed_out'

export interface DeviceSnapshot {
  deviceId: string
  itemId: string
  floorId: string
  roomId?: string | null
  typeId: string
  name: string
  online: boolean
  values: Record<string, unknown>
  version: number
  updatedAt: string
}

export interface DeviceCommand {
  requestId: string
  deviceId: string
  status: CommandStatus
  capability?: string | null
  value?: unknown
  reason?: string | null
}

export interface DeviceHistoryEntry {
  version: number
  observedAt: string
  online: boolean
  values: Record<string, unknown>
}

export interface DeviceHistory {
  items: DeviceHistoryEntry[]
}

export interface DeviceStateMessage {
  type: 'device.state'
  data: DeviceSnapshot
  at: string
}

export interface DeviceCommandMessage {
  type: 'device.command'
  data: DeviceCommand
  at: string
}

export type DeviceEvent =
  | { type: 'simulation.changed'; data: { deviceId: string } }
  | { type: 'workspace.changed'; data: { scope: 'layout' | 'catalog' | 'scenes' } }
  | DeviceStateMessage
  | DeviceCommandMessage
  | SceneRunMessage
  | EnvironmentMessage
  | TemperatureSessionMessage
  | { type: 'robot.state'; data: RobotStateUpdate; at: string }
