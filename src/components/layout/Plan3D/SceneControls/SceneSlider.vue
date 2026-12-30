<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import AppIcon from '@/components/ui/AppIcon/AppIcon.vue'
import type { DeviceCapability } from '@/types/layout'
import { capabilityLabel, valueLabel } from '@/utils/deviceDisplay'
import { CARD_WIDTH, sliderValue } from '@/utils/sceneControls'
import { clampValue } from '@/utils/geometry'

const props = defineProps<{ capability: DeviceCapability; value: number; disabled: boolean }>()
const emit = defineEmits<{ change: [value: number] }>()
const trackWidth = CARD_WIDTH - 44
const gradientId = useId()
const min = computed(() => props.capability.minimum ?? 0)
const max = computed(() => props.capability.maximum ?? 100)
const warm = computed(() => props.capability.key === 'colorTemperature')
const symbol = computed(() => props.capability.key === 'brightness' ? 'sun' : 'temperature')
const drag = ref<{ pointer: number; left: number; width: number; value: number }>()
const current = computed(() => drag.value?.value ?? props.value)
const offset = computed(() => trackWidth * clampValue((current.value - min.value) / (max.value - min.value), 0, 1))

// 在手指按下时固定轨道的实际屏幕范围。拖动只显示候选值，松手只发一次命令。
function start(event: PointerEvent) {
  if (props.disabled || event.button !== 0 || drag.value) return
  const hit = event.currentTarget as SVGRectElement
  const { left, width } = hit.getBoundingClientRect()
  hit.setPointerCapture(event.pointerId)
  hit.parentElement?.focus({ preventScroll: true })
  drag.value = { pointer: event.pointerId, left, width, value: props.value }
  move(event)
}
function move(event: PointerEvent) {
  const target = drag.value
  if (target?.pointer !== event.pointerId) return
  const ratio = ((event.clientX - target.left) / target.width * (trackWidth + 24) - 12) / trackWidth
  target.value = sliderValue(props.capability, ratio)
}
function finish(event: PointerEvent) {
  if (drag.value?.pointer !== event.pointerId) return
  move(event)
  const value = drag.value.value
  drag.value = undefined
  if (!props.disabled && value !== props.value) emit('change', value)
}
function cancel(event: PointerEvent) {
  if (drag.value?.pointer === event.pointerId) drag.value = undefined
}
watch([() => props.disabled, () => props.value], () => { drag.value = undefined })

function keydown(event: KeyboardEvent) {
  const step = warm.value ? 50 : 1
  const values: Record<string, number> = {
    ArrowRight: props.value + step, ArrowUp: props.value + step,
    ArrowLeft: props.value - step, ArrowDown: props.value - step,
    Home: min.value, End: max.value, PageUp: props.value + step * 10, PageDown: props.value - step * 10,
  }
  if (!Object.hasOwn(values, event.key)) return
  event.preventDefault()
  event.stopPropagation()
  if (props.disabled || drag.value) return
  const value = clampValue(values[event.key], min.value, max.value)
  if (value !== props.value) emit('change', value)
}
</script>

<template>
  <g class="scene-slider" role="slider" :aria-label="capabilityLabel(capability.key)" :tabindex="disabled ? -1 : 0"
    :aria-disabled="disabled" :aria-valuemin="min" :aria-valuemax="max" :aria-valuenow="current"
    :aria-valuetext="valueLabel(capability, current)" @keydown="keydown">
    <defs v-if="warm">
      <linearGradient :id="gradientId">
        <stop stop-color="#e99443" /><stop offset=".29" stop-color="#f5cb8d" />
        <stop offset=".58" stop-color="#f4ead7" /><stop offset="1" stop-color="#8ebce5" />
      </linearGradient>
    </defs>
    <g v-if="capability.key !== 'opening'" transform="translate(17 4)">
      <AppIcon :name="symbol" :size="16" />
    </g>
    <text :x="capability.key === 'opening' ? 18 : 39" y="16">{{ capabilityLabel(capability.key) }}</text>
    <text :x="CARD_WIDTH - 18" y="16" text-anchor="end" font-weight="650">{{ valueLabel(capability, current) }}</text>
    <g transform="translate(22 34)">
      <rect y="-4" :width="trackWidth" height="8" rx="4" :fill="warm ? 'url(#' + gradientId + ')' : '#ece5db'" />
      <rect v-if="!warm" y="-4" :width="offset" height="8" rx="4"
        :fill="capability.key === 'brightness' ? '#e5a13f' : 'var(--accent)'" />
      <circle :cx="offset" r="9" fill="white" stroke="#8d5b3e" stroke-width="1.4" />
      <circle :cx="offset" r="3.5" fill="var(--accent)" />
    </g>
    <rect class="scene-slider__hit" x="10" y="18" :width="trackWidth + 24" height="32" rx="10" fill="transparent"
      @pointerdown.prevent="start" @pointermove="move" @pointerup="finish"
      @pointercancel="cancel" @lostpointercapture="cancel" />
  </g>
</template>

<style scoped lang="scss" src="./SceneSlider.scss"></style>
