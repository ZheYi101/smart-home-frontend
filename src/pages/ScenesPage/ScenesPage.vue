<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useDeviceStore } from '@/stores/devices'
import { useSceneStore } from '@/stores/scenes'
import CreateScenePanel from './CreateScenePanel.vue'
import type {
  EnvironmentReading,
  Scene,
  SceneAction,
  SceneRun,
  SceneStepStatus,
  SceneRunStatus,
} from '@/types/scene'

interface ActionDraft {
  position: number
  delayMs: number
  coolTargetC: number
  heatTargetC: number
  freshnessMinutes: number
  powerOff: boolean
}

interface SceneDraft {
  enabled: boolean
  requireConfirmedEmpty: boolean
  requireAnyDeviceOnline: boolean
  actions: ActionDraft[]
}

const store = useSceneStore()
const { scenes, environment, sessions, running, loading, loaded, error } = storeToRefs(store)
const deviceStore = useDeviceStore()
const { deviceList, deviceTypes } = storeToRefs(deviceStore)

const actionMessage = ref('')
const actionError = ref('')
const creating = ref(false)
const editingId = ref<string | null>(null)
const draft = ref<SceneDraft | null>(null)
const saving = ref(false)
const injecting = ref(false)
const injection = reactive({
  roomId: '',
  indoor: '',
  outdoor: '',
  humidity: '',
  season: '',
})

