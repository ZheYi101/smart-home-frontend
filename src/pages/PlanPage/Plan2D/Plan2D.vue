<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import type { Layout, LayoutItem, Point } from '@/types/layout'
import type { EditorTool, StructureSelection } from '../types'
import { clamp, polygonCenter } from '@/utils/geometry'
import { useDeviceStore } from '@/stores/devices'

const props = defineProps<{
  layout: Layout
  selectedId: string | null
  selectedWallId: string | null
  selectedRoomId: string | null
  overlapIds: readonly string[]
  detectedRooms: readonly Point[][]
  tool: EditorTool
  snapEnabled: boolean
}>()

const emit = defineEmits<{
  select: [id: string | null]
  'select-structure': [selection: StructureSelection | null]
  'begin-gesture': []
  'move-item': [payload: { id: string; xCm: number; yCm: number }]
  'move-wall-endpoint': [payload: { wallId: string; endpoint: 'start' | 'end'; xCm: number; yCm: number }]
  'move-room-vertex': [payload: { roomId: string; index: number; xCm: number; yCm: number }]
  'add-wall': [payload: { start: Point; end: Point }]
  'add-room': [boundary: Point[]]
  'add-item': [payload: { templateId: string; xCm: number; yCm: number }]
}>()

interface ViewBox {
  x: number
  y: number
  width: number
  height: number
}

interface PanStart {
  clientX: number
  clientY: number
  view: ViewBox
  scaleX: number
  scaleY: number
}

interface SnapGuide {
  axis: 'x' | 'y'
  value: number
}

type StructureDrag =
  | { kind: 'wall'; wallId: string; endpoint: 'start' | 'end'; historyStarted: boolean }
  | { kind: 'room'; roomId: string; index: number; historyStarted: boolean }

const svg = ref<SVGSVGElement | null>(null)
const cursor = ref<Point | null>(null)
const deviceStore = useDeviceStore()
const { devices: deviceSnapshots } = storeToRefs(deviceStore)
const wallStart = ref<Point | null>(null)
const roomPoints = ref<Point[]>([])
const drag = ref<{ id: string; offsetX: number; offsetY: number; historyStarted: boolean } | null>(null)
const structureDrag = ref<StructureDrag | null>(null)
const panStart = ref<PanStart | null>(null)
const view = ref<ViewBox | null>(null)
const guides = ref<SnapGuide[]>([])
const hovering = ref(false)
const spacePressed = ref(false)

const baseView = computed<ViewBox>(() => {
  const boundary = props.layout.boundary.length >= 3
    ? props.layout.boundary
    : [{ xCm: 0, yCm: 0 }, { xCm: 800, yCm: 0 }, { xCm: 800, yCm: 600 }, { xCm: 0, yCm: 600 }]
  const xs = boundary.map(point => point.xCm)
  const ys = boundary.map(point => point.yCm)
  const minX = Math.min(...xs) - 40
  const minY = Math.min(...ys) - 40
  return {
    x: minX,
    y: minY,
    width: Math.max(...xs) - Math.min(...xs) + 80,
    height: Math.max(...ys) - Math.min(...ys) + 80,
  }
})

const viewBox = computed(() => {
  const current = view.value ?? baseView.value
  return `${current.x} ${current.y} ${current.width} ${current.height}`
})

const guideExtent = computed(() => view.value ?? baseView.value)

const anchors = computed(() => {
  const result: Point[] = []
  for (const wall of props.layout.walls) {
    result.push({ xCm: wall.x1Cm, yCm: wall.y1Cm }, { xCm: wall.x2Cm, yCm: wall.y2Cm })
  }
  for (const room of props.layout.rooms) result.push(...room.boundary)
  return result
})

const selectedWall = computed(() =>
  props.layout.walls.find(wall => wall.id === props.selectedWallId) ?? null)
const selectedRoom = computed(() =>
  props.layout.rooms.find(room => room.id === props.selectedRoomId) ?? null)

function distance(left: Point, right: Point): number {
  return Math.hypot(left.xCm - right.xCm, left.yCm - right.yCm)
}

function toWorld(event: { clientX: number; clientY: number }): Point {
  const element = svg.value
  const matrix = element?.getScreenCTM()
  if (!element || !matrix) return { xCm: 0, yCm: 0 }
  const point = element.createSVGPoint()
  point.x = event.clientX
  point.y = event.clientY
  const world = point.matrixTransform(matrix.inverse())
  return { xCm: world.x, yCm: world.y }
}

