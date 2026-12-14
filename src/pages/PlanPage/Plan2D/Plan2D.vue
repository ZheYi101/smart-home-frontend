<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useCatalogStore } from '@/stores/catalog'
import { useDeviceStore } from '@/stores/devices'
import { useSessionStore } from '@/stores/session'
import { deviceSummary } from '@/utils/deviceDisplay'
import { useLayoutStore } from '@/stores/layout'
import type {
  CeilingPosition,
  FloorPosition,
  Item,
  ItemPosition,
  ItemType,
  Point,
  Wall,
  WallPosition,
} from '@/types/layout'
import {
  boxFootprint,
  doorwayRoomPair,
  itemCenter,
  itemFootprint,
  nearestWall,
  wallItemRooms,
  wallItemCenter,
  pointOnWall,
  polygonCenter,
  polygonCoversPolygon,
  wallAngleDeg,
  wallLength,
} from '@/utils/geometry'
import type { EditorTool } from '../types'

const props = defineProps<{
  tool: EditorTool
  armedType: ItemType | null
  snapEnabled: boolean
}>()

const emit = defineEmits<{ status: [message: string] }>()

const GRID_CM = 20
const SNAP_PX = 10
const WALL_SNAP_PX = 26

type DragState =
  | { kind: 'pan'; clientX: number; clientY: number; box: ViewBox }
  | { kind: 'item'; id: string; world: Point; position: ItemPosition }
  | { kind: 'wall'; wall: Wall; world: Point }
  | { kind: 'wall-endpoint'; wallId: string; endpoint: 'start' | 'end' }
  | { kind: 'room-vertex'; roomId: string; index: number }
  | { kind: 'opening'; elementKind: 'doorway' | 'window'; id: string }

interface ViewBox {
  x: number
  y: number
  width: number
  height: number
}

const session = useSessionStore()
const store = useLayoutStore()
const catalogStore = useCatalogStore()
const deviceStore = useDeviceStore()
const { boundary, rooms, walls, doorways, windows, items, selection } = storeToRefs(store)

const svg = ref<SVGSVGElement | null>(null)
const viewBox = ref<ViewBox>({ x: -100, y: -100, width: 1000, height: 800 })
const cursor = ref<Point | null>(null)
const wallStart = ref<Point | null>(null)
const roomPoints = ref<Point[]>([])
const drag = ref<DragState | null>(null)

const viewBoxAttr = computed(() =>
  `${viewBox.value.x} ${viewBox.value.y} ${viewBox.value.width} ${viewBox.value.height}`)

function rectPoints(xCm: number, yCm: number, widthCm: number, heightCm: number): string {
  return `${xCm},${yCm} ${xCm + widthCm},${yCm} ${xCm + widthCm},${yCm + heightCm} ${xCm},${yCm + heightCm}`
}

function polygonPoints(points: readonly Point[]): string {
  return points.map(point => `${point.xCm},${point.yCm}`).join(' ')
}

function cmPerPixel(): number {
  const element = svg.value
  if (!element) return 1
  const rect = element.getBoundingClientRect()
  return Math.max(viewBox.value.width / (rect.width || 1), viewBox.value.height / (rect.height || 1))
}

// 缩放只改变物体大小，普通视距下设备字样保持可读。
const canvasSize = ref({ width: 800, height: 600 })
let resize: ResizeObserver | undefined
const textSize = computed(() => Math.min(26, Math.max(6, 11.5 * Math.max(
  viewBox.value.width / canvasSize.value.width, viewBox.value.height / canvasSize.value.height,
))))

function wallToleranceCm(): number {
  return WALL_SNAP_PX * cmPerPixel()
}

function toWorld(event: { clientX: number; clientY: number }): Point {
  const element = svg.value
  if (!element) return { xCm: 0, yCm: 0 }
  const point = element.createSVGPoint()
  point.x = event.clientX
  point.y = event.clientY
  const matrix = element.getScreenCTM()
  if (!matrix) return { xCm: point.x, yCm: point.y }
  const world = point.matrixTransform(matrix.inverse())
  return { xCm: world.x, yCm: world.y }
}

