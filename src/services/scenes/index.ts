import { getJson, sendJson } from '@/services/http/client'
import type {
  CreateScenePayload,
  EnvironmentList,
  EnvironmentReading,
  InjectEnvironmentPayload,
  SaveScenePayload,
  Scene,
  SceneList,
  SceneRun,
  SceneRunAccepted,
  SceneRunList,
  TemperatureSession,
  TemperatureSessionList,
} from '@/types/scene'

export async function fetchScenes(): Promise<Scene[]> {
  const result = await getJson<SceneList>('/api/scenes')
  return result.items
}

export function createScene(payload: CreateScenePayload): Promise<Scene> {
  return sendJson<Scene>('POST', '/api/scenes', payload)
}

export function saveScene(sceneId: string, payload: SaveScenePayload): Promise<Scene> {
  return sendJson<Scene>('PUT', `/api/scenes/${encodeURIComponent(sceneId)}`, payload)
}

export function runScene(
  sceneId: string,
  requestId: string,
  context: Record<string, unknown> = {},
): Promise<SceneRunAccepted> {
  return sendJson<SceneRunAccepted>('POST', `/api/scenes/${encodeURIComponent(sceneId)}/run`, {
    requestId,
    context,
  })
}

export function fetchSceneRun(runId: string): Promise<SceneRun> {
  return getJson<SceneRun>(`/api/scene-runs/${encodeURIComponent(runId)}`)
}

export async function fetchSceneRuns(sceneId: string, limit = 1): Promise<SceneRun[]> {
  const result = await getJson<SceneRunList>(
    `/api/scenes/${encodeURIComponent(sceneId)}/runs?limit=${limit}`,
  )
  return result.items
}

export async function fetchEnvironment(): Promise<EnvironmentReading[]> {
  const result = await getJson<EnvironmentList>('/api/env/latest')
  return result.items
}

export function injectEnvironment(payload: InjectEnvironmentPayload): Promise<EnvironmentReading> {
  return sendJson<EnvironmentReading>('POST', '/api/simulation/environment', payload)
}

export async function fetchTemperatureSessions(roomId?: string): Promise<TemperatureSession[]> {
  const query = roomId ? `?roomId=${encodeURIComponent(roomId)}` : ''
  const result = await getJson<TemperatureSessionList>(`/api/temperature/sessions${query}`)
  return result.items
}
