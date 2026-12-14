<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useRoute, useRouter } from 'vue-router'
import AppIcon from '@/components/ui/AppIcon/AppIcon.vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import HouseSetup from '@/pages/PlanPage/HouseSetup/HouseSetup.vue'
import { useCatalogStore } from '@/stores/catalog'
import LayoutConflict from '@/components/layout/LayoutConflict/LayoutConflict.vue'
import { useLayoutStore } from '@/stores/layout'
import { useSceneStore } from '@/stores/scenes'
import { useSessionStore } from '@/stores/session'
import { useDeviceStore } from '@/stores/devices'

const router = useRouter()
const route = useRoute()
const session = useSessionStore()
const layout = useLayoutStore()
const scenes = useSceneStore()
const deviceStore = useDeviceStore()
const catalogStore = useCatalogStore()
const { connection: realtimeConnection } = storeToRefs(deviceStore)
const managing = computed(() => route.path.startsWith('/manage'))
const blocked = computed(() => route.meta.admin && !session.admin)
const navigation = [
  { name: 'items', label: '物品与设备', icon: 'device' },
  { name: 'plan', label: '户型设计', icon: 'plan', admin: true },
  { name: 'catalog', label: '模板库', icon: 'box', admin: true },
  { name: 'scenes', label: '场景与环境', icon: 'scene' },
] as const
const delayed = ref(false)
let delayTimer: number | undefined
watch(blocked, value => { if (value) void router.replace({ name: 'home' }) }, { immediate: true })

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

watch(() => layout.dirty, changed => {
  if (!changed && layout.floor && layout.home && layout.floor.homeRevision < layout.home.revision) void layout.syncHome()
})
watch(realtimeConnection, state => {
  if (state !== 'open') {
    delayTimer ??= window.setTimeout(() => { delayed.value = true }, 4000)
    return
  }
  window.clearTimeout(delayTimer)
  delayTimer = undefined
  delayed.value = false
  void session.check()
  void layout.syncHome()
  void catalogStore.load(true)
  if (scenes.loaded || scenes.loading) void scenes.load()
})

onMounted(() => {
  window.addEventListener('beforeunload', warnUnsaved)
  void layout.initialize()
  deviceStore.connect()
  void deviceStore.load()
  void catalogStore.load()
})
onUnmounted(() => {
  window.removeEventListener('beforeunload', warnUnsaved)
  window.clearTimeout(delayTimer)
  unsubscribe()
  scenes.dispose()
  deviceStore.disconnect()
})
</script>

<template>
  <div :class="['workspace', { 'workspace--manage': managing }]">
    <header class="workspace__bar">
      <RouterLink to="/" class="workspace__brand" :title="layout.home?.name || '我的家'">
        <span class="workspace__mark"><AppIcon name="home" :size="21" /></span>
        <strong>{{ layout.home?.name || '我的家' }}</strong>
      </RouterLink>
      <nav class="workspace__primary" aria-label="主导航">
        <RouterLink to="/" :class="{ active: route.name === 'home' }">
          <AppIcon name="panorama" :size="18" />全景首页
        </RouterLink>
        <RouterLink :to="{ name: layout.home || !session.admin ? 'items' : 'plan' }" :class="{ active: managing }">
          <AppIcon name="manage" :size="18" />{{ session.admin ? '家庭管理' : '家庭概览' }}
        </RouterLink>
      </nav>
      <RouterLink to="/account" class="workspace__account" aria-label="家庭账户" :title="session.user?.username">
        <AppIcon name="person" :size="18" /><span>{{ session.user?.username }}</span>
      </RouterLink>
    </header>
    <nav v-if="managing" class="workspace__sub" aria-label="家居配置">
      <template v-for="link in navigation" :key="link.name">
        <RouterLink v-if="session.admin || !('admin' in link)" :to="{ name: link.name }">
          <AppIcon :name="link.icon" :size="16" />{{ link.label }}
          <span v-if="link.name === 'plan' && layout.dirty" class="workspace__unsaved" aria-label="有未保存的布局"></span>
        </RouterLink>
      </template>
    </nav>
    <p v-if="delayed" class="workspace__delayed" role="status">状态更新有延迟，网络恢复后会自动刷新。</p>
    <main class="workspace__main">
      <template v-if="!blocked">
        <RouterView v-if="route.name === 'login' || layout.home || route.name === 'home'" />
        <HouseSetup v-else-if="(layout.status === 'empty' || layout.provisioning) && session.admin" />
        <div v-else-if="layout.status === 'error' || layout.status === 'empty'" class="empty">
          <p>{{ layout.error || '请等待家庭管理员设置房屋。' }}</p>
          <AppButton size="sm" @click="layout.initialize(true)">重新查看</AppButton>
        </div>
        <p v-else role="status" class="empty">正在打开我的家…</p>
      </template>
    </main>
    <LayoutConflict v-if="layout.conflict" />
  </div>
</template>

<style scoped lang="scss" src="./WorkspaceLayout.scss"></style>
