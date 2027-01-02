<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useDeviceStore } from '@/stores/devices'
import { useMediaQuery } from '@/utils/useMediaQuery'
import AppIcon from '@/components/ui/AppIcon/AppIcon.vue'
import { locationLabel } from '@/utils/panorama'
import { useSceneControls } from '@/components/scenes/useSceneControls'
import ConfirmEmpty from '@/components/scenes/ConfirmEmpty.vue'
import { useSessionStore } from '@/stores/session'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import { useCatalogStore } from '@/stores/catalog'
import { useLayoutStore } from '@/stores/layout'
import { useSceneStore } from '@/stores/scenes'
import type { Scene, SceneAction, SceneKind } from '@/types/scene'
import RoomEnvironment from '@/components/scenes/RoomEnvironment/RoomEnvironment.vue'
import RunTimeline from '@/components/scenes/RunTimeline/RunTimeline.vue'
import SceneEditor from './SceneEditor/SceneEditor.vue'
import { actionSummary, delayLabel, modeLabels, sceneActionLabels } from '@/components/scenes/sceneLabels'

const session = useSessionStore()
const sceneStore = useSceneStore()
const layoutStore = useLayoutStore()
const catalogStore = useCatalogStore()
const devices = useDeviceStore()
const { scenes, loading, error, sessions } = storeToRefs(sceneStore)
const rooms = computed(() => layoutStore.floors.flatMap(floor => floor.rooms))

const compact = useMediaQuery('(max-width: 1080px)')
const sections = [
  { id: 'scenes', label: '场景' },
  { id: 'environment', label: '环境温控' },
  { id: 'runs', label: '运行详情' },
] as const
const section = ref<typeof sections[number]['id']>('scenes')
const editing = ref<Scene | null>(null)
const editorOpen = ref(false)
const {
  notice, orderedScenes, awaitingConfirmation, confirmEmpty, requestRun, inProgress,
  selectedSceneId, selectedRun, lastRun, runLabel, runPill,
} = useSceneControls()

const kindLabels: Record<SceneKind, string> = {
  home: '回家',
  away: '离家',
  sleep: '睡眠',
  custom: '自定义',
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
  if (compact.value) {
    section.value = 'runs'
    window.scrollTo(0, 0)
  }
}

function sessionMode(session: { mode: 'cool' | 'heat' }): string {
  return modeLabels[session.mode] ?? session.mode
}

