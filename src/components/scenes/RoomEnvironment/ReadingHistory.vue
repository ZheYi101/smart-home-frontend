<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { fetchRoomHistory } from '@/services/scenes'
import type { EnvironmentHistoryEntry, EnvironmentReading } from '@/types/scene'
import { outcomeText, timeLabel, triggerText } from '@/utils/roomEnvironment'
import AppButton from '@/components/ui/AppButton/AppButton.vue'

const props = defineProps<{ reading: EnvironmentReading }>()
const entries = ref<EnvironmentHistoryEntry[]>([])
const error = ref('')
const loading = ref(false)
let sequence = 0

async function load() {
  const request = ++sequence
  error.value = ''
  loading.value = true
  try {
    const next = await fetchRoomHistory(props.reading.roomId)
    if (request === sequence) entries.value = next
  } catch {
    if (request === sequence) error.value = '暂时无法读取历史。'
  } finally {
    if (request === sequence) loading.value = false
  }
}
watch(() => [props.reading.roomId, props.reading.sampleId, props.reading.lastRun?.at], load, { immediate: true })

const metrics = [
  { key: 'indoorTemperature', title: '室温', unit: '°C' },
  { key: 'humidityPercent', title: '湿度', unit: '%' },
  { key: 'illuminanceLux', title: '光照', unit: ' lx' },
] as const
const metric = ref<typeof metrics[number]>(metrics[0])
const trend = computed(() => {
  const series = entries.value.slice().reverse().map(e => e[metric.value.key])
  const values = series.filter((v): v is number => v != null)
  if (values.length < 2) return null
  const low = Math.min(...values)
  const high = Math.max(...values)
  const points = series.map((value, i) => value == null ? null : ({
    x: 8 + 284 * i / (series.length - 1),
    y: high === low ? 33 : 58 - 50 * (value - low) / (high - low),
    value,
  }))
  // 缺测时断开折线，避免把未测到的光照画成 0。
  const line = points.map((p, i) => p ? (points[i - 1] ? 'L' : 'M') + p.x + ',' + p.y : '').join(' ')
  return { high, low, points, line }
})
</script>

<template>
  <div class="room-env__stack">
    <div v-if="error" role="alert">{{ error }} <AppButton size="sm" @click="load">重试</AppButton></div>
    <div v-else-if="entries.length">
      <div class="room-env__line">
        <strong>最近 {{ entries.length }} 次读数</strong>
        <select v-model="metric" aria-label="历史趋势指标" class="select">
          <option v-for="entry in metrics" :key="entry.key" :value="entry">{{ entry.title }}</option>
        </select>
      </div>
      <div v-if="trend" class="room-env__chart">
        <svg viewBox="0 0 300 66" role="img" :aria-label="metric.title + '按采样顺序，从左到右由旧到新'">
          <path d="M8 8H292 M8 33H292 M8 58H292" stroke="var(--line)" fill="none" stroke-dasharray="4 3" />
          <path :d="trend.line" stroke="var(--accent)" stroke-width="2" fill="none" />
          <template v-for="(point, index) in trend.points" :key="index">
            <circle v-if="point" :cx="point.x" :cy="point.y" r="3" fill="var(--paper)" stroke="var(--accent)" stroke-width="1.5">
              <title>{{ point.value }}{{ metric.unit }}</title>
            </circle>
          </template>
        </svg>
        <p class="hint">按采样顺序 · 最低 {{ trend.low }}{{ metric.unit }} · 最高 {{ trend.high }}{{ metric.unit }}</p>
      </div>
      <details v-for="item in entries" :key="item.sampleId ?? item.observedAt ?? ''" class="room-env__log">
        <summary>
          <b>{{ timeLabel(item.observedAt, true) }}</b> · {{ item.occupied == null ? '未测有人与否' : item.occupied ? '有人' : '无人' }}
          <small>{{ item.indoorTemperature ?? '—' }}°C · {{ item.humidityPercent ?? '—' }}% · {{ item.illuminanceLux ?? '—' }} lx · {{ item.runs.length }} 次判断</small>
        </summary>
        <p class="hint">室外 {{ item.outdoorTemperature ?? '—' }}°C · {{ item.source === 'simulation' ? '模拟读数' : '环境读数' }}</p>
        <p v-if="!item.runs.length" class="hint">该次仅记录读数。</p>
        <div v-for="(run, index) in item.runs.slice().reverse()" :key="index" class="room-env__run">
          <strong>{{ triggerText[run.trigger] }} · {{ timeLabel(run.at) }}</strong>
          <p class="hint">补光 {{ run.settings.lighting ? run.settings.lightBelowLux + ' lx' : '关' }} · 除湿 {{ run.settings.drying ? run.settings.dryAtPercent + '%' : '关' }} · {{ run.settings.vacantOff ? '无人时关闭' : '无人时保持' }}</p>
          <p v-for="decision in run.results" :key="decision.deviceId ?? 'none'">
            {{ decision.deviceName }} {{ outcomeText[decision.outcome] }} · {{ decision.reason }}
          </p>
        </div>
      </details>
    </div>
    <p v-else class="hint">{{ loading ? '正在读取历史…' : '还没有采样记录。' }}</p>
  </div>
</template>
