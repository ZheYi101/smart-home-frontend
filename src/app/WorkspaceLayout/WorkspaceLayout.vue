<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { checkBackend } from '@/services/system/health'

const navigation = [
  { name: 'plan', label: '户型' },
  { name: 'items', label: '物品' },
  { name: 'devices', label: '设备' },
  { name: 'scenes', label: '场景' },
]
const backendStatus = ref<'pending' | 'ready' | 'unavailable'>('pending')
const labels = { pending: '检查后端', ready: '后端已连接', unavailable: '后端连接失败' }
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
onMounted(refreshStatus)
onUnmounted(() => request?.abort())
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
        <button class="workspace__connection" type="button" @click="refreshStatus">
          <span :class="['workspace__dot', backendStatus]" aria-hidden="true"></span>
          <span role="status">{{ labels[backendStatus] }}</span>
        </button>
        <RouterLink to="/login">账户</RouterLink>
      </div>
    </header>
    <main class="workspace__main">
      <RouterView />
    </main>
  </div>
</template>

<style scoped lang="scss" src="./WorkspaceLayout.scss"></style>
