import { getJson, sendJson } from '@/services/http/client'
import type { CoveragePlan, RobotAction, RobotList, RobotScope, RobotState } from '@/types/robot'
import { scopeIsEmpty } from '@/utils/robotOverlay'

export function fetchRobots(): Promise<RobotList> {
  return getJson<RobotList>('/api/robots')
}

/** 预览覆盖路径；scope 为空表示整层。 */
export function fetchRobotPlan(deviceId: string, scope?: RobotScope | null): Promise<CoveragePlan> {
  return sendJson<CoveragePlan>(
    'POST', `/api/robots/${encodeURIComponent(deviceId)}/plan`, scopeIsEmpty(scope) ? undefined : { scope },
  )
}

/** 提交机器人指令；scope 只对 start 生效，决定本次清扫的范围。 */
export function sendRobotCommand(
  deviceId: string, action: RobotAction, scope?: RobotScope | null,
): Promise<RobotState> {
  return sendJson<RobotState>(
    'POST', `/api/robots/${encodeURIComponent(deviceId)}/commands`,
    scopeIsEmpty(scope) ? { action } : { action, scope },
  )
}
