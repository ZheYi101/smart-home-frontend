<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, useId, watch } from 'vue'
import { storeToRefs } from 'pinia'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import { useDeviceStore } from '@/stores/devices'
import { useSceneStore } from '@/stores/scenes'
import type {
  CreateScenePayload,
  EnvironmentReading,
  Scene,
  SceneRun,
  SceneStepStatus,
  SceneRunStatus,
} from '@/types/scene'
import { actionSummary, capabilityLabel, modeLabels, valueLabel } from './sceneLabels'
import SceneEditor from './SceneEditor/SceneEditor.vue'

const store = useSceneStore()
const { scenes, environment, sessions, running, loading, loaded, error } = storeToRefs(store)
const deviceStore = useDeviceStore()
let hadConnection = deviceStore.connection === 'open'

watch(() => deviceStore.connection, state => {
  if (state !== 'open') return
  if (hadConnection) void store.load()
  hadConnection = true
})

const actionMessage = ref('')
const actionTone = ref<'success' | 'info' | 'warning' | 'error'>('success')
const actionError = ref('')
const editor = ref<{ scene: Scene | null } | null>(null)
const confirmScene = ref<Scene | null>(null)
const confirmDescriptionId = useId()
const saveError = ref('')
const saving = ref(false)
const loadingDevices = ref(false)
const injecting = ref(false)
const injection = reactive({
  roomId: '',
  indoor: '',
  outdoor: '',
  humidity: '',
  season: '',
})

const roomOptions = computed(() => environment.value)
const roomNames = computed(() =>
  Object.fromEntries(roomOptions.value.map(room => [room.roomId, room.roomName])),
)
const runStatusLabels: Record<SceneRunStatus, string> = {
  pending: '等待执行',
  running: '执行中',
  succeeded: '全部成功',
  partial: '部分成功',
  failed: '执行失败',
  skipped: '已跳过',
}
const runTones: Record<SceneRunStatus, typeof actionTone.value> = {
  pending: 'info',
  running: 'info',
  succeeded: 'success',
  partial: 'warning',
  failed: 'error',
  skipped: 'info',
}
const stepStatusLabels: Record<SceneStepStatus, string> = {
  pending: '待执行',
  running: '执行中',
  succeeded: '成功',
  failed: '失败',
  timed_out: '超时',
  skipped: '跳过',
}

watch(environment, readings => {
  if (!injection.roomId && readings.length > 0) {
    injection.roomId = readings[0].roomId
  }
}, { immediate: true })

function statusLabel(status: SceneRunStatus): string {
  return runStatusLabels[status] ?? status
}

function stepStatusLabel(status: SceneStepStatus): string {
  return stepStatusLabels[status] ?? status
}

function conditionSummary(scene: Scene): string {
  const parts: string[] = []
  if (scene.conditions.requireConfirmedEmpty) parts.push('执行前需确认家中无人')
  if (scene.conditions.requireAnyDeviceOnline) parts.push('至少一台设备在线')
  return parts.join(' · ')
}

function latestRun(sceneId: string): SceneRun | null {
  return store.latestRunFor(sceneId)
}

function isRunning(sceneId: string): boolean {
  const status = latestRun(sceneId)?.status
  return Boolean(running.value[sceneId] || status === 'pending' || status === 'running')
}

const dateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' })
const secondsFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 })

function formatTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : dateTime.format(date)
}

function ageLabel(reading: EnvironmentReading): string {
  if (reading.ageSeconds == null) return '无采样'
  if (reading.ageSeconds < 60) return `${reading.ageSeconds} 秒前`
  return `${Math.floor(reading.ageSeconds / 60)} 分钟前`
}

function seasonLabel(season: string | null | undefined): string {
  if (season === 'summer') return '夏季'
  if (season === 'winter') return '冬季'
  if (season === 'transition') return '过渡季'
  return '未判定'
}

function stepActionLabel(runStep: { actionType?: string | null; details?: Record<string, unknown> }): string {
  if (runStep.actionType === 'dynamic_temperature') return '自动温控'
  if (runStep.actionType === 'stop_temperature') return '结束温控'
  const capability = runStep.details?.capability
  if (typeof capability === 'string') {
    return `${capabilityLabel(capability)} → ${valueLabel(capability, runStep.details?.value)}`
  }
  return '设备命令'
}

