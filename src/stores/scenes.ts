import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useDeviceStore } from '@/stores/devices'
import {
  createScene,
  fetchEnvironment,
  fetchSceneRun,
  fetchSceneRuns,
  fetchScenes,
  fetchTemperatureSessions,
  injectEnvironment,
  saveRoomAutomation,
  resumeRoomDevice,
  runScene,
  saveScene,
} from '@/services/scenes'
import type { DeviceEvent } from '@/types/device'
import type {
  CreateScenePayload,
  EnvironmentReading,
  InjectEnvironmentPayload,
  RoomAutomation,
  ManualHold,
  SaveScenePayload,
  Scene,
  SceneRun,
  TemperatureSession,
  TemperatureSessionEvent,
} from '@/types/scene'

import { acceptsReading } from '@/utils/roomEnvironment'

const TERMINAL = new Set(['succeeded', 'partial', 'failed', 'skipped'])

interface SnapshotLoad {
  environmentUpdates: Map<string, EnvironmentReading>
  sessionUpdates: Map<string, TemperatureSessionEvent>
}

function newRequestId(): string {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `scene-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function delay(milliseconds: number): Promise<void> {
  return new Promise(resolve => window.setTimeout(resolve, milliseconds))
}

export const useSceneStore = defineStore('scenes', () => {
  const scenes = ref<Scene[]>([])
  const environment = ref<EnvironmentReading[]>([])
  const sessions = ref<TemperatureSession[]>([])
  const runs = ref<Record<string, SceneRun>>({})
  const running = ref<Record<string, boolean>>({})
  const loading = ref(false)
  const loaded = ref(false)
  const error = ref('')

  let unsubscribe: (() => void) | undefined
  let snapshotLoad: SnapshotLoad | undefined
  let scenesVersion = 0
  let disposed = false

  function ensureSubscribed(): void {
    disposed = false
    if (unsubscribe) return
    unsubscribe = useDeviceStore().subscribe(handleEvent)
  }

  function handleEvent(event: DeviceEvent): void {
    if (event.type === 'scene.run') applyRun(event.data)
    else if (event.type === 'env.updated') {
      snapshotLoad?.environmentUpdates.set(event.data.roomId, event.data)
      applyEnvironment(event.data)
    } else if (event.type === 'temperature.session') {
      snapshotLoad?.sessionUpdates.set(event.data.id, event.data)
      applySession(event.data)
    }
  }

  function applyRun(run: SceneRun): void {
    const current = runs.value[run.id]
    if (current && current.version > run.version) return
    runs.value = { ...runs.value, [run.id]: run }
  }

  function applyEnvironment(reading: EnvironmentReading): void {
    const index = environment.value.findIndex(item => item.roomId === reading.roomId)
    const current = environment.value[index]
    if (!acceptsReading(current, reading)) return
    if (index === -1) environment.value = [...environment.value, reading]
    else {
      const next = [...environment.value]
      next[index] = reading
      environment.value = next
    }
  }

  function applySession(event: TemperatureSessionEvent): void {
    if (event.status === 'ended') {
      sessions.value = sessions.value.filter(item => item.id !== event.id)
      return
    }
    const session = event as TemperatureSession
    const index = sessions.value.findIndex(item => item.id === session.id)
    if (index === -1) sessions.value = [...sessions.value, session]
    else {
      const next = [...sessions.value]
      next[index] = session
      sessions.value = next
    }
  }

  async function load(): Promise<void> {
    ensureSubscribed()
    const version = scenesVersion
    const snapshot: SnapshotLoad = { environmentUpdates: new Map(), sessionUpdates: new Map() }
    snapshotLoad = snapshot
    loading.value = true
    try {
      const [sceneList, readings, activeSessions] = await Promise.all([
        fetchScenes(),
        fetchEnvironment(),
        fetchTemperatureSessions(),
      ])
      if (snapshotLoad !== snapshot) return
      if (version === scenesVersion) scenes.value = sceneList
      mergeReadings(readings)
      sessions.value = activeSessions
      for (const reading of snapshot.environmentUpdates.values()) applyEnvironment(reading)
      for (const event of snapshot.sessionUpdates.values()) applySession(event)
      const latest = await Promise.all(
        sceneList.map(scene => fetchSceneRuns(scene.id, 1).catch(() => [])),
      )
      if (snapshotLoad !== snapshot) return
      for (const list of latest) {
        for (const run of list) applyRun(run)
      }
      loaded.value = true
      error.value = ''
    } catch (cause) {
      if (snapshotLoad === snapshot) {
        error.value = cause instanceof Error ? cause.message : '场景数据加载失败'
      }
    } finally {
      if (snapshotLoad === snapshot) {
        snapshotLoad = undefined
        loading.value = false
      }
    }
  }

  function mergeReadings(readings: EnvironmentReading[]) {
    const previous = new Map(environment.value.map(r => [r.roomId, r]))
    environment.value = readings.map(reading => {
      const existing = previous.get(reading.roomId)
      return existing && !acceptsReading(existing, reading) ? existing : reading
    })
  }

  async function refreshEnvironment(): Promise<void> {
    try {
      const readings = await fetchEnvironment()
      if (!disposed) mergeReadings(readings)
    } catch {
      // Keep the last readings; the WebSocket event will refresh them.
    }
  }

  async function refreshSessions(): Promise<void> {
    try {
      sessions.value = await fetchTemperatureSessions()
    } catch {
      // Keep the last session list.
    }
  }

  async function save(sceneId: string, payload: SaveScenePayload): Promise<Scene> {
    const updated = await saveScene(sceneId, payload)
    scenesVersion += 1
    scenes.value = scenes.value.map(scene => (scene.id === updated.id ? updated : scene))
    return updated
  }

  async function create(payload: CreateScenePayload): Promise<Scene> {
    const created = await createScene(payload)
    scenesVersion += 1
    scenes.value = [...scenes.value.filter(item => item.id !== created.id), created]
    return created
  }

  async function execute(
    sceneId: string,
    context: Record<string, unknown> = {},
  ): Promise<SceneRun> {
    ensureSubscribed()
    if (running.value[sceneId]) throw new Error('场景正在执行。')
    running.value = { ...running.value, [sceneId]: true }
    try {
      const accepted = await runScene(sceneId, newRequestId(), context)
      const result = await waitForRun(accepted.runId)
      const devices = useDeviceStore()
      if (devices.connection !== 'open') await devices.load()
      return result
    } finally {
      running.value = { ...running.value, [sceneId]: false }
    }
  }

  async function waitForRun(runId: string): Promise<SceneRun> {
    // 场景可包含超过半分钟的延迟，只有服务端能宣布终态。
    let failures = 0
    let nextRead = 0
    while (!disposed) {
      const current = runs.value[runId]
      if (current && TERMINAL.has(current.status)) return current
      if (Date.now() >= nextRead) {
        try {
          const remote = await fetchSceneRun(runId)
          applyRun(remote)
          if (TERMINAL.has(remote.status)) return remote
          failures = 0
        } catch {
          if (++failures >= 6) throw new Error('暂时无法确认运行结果，请恢复连接后刷新。')
        }
        nextRead = Date.now() + (useDeviceStore().connection === 'open' ? 5000 : 1000)
      }
      await delay(300)
    }
    throw new Error('已退出，稍后可重新查看运行结果。')
  }

  async function configureRoom(roomId: string, rules: RoomAutomation) {
    ensureSubscribed()
    const reading = await saveRoomAutomation(roomId, rules)
    if (!disposed) applyEnvironment(reading)
    return reading
  }

  async function resumeDevice(roomId: string, hold: ManualHold) {
    ensureSubscribed()
    const reading = await resumeRoomDevice(roomId, hold.deviceId, hold.version)
    if (!disposed) applyEnvironment(reading)
    return reading
  }

  async function inject(payload: InjectEnvironmentPayload): Promise<EnvironmentReading> {
    ensureSubscribed()
    const reading = await injectEnvironment(payload)
    if (disposed) return reading
    applyEnvironment(reading)
    window.setTimeout(() => {
      if (disposed) return
      void refreshEnvironment()
      void refreshSessions()
    }, 900)
    return reading
  }

  function latestRunFor(sceneId: string): SceneRun | null {
    const candidates = Object.values(runs.value)
      .filter(run => run.sceneId === sceneId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    return candidates[0] ?? null
  }

  const activeSessions = computed(() => sessions.value)
  const roomReadings = computed(() => environment.value)

  function dispose(): void {
    disposed = true
    unsubscribe?.()
    unsubscribe = undefined
  }

  return {
    scenes,
    environment,
    sessions,
    activeSessions,
    roomReadings,
    runs,
    running,
    loading,
    loaded,
    error,
    load,
    create,
    save,
    execute,
    inject,
    configureRoom,
    resumeDevice,
    refreshEnvironment,
    refreshSessions,
    latestRunFor,
    applyRun,
    dispose,
  }
})
