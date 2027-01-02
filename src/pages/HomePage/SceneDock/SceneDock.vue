<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppIcon from '@/components/ui/AppIcon/AppIcon.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import ConfirmEmpty from '@/components/scenes/ConfirmEmpty.vue'
import RunTimeline from '@/components/scenes/RunTimeline/RunTimeline.vue'
import { useSceneControls } from '@/components/scenes/useSceneControls'
import { actionSummary, delayLabel } from '@/components/scenes/sceneLabels'
import { useSceneStore } from '@/stores/scenes'
import { useLayoutStore } from '@/stores/layout'
import { useDeviceStore } from '@/stores/devices'
import { useSessionStore } from '@/stores/session'
import { locationLabel } from '@/utils/panorama'
import type { Scene } from '@/types/scene'

const scenes = useSceneStore()
const layout = useLayoutStore()
const devices = useDeviceStore()
const session = useSessionStore()
const {
  notice, orderedScenes, awaitingConfirmation, confirmEmpty, requestRun, inProgress,
  selectedSceneId, selectedRun, resultId, lastRun, runLabel,
} = useSceneControls()
const active = computed(() => orderedScenes.value.filter(s => s.enabled))
const quick = computed(() => active.value.filter(s => s.actions.length).slice(0, 3))
const icons = { home: 'homecoming', away: 'away', sleep: 'sleep', custom: 'scene' } as const
const panel = ref<'all' | 'details' | null>(null)
const selected = computed(() => scenes.scenes.find(s => s.id === selectedSceneId.value))
const run = computed(() => resultId.value ? scenes.runs[resultId.value] : selectedRun.value)
const message = computed(() => {
  const scene = selected.value
  if (notice.value) return notice.value
  if (scenes.error) return '暂时无法更新场景'
  if (!scene) return ''
  if (inProgress(scene)) {
    const step = run.value?.steps.find(s => s.status === 'running')
    const delay = delayLabel(step?.details.delayMs)
    if (step && delay) return `${scene.name} · 第 ${step.position + 1} 步 · ${delay}`
    return scene.name + ' · 执行中'
  }
  return run.value ? scene.name + ' · ' + runLabel(run.value) : ''
})
function details(scene: Scene) {
  selectedSceneId.value = scene.id
  resultId.value = null
  notice.value = ''
  panel.value = 'details'
}
function dismiss() {
  selectedSceneId.value = null
  notice.value = ''
}
function trigger(scene: Scene) {
  panel.value = null
  requestRun(scene)
}
onMounted(() => { void scenes.load() })
</script>

<template>
  <section class="dock" aria-label="全屋场景">
    <div v-if="message" class="dock__status" role="status">
      <span>{{ message }}</span>
      <AppButton v-if="scenes.error" size="sm" variant="soft" @click="scenes.load()">重试</AppButton>
      <AppButton v-else-if="selected && !notice" size="sm" variant="soft" @click="panel = 'details'">运行详情</AppButton>
      <AppButton v-if="!scenes.error" size="icon" variant="ghost" aria-label="收起提示" @click="dismiss">
        <AppIcon name="close" :size="16" />
      </AppButton>
    </div>
    <div class="dock__bar">
      <AppButton v-for="scene in quick" :key="scene.id" variant="ghost"
        :aria-label="'执行' + scene.name" :title="'全屋执行 · ' + scene.name"
        :disabled="inProgress(scene)" @click="trigger(scene)">
        <span :class="['dock__icon', 'dock__icon--' + scene.kind]">
          <AppIcon :name="icons[scene.kind]" :size="21" />
        </span>
        <span class="dock__label">
          <strong>{{ scene.name }}</strong>
          <small>{{ inProgress(scene) ? '执行中' : scene.actions.length + ' 个动作' }}</small>
        </span>
      </AppButton>
      <span v-if="quick.length" class="dock__rule"></span>
      <AppButton variant="ghost" class="dock__more" aria-label="全部场景" @click="panel = 'all'">
        <AppIcon name="more" /><span>全屋场景</span>
      </AppButton>
    </div>
  </section>
  <AppDialog v-if="panel === 'all'" title="全屋场景" @close="panel = null">
    <p class="hint">场景会在所有相关楼层执行，不受当前视角限制。</p>
    <p v-if="!active.length" class="empty">{{ scenes.loading ? '正在查找场景…' : '暂无启用的场景' }}</p>
    <article v-for="scene in active" :key="scene.id" class="scene-row">
      <div>
        <strong>{{ scene.name }}</strong>
        <p class="hint">{{ scene.actions.length ? scene.actions.length + ' 个动作' : '暂无可执行动作' }}
          {{ scene.conditions.requireConfirmedEmpty ? ' · 需确认无人' : '' }}</p>
      </div>
      <AppButton size="sm" variant="ghost" :aria-label="scene.name + '详情'" @click="details(scene)">详情</AppButton>
      <AppButton size="sm" variant="primary" :aria-label="'执行' + scene.name"
        :disabled="!scene.actions.length" :loading="inProgress(scene)" @click="trigger(scene)">执行</AppButton>
    </article>
    <template v-if="session.admin" #footer>
      <RouterLink :to="{ name: 'scenes' }">管理场景</RouterLink>
    </template>
  </AppDialog>
  <AppDialog v-if="panel === 'details' && selected" :title="selected.name" @close="panel = null">
    <p class="panel__title">场景动作</p>
    <p v-if="!selected.actions.length" class="empty">添加适用的设备或在场景与环境中配置动作。</p>
    <div v-for="action in selected.actions" :key="action.position" class="scene-row">
      <div>
        <strong>{{ action.deviceName ?? devices.devices[action.deviceId]?.name ?? '设备已移除' }}</strong>
        <p class="hint">{{ locationLabel(layout.floors, devices.devices[action.deviceId]) }}</p>
      </div>
      <span>
        {{ actionSummary(action, layout.floors.flatMap(floor => floor.rooms)) }}
        <small v-if="action.delayMs" class="hint">{{ delayLabel(action.delayMs) }}</small>
      </span>
    </div>
    <template v-if="lastRun(selected) || inProgress(selected)">
      <p class="panel__title scene-history">最近运行</p>
      <RunTimeline :run="run" />
    </template>
    <template #footer>
      <AppButton @click="panel = 'all'">全部场景</AppButton>
      <AppButton variant="primary" :loading="inProgress(selected)" :disabled="!selected.enabled || !selected.actions.length"
        @click="trigger(selected)">执行场景</AppButton>
    </template>
  </AppDialog>
  <ConfirmEmpty v-if="awaitingConfirmation" :scene="awaitingConfirmation"
    @close="awaitingConfirmation = null" @confirm="confirmEmpty" />
</template>

<style scoped lang="scss" src="./SceneDock.scss"></style>
