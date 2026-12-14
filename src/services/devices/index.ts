import { getJson, sendJson } from '@/services/http/client'
import type {
  DeviceCommand,
  DeviceHistory,
  DeviceSnapshot,
} from '@/types/device'

export interface DeviceFilters {
  floorId?: string
  roomId?: string
  typeId?: string
}

export async function fetchDevices(filters: DeviceFilters = {}): Promise<DeviceSnapshot[]> {
  const params = new URLSearchParams()
  if (filters.floorId) params.set('floorId', filters.floorId)
  if (filters.roomId) params.set('roomId', filters.roomId)
  if (filters.typeId) params.set('typeId', filters.typeId)
  const query = params.size > 0 ? `?${params.toString()}` : ''
  const result = await getJson<{ items: DeviceSnapshot[] }>(`/api/devices${query}`)
  return result.items
}

export function fetchDevice(deviceId: string): Promise<DeviceSnapshot> {
  return getJson<DeviceSnapshot>(`/api/devices/${encodeURIComponent(deviceId)}`)
}

export function sendDeviceCommand(
  deviceId: string,
  requestId: string,
  capability: string,
  value: unknown,
): Promise<DeviceCommand> {
  return sendJson<DeviceCommand>(
    'POST',
    `/api/devices/${encodeURIComponent(deviceId)}/commands`,
    { requestId, capability, value },
  )
}

export function fetchDeviceCommand(deviceId: string, requestId: string): Promise<DeviceCommand> {
  return getJson<DeviceCommand>(
    `/api/devices/${encodeURIComponent(deviceId)}/commands/${encodeURIComponent(requestId)}`,
  )
}

export function fetchDeviceHistory(deviceId: string, limit = 50): Promise<DeviceHistory> {
  return getJson<DeviceHistory>(
    `/api/devices/${encodeURIComponent(deviceId)}/history?limit=${limit}`,
  )
}

export function setDeviceOnline(deviceId: string, online: boolean): Promise<DeviceSnapshot> {
  return sendJson<DeviceSnapshot>(
    'POST',
    `/api/simulation/devices/${encodeURIComponent(deviceId)}/online`,
    { online },
  )
}

export interface DeviceFault {
  deviceId: string
  failNext: boolean
  delayMs: number
}

export function fetchDeviceFault(deviceId: string): Promise<DeviceFault> {
  return getJson<DeviceFault>(`/api/simulation/devices/${encodeURIComponent(deviceId)}/fault`)
}

export function setDeviceFault(
  deviceId: string,
  failNext: boolean,
  delayMs: number,
): Promise<DeviceFault> {
  return sendJson<DeviceFault>(
    'POST',
    `/api/simulation/devices/${encodeURIComponent(deviceId)}/fault`,
    { failNext, delayMs },
  )
}
