import { getJson, sendJson } from '@/services/http/client'
import type { CoveragePlan, RobotAction, RobotList, RobotState } from '@/types/robot'

export function fetchRobots(): Promise<RobotList> {
  return getJson<RobotList>('/api/robots')
}

export function fetchRobotPlan(deviceId: string): Promise<CoveragePlan> {
  return sendJson<CoveragePlan>('POST', `/api/robots/${encodeURIComponent(deviceId)}/plan`, undefined)
}

export function sendRobotCommand(deviceId: string, action: RobotAction): Promise<RobotState> {
  return sendJson<RobotState>('POST', `/api/robots/${encodeURIComponent(deviceId)}/commands`, { action })
}