function resolveSnap(point: Point, excludeId?: string): { point: Point; guides: SnapGuide[] } {
  if (!props.snapEnabled) return { point, guides: [] }
  const grid = {
    xCm: Math.round(point.xCm / 10) * 10,
    yCm: Math.round(point.yCm / 10) * 10,
  }
  const anchor = anchors.value.find(candidate => distance(candidate, grid) <= 15)
  if (anchor) {
    return {
      point: anchor,
      guides: [
        { axis: 'x', value: anchor.xCm },
        { axis: 'y', value: anchor.yCm },
      ],
    }
  }

  const threshold = 8
  let bestX: number | null = null
  let bestY: number | null = null
  let bestXDistance = threshold
  let bestYDistance = threshold
  for (const item of props.layout.items) {
    if (item.id === excludeId) continue
    for (const value of [
      item.xCm,
      item.xCm - item.widthCm / 2,
      item.xCm + item.widthCm / 2,
    ]) {
      const candidateDistance = Math.abs(point.xCm - value)
      if (candidateDistance < bestXDistance) {
        bestXDistance = candidateDistance
        bestX = value
      }
    }
    for (const value of [
      item.yCm,
      item.yCm - item.depthCm / 2,
      item.yCm + item.depthCm / 2,
    ]) {
      const candidateDistance = Math.abs(point.yCm - value)
      if (candidateDistance < bestYDistance) {
        bestYDistance = candidateDistance
        bestY = value
      }
    }
  }
  if (bestX !== null || bestY !== null) {
    return {
      point: { xCm: bestX ?? point.xCm, yCm: bestY ?? point.yCm },
      guides: [
        ...(bestX !== null ? [{ axis: 'x' as const, value: bestX }] : []),
        ...(bestY !== null ? [{ axis: 'y' as const, value: bestY }] : []),
      ],
    }
  }

  return { point: grid, guides: [] }
}

function snap(point: Point, excludeId?: string): Point {
  const result = resolveSnap(point, excludeId)
  guides.value = result.guides
  return result.point
}

function polygonPoints(points: readonly Point[]): string {
  return points.map(point => `${point.xCm},${point.yCm}`).join(' ')
}

function roomCenter(points: readonly Point[]): Point {
  return polygonCenter(points)
}

function deviceDotClass(item: LayoutItem): string {
  if (!item.deviceId) return ''
  const snapshot = deviceSnapshots.value[item.deviceId]
  if (!snapshot) return ''
  if (!snapshot.online) return 'is-offline'
  return snapshot.values.power === true ? 'is-on' : 'is-off'
}

function deviceStateLabel(item: LayoutItem): string {
  if (!item.deviceId) return ''
  const snapshot = deviceSnapshots.value[item.deviceId]
  if (!snapshot) return '设备状态加载中'
  if (!snapshot.online) return '设备离线'
  if (typeof snapshot.values.power === 'boolean') {
    return snapshot.values.power ? '设备已开启' : '设备已关闭'
  }
  return '设备在线'
}

function onPointerMove(event: PointerEvent): void {
  if (panStart.value) {
    const start = panStart.value
    view.value = {
      ...start.view,
      x: start.view.x - (event.clientX - start.clientX) / start.scaleX,
      y: start.view.y - (event.clientY - start.clientY) / start.scaleY,
    }
    return
  }

  const raw = toWorld(event)
  if (structureDrag.value) {
    if (!structureDrag.value.historyStarted) {
      structureDrag.value = { ...structureDrag.value, historyStarted: true }
      emit('begin-gesture')
    }
    const next = snap(raw)
    if (structureDrag.value.kind === 'wall') {
      emit('move-wall-endpoint', {
        wallId: structureDrag.value.wallId,
        endpoint: structureDrag.value.endpoint,
        ...next,
      })
    } else {
      emit('move-room-vertex', {
        roomId: structureDrag.value.roomId,
        index: structureDrag.value.index,
        ...next,
      })
    }
    return
  }

  if (drag.value) {
    if (!drag.value.historyStarted) {
      drag.value = { ...drag.value, historyStarted: true }
      emit('begin-gesture')
    }
    const next = snap({
      xCm: raw.xCm + drag.value.offsetX,
      yCm: raw.yCm + drag.value.offsetY,
    }, drag.value.id)
    emit('move-item', { id: drag.value.id, xCm: next.xCm, yCm: next.yCm })
    return
  }

  cursor.value = snap(raw)
  if (props.tool === 'select') guides.value = []
}

