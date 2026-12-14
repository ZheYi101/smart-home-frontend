import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useSceneStore } from '@/stores/scenes'
import type { Scene, SceneKind, SceneRun } from '@/types/scene'

export function useSceneControls() {
  const sceneStore = useSceneStore()
  const { scenes, running } = storeToRefs(sceneStore)
  const resultId = ref<string | null>(null)
  const notice = ref('')
  const selectedSceneId = ref<string | null>(null)
  const awaitingConfirmation = ref<Scene | null>(null)
  const selectedRun = computed(() => selectedSceneId.value
    ? sceneStore.latestRunFor(selectedSceneId.value)
    : Object.values(sceneStore.runs).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null)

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

  function requestRun(scene: Scene) {
    if (!scene.enabled || !scene.actions.length || inProgress(scene)) return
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
    if (!choice || !current || current.updatedAt !== choice.updatedAt || !current.enabled
      || !current.actions.length || inProgress(current) || JSON.stringify(current.actions) !== JSON.stringify(choice.actions)) {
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
    resultId.value = null
    selectedSceneId.value = scene.id
    try {
      const result = await sceneStore.execute(scene.id, context)
      if (selectedSceneId.value === scene.id) resultId.value = result.id
    } catch (cause) {
      if (selectedSceneId.value === scene.id) notice.value = cause instanceof Error ? cause.message : '执行失败'
    }
  }

  return {
    notice, orderedScenes, awaitingConfirmation, confirmEmpty, requestRun, inProgress,
    selectedSceneId, selectedRun, resultId, lastRun, runLabel, runPill,
  }
}