function snapPoint(raw: Point, extra: readonly Point[] = []): Point {
  const tolerance = SNAP_PX * cmPerPixel()
  const candidates: Point[] = [
    ...walls.value.flatMap(wall => [wall.start, wall.end]),
    ...rooms.value.flatMap(room => room.vertices),
    ...extra,
  ]
  let best: Point | null = null
  let bestDistance = tolerance
  for (const candidate of candidates) {
    const distance = Math.hypot(candidate.xCm - raw.xCm, candidate.yCm - raw.yCm)
    if (distance < bestDistance) {
      best = candidate
      bestDistance = distance
    }
  }
  if (best) return { xCm: best.xCm, yCm: best.yCm }
  if (props.snapEnabled) {
    return {
      xCm: Math.round(raw.xCm / GRID_CM) * GRID_CM,
      yCm: Math.round(raw.yCm / GRID_CM) * GRID_CM,
    }
  }
  return raw
}

function fitView(): void {
  const points = boundary.value.length >= 3
    ? boundary.value
    : [{ xCm: 0, yCm: 0 }, { xCm: 800, yCm: 0 }, { xCm: 800, yCm: 600 }, { xCm: 0, yCm: 600 }]
  const xs = points.map(point => point.xCm)
  const ys = points.map(point => point.yCm)
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  const width = Math.max(...xs) - minX
  const height = Math.max(...ys) - minY
  const padding = Math.max(60, Math.max(width, height) * 0.08)
  viewBox.value = {
    x: minX - padding,
    y: minY - padding,
    width: Math.max(width + padding * 2, 200),
    height: Math.max(height + padding * 2, 200),
  }
}

function zoom(factor: number, anchor?: Point): void {
  const current = viewBox.value
  const nextWidth = Math.min(Math.max(current.width * factor, 200), 12000)
  const ratio = nextWidth / current.width
  const center = anchor ?? {
    xCm: current.x + current.width / 2,
    yCm: current.y + current.height / 2,
  }
  viewBox.value = {
    x: center.xCm - (center.xCm - current.x) * ratio,
    y: center.yCm - (center.yCm - current.y) * ratio,
    width: nextWidth,
    height: current.height * ratio,
  }
}

function onWheel(event: WheelEvent): void {
  const anchor = toWorld(event)
  zoom(event.deltaY > 0 ? 1.12 : 1 / 1.12, anchor)
}

function beginPan(event: PointerEvent): void {
  drag.value = {
    kind: 'pan',
    clientX: event.clientX,
    clientY: event.clientY,
    box: { ...viewBox.value },
  }
  svg.value?.setPointerCapture(event.pointerId)
}

function onCanvasPointerDown(event: PointerEvent): void {
  if (event.button === 1) {
    beginPan(event)
    return
  }
  if (event.button !== 0) return
  const world = toWorld(event)
  if (props.armedType) {
    placeType(props.armedType, world)
    return
  }
  if (props.tool === 'wall') {
    const point = snapPoint(world)
    if (!wallStart.value) {
      wallStart.value = point
      emit('status', '已确定起点，再点一次完成墙段；可连续绘制，Esc 结束。')
      return
    }
    const wall = store.addWall(wallStart.value, point)
    if (!wall) {
      emit('status', '墙段太短，已忽略。')
      return
    }
    store.select('wall', wall.id)
    wallStart.value = point
    return
  }
  if (props.tool === 'room') {
    const point = snapPoint(world, roomPoints.value.length ? [roomPoints.value[0]] : [])
    if (roomPoints.value.length >= 3) {
      const first = roomPoints.value[0]
      if (Math.hypot(point.xCm - first.xCm, point.yCm - first.yCm) < 0.01) {
        commitRoom()
        return
      }
    }
    roomPoints.value = [...roomPoints.value, point]
    emit('status', `已添加 ${roomPoints.value.length} 个顶点，回到起点或按 Enter 闭合。`)
    return
  }
  store.clearSelection()
}

function commitRoom(): void {
  if (roomPoints.value.length < 3) {
    emit('status', '房间至少需要 3 个顶点。')
    return
  }
  const room = store.addRoom(roomPoints.value)
  roomPoints.value = []
  if (room) {
    store.select('room', room.id)
    emit('status', '房间已添加，接着布放家具或门窗。')
  }
}

