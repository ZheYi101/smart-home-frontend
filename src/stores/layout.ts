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
  LayoutElement,
  ItemType,
  Point,
  Room,
  Selection,
  Wall,
  WallPosition,
  WindowElement,
} from '@/types/layout'
import {
  doorwayRoomPair,
  findItemRoom,
  itemFootprint,
  openingRoomId,
  polygonArea,
  polygonCoversPolygon,
  polygonCenter,
  reshapeWall,
  wallItemRooms,
  wallLength,
} from '@/utils/geometry'
import { useCatalogStore } from './catalog'
import { placementHints } from '@/utils/layoutHints'
import { overlappingItem } from '@/utils/overlap'
import { recognizeRooms, type Detection } from '@/utils/roomDetection'
import { copyDraft, houseInput, settingsFor } from '@/utils/house'
import { createId, defaultProperties } from '@/utils/layoutDefaults'
import {
  edges,
  geometryIssue,
  missingWallParts,
  moveCorner,
  moveNode as moveNodeGeometry,
  nodeMoveIssue,
  roomIssue,
  wallIssue,
} from '@/utils/drawing'
import { fitRoomsToWalls, preserveItems, splitWallAtPoint, syncRoomsToWallNodes } from '@/utils/roomGeometry'
import { mergeWalls, remapWallReferences } from '@/utils/wallMerge'
import { MIN_OPENING_WIDTH_CM } from '@/utils/openings'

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

  const hints = computed(() => draft.value ? placementHints(draft.value, useCatalogStore().itemTypes) : [])
  const hintedIds = computed(() => new Set(hints.value.map(hint => hint.id)))

  function isCurtainItem(item: Item): boolean {
    if (item.itemTypeId === 'builtin.curtain') return true
    const type = useCatalogStore().itemTypesById.get(item.itemTypeId)
    return type?.category === 'curtain' || type?.deviceTypeId === 'builtin.curtain'
  }

  function wallOpeningIssue(item: Item, wall: Wall, offsetCm: number, zCm: number): string {
    if (isCurtainItem(item)) return ''
    const candidate: Item = { ...item, wallId: wall.id, position: { offsetCm, zCm } }
    const room = findItemRoom(rooms.value, candidate, wall)
    const floorOffset = room?.floorOffsetCm ?? 0
    const bottom = floorOffset + zCm - item.dimensions.heightCm / 2
    const top = floorOffset + zCm + item.dimensions.heightCm / 2
    const hit = [...doorways.value, ...windows.value].find(opening => {
      if (opening.wallId !== wall.id) return false
      const horizontal = Math.min(offsetCm + item.dimensions.widthCm / 2, opening.offsetCm + opening.widthCm / 2)
        - Math.max(offsetCm - item.dimensions.widthCm / 2, opening.offsetCm - opening.widthCm / 2)
      const vertical = Math.min(top, opening.bottomCm + opening.heightCm) - Math.max(bottom, opening.bottomCm)
      return horizontal > 0.01 && vertical > 0.01
    })
    return hit ? `与“${hit.name}”重合，请调整位置或高度。` : ''
  }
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

  // 一次落笔及其同步产生的布局改动共用一份撤销快照。单独点“识别房间”仍能独立撤销。
  let strokeStart: FloorContents | null = null
  function commitStroke(commit: () => void): void {
    if (strokeStart) return commit()
    strokeStart = draft.value
    try {
      commit()
    } finally {
      strokeStart = null
    }
  }

  function pushHistory(): void {
    if (!draft.value || (strokeStart && strokeStart !== draft.value)) return
    past.value = [...past.value, cloneContents(draft.value)].slice(-MAX_HISTORY)
    future.value = []
  }

  // 草稿和历史都是写时替换。保留拖动前的引用，第二根手指按下时可撤销本次预览。
  let gesture: { initial: FloorContents; last: FloorContents; level: FloorView | null
    undo: FloorContents[]; redo: FloorContents[] } | undefined
  function beginGesture(): void {
    if (!draft.value) return
    gesture = { initial: draft.value, last: draft.value, level: floor.value, undo: past.value, redo: future.value }
  }

  function endGesture(cancel = false): void {
    if (cancel && gesture && gesture.level === floor.value && gesture.last === draft.value && !saving.value) {
      draft.value = gesture.initial
      past.value = gesture.undo
      future.value = gesture.redo
      updateDirty()
    }
    gesture = undefined
  }

  function updateDirty(): void {
    dirty.value = !!floor.value && !!draft.value && !sameFloorContents(toRaw(draft.value), toRaw(floor.value))
    error.value = ''
  }

  function apply(mutate: (contents: FloorContents) => void, history = true): void {
    if (!draft.value || loading.value || conflict.value) return
    if (history || gesture?.last !== draft.value) gesture = undefined
    if (history || gesture?.initial === draft.value) pushHistory()
    const next = cloneContents(draft.value)
    mutate(next)
    draft.value = next
    if (gesture) gesture.last = draft.value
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
    const normalized = mergeWalls(sent)
    try {
      const saved = await saveFloorLayout(base.id, {
        revision: base.revision,
        homeRevision: base.homeRevision,
        ...normalized.contents,
      })
      const editedDuringSave = draft.value !== sent
      rememberFloor(saved)
      if (editedDuringSave) {
        remapWallReferences(draft.value, sent.walls, saved.walls, normalized.wallMap)
        draft.value = bindDevices(draft.value, saved)
        past.value = [cloneContents(contentsOf(saved))]
        future.value = future.value.map(entry => bindDevices(entry, saved))
      } else {
        draft.value = contentsOf(saved)
        past.value = []
        future.value = []
      }
      dirty.value = !sameFloorContents(toRaw(draft.value), saved)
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

  async function appendItems(batch: LayoutElement[]) {
    if (!floor.value || dirty.value || loading.value || saving.value) throw new Error('请先完成当前布局保存。')
    const base = floor.value
    ++readSequence
    status.value = 'loading'
    try {
      const saved = await importFloorItems(base.id, {
        formatVersion: batch.some(item => item.elementKind !== 'item') ? 3 : 2,
        revision: base.revision, homeRevision: base.homeRevision, items: batch,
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

  function discardChanges(): boolean {
    if (!floor.value || saving.value || loading.value) return false
    draft.value = contentsOf(floor.value)
    past.value = []
    future.value = []
    conflict.value = null
    selection.value = null
    dirty.value = false
    error.value = ''
    return true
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
    editGeometry(contents => { contents.walls.push(...parts) }, true, true)
    return error.value ? null : parts[parts.length - 1]
  }

  function wallsFor(vertices: Point[]) {
    return edges(vertices).flatMap(({ start, end }) => missingWallParts(start, end, walls.value))
      .map(part => newWall(part.start, part.end))
  }

  function addOuterWalls() {
    const added = wallsFor(boundary.value)
    if (added.length) editGeometry(contents => { contents.walls.push(...added) }, true, true)
    return error.value ? 0 : added.length
  }

  // 新增墙段只补入墙端节点，由“识别房间”决定是否切分；拖动墙段/节点时房间按周围墙体节点重算轮廓。
  function editGeometry(mutate: (contents: FloorContents) => void, history = true, fit = false) {
    if (!draft.value || loading.value || conflict.value) return
    const next = cloneContents(draft.value)
    mutate(next)
    if (fit) fitRoomsToWalls(next, boundary.value)
    else if (next.walls.length === draft.value.walls.length
      && JSON.stringify(next.walls) !== JSON.stringify(draft.value.walls)) {
      syncRoomsToWallNodes(next, boundary.value)
    }
    const itemIssue = preserveItems(next, draft.value)
    const issue = itemIssue || geometryIssue(draft.value, next, boundary.value)
    if (issue) { error.value = issue; return }
    if (sameFloorContents(toRaw(draft.value), next)) { error.value = ''; return }
    apply(contents => Object.assign(contents, next), history)
  }

  function splitWall(wallId: string, point: Point): boolean {
    if (!draft.value || loading.value || conflict.value || !useSessionStore().admin) return false
    const next = cloneContents(draft.value)
    try {
      const result = splitWallAtPoint(next, wallId, point, boundary.value)
      if (result.error || !result.wallId) { error.value = result.error ?? '无法添加墙体节点。'; return false }
      const issue = geometryIssue(draft.value, next, boundary.value) || preserveItems(next, draft.value)
      if (issue) { error.value = issue; return false }
      apply(contents => Object.assign(contents, next))
      select('wall', result.wallId)
      return true
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '无法添加墙体节点。'
      return false
    }
  }

  function updateWall(wallId: string, changes: Partial<Wall>, history = true): void {
    editGeometry(contents => reshapeWall(contents, wallId, changes), history)
  }

  function moveVertex(previous: Point, next: Point) {
    if (!draft.value) return
    const issue = nodeMoveIssue(draft.value, previous, next)
    if (issue) { error.value = issue; return }
    editGeometry(contents => moveCorner(contents, previous, next), false)
  }

  function moveNode(previous: Point, next: Point): boolean {
    if (!draft.value) return false
    const issue = nodeMoveIssue(draft.value, previous, next)
    if (issue) { error.value = issue; return false }
    const before = draft.value
    editGeometry(contents => moveNodeGeometry(contents, previous, next), false)
    return draft.value !== before
  }

  function isSmartOpening(opening: Doorway | WindowElement): boolean {
    return opening.itemTypeId === 'builtin.smart-door' || opening.itemTypeId === 'builtin.motorized-window'
  }

  function removeWall(wallId: string): void {
    const smart = [...doorways.value, ...windows.value]
      .filter(opening => opening.wallId === wallId && isSmartOpening(opening))
    if (smart.length) {
      error.value = '该墙体上有智能门窗，智能门窗不可删除；请先在第一阶段调整其位置。'
      return
    }
    apply(contents => {
      contents.walls = contents.walls.filter(wall => wall.id !== wallId)
      contents.doorways = contents.doorways.filter(doorway => doorway.wallId !== wallId)
      contents.windows = contents.windows.filter(window => window.wallId !== wallId)
      contents.items = contents.items.filter(item => item.wallId !== wallId)
    })
    ensureSelectionExists()
  }

  function removeOpening(kind: 'doorway' | 'window', openingId: string): void {
    const opening = kind === 'doorway'
      ? doorways.value.find(item => item.id === openingId)
      : windows.value.find(item => item.id === openingId)
    if (opening && isSmartOpening(opening)) {
      error.value = '智能门窗不可删除，可在第一阶段调整位置与大小。'
      return
    }
    apply(contents => {
      if (kind === 'doorway') {
        contents.doorways = contents.doorways.filter(item => item.id !== openingId)
      } else {
        contents.windows = contents.windows.filter(item => item.id !== openingId)
      }
    })
    ensureSelectionExists()
  }

  function upgradeOpening(type: ItemType, openingId?: string): PlaceResult<Doorway | WindowElement> & { needsSelection?: boolean } {
    const targetKind = type.elementKind === 'doorway' || type.id === 'builtin.smart-door'
      ? 'doorway' : 'window'
    const expectedId = targetKind === 'doorway' ? 'builtin.doorway' : 'builtin.window'
    const label = targetKind === 'doorway' ? '普通门洞' : '普通窗户'
    const candidates = (targetKind === 'doorway' ? doorways.value : windows.value)
      .filter(opening => opening.itemTypeId === expectedId)
    if (!candidates.length) {
      error.value = `没有可替换的${label}，请先在第一阶段添加。`
      return { error: error.value }
    }
    const chosen = openingId
      ? candidates.find(opening => opening.id === openingId)
      : candidates.length === 1 ? candidates[0] : undefined
    if (!chosen) {
      error.value = `请选择一处${label}进行替换。`
      return { error: error.value, needsSelection: true }
    }
    const properties = defaultProperties(type)
    const wall = wallById(chosen.wallId)
    if (!wall) { error.value = '请先选择墙体'; return { error: error.value } }
    const issue = openingIssue(targetKind, wall.id, chosen.offsetCm, chosen.widthCm,
      chosen.bottomCm, chosen.heightCm, chosen.id)
    if (issue) { error.value = issue; return { error: issue } }
    const upgraded: Doorway | WindowElement = {
      ...chosen,
      ...(targetKind === 'doorway'
        ? { elementKind: 'doorway' as const, roomIds: doorwayRoomPair(rooms.value, wall, chosen.offsetCm, chosen.widthCm)! }
        : { elementKind: 'window' as const, roomId: openingRoomId(rooms.value, wall, chosen.offsetCm, chosen.widthCm) }),
      itemTypeId: type.id,
      name: type.name,
      properties,
    }
    apply(contents => {
      if (targetKind === 'doorway') {
        contents.doorways = contents.doorways.map(item => item.id === chosen.id ? upgraded as Doorway : item)
      } else {
        contents.windows = contents.windows.map(item => item.id === chosen.id ? upgraded as WindowElement : item)
      }
    })
    select(upgraded.elementKind, upgraded.id)
    return { value: upgraded }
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
      if (withWalls) fitRoomsToWalls(contents, boundary.value)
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
    const attached = [
      ...items.value.filter(item => item.roomId === roomId),
      ...doorways.value.filter(doorway => doorway.roomIds.includes(roomId)),
      ...windows.value.filter(window => window.roomId === roomId),
    ]
    const devices = attached.filter(entry => entry.deviceId)
    if (attached.length || devices.length) {
      error.value = devices.length
        ? '该房间内还有关联设备，请先移除对应物品或门窗后再删除房间。'
        : '该房间内还有物品或门窗，请先移除后再删除房间。'
      return
    }
    apply(contents => {
      contents.rooms = contents.rooms.filter(room => room.id !== roomId)
    })
    ensureSelectionExists()
  }

  function detectRooms(stroke?: Pick<Wall, 'start' | 'end'>): Detection | null {
    if (!draft.value || loading.value || conflict.value) return null
    const result = recognizeRooms(draft.value, boundary.value, newRoom, stroke)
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

  function addItem(type: ItemType, target: { point?: Point; wall?: Wall; offsetCm?: number; roomId?: string }): PlaceResult<Item> {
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
      const options = wallItemRooms(rooms.value, wall, target.offsetCm, type.widthCm, type.depthCm)
      const room = (target.roomId ? options.find(candidate => candidate.id === target.roomId) : undefined)
        ?? options[0]
      if (!room) return { error: '挂件需要完整落在墙边的房间内' }
      const roomId = room.id
      const top = room.floorOffsetCm + type.heightCm
      if (top > wall.heightCm + 0.01) return { error: '物品高出墙顶' }
      if (type.heightCm > room.ceilingHeightCm) return { error: '物品高出房间净高' }
      candidate = {
        ...base,
        roomId,
        wallId: wall.id,
        position: {
          offsetCm: target.offsetCm,
          zCm: type.deviceTypeId === 'builtin.air_conditioner'
            ? Math.min(Math.max(210, type.heightCm / 2),
              Math.min(wall.heightCm - room.floorOffsetCm, room.ceilingHeightCm) - type.heightCm / 2)
            : type.heightCm / 2,
        } satisfies WallPosition,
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
      candidate = { ...item, roomId: room.id }
      if (type.heightCm > room.ceilingHeightCm) return { error: '物品高出房间净高' }
    }
    if (anchorType === 'wall') {
      const openingIssue = wallOpeningIssue(candidate, target.wall!, target.offsetCm!,
        (candidate.position as WallPosition).zCm)
      if (openingIssue) return { error: openingIssue }
    }
    const conflict = overlappingItem(candidate, items.value, rooms.value, walls.value)
    if (conflict) return { error: '与“' + conflict.name + '”在三维空间重叠，请调整位置或高度。' }
    apply(contents => { contents.items.push(candidate) })
    return { value: candidate }
  }

  function updateItem(itemId: string, changes: Partial<Item>, history = true): void {
    apply(contents => {
      contents.items = contents.items.map(item =>
        item.id === itemId ? { ...item, ...changes } : item)
    }, history)
  }

  /** 校验家具候选位置：房间/墙/净高/墙顶与三维空间重叠都通过才允许摆放。 */
  function itemPlacementIssue(
    itemId: string,
    position: ItemPosition,
    wallId?: string | null,
    roomId?: string | null,
  ): string {
    const item = items.value.find(candidate => candidate.id === itemId)
    if (!item) return '物品不存在'
    const next: Item = { ...item, position, wallId: wallId === undefined ? item.wallId : wallId,
      roomId: roomId || item.roomId }
    if (item.anchorType !== 'wall') {
      const footprint = itemFootprint(next)
      const room = rooms.value.find(candidateRoom => polygonCoversPolygon(candidateRoom.vertices, footprint))
      if (!room) return '物品需要完整落在同一房间内'
      next.roomId = room.id
      const half = item.dimensions.heightCm / 2
      if (item.anchorType === 'floor') {
        const center = (position as FloorPosition).zCm
        if (center - half < -0.01 || center + half > room.ceilingHeightCm + 0.01) return '物品超出房间净高'
      } else {
        const offset = (position as CeilingPosition).offsetFromCeilingCm
        if (offset < half - 0.01 || offset + half > room.ceilingHeightCm + 0.01) return '物品超出房间净高'
      }
    } else {
      const wall = wallById(next.wallId)
      if (!wall) return '挂件需要选择墙体'
      const offset = (position as WallPosition).offsetCm
      if (offset - item.dimensions.widthCm / 2 < -0.01
        || offset + item.dimensions.widthCm / 2 > wallLength(wall) + 0.01) return '物品超出墙段长度'
      const options = wallItemRooms(rooms.value, wall, offset,
        item.dimensions.widthCm, item.dimensions.depthCm)
      const room = (roomId ? options.find(candidate => candidate.id === roomId) : undefined)
        ?? options.find(candidate => candidate.id === item.roomId)
        ?? options[0]
      if (!room) return '挂件需要完整落在墙边的房间内'
      next.roomId = room.id
      const zCm = (position as WallPosition).zCm
      const top = zCm + item.dimensions.heightCm / 2
      if (top > room.ceilingHeightCm + 0.01 || room.floorOffsetCm + top > wall.heightCm + 0.01) return '物品高出墙顶'
      const openingIssue = wallOpeningIssue(next, wall, offset, zCm)
      if (openingIssue) return openingIssue
    }
    const conflict = overlappingItem(next, items.value, rooms.value, walls.value)
    return conflict ? '与“' + conflict.name + '”在三维空间重叠，请调整位置或高度。' : ''
  }

  /** 拖动与 3D 吸附统一使用此校验。 */
  function moveItem(
    itemId: string,
    position: ItemPosition,
    wallId?: string | null,
    history = false,
    roomId?: string | null,
  ): boolean {
    if (!draft.value) return false
    const issue = itemPlacementIssue(itemId, position, wallId, roomId)
    if (issue) { error.value = issue; return false }
    const item = items.value.find(candidate => candidate.id === itemId)!
    const next: Item = {
      ...item,
      position,
      wallId: wallId === undefined ? item.wallId : wallId,
      roomId: roomId || item.roomId,
    }
    if (item.anchorType !== 'wall') {
      const footprint = itemFootprint(next)
      next.roomId = rooms.value.find(candidateRoom => polygonCoversPolygon(candidateRoom.vertices, footprint))!.id
    } else {
      const wall = wallById(next.wallId)!
      next.roomId = findItemRoom(rooms.value, next, wall)!.id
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
    if (openings.some(opening => {
      const horizontal = Math.min(offsetCm + widthCm / 2, opening.offsetCm + opening.widthCm / 2)
        - Math.max(offsetCm - widthCm / 2, opening.offsetCm - opening.widthCm / 2)
      const vertical = Math.min(bottomCm + heightCm, opening.bottomCm + opening.heightCm)
        - Math.max(bottomCm, opening.bottomCm)
      return horizontal > 0.01 && vertical > 0.01
    })) return true
    const wall = wallById(wallId)
    if (!wall) return false
    return items.value.some(item => {
      if (item.anchorType !== 'wall' || item.wallId !== wallId || item.id === excludeId || isCurtainItem(item)) return false
      const position = item.position as WallPosition
      const room = findItemRoom(rooms.value, item, wall)
      const floorOffset = room?.floorOffsetCm ?? 0
      const itemBottom = floorOffset + position.zCm - item.dimensions.heightCm / 2
      const itemTop = floorOffset + position.zCm + item.dimensions.heightCm / 2
      const horizontal = Math.min(offsetCm + widthCm / 2, position.offsetCm + item.dimensions.widthCm / 2)
        - Math.max(offsetCm - widthCm / 2, position.offsetCm - item.dimensions.widthCm / 2)
      const vertical = Math.min(bottomCm + heightCm, itemTop) - Math.max(bottomCm, itemBottom)
      return horizontal > 0.01 && vertical > 0.01
    })
  }

  /** 门窗几何、高度、重叠与两侧房间统一校验，供画布预览与保存共用。 */
  function openingIssue(
    kind: 'doorway' | 'window',
    wallId: string,
    offsetCm: number,
    widthCm: number,
    bottomCm: number,
    heightCm: number,
    excludeId?: string,
  ): string {
    const wall = wallById(wallId)
    if (!wall) return '请先选择墙体'
    if (widthCm < MIN_OPENING_WIDTH_CM) return `门窗宽度至少 ${MIN_OPENING_WIDTH_CM} cm`
    if (offsetCm - widthCm / 2 < -0.01 || offsetCm + widthCm / 2 > wallLength(wall) + 0.01) {
      return '门窗超出墙段长度'
    }
    if (bottomCm < -0.01 || heightCm <= 0 || bottomCm + heightCm > wall.heightCm + 0.01) {
      return '门窗高度超出墙体'
    }
    if (openingConflict(wallId, offsetCm, widthCm, bottomCm, heightCm, excludeId)) {
      return '同一墙体上的开口会重叠，请先调整已有门窗。'
    }
    if (kind === 'doorway' && !doorwayRoomPair(rooms.value, wall, offsetCm, widthCm)) {
      return '门洞全宽需要相邻两个不同房间'
    }
    return ''
  }

  function openingTemplate(kind: 'doorway' | 'window'): ItemType {
    const id = kind === 'doorway' ? 'builtin.doorway' : 'builtin.window'
    return useCatalogStore().itemTypesById.get(id) ?? {
      id,
      elementKind: kind,
      name: kind === 'doorway' ? '门洞' : '窗户',
      category: 'opening',
      widthCm: kind === 'doorway' ? 90 : 180,
      depthCm: 14,
      heightCm: kind === 'doorway' ? 210 : 120,
      iconRef: kind,
      imageRef: '',
      defaultAnchorType: 'wall',
      configSchema: { properties: [] },
      renderKey: kind,
    }
  }

  function addDoorway(
    type: ItemType,
    wall: Wall,
    offsetCm: number,
    widthCm = type.widthCm,
  ): PlaceResult<Doorway> {
    const heightCm = Math.min(type.heightCm, wall.heightCm)
    const issue = openingIssue('doorway', wall.id, offsetCm, widthCm, 0, heightCm)
    if (issue) { error.value = issue; return { error: issue } }
    const pair = doorwayRoomPair(rooms.value, wall, offsetCm, widthCm)!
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
      deviceId: null,
    }
    apply(contents => { contents.doorways.push(doorway) })
    return { value: doorway }
  }

  function addWindow(
    type: ItemType,
    wall: Wall,
    offsetCm: number,
    widthCm = type.widthCm,
  ): PlaceResult<WindowElement> {
    const bottomCm = type.heightCm + WINDOW_SILL_CM <= wall.heightCm ? WINDOW_SILL_CM : 0
    const heightCm = Math.min(type.heightCm, wall.heightCm - bottomCm)
    const issue = openingIssue('window', wall.id, offsetCm, widthCm, bottomCm, heightCm)
    if (issue) { error.value = issue; return { error: issue } }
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
      heightCm,
      deviceId: null,
    }
    apply(contents => { contents.windows.push(window) })
    return { value: window }
  }

  function createOpening(
    kind: 'doorway' | 'window',
    wall: Wall,
    offsetCm: number,
    widthCm?: number,
  ): PlaceResult<Doorway | WindowElement> {
    const type = openingTemplate(kind)
    return kind === 'doorway'
      ? addDoorway(type, wall, offsetCm, widthCm)
      : addWindow(type, wall, offsetCm, widthCm)
  }

  function applyOpeningChanges(kind: 'doorway', openingId: string, changes: Partial<Doorway>, history?: boolean): boolean
  function applyOpeningChanges(kind: 'window', openingId: string, changes: Partial<WindowElement>, history?: boolean): boolean
  function applyOpeningChanges(
    kind: 'doorway' | 'window',
    openingId: string,
    changes: Partial<Doorway> | Partial<WindowElement>,
    history = true,
  ): boolean {
    const current = kind === 'doorway'
      ? doorways.value.find(item => item.id === openingId)
      : windows.value.find(item => item.id === openingId)
    if (!current) return false
    const next = { ...current, ...changes } as Doorway | WindowElement
    const wall = wallById(next.wallId)
    if (!wall) { error.value = '请先选择墙体'; return false }
    const issue = openingIssue(kind, wall.id, next.offsetCm, next.widthCm,
      next.bottomCm, next.heightCm, openingId)
    if (issue) { error.value = issue; return false }
    if (kind === 'doorway') {
      const doorway = next as Doorway
      const requestedRoomIds = (changes as Partial<Doorway>).roomIds
      const pair = doorwayRoomPair(rooms.value, wall, doorway.offsetCm, doorway.widthCm)!
      if (requestedRoomIds && !requestedRoomIds.every(id => pair.includes(id))) {
        error.value = '门洞全宽需要与指定的两个不同房间相邻'
        return false
      }
      doorway.roomIds = pair
      apply(contents => {
        contents.doorways = contents.doorways.map(item => item.id === openingId ? doorway : item)
      }, history)
    } else {
      const window = next as WindowElement
      const requestedRoomId = (changes as Partial<WindowElement>).roomId
      const adjacent = openingRoomId(rooms.value, wall, window.offsetCm, window.widthCm)
      if (requestedRoomId && adjacent && requestedRoomId !== adjacent) {
        error.value = '窗户全宽需要与所属房间相邻'
        return false
      }
      window.roomId = requestedRoomId === undefined ? adjacent : requestedRoomId ?? null
      apply(contents => {
        contents.windows = contents.windows.map(item => item.id === openingId ? window : item)
      }, history)
    }
    return true
  }

  function updateDoorway(doorwayId: string, changes: Partial<Doorway>, history = true): void {
    applyOpeningChanges('doorway', doorwayId, changes, history)
  }

  function updateWindow(windowId: string, changes: Partial<WindowElement>, history = true): void {
    applyOpeningChanges('window', windowId, changes, history)
  }

  function moveOpening(
    kind: 'doorway' | 'window',
    openingId: string,
    wall: Wall,
    offsetCm: number,
    history = false,
  ): boolean {
    return kind === 'doorway'
      ? applyOpeningChanges('doorway', openingId, { wallId: wall.id, offsetCm }, history)
      : applyOpeningChanges('window', openingId, { wallId: wall.id, offsetCm }, history)
  }

  function resizeOpening(
    kind: 'doorway' | 'window',
    openingId: string,
    offsetCm: number,
    widthCm: number,
  ): boolean {
    return kind === 'doorway'
      ? applyOpeningChanges('doorway', openingId, { offsetCm, widthCm }, true)
      : applyOpeningChanges('window', openingId, { offsetCm, widthCm }, true)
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
    hints,
    hintedIds,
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
    discardChanges,
    acceptServerVersion,
    itemPlacementIssue,
    appendItems,
    updateHouse,
    combineChanges,
    archived,
    recoverDraft,
    syncHome,
    commitStroke,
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
    moveNode,
    removeWall,
    addRoom,
    updateRoom,
    removeRoom,
    detectRooms,
    splitWall,
    acceptRecognition,
    addItem,
    updateItem,
    moveItem,
    removeItem,
    addDoorway,
    addWindow,
    createOpening,
    upgradeOpening,
    isSmartOpening,
    openingIssue,
    updateDoorway,
    updateWindow,
    moveOpening,
    resizeOpening,
    removeOpening,
    openingConflict,
    wallById,
    itemRoomFor,
    roomStats,
    floorAreaM2,
  }
})