const roomOptions = computed(() => environment.value)
const runStatusLabels: Record<SceneRunStatus, string> = {
  pending: '等待执行',
  running: '执行中',
  succeeded: '全部成功',
  partial: '部分成功',
  failed: '执行失败',
  skipped: '已跳过',
}
const stepStatusLabels: Record<SceneStepStatus, string> = {
  pending: '待执行',
  running: '执行中',
  succeeded: '成功',
  failed: '失败',
  timed_out: '超时',
  skipped: '跳过',
}
const capabilityLabels: Record<string, string> = {
  power: '开关',
  brightness: '亮度',
  colorTemperature: '色温',
  targetTemperature: '目标温度',
  mode: '工作模式',
  fanSpeed: '风速',
  opening: '开合度',
}
const modeLabels: Record<string, string> = {
  cool: '制冷',
  heat: '制热',
  fan: '送风',
  dry: '除湿',
  auto: '自动',
}
const fanSpeedLabels: Record<string, string> = {
  low: '低风',
  medium: '中风',
  high: '高风',
  auto: '自动',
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

function capabilityLabel(capability: string): string {
  return capabilityLabels[capability] ?? capability
}

function valueLabel(capability: string | null | undefined, value: unknown): string {
  if (capability === 'power') return value ? '开启' : '关闭'
  if (capability === 'brightness' || capability === 'opening') return `${value}%`
  if (capability === 'colorTemperature') return `${value}K`
  if (capability === 'targetTemperature') return `${value}°C`
  if (capability === 'mode') return modeLabels[String(value)] ?? String(value)
  if (capability === 'fanSpeed') return fanSpeedLabels[String(value)] ?? String(value)
  return String(value)
}

function actionSummary(action: SceneAction): string {
  if (action.actionType === 'dynamic_temperature') {
    return '按季节与环境数据计算目标温度，启动自动温控'
  }
  if (action.actionType === 'stop_temperature') {
    return action.parameters.powerOff === false ? '结束自动温控会话' : '结束自动温控并关闭设备'
  }
  return `${capabilityLabel(action.capability ?? '')} → ${valueLabel(action.capability, action.value)}`
}

function conditionSummary(scene: Scene): string {
  const parts: string[] = []
  if (scene.conditions.requireConfirmedEmpty) parts.push('执行前需确认家中无人')
  if (scene.conditions.requireAnyDeviceOnline) parts.push('至少一台设备在线')
  return parts.length > 0 ? parts.join(' · ') : '无额外条件'
}

function latestRun(sceneId: string): SceneRun | null {
  return store.latestRunFor(sceneId)
}

function isRunning(sceneId: string): boolean {
  return Boolean(running.value[sceneId])
}

function formatTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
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

async function runScene(scene: Scene): Promise<void> {
  actionMessage.value = ''
  actionError.value = ''
  if (!scene.enabled) return
  let context: Record<string, unknown> = {}
  if (scene.conditions.requireConfirmedEmpty) {
    const confirmed = window.confirm('离家场景需要确认家中无人。确认后立即执行。')
    if (!confirmed) return
    context = { confirmedEmpty: true }
  }
  try {
    const result = await store.execute(scene.id, context)
    actionMessage.value = `「${scene.name}」执行完成：${statusLabel(result.status)}`
    await Promise.all([store.refreshEnvironment(), store.refreshSessions()])
    void deviceStore.load()
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : '场景执行失败'
  }
}

function strategyValue(action: SceneAction, key: string, fallback: number): number {
  const strategy = action.parameters.strategy
  if (strategy && typeof strategy === 'object') {
    const value = (strategy as Record<string, unknown>)[key]
    if (typeof value === 'number') return value
  }
  return fallback
}

function startEditing(scene: Scene): void {
  editingId.value = scene.id
  draft.value = {
    enabled: scene.enabled,
    requireConfirmedEmpty: scene.conditions.requireConfirmedEmpty,
    requireAnyDeviceOnline: scene.conditions.requireAnyDeviceOnline,
    actions: scene.actions.map(action => ({
      position: action.position,
      delayMs: action.delayMs,
      coolTargetC: strategyValue(action, 'coolTargetC', 26),
      heatTargetC: strategyValue(action, 'heatTargetC', 20),
      freshnessMinutes: strategyValue(action, 'freshnessMinutes', 30),
      powerOff: action.parameters.powerOff !== false,
    })),
  }
}

function cancelEditing(): void {
  editingId.value = null
  draft.value = null
}

async function saveDraft(scene: Scene): Promise<void> {
  if (!draft.value) return
  actionMessage.value = ''
  actionError.value = ''
  saving.value = true
  try {
    const actions = scene.actions.map((action, index) => {
      const current = draft.value?.actions[index]
      const parameters: Record<string, unknown> = {}
      if (action.actionType === 'dynamic_temperature') {
        parameters.strategy = {
          coolTargetC: Number(current?.coolTargetC ?? 26),
          heatTargetC: Number(current?.heatTargetC ?? 20),
          freshnessMinutes: Number(current?.freshnessMinutes ?? 30),
        }
      } else if (action.actionType === 'stop_temperature') {
        parameters.powerOff = current?.powerOff !== false
        if (typeof action.parameters.reason === 'string') {
          parameters.reason = action.parameters.reason
        }
      }
      return {
        actionType: action.actionType,
        deviceId: action.deviceId,
        capability: action.capability,
        value: action.value,
        delayMs: Number(current?.delayMs ?? action.delayMs),
        parameters,
      }
    })
    await store.save(scene.id, {
      enabled: draft.value.enabled,
      conditions: {
        requireConfirmedEmpty: draft.value.requireConfirmedEmpty,
        requireAnyDeviceOnline: draft.value.requireAnyDeviceOnline,
      },
      actions,
    })
    actionMessage.value = `「${scene.name}」配置已保存，下一次运行生效`
    cancelEditing()
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : '场景配置保存失败'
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
    actionMessage.value = `已记录 ${reading.roomName} 的环境读数，活动温控会话将按 1°C 滞回重新检查`
    await Promise.all([store.refreshEnvironment(), store.refreshSessions()])
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : '环境读数注入失败'
  } finally {
    injecting.value = false
  }
}

function onSceneCreated(scene: Scene): void {
  creating.value = false
  actionError.value = ''
  actionMessage.value = `场景「${scene.name}」已创建，可继续配置或直接执行`
}

onMounted(() => {
  void store.load()
  if (!deviceStore.loaded) void deviceStore.load()
})
onUnmounted(() => {
  store.dispose()
})
</script>

<template>
  <section class="scenes">
    <header class="scenes__heading">
      <div>
        <p class="scenes__context">一键场景与动态温控</p>
        <h1>场景</h1>
        <p class="scenes__note">回家、离家、睡眠按顺序执行；温控按季节与环境读数计算目标，并以 1°C 滞回保持开关。</p>
      </div>
      <div class="scenes__heading-actions">
        <button class="scenes__create" type="button" @click="creating = true">新增场景</button>
        <button class="scenes__refresh" type="button" :disabled="loading" @click="store.load()">
          {{ loading ? '刷新中…' : '刷新数据' }}
        </button>
      </div>
    </header>

    <p v-if="error" class="scenes__error" role="alert">{{ error }}</p>
    <p v-if="actionError" class="scenes__error" role="alert">{{ actionError }}</p>
    <p v-if="actionMessage" class="scenes__success" role="status">{{ actionMessage }}</p>

    <CreateScenePanel
      v-if="creating"
      :devices="deviceList"
      :device-types="deviceTypes"
      @created="onSceneCreated"
      @cancel="creating = false"
    />

    <p v-if="!loaded && loading" class="scenes__state">正在加载场景与环境数据…</p>

    <div class="scenes__grid">
      <article
        v-for="scene in scenes"
        :key="scene.id"
        :class="['scene-card', { 'scene-card--disabled': !scene.enabled }]"
      >
        <header class="scene-card__head">
          <div>
            <h2>{{ scene.name }}</h2>
            <p class="scene-card__conditions">{{ conditionSummary(scene) }}</p>
          </div>
          <span :class="['scene-card__badge', scene.enabled ? 'is-on' : 'is-off']">
            {{ scene.enabled ? '已启用' : '已停用' }}
          </span>
        </header>

        <ol class="scene-card__actions">
          <li v-for="action in scene.actions" :key="action.position">
            <span class="scene-card__index">{{ action.position + 1 }}</span>
            <div>
              <strong>{{ action.deviceName ?? '未知设备' }}</strong>
              <p>{{ actionSummary(action) }}</p>
              <small v-if="action.delayMs > 0">执行前延时 {{ (action.delayMs / 1000).toFixed(1) }} 秒</small>
            </div>
          </li>
          <li v-if="scene.actions.length === 0" class="scene-card__empty">
            尚未配置动作，可在配置中为已布放设备添加。
          </li>
        </ol>

        <div class="scene-card__buttons">
          <button
            type="button"
            class="scene-card__run"
            :disabled="!scene.enabled || isRunning(scene.id)"
            @click="runScene(scene)"
          >
            {{ isRunning(scene.id) ? '执行中…' : '一键执行' }}
          </button>
          <button type="button" class="scene-card__edit" @click="startEditing(scene)">
            配置
          </button>
        </div>

        <form
          v-if="editingId === scene.id && draft"
          class="config"
          @submit.prevent="saveDraft(scene)"
        >
          <label class="config__check">
            <input v-model="draft.enabled" type="checkbox">
            启用场景
          </label>
          <fieldset class="config__group">
            <legend>运行条件</legend>
            <label class="config__check">
              <input v-model="draft.requireConfirmedEmpty" type="checkbox">
              执行前需确认家中无人
            </label>
            <label class="config__check">
              <input v-model="draft.requireAnyDeviceOnline" type="checkbox">
              至少一台设备在线
            </label>
          </fieldset>
          <div
            v-for="(actionDraft, index) in draft.actions"
            :key="actionDraft.position"
            class="config__action"
          >
            <p><strong>动作 {{ index + 1 }}</strong> {{ actionSummary(scene.actions[index]) }}</p>
            <label>
              延时（毫秒）
              <input v-model.number="actionDraft.delayMs" type="number" min="0" step="100">
            </label>
            <template v-if="scene.actions[index].actionType === 'dynamic_temperature'">
              <label>
                夏季目标（24～28°C）
                <input v-model.number="actionDraft.coolTargetC" type="number" min="24" max="28" step="0.5">
              </label>
              <label>
                冬季目标（18～22°C）
                <input v-model.number="actionDraft.heatTargetC" type="number" min="18" max="22" step="0.5">
              </label>
              <label>
                读数有效期（分钟）
                <input v-model.number="actionDraft.freshnessMinutes" type="number" min="1" max="1440">
              </label>
            </template>
            <label
              v-if="scene.actions[index].actionType === 'stop_temperature'"
              class="config__check"
            >
              <input v-model="actionDraft.powerOff" type="checkbox">
              结束时关闭设备
            </label>
          </div>
          <div class="config__buttons">
            <button type="submit" :disabled="saving">{{ saving ? '保存中…' : '保存配置' }}</button>
            <button type="button" class="config__cancel" @click="cancelEditing">取消</button>
          </div>
        </form>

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

    <section class="environment">
      <header class="environment__head">
        <div>
          <p class="scenes__context">演示环境输入</p>
          <h2>环境读数与自动温控</h2>
        </div>
        <button type="button" class="scenes__refresh" @click="store.refreshEnvironment(); store.refreshSessions()">
          刷新环境
        </button>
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
              {{ formatTime(reading.observedAt) }} · 来源 {{ reading.source ?? '—' }}
            </p>
          </template>
          <p v-else class="env-card__empty">尚无环境读数，自动温控动作会跳过并说明原因。</p>
        </article>
      </div>

      <form class="inject" @submit.prevent="submitEnvironment">
        <h3>注入演示读数</h3>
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
              <option value="">按服务器月份</option>
              <option value="summer">夏季</option>
              <option value="winter">冬季</option>
              <option value="transition">过渡季</option>
            </select>
          </label>
        </div>
        <button type="submit" :disabled="injecting">
          {{ injecting ? '注入中…' : '注入并检查温控' }}
        </button>
      </form>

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
        当前没有活动的自动温控会话。注入有效环境读数后执行回家场景即可启动会话。
      </p>
    </section>
  </section>
</template>

<style scoped lang="scss" src="./ScenesPage.scss"></style>