function onPointerDown(event: PointerEvent): void {
  const matrix = svg.value?.getScreenCTM()
  if (matrix && (event.button === 1 || (event.button === 0 && spacePressed.value))) {
    event.preventDefault()
    panStart.value = {
      clientX: event.clientX,
      clientY: event.clientY,
      view: { ...(view.value ?? baseView.value) },
      scaleX: Math.abs(matrix.a) || 1,
      scaleY: Math.abs(matrix.d) || 1,
    }
    svg.value?.setPointerCapture(event.pointerId)
    return
  }
  if (event.button !== 0) return
  const point = snap(toWorld(event))
  const target = event.target as Element | null

  if (props.tool === 'structure') {
    const wallHandle = target?.closest('[data-wall-handle]')
    const wallId = wallHandle?.getAttribute('data-wall-id')
    const endpoint = wallHandle?.getAttribute('data-wall-handle')
    if (wallId && (endpoint === 'start' || endpoint === 'end')) {
      emit('select-structure', { kind: 'wall', id: wallId })
      structureDrag.value = { kind: 'wall', wallId, endpoint, historyStarted: false }
      svg.value?.setPointerCapture(event.pointerId)
      event.preventDefault()
      return
    }

    const roomHandle = target?.closest('[data-room-handle]')
    const roomId = roomHandle?.getAttribute('data-room-id')
    const vertexIndex = Number(roomHandle?.getAttribute('data-vertex-index'))
    if (roomId && Number.isInteger(vertexIndex)) {
      emit('select-structure', { kind: 'room', id: roomId })
      structureDrag.value = { kind: 'room', roomId, index: vertexIndex, historyStarted: false }
      svg.value?.setPointerCapture(event.pointerId)
      event.preventDefault()
      return
    }

    const wallElement = target?.closest('[data-wall-id]')
    if (wallElement) {
      emit('select-structure', { kind: 'wall', id: wallElement.getAttribute('data-wall-id') as string })
      return
    }
    const roomElement = target?.closest('[data-room-id]')
    if (roomElement) {
      emit('select-structure', { kind: 'room', id: roomElement.getAttribute('data-room-id') as string })
      return
    }
    emit('select-structure', null)
    return
  }

  if (props.tool === 'select') {
    const itemElement = target?.closest('[data-item-id]')
    const itemId = itemElement?.getAttribute('data-item-id')
    if (itemId) {
      const item = props.layout.items.find(candidate => candidate.id === itemId)
      if (!item) return
      emit('select', item.id)
      drag.value = {
        id: item.id,
        offsetX: item.xCm - toWorld(event).xCm,
        offsetY: item.yCm - toWorld(event).yCm,
        historyStarted: false,
      }
      svg.value?.setPointerCapture(event.pointerId)
      event.preventDefault()
      return
    }
    emit('select', null)
    return
  }

  if (props.tool === 'wall') {
    if (!wallStart.value) {
      wallStart.value = point
      return
    }
    if (distance(wallStart.value, point) < 1) return
    emit('add-wall', { start: wallStart.value, end: point })
    wallStart.value = point
    return
  }

  if (props.tool !== 'room') return
  const first = roomPoints.value[0]
  if (first && roomPoints.value.length >= 3 && distance(first, point) <= 20) {
    finishRoom()
    return
  }
  const last = roomPoints.value[roomPoints.value.length - 1]
  if (last && distance(last, point) < 1) return
  roomPoints.value = [...roomPoints.value, point]
}

function onPointerUp(event: PointerEvent): void {
  if (panStart.value) {
    panStart.value = null
    if (svg.value?.hasPointerCapture(event.pointerId)) {
      svg.value.releasePointerCapture(event.pointerId)
    }
    return
  }
  if (structureDrag.value) {
    structureDrag.value = null
    if (svg.value?.hasPointerCapture(event.pointerId)) {
      svg.value.releasePointerCapture(event.pointerId)
    }
    return
  }
  if (!drag.value) return
  drag.value = null
  if (svg.value?.hasPointerCapture(event.pointerId)) {
    svg.value.releasePointerCapture(event.pointerId)
  }
}

function finishRoom(): void {
  const points = roomPoints.value.filter((point, index, list) =>
    index === 0 || distance(point, list[index - 1]) >= 1)
  if (points.length > 3 && distance(points[0], points[points.length - 1]) < 1) points.pop()
  if (points.length >= 3) emit('add-room', points)
  roomPoints.value = []
}

function onDoubleClick(): void {
  if (props.tool === 'room') finishRoom()
  if (props.tool === 'wall') wallStart.value = null
}

