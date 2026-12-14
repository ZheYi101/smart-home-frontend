<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import LoginPage from '@/pages/LoginPage/LoginPage.vue'
import { useSessionStore } from '@/stores/session'

const session = useSessionStore()
onMounted(() => {
  window.addEventListener('session-expired', session.expire)
  void session.check()
})
onUnmounted(() => window.removeEventListener('session-expired', session.expire))
</script>

<template>
  <p v-if="session.loading" class="empty" role="status">正在读取家庭账户…</p>
  <LoginPage v-else-if="!session.user" />
  <RouterView v-else />
</template>
