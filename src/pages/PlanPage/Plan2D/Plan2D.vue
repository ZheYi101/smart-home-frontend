<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { touchViewport, type ViewBox } from './touchViewport'
import { storeToRefs } from 'pinia'
import { useSessionStore } from '@/stores/session'
import { useLayoutStore } from '@/stores/layout'
import { useRobotStore } from '@/stores/robots'
import type { Doorway, Point, Wall, WindowElement } from '@/types/layout'
import {
  boxFootprint,
  itemCenter,
  itemFootprint,
  nearestWall,
  pointOnWall,
  projectOnWall,
  polygonCenter,
  polygonCoversPolygon,
  wallAngleDeg,
  wallLength,
} from '@/utils/geometry'
import type { Trace } from '@/types/vision'
import type { EditorTool } from '../types'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import { useDrawing } from './useDrawing'
import RobotLayer from './RobotLayer.vue'
import RobotZoneLayer from './RobotZoneLayer.vue'
import type { RobotZone } from '@/types/robot'
import { GRID_CM } from '@/utils/drawing'
import { MIN_OPENING_WIDTH_CM, openingFromDrag, openingFromResize } from '@/utils/openings'

const props = defineProps<{
  tool: EditorTool
  snapEnabled: boolean
  withWalls: boolean
  autoRooms: boolean
  trace?: Trace
  /** 划区清扫模式：激活时画布只接收框选手势。 */
  zoneMode?: boolean
  /** 已画出、等待确认的清扫区域。 */
  pendingZone?: RobotZone | null
}>()

const emit = defineEmits<{
  status: [message: string]
  finish: []
  outerWalls: []
  zoneDrawn: [zone: RobotZone]
  zoneCancel: []
}>()

const SNAP_PX = 10
const WALL_SNAP_PX = 26
const OPENING_SNAP_CM = 5

type OpeningKind = 'doorway' | 'window'
type DragState =
  | { kind: 'pan'; clientX: number; clientY: number; box: ViewBox }
  | { kind: 'wall'; wall: Wall; world: Point }
  | { kind: 'wall-node'; previous: Point }
  | { kind: 'room-vertex'; roomId: string; index: number }
  | { kind: 'opening'; elementKind: OpeningKind; id: string }
  | { kind: 'opening-draw'; elementKind: OpeningKind; wall: Wall; startOffsetCm: number;
      offsetCm: number; widthCm: number }
  | { kind: 'opening-resize'; elementKind: OpeningKind; id: string; wall: Wall;
      side: 'start' | 'end'; anchorOffsetCm: number; offsetCm: number; widthCm: number }

const session = useSessionStore()
const store = useLayoutStore()
const robotStore = useRobotStore()
const { boundary, rooms, walls, doorways, windows, items, selection } = storeToRefs(store)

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

function openingKindFromTool(): OpeningKind | null {
  return props.tool === 'door' ? 'doorway' : props.tool === 'window' ? 'window' : null
}

function snapOffset(raw: number, wall: Wall): number {
  const step = props.snapEnabled ? OPENING_SNAP_CM : 1
  return Math.max(0, Math.min(Math.round(raw / step) * step, wallLength(wall)))
}

function openingHeights(kind: OpeningKind, wall: Wall): { bottomCm: number; heightCm: number } {
  if (kind === 'doorway') return { bottomCm: 0, heightCm: Math.min(210, wall.heightCm) }
  const bottomCm = 120 + 90 <= wall.heightCm ? 90 : 0
  return { bottomCm, heightCm: Math.min(120, wall.heightCm - bottomCm) }
}

function beginOpeningDraw(kind: OpeningKind, wall: Wall, rawOffsetCm: number): void {
  const startOffsetCm = snapOffset(rawOffsetCm, wall)
  const initial = openingFromDrag(startOffsetCm, startOffsetCm, wallLength(wall), MIN_OPENING_WIDTH_CM)
  drag.value = {
    kind: 'opening-draw', elementKind: kind, wall, startOffsetCm,
    offsetCm: initial.offsetCm, widthCm: initial.widthCm,
  }
  emit('status', '')
}

