<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Point } from '@/types/layout'
import type { RobotZone } from '@/types/robot'
import { useRobotStore } from '@/stores/robots'
import { useLayoutStore } from '@/stores/layout'
import { pointInRooms } from '@/utils/geometry'
import { cellsToPath, coveredCells, gridOrigin } from '@/utils/robotCoverage'
import { polylinePoints, scopeZones, statusTone, taskActive, zoneFromPoints, zoneLabel } from '@/utils/robotOverlay'

/**
 * 首页俯视图上的机器人图层。SVG 的 viewBox 就是相机此刻看到的平面坐标（厘米），与三维场景逐像素对齐；
 * 相机不动时 viewBox 不变，机器人移动只靠 store 更新，不逐帧投影。
 * 平时整层不接收指针事件；划区激活时铺满画布接收拖拽，松手后上抛，待确认区域常驻。
 * 待确认的矩形与房间由首页经 Plan3D 传入；划区态下没拖出矩形的点击若落在某个房间里，上抛 roomPicked，落在房间外则忽略。
 */
const props = defineProps<{
  viewBox: { x: number; y: number; width: number; height: number }
  unitsPerPx: number
  floorId?: string
  zoneActive?: boolean
  pendingZone?: RobotZone | null
  pendingZones?: RobotZone[] | null
  pendingRoomIds?: string[] | null
}>()
const emit = defineEmits<{ zoneDrawn: [zone: RobotZone]; roomPicked: [roomId: string] }>()
const robots = useRobotStore()
const layout = useLayoutStore()
const svg = ref<SVGSVGElement | null>(null)
// 文字按屏幕像素定尺寸：viewBox 的单位是厘米，要乘以「每像素多少厘米」。
const textSize = computed(() => 11 * props.unitsPerPx)

const floor = computed(() => layout.floors.find(entry => entry.id === props.floorId) ?? null)
// 栅格原点与已扫覆盖图只在楼层已知时才算；预览样板不在 layout 里，自然什么都不画。
const gridAt = computed(() => floor.value ? gridOrigin(floor.value.rooms) : { xCm: 0, yCm: 0 })

const layer = computed(() => {
  const origin = gridAt.value
  return robots.forFloor(props.floorId).map(robot => {
    const plan = robots.plans[robot.deviceId]
    const active = taskActive(robot.status)
    return {
      deviceId: robot.deviceId,
      name: robot.name,
      status: robot.status,
      tone: statusTone(robot.status),
      battery: Math.round(robot.batteryPercent),
      xCm: robot.xCm,
      yCm: robot.yCm,
      headingDeg: robot.headingDeg,
      dockX: robot.dockXCm ?? null,
      dockY: robot.dockYCm ?? null,
      // 划区框只在进行中的任务期间显示；任务结束后 scope 仍留在状态里供面板复用，但画布不再画。
      zones: active ? scopeZones(robot.scope) : [],
      rooms: active ? robot.scope?.roomIds ?? [] : [],
      path: polylinePoints(robot.path),
      trail: polylinePoints(robot.trail),
      preview: plan ? polylinePoints(plan.path) : '',
      // 已扫格子随轨迹增量累积并拼成一条 path；轨迹清空后这里自然为空。
      covered: robot.trail.length
        ? cellsToPath(coveredCells(robot.trail, robot.cellCm ?? 25, 14, origin), robot.cellCm ?? 25, origin)
        : '',
    }
  })
})

const pendingBoxes = computed<readonly RobotZone[]>(() =>
  props.pendingZones?.length ? props.pendingZones : props.pendingZone ? [props.pendingZone] : [])
const pendingRoomIds = computed(() => props.pendingRoomIds ?? [])

// 待确认房间与任务中 scope 的房间共用同一套高亮。
const roomShapes = computed(() => {
  const floorData = floor.value
  if (!floorData) return []
  const ids = new Set(pendingRoomIds.value)
  for (const robot of layer.value) for (const id of robot.rooms) ids.add(id)
  return floorData.rooms
    .filter(room => ids.has(room.id))
    .map(room => ({ id: room.id, points: room.vertices.map(vertex => `${vertex.xCm},${vertex.yCm}`).join(' ') }))
})

const anchor = ref<Point | null>(null)
const cursor = ref<Point | null>(null)
// 拖动中的草框不设最小尺寸，松开时再按 25 cm 判定是拖拽还是误触。
const draft = computed(() => anchor.value && cursor.value ? zoneFromPoints(anchor.value, cursor.value, 0) : null)

