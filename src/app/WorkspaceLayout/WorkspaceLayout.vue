<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useRoute, useRouter } from 'vue-router'
import AppIcon from '@/components/ui/AppIcon/AppIcon.vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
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
const menuOpen = ref(false)
const blocked = computed(() => route.meta.admin && !session.admin)
const navigation = [
  { name: 'home', label: '全景首页', icon: 'panorama' },
  { name: 'plan', label: '户型设计', icon: 'plan', admin: true },
  { name: 'items', label: '物品与设备', icon: 'device' },
  { name: 'catalog', label: '模板库', icon: 'box', admin: true },
  { name: 'scenes', label: '场景与环境', icon: 'scene' },
] as const
const links = computed(() => navigation.filter(link => session.admin || !('admin' in link)))
const activeTitle = computed(() => links.value.find(link => link.name === route.name)?.label ?? '账号设置')
const initial = computed(() => Array.from(session.user?.username ?? '')[0]?.toUpperCase())
watch(() => route.name, () => { menuOpen.value = false })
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
  <div class="workspace">
    <header class="workspace__bar">
      <RouterLink to="/" class="workspace__brand" :title="layout.home?.name || '我的家'">
        <span class="workspace__mark"><AppIcon name="home" :size="20" /></span>
        <strong>{{ layout.home?.name || '我的家' }}</strong>
      </RouterLink>
      <nav class="workspace__primary" aria-label="主导航">
        <RouterLink v-for="link in links" :key="link.name" :to="{ name: link.name }">
          <AppIcon :name="link.icon" :size="17" />{{ link.label }}
          <span v-if="link.name === 'plan' && layout.dirty" class="workspace__unsaved" aria-label="有未保存的布局"></span>
        </RouterLink>
      </nav>
      <AppButton class="workspace__menu" size="sm" variant="ghost" aria-haspopup="dialog" :aria-expanded="menuOpen"
        @click="menuOpen = true">{{ activeTitle }}<AppIcon name="expand" :size="16" /></AppButton>
      <RouterLink to="/account" class="workspace__account" aria-label="账号设置" :title="session.user?.username">
        <span class="workspace__avatar">{{ initial }}</span>
        <span class="workspace__username">{{ session.user?.username }}</span>
      </RouterLink>
    </header>
    <AppDialog v-if="menuOpen" title="切换页面" size="compact" @close="menuOpen = false">
      <nav class="workspace__mobile" aria-label="主导航">
        <RouterLink v-for="link in links" :key="link.name" :to="{ name: link.name }" @click="menuOpen = false">
          <AppIcon :name="link.icon" :size="18" />{{ link.label }}
          <span v-if="link.name === 'plan' && layout.dirty">有未保存改动</span>
        </RouterLink>
      </nav>
    </AppDialog>
    <p v-if="delayed" class="workspace__delayed" role="status">状态更新有延迟，网络恢复后会自动刷新。</p>
    <main class="workspace__main">
      <template v-if="!blocked">
        <RouterView v-if="route.name === 'login' || layout.home || route.name === 'home'" />
        <HouseSetup v-else-if="(layout.status === 'empty' || layout.provisioning) && session.admin" />
        <div v-else-if="layout.status === 'error' || layout.status === 'empty'" class="empty">
          <p>{{ layout.error || '还没有可用的住宅。' }}</p>
          <AppButton size="sm" @click="layout.initialize(true)">重新查看</AppButton>
        </div>
        <p v-else role="status" class="empty">正在打开我的家…</p>
      </template>
    </main>
    <LayoutConflict v-if="layout.conflict" />
  </div>
</template>

<style scoped lang="scss" src="./WorkspaceLayout.scss"></style>
