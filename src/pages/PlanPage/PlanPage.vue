<script setup lang="ts">
import { defineAsyncComponent, h, onErrorCaptured, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useLayoutStore } from '@/stores/layout'
import Plan2D from './Plan2D/Plan2D.vue'

type Mode = '2d' | 'split' | '3d'
const modes: { value: Mode; label: string }[] = [
  { value: '2d', label: '二维' },
  { value: 'split', label: '分屏' },
  { value: '3d', label: '三维' },
]
const Plan3D = defineAsyncComponent({
  loader: () => import('./Plan3D/Plan3D.vue'),
  timeout: 15000,
  delay: 0,
  loadingComponent: () => h('p', { class: 'plan__loading', role: 'status' }, '正在加载三维视图…'),
})
const mode = ref<Mode>('2d')
const warning = ref('')
const { layout } = storeToRefs(useLayoutStore())

function setMode(value: Mode) {
  warning.value = ''
  mode.value = value
}
function show2D() {
  warning.value = '三维视图暂时无法启动，已切回二维。'
  mode.value = '2d'
}
onErrorCaptured(() => {
  if (mode.value === '2d') return
  show2D()
  return false
})
</script>

<template>
  <section class="plan">
    <div class="plan__heading">
      <div>
        <p class="plan__context">示例户型</p>
        <h1>户型工作区</h1>
      </div>
      <div class="plan__modes" aria-label="视图模式" role="group">
        <button v-for="choice in modes" :key="choice.value" type="button"
          :aria-pressed="mode === choice.value" @click="setMode(choice.value)">
          {{ choice.label }}
        </button>
      </div>
    </div>

    <p v-if="warning" class="plan__warning" role="status">{{ warning }}</p>
    <div :class="['plan__views', { 'plan__views--split': mode === 'split' }]">
      <Plan2D v-if="mode !== '3d'" :layout="layout" />
      <Plan3D v-if="mode !== '2d'" :layout="layout" @unavailable="show2D" />
    </div>
  </section>
</template>

<style scoped lang="scss" src="./PlanPage.scss"></style>