function stepCalculation(runStep: { details?: Record<string, unknown> }): Record<string, unknown> | null {
  const calculation = runStep.details?.calculation
  return calculation && typeof calculation === 'object'
    ? calculation as Record<string, unknown>
    : null
}

function calculationReasons(calculation: Record<string, unknown> | null): string[] {
  const reasons = calculation?.reasons
  return Array.isArray(reasons) ? reasons.map(reason => String(reason)) : []
}

function sessionReasons(session: { calculation: Record<string, unknown> }): string[] {
  return calculationReasons(session.calculation)
}

function lastDecisionReason(session: { lastDecision?: Record<string, unknown> | null }): string {
  const reason = session.lastDecision?.reason
  return typeof reason === 'string' ? reason : ''
}

function requestRun(scene: Scene): void {
  if (!scene.enabled || isRunning(scene.id) || scene.actions.length === 0) return
  if (scene.conditions.requireConfirmedEmpty) {
    confirmScene.value = scene
    return
  }
  void runScene(scene, {})
}

function runConfirmedScene(): void {
  const scene = confirmScene.value
  confirmScene.value = null
  if (scene) void runScene(scene, { confirmedEmpty: true })
}

async function runScene(scene: Scene, context: Record<string, unknown>): Promise<void> {
  if (isRunning(scene.id)) return
  actionMessage.value = ''
  actionError.value = ''
  try {
    const result = await store.execute(scene.id, context)
    actionTone.value = runTones[result.status]
    actionMessage.value = result.status === 'pending' || result.status === 'running'
      ? `「${scene.name}」已提交，进度见场景卡片`
      : `「${scene.name}」执行结果 · ${statusLabel(result.status)}`
    await Promise.all([store.refreshEnvironment(), store.refreshSessions()])
    void deviceStore.load()
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : '场景执行失败'
  }
}

async function refreshEditorDevices(): Promise<void> {
  loadingDevices.value = true
  try {
    await deviceStore.load()
  } finally {
    loadingDevices.value = false
  }
}

function openEditor(scene: Scene | null = null): void {
  saveError.value = ''
  editor.value = { scene }
  void refreshEditorDevices()
}

async function saveDraft(payload: CreateScenePayload): Promise<void> {
  if (!editor.value || saving.value) return
  const { scene } = editor.value
  saveError.value = ''
  saving.value = true
  try {
    const saved = scene ? await store.save(scene.id, payload) : await store.create(payload)
    actionError.value = ''
    actionTone.value = 'success'
    actionMessage.value = `「${saved.name}」${scene ? '已保存' : '已创建'}`
    editor.value = null
  } catch (cause) {
    saveError.value = cause instanceof Error ? cause.message : '场景保存失败'
  } finally {
    saving.value = false
  }
}

async function submitEnvironment(): Promise<void> {
  actionMessage.value = ''
  actionError.value = ''
  if (!injection.roomId) {
    actionError.value = '请选择演示房间'
    return
  }
  const indoor = Number(injection.indoor)
  const outdoor = Number(injection.outdoor)
  const humidity = Number(injection.humidity)
  if ([indoor, outdoor, humidity].some(value => Number.isNaN(value))) {
    actionError.value = '请填写有效的室内温度、室外温度和湿度'
    return
  }
  injecting.value = true
  try {
    const reading = await store.inject({
      roomId: injection.roomId,
      indoorTemperature: indoor,
      outdoorTemperature: outdoor,
      humidityPercent: humidity,
      season: injection.season
        ? injection.season as 'summer' | 'winter' | 'transition'
        : null,
    })
    actionTone.value = 'success'
    actionMessage.value = `已更新${reading.roomName}的环境读数`
    await Promise.all([store.refreshEnvironment(), store.refreshSessions()])
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : '环境读数注入失败'
  } finally {
    injecting.value = false
  }
}

onMounted(() => {
  void store.load()
})
onUnmounted(() => {
  store.dispose()
})
</script>

