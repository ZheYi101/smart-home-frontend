import { getJson, sendJson } from '@/services/http/client'
import type {
  CreateScenePayload,
  EnvironmentList,
  EnvironmentHistoryEntry,
  RoomAutomation,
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

function roomPath(roomId: string) {
  return '/api/env/rooms/' + encodeURIComponent(roomId)
}

export async function fetchRoomHistory(roomId: string): Promise<EnvironmentHistoryEntry[]> {
  return (await getJson<{ items: EnvironmentHistoryEntry[] }>(roomPath(roomId) + '/history?limit=20')).items
}

export function saveRoomAutomation(roomId: string, rules: RoomAutomation) {
  return sendJson<EnvironmentReading>('PUT', roomPath(roomId) + '/automation', rules)
}

export function resumeRoomDevice(roomId: string, deviceId: string, version: number) {
  return sendJson<EnvironmentReading>('POST', roomPath(roomId) + '/devices/' + encodeURIComponent(deviceId) + '/resume', { version })
}

export function injectEnvironment(payload: InjectEnvironmentPayload): Promise<EnvironmentReading> {
  return sendJson<EnvironmentReading>('POST', '/api/simulation/environment', payload)
}

export async function fetchTemperatureSessions(roomId?: string): Promise<TemperatureSession[]> {
  const query = roomId ? `?roomId=${encodeURIComponent(roomId)}` : ''
  const result = await getJson<TemperatureSessionList>(`/api/temperature/sessions${query}`)
  return result.items
}
