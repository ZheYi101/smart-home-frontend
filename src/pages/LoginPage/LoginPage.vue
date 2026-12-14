<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import { signOut, submitAccount } from '@/services/account'
import { useLayoutStore } from '@/stores/layout'
import { useSessionStore } from '@/stores/session'

const router = useRouter()
const session = useSessionStore()
const layout = useLayoutStore()
const username = ref('')
const password = ref('')
const confirmation = ref('')
const working = ref(false)
const warning = ref('')
const message = ref('')
const confirmExit = ref(false)
const creating = computed(() => session.setup || !!session.user)
const label = computed(() => session.user ? '添加家庭成员' : session.setup ? '创建管理员' : '登录')

async function submit() {
  warning.value = ''
  message.value = ''
  if (creating.value && password.value !== confirmation.value) {
    warning.value = '两次输入的密码不一致。'
    return
  }
  working.value = true
  try {
    if (session.user) {
      const member = await submitAccount('members', username.value, password.value)
      message.value = `已添加成员 ${member.username}，可用新账号登录。`
      username.value = ''
    } else {
      await session.authenticate(username.value, password.value)
      if (session.user && !layout.dirty) await router.replace({ name: 'home' })
    }
    password.value = ''
    confirmation.value = ''
  } catch (cause) {
    warning.value = cause instanceof Error ? cause.message : '操作失败，请重试。'
  } finally {
    working.value = false
  }
}

async function exit() {
  working.value = true
  try {
    await signOut()
    layout.dirty = false
    location.replace('/')
  } catch {
    confirmExit.value = false
    warning.value = '退出未完成，请检查连接后重试。'
  } finally {
    working.value = false
  }
}
</script>

<template>
  <main class="account" :class="{ 'account--start': !session.user }">
    <section class="account__panel panel" aria-labelledby="account-title">
      <svg v-if="!session.user" class="account__mark" viewBox="0 0 48 48" aria-hidden="true">
        <path d="M5 22 24 6l19 16v18H5zM18 40V25h12v15" />
        <path d="M21 17q3-3 6 0" />
      </svg>
      <h1 id="account-title">{{ session.user ? session.user.username : '智能家居' }}</h1>
      <template v-if="session.user">
        <div class="account__identity">
          <span class="pill">{{ session.admin ? '家庭管理员' : '家庭成员' }}</span>
          <AppButton size="sm" :disabled="layout.saving" @click="layout.dirty ? confirmExit = true : exit()">退出登录</AppButton>
        </div>
        <p class="hint">{{ layout.home ? layout.home.name + ' · ' + layout.floors.length + ' 层' : '我的家' }}。所有成员共用这套房屋、设备和场景。</p>
        <p v-if="!session.admin" class="hint">可以查看户型、控制设备、查询历史和执行场景。</p>
      </template>
      <p v-else class="hint">{{ session.setup ? '首次使用，请创建家庭管理员账户。' : '登录后查看户型、控制设备或执行场景。' }}</p>
      <form v-if="session.admin || !session.user" class="account__fields" @submit.prevent="submit">
        <h2 v-if="session.user" class="panel__title">添加家庭成员</h2>
        <label class="field">用户名
          <input v-model.trim="username" class="input" name="username" autocomplete="username" required minlength="2" maxlength="40" placeholder="2 至 40 个字符" />
        </label>
        <label class="field">密码
          <input v-model="password" class="input" name="password" type="password" required :minlength="creating ? 10 : 1" maxlength="256" :autocomplete="creating ? 'new-password' : 'current-password'" :placeholder="creating ? '至少 10 个字符' : '请输入密码'" />
        </label>
        <label v-if="creating" class="field">确认密码
          <input v-model="confirmation" class="input" name="confirmation" type="password" required autocomplete="new-password" />
        </label>
        <AppButton type="submit" variant="primary" :loading="working">{{ label }}</AppButton>
      </form>
      <p v-if="warning || session.error" class="notice notice--error" role="alert">{{ warning || session.error }}</p>
      <AppButton v-if="session.error && !session.user" variant="ghost" @click="session.check()">重新连接</AppButton>
      <p v-if="message" class="notice" role="status">{{ message }}</p>
      <RouterLink v-if="session.user" to="/">返回全景首页</RouterLink>
    </section>
    <AppDialog v-if="confirmExit" title="退出登录会放弃未保存的户型" size="compact" :busy="working" @close="confirmExit = false">
      <p>可先回到户型页保存，再退出登录。</p>
      <template #footer>
        <AppButton @click="confirmExit = false">取消</AppButton>
        <AppButton variant="danger" :loading="working" @click="exit">放弃改动并退出</AppButton>
      </template>
    </AppDialog>
  </main>
</template>

<style scoped lang="scss" src="./LoginPage.scss"></style>