function toWorld(event: PointerEvent): Point {
  const rect = svg.value?.getBoundingClientRect()
  const box = props.viewBox
  return {
    xCm: box.x + (event.clientX - (rect?.left ?? 0)) / (rect?.width || 1) * box.width,
    yCm: box.y + (event.clientY - (rect?.top ?? 0)) / (rect?.height || 1) * box.height,
  }
}

function down(event: PointerEvent): void {
  if (!props.zoneActive || event.button !== 0) return
  event.stopPropagation()
  event.preventDefault()
  // 捕获指针让拖出画布也能收到 move/up；个别环境会拒绝捕获，退化为只在画布内跟随。
  try {
    ;(event.currentTarget as SVGElement).setPointerCapture(event.pointerId)
  } catch {
    // 已有画布内的 move/up 兜底
  }
  anchor.value = toWorld(event)
  cursor.value = null
}

function move(event: PointerEvent): void {
  if (!anchor.value) return
  event.stopPropagation()
  cursor.value = toWorld(event)
}

function up(event: PointerEvent): void {
  if (!anchor.value) return
  event.stopPropagation()
  const point = toWorld(event)
  const zone = zoneFromPoints(anchor.value, point, 25)
  anchor.value = null
  cursor.value = null
  if (zone) {
    emit('zoneDrawn', zone)
    return
  }
  // 没拖出来就是点击：点中房间算选房间；落在房间外的空点忽略，不清已选内容也不退出划区态
  //（退出只走 Esc、「取消」或再点一次划区按钮，避免框了几块后手抖一下全部作废）。
  const room = floor.value ? pointInRooms(floor.value.rooms, point) : undefined
  if (room) emit('roomPicked', room.id)
}

function cancel(): void {
  anchor.value = null
  cursor.value = null
}
</script>

<template>
  <svg ref="svg" class="robot-overhead" :class="{ 'robot-overhead--zone': zoneActive }"
    :viewBox="`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`" preserveAspectRatio="none" aria-hidden="true">
    <g class="robot-overhead__layer">
      <g v-if="roomShapes.length" class="robot-overhead__rooms">
        <polygon v-for="room in roomShapes" :key="room.id" :points="room.points" />
      </g>
      <template v-for="robot in layer" :key="robot.deviceId">
        <rect v-for="(zone, index) in robot.zones" :key="robot.deviceId + '-' + index" class="robot-overhead__zone"
          :x="zone.xCm" :y="zone.yCm" :width="zone.widthCm" :height="zone.depthCm" />
        <path v-if="robot.covered" :d="robot.covered" class="robot-overhead__covered" />
        <polyline v-if="robot.preview" :points="robot.preview" class="robot-overhead__preview" />
        <polyline v-if="robot.path" :points="robot.path" class="robot-overhead__path" />
        <polyline v-if="robot.trail" :points="robot.trail" class="robot-overhead__trail" />
        <g v-if="robot.dockX !== null && robot.dockY !== null" class="robot-overhead__dock"
          :transform="`translate(${robot.dockX}, ${robot.dockY})`">
          <rect x="-16" y="-16" width="32" height="32" rx="7" />
          <path d="M 1.5 -8 L -5 1 L -0.5 1 L -1.5 8 L 5 -1 L 0.5 -1 Z" />
        </g>
        <g :class="['robot-overhead__robot', 'robot-overhead__robot--' + robot.tone]" :transform="`translate(${robot.xCm}, ${robot.yCm})`">
          <title>{{ robot.name }}</title>
          <circle r="14" class="robot-overhead__body" />
          <path d="M -6 0 L 10 0 M 4 -5 L 10 0 L 4 5" class="robot-overhead__heading" :transform="`rotate(${robot.headingDeg})`" />
          <text :y="textSize * 2.4" text-anchor="middle" class="robot-overhead__label" :style="{ fontSize: textSize + 'px' }">
            {{ robot.battery }}%
          </text>
        </g>
      </template>
    </g>
    <g v-if="zoneActive || pendingBoxes.length" class="robot-overhead__zone-layer">
      <rect v-if="zoneActive" class="robot-overhead__capture" :x="viewBox.x" :y="viewBox.y" :width="viewBox.width" :height="viewBox.height"
        @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="cancel" />
      <g v-if="draft" class="robot-overhead__box robot-overhead__box--draft">
        <rect :x="draft.xCm" :y="draft.yCm" :width="draft.widthCm" :height="draft.depthCm" />
        <text :x="draft.xCm + draft.widthCm / 2" :y="draft.yCm - textSize * .45" text-anchor="middle"
          :style="{ fontSize: textSize + 'px' }">{{ zoneLabel(draft) }}</text>
      </g>
      <g v-for="(zone, index) in pendingBoxes" :key="'pending-' + index" class="robot-overhead__box robot-overhead__box--pending">
        <rect :x="zone.xCm" :y="zone.yCm" :width="zone.widthCm" :height="zone.depthCm" />
        <text :x="zone.xCm + zone.widthCm / 2" :y="zone.yCm - textSize * .45" text-anchor="middle"
          :style="{ fontSize: textSize + 'px' }">{{ zoneLabel(zone) }}</text>
      </g>
    </g>
  </svg>