function zoomAround(current: ViewBox, point: Point, factor: number): void {
  const base = baseView.value
  const width = clamp(current.width * factor, base.width * 0.15, base.width * 6)
  const height = width * (current.height / current.width)
  view.value = {
    x: point.xCm - (point.xCm - current.x) * (width / current.width),
    y: point.yCm - (point.yCm - current.y) * (height / current.height),
    width,
    height,
  }
}

function onWheel(event: WheelEvent): void {
  event.preventDefault()
  const current = view.value ?? baseView.value
  const factor = event.deltaY > 0 ? 1.12 : 1 / 1.12
  zoomAround(current, toWorld(event), factor)
}

function zoomBy(factor: number): void {
  const current = view.value ?? baseView.value
  zoomAround(current, {
    xCm: current.x + current.width / 2,
    yCm: current.y + current.height / 2,
  }, factor)
}

function resetView(): void {
  view.value = null
}

function onPointerLeave(): void {
  cursor.value = null
  hovering.value = false
  guides.value = []
}

function onDragOver(event: DragEvent): void {
  if (event.dataTransfer?.types.includes('application/x-furniture-type')) {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }
}

function onDrop(event: DragEvent): void {
  const templateId = event.dataTransfer?.getData('application/x-furniture-type')
  if (!templateId) return
  event.preventDefault()
  const point = snap(toWorld(event))
  emit('add-item', { templateId, xCm: point.xCm, yCm: point.yCm })
}

function resetDrawing(): void {
  wallStart.value = null
  roomPoints.value = []
  structureDrag.value = null
  guides.value = []
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') resetDrawing()
  if (event.code !== 'Space' || !hovering.value) return
  const target = event.target as HTMLElement | null
  if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
  spacePressed.value = true
  event.preventDefault()
}

function onKeyUp(event: KeyboardEvent): void {
  if (event.code === 'Space') spacePressed.value = false
}

watch(() => props.tool, resetDrawing)
onMounted(() => {
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
})
onUnmounted(() => {
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
})
</script>

