<script setup lang="ts">
import { computed } from 'vue'
import type { SceneRun } from '@/types/scene'
import { sceneActionLabels } from '../sceneLabels'

const props = defineProps<{ run: SceneRun | null }>()

const statusLabels: Record<string, string> = {
  pending: '排队中',
  running: '执行中',
  succeeded: '已完成',
  partial: '部分成功',
  failed: '失败',
  skipped: '已跳过',
  timed_out: '已超时',
}

const statusClass = computed(() => {
  const status = props.run?.status
  if (status === 'succeeded') return 'pill pill--good'
  if (status === 'failed') return 'pill pill--danger'
  if (status === 'partial' || status === 'running' || status === 'pending') return 'pill pill--warn'
  return 'pill'
})

function formatTime(value?: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleTimeString('zh-CN', { hour12: false })
}

function stepStatusClass(status: string): string {
  if (status === 'succeeded') return 'pill pill--good'
  if (status === 'failed' || status === 'timed_out') return 'pill pill--danger'
  if (status === 'running' || status === 'pending') return 'pill pill--warn'
  return 'pill'
}

function detailText(details: Record<string, unknown>): string {
  const entries = Object.entries(details ?? {})
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
  if (!entries.length) return ''
  return entries.map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`).join(' · ')
}
</script>

<template>
  <div class="timeline">
    <p v-if="!run" class="hint">运行一个场景后，这里会显示每一步的执行结果。</p>
    <template v-else>
      <header class="timeline__head">
        <div>
          <strong>{{ run.sceneName }}</strong>
          <p class="hint">开始于 {{ formatTime(run.createdAt) }}<template v-if="run.finishedAt"> · 结束于 {{ formatTime(run.finishedAt) }}</template></p>
        </div>
        <span :class="statusClass">{{ statusLabels[run.status] ?? run.status }}</span>
      </header>

      <p v-if="run.reason" class="notice notice--warn">{{ run.reason }}</p>

      <ol class="timeline__steps">
        <li v-for="step in run.steps" :key="step.position" class="timeline__step">
          <span class="timeline__index">{{ step.position + 1 }}</span>
          <div class="timeline__body">
            <div class="timeline__title">
              <span>{{ step.actionType ? sceneActionLabels[step.actionType] : '步骤' }}</span>
              <span v-if="step.deviceName" class="hint">{{ step.deviceName }}</span>
              <span :class="stepStatusClass(step.status)">{{ statusLabels[step.status] ?? step.status }}</span>
            </div>
            <p v-if="step.reason" class="timeline__reason">{{ step.reason }}</p>
            <p v-if="detailText(step.details)" class="timeline__details">{{ detailText(step.details) }}</p>
          </div>
        </li>
      </ol>
    </template>
  </div>
</template>

<style scoped lang="scss" src="./RunTimeline.scss"></style>