function startOpeningResize(
  event: PointerEvent,
  kind: OpeningKind,
  id: string,
  side: 'start' | 'end',
): void {
  if (event.button !== 0 || !session.admin || props.tool !== 'select') return
  event.stopPropagation()
  const opening = (kind === 'doorway' ? doorways.value : windows.value).find(entry => entry.id === id)
  if (!opening) return
  const wall = store.wallById(opening.wallId)
  if (!wall) return
  const half = opening.widthCm / 2
  const anchorOffsetCm = side === 'start'
    ? Math.min(wallLength(wall), opening.offsetCm + half)
    : Math.max(0, opening.offsetCm - half)
  store.beginGesture()
  drag.value = {
    kind: 'opening-resize', elementKind: kind, id, wall, side, anchorOffsetCm,
    offsetCm: opening.offsetCm, widthCm: opening.widthCm,
  }
  svg.value?.setPointerCapture(event.pointerId)
}

const openingPreview = computed(() => {
  const current = drag.value
  if (!current || (current.kind !== 'opening-draw' && current.kind !== 'opening-resize')) return null
  const { wall, offsetCm, widthCm } = current
  const heights = openingHeights(current.elementKind, wall)
  const center = pointOnWall(wall, offsetCm)
  return {
    points: polygonPoints(boxFootprint(center, widthCm, wall.thicknessCm, wallAngleDeg(wall))),
    issue: store.openingIssue(current.elementKind, wall.id, offsetCm, widthCm,
      heights.bottomCm, heights.heightCm, current.kind === 'opening-resize' ? current.id : undefined),
    widthCm,
  }
})

const selectedOpening = computed<Doorway | WindowElement | null>(() => {
  const current = selection.value
  if (current?.kind === 'doorway') return doorways.value.find(item => item.id === current.id) ?? null
  if (current?.kind === 'window') return windows.value.find(item => item.id === current.id) ?? null
  return null
})

const openingHandles = computed(() => {
  if (!selectedOpening.value || props.tool !== 'select' || !session.admin) return []
  const wall = store.wallById(selectedOpening.value.wallId)
  if (!wall) return []
  const half = selectedOpening.value.widthCm / 2
  return ([
    { side: 'start' as const, point: pointOnWall(wall, Math.max(0, selectedOpening.value.offsetCm - half)) },
    { side: 'end' as const, point: pointOnWall(wall, Math.min(wallLength(wall), selectedOpening.value.offsetCm + half)) },
  ])
})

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
  if (event.pointerType !== 'touch' || props.zoneMode) return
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
  const openingKind = openingKindFromTool()
  if (openingKind && session.admin) {
    const hit = nearestWall(walls.value, world, wallToleranceCm() * 1.6)
    if (!hit) {
      emit('status', '请在墙体上按下并沿墙拖动，以拉伸门窗宽度。')
      return
    }
    beginOpeningDraw(openingKind, hit.wall, hit.offsetCm)
    svg.value?.setPointerCapture(event.pointerId)
    return
  }
  if (active.value && session.admin) {
    drawing.begin(event, world)
    svg.value?.setPointerCapture(event.pointerId)
    return
  }
  store.clearSelection()
}

function selectElement(event: PointerEvent, kind: 'room' | 'wall' | 'doorway' | 'window', id: string): void {
  if (event.button !== 0) return
  if (props.tool === 'delete') {
    event.stopPropagation()
    if (!session.admin) return
    if (kind === 'wall') {
      store.removeWall(id)
      emit('status', store.error || '已删除墙体，关联房间轮廓不变。')
    } else if (kind === 'room') {
      store.removeRoom(id)
      emit('status', store.error || '已删除房间。')
    } else if (kind === 'doorway' || kind === 'window') {
      store.removeOpening(kind, id)
      emit('status', store.error || `已删除${kind === 'doorway' ? '门洞' : '窗户'}。`)
    }
    return
  }
  const openingKind = openingKindFromTool()
  if (openingKind) {
    event.stopPropagation()
    if (kind === 'wall' && session.admin) {
      const wall = store.wallById(id)
      if (wall) {
        beginOpeningDraw(openingKind, wall, projectOnWall(wall, toWorld(event)).offsetCm)
        svg.value?.setPointerCapture(event.pointerId)
      }
    }
    return
  }
  if (props.tool !== 'select' && props.tool !== 'split') return
  event.stopPropagation()
  if (props.tool === 'split') {
    if (kind === 'wall' && session.admin) performWallSplit(id, toWorld(event))
    return
  }
  store.select(kind, id)
  if (event.button !== 0 || !session.admin) return
  if (kind === 'wall') {
    const wall = store.wallById(id)
    if (!wall) return
    store.beginGesture()
    drag.value = { kind: 'wall', wall, world: toWorld(event) }
    svg.value?.setPointerCapture(event.pointerId)
  } else if (kind === 'doorway' || kind === 'window') {
    store.beginGesture()
    drag.value = { kind: 'opening', elementKind: kind, id }
    svg.value?.setPointerCapture(event.pointerId)
  }
}