<template>
  <div class="plan-2d">
    <div class="plan-2d__label">
      <span>{{ layout.name }} · {{ layout.rooms.length }} 个房间 · {{ layout.items.length }} 件物品</span>
      <span class="plan-2d__zoom">
        <button type="button" aria-label="缩小" @click="zoomBy(1.2)">−</button>
        <button type="button" aria-label="放大" @click="zoomBy(1 / 1.2)">+</button>
        <button type="button" @click="resetView">重置视图</button>
      </span>
    </div>
    <svg
      ref="svg"
      :class="[
        'plan-2d__canvas',
        `plan-2d__canvas--${tool}`,
        { 'plan-2d__canvas--pan': spacePressed || panStart },
      ]"
      :viewBox="viewBox"
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label="户型二维编辑画布"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @pointerenter="hovering = true"
      @pointerleave="onPointerLeave"
      @wheel="onWheel"
      @dblclick.prevent="onDoubleClick"
      @dragover="onDragOver"
      @drop="onDrop"
    >
      <defs>
        <pattern id="editor-grid" width="20" height="20" patternUnits="userSpaceOnUse">
          <path d="M 20 0 H 0 V 20" fill="none" stroke="#dbe8e1" stroke-width="1" />
        </pattern>
      </defs>

      <polygon :points="polygonPoints(layout.boundary)" class="plan-2d__floor" />
      <polygon :points="polygonPoints(layout.boundary)" fill="url(#editor-grid)" class="plan-2d__grid" />

      <polygon
        v-for="room in layout.rooms"
        :key="room.id"
        :data-room-id="room.id"
        :points="polygonPoints(room.boundary)"
        :class="['plan-2d__room', { 'plan-2d__room--selected': room.id === selectedRoomId }]"
      />
      <text
        v-for="room in layout.rooms"
        :key="`${room.id}-name`"
        :x="roomCenter(room.boundary).xCm"
        :y="roomCenter(room.boundary).yCm"
        class="plan-2d__room-name"
      >
        {{ room.name }}
      </text>

      <g v-if="detectedRooms.length" class="plan-2d__detected">
        <polygon
          v-for="(room, index) in detectedRooms"
          :key="`detected-${index}`"
          :points="polygonPoints(room)"
          class="plan-2d__detected-room"
        />
        <text
          v-for="(room, index) in detectedRooms"
          :key="`detected-label-${index}`"
          :x="roomCenter(room).xCm"
          :y="roomCenter(room).yCm"
          class="plan-2d__detected-label"
        >
          新房间 {{ index + 1 }}
        </text>
      </g>

      <line
        v-for="wall in layout.walls"
        :key="wall.id"
        :data-wall-id="wall.id"
        :x1="wall.x1Cm"
        :y1="wall.y1Cm"
        :x2="wall.x2Cm"
        :y2="wall.y2Cm"
        :stroke-width="wall.thicknessCm"
        :class="['plan-2d__wall', { 'plan-2d__wall--selected': wall.id === selectedWallId }]"
      />

      <template v-if="tool === 'structure'">
        <line
          v-for="wall in layout.walls"
          :key="`${wall.id}-hit`"
          :data-wall-id="wall.id"
          :x1="wall.x1Cm"
          :y1="wall.y1Cm"
          :x2="wall.x2Cm"
          :y2="wall.y2Cm"
          class="plan-2d__wall-hit"
        />
      </template>

      <g
        v-for="item in layout.items"
        :key="item.id"
        :data-item-id="item.id"
        :class="[
          'plan-2d__item',
          {
            'plan-2d__item--selected': item.id === selectedId,
            'plan-2d__item--device': item.deviceId,
            'plan-2d__item--overlap': overlapIds.includes(item.id),
          },
        ]"
        :transform="`translate(${item.xCm} ${item.yCm})`"
      >
        <rect
          :x="-item.widthCm / 2"
          :y="-item.depthCm / 2"
          :width="item.widthCm"
          :height="item.depthCm"
          :rx="item.deviceId ? 14 : 7"
          :transform="`rotate(${item.rotationDeg})`"
        />
        <text x="0" y="5">{{ item.name }}</text>
        <circle
          v-if="item.deviceId"
          :cx="item.widthCm / 2 - 4"
          :cy="-item.depthCm / 2 + 4"
          r="5"
          :class="['plan-2d__device-dot', deviceDotClass(item)]"
        >
          <title>{{ deviceStateLabel(item) }}</title>
        </circle>
        <circle
          v-if="overlapIds.includes(item.id)"
          :cx="-item.widthCm / 2 + 4"
          :cy="-item.depthCm / 2 + 4"
          r="5"
          class="plan-2d__overlap-dot"
        />
      </g>

      <template v-if="tool === 'structure' && selectedWall">
        <circle
          :cx="selectedWall.x1Cm"
          :cy="selectedWall.y1Cm"
          r="9"
          data-wall-handle="start"
          :data-wall-id="selectedWall.id"
          class="plan-2d__handle"
        />
        <circle
          :cx="selectedWall.x2Cm"
          :cy="selectedWall.y2Cm"
          r="9"
          data-wall-handle="end"
          :data-wall-id="selectedWall.id"
          class="plan-2d__handle"
        />
      </template>
      <template v-if="tool === 'structure' && selectedRoom">
        <circle
          v-for="(point, index) in selectedRoom.boundary"
          :key="`${selectedRoom.id}-handle-${index}`"
          :cx="point.xCm"
          :cy="point.yCm"
          r="9"
          data-room-handle
          :data-room-id="selectedRoom.id"
          :data-vertex-index="index"
          class="plan-2d__handle"
        />
      </template>

      <line
        v-if="tool === 'wall' && wallStart && cursor"
        :x1="wallStart.xCm"
        :y1="wallStart.yCm"
        :x2="cursor.xCm"
        :y2="cursor.yCm"
        class="plan-2d__preview-wall"
      />
      <circle
        v-if="tool === 'wall' && wallStart"
        :cx="wallStart.xCm"
        :cy="wallStart.yCm"
        r="6"
        class="plan-2d__anchor"
      />

      <polygon
        v-if="tool === 'room' && roomPoints.length > 0"
        :points="polygonPoints(cursor ? [...roomPoints, cursor] : roomPoints)"
        class="plan-2d__room-preview"
      />
      <circle
        v-for="(point, index) in roomPoints"
        :key="`room-point-${index}`"
        :cx="point.xCm"
        :cy="point.yCm"
        r="6"
        class="plan-2d__anchor"
      />

      <template v-for="(guide, index) in guides" :key="`guide-${index}`">
        <line
          v-if="guide.axis === 'x'"
          :x1="guide.value"
          :y1="guideExtent.y"
          :x2="guide.value"
          :y2="guideExtent.y + guideExtent.height"
          class="plan-2d__guide"
        />
        <line
          v-else
          :x1="guideExtent.x"
          :y1="guide.value"
          :x2="guideExtent.x + guideExtent.width"
          :y2="guide.value"
          class="plan-2d__guide"
        />
      </template>
    </svg>
  </div>
</template>

<style scoped lang="scss" src="./Plan2D.scss"></style>
