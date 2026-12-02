import { HttpError, getJson, sendJson } from '@/services/http/client'
import type {
  ConfigSchema,
  DeviceCapability,
  DeviceType,
  FloorView,
  FurnitureType,
  HomeView,
  Layout,
  LayoutItem,
  Room,
  Wall,
} from '@/types/layout'

function toLayout(floor: FloorView): Layout {
  return {
    floorId: floor.id,
    name: floor.name,
    level: floor.level,
    revision: floor.revision,
    homeRevision: floor.homeRevision,
    boundary: floor.boundary,
    heightCm: floor.heightCm,
    rooms: floor.rooms,
    walls: floor.walls,
    items: floor.items,
  }
}

export async function fetchHome(): Promise<HomeView | null> {
  try {
    return await getJson<HomeView>('/api/home')
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null
    throw error
  }
}

export function createHome(): Promise<HomeView> {
  return sendJson<HomeView>('POST', '/api/home', {
    name: '我的家',
    widthCm: 800,
    depthCm: 600,
    floorCount: 1,
    totalHeightCm: 280,
  })
}

export async function fetchFurnitureTypes(): Promise<FurnitureType[]> {
  const result = await getJson<{ items: FurnitureType[] }>('/api/furniture-types')
  return result.items
}

export async function fetchFloorLayout(floorId: string): Promise<Layout> {
  return toLayout(await getJson<FloorView>(`/api/floors/${encodeURIComponent(floorId)}/layout`))
}

export interface SaveFloorInput {
  revision: number
  homeRevision: number
  rooms: Room[]
  walls: Wall[]
  items: LayoutItem[]
}

export async function saveFloorLayout(floorId: string, input: SaveFloorInput): Promise<Layout> {
  return toLayout(await sendJson<FloorView>(
    'PUT',
    `/api/floors/${encodeURIComponent(floorId)}/layout`,
    input,
  ))
}

export interface ExportedItems {
  formatVersion: 1
  sourceFloorId: string
  items: LayoutItem[]
}

export interface ImportItemsInput {
  revision: number
  homeRevision: number
  formatVersion: 1
  items: LayoutItem[]
}

export async function exportFloorItems(floorId: string): Promise<ExportedItems> {
  return getJson<ExportedItems>(`/api/floors/${encodeURIComponent(floorId)}/items/export`)
}

export async function importFloorItems(floorId: string, input: ImportItemsInput): Promise<Layout> {
  return toLayout(await sendJson<FloorView>(
    'POST',
    `/api/floors/${encodeURIComponent(floorId)}/items/import`,
    input,
  ))
}

export interface SaveFurnitureTypeInput {
  name: string
  category: string
  widthCm: number
  depthCm: number
  heightCm: number
  iconRef: string
  imageRef: string
  configSchema: ConfigSchema
  deviceTypeId?: string | null
}

export interface CreateFurnitureTypeInput extends SaveFurnitureTypeInput {
  id?: string
}

export function createFurnitureType(input: CreateFurnitureTypeInput): Promise<FurnitureType> {
  return sendJson<FurnitureType>('POST', '/api/furniture-types', input)
}

export function updateFurnitureType(
  typeId: string,
  input: SaveFurnitureTypeInput,
): Promise<FurnitureType> {
  return sendJson<FurnitureType>('PUT', `/api/furniture-types/${encodeURIComponent(typeId)}`, input)
}

export async function fetchDeviceTypes(): Promise<DeviceType[]> {
  const result = await getJson<{ items: DeviceType[] }>('/api/device-types')
  return result.items
}

export interface SaveDeviceTypeInput {
  name: string
  capabilities: DeviceCapability[]
}

export interface CreateDeviceTypeInput extends SaveDeviceTypeInput {
  id?: string
}

export function createDeviceType(input: CreateDeviceTypeInput): Promise<DeviceType> {
  return sendJson<DeviceType>('POST', '/api/device-types', input)
}

export function updateDeviceType(
  typeId: string,
  input: SaveDeviceTypeInput,
): Promise<DeviceType> {
  return sendJson<DeviceType>('PUT', `/api/device-types/${encodeURIComponent(typeId)}`, input)
}
