import { HttpError, getJson, sendJson } from '@/services/http/client'
import type {
  AnchorType,
  ConfigSchema,
  DeviceCapability,
  DeviceType,
  Doorway,
  ElementKind,
  FloorView,
  HomeView,
  LayoutElement,
  FloorContents,
  Point,
  Item,
  ItemType,
  Room,
  Wall,
  WindowElement,
} from '@/types/layout'

export interface FloorFilters {
  floorId?: string
}

export async function fetchHome(): Promise<HomeView | null> {
  try {
    return await getJson<HomeView>('/api/home')
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null
    throw error
  }
}

export interface CreateHomeInput {
  name?: string
  widthCm?: number
  depthCm?: number
  floorCount?: number
  totalHeightCm?: number
}

export function createHome(input: CreateHomeInput = {}): Promise<HomeView> {
  return sendJson<HomeView>('POST', '/api/home', {
    name: '我的家',
    widthCm: 800,
    depthCm: 600,
    floorCount: 1,
    totalHeightCm: 280,
    ...input,
  })
}

export async function fetchFloors(): Promise<FloorView[]> {
  const result = await getJson<{ items: FloorView[] }>('/api/floors')
  return result.items
}

export function fetchFloorLayout(floorId: string): Promise<FloorView> {
  return getJson<FloorView>(`/api/floors/${encodeURIComponent(floorId)}/layout`)
}

export interface HomeFloorInput extends FloorContents {
  id: string
  name: string
  revision?: number
  heightCm: number
  boundary: Point[]
}

export interface ArchiveImpact {
  token: string
  floorNames: string[]
  roomCount: number
  elementCount: number
  deviceCount: number
  sessionCount: number
  sceneNames: string[]
  actionCount: number
}

export function previewArchive(revision: number, removedFloorIds: string[]) {
  return sendJson<ArchiveImpact>('POST', '/api/home/archive-preview', { revision, removedFloorIds })
}

export interface SaveHomeInput {
  removedFloorIds?: string[]
  archiveToken?: string
  name: string
  revision: number
  boundary: Point[]
  defaultFloorHeightCm: number
  targetTotalHeightCm?: number
  floors: HomeFloorInput[]
}

export function saveHome(input: SaveHomeInput): Promise<HomeView> {
  return sendJson<HomeView>('PUT', '/api/home', input)
}

export interface SaveFloorInput {
  revision: number
  homeRevision: number
  rooms: Room[]
  walls: Wall[]
  doorways: Doorway[]
  windows: WindowElement[]
  items: Item[]
}

export function saveFloorLayout(floorId: string, input: SaveFloorInput): Promise<FloorView> {
  return sendJson<FloorView>('PUT', `/api/floors/${encodeURIComponent(floorId)}/layout`, input)
}

export interface ExportedItems {
  formatVersion: 2 | 3
  sourceFloorId: string
  items: LayoutElement[]
}

export function exportFloorItems(floorId: string): Promise<ExportedItems> {
  return getJson<ExportedItems>(`/api/floors/${encodeURIComponent(floorId)}/items/export?includeOpenings=true`)
}

export interface ImportItemsInput {
  revision: number
  homeRevision: number
  formatVersion: 2 | 3
  items: LayoutElement[]
}

export function importFloorItems(floorId: string, input: ImportItemsInput): Promise<FloorView> {
  return sendJson<FloorView>(
    'POST',
    `/api/floors/${encodeURIComponent(floorId)}/items/import`,
    input,
  )
}

export async function fetchItemTypes(): Promise<ItemType[]> {
  const result = await getJson<{ items: ItemType[] }>('/api/item-types')
  return result.items
}

export interface SaveItemTypeInput {
  elementKind: ElementKind
  name: string
  category: string
  widthCm: number
  depthCm: number
  heightCm: number
  iconRef: string
  imageRef: string
  defaultAnchorType: AnchorType
  configSchema: ConfigSchema
  renderKey: string
  deviceTypeId?: string | null
}

export interface CreateItemTypeInput extends SaveItemTypeInput {
  id?: string
}

export function createItemType(input: CreateItemTypeInput): Promise<ItemType> {
  return sendJson<ItemType>('POST', '/api/item-types', input)
}

export function updateItemType(typeId: string, input: SaveItemTypeInput): Promise<ItemType> {
  return sendJson<ItemType>('PUT', `/api/item-types/${encodeURIComponent(typeId)}`, input)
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

export function updateDeviceType(typeId: string, input: SaveDeviceTypeInput): Promise<DeviceType> {
  return sendJson<DeviceType>('PUT', `/api/device-types/${encodeURIComponent(typeId)}`, input)
}