// 卡片左侧已经有动作类型名；摘要与它相同（如不带关机的“停止温控”）时不再重复显示。
function actionValue(action: SceneAction): string {
  const summary = actionSummary(action, rooms.value)
  return summary === sceneActionLabels[action.actionType] ? '' : summary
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
  <div class="app-page scenes" :class="'scenes--' + section">
    <header class="scenes__bar">
      <div v-if="compact" class="scenes__segments" role="group" aria-label="切换场景与环境">
        <AppButton v-for="entry in sections" :key="entry.id" size="sm"
          :variant="section === entry.id ? 'soft' : 'ghost'" :aria-pressed="section === entry.id"
          @click="section = entry.id">{{ entry.label }}</AppButton>
      </div>
      <span v-else class="hint">启用后的场景可在全景首页执行，动作覆盖整个家。</span>
      <AppButton aria-label="刷新" title="刷新" :size="compact ? 'icon' : 'sm'" variant="secondary" @click="sceneStore.load()">
        <AppIcon v-if="compact" name="reset" :size="18" /><template v-else>刷新</template>
      </AppButton>
      <AppButton v-if="session.admin && (!compact || section === 'scenes')" aria-label="新增场景" title="新增场景"
        :size="compact ? 'icon' : 'sm'" variant="primary" @click="openCreate">
        <AppIcon v-if="compact" name="plus" :size="20" /><template v-else>新增场景</template>
      </AppButton>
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
          @click="!compact && showRun(scene)"
        >
          <header class="scenes__card-head">
            <div>
              <h2>{{ scene.name }}</h2>
              <p class="hint">{{ kindLabels[scene.kind] }} · {{ scene.actions.length }} 个动作</p>
            </div>
            <label class="scenes__switch" @click.stop :title="scene.enabled ? '已启用' : '已停用'">
              <input v-if="session.admin" type="checkbox" :checked="scene.enabled" @click.stop @change="toggleEnabled(scene, $event)" />
              <span>{{ scene.enabled ? '启用' : '停用' }}</span>
            </label>
          </header>

          <ul class="scenes__actions">
            <li v-for="action in scene.actions" :key="action.position">
              <span>{{ sceneActionLabels[action.actionType] }}</span>
              <span class="hint">{{ locationLabel(layoutStore.floors, devices.devices[action.deviceId]) }} {{ action.deviceName ?? devices.devices[action.deviceId]?.name ?? '设备已移除' }}</span>
              <span v-if="actionValue(action)" class="scenes__action-value">{{ actionValue(action) }}</span>
              <span v-if="action.delayMs" class="pill">{{ delayLabel(action.delayMs) }}</span>
            </li>
            <li v-if="!scene.actions.length" class="hint">尚未配置动作。</li>
          </ul>

          <p v-if="scene.conditions.requireConfirmedEmpty || scene.conditions.requireAnyDeviceOnline" class="hint">
            条件：
            <template v-if="scene.conditions.requireConfirmedEmpty">所有房间确认无人 </template>
            <template v-if="scene.conditions.requireAnyDeviceOnline">至少一台设备在线</template>
          </p>

          <footer class="scenes__card-foot">
            <AppButton v-if="compact" size="sm" variant="ghost" :aria-label="scene.name + '运行详情'" @click.stop="showRun(scene)">
              {{ lastRun(scene) ? runLabel(lastRun(scene)) : '运行详情' }}<AppIcon name="next" :size="14" />
            </AppButton>
            <span v-else-if="lastRun(scene)" :class="runPill(lastRun(scene))">
              {{ runLabel(lastRun(scene)) }}
            </span>
            <span v-else class="hint">尚未运行</span>
            <div class="scenes__card-actions">
              <AppButton v-if="session.admin" size="sm" variant="ghost" @click.stop="openEdit(scene)">编辑</AppButton>
              <AppButton
                size="sm"
                variant="primary"
                :disabled="!scene.enabled || !scene.actions.length || inProgress(scene)"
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
        <section class="panel scenes__panel scenes__runs">
          <div class="panel__head">
            <h2 class="panel__title">运行详情</h2>
            <span v-if="selectedRun" class="hint">{{ formatTime(selectedRun.createdAt) }}</span>
          </div>
          <div class="scenes__panel-body">
            <select v-if="compact" v-model="selectedSceneId" aria-label="查看场景运行详情" class="select">
              <option :value="null">最近一次运行</option>
              <option v-for="entry in orderedScenes" :key="entry.id" :value="entry.id">{{ entry.name }}</option>
            </select>
            <RunTimeline :run="selectedRun" />
            <!-- 机器人指令一接受就算步骤成功，机器人还在首页继续扫：入口不只在运行中显示。 -->
            <p v-if="selectedRun" class="scenes__watch">
              <RouterLink class="scenes__watch-link" :to="{ name: 'home' }">到全景首页观看</RouterLink>
            </p>
          </div>
        </section>

        <section class="panel scenes__panel">
          <div class="panel__head">
            <h2 class="panel__title">房间环境</h2>
            <span class="hint">{{ rooms.length }} 个房间</span>
          </div>
          <div class="scenes__panel-body scenes__environment">
            <RoomEnvironment />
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

    <ConfirmEmpty v-if="awaitingConfirmation" :scene="awaitingConfirmation"
      @close="awaitingConfirmation = null" @confirm="confirmEmpty" />

    <SceneEditor
      v-if="editorOpen"
      :scene="editing"
      @close="editorOpen = false"
      @saved="onSaved"
    />
  </div>
</template>

<style scoped lang="scss" src="./ScenesPage.scss"></style>