function startRoomVertexDrag(event: PointerEvent, roomId: string, index: number): void {
  event.stopPropagation()
  if (event.button !== 0) return
  store.beginGesture()
  drag.value = { kind: 'room-vertex', roomId, index }
  svg.value?.setPointerCapture(event.pointerId)
}

function startWallNodeDrag(event: PointerEvent, point: Point): void {
  event.stopPropagation()
  if (event.button !== 0 || !session.admin) return
  store.beginGesture()
  drag.value = { kind: 'wall-node', previous: { ...point } }
  svg.value?.setPointerCapture(event.pointerId)
}

function performWallSplit(wallId: string, point: Point): void {
  if (!session.admin) return
  if (store.splitWall(wallId, point)) emit('status', '已分割墙体，可切换“选择”工具拖动节点。')
  else emit('status', store.error || '无法在此处分割墙体。')
}

function cancelOpeningDraft(): void {
  if (drag.value?.kind === 'opening-draw' || drag.value?.kind === 'opening-resize') {
    store.endGesture(true)
    drag.value = null
    emit('status', '')
  }
}

function onContextMenu(event: MouseEvent): void {
  event.preventDefault()
  cancelOpeningDraft()
  if (active.value && session.admin && (event as PointerEvent).pointerType !== 'touch') drawing.cancel()
}

