<script setup lang="ts">
import { computed } from 'vue'
import type { RobotStatus } from '@/types/robot'
import type { SceneRun } from '@/types/scene'
import { statusText } from '@/utils/robotOverlay'
import { delayLabel, sceneActionLabels } from '../sceneLabels'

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

function reasons(details: Record<string, unknown>): string[] {
  const calculation = details.calculation as { reasons?: unknown } | undefined
  return Array.isArray(calculation?.reasons) ? calculation.reasons.filter(v => typeof v === 'string') : []
}

function detailText(details: Record<string, unknown>): string {
  const calculation = details?.calculation as Record<string, unknown> | undefined
  const decision = details?.decision as Record<string, unknown> | undefined
  const lines: string[] = []
  if (calculation) {
    const strategy = calculation.strategy as Record<string, unknown> | undefined
    const values = [
      ['indoorTemperature', '室内', '°C'], ['outdoorTemperature', '室外', '°C'],
      ['humidityPercent', '湿度', '%'], ['targetC', '目标', '°C'],
    ]
    for (const [key, label, unit] of values) {
      if (calculation[key] != null) lines.push(label + ' ' + calculation[key] + unit)
    }
    if (strategy?.freshnessMinutes) lines.push('有效期 ' + strategy.freshnessMinutes + ' 分钟')
  }
  if (decision?.reason) lines.push(String(decision.reason))
  if (details?.reason) lines.push(String(details.reason))
  if (details?.poweredOff) lines.push('已关机')
  if (details?.commandStatus) lines.push('设备命令' + (statusLabels[String(details.commandStatus)] ?? '状态待确认'))
  // 机器人步骤：后端把机器人当时的状态、它自己的话（如「机器人已有清扫任务在进行，未重复开始」）和进度放在 details 里，
  // 不显示出来的话「没有重复开始」这类说明用户永远看不到，步骤只剩一个「已完成」。
  const robotMessage = typeof details?.message === 'string' ? details.message : ''
  if (typeof details?.robotStatus === 'string') {
    const label = statusText(details.robotStatus as RobotStatus)
    // 消息里已经带了状态的说法（「机器人已在清扫中」）就不再重复一遍。
    if (!robotMessage.includes(label)) lines.push('机器人' + label)
  }
  if (robotMessage) lines.push(robotMessage)
  if (typeof details?.coveragePercent === 'number' && details.coveragePercent > 0) lines.push('已扫 ' + details.coveragePercent + '%')
  return lines.join(' · ')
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

      <p class="hint" role="status">
        已结束 {{ run.steps.filter(step => !['pending', 'running'].includes(step.status)).length }} / {{ run.steps.length }} 步
        <template v-if="run.context.confirmedEmpty === true"> · 已确认无人</template>
      </p>
      <p v-if="run.reason" class="notice notice--warn">{{ run.reason }}</p>

      <ol class="timeline__steps">
        <li v-for="step in run.steps" :key="step.position" class="timeline__step">
          <span class="timeline__index">{{ step.position + 1 }}</span>
          <div class="timeline__body">
            <div class="timeline__title">
              <span>{{ step.actionType ? sceneActionLabels[step.actionType] : '步骤' }}</span>
              <span v-if="step.deviceName" class="hint">{{ step.deviceName }}</span>
              <span v-if="delayLabel(step.details.delayMs)" class="hint">{{ delayLabel(step.details.delayMs) }}</span>
              <span :class="stepStatusClass(step.status)">{{ statusLabels[step.status] ?? step.status }}</span>
            </div>
            <p v-if="step.reason" class="timeline__reason">{{ step.reason }}</p>
            <p v-if="detailText(step.details)" class="timeline__details">{{ detailText(step.details) }}</p>
            <details v-if="reasons(step.details).length" class="timeline__calculation">
              <summary>查看温控依据</summary>
              <ul><li v-for="(reason, i) in reasons(step.details)" :key="i">{{ reason }}</li></ul>
            </details>
          </div>
        </li>
      </ol>
    </template>
  </div>
</template>

<style scoped lang="scss" src="./RunTimeline.scss"></style>