function cancelDrawing(): void {
  wallStart.value = null
  roomPoints.value = []
}

function selectElement(event: PointerEvent, kind: 'room' | 'wall' | 'item' | 'doorway' | 'window', id: string): void {
  if (event.button !== 0 || props.armedType || props.tool !== 'select') return
  event.stopPropagation()
  store.select(kind, id)
  if (event.button !== 0 || !session.admin) return
  if (kind === 'wall') {
    const wall = store.wallById(id)
    if (!wall) return
    store.beginGesture()
    drag.value = { kind: 'wall', wall, world: toWorld(event) }
    svg.value?.setPointerCapture(event.pointerId)
  } else if (kind === 'item') {
    const item = items.value.find(candidate => candidate.id === id)
    if (!item) return
    store.beginGesture()
    drag.value = {
      kind: 'item',
      id,
      world: toWorld(event),
      position: JSON.parse(JSON.stringify(item.position)) as ItemPosition,
    }
    svg.value?.setPointerCapture(event.pointerId)
  } else if (kind === 'doorway' || kind === 'window') {
    store.beginGesture()
    drag.value = { kind: 'opening', elementKind: kind, id }
    svg.value?.setPointerCapture(event.pointerId)
  }
}

function startWallEndpointDrag(event: PointerEvent, wall: Wall, endpoint: 'start' | 'end'): void {
  event.stopPropagation()
  if (event.button !== 0) return
  store.select('wall', wall.id)
  store.beginGesture()
  drag.value = { kind: 'wall-endpoint', wallId: wall.id, endpoint }
  svg.value?.setPointerCapture(event.pointerId)
}

function startRoomVertexDrag(event: PointerEvent, roomId: string, index: number): void {
  event.stopPropagation()
  if (event.button !== 0) return
  store.beginGesture()
  drag.value = { kind: 'room-vertex', roomId, index }
  svg.value?.setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent): void {
  cursor.value = toWorld(event)
  const current = drag.value
  if (!current) return
  if (current.kind === 'pan') {
    const scale = cmPerPixel()
    viewBox.value = {
      ...current.box,
      x: current.box.x - (event.clientX - current.clientX) * scale,
      y: current.box.y - (event.clientY - current.clientY) * scale,
    }
    return
  }
  if (current.kind === 'wall') {
    const rawX = cursor.value.xCm - current.world.xCm
    const rawY = cursor.value.yCm - current.world.yCm
    const dx = props.snapEnabled ? Math.round(rawX / GRID_CM) * GRID_CM : rawX
    const dy = props.snapEnabled ? Math.round(rawY / GRID_CM) * GRID_CM : rawY
    const { start, end, id } = current.wall
    const actual = store.wallById(id)
    if (!actual || (start.xCm + dx === actual.start.xCm && start.yCm + dy === actual.start.yCm)) return
    store.updateWall(id, {
      start: { xCm: start.xCm + dx, yCm: start.yCm + dy },
      end: { xCm: end.xCm + dx, yCm: end.yCm + dy },
    }, false)
    return
  }
  if (current.kind === 'item') {
    dragItem(current, cursor.value)
    return
  }
  if (current.kind === 'wall-endpoint') {
    const point = snapPoint(cursor.value)
    store.updateWall(current.wallId, { [current.endpoint]: point }, false)
    return
  }
  if (current.kind === 'room-vertex') {
    const room = rooms.value.find(candidate => candidate.id === current.roomId)
    if (!room) return
    const point = snapPoint(cursor.value)
    const vertices = room.vertices.map((vertex, index) => (index === current.index ? point : vertex))
    store.updateRoom(current.roomId, { vertices }, false)
    return
  }
  if (current.kind === 'opening') {
    const opening = current.elementKind === 'doorway'
      ? doorways.value.find(candidate => candidate.id === current.id)
      : windows.value.find(candidate => candidate.id === current.id)
    if (!opening) return
    const target = nearestWall(walls.value, cursor.value, wallToleranceCm() * 1.6)
    if (!target) return
    const half = opening.widthCm / 2
    const length = wallLength(target.wall)
    if (length < opening.widthCm) return
    const offsetCm = Math.min(Math.max(target.offsetCm, half), length - half)
    store.moveOpening(current.elementKind, current.id, target.wall, offsetCm)
  }
}

