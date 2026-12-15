import { currentAccountId } from '@/services/http/client'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  fetchDevice,
  fetchDeviceCommand,
  fetchDevices,
  sendDeviceCommand,
  setDeviceOnline,
} from '@/services/devices'
import type { DeviceCommand, DeviceEvent, DeviceSnapshot } from '@/types/device'

const TERMINAL = new Set(['succeeded', 'failed', 'timed_out'])

function newRequestId(): string {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export const useDeviceStore = defineStore('devices', () => {
  const devices = ref<Record<string, DeviceSnapshot>>({})
  const commands = ref<Record<string, DeviceCommand>>({})
  const connection = ref<'idle' | 'connecting' | 'open' | 'closed'>('idle')
  const error = ref('')
  const loaded = ref(false)
  const pending = ref<Record<string, boolean>>({})

  let loadSequence = 0
  let socket: WebSocket | null = null
  let reconnectTimer: number | undefined
  let manualClose = false
  const listeners = new Set<(event: DeviceEvent) => void>()

  const deviceList = computed(() =>
    Object.values(devices.value).sort((left, right) => left.name.localeCompare(right.name)))

  function applyState(snapshot: DeviceSnapshot): void {
    const current = devices.value[snapshot.deviceId]
    if (current && current.version > snapshot.version) return
    devices.value = { ...devices.value, [snapshot.deviceId]: snapshot }
  }

  function applyCommand(command: DeviceCommand): void {
    const key = JSON.stringify([command.deviceId, command.requestId])
    const current = commands.value[key]
    if (current && TERMINAL.has(current.status)) return
    if (current?.status === 'running' && command.status === 'pending') return
    commands.value = { ...commands.value, [key]: command }
  }

  function handleEvent(event: DeviceEvent): void {
    if (event.type === 'device.state') applyState(event.data)
    else if (event.type === 'device.command') applyCommand(event.data)
    for (const listener of listeners) listener(event)
  }

  function subscribe(listener: (event: DeviceEvent) => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  async function load(): Promise<void> {
    const sequence = ++loadSequence
    try {
      const list = await fetchDevices()
      if (sequence !== loadSequence) return
      const next: Record<string, DeviceSnapshot> = {}
      for (const snapshot of list) {
        const current = devices.value[snapshot.deviceId]
        next[snapshot.deviceId] = current && current.version > snapshot.version
          ? current
          : snapshot
      }
      devices.value = next
      loaded.value = true
      error.value = ''
    } catch (cause) {
      if (sequence !== loadSequence) return
      error.value = cause instanceof Error ? cause.message : '设备列表加载失败'
    }
  }

  async function refreshDevice(deviceId: string): Promise<void> {
    try {
      applyState(await fetchDevice(deviceId))
    } catch {
      // Snapshot will be refreshed on the next WebSocket event or reconnect.
    }
  }

  function connect(): void {
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      return
    }
    manualClose = false
    connection.value = 'connecting'
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const current = new WebSocket(`${protocol}//${location.host}/ws/state?account=${encodeURIComponent(currentAccountId())}`)
    socket = current
    current.onopen = () => {
      if (socket !== current) return
      connection.value = 'open'
      error.value = ''
      void load()
    }
    current.onmessage = event => {
      if (socket !== current) return
      try {
        handleEvent(JSON.parse(event.data as string) as DeviceEvent)
      } catch {
        // Ignore malformed runtime messages.
      }
    }
    current.onerror = () => {
      if (socket !== current) return
      connection.value = 'closed'
    }
    current.onclose = event => {
      if (socket !== current) return
      socket = null
      if (event.code === 4401) {
        window.dispatchEvent(new Event('session-expired'))
        return
      }
      connection.value = 'closed'
      if (!manualClose) scheduleReconnect()
    }
  }

  function scheduleReconnect(): void {
    if (reconnectTimer !== undefined) return
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = undefined
      connect()
    }, 2000)
  }

  function disconnect(): void {
    ++loadSequence
    manualClose = true
    if (reconnectTimer !== undefined) {
      window.clearTimeout(reconnectTimer)
      reconnectTimer = undefined
    }
    socket?.close()
    socket = null
    connection.value = 'closed'
  }

  async function waitForCommand(
    deviceId: string,
    requestId: string,
    timeoutMs = 8000,
  ): Promise<DeviceCommand> {
    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      const current = commands.value[JSON.stringify([deviceId, requestId])]
      if (current && TERMINAL.has(current.status)) {
        if (current.status === 'succeeded') await refreshDevice(deviceId)
        return current
      }
      try {
        const remote = await fetchDeviceCommand(deviceId, requestId)
        applyCommand(remote)
        if (TERMINAL.has(remote.status)) {
          if (remote.status === 'succeeded') await refreshDevice(deviceId)
          return remote
        }
      } catch {
        // The WebSocket may still deliver the terminal event.
      }
      await new Promise(resolve => window.setTimeout(resolve, 400))
    }
    return {
      requestId,
      deviceId,
      status: 'timed_out',
      reason: '等待设备确认超时，请重试或检查模拟故障设置',
    }
  }

  async function sendCommand(
    deviceId: string,
    capability: string,
    value: unknown,
  ): Promise<DeviceCommand> {
    pending.value = { ...pending.value, [deviceId]: true }
    try {
      const requestId = newRequestId()
      const accepted = await sendDeviceCommand(deviceId, requestId, capability, value)
      applyCommand(accepted)
      if (TERMINAL.has(accepted.status)) {
        if (accepted.status === 'succeeded') await refreshDevice(deviceId)
        return accepted
      }
      return await waitForCommand(deviceId, requestId)
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : '命令发送失败'
      return {
        requestId: '',
        deviceId,
        status: 'failed',
        reason,
      }
    } finally {
      pending.value = { ...pending.value, [deviceId]: false }
    }
  }

  async function setOnline(deviceId: string, online: boolean): Promise<void> {
    applyState(await setDeviceOnline(deviceId, online))
  }

  return {
    devices,
    commands,
    deviceList,
    connection,
    error,
    loaded,
    pending,
    load,
    connect,
    disconnect,
    refreshDevice,
    sendCommand,
    setOnline,
    subscribe,
  }
})