<template>
  <section class="scenes">
    <h1 class="visually-hidden">场景</h1>
    <div class="scenes__toolbar">
      <AppButton variant="secondary" :loading="loading" @click="store.load()">
        {{ loading ? '刷新中…' : '刷新数据' }}
      </AppButton>
      <AppButton variant="primary" @click="openEditor()">新建场景</AppButton>
    </div>

    <p v-if="error" class="scenes__error" role="alert">{{ error }}</p>
    <p v-if="actionError" class="scenes__error" role="alert">{{ actionError }}</p>
    <p v-if="actionMessage" :class="`scenes__${actionTone}`" role="status">{{ actionMessage }}</p>

    <p v-if="!loaded && loading" class="scenes__state" role="status">正在加载场景…</p>
    <p v-else-if="loaded && scenes.length === 0" class="scenes__state">还没有场景，点击「新建场景」开始配置。</p>

    <div class="scenes__grid">
      <article
        v-for="scene in scenes"
        :key="scene.id"
        :class="['scene-card', { 'scene-card--disabled': !scene.enabled }]"
      >
        <header class="scene-card__head">
          <div>
            <h2>{{ scene.name }}</h2>
            <p v-if="conditionSummary(scene)" class="scene-card__conditions">{{ conditionSummary(scene) }}</p>
          </div>
          <span :class="['scene-card__badge', scene.enabled ? 'is-on' : 'is-off']">
            {{ scene.enabled ? '已启用' : '已停用' }}
          </span>
        </header>

        <ol
          v-if="scene.actions.length > 0"
          class="scene-card__actions"
          :class="{ 'scene-card__actions--scrollable': scene.actions.length > 3 }"
          aria-label="场景动作顺序"
          :tabindex="scene.actions.length > 3 ? 0 : undefined"
        >
          <li v-for="action in scene.actions" :key="action.position">
            <span class="scene-card__index">{{ action.position + 1 }}</span>
            <div>
              <strong>{{ action.deviceName ?? '未知设备' }}</strong>
              <p>{{ actionSummary(action) }}</p>
              <small v-if="action.delayMs > 0">执行前延时 {{ secondsFormat.format(action.delayMs / 1000) }} 秒</small>
            </div>
          </li>
        </ol>
        <p v-else class="scene-card__empty">添加动作后即可执行。</p>

        <div class="scene-card__buttons">
          <AppButton
            variant="soft"
            :disabled="!scene.enabled || isRunning(scene.id) || scene.actions.length === 0"
            :loading="isRunning(scene.id)"
            @click="requestRun(scene)"
          >
            {{ isRunning(scene.id) ? '执行中…' : '一键执行' }}
          </AppButton>
          <AppButton variant="secondary" @click="openEditor(scene)">编辑</AppButton>
        </div>

        <div v-if="latestRun(scene.id)" class="run">
          <header class="run__head">
            <span :class="['run__status', latestRun(scene.id)?.status]">
              {{ statusLabel(latestRun(scene.id)?.status ?? 'pending') }}
            </span>
            <span class="run__time">{{ formatTime(latestRun(scene.id)?.createdAt) }}</span>
          </header>
          <p v-if="latestRun(scene.id)?.reason" class="run__reason">
            {{ latestRun(scene.id)?.reason }}
          </p>
          <ol class="run__steps">
            <li
              v-for="step in latestRun(scene.id)?.steps ?? []"
              :key="step.position"
              :class="['run__step', step.status]"
            >
              <span class="run__step-dot" aria-hidden="true"></span>
              <div class="run__step-body">
                <div class="run__step-head">
                  <strong>{{ step.deviceName ?? '场景动作' }}</strong>
                  <span class="run__step-action">{{ stepActionLabel(step) }}</span>
                  <span :class="['run__step-status', step.status]">
                    {{ stepStatusLabel(step.status) }}
                  </span>
                </div>
                <p v-if="step.reason" class="run__step-reason">{{ step.reason }}</p>
                <details v-if="stepCalculation(step)" class="run__calc">
                  <summary>温控依据</summary>
                  <p>
                    季节 {{ seasonLabel(String(stepCalculation(step)?.season ?? '')) }} ·
                    {{ modeLabels[String(stepCalculation(step)?.mode ?? '')] ?? '—' }} ·
                    目标 {{ stepCalculation(step)?.targetC ?? '—' }}°C
                  </p>
                  <ul>
                    <li v-for="reason in calculationReasons(stepCalculation(step))" :key="reason">
                      {{ reason }}
                    </li>
                  </ul>
                </details>
              </div>
            </li>
          </ol>
        </div>
      </article>
    </div>

    <AppDialog
      v-if="confirmScene"
      title="确认家中无人"
      size="compact"
      :aria-describedby="confirmDescriptionId"
      @close="confirmScene = null"
    >
      <p :id="confirmDescriptionId" class="scenes__confirm-copy">
        确认后将立即执行「<strong>{{ confirmScene.name }}</strong>」。
      </p>
      <template #footer>
        <AppButton variant="secondary" autofocus @click="confirmScene = null">取消</AppButton>
        <AppButton variant="primary" @click="runConfirmedScene">确认并执行</AppButton>
      </template>
    </AppDialog>

    <SceneEditor
      v-if="editor"
      :scene="editor.scene"
      :devices="deviceStore.deviceList"
      :device-types="deviceStore.deviceTypesById"
      :room-names="roomNames"
      :devices-loading="loadingDevices && !deviceStore.loaded"
      :device-error="deviceStore.error"
      :saving="saving"
      :error="saveError"
      @close="editor = null"
      @save="saveDraft"
      @retry-devices="refreshEditorDevices"
    />

    <section class="environment">
      <header class="environment__head">
        <h2>环境与温控</h2>
      </header>

      <div class="environment__rooms">
        <article
          v-for="reading in environment"
          :key="reading.roomId"
          :class="['env-card', { 'is-stale': reading.stale || reading.indoorTemperature == null }]"
        >
          <header>
            <h3>{{ reading.roomName }}</h3>
            <span v-if="reading.indoorTemperature != null" class="env-card__fresh">
              {{ reading.stale ? '读数已过期' : ageLabel(reading) }}
            </span>
          </header>
          <template v-if="reading.indoorTemperature != null">
            <p class="env-card__main">{{ reading.indoorTemperature }}°C</p>
            <dl class="env-card__values">
              <div><dt>室外</dt><dd>{{ reading.outdoorTemperature }}°C</dd></div>
              <div><dt>湿度</dt><dd>{{ reading.humidityPercent }}%</dd></div>
              <div><dt>季节</dt><dd>{{ seasonLabel(reading.season) }}</dd></div>
            </dl>
            <p class="env-card__meta">
              {{ formatTime(reading.observedAt) }}{{ reading.source === 'simulation' ? ' · 模拟读数' : '' }}
            </p>
          </template>
          <p v-else class="env-card__empty">暂无环境读数</p>
        </article>
      </div>

      <details class="inject">
        <summary>模拟环境</summary>
        <form v-if="roomOptions.length > 0" @submit.prevent="submitEnvironment">
          <div class="inject__fields">
            <label>
              房间
              <select v-model="injection.roomId" required>
                <option disabled value="">选择房间</option>
                <option v-for="room in roomOptions" :key="room.roomId" :value="room.roomId">
                  {{ room.roomName }}
                </option>
              </select>
            </label>
            <label>
              室内温度 °C
              <input v-model="injection.indoor" type="number" step="0.1" min="-20" max="60" required>
            </label>
            <label>
              室外温度 °C
              <input v-model="injection.outdoor" type="number" step="0.1" min="-40" max="60" required>
            </label>
            <label>
              湿度 %
              <input v-model="injection.humidity" type="number" step="1" min="0" max="100" required>
            </label>
            <label>
              季节
              <select v-model="injection.season">
                <option value="">按当前月份</option>
                <option value="summer">夏季</option>
                <option value="winter">冬季</option>
                <option value="transition">过渡季</option>
              </select>
            </label>
          </div>
          <AppButton type="submit" variant="primary" :loading="injecting">
            {{ injecting ? '处理中…' : '更新模拟读数' }}
          </AppButton>
        </form>
        <p v-else class="environment__empty">创建房间后可添加环境读数。</p>
      </details>

      <div v-if="sessions.length > 0" class="sessions">
        <h3>活动温控会话</h3>
        <article v-for="session in sessions" :key="session.id" class="session">
          <header>
            <strong>{{ session.roomName }} · {{ session.deviceName }}</strong>
            <span class="session__target">
              {{ session.mode === 'cool' ? '制冷' : '制热' }} · 目标 {{ session.targetC }}°C
            </span>
          </header>
          <p v-if="lastDecisionReason(session)" class="session__decision">
            {{ lastDecisionReason(session) }}
          </p>
          <ul class="session__reasons">
            <li v-for="reason in sessionReasons(session)" :key="reason">{{ reason }}</li>
          </ul>
          <small>开始于 {{ formatTime(session.startedAt) }}</small>
        </article>
      </div>
      <p v-else class="environment__empty">
        当前没有运行中的自动温控。
      </p>
    </section>
  </section>
</template>

<style scoped lang="scss" src="./ScenesPage.scss"></style>
