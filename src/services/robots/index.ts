import { getJson, sendJson } from '@/services/http/client'
import type {
  CoveragePlan, RobotAction, RobotList, RobotRunList, RobotScope, RobotState, SuctionLevel,
} from '@/types/robot'
import { scopeIsEmpty } from '@/utils/robotOverlay'

export function fetchRobots(): Promise<RobotList> {
  return getJson<RobotList>('/api/robots')
}

/** 某台机器人的清扫记录，最新在前；接口尚未部署或失败时由调用方静默降级为空态。 */
export function fetchRobotRuns(deviceId: string, limit = 10): Promise<RobotRunList> {
  return getJson<RobotRunList>(`/api/robots/${encodeURIComponent(deviceId)}/runs?limit=${limit}`)
}

/** 预览覆盖路径；scope 为空表示整层。 */
export function fetchRobotPlan(deviceId: string, scope?: RobotScope | null): Promise<CoveragePlan> {
  return sendJson<CoveragePlan>(
    'POST', `/api/robots/${encodeURIComponent(deviceId)}/plan`, scopeIsEmpty(scope) ? undefined : { scope },
  )
}

/** 提交机器人指令；scope 只对 start 生效，吸力档位单独下发，任何状态（含清扫中）都允许。 */
export function sendRobotCommand(
  deviceId: string, action: RobotAction, scope?: RobotScope | null, suction?: SuctionLevel,
): Promise<RobotState> {
  // 吸力指令只带档位；其余指令按是否划了范围决定带不带 scope。
  const body = action === 'suction' ? { action, suction } : scopeIsEmpty(scope) ? { action } : { action, scope }
  return sendJson<RobotState>(
    'POST', `/api/robots/${encodeURIComponent(deviceId)}/commands`,
    body,
  )
}
