import { useSessionStore } from '@/stores/session'
import { useDeviceStore } from '@/stores/devices'
import { bindDevices, mergeFloor, sameFloorContents, type ConflictState, type Resolution } from '@/utils/layoutMerge'
import { defineStore } from 'pinia'
import { computed, ref, toRaw } from 'vue'
import { HttpError } from '@/services/http/client'
import {
  createHome,
  type CreateHomeInput,
  fetchHome,
  importFloorItems,
  saveHome,
  type SaveHomeInput,
  saveFloorLayout,
} from '@/services/layout'
import type {
  AnchorType,
  CeilingPosition,
  Doorway,
  FloorContents,
  FloorPosition,
  FloorView,
  HomeView,
  Item,
  ItemPosition,
  ItemType,
  Point,
  Room,
  Selection,
  Wall,
  WallPosition,
  WindowElement,
} from '@/types/layout'
import {
  doorwayClearance,
  doorwayRoomPair,
  findItemRoom,
  itemFootprint,
  openingRoomId,
  polygonArea,
  polygonCoversPolygon,
  polygonCenter,
  reshapeWall,
  spansOverlap,
  wallItemRooms,
  wallLength,
} from '@/utils/geometry'
import { footprintsOverlap } from '@/utils/overlap'
import { recognizeRooms, type Detection } from '@/utils/roomDetection'
import { copyDraft, houseInput, settingsFor } from '@/utils/house'
import { createId, defaultProperties } from '@/utils/layoutDefaults'
import { edges, geometryIssue, missingWallParts, moveCorner, roomIssue, wallIssue } from '@/utils/drawing'

type Status = 'idle' | 'empty' | 'loading' | 'ready' | 'saving' | 'error'

export interface PlaceResult<T> {
  value?: T
  error?: string
}

const MAX_HISTORY = 60
const DEFAULT_WALL_THICKNESS = 12
const WINDOW_SILL_CM = 90

export const ROOM_TYPES: { value: string; label: string }[] = [
  { value: 'living', label: '客厅' },
  { value: 'bedroom', label: '卧室' },
  { value: 'kitchen', label: '厨房' },
  { value: 'bathroom', label: '卫生间' },
  { value: 'study', label: '书房' },
  { value: 'balcony', label: '阳台' },
  { value: 'hall', label: '玄关' },
  { value: 'other', label: '其他' },
]

function cloneContents(contents: FloorContents): FloorContents {
  return JSON.parse(JSON.stringify(contents)) as FloorContents
}

function contentsOf(view: FloorView): FloorContents {
  return {
    rooms: view.rooms,
    walls: view.walls,
    doorways: view.doorways,
    windows: view.windows,
    items: view.items,
  }
}

function describeError(cause: unknown): string {
  if (cause instanceof HttpError) {
    if (cause.code === 'REVISION_CONFLICT') return '布局已被其他操作更新，请重新载入后再保存。'
    return cause.message
  }
  if (cause instanceof TypeError) return '暂时无法连接，请检查网络后重试。'
  return cause instanceof Error ? cause.message : '请求失败，请稍后重试'
}

function uniqueRoomName(rooms: readonly Room[]): string {
  let index = rooms.length + 1
  const names = new Set(rooms.map(room => room.name))
  while (names.has(`房间 ${index}`)) index += 1
  return `房间 ${index}`
}

