<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import { checkBackend } from '@/services/system/health'
import { useCatalogStore } from '@/stores/catalog'
import LayoutConflict from '@/components/layout/LayoutConflict/LayoutConflict.vue'
import { useLayoutStore } from '@/stores/layout'
import { useSceneStore } from '@/stores/scenes'
import { useSessionStore } from '@/stores/session'
import { useDeviceStore } from '@/stores/devices'

const navigation = [
  { name: 'plan', label: '户型' },
  { name: 'items', label: '空间清单' },
  { name: 'catalog', label: '模板' },
  { name: 'devices', label: '设备' },
  { name: 'scenes', label: '场景' },
]
const backendStatus = ref<'pending' | 'ready' | 'unavailable'>('pending')
const labels = { pending: '检查后端', ready: '后端已连接', unavailable: '后端连接失败' }
const session = useSessionStore()
const layout = useLayoutStore()
const scenes = useSceneStore()
const deviceStore = useDeviceStore()
const catalogStore = useCatalogStore()
const { connection: realtimeConnection } = storeToRefs(deviceStore)
const realtimeClass = computed(() => {
  if (realtimeConnection.value === 'open') return 'ready'
  if (realtimeConnection.value === 'connecting') return 'pending'
  return 'unavailable'
})
const realtimeLabel = computed(() => {
  if (realtimeConnection.value === 'open') return '实时已连接'
  if (realtimeConnection.value === 'connecting') return '实时连接中'
  return '实时未连接'
})
let request: AbortController | undefined

async function refreshStatus() {
  request?.abort()
  const current = new AbortController()
  request = current
  backendStatus.value = 'pending'
  try {
    await checkBackend(current.signal)
    if (!current.signal.aborted) backendStatus.value = 'ready'
  } catch {
    if (!current.signal.aborted) backendStatus.value = 'unavailable'
  }
}
function warnUnsaved(event: BeforeUnloadEvent) {
  if (!layout.dirty && !layout.saving) return
  event.preventDefault()
  event.returnValue = true
}

const unsubscribe = deviceStore.subscribe(event => {
  if (event.type !== 'workspace.changed') return
  const { scope } = event.data
  if (scope === 'layout') void layout.syncHome()
  if (scope === 'catalog') void catalogStore.load(true)
  if (scope !== 'scenes') void deviceStore.load()
  if (scenes.loaded || scenes.loading) void scenes.load()
})

watch(realtimeConnection, state => {
  // HTTP 与实时推送可能独立掉线。断开时复查，恢复后也刷新上一次失败的健康状态。
  if (state === 'closed' || (state === 'open' && backendStatus.value !== 'ready')) void refreshStatus()
  if (state !== 'open') return
  void session.check()
  void layout.syncHome()
  void catalogStore.load(true)
  if (scenes.loaded || scenes.loading) void scenes.load()
})

onMounted(() => {
  window.addEventListener('beforeunload', warnUnsaved)
  void refreshStatus()
  deviceStore.connect()
  void deviceStore.load()
  void catalogStore.load()
})
onUnmounted(() => {
  window.removeEventListener('beforeunload', warnUnsaved)
  request?.abort()
  unsubscribe()
  scenes.dispose()
  deviceStore.disconnect()
})
</script>

<template>
  <div class="workspace">
    <header class="workspace__bar">
      <RouterLink to="/plan" class="workspace__brand">
        <span class="workspace__mark" aria-hidden="true"></span>
        智能家居
      </RouterLink>
      <nav aria-label="工作区">
        <RouterLink v-for="link in navigation" :key="link.name" :to="{ name: link.name }">
          {{ link.label }}
        </RouterLink>
      </nav>
      <div class="workspace__end">
        <span class="workspace__realtime">
          <span :class="['workspace__dot', realtimeClass]" aria-hidden="true"></span>
          <span role="status">{{ realtimeLabel }}</span>
        </span>
        <AppButton class="workspace__connection" size="sm" @click="refreshStatus">
          <span :class="['workspace__dot', backendStatus]" aria-hidden="true"></span>
          <span role="status">{{ labels[backendStatus] }}</span>
        </AppButton>
        <RouterLink to="/login" class="workspace__account">{{ session.admin ? '管理员' : '成员' }}账户</RouterLink>
      </div>
    </header>
    <main class="workspace__main">
      <RouterView />
    </main>
    <LayoutConflict v-if="layout.conflict" />
  </div>
</template>

<style scoped lang="scss" src="./WorkspaceLayout.scss"></style>
