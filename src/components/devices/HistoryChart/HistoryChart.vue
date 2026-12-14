<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DeviceHistoryEntry } from '@/types/device'
import type { DeviceCapability } from '@/types/layout'
import { capabilityLabel } from '@/utils/deviceDisplay'

const props = defineProps<{ entries: DeviceHistoryEntry[]; capabilities: DeviceCapability[] }>()
const selected = ref('')
const metrics = computed(() => props.capabilities.filter(cap => cap.valueType === 'number'))
const metric = computed(() => metrics.value.find(cap => cap.key === selected.value) ?? metrics.value[0])

function timeLabel(ms: number) {
  return new Date(ms).toLocaleTimeString('zh-CN', { hour12: false })
}

const series = computed(() => {
  const cap = metric.value
  if (!cap) return null
  const points = props.entries.flatMap(entry => {
    const value = entry.values[cap.key]
    const time = Date.parse(entry.observedAt)
    if (typeof value !== 'number' || !Number.isFinite(time)) return []
    return [{ time, value, version: entry.version }]
  }).sort((a, b) => a.time - b.time || a.version - b.version)
  if (!points.length) return null
  const start = points[0].time
  const end = points[points.length - 1].time
  const values = points.map(p => p.value)
  const min = Math.min(cap.minimum ?? Infinity, ...values)
  const max = Math.max(cap.maximum ?? -Infinity, ...values, min + 1)
  const dots = points.map(({ time, value, version }, index) => ({
    x: 38 + (end === start ? (points.length === 1 ? 0.5 : index / (points.length - 1)) : (time - start) / (end - start)) * 250,
    y: 104 - (value - min) / (max - min) * 90,
    label: new Date(time).toLocaleString('zh-CN', { hour12: false }) + ' · ' + value + (cap.unit ?? ''),
    version,
  }))
  return { dots, min, max, start: timeLabel(start), end: timeLabel(end),
    path: dots.map(dot => dot.x + ',' + dot.y).join(' ') }
})
</script>

<template>
  <div v-if="metric" class="chart">
    <label>
      状态曲线
      <select class="select" aria-label="历史指标" :value="metric.key" @change="selected = ($event.target as HTMLSelectElement).value">
        <option v-for="cap in metrics" :key="cap.key" :value="cap.key">{{ capabilityLabel(cap.key) }} {{ cap.unit }}</option>
      </select>
    </label>
    <svg v-if="series" viewBox="0 0 300 130" role="img" :aria-label="capabilityLabel(metric.key) + '随确认时间变化'">
      <path d="M38 14H288 M38 59H288 M38 104H288" class="grid" />
      <text x="32" y="18" text-anchor="end">{{ series.max }}</text>
      <text x="32" y="108" text-anchor="end">{{ series.min }}</text>
      <text x="38" y="124">{{ series.start }}</text>
      <text x="288" y="124" text-anchor="end">{{ series.end }}</text>
      <polyline :points="series.path" />
      <circle v-for="dot in series.dots" :key="dot.version" :cx="dot.x" :cy="dot.y" r="3">
        <title>{{ dot.label }}</title>
      </circle>
    </svg>
    <p v-else class="hint">当前记录中没有该指标。</p>
  </div>
</template>

<style scoped lang="scss" src="./HistoryChart.scss"></style>
