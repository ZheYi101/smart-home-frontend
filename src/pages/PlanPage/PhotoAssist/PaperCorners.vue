<script setup lang="ts">
import { computed, ref } from 'vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import { rectifyImage, type PreparedImage } from '@/utils/vision/image'
import { cornersIssue, type Quad } from '@/utils/vision/perspective'

const props = defineProps<{ image: PreparedImage }>()
const emit = defineEmits<{ close: []; apply: [image: PreparedImage] }>()
const { width, height } = props.image.canvas
const labels = ['左上角', '右上角', '右下角', '左下角']
const box = ref<HTMLElement>()
const initial = (): Quad => [
  { x: 0, y: 0 }, { x: width - 1, y: 0 }, { x: width - 1, y: height - 1 }, { x: 0, y: height - 1 },
]
const corners = ref<Quad>(initial())
const outline = computed(() => corners.value.map(p => p.x + ',' + p.y).join(' '))
const issue = computed(() => cornersIssue(corners.value, width, height))
const error = ref('')
let drag: { id: number; corner: number } | undefined

function move(i: number, x: number, y: number) {
  error.value = ''
  corners.value[i] = {
    x: Math.round(Math.max(0, Math.min(width - 1, x))),
    y: Math.round(Math.max(0, Math.min(height - 1, y))),
  }
}
function pointer(event: PointerEvent) {
  if (!event.isPrimary || !box.value) return
  const rect = box.value.getBoundingClientRect()
  const x = (event.clientX - rect.left) * (width - 1) / rect.width
  const y = (event.clientY - rect.top) * (height - 1) / rect.height
  if (event.type === 'pointerdown') {
    if (event.button !== 0) return
    const distances = corners.value.map(p => Math.hypot(p.x - x, p.y - y))
    drag = { id: event.pointerId, corner: distances.indexOf(Math.min(...distances)) }
    box.value.setPointerCapture(event.pointerId)
  }
  if (drag?.id === event.pointerId) move(drag.corner, x, y)
}
function nudge(event: KeyboardEvent, i: number) {
  const arrow = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'].indexOf(event.key)
  if (arrow < 0) return
  event.preventDefault()
  const p = corners.value[i], step = event.shiftKey ? 10 : 1
  move(i, p.x + [0, 1, 0, -1][arrow] * step, p.y + [-1, 0, 1, 0][arrow] * step)
}
function apply() {
  if (issue.value) return
  try { emit('apply', rectifyImage(props.image.canvas, corners.value)) }
  catch (e) { error.value = e instanceof Error ? e.message : '无法校正图片，请换一张图纸。' }
}
</script>

<template>
  <AppDialog title="校正纸张" size="wide" @close="emit('close')">
    <p class="hint">拖动四个角对齐纸边，保留完整外墙。也可点按纸角，或聚焦角点后用方向键微调。</p>
    <div ref="box" class="paper" :style="{ aspectRatio: width + ' / ' + height, '--ratio': width / height }"
      @pointerdown="pointer" @pointermove="pointer" @pointerup="drag = undefined"
      @pointercancel="drag = undefined" @lostpointercapture="drag = undefined">
      <img :src="image.url" draggable="false" alt="待校正的纸质户型图" />
      <svg :viewBox="'0 0 ' + (width - 1) + ' ' + (height - 1)" preserveAspectRatio="none" aria-hidden="true">
        <path :d="'M0 0H' + width + 'V' + height + 'H0Z M' + outline + 'Z'" fill="#231b1690" fill-rule="evenodd" />
        <polygon :points="outline" stroke="white" fill="none" stroke-width="4" vector-effect="non-scaling-stroke" />
        <polygon :points="outline" :stroke="issue ? 'var(--danger)' : 'var(--accent)'" fill="none"
          stroke-width="2" vector-effect="non-scaling-stroke" />
      </svg>
      <button v-for="(p, i) in corners" :key="i" type="button" :aria-label="'调整' + labels[i]"
        :style="{ left: p.x * 100 / (width - 1) + '%', top: p.y * 100 / (height - 1) + '%' }"
        @keydown.stop="nudge($event, i)">{{ i + 1 }}</button>
    </div>
    <p v-if="issue || error" role="alert" class="notice notice--error">{{ issue || error }}</p>
    <p v-else class="hint">校正只在浏览器中处理。图纸的实际宽度和进深仍需核对。</p>
    <template #footer>
      <AppButton variant="ghost" @click="corners = initial(); error = ''">重置四角</AppButton>
      <AppButton @click="emit('close')">取消</AppButton>
      <AppButton variant="primary" :disabled="!!issue" @click="apply">应用校正</AppButton>
    </template>
  </AppDialog>
</template>

<style lang="scss" scoped src="./PaperCorners.scss"></style>
