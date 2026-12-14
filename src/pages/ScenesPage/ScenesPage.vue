<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import { useSessionStore } from '@/stores/session'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import { useCatalogStore } from '@/stores/catalog'
import { useLayoutStore } from '@/stores/layout'
import { useSceneStore } from '@/stores/scenes'
import type { Scene, SceneKind, SceneRun } from '@/types/scene'
import EnvironmentPanel from './EnvironmentPanel/EnvironmentPanel.vue'
import RunTimeline from './RunTimeline/RunTimeline.vue'
import SceneEditor from './SceneEditor/SceneEditor.vue'
import { actionSummary, modeLabels, sceneActionLabels } from './sceneLabels'

const session = useSessionStore()
const sceneStore = useSceneStore()
const layoutStore = useLayoutStore()
const catalogStore = useCatalogStore()
const { scenes, running, loading, error, sessions } = storeToRefs(sceneStore)
const rooms = computed(() => layoutStore.floors.flatMap(floor => floor.rooms))

const editing = ref<Scene | null>(null)
const editorOpen = ref(false)
const notice = ref('')
const selectedSceneId = ref<string | null>(null)
const awaitingConfirmation = ref<Scene | null>(null)
const selectedRun = computed(() => selectedSceneId.value
  ? sceneStore.latestRunFor(selectedSceneId.value)
  : Object.values(sceneStore.runs).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null)

const kindLabels: Record<SceneKind, string> = {
  home: '回家',
  away: '离家',
  sleep: '睡眠',
  custom: '自定义',
}

const orderedScenes = computed(() => [...scenes.value].sort((left, right) => {
  const order: Record<SceneKind, number> = { home: 0, away: 1, sleep: 2, custom: 3 }
  return order[left.kind] - order[right.kind]
}))

const runStatusLabels: Record<string, string> = {
  pending: '排队中',
  running: '执行中',
  succeeded: '已完成',
  partial: '部分成功',
  failed: '失败',
  skipped: '已跳过',
}

function lastRun(scene: Scene): SceneRun | null {
  return sceneStore.latestRunFor(scene.id)
}

function runLabel(run: SceneRun | null): string {
  return run ? runStatusLabels[run.status] ?? run.status : ''
}

function runPill(run: SceneRun | null): string {
  if (!run) return 'pill'
  if (run.status === 'succeeded') return 'pill pill--good'
  if (run.status === 'failed') return 'pill pill--danger'
  return 'pill pill--warn'
}

function payloadOf(scene: Scene, enabled: boolean) {
  return {
    name: scene.name,
    enabled,
    conditions: scene.conditions,
    actions: scene.actions.map(action => ({
      actionType: action.actionType,
      deviceId: action.deviceId,
      capability: action.capability,
      value: action.value,
      delayMs: action.delayMs,
      parameters: action.parameters,
    })),
  }
}

async function toggleEnabled(scene: Scene, event: Event): Promise<void> {
  const enabled = (event.target as HTMLInputElement).checked
  try {
    await sceneStore.save(scene.id, payloadOf(scene, enabled))
    notice.value = `${scene.name}已${enabled ? '启用' : '停用'}。`
  } catch (cause) {
    notice.value = cause instanceof Error ? cause.message : '更新失败'
    ;(event.target as HTMLInputElement).checked = scene.enabled
  }
}

function requestRun(scene: Scene) {
  if (scene.conditions.requireConfirmedEmpty) {
    awaitingConfirmation.value = scene
  } else {
    void execute(scene, {})
  }
}

function confirmEmpty() {
  const choice = awaitingConfirmation.value
  awaitingConfirmation.value = null
  const current = scenes.value.find(entry => entry.id === choice?.id)
  if (!choice || !current || current.updatedAt !== choice.updatedAt || !current.enabled) {
    notice.value = '场景已更新，请核对最新动作后重新执行。'
    return
  }
  void execute(current, { confirmedEmpty: true })
}

function inProgress(scene: Scene) {
  const status = lastRun(scene)?.status
  return running.value[scene.id] || status === 'pending' || status === 'running'
}

async function execute(scene: Scene, context: Record<string, unknown>) {
  notice.value = ''
  selectedSceneId.value = scene.id
  try {
    await sceneStore.execute(scene.id, context)
  } catch (cause) {
    notice.value = cause instanceof Error ? cause.message : '执行失败'
  }
}

function openCreate(): void {
  editing.value = null
  editorOpen.value = true
}

function openEdit(scene: Scene): void {
  editing.value = scene
  editorOpen.value = true
}

function onSaved(scene: Scene): void {
  editorOpen.value = false
  notice.value = `${scene.name}已保存。`
  selectedSceneId.value = scene.id
}

function showRun(scene: Scene): void {
  selectedSceneId.value = scene.id
}

function sessionMode(session: { mode: 'cool' | 'heat' }): string {
  return modeLabels[session.mode] ?? session.mode
}

function formatTime(value?: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleTimeString('zh-CN', { hour12: false })
}

onMounted(() => {
  void sceneStore.load()
  void layoutStore.initialize()
  void catalogStore.load()
})
</script>