function dragItem(current: Extract<DragState, { kind: 'item' }>, world: Point): void {
  const item = items.value.find(candidate => candidate.id === current.id)
  if (!item) return
  const dx = world.xCm - current.world.xCm
  const dy = world.yCm - current.world.yCm
  if (item.anchorType === 'wall') {
    const target = nearestWall(walls.value, world, wallToleranceCm() * 1.6)
    if (!target) return
    const half = item.dimensions.widthCm / 2
    const length = wallLength(target.wall)
    if (length < item.dimensions.widthCm) return
    const offsetCm = Math.min(Math.max(target.offsetCm, half), length - half)
    store.moveItem(item.id, {
      offsetCm,
      zCm: (current.position as WallPosition).zCm,
    }, target.wall.id)
    return
  }
  const start = current.position as FloorPosition & CeilingPosition
  let x = start.xCm + dx
  let y = start.yCm + dy
  if (props.snapEnabled) {
    x = Math.round(x / GRID_CM) * GRID_CM
    y = Math.round(y / GRID_CM) * GRID_CM
  }
  const position = item.anchorType === 'ceiling'
    ? { xCm: x, yCm: y, offsetFromCeilingCm: start.offsetFromCeilingCm }
    : { xCm: x, yCm: y, zCm: start.zCm }
  store.moveItem(item.id, position)
}

function endDrag(event: PointerEvent): void {
  store.endGesture()
  if (drag.value) {
    try {
      svg.value?.releasePointerCapture(event.pointerId)
    } catch {
      // Capture may already be released.
    }
    drag.value = null
  }
}

function previewFor(type: ItemType): {
  polygons: Point[][]
  valid: boolean
  message: string
} | null {
  if (!cursor.value) return null
  const point = snapPoint(cursor.value)
  if (type.elementKind !== 'item') {
    const target = nearestWall(walls.value, cursor.value, wallToleranceCm())
    if (!target) return { polygons: [], valid: false, message: '把门窗移到墙体上再放置。' }
    const half = type.widthCm / 2
    const length = wallLength(target.wall)
    if (length < type.widthCm) return { polygons: [], valid: false, message: '墙段太短，放不下该开口。' }
    const offsetCm = Math.min(Math.max(target.offsetCm, half), length - half)
    const center = pointOnWall(target.wall, offsetCm)
    const polygons = [boxFootprint(center, type.widthCm, target.wall.thicknessCm, wallAngleDeg(target.wall))]
    if (type.elementKind === 'doorway') {
      const pair = doorwayRoomPair(rooms.value, target.wall, offsetCm, type.widthCm)
      const heightCm = Math.min(type.heightCm, target.wall.heightCm)
      if (store.openingConflict(target.wall.id, offsetCm, type.widthCm, 0, heightCm)) {
        return { polygons, valid: false, message: '与已有门窗重叠，请换个位置。' }
      }
      return {
        polygons,
        valid: Boolean(pair),
        message: pair ? '点击放置门洞。' : '门洞全宽需要相邻两个不同房间。',
      }
    }
    const bottomCm = type.heightCm + 90 <= target.wall.heightCm ? 90 : 0
    if (store.openingConflict(target.wall.id, offsetCm, type.widthCm, bottomCm, type.heightCm)) {
      return { polygons, valid: false, message: '与已有门窗重叠，请换个位置。' }
    }
    return { polygons, valid: true, message: '点击放置窗户。' }
  }
  if (type.defaultAnchorType === 'wall') {
    const target = nearestWall(walls.value, cursor.value, wallToleranceCm())
    if (!target) return { polygons: [], valid: false, message: '把墙挂物品移到墙边再放置。' }
    const half = type.widthCm / 2
    const length = wallLength(target.wall)
    if (length < type.widthCm) return { polygons: [], valid: false, message: '墙段太短，放不下该物品。' }
    const offsetCm = Math.min(Math.max(target.offsetCm, half), length - half)
    const room = wallItemRooms(rooms.value, target.wall, offsetCm, type.widthCm, type.depthCm)[0]
    const roomId = room?.id
    const polygons = [boxFootprint(
      wallItemCenter(target.wall, offsetCm, type.depthCm, room), type.widthCm, type.depthCm, wallAngleDeg(target.wall))]
    return {
      polygons,
      valid: Boolean(roomId),
      message: roomId ? '点击放置，高度可在检查器调整。' : '墙面未与房间相邻。',
    }
  }
  const footprint = boxFootprint(point, type.widthCm, type.depthCm, 0)
  const room = rooms.value.find(candidate => polygonCoversPolygon(candidate.vertices, footprint))
  return {
    polygons: [footprint],
    valid: Boolean(room),
    message: room ? `点击放入 ${room.name}。` : '物品需要完整落在同一房间内。',
  }
}

