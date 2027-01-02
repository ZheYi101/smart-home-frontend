export type SceneKind = 'home' | 'away' | 'sleep' | 'custom'
export type SceneActionType = 'device_command' | 'dynamic_temperature' | 'stop_temperature' | 'robot_command'
export type SceneRunStatus =
  | 'pending'
  | 'running'
  | 'succeeded'
  | 'partial'
  | 'failed'
  | 'skipped'
export type SceneStepStatus =
  | 'pending'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'timed_out'
  | 'skipped'
export type Season = 'summer' | 'winter' | 'transition'

export interface SceneConditions {
  requireConfirmedEmpty: boolean
  requireAnyDeviceOnline: boolean
}

export interface SceneAction {
  position: number
  actionType: SceneActionType
  deviceId: string
  deviceName?: string | null
  roomId?: string | null
  capability?: string | null
  value?: unknown
  delayMs: number
  parameters: Record<string, unknown>
}

export interface Scene {
  id: string
  kind: SceneKind
  name: string
  enabled: boolean
  conditions: SceneConditions
  actions: SceneAction[]
  updatedAt: string
}

export interface SceneList {
  items: Scene[]
}

export interface SceneActionInput {
  actionType: SceneActionType
  deviceId: string
  capability?: string | null
  value?: unknown
  delayMs: number
  parameters?: Record<string, unknown>
}

export interface SaveScenePayload {
  name?: string
  enabled: boolean
  conditions: SceneConditions
  actions: SceneActionInput[]
}

export interface CreateScenePayload extends SaveScenePayload {
  name: string
}

export interface SceneRunStep {
  position: number
  status: SceneStepStatus
  actionType?: SceneActionType | null
  deviceId?: string | null
  deviceName?: string | null
  reason?: string | null
  details: Record<string, unknown>
  startedAt?: string | null
  finishedAt?: string | null
}

export interface SceneRun {
  id: string
  sceneId: string
  sceneName: string
  sceneKind: SceneKind
  status: SceneRunStatus
  version: number
  context: Record<string, unknown>
  reason?: string | null
  steps: SceneRunStep[]
  createdAt: string
  finishedAt?: string | null
}

export interface SceneRunAccepted {
  runId: string
  sceneId: string
  status: SceneRunStatus
}

export interface SceneRunList {
  items: SceneRun[]
}

export interface RoomAutomation {
  version: number
  enabled: boolean
  lighting: boolean
  drying: boolean
  vacantOff: boolean
  lightBelowLux: number
  dryAtPercent: number
  manualMinutes: number
}

export interface ManualHold {
  deviceId: string
  deviceName: string
  version: number
  until: string
}

export interface AdaptiveDecision {
  deviceId: string | null
  deviceName: string
  outcome: 'applied' | 'kept' | 'skipped' | 'manual' | 'temperature' | 'failed' | 'cancelled'
  reason: string
}

export interface AutomationRun {
  at: string
  trigger: 'reading' | 'once' | 'settings' | 'resume' | 'expired'
  settings: RoomAutomation
  results: AdaptiveDecision[]
}

export interface EnvironmentHistoryEntry extends Omit<EnvironmentReading, 'roomName' | 'stale'> {
  runs: AutomationRun[]
}

export interface EnvironmentReading {
  asOf?: string
  automation?: RoomAutomation
  lastRun?: AutomationRun | null
  holds?: ManualHold[]
  sampleId?: number | null
  illuminanceLux?: number | null
  occupied?: boolean | null
  decisions?: string[]
  roomId: string
  roomName: string
  indoorTemperature?: number | null
  outdoorTemperature?: number | null
  humidityPercent?: number | null
  season?: Season | null
  observedAt?: string | null
  source?: string | null
  stale: boolean
  ageSeconds?: number | null
}

export interface EnvironmentList {
  items: EnvironmentReading[]
}

export interface InjectEnvironmentPayload {
  illuminanceLux?: number | null
  occupied?: boolean | null
  adaptive?: boolean
  roomId: string
  indoorTemperature: number
  outdoorTemperature: number
  humidityPercent: number
  season?: Season | null
}

export interface TemperatureSession {
  id: string
  deviceId: string
  deviceName: string
  roomId: string
  roomName: string
  runId: string
  mode: 'cool' | 'heat'
  targetC: number
  calculation: Record<string, unknown>
  startedAt: string
  endedAt?: string | null
  lastDecision?: Record<string, unknown> | null
}

export interface TemperatureSessionList {
  items: TemperatureSession[]
}

export interface TemperatureSessionEvent extends TemperatureSession {
  status: 'active' | 'ended'
  reason?: string
}

export interface SceneRunMessage {
  type: 'scene.run'
  data: SceneRun
  at: string
}

export interface EnvironmentMessage {
  type: 'env.updated'
  data: EnvironmentReading
  at: string
}

export interface TemperatureSessionMessage {
  type: 'temperature.session'
  data: TemperatureSessionEvent
  at: string
}