function onPointerMove(event: PointerEvent): void {
  if (touch.move(event)) return
  cursor.value = toWorld(event)
  const current = drag.value
  if (!current) {
    if (active.value) drawing.move(event, cursor.value)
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
  if (current.kind === 'wall-node') {
    const point = snapPoint(cursor.value)
    if (point.xCm !== current.previous.xCm || point.yCm !== current.previous.yCm) {
      if (store.moveNode(current.previous, point)) current.previous = point
      else emit('status', store.error)
    }
    return
  }
  if (current.kind === 'room-vertex') {
    const room = rooms.value.find(candidate => candidate.id === current.roomId)
    if (!room) return
    const point = snapPoint(cursor.value)
    store.moveNode(room.vertices[current.index], point)
    return
  }
  if (current.kind === 'opening-draw') {
    const pointerOffset = snapOffset(projectOnWall(current.wall, cursor.value).offsetCm, current.wall)
    const next = openingFromDrag(current.startOffsetCm, pointerOffset,
      wallLength(current.wall), MIN_OPENING_WIDTH_CM)
    current.offsetCm = next.offsetCm
    current.widthCm = next.widthCm
    return
  }
  if (current.kind === 'opening-resize') {
    const pointerOffset = snapOffset(projectOnWall(current.wall, cursor.value).offsetCm, current.wall)
    const next = openingFromResize(current.anchorOffsetCm, pointerOffset, current.side,
      wallLength(current.wall), MIN_OPENING_WIDTH_CM)
    current.offsetCm = next.offsetCm
    current.widthCm = next.widthCm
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

function endDrag(event: PointerEvent): void {
  if (touch.up(event)) return
  const current = drag.value
  if (current?.kind === 'opening-draw' || current?.kind === 'opening-resize') {
    try {
      svg.value?.releasePointerCapture(event.pointerId)
    } catch {
      // Capture may already be released.
    }
    drag.value = null
    if (event.type === 'pointercancel') {
      if (current.kind === 'opening-resize') store.endGesture(true)
      return
    }
    if (current.kind === 'opening-draw') {
      const created = store.createOpening(current.elementKind, current.wall,
        current.offsetCm, current.widthCm)
      if (created.value) {
        store.select(created.value.elementKind, created.value.id)
        emit('status', `已添加${current.elementKind === 'doorway' ? '门洞' : '窗户'}，可在右侧调整参数。`)
        emit('finish')
      } else {
        emit('status', created.error || '无法放置门窗。')
      }
      return
    }
    if (!store.resizeOpening(current.elementKind, current.id, current.offsetCm, current.widthCm)) {
      emit('status', store.error || '无法拉伸门窗。')
    } else {
      emit('status', '')
    }
    store.endGesture()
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
      label: '门',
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
      label: '窗',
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
  const offset = item.anchorType === 'ceiling' ? -2.2 : (stacked ? 1 : 0)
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

// 墙体上的节点（含双击新增的节点）在编辑态可直接拖动。
const wallNodes = computed(() => {
  const nodes: Point[] = []
  for (const wall of walls.value) for (const point of [wall.start, wall.end]) {
    if (!nodes.some(existing => Math.hypot(existing.xCm - point.xCm, existing.yCm - point.yCm) < 1)) {
      nodes.push({ ...point })
    }
  }
  return nodes
})

function isSelected(kind: string, id: string): boolean {
  return selection.value?.kind === kind && selection.value.id === id
}

watch(() => JSON.stringify([store.floor?.id, boundary.value]), fitView)
watch(() => props.tool, () => {
  if (drag.value?.kind === 'opening-draw' || drag.value?.kind === 'opening-resize') {
    store.endGesture(true)
    drag.value = null
  }
})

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

defineExpose({ fitView, zoom, unfinished, hasOpeningDraft: computed(() => !!openingPreview.value),
  cancelDraft: cancelOpeningDraft,
  hasPath: computed(() => path.value.length > 0),
  hasRedo: computed(() => future.value.length > 0),
  resetDrawing: () => { drawing.reset(); drag.value = null },
  handleKey: drawing.handleKey,
  undoPoint: drawing.back, redoPoint: drawing.forward })
</script>

<template>
  <div class="plan2d">
    <svg
      ref="svg"
      :class="['plan2d__canvas', { 'plan2d__canvas--draw': active,
        'plan2d__canvas--split': tool === 'split', 'plan2d__canvas--opening': tool === 'door' || tool === 'window',
        'plan2d__canvas--delete': tool === 'delete' }]"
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
      @contextmenu="onContextMenu"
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

      <g v-for="wall in walls" :key="wall.id">
        <line
          :x1="wall.start.xCm"
          :y1="wall.start.yCm"
          :x2="wall.end.xCm"
          :y2="wall.end.yCm"
          :class="['plan2d__wall', { 'plan2d__wall--selected': isSelected('wall', wall.id) }]"
          :stroke-width="wall.thicknessCm"
          @pointerdown="selectElement($event, 'wall', wall.id)"
        />
        <line
          v-if="session.admin && (tool === 'select' || tool === 'split' || tool === 'door' || tool === 'window' || tool === 'delete')"
          :x1="wall.start.xCm"
          :y1="wall.start.yCm"
          :x2="wall.end.xCm"
          :y2="wall.end.yCm"
          stroke="transparent"
          :stroke-width="Math.max(18, textSize * 1.4)"
          @pointerdown="selectElement($event, 'wall', wall.id)"
        />
      </g>

      <g v-for="shape in openingShapes" :key="shape.id">
        <polygon
          :class="['plan2d__opening', `plan2d__opening--${shape.kind}`,
                   { 'plan2d__opening--selected': isSelected(shape.kind, shape.id) }]"
          :points="shape.points"
          @pointerdown="selectElement($event, shape.kind, shape.id)"
        />
      </g>

      <!-- 家具仅作位置参考，家具编辑统一在三维视图进行。 -->
      <g v-for="shape in itemShapes" :key="shape.item.id" pointer-events="none">
        <polygon v-if="shape.points"
          :class="['plan2d__item', { 'plan2d__item--hint': store.hintedIds.has(shape.item.id) }]"
          :points="shape.points"
        />
      </g>

      <text v-for="entry in itemLabels" :key="'label:' + entry.item.id"
        class="plan2d__item-name"
        pointer-events="none"
        :style="{ fontSize: textSize + 'px' }"
        :transform="`translate(${entry.x}, ${entry.y})`"
      >
        {{ entry.item.name }}
      </text>
      <text v-for="shape in openingShapes" :key="'note:' + shape.id"
        class="plan2d__opening-label"
        @pointerdown="selectElement($event, shape.kind, shape.id)"
        :style="{ fontSize: textSize + 'px' }"
        :transform="`translate(${shape.center.xCm}, ${shape.center.yCm}) rotate(${canvasSize.width < 540 ? (shape.angle + 270) % 180 - 90 : 0})`"
      >
        {{ shape.label }}
      </text>

      <!-- 清扫机器人：在家具与标签之上、选择手柄与草稿之下，不接收指针事件。 -->
      <RobotLayer :text-size="textSize" />

      <g v-if="session.admin && tool === 'select'">
        <circle
          v-for="(point, index) in wallNodes"
          :key="'node:' + index"
          :cx="point.xCm"
          :cy="point.yCm"
          :r="textSize * .58"
          class="plan2d__handle plan2d__handle--node"
          @pointerdown="startWallNodeDrag($event, point)"
        />
      </g>

      <g v-if="session.admin && selectedRoom && tool === 'select'">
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

      <g v-if="active" class="plan2d__draft" :class="{ 'plan2d__draft--bad': warning || previewIssue }">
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

      <polygon v-if="openingPreview" class="plan2d__opening-draft"
        :class="{ 'plan2d__opening-draft--bad': !!openingPreview.issue }"
        :points="openingPreview.points" pointer-events="none" />

      <g v-if="openingHandles.length">
        <circle v-for="handle in openingHandles" :key="handle.side"
          :cx="handle.point.xCm" :cy="handle.point.yCm" :r="textSize * .6"
          class="plan2d__handle plan2d__handle--opening"
          @pointerdown="startOpeningResize($event, selectedOpening!.elementKind, selectedOpening!.id, handle.side)" />
      </g>

      <!-- 划区清扫：只在激活时铺满画布接收指针，位于所有编辑图层之上。 -->
      <RobotZoneLayer v-if="zoneMode || pendingZone" :active="!!zoneMode" :view-box="viewBox" :text-size="textSize"
        :pending="pendingZone ?? null" :to-world="toWorld"
        @drawn="zone => emit('zoneDrawn', zone)" @cancel="emit('zoneCancel')" />

    </svg>

    <div class="plan2d__controls">
      <div v-if="active" class="plan2d__draft-actions">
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
      <span v-else-if="tool === 'door'"><span class="plan2d__legend">在墙体上按下并沿墙拖动，拉伸门洞宽度</span></span>
      <span v-else-if="tool === 'window'"><span class="plan2d__legend">在墙体上按下并沿墙拖动，拉伸窗户宽度</span></span>
      <span v-else><span class="plan2d__legend">每小格 {{ GRID_CM }} cm · 用“分割”工具点击墙体</span><span class="plan2d__touch-instruction">双指缩放或平移</span></span>
      <div class="plan2d__zoom" :class="{ 'plan2d__zoom--drawing': (active && path.length) || !!openingPreview }" role="group" aria-label="画布缩放">
        <button type="button" aria-label="放大" @click="zoom(1 / 1.2)">+</button>
        <button type="button" aria-label="缩小" @click="zoom(1.2)">−</button>
        <button type="button" class="plan2d__fit" @click="fitView">适应</button>
      </div>
    </div>
    <div v-if="openingPreview" aria-live="polite"
      :class="['plan2d__meter', { 'plan2d__meter--invalid': !!openingPreview.issue }]">
      <template v-if="openingPreview.issue">{{ openingPreview.issue }}</template>
      <template v-else>宽度 {{ openingPreview.widthCm }} cm · 松开完成</template>
    </div>
    <div v-else-if="active && (warning || previewIssue || tip)" aria-live="polite"
      :class="['plan2d__meter', { 'plan2d__meter--invalid': warning || previewIssue }]">
      <template v-if="warning || previewIssue">{{ warning || previewIssue }}</template>
      <template v-else-if="point">
        <strong v-if="measure">{{ measure }}</strong>
        <span v-else>{{ +point.xCm.toFixed(1) }}, {{ +point.yCm.toFixed(1) }} cm</span>
        <span>{{ closed ? '点击闭合' : tip?.kind }}</span>
      </template>
    </div>
  </div>
</template>

<style scoped lang="scss" src="./Plan2D.scss"></style>