<template>
  <div class="app-page scenes">
    <header class="scenes__bar">
      <span class="hint">预设场景由服务端按当前设备生成动作，可在此调整并启用。</span>
      <AppButton size="sm" variant="secondary" @click="sceneStore.load()">刷新</AppButton>
      <AppButton v-if="session.admin" size="sm" variant="primary" @click="openCreate">新增场景</AppButton>
    </header>

    <p v-if="error" class="notice notice--error" role="alert">{{ error }}</p>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <p v-if="loading && !scenes.length" class="notice">正在加载场景…</p>

    <div class="scenes__layout">
      <section class="scenes__cards" aria-label="场景列表">
        <p v-if="!scenes.length && !loading" class="empty">
          还没有场景。
          <AppButton v-if="session.admin" size="sm" variant="secondary" @click="openCreate">新增场景</AppButton>
        </p>
        <article
          v-for="scene in orderedScenes"
          :key="scene.id"
          :class="['scenes__card', { 'scenes__card--selected': selectedSceneId === scene.id }]"
          @click="showRun(scene)"
        >
          <header class="scenes__card-head">
            <div>
              <h2>{{ scene.name }}</h2>
              <p class="hint">{{ kindLabels[scene.kind] }} · {{ scene.actions.length }} 个动作</p>
            </div>
            <label class="scenes__switch" :title="scene.enabled ? '已启用' : '已停用'">
              <input v-if="session.admin" type="checkbox" :checked="scene.enabled" @click.stop @change="toggleEnabled(scene, $event)" />
              <span>{{ scene.enabled ? '启用' : '停用' }}</span>
            </label>
          </header>

          <ul class="scenes__actions">
            <li v-for="action in scene.actions" :key="action.position">
              <span>{{ sceneActionLabels[action.actionType] }}</span>
              <span class="hint">{{ action.deviceName ?? action.deviceId }}</span>
              <span class="scenes__action-value">{{ actionSummary(action) }}</span>
              <span v-if="action.delayMs" class="pill">延迟 {{ action.delayMs }}ms</span>
            </li>
            <li v-if="!scene.actions.length" class="hint">尚未配置动作。</li>
          </ul>

          <p v-if="scene.conditions.requireConfirmedEmpty || scene.conditions.requireAnyDeviceOnline" class="hint">
            条件：
            <template v-if="scene.conditions.requireConfirmedEmpty">所有房间确认无人 </template>
            <template v-if="scene.conditions.requireAnyDeviceOnline">至少一台设备在线</template>
          </p>

          <footer class="scenes__card-foot">
            <span v-if="lastRun(scene)" :class="runPill(lastRun(scene))">
              {{ runLabel(lastRun(scene)) }}
            </span>
            <span v-else class="hint">尚未运行</span>
            <div class="scenes__card-actions">
              <AppButton v-if="session.admin" size="sm" variant="ghost" @click.stop="openEdit(scene)">编辑</AppButton>
              <AppButton
                size="sm"
                variant="primary"
                :disabled="!scene.enabled || inProgress(scene)"
                :loading="inProgress(scene)"
                @click.stop="requestRun(scene)"
              >
                执行
              </AppButton>
            </div>
          </footer>
        </article>
      </section>

      <aside class="scenes__side">
        <section class="panel scenes__panel">
          <div class="panel__head">
            <h2 class="panel__title">运行详情</h2>
            <span v-if="selectedRun" class="hint">{{ formatTime(selectedRun.createdAt) }}</span>
          </div>
          <div class="scenes__panel-body">
            <RunTimeline :run="selectedRun" />
          </div>
        </section>

        <section class="panel scenes__panel">
          <div class="panel__head">
            <h2 class="panel__title">环境</h2>
            <span class="hint">{{ rooms.length }} 个房间</span>
          </div>
          <div class="scenes__panel-body">
            <EnvironmentPanel />
          </div>
        </section>

        <section class="panel scenes__panel">
          <div class="panel__head">
            <h2 class="panel__title">自动温控</h2>
            <span class="hint">{{ sessions.length }} 个进行中</span>
          </div>
          <div class="scenes__panel-body">
            <p v-if="!sessions.length" class="hint">当前没有进行中的温控会话。执行含“动态温控”的场景后会出现在这里。</p>
            <ul v-else class="scenes__sessions">
              <li v-for="session in sessions" :key="session.id">
                <strong>{{ session.deviceName }}</strong>
                <span class="pill">{{ sessionMode(session) }} {{ session.targetC }}°C</span>
                <span class="hint">{{ session.roomName }} · 开始于 {{ formatTime(session.startedAt) }}</span>
                <span v-if="session.lastDecision?.reason" class="hint">{{ session.lastDecision.reason }}</span>
              </li>
            </ul>
          </div>
        </section>
      </aside>
    </div>

    <AppDialog v-if="awaitingConfirmation" title="确认家中无人" size="compact" @close="awaitingConfirmation = null">
      <p>“{{ awaitingConfirmation.name }}”将执行 {{ awaitingConfirmation.actions.length }} 个动作。请确认所有房间都已无人。</p>
      <template #footer>
        <AppButton @click="awaitingConfirmation = null">取消</AppButton>
        <AppButton variant="primary" @click="confirmEmpty">确认无人并执行</AppButton>
      </template>
    </AppDialog>

    <SceneEditor
      v-if="editorOpen"
      :scene="editing"
      @close="editorOpen = false"
      @saved="onSaved"
    />
  </div>
</template>

<style scoped lang="scss" src="./ScenesPage.scss"></style>
