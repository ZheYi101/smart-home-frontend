<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { touchViewport, type ViewBox } from './touchViewport'
import { storeToRefs } from 'pinia'
import { useCatalogStore } from '@/stores/catalog'
import { useDeviceStore } from '@/stores/devices'
import { useRobotStore } from '@/stores/robots'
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
import type { Trace } from '@/types/vision'
import type { EditorTool } from '../types'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import { useDrawing } from './useDrawing'
import { GRID_CM } from '@/utils/drawing'

const props = defineProps<{
  tool: EditorTool
  armedType: ItemType | null
  snapEnabled: boolean
  withWalls: boolean
  autoRooms: boolean
  trace?: Trace
}>()

const emit = defineEmits<{ status: [message: string]; finish: []; outerWalls: []; placing: []; cancelPlacement: [] }>()

const SNAP_PX = 10
const WALL_SNAP_PX = 26

type DragState =
  | { kind: 'pan'; clientX: number; clientY: number; box: ViewBox }
  | { kind: 'item'; id: string; world: Point; position: ItemPosition }
  | { kind: 'wall'; wall: Wall; world: Point }
  | { kind: 'wall-endpoint'; wallId: string; endpoint: 'start' | 'end' }
  | { kind: 'room-vertex'; roomId: string; index: number }
  | { kind: 'opening'; elementKind: 'doorway' | 'window'; id: string }

const session = useSessionStore()
const store = useLayoutStore()
const catalogStore = useCatalogStore()
const deviceStore = useDeviceStore()
const robotStore = useRobotStore()
const { boundary, rooms, walls, doorways, windows, items, selection, floor } = storeToRefs(store)

const svg = ref<SVGSVGElement | null>(null)
const viewBox = ref<ViewBox>({ x: -100, y: -100, width: 1000, height: 800 })
const cursor = ref<Point | null>(null)
const drawing = useDrawing(props, cmPerPixel, message => emit('status', message), () => emit('finish'))
const { path, future, active, unfinished, point, tip, sketch, draggingBox, draggingWall, closed, warning, measure, previewIssue } = drawing
const drag = ref<DragState | null>(null)

const viewBoxAttr = computed(() =>
  `${viewBox.value.x} ${viewBox.value.y} ${viewBox.value.width} ${viewBox.value.height}`)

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
  const padding = Math.max(60, Math.max(width, height) * 0.085)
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

const touch = touchViewport(viewBox, toWorld, cmPerPixel, () => {
  drawing.interrupt()
  store.endGesture(true)
  drag.value = null
  cursor.value = null
})

function captureTouch(event: PointerEvent) {
  if (event.pointerType !== 'touch') return
  svg.value?.setPointerCapture(event.pointerId)
  if (touch.down(event)) event.stopPropagation()
}

function onCanvasPointerDown(event: PointerEvent): void {
  if (event.button === 1) {
    beginPan(event)
    return
  }
  if (event.button !== 0) return
  const world = toWorld(event)
  if (props.armedType) {
    // 触屏在抬手时才落位，保留双指调整视距的机会。
    if (event.pointerType === 'touch') { cursor.value = world; return }
    if (session.admin && placeType(props.armedType, world) && !event.shiftKey) emit('placing')
    return
  }
  if (active.value && session.admin) {
    drawing.begin(event, world)
    svg.value?.setPointerCapture(event.pointerId)
    return
  }
  store.clearSelection()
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
  if (touch.move(event)) return
  cursor.value = toWorld(event)
  const current = drag.value
  if (!current) {
    if (active.value && !props.armedType) drawing.move(event, cursor.value)
    return
  }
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
    const old = store.wallById(current.wallId)?.[current.endpoint]
    if (old) store.moveVertex(old, point)
    return
  }
  if (current.kind === 'room-vertex') {
    const room = rooms.value.find(candidate => candidate.id === current.roomId)
    if (!room) return
    const point = snapPoint(cursor.value)
    store.moveVertex(room.vertices[current.index], point)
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
  if (touch.up(event)) return
  if (event.pointerType === 'touch' && props.armedType && session.admin) {
    if (placeType(props.armedType, toWorld(event))) emit('placing')
    cursor.value = null
    return
  }
  if (!drag.value && active.value && session.admin) drawing.release(event, toWorld(event))
  store.endGesture(event.type === 'pointercancel')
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

function placeType(type: ItemType, world: Point): boolean | undefined {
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
    return true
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
    return true
  }
  const result = store.addItem(type, { point })
  if (result.error || !result.value) {
    emit('status', result.error ?? '放置失败。')
    return
  }
  store.select('item', result.value.id)
  emit('status', `${type.name}已放置。`)
  return true
}