</template>

<style scoped lang="scss">
// 盖在画布上、位于工具按钮与设备标签之下；整层不接收指针，只有划区的捕获矩形例外。
.robot-overhead {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 1;
  overflow: visible;

  &__layer, &__zone-layer { vector-effect: non-scaling-stroke; }
  &__zone {
    fill: none;
    stroke: var(--accent);
    stroke-width: 1.2;
    stroke-dasharray: 3 4;
    opacity: .8;
    vector-effect: non-scaling-stroke;
  }
  // 已扫过的格子铺一层淡绿，压在轨迹之下、地面之上；轨迹清空后随之消失。
  &__covered {
    fill: var(--good-dot);
    fill-opacity: .16;
    stroke: none;
    pointer-events: none;
  }
  // 待确认或任务中的房间高亮：淡色填充与描边，不接收指针，划区拖拽不受影响。
  &__rooms polygon {
    fill: var(--accent);
    fill-opacity: .14;
    stroke: var(--accent);
    stroke-opacity: .45;
    stroke-width: 1.2;
    stroke-dasharray: 4 5;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  // 预览路径比剩余路径更淡、更细，两者同时出现时能区分。
  &__preview {
    fill: none;
    stroke: var(--accent);
    stroke-width: 1;
    stroke-dasharray: 2 6;
    stroke-linecap: round;
    opacity: .4;
    vector-effect: non-scaling-stroke;
  }
  &__path {
    fill: none;
    stroke: var(--accent);
    stroke-width: 1.4;
    stroke-dasharray: 5 4;
    stroke-linecap: round;
    opacity: .55;
    vector-effect: non-scaling-stroke;
  }
  &__trail {
    fill: none;
    stroke: var(--robot, var(--good-dot));
    stroke-width: 2.2;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: .85;
    vector-effect: non-scaling-stroke;
  }
  &__dock rect {
    fill: var(--paper);
    stroke: var(--line-strong);
    stroke-width: 1.2;
    vector-effect: non-scaling-stroke;
  }
  &__dock path { fill: var(--warning); }
  &__body {
    fill: var(--robot, var(--good-dot));
    stroke: var(--paper);
    stroke-width: 2.5;
    vector-effect: non-scaling-stroke;
  }
  &__heading {
    fill: none;
    stroke: var(--paper);
    stroke-width: 2.2;
    stroke-linecap: round;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  &__label {
    fill: var(--robot-text, var(--good));
    font-weight: 700;
    paint-order: stroke;
    stroke: var(--paper);
    stroke-width: 3px;
    vector-effect: non-scaling-stroke;
  }
  // 本体颜色随状态变化：待机灰蓝、清扫绿、暂停灰、回充琥珀、充电蓝、不可达红。
  &__robot--idle { --robot: #5b7287; --robot-text: #3b4a5a; }
  &__robot--cleaning { --robot: var(--good-dot); --robot-text: var(--good); }
  &__robot--paused { --robot: #8a94a3; --robot-text: #4a5363; }
  &__robot--returning { --robot: #b7791f; --robot-text: var(--warning); }
  &__robot--charging { --robot: #2f6fb0; --robot-text: #1f4a78; }
  &__robot--unreachable { --robot: var(--danger); --robot-text: var(--danger); }

  &__capture {
    pointer-events: all;
    cursor: crosshair;
    fill: transparent;
  }
  &__box rect {
    fill: #c2410c14;
    stroke: var(--accent);
    stroke-width: 1.6;
    stroke-dasharray: 6 4;
    vector-effect: non-scaling-stroke;
  }
  &__box--pending rect { stroke-dasharray: none; }
  &__box text {
    fill: var(--accent);
    font-weight: 600;
    paint-order: stroke;
    stroke: var(--paper);
    stroke-width: 3px;
    vector-effect: non-scaling-stroke;
  }
}
</style>