const preview = computed(() => (props.armedType ? previewFor(props.armedType) : null))

function placeType(type: ItemType, world: Point): void {
  const point = snapPoint(world)
  if (type.elementKind !== 'item') {
    const target = nearestWall(walls.value, world, wallToleranceCm())
    if (!target) {
      emit('status', '请把门窗放到墙体上。')
      return
    }
    const half = type.widthCm / 2
    const length = wallLength(target.wall)
    if (length < type.widthCm) {
      emit('status', '墙段太短，放不下该开口。')
      return
    }
    const offsetCm = Math.min(Math.max(target.offsetCm, half), length - half)
    const result = type.elementKind === 'doorway'
      ? store.addDoorway(type, target.wall, offsetCm)
      : store.addWindow(type, target.wall, offsetCm)
    if (result.error || !result.value) {
      emit('status', result.error ?? '放置失败。')
      return
    }
    store.select(type.elementKind, result.value.id)
    emit('status', `${type.name}已放置。`)
    return
  }
  if (type.defaultAnchorType === 'wall') {
    const target = nearestWall(walls.value, world, wallToleranceCm())
    if (!target) {
      emit('status', '请把墙挂物品放到墙边。')
      return
    }
    const half = type.widthCm / 2
    const length = wallLength(target.wall)
    const offsetCm = Math.min(Math.max(target.offsetCm, half), Math.max(length - half, half))
    const result = store.addItem(type, { wall: target.wall, offsetCm })
    if (result.error || !result.value) {
      emit('status', result.error ?? '放置失败。')
      return
    }
    store.select('item', result.value.id)
    emit('status', `${type.name}已放置。`)
    return
  }
  const result = store.addItem(type, { point })
  if (result.error || !result.value) {
    emit('status', result.error ?? '放置失败。')
    return
  }
  store.select('item', result.value.id)
  emit('status', `${type.name}已放置。`)
}

function onDrop(event: DragEvent): void {
  if (!session.admin) return
  const typeId = event.dataTransfer?.getData('application/x-item-type')
  if (!typeId) return
  const type = catalogStore.itemTypes.find(candidate => candidate.id === typeId)
  if (!type) return
  placeType(type, toWorld(event))
}

const openingShapes = computed(() => {
  const shapes: { id: string; kind: 'doorway' | 'window'; points: string; label: string; center: Point; angle: number }[] = []
  for (const doorway of doorways.value) {
    const wall = store.wallById(doorway.wallId)
    if (!wall) continue
    const center = pointOnWall(wall, doorway.offsetCm)
    shapes.push({
      id: doorway.id,
      kind: 'doorway',
      points: polygonPoints(boxFootprint(center, doorway.widthCm, wall.thicknessCm, wallAngleDeg(wall))),
      label: doorway.deviceId ? '门 · ' + deviceSummary(deviceStore.devices[doorway.deviceId]) : '门',
      center, angle: wallAngleDeg(wall),
    })
  }
  for (const window of windows.value) {
    const wall = store.wallById(window.wallId)
    if (!wall) continue
    const center = pointOnWall(wall, window.offsetCm)
    shapes.push({
      id: window.id,
      kind: 'window',
      points: polygonPoints(boxFootprint(center, window.widthCm, wall.thicknessCm, wallAngleDeg(wall))),
      label: window.deviceId ? '窗 · ' + deviceSummary(deviceStore.devices[window.deviceId]) : '窗',
      center, angle: wallAngleDeg(wall),
    })
  }
  return shapes
})

