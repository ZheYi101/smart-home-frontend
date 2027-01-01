<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Point } from '@/types/layout'
import type { RobotZone } from '@/types/robot'
import { zoneFromPoints, zoneLabel } from '@/utils/robotOverlay'

/**
 * 划区清扫的交互层：激活时铺满画布接收指针，拖出矩形后上抛；
 * 等待确认的区域常驻显示。只有激活时才拦截事件，平时不影响编辑器手势。
 */
const props = defineProps<{
  active: boolean
  viewBox: { x: number; y: number; width: number; height: number }
  textSize: number
  pending: RobotZone | null
  toWorld: (event: { clientX: number; clientY: number }) => Point
}>()
const emit = defineEmits<{ drawn: [zone: RobotZone]; cancel: [] }>()

const anchor = ref<Point | null>(null)
const cursor = ref<Point | null>(null)
// 拖动中的草框不设最小尺寸，松开时再按 25 cm 判定是拖拽还是误触。
const draft = computed(() => anchor.value && cursor.value ? zoneFromPoints(anchor.value, cursor.value, 0) : null)

function down(event: PointerEvent): void {
  if (!props.active || event.button !== 0) return
  event.stopPropagation()
  event.preventDefault()
  // 捕获指针让拖出画布也能收到 move/up；个别环境会拒绝捕获，退化为只在画布内跟随。
  try {
    ;(event.currentTarget as SVGElement).setPointerCapture(event.pointerId)
  } catch {
    // 已有画布内的 move/up 兜底
  }
  anchor.value = props.toWorld(event)
  cursor.value = null
}

function move(event: PointerEvent): void {
  if (!anchor.value) return
  event.stopPropagation()
  cursor.value = props.toWorld(event)
}

function up(event: PointerEvent): void {
  if (!anchor.value) return
  event.stopPropagation()
  const zone = zoneFromPoints(anchor.value, props.toWorld(event), 25)
  anchor.value = null
  cursor.value = null
  if (zone) emit('drawn', zone)
  else emit('cancel')
}

function cancel(): void {
  anchor.value = null
  cursor.value = null
}
</script>

<template>
  <g v-if="active || pending" class="plan2d__zone" :class="{ 'plan2d__zone--active': active }">
    <rect v-if="active" class="plan2d__zone-capture" :x="viewBox.x" :y="viewBox.y" :width="viewBox.width" :height="viewBox.height"
      @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="cancel" />
    <g v-if="draft" class="plan2d__zone-box plan2d__zone-box--draft">
      <rect :x="draft.xCm" :y="draft.yCm" :width="draft.widthCm" :height="draft.depthCm" />
      <text :x="draft.xCm + draft.widthCm / 2" :y="draft.yCm - textSize * .45" text-anchor="middle"
        :style="{ fontSize: textSize + 'px' }">{{ zoneLabel(draft) }}</text>
    </g>
    <g v-if="pending" class="plan2d__zone-box plan2d__zone-box--pending">
      <rect :x="pending.xCm" :y="pending.yCm" :width="pending.widthCm" :height="pending.depthCm" />
      <text :x="pending.xCm + pending.widthCm / 2" :y="pending.yCm - textSize * .45" text-anchor="middle"
        :style="{ fontSize: textSize + 'px' }">{{ zoneLabel(pending) }}</text>
    </g>
  </g>
</template>

<style scoped lang="scss">
.plan2d__zone-capture {
  fill: transparent;
  cursor: crosshair;
  touch-action: none;
}
.plan2d__zone-box {
  pointer-events: none;
  rect {
    fill: none;
    stroke: var(--accent);
    stroke-dasharray: 6 4;
    vector-effect: non-scaling-stroke;
  }
  text {
    fill: var(--accent);
    font-weight: 700;
    paint-order: stroke;
    stroke: var(--paper);
    stroke-width: 3px;
    vector-effect: non-scaling-stroke;
  }
  &--draft rect { stroke-width: 1.2; opacity: .7; }
  &--pending rect { stroke-width: 1.8; fill: var(--accent-wash); fill-opacity: .35; }
}
</style>
