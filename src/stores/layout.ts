import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import { HttpError } from '@/services/http/client'
import {
  createHome,
  fetchFloorLayout,
  fetchFurnitureTypes,
  fetchHome,
  saveFloorLayout,
} from '@/services/layout'
import type { FurnitureType, HomeView, Layout, LayoutItem, Point, Room, Wall } from '@/types/layout'
import { findItemRoom } from '@/utils/geometry'

type Status = 'idle' | 'loading' | 'ready' | 'saving' | 'error'

interface LayoutContents {
  rooms: Room[]
  walls: Wall[]
  items: LayoutItem[]
}

const MAX_HISTORY = 50

function cloneContents(contents: LayoutContents): LayoutContents {
  return typeof structuredClone === 'function'
    ? structuredClone(contents)
    : JSON.parse(JSON.stringify(contents)) as LayoutContents
}

function describeError(error: unknown): string {
  if (error instanceof HttpError) {
    if (error.code === 'REVISION_CONFLICT') return '布局已被其他操作更新，请刷新页面后重试。'
    return error.message
  }
  if (error instanceof TypeError) return '无法连接后端，请确认服务已启动。'
  return error instanceof Error ? error.message : '请求失败，请稍后重试'
}

function createId(prefix: string): string {
  const suffix = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10)
  return `${prefix}-${suffix}`
}

function copyBoundary(boundary: readonly Point[]): Point[] {
  return boundary.map(({ xCm, yCm }) => ({ xCm, yCm }))
}

function defaultItemProperties(template: FurnitureType): Record<string, unknown> {
  const properties: Record<string, unknown> = {}
  for (const property of template.configSchema?.properties ?? []) {
    if (property.default !== undefined && property.default !== null) {
      properties[property.key] = property.default
    }
  }
  return properties
}