function onDrop(event: DragEvent): void {
  if (!session.admin || unfinished.value) return
  const typeId = event.dataTransfer?.getData('application/x-item-type')
  if (!typeId) return
  const type = catalogStore.itemTypes.find(candidate => candidate.id === typeId)
  if (!type) return
  drawing.reset()
  emit('placing')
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

watch(() => props.armedType, drawing.reset)
watch(() => JSON.stringify([store.floor?.id, boundary.value]), fitView)

const activeRobots = computed(() => robotStore.forFloor(floor.value?.id))
const robotLines = computed(() => activeRobots.value.map(robot => ({
  deviceId: robot.deviceId,
  name: robot.name,
  status: robot.status,
  battery: Math.round(robot.batteryPercent),
  xCm: robot.xCm,
  yCm: robot.yCm,
  headingDeg: robot.headingDeg,
  path: robot.path.map(point => `${point.xCm},${point.yCm}`).join(' '),
  trail: robot.trail.map(point => `${point.xCm},${point.yCm}`).join(' '),
})))

onMounted(() => {
  fitView()
  robotStore.subscribe()
  void robotStore.load()
  resize = new ResizeObserver(([entry]) => {
    if (entry.contentRect.width > 0 && entry.contentRect.height > 0) canvasSize.value = entry.contentRect
  })
  if (svg.value) resize.observe(svg.value)
})

onUnmounted(() => {
  store.endGesture()
  resize?.disconnect()
})

defineExpose({ fitView, zoom, unfinished, hasPath: computed(() => path.value.length > 0),
  hasRedo: computed(() => future.value.length > 0), resetDrawing: drawing.reset, handleKey: drawing.handleKey,
  undoPoint: drawing.back, redoPoint: drawing.forward })
</script>

<template>
  <div class="plan2d">
    <svg
      ref="svg"
      :class="['plan2d__canvas', { 'plan2d__canvas--draw': active || !!armedType }]"
      :viewBox="viewBoxAttr"
      role="application"
      aria-label="二维户型编辑画布"
      @pointerdown.capture="captureTouch"
      @pointerdown="onCanvasPointerDown"
      @pointermove="onPointerMove"
      @pointerup="endDrag"
      @pointercancel="endDrag"
      @lostpointercapture.self="touch.up($event)"
      @pointerleave="drawing.leave(); cursor = null"
      @wheel.prevent="onWheel"
      @contextmenu.prevent="active && ($event as PointerEvent).pointerType !== 'touch' && drawing.cancel()"
      @dragover.prevent
      @drop.prevent="onDrop"
    >
      <defs>
        <clipPath v-if="trace" id="trace-boundary"><polygon :points="polygonPoints(boundary)" /></clipPath>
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

      <image v-if="trace" :href="trace.image" :opacity="trace.opacity" preserveAspectRatio="none" pointer-events="none"
        :x="trace.xCm" :y="trace.yCm" :width="trace.widthCm" :height="trace.depthCm" clip-path="url(#trace-boundary)" />
      <polygon v-if="boundary.length >= 3" :points="polygonPoints(boundary)" fill="url(#plan-grid-major)" pointer-events="none" />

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

      <!-- 小物品在保存前也要能选中，扩大命中区放在真实轮廓下方，避免遮挡邻近物品。 -->
      <g v-if="tool === 'select' && !armedType">
        <template v-for="shape in itemShapes" :key="shape.item.id">
          <circle v-if="shape.center" fill="transparent" :r="textSize * (canvasSize.width <= 600 ? 1.55 : 1)"
            :cx="shape.center.xCm" :cy="shape.center.yCm" @pointerdown="selectElement($event, 'item', shape.item.id)" />
        </template>
      </g>
      <g v-for="shape in itemShapes" :key="shape.item.id">
        <template v-if="shape.points">
          <polygon
            :class="['plan2d__item', { 'plan2d__item--selected': isSelected('item', shape.item.id),
              'plan2d__item--hint': store.hintedIds.has(shape.item.id) }]"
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
        @pointerdown="selectElement($event, 'item', entry.item.id)"
        :style="{ fontSize: textSize + 'px' }"
        :transform="`translate(${entry.x}, ${entry.y})`"
      >
        {{ entry.item.name }}
        <tspan v-if="entry.item.deviceId" x="0" dy="1.15em">{{ deviceSummary(deviceStore.devices[entry.item.deviceId]) }}</tspan>
      </text>
      <text v-for="shape in openingShapes" :key="'note:' + shape.id"
        class="plan2d__opening-label"
        @pointerdown="selectElement($event, shape.kind, shape.id)"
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
          :r="textSize * .58"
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
          :r="textSize * .55"
          class="plan2d__handle plan2d__handle--vertex"
          @pointerdown="startRoomVertexDrag($event, selectedRoom.id, index)"
        />
      </g>

      <g v-if="robotLines.length" class="plan2d__robots" pointer-events="none">
        <template v-for="robot in robotLines" :key="robot.deviceId">
          <polyline v-if="robot.path" :points="robot.path" class="plan2d__robot-path" />
          <polyline v-if="robot.trail" :points="robot.trail" class="plan2d__robot-trail" />
          <g :transform="`translate(${robot.xCm}, ${robot.yCm})`">
            <circle r="14" class="plan2d__robot-body" />
            <path d="M -6 0 L 10 0 M 4 -5 L 10 0 L 4 5" class="plan2d__robot-heading"
              :transform="`rotate(${robot.headingDeg})`" />
            <text :y="textSize * 2.4" text-anchor="middle" class="plan2d__robot-label"
              :style="{ fontSize: textSize + 'px' }">{{ robot.battery }}%</text>
          </g>
        </template>
      </g>

      <g v-if="active && !armedType" class="plan2d__draft" :class="{ 'plan2d__draft--bad': warning || previewIssue }">
        <template v-if="point">
          <path :d="`M ${point.xCm} ${viewBox.y} v ${viewBox.height} M ${viewBox.x} ${point.yCm} h ${viewBox.width}`" />
          <circle :cx="point.xCm" :cy="point.yCm" :r="textSize * .55" class="plan2d__target" />
        </template>
        <polygon v-if="tool === 'room' && sketch.length >= 3" :points="polygonPoints(sketch)" />
        <polyline v-if="sketch.length > 1" :points="polygonPoints(sketch)" :class="{ 'plan2d__box': draggingBox }" />
        <circle v-for="(p, index) in draggingWall ? [] : path" :key="index" :cx="p.xCm" :cy="p.yCm"
          :r="textSize * (index ? .34 : .63)" :class="{ 'plan2d__start': index === 0 }" />
        <circle v-if="!draggingWall && path.length >= 3" :cx="path[0].xCm" :cy="path[0].yCm"
          :r="textSize * (closed ? 1.15 : .94)" class="plan2d__ring" />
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

    <div class="plan2d__controls">
      <div v-if="armedType" class="plan2d__placement" role="status">
        <strong>放置 · {{ armedType.name }}</strong>
        <span>{{ armedType.widthCm }} × {{ armedType.depthCm }} × {{ armedType.heightCm }} cm</span>
        <AppButton size="sm" variant="ghost" aria-label="取消放置" @click="emit('cancelPlacement')">取消</AppButton>
      </div>
      <div v-else-if="active" class="plan2d__draft-actions">
        <template v-if="path.length">
          <span>{{ tool === 'wall' ? '墙段' : '顶点' }} {{ tool === 'wall' ? path.length - 1 : path.length }}</span>
          <AppButton size="sm" variant="ghost" @click="drawing.back">退一点</AppButton>
          <AppButton v-if="tool === 'room'" variant="ghost" size="sm" @click="drawing.cancel">取消</AppButton>
          <AppButton size="sm" variant="primary" :disabled="tool === 'room' && path.length < 3" @click="drawing.done">
            {{ tool === 'room' ? '完成房间' : '结束画墙' }}
          </AppButton>
        </template>
        <template v-else-if="tool === 'wall'">
          <AppButton size="sm" variant="ghost" @click="emit('outerWalls')">沿轮廓建墙</AppButton>
          <span>拖动画单墙，点选连画</span>
        </template>
        <span v-else>拖出矩形，或逐点绘制后点起点闭合</span>
      </div>
      <span v-else><span class="plan2d__legend">每小格 {{ GRID_CM }} cm</span><span class="plan2d__touch-instruction">双指缩放或平移</span></span>
      <div class="plan2d__zoom" :class="{ 'plan2d__zoom--drawing': active && path.length }" role="group" aria-label="画布缩放">
        <button type="button" aria-label="放大" @click="zoom(1 / 1.2)">+</button>
        <button type="button" aria-label="缩小" @click="zoom(1.2)">−</button>
        <button type="button" class="plan2d__fit" @click="fitView">适应</button>
      </div>
    </div>
    <div v-if="active && !armedType && (warning || previewIssue || tip)" aria-live="polite"
      :class="['plan2d__meter', {
        'plan2d__meter--invalid': warning || previewIssue,
        'plan2d__meter--lower': point && point.yCm < viewBox.y + viewBox.height * .2,
      }]">
      <template v-if="warning || previewIssue">{{ warning || previewIssue }}</template>
      <template v-else-if="point">
        <strong v-if="measure">{{ measure }}</strong>
        <span v-else>{{ +point.xCm.toFixed(1) }}, {{ +point.yCm.toFixed(1) }} cm</span>
        <span>{{ closed ? '点击闭合' : tip?.kind }}</span>
      </template>
    </div>
    <p v-if="preview" :class="['plan2d__hint', { 'plan2d__hint--invalid': !preview.valid }]" role="status">
      {{ preview.message }}
    </p>
  </div>
</template>

<style scoped lang="scss" src="./Plan2D.scss"></style>