const itemShapes = computed(() => items.value.map(item => {
  const wall = item.wallId ? store.wallById(item.wallId) : null
  const room = rooms.value.find(candidate => candidate.id === item.roomId)
  const points = itemFootprint(item, wall, room)
  return {
    item,
    footprint: points,
    points: points.length ? polygonPoints(points) : '',
    center: points.length ? itemCenter(item, wall, room) : null,
  }
}))

// 房间名尽量靠近中心；中心落在家具或凹口处时，从内部空地选择最近的可读位置。
const roomCenters = computed(() => {
  const centers = new Map<string, Point>()
  for (const room of rooms.value) {
    if (room.vertices.length < 3) continue
    const centroid = polygonCenter(room.vertices)
    const xs = room.vertices.map(p => p.xCm)
    const ys = room.vertices.map(p => p.yCm)
    const minX = Math.min(...xs)
    const minY = Math.min(...ys)
    const width = Math.max(...xs) - minX
    const depth = Math.max(...ys) - minY
    const half = (room.name.length + 1) * textSize.value * .58
    const obstacles = itemShapes.value.filter(s => s.item.roomId === room.id && s.footprint.length)
      .map(({ footprint }) => ({
        left: Math.min(...footprint.map(p => p.xCm)) - half,
        right: Math.max(...footprint.map(p => p.xCm)) + half,
        top: Math.min(...footprint.map(p => p.yCm)) - textSize.value * 1.5,
        bottom: Math.max(...footprint.map(p => p.yCm)) + textSize.value * 2.5,
      }))
    const available = (point: Point) => !obstacles.some(o =>
      point.xCm >= o.left && point.xCm <= o.right && point.yCm >= o.top && point.yCm <= o.bottom)
    const candidates = [centroid]
    for (let ix = 1; ix < 10; ix++) for (let iy = 1; iy < 10; iy++) {
      candidates.push({ xCm: minX + ix * width / 10, yCm: minY + iy * depth / 10 })
    }
    const distance = (p: Point) => Math.hypot(p.xCm - centroid.xCm, p.yCm - centroid.yCm)
    const spot = candidates.sort((a, b) => distance(a) - distance(b)).find(point => available(point)
      && polygonCoversPolygon(room.vertices, boxFootprint(point, half * 2, textSize.value * 2, 0)))
    if (spot) centers.set(room.id, spot)
  }
  return centers
})

const itemLabels = computed(() => itemShapes.value.flatMap(({ item, center }) => {
  if (!center) return []
  const stacked = item.anchorType !== 'ceiling' && itemShapes.value.some(other =>
    other.item.anchorType === 'ceiling' && other.center &&
    Math.abs(other.center.xCm - center.xCm) < textSize.value * 3 &&
    Math.abs(other.center.yCm - center.yCm) < textSize.value * 2)
  const offset = item.anchorType === 'ceiling' ? -2.2 : (item.deviceId || stacked ? 1 : 0)
  return [{ item, x: center.xCm, y: center.yCm + offset * textSize.value }]
}))

const selectedWall = computed<Wall | null>(() =>
  selection.value?.kind === 'wall'
    ? walls.value.find(wall => wall.id === selection.value?.id) ?? null
    : null)
const selectedRoom = computed(() =>
  selection.value?.kind === 'room'
    ? rooms.value.find(room => room.id === selection.value?.id) ?? null
    : null)

function deviceOnline(item: Item): boolean | null {
  if (!item.deviceId) return null
  const snapshot = deviceStore.devices[item.deviceId]
  return snapshot ? snapshot.online : null
}

function isSelected(kind: string, id: string): boolean {
  return selection.value?.kind === kind && selection.value.id === id
}