export const useLayoutStore = defineStore('layout', () => {
  const home = shallowRef<HomeView | null>(null)
  const layout = shallowRef<Layout | null>(null)
  const catalog = shallowRef<FurnitureType[]>([])
  const status = ref<Status>('idle')
  const error = ref('')
  const dirty = ref(false)
  const past = shallowRef<LayoutContents[]>([])
  const future = shallowRef<LayoutContents[]>([])
  const canUndo = computed(() => past.value.length > 0)
  const canRedo = computed(() => future.value.length > 0)

  async function initialize(force = false): Promise<void> {
    if (!force && (status.value === 'loading' || status.value === 'saving')) return
    status.value = 'loading'
    error.value = ''
    try {
      const house = await fetchHome() ?? await createHome()
      const floor = house.floors[0]
      if (!floor) throw new Error('房屋没有可用楼层')
      const [floorLayout, types] = await Promise.all([
        fetchFloorLayout(floor.id),
        fetchFurnitureTypes(),
      ])
      home.value = house
      layout.value = floorLayout
      catalog.value = types
      past.value = []
      future.value = []
      dirty.value = false
      status.value = 'ready'
    } catch (cause) {
      error.value = describeError(cause)
      status.value = 'error'
    }
  }

  function currentContents(): LayoutContents | null {
    if (!layout.value) return null
    return {
      rooms: layout.value.rooms,
      walls: layout.value.walls,
      items: layout.value.items,
    }
  }

  function pushHistory(): void {
    const current = currentContents()
    if (!current) return
    past.value = [...past.value, cloneContents(current)].slice(-MAX_HISTORY)
    future.value = []
  }

  function beginGesture(): void {
    pushHistory()
  }

  function apply(
    contents: Partial<Pick<Layout, 'rooms' | 'walls' | 'items'>>,
    options: { history?: boolean } = {},
  ): void {
    if (!layout.value) return
    if (options.history) pushHistory()
    layout.value = { ...layout.value, ...contents }
    dirty.value = true
    error.value = ''
  }

  function addWall(start: Point, end: Point): void {
    if (!layout.value) return
    apply({
      walls: [...layout.value.walls, {
        id: createId('wall'),
        x1Cm: start.xCm,
        y1Cm: start.yCm,
        x2Cm: end.xCm,
        y2Cm: end.yCm,
        thicknessCm: 14,
        heightCm: Math.min(245, layout.value.heightCm),
      }],
    }, { history: true })
  }

  function addRoom(boundary: Point[]): void {
    if (boundary.length >= 3) addRooms([boundary])
  }

  function addRooms(boundaries: Point[][]): number {
    if (!layout.value || boundaries.length === 0) return 0
    const start = layout.value.rooms.length
    const rooms: Room[] = boundaries.map((boundary, index) => ({
      id: createId('room'),
      name: `房间 ${start + index + 1}`,
      boundary: copyBoundary(boundary),
    }))
    apply({ rooms: [...layout.value.rooms, ...rooms] }, { history: true })
    return rooms.length
  }

  function addItem(template: FurnitureType, point: Point): LayoutItem | null {
    if (!layout.value) return null
    const item: LayoutItem = {
      id: createId('item'),
      furnitureTypeId: template.id,
      name: template.name,
      xCm: point.xCm,
      yCm: point.yCm,
      zCm: null,
      rotationDeg: 0,
      widthCm: template.widthCm,
      depthCm: template.depthCm,
      heightCm: template.heightCm,
      properties: defaultItemProperties(template),
      roomId: null,
      deviceId: null,
    }
    const room = findItemRoom(layout.value.rooms, item)
    if (!room) return null
    item.roomId = room.id
    apply({ items: [...layout.value.items, item] }, { history: true })
    return item
  }

  function updateItem(
    id: string,
    changes: Partial<LayoutItem>,
    options: { history?: boolean } = {},
  ): void {
    if (!layout.value) return
    apply({
      items: layout.value.items.map(item => item.id === id ? { ...item, ...changes } : item),
    }, options)
  }

  function updateItemPlacement(
    id: string,
    changes: Partial<Pick<LayoutItem, 'xCm' | 'yCm' | 'rotationDeg'>>,
    options: { history?: boolean } = {},
  ): boolean {
    const current = layout.value
    const item = current?.items.find(candidate => candidate.id === id)
    if (!current || !item) return false
    const next = { ...item, ...changes }
    const room = findItemRoom(current.rooms, next)
    if (!room) return false
    if (next.xCm !== item.xCm || next.yCm !== item.yCm
      || next.rotationDeg !== item.rotationDeg || room.id !== item.roomId) {
      updateItem(id, { ...changes, roomId: room.id }, options)
    }
    return true
  }

  function removeItem(id: string): void {
    if (!layout.value) return
    apply({ items: layout.value.items.filter(item => item.id !== id) }, { history: true })
  }

  function updateWall(
    id: string,
    changes: Partial<Wall>,
    options: { history?: boolean } = {},
  ): void {
    if (!layout.value) return
    apply({
      walls: layout.value.walls.map(wall => wall.id === id ? { ...wall, ...changes } : wall),
    }, options)
  }

  function removeWall(id: string): void {
    if (!layout.value) return
    apply({ walls: layout.value.walls.filter(wall => wall.id !== id) }, { history: true })
  }

  function updateRoom(
    id: string,
    changes: Partial<Room>,
    options: { history?: boolean } = {},
  ): void {
    if (!layout.value) return
    const roomChanges = changes.boundary ? { ...changes, boundary: copyBoundary(changes.boundary) } : changes
    apply({
      rooms: layout.value.rooms.map(room => room.id === id ? { ...room, ...roomChanges } : room),
    }, options)
  }

  function removeRoom(id: string): void {
    if (!layout.value) return
    apply({ rooms: layout.value.rooms.filter(room => room.id !== id) }, { history: true })
  }

  function undo(): void {
    const previous = past.value[past.value.length - 1]
    const current = currentContents()
    if (!previous || !current || !layout.value) return
    past.value = past.value.slice(0, -1)
    future.value = [cloneContents(current), ...future.value].slice(0, MAX_HISTORY)
    layout.value = { ...layout.value, ...cloneContents(previous) }
    dirty.value = true
    error.value = ''
  }

  function redo(): void {
    const next = future.value[0]
    const current = currentContents()
    if (!next || !current || !layout.value) return
    future.value = future.value.slice(1)
    past.value = [...past.value, cloneContents(current)].slice(-MAX_HISTORY)
    layout.value = { ...layout.value, ...cloneContents(next) }
    dirty.value = true
    error.value = ''
  }

  async function save(): Promise<void> {
    if (!layout.value || status.value === 'saving') return
    const current = layout.value
    status.value = 'saving'
    error.value = ''
    try {
      const saved = await saveFloorLayout(current.floorId, {
        revision: current.revision,
        homeRevision: current.homeRevision,
        rooms: current.rooms,
        walls: current.walls,
        items: current.items,
      })
      const draft = layout.value
      if (draft === current) {
        layout.value = saved
        dirty.value = false
      } else if (draft?.floorId === saved.floorId && status.value === 'saving') {
        const confirmedItems = new Map(saved.items.map(item => [item.id, item]))
        layout.value = {
          ...draft,
          revision: saved.revision,
          homeRevision: saved.homeRevision,
          items: draft.items === current.items && draft.rooms === current.rooms
            ? saved.items
            : draft.items.map(item => {
              const confirmed = confirmedItems.get(item.id)
              return confirmed ? { ...item, deviceId: confirmed.deviceId } : item
            }),
        }
      }
      status.value = 'ready'
    } catch (cause) {
      error.value = describeError(cause)
      status.value = 'ready'
    }
  }

  function replaceLayout(updated: Layout): void {
    layout.value = updated
    past.value = []
    future.value = []
    dirty.value = false
    error.value = ''
    status.value = 'ready'
  }

  function setCatalog(types: FurnitureType[]): void {
    catalog.value = types
  }

  return {
    home,
    layout,
    catalog,
    status,
    error,
    dirty,
    canUndo,
    canRedo,
    initialize,
    beginGesture,
    addWall,
    addRoom,
    addRooms,
    addItem,
    updateItem,
    updateItemPlacement,
    removeItem,
    updateWall,
    removeWall,
    updateRoom,
    removeRoom,
    undo,
    redo,
    save,
    replaceLayout,
    setCatalog,
  }
})
