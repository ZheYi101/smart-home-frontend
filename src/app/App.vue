<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import LoginPage from '@/pages/LoginPage/LoginPage.vue'
import { useSessionStore } from '@/stores/session'

const session = useSessionStore()
function verifySession() {
  if (!document.hidden && session.user) void session.check()
}
onMounted(() => {
  document.addEventListener('visibilitychange', verifySession)
  window.addEventListener('session-expired', session.expire)
  void session.check()
})
onUnmounted(() => {
  document.removeEventListener('visibilitychange', verifySession)
  window.removeEventListener('session-expired', session.expire)
})
</script>

<template>
  <p v-if="session.loading" class="empty" role="status">正在读取账号…</p>
  <LoginPage v-else-if="!session.user" />
  <RouterView v-else />
</template>