function onKeyDown(event: KeyboardEvent): void {
  if (!session.admin || document.querySelector('dialog[open]')) return
  const target = event.target as HTMLElement | null
  if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
  if (event.key === 'Escape') {
    cancelDrawing()
    return
  }
  if (event.key === 'Enter' && props.tool === 'room' && roomPoints.value.length >= 3) {
    event.preventDefault()
    commitRoom()
  }
  if ((event.key === 'Delete' || event.key === 'Backspace') && roomPoints.value.length) {
    event.preventDefault()
    roomPoints.value = roomPoints.value.slice(0, -1)
  }
}

watch(() => props.tool, cancelDrawing)
watch(() => props.armedType, cancelDrawing)
watch(boundary, fitView)

onMounted(() => {
  fitView()
  resize = new ResizeObserver(([entry]) => {
    if (entry.contentRect.width > 0 && entry.contentRect.height > 0) canvasSize.value = entry.contentRect
  })
  if (svg.value) resize.observe(svg.value)
  window.addEventListener('keydown', onKeyDown)
})

onUnmounted(() => {
  resize?.disconnect()
  window.removeEventListener('keydown', onKeyDown)
})

defineExpose({ fitView, zoom })
</script>

<template>
  <div class="plan2d">
    <svg
      ref="svg"
      class="plan2d__canvas"
      :viewBox="viewBoxAttr"
      role="application"
      aria-label="二维户型编辑画布"
      @pointerdown="onCanvasPointerDown"
      @pointermove="onPointerMove"
      @pointerup="endDrag"
      @pointercancel="endDrag"
      @wheel.prevent="onWheel"
      @contextmenu.prevent="cancelDrawing"
      @dragover.prevent
      @drop.prevent="onDrop"
    >
      <defs>
        <pattern id="plan-grid" :width="GRID_CM" :height="GRID_CM" patternUnits="userSpaceOnUse">
          <path :d="`M ${GRID_CM} 0 L 0 0 0 ${GRID_CM}`" class="plan2d__grid-line" />
        </pattern>
        <pattern id="plan-grid-major" :width="GRID_CM * 5" :height="GRID_CM * 5" patternUnits="userSpaceOnUse">
          <rect :width="GRID_CM * 5" :height="GRID_CM * 5" fill="url(#plan-grid)" />
          <path :d="`M ${GRID_CM * 5} 0 L 0 0 0 ${GRID_CM * 5}`" class="plan2d__grid-major" />
        </pattern>
      </defs>

      <rect
        :x="viewBox.x"
        :y="viewBox.y"
        :width="viewBox.width"
        :height="viewBox.height"
        fill="url(#plan-grid-major)"
      />

      <polygon
        v-if="boundary.length >= 3"
        class="plan2d__floor"
        :points="polygonPoints(boundary)"
      />

      <g v-for="room in rooms" :key="room.id">
        <polygon
          :class="['plan2d__room', { 'plan2d__room--selected': isSelected('room', room.id) }]"
          :points="polygonPoints(room.vertices)"
          @pointerdown="selectElement($event, 'room', room.id)"
        />
        <text
          v-if="roomCenters.get(room.id)"
          class="plan2d__room-name"
          :style="{ fontSize: textSize * 1.1 + 'px' }"
          :transform="`translate(${roomCenters.get(room.id)!.xCm}, ${roomCenters.get(room.id)!.yCm})`"
        >
          {{ room.name }}
        </text>
      </g>

      <line
        v-for="wall in walls"
        :key="wall.id"
        :x1="wall.start.xCm"
        :y1="wall.start.yCm"
        :x2="wall.end.xCm"
        :y2="wall.end.yCm"
        :class="['plan2d__wall', { 'plan2d__wall--selected': isSelected('wall', wall.id) }]"
        :stroke-width="wall.thicknessCm"
        @pointerdown="selectElement($event, 'wall', wall.id)"
      />

      <g v-for="shape in openingShapes" :key="shape.id">
        <polygon
          :class="['plan2d__opening', `plan2d__opening--${shape.kind}`,
                   { 'plan2d__opening--selected': isSelected(shape.kind, shape.id) }]"
          :points="shape.points"
          @pointerdown="selectElement($event, shape.kind, shape.id)"
        />
      </g>

      <g v-for="shape in itemShapes" :key="shape.item.id">
        <template v-if="shape.points">
          <polygon
            :class="['plan2d__item', { 'plan2d__item--selected': isSelected('item', shape.item.id) }]"
            :points="shape.points"
            @pointerdown="selectElement($event, 'item', shape.item.id)"
          />
          <circle
            v-if="deviceOnline(shape.item) !== null"
            :cx="shape.center!.xCm"
            :cy="shape.center!.yCm"
            r="4"
            :class="['plan2d__device-dot', { 'plan2d__device-dot--offline': deviceOnline(shape.item) === false }]"
          />
        </template>
      </g>

      <text v-for="entry in itemLabels" :key="'label:' + entry.item.id"
        class="plan2d__item-name"
        :style="{ fontSize: textSize + 'px' }"
        :transform="`translate(${entry.x}, ${entry.y})`"
      >
        {{ entry.item.name }}
        <tspan v-if="entry.item.deviceId" x="0" dy="1.15em">{{ deviceSummary(deviceStore.devices[entry.item.deviceId]) }}</tspan>
      </text>
      <text v-for="shape in openingShapes" :key="'note:' + shape.id"
        class="plan2d__opening-label"
        :style="{ fontSize: textSize + 'px' }"
        :transform="`translate(${shape.center.xCm}, ${shape.center.yCm}) rotate(${canvasSize.width < 540 ? (shape.angle + 270) % 180 - 90 : 0})`"
      >
        {{ shape.label }}
      </text>

      <g v-if="session.admin && selectedWall && tool === 'select' && !armedType">
        <circle
          v-for="endpoint in (['start', 'end'] as const)"
          :key="endpoint"
          :cx="selectedWall[endpoint].xCm"
          :cy="selectedWall[endpoint].yCm"
          r="7"
          class="plan2d__handle"
          @pointerdown="startWallEndpointDrag($event, selectedWall, endpoint)"
        />
      </g>

      <g v-if="session.admin && selectedRoom && tool === 'select' && !armedType">
        <circle
          v-for="(vertex, index) in selectedRoom.vertices"
          :key="index"
          :cx="vertex.xCm"
          :cy="vertex.yCm"
          r="6"
          class="plan2d__handle plan2d__handle--vertex"
          @pointerdown="startRoomVertexDrag($event, selectedRoom.id, index)"
        />
      </g>

      <g v-if="wallStart && cursor" class="plan2d__draft">
        <line
          :x1="wallStart.xCm"
          :y1="wallStart.yCm"
          :x2="snapPoint(cursor).xCm"
          :y2="snapPoint(cursor).yCm"
          stroke-width="3"
        />
        <circle :cx="snapPoint(cursor).xCm" :cy="snapPoint(cursor).yCm" r="5" />
      </g>

      <g v-if="roomPoints.length" class="plan2d__draft">
        <polyline
          :points="polygonPoints(cursor ? [...roomPoints, snapPoint(cursor)] : roomPoints)"
          fill="none"
          stroke-width="2"
        />
        <circle
          v-for="(point, index) in roomPoints"
          :key="index"
          :cx="point.xCm"
          :cy="point.yCm"
          :r="index === 0 ? 6 : 4"
        />
      </g>

      <g v-if="preview">
        <polygon
          v-for="(polygon, index) in preview.polygons"
          :key="index"
          :class="['plan2d__preview', { 'plan2d__preview--invalid': !preview.valid }]"
          :points="polygonPoints(polygon)"
        />
      </g>
    </svg>

    <div class="plan2d__zoom" role="group" aria-label="画布缩放">
      <button type="button" aria-label="放大" @click="zoom(1 / 1.2)">+</button>
      <button type="button" aria-label="缩小" @click="zoom(1.2)">−</button>
      <button type="button" class="plan2d__fit" @click="fitView">适应</button>
    </div>

    <p v-if="preview" :class="['plan2d__hint', { 'plan2d__hint--invalid': !preview.valid }]" role="status">
      {{ preview.message }}
    </p>
  </div>
</template>

<style scoped lang="scss" src="./Plan2D.scss"></style>