export const useLayoutStore = defineStore('layout', () => {
  const home = ref<HomeView | null>(null)
  const floor = ref<FloorView | null>(null)
  const draft = ref<FloorContents | null>(null)
  const selection = ref<Selection | null>(null)
  const status = ref<Status>('idle')
  const error = ref('')
  const dirty = ref(false)
  const saving = ref(false)
  const provisioning = ref(false)
  const conflict = ref<ConflictState | null>(null)
  const past = ref<FloorContents[]>([])
  const future = ref<FloorContents[]>([])

  const rooms = computed(() => draft.value?.rooms ?? [])
  const walls = computed(() => draft.value?.walls ?? [])
  const doorways = computed(() => draft.value?.doorways ?? [])
  const windows = computed(() => draft.value?.windows ?? [])
  const items = computed(() => draft.value?.items ?? [])

  const floors = computed(() => home.value?.floors ?? [])
  const archived = computed(() => !!floor.value && !!home.value && !floors.value.some(f => f.id === floor.value?.id))
  const boundary = computed<Point[]>(() => floor.value?.boundary ?? home.value?.boundary ?? [])
  const floorHeightCm = computed(() => floor.value?.heightCm ?? home.value?.defaultFloorHeightCm ?? 280)

  const canUndo = computed(() => past.value.length > 0)
  const canRedo = computed(() => future.value.length > 0)
  const loading = computed(() => status.value === 'loading')

  const selectedElement = computed<Room | Wall | Item | Doorway | WindowElement | null>(() => {
    const current = selection.value
    if (!current) return null
    if (current.kind === 'room') return rooms.value.find(room => room.id === current.id) ?? null
    if (current.kind === 'wall') return walls.value.find(wall => wall.id === current.id) ?? null
    if (current.kind === 'item') return items.value.find(item => item.id === current.id) ?? null
    if (current.kind === 'doorway') return doorways.value.find(item => item.id === current.id) ?? null
    return windows.value.find(item => item.id === current.id) ?? null
  })

  function wallById(wallId: string | null | undefined): Wall | undefined {
    if (!wallId) return undefined
    return walls.value.find(wall => wall.id === wallId)
  }

  function pushHistory(): void {
    if (!draft.value) return
    past.value = [...past.value, cloneContents(draft.value)].slice(-MAX_HISTORY)
    future.value = []
  }

  let gestureStarted = false
  function beginGesture(): void {
    gestureStarted = true
  }

  function endGesture(): void {
    gestureStarted = false
  }

  function updateDirty(): void {
    dirty.value = !!floor.value && !!draft.value && !sameFloorContents(toRaw(draft.value), toRaw(floor.value))
    error.value = ''
  }

  function apply(mutate: (contents: FloorContents) => void, history = true): void {
    if (!draft.value || loading.value || conflict.value) return
    if (history || gestureStarted) pushHistory()
    gestureStarted = false
    const next = cloneContents(draft.value)
    mutate(next)
    draft.value = next
    updateDirty()
  }

  function ensureSelectionExists(): void {
    if (selection.value && !selectedElement.value) selection.value = null
  }

  function select(kind: Selection['kind'], id: string | null): void {
    selection.value = id ? { kind, id } : null
  }

  function clearSelection(): void {
    selection.value = null
  }

  let readSequence = 0
  let refreshRequested = false

  // 事务提交事件可能早于 HTTP 响应。保存期间只记一次，完成后补读全屋。
  function flushRefresh() {
    if (refreshRequested && !loading.value && !saving.value) {
      refreshRequested = false
      void syncHome()
    }
  }

  function activate(house: HomeView, target: FloorView) {
    home.value = house
    floor.value = target
    draft.value = contentsOf(target)
    past.value = []
    future.value = []
    dirty.value = false
    conflict.value = null
    selection.value = null
    error.value = ''
    status.value = 'ready'
  }

  async function initialize(force = false): Promise<void> {
    if (loading.value || saving.value || (!force && ((floor.value && draft.value) || status.value === 'empty'))) return
    const seq = ++readSequence
    status.value = 'loading'
    error.value = ''
    try {
      const house = await fetchHome()
      if (seq !== readSequence) return
      if (!house) {
        if (home.value) throw new Error('暂时无法读取房屋，请重试。')
        status.value = 'empty'
        return
      }
      if (!house.floors.length) throw new Error('房屋没有可用楼层')
      const target = house.floors.find(candidate => candidate.id === floor.value?.id) ?? house.floors[0]
      activate(house, target)
    } catch (cause) {
      if (seq !== readSequence) return
      error.value = describeError(cause)
      status.value = 'error'
    } finally {
      if (floor.value) flushRefresh()
    }
  }

  async function provision(input: CreateHomeInput, starter?: FloorContents): Promise<boolean> {
    if (!useSessionStore().admin || status.value !== 'empty' || home.value) return false
    provisioning.value = true
    ++readSequence
    status.value = 'loading'
    error.value = ''
    try {
      const created = await createHome(input)
      activate(created, created.floors[0])
      // 参考户型只作为首层的可撤销草稿，必须由用户手动保存。
      if (starter) {
        const { rooms, walls, doorways, windows, items } = cloneContents(starter)
        apply(contents => Object.assign(contents, { rooms, walls, doorways, windows, items }))
      }
      return true
    } catch (cause) {
      status.value = 'empty'
      if (cause instanceof HttpError && cause.status === 409) {
        await initialize(true)
        return !!home.value
      }
      error.value = describeError(cause)
      return false
    } finally {
      provisioning.value = false
      flushRefresh()
    }
  }

  async function reload(): Promise<void> {
    await initialize(true)
    await useDeviceStore().load()
  }

  async function syncHome(): Promise<void> {
    const current = floor.value
    if (saving.value || loading.value) { refreshRequested = true; return }
    if (!current) {
      if (status.value === 'empty' || status.value === 'error') await initialize(true)
      return
    }
    const seq = ++readSequence
    try {
      const updated = await fetchHome()
      if (!updated || seq !== readSequence || saving.value || current !== floor.value
          || updated.revision < current.homeRevision || updated.revision < (home.value?.revision ?? 0)) return
      const next = updated.floors.find(entry => entry.id === current.id)
      if (next && next.revision === current.revision) {
        // 仅兄弟楼层变化，不中断当前画墙、识图或撤销历史。
        home.value = updated
        floor.value = next
        return
      }
      if (dirty.value || conflict.value) {
        home.value = updated
        if (!next) conflict.value = null
        return
      }
      if (!next) {
        activate(updated, updated.floors[0])
        return
      }
      const oldSelection = selection.value
      activate(updated, next)
      selection.value = oldSelection
      ensureSelectionExists()
    } catch (cause) {
      if (seq === readSequence) error.value = describeError(cause)
    }
  }

  async function setFloor(floorId: string, discard = false): Promise<boolean> {
    if ((dirty.value && !discard) || conflict.value) return false
    if (saving.value || loading.value || !home.value || floor.value?.id === floorId) return false
    const seq = ++readSequence
    status.value = 'loading'
    try {
      const house = await fetchHome()
      if (seq !== readSequence) return false
      const view = house?.floors.find(entry => entry.id === floorId)
      if (!house || !view) throw new Error('目标楼层不存在')
      activate(house, view)
      return true
    } catch (cause) {
      error.value = describeError(cause)
      status.value = 'ready'
      return false
    } finally {
      flushRefresh()
    }
  }

  function rememberFloor(view: FloorView) {
    floor.value = view
    if (home.value && home.value.revision <= view.homeRevision) {
      if (view.homeRevision > home.value.revision + 1) {
        // 不以本层的单独响应伪造其他楼层的版本。漏掉事件时补读最新整屋。
        refreshRequested = true
        home.value.floors = home.value.floors.map(f => f.id === view.id ? view : f)
        return
      }
      home.value.revision = view.homeRevision
      home.value.floors = home.value.floors.map(entry => entry.id === view.id
        ? view : { ...entry, homeRevision: view.homeRevision })
    }
  }

  function combineChanges(choices: Record<string, Resolution> = {}): boolean {
    if (!conflict.value || !floor.value || !draft.value) return false
    const { latest } = conflict.value
    const { merged, collisions } = mergeFloor(contentsOf(floor.value), draft.value, latest, choices)
    if (collisions.length) {
      conflict.value = { latest, collisions }
      return false
    }
    rememberFloor(latest)
    draft.value = merged
    updateDirty()
    past.value = dirty.value ? [cloneContents(contentsOf(latest))] : []
    future.value = []
    conflict.value = null
    ensureSelectionExists()
    return true
  }

  function locateError(cause: unknown) {
    if (!(cause instanceof HttpError) || !cause.details || !draft.value) return
    const detail = cause.details as Record<string, unknown>
    const ids = [detail.itemId, detail.elementId, ...Array.isArray(detail.elementIds) ? detail.elementIds : []]
    const hit = [...items.value, ...doorways.value, ...windows.value].find(item => ids.includes(item.id))
    if (hit) {
      select(hit.elementKind, hit.id)
      error.value = hit.name + ' · ' + error.value
    } else if (wallById(String(detail.wallId))) {
      select('wall', String(detail.wallId))
    } else if (rooms.value.some(room => room.id === detail.roomId)) {
      select('room', String(detail.roomId))
    }
  }

  async function save(): Promise<boolean> {
    if (!floor.value || !draft.value || saving.value || loading.value || conflict.value || archived.value) return false
    ++readSequence
    const base = floor.value
    const sent = draft.value
    saving.value = true
    status.value = 'saving'
    error.value = ''
    try {
      const saved = await saveFloorLayout(base.id, {
        revision: base.revision,
        homeRevision: base.homeRevision,
        ...sent,
      })
      const pending = draft.value !== sent && !sameFloorContents(toRaw(draft.value), saved)
      rememberFloor(saved)
      if (pending) {
        draft.value = bindDevices(draft.value, saved)
        past.value = [cloneContents(contentsOf(saved))]
        future.value = future.value.map(entry => bindDevices(entry, saved))
      } else {
        draft.value = contentsOf(saved)
        past.value = []
        future.value = []
      }
      dirty.value = pending
      conflict.value = null
      ensureSelectionExists()
      await useDeviceStore().load()
      return true
    } catch (cause) {
      error.value = describeError(cause)
      locateError(cause)
      if (cause instanceof HttpError && (cause.code === 'REVISION_CONFLICT' || cause.code === 'FLOOR_NOT_FOUND')) {
        try {
          const latestHome = await fetchHome()
          const latest = latestHome?.floors.find(entry => entry.id === base.id)
          if (latestHome) home.value = latestHome
          if (latest && latestHome) {
            const { collisions } = mergeFloor(contentsOf(base), draft.value, latest)
            conflict.value = { latest, collisions }
          }
        } catch (reason) {
          error.value = describeError(reason)
        }
      }
      return false
    } finally {
      status.value = 'ready'
      saving.value = false
      flushRefresh()
    }
  }

  async function recoverDraft() {
    if (!archived.value || !home.value || !floor.value || !draft.value || loading.value || saving.value) return false
    if (floors.value.length >= 100) {
      error.value = '已有 100 个楼层，暂时无法另存。'
      return false
    }
    const input = houseInput(home.value, settingsFor(home.value))
    const copy = copyDraft(floor.value, draft.value)
    input.floors.push(copy)
    ++readSequence
    status.value = 'loading'
    try {
      const saved = await saveHome(input)
      activate(saved, saved.floors.find(f => f.id === copy.id)!)
      await useDeviceStore().load()
      return true
    } catch (cause) {
      error.value = describeError(cause)
      refreshRequested = true
      return false
    } finally {
      status.value = 'ready'
      flushRefresh()
    }
  }

  async function updateHouse(input: SaveHomeInput, targetId?: string) {
    if (!floor.value || dirty.value || loading.value || saving.value) throw new Error('请先保存当前楼层。')
    if (home.value?.revision !== input.revision) throw new Error('整屋已更新，请关闭设置后重新核对。')
    ++readSequence
    status.value = 'loading'
    try {
      const saved = await saveHome(input)
      const target = saved.floors.find(entry => entry.id === (targetId ?? floor.value?.id)) ?? saved.floors[0]
      activate(saved, target)
      await useDeviceStore().load()
    } finally {
      status.value = 'ready'
      flushRefresh()
    }
  }

  async function appendItems(batch: Item[]) {
    if (!floor.value || dirty.value || loading.value || saving.value) throw new Error('请先完成当前布局保存。')
    const base = floor.value
    ++readSequence
    status.value = 'loading'
    try {
      const saved = await importFloorItems(base.id, {
        formatVersion: 2, revision: base.revision, homeRevision: base.homeRevision, items: batch,
      })
      rememberFloor(saved)
      activate(home.value!, saved)
      await useDeviceStore().load()
    } finally {
      status.value = 'ready'
      flushRefresh()
    }
  }

  async function acceptServerVersion(): Promise<void> {
    await reload()
  }

  function undo(): void {
    const previous = past.value[past.value.length - 1]
    if (!previous || !draft.value || loading.value || conflict.value) return
    future.value = [cloneContents(draft.value), ...future.value].slice(0, MAX_HISTORY)
    past.value = past.value.slice(0, -1)
    draft.value = cloneContents(previous)
    updateDirty()
    ensureSelectionExists()
  }

  function redo(): void {
    const next = future.value[0]
    if (!next || !draft.value || loading.value || conflict.value) return
    past.value = [...past.value, cloneContents(draft.value)].slice(-MAX_HISTORY)
    future.value = future.value.slice(1)
    draft.value = cloneContents(next)
    updateDirty()
    ensureSelectionExists()
  }

  function newWall(start: Point, end: Point): Wall {
    return { id: createId('wall'), start: { ...start }, end: { ...end },
      thicknessCm: DEFAULT_WALL_THICKNESS, heightCm: floorHeightCm.value }
  }

  function addWall(start: Point, end: Point): Wall | null {
    if (!draft.value || loading.value || conflict.value || wallIssue(start, end, boundary.value, walls.value)) return null
    const parts = missingWallParts(start, end, walls.value).map(part => newWall(part.start, part.end))
    apply(contents => { contents.walls.push(...parts) })
    return parts[parts.length - 1]
  }

  function wallsFor(vertices: Point[]) {
    return edges(vertices).flatMap(({ start, end }) => missingWallParts(start, end, walls.value))
      .map(part => newWall(part.start, part.end))
  }

  function addOuterWalls() {
    const added = wallsFor(boundary.value)
    if (added.length) apply(contents => { contents.walls.push(...added) })
    return added.length
  }

  function editGeometry(mutate: (contents: FloorContents) => void, history: boolean) {
    if (!draft.value || loading.value || conflict.value) return
    const next = cloneContents(draft.value)
    mutate(next)
    const issue = geometryIssue(draft.value, next, boundary.value)
    if (issue) { error.value = issue; return }
    if (sameFloorContents(toRaw(draft.value), next)) { error.value = ''; return }
    apply(contents => Object.assign(contents, next), history)
  }

  function updateWall(wallId: string, changes: Partial<Wall>, history = true): void {
    editGeometry(contents => reshapeWall(contents, wallId, changes), history)
  }

  function moveVertex(previous: Point, next: Point) {
    editGeometry(contents => moveCorner(contents, previous, next), false)
  }

  function removeWall(wallId: string): void {
    apply(contents => {
      contents.walls = contents.walls.filter(wall => wall.id !== wallId)
      contents.doorways = contents.doorways.filter(doorway => doorway.wallId !== wallId)
      contents.windows = contents.windows.filter(window => window.wallId !== wallId)
      contents.items = contents.items.filter(item => item.wallId !== wallId)
    })
    ensureSelectionExists()
  }

  function newRoom(vertices: Point[], existing: Room[]): Room {
    return {
      id: createId('room'), name: uniqueRoomName(existing), roomType: 'other',
      floorOffsetCm: 0, ceilingHeightCm: floorHeightCm.value,
      vertices: vertices.map(({ xCm, yCm }) => ({ xCm, yCm })),
    }
  }

  function addRoom(vertices: Point[], name?: string, withWalls = false): Room | null {
    if (!draft.value || loading.value || conflict.value || roomIssue(vertices, boundary.value, rooms.value)) return null
    const room = newRoom(vertices, draft.value.rooms)
    if (name) room.name = name
    const added = withWalls ? wallsFor(vertices) : []
    apply(contents => {
      contents.rooms.push(room)
      contents.walls.push(...added)
    })
    return room
  }

  function updateRoom(roomId: string, changes: Partial<Room>, history = true): void {
    apply(contents => {
      contents.rooms = contents.rooms.map(room =>
        room.id === roomId ? { ...room, ...changes } : room)
    }, history)
  }

  function removeRoom(roomId: string): void {
    apply(contents => {
      contents.rooms = contents.rooms.filter(room => room.id !== roomId)
      contents.items = contents.items.filter(item => item.roomId !== roomId)
      contents.doorways = contents.doorways.filter(doorway => !doorway.roomIds.includes(roomId))
      contents.windows = contents.windows.map(window =>
        window.roomId === roomId ? { ...window, roomId: null } : window)
    })
    ensureSelectionExists()
  }

  function detectRooms(): Detection | null {
    if (!draft.value || loading.value || conflict.value) return null
    const result = recognizeRooms(draft.value, boundary.value, newRoom)
    if (result.added) {
      apply(contents => Object.assign(contents, result.next))
      ensureSelectionExists()
    }
    return result
  }

  function acceptRecognition(base: FloorContents, proposal: FloorContents) {
    if (draft.value !== base || !useSessionStore().admin || loading.value || saving.value || conflict.value) return false
    // 与画房间共用一次历史记录。只有显式保存时才向后端提交，设备由后端绑定。
    apply(contents => Object.assign(contents, cloneContents(proposal)))
    clearSelection()
    return true
  }

  function itemRoomFor(candidate: Item): Room | undefined {
    const wall = wallById(candidate.wallId)
    return findItemRoom(rooms.value, candidate, wall)
  }

  function isCurtain(type: ItemType): boolean {
    return type.category === 'curtain' || type.id === 'builtin.curtain'
  }

  function curtainHasWindow(type: ItemType, wallId: string, offsetCm: number, widthCm: number): boolean {
    if (!isCurtain(type)) return true
    return windows.value.some(window => window.wallId === wallId
      && spansOverlap(offsetCm, widthCm, window.offsetCm, window.widthCm))
  }

  function blockedByDoorway(footprint: Point[]): boolean {
    return doorways.value.some(doorway => {
      const wall = wallById(doorway.wallId)
      return !!wall && footprintsOverlap(footprint, doorwayClearance(wall, doorway))
    })
  }

  function wallMountZ(type: ItemType, wall: Wall): number {
    // 窗帘和通高挂件从地面垂挂，其余墙挂设备默认安装在成人视线以上的高度。
    if (type.category === 'curtain' || type.heightCm >= wall.heightCm * 0.6) return type.heightCm / 2
    return Math.min(wall.heightCm - type.heightCm / 2, 210)
  }

  function addItem(type: ItemType, target: { point?: Point; wall?: Wall; offsetCm?: number }): PlaceResult<Item> {
    if (!draft.value) return { error: '布局尚未加载' }
    const anchorType: AnchorType = type.defaultAnchorType
    const base = {
      id: createId('item'),
      elementKind: 'item' as const,
      itemTypeId: type.id,
      name: type.name,
      properties: defaultProperties(type),
      anchorType,
      dimensions: {
        widthCm: type.widthCm,
        depthCm: type.depthCm,
        heightCm: type.heightCm,
      },
      rotationDeg: 0,
      deviceId: null,
    }
    let candidate: Item
    if (anchorType === 'wall') {
      if (!target.wall || target.offsetCm === undefined) {
        return { error: '墙面物品需要放在墙体上' }
      }
      const wall = target.wall
      if (target.offsetCm - type.widthCm / 2 < 0
        || target.offsetCm + type.widthCm / 2 > wallLength(wall)) {
        return { error: '物品超出墙段长度' }
      }
      const room = wallItemRooms(rooms.value, wall, target.offsetCm, type.widthCm, type.depthCm)[0]
      if (!room) return { error: '挂件需要完整落在墙边的房间内' }
      const roomId = room.id
      const top = room.floorOffsetCm + type.heightCm
      if (top > wall.heightCm + 0.01) return { error: '物品高出墙顶' }
      if (!curtainHasWindow(type, wall.id, target.offsetCm, type.widthCm)) {
        return { error: '窗帘需要安装在窗户所在的墙段' }
      }
      candidate = {
        ...base,
        roomId,
        wallId: wall.id,
        position: { offsetCm: target.offsetCm, zCm: wallMountZ(type, wall) } satisfies WallPosition,
      }
    } else {
      if (!target.point) return { error: '请选择放置位置' }
      const position = { xCm: target.point.xCm, yCm: target.point.yCm }
      const item: Item = anchorType === 'ceiling'
        ? { ...base, roomId: '', position: { ...position, offsetFromCeilingCm: type.heightCm / 2 } satisfies CeilingPosition }
        : { ...base, roomId: '', position: { ...position, zCm: type.heightCm / 2 } satisfies FloorPosition }
      const room = rooms.value.find(candidateRoom =>
        polygonCoversPolygon(candidateRoom.vertices, itemFootprint(item)))
      if (!room) return { error: '物品需要完整落在同一房间内' }
      if (blockedByDoorway(itemFootprint(item))) return { error: '门口需要留出通行空间' }
      candidate = { ...item, roomId: room.id }
      if (type.heightCm > room.ceilingHeightCm) return { error: '物品高出房间净高' }
    }
    apply(contents => { contents.items.push(candidate) })
    return { value: candidate }
  }

  function updateItem(itemId: string, changes: Partial<Item>, history = true): void {
    apply(contents => {
      contents.items = contents.items.map(item =>
        item.id === itemId ? { ...item, ...changes } : item)
    }, history)
  }

  /** 拖动时使用：只有完整落在某个房间内才接受新位置。 */
  function moveItem(itemId: string, position: ItemPosition, wallId?: string | null, history = false): boolean {
    const item = items.value.find(candidate => candidate.id === itemId)
    if (!item || !draft.value) return false
    const next: Item = {
      ...item,
      position,
      wallId: wallId === undefined ? item.wallId : wallId,
    }
    if (item.anchorType !== 'wall') {
      const room = rooms.value.find(candidateRoom =>
        polygonCoversPolygon(candidateRoom.vertices, itemFootprint(next)))
      if (!room) return false
      if (blockedByDoorway(itemFootprint(next))) return false
      next.roomId = room.id
    } else {
      const wall = wallById(next.wallId)
      if (!wall) return false
      const offset = (position as WallPosition).offsetCm
      if (offset - item.dimensions.widthCm / 2 < 0
        || offset + item.dimensions.widthCm / 2 > wallLength(wall)) return false
      if (item.itemTypeId === 'builtin.curtain'
        && !windows.value.some(window => window.wallId === wall.id
          && spansOverlap(offset, item.dimensions.widthCm, window.offsetCm, window.widthCm))) return false
      const room = findItemRoom(rooms.value, next, wall)
      if (!room) return false
      const top = (position as WallPosition).zCm + item.dimensions.heightCm / 2
      if (top > room.ceilingHeightCm || room.floorOffsetCm + top > wall.heightCm) return false
      next.roomId = room.id
    }
    apply(contents => {
      contents.items = contents.items.map(candidate =>
        candidate.id === itemId ? next : candidate)
    }, history)
    return true
  }

  function removeItem(itemId: string): void {
    apply(contents => { contents.items = contents.items.filter(item => item.id !== itemId) })
    ensureSelectionExists()
  }

  function openingConflict(
    wallId: string,
    offsetCm: number,
    widthCm: number,
    bottomCm: number,
    heightCm: number,
    excludeId?: string,
  ): boolean {
    const openings = [...doorways.value, ...windows.value]
      .filter(opening => opening.wallId === wallId && opening.id !== excludeId)
    return openings.some(opening => {
      const horizontal = Math.min(offsetCm + widthCm / 2, opening.offsetCm + opening.widthCm / 2)
        - Math.max(offsetCm - widthCm / 2, opening.offsetCm - opening.widthCm / 2)
      const vertical = Math.min(bottomCm + heightCm, opening.bottomCm + opening.heightCm)
        - Math.max(bottomCm, opening.bottomCm)
      return horizontal > 0.01 && vertical > 0.01
    })
  }

  function addDoorway(
    type: ItemType,
    wall: Wall,
    offsetCm: number,
  ): PlaceResult<Doorway> {
    const widthCm = type.widthCm
    if (offsetCm - widthCm / 2 < 0 || offsetCm + widthCm / 2 > wallLength(wall)) {
      return { error: '门洞超出墙段长度' }
    }
    const heightCm = Math.min(type.heightCm, wall.heightCm)
    if (openingConflict(wall.id, offsetCm, widthCm, 0, heightCm)) {
      return { error: '同一墙体上的开口会重叠，请先调整已有门窗。' }
    }
    const pair = doorwayRoomPair(rooms.value, wall, offsetCm, widthCm)
    if (!pair) return { error: '门洞全宽需要相邻两个不同房间' }
    const doorway: Doorway = {
      id: createId('doorway'),
      elementKind: 'doorway',
      itemTypeId: type.id,
      name: type.name,
      properties: defaultProperties(type),
      wallId: wall.id,
      roomIds: pair,
      offsetCm,
      widthCm,
      bottomCm: 0,
      heightCm,
      // 默认开向门洞另一侧的房间，铰链靠起点端；可在检查器里换开向和铰链端。
      swing: { roomId: pair[1], hinge: 'start' },
      deviceId: null,
    }
    apply(contents => { contents.doorways.push(doorway) })
    return { value: doorway }
  }

  function addWindow(
    type: ItemType,
    wall: Wall,
    offsetCm: number,
  ): PlaceResult<WindowElement> {
    const widthCm = type.widthCm
    if (offsetCm - widthCm / 2 < 0 || offsetCm + widthCm / 2 > wallLength(wall)) {
      return { error: '窗户超出墙段长度' }
    }
    const bottomCm = type.heightCm + WINDOW_SILL_CM <= wall.heightCm ? WINDOW_SILL_CM : 0
    if (openingConflict(wall.id, offsetCm, widthCm, bottomCm, type.heightCm)) {
      return { error: '同一墙体上的开口会重叠，请先调整已有门窗。' }
    }
    const window: WindowElement = {
      id: createId('window'),
      elementKind: 'window',
      itemTypeId: type.id,
      name: type.name,
      properties: defaultProperties(type),
      wallId: wall.id,
      roomId: openingRoomId(rooms.value, wall, offsetCm, widthCm),
      offsetCm,
      widthCm,
      bottomCm,
      heightCm: type.heightCm,
      deviceId: null,
    }
    apply(contents => { contents.windows.push(window) })
    return { value: window }
  }

  function updateDoorway(doorwayId: string, changes: Partial<Doorway>, history = true): void {
    apply(contents => {
      contents.doorways = contents.doorways.map(doorway => {
        if (doorway.id !== doorwayId) return doorway
        const next = { ...doorway, ...changes }
        // 换房间后旧的开向可能不再属于门洞两侧，退回默认的另一侧。
        if (next.swing?.roomId && !next.roomIds.includes(next.swing.roomId)) {
          next.swing = { ...next.swing, roomId: next.roomIds[1] ?? null }
        }
        return next
      })
    }, history)
  }

  function updateWindow(windowId: string, changes: Partial<WindowElement>, history = true): void {
    apply(contents => {
      contents.windows = contents.windows.map(window =>
        window.id === windowId ? { ...window, ...changes } : window)
    }, history)
  }

  function moveOpening(
    kind: 'doorway' | 'window',
    openingId: string,
    wall: Wall,
    offsetCm: number,
    history = false,
  ): boolean {
    const opening = kind === 'doorway'
      ? doorways.value.find(item => item.id === openingId)
      : windows.value.find(item => item.id === openingId)
    if (!opening) return false
    const half = opening.widthCm / 2
    if (offsetCm - half < 0 || offsetCm + half > wallLength(wall)) return false
    if (openingConflict(wall.id, offsetCm, opening.widthCm,
      opening.bottomCm, opening.heightCm, opening.id)) return false
    if (kind === 'doorway') {
      const pair = doorwayRoomPair(rooms.value, wall, offsetCm, opening.widthCm)
      if (!pair) return false
      apply(contents => {
        contents.doorways = contents.doorways.map(item => {
          if (item.id !== openingId) return item
          const swing = item.swing?.roomId && !pair.includes(item.swing.roomId)
            ? { ...item.swing, roomId: pair[1] }
            : item.swing
          return { ...item, wallId: wall.id, offsetCm, roomIds: pair, swing }
        })
      }, history)
      return true
    }
    const roomId = openingRoomId(rooms.value, wall, offsetCm, opening.widthCm)
    apply(contents => {
      contents.windows = contents.windows.map(item =>
        item.id === openingId ? { ...item, wallId: wall.id, offsetCm, roomId } : item)
    }, history)
    return true
  }

  function removeOpening(kind: 'doorway' | 'window', openingId: string): void {
    apply(contents => {
      if (kind === 'doorway') {
        contents.doorways = contents.doorways.filter(item => item.id !== openingId)
      } else {
        contents.windows = contents.windows.filter(item => item.id !== openingId)
      }
    })
    ensureSelectionExists()
  }

  function roomStats() {
    return rooms.value.map(room => ({
      id: room.id,
      name: room.name,
      areaM2: polygonArea(room.vertices) / 10000,
      center: polygonCenter(room.vertices),
    }))
  }

  function floorAreaM2(): number {
    return polygonArea(boundary.value) / 10000
  }

  return {
    home,
    floor,
    draft,
    floors,
    boundary,
    floorHeightCm,
    rooms,
    walls,
    doorways,
    windows,
    items,
    selection,
    selectedElement,
    status,
    loading,
    saving,
    error,
    dirty,
    conflict,
    canUndo,
    canRedo,
    initialize,
    provision,
    provisioning,
    reload,
    setFloor,
    save,
    acceptServerVersion,
    appendItems,
    updateHouse,
    combineChanges,
    archived,
    recoverDraft,
    syncHome,
    beginGesture,
    endGesture,
    undo,
    redo,
    select,
    clearSelection,
    addWall,
    addOuterWalls,
    updateWall,
    moveVertex,
    removeWall,
    addRoom,
    updateRoom,
    removeRoom,
    detectRooms,
    acceptRecognition,
    addItem,
    updateItem,
    moveItem,
    removeItem,
    addDoorway,
    addWindow,
    updateDoorway,
    updateWindow,
    moveOpening,
    removeOpening,
    openingConflict,
    wallById,
    itemRoomFor,
    roomStats,
    floorAreaM2,
  }
})
