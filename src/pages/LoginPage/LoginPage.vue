<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import VisionSettings from '@/components/layout/VisionSettings/VisionSettings.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import AppIcon from '@/components/ui/AppIcon/AppIcon.vue'
import { signOut } from '@/services/account'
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
const confirmExit = ref(false)
const settings = ref(false)
const configured = ref(false)
// 登录页可能在异步路由就绪前挂载，退出并注册时按实际 URL 初始化。
const registering = ref(new URLSearchParams(location.search).get('register') === '1')
const creating = computed(() => session.setup || registering.value)
const label = computed(() => creating.value ? '创建账号' : '登录')

function switchMode(register: boolean) {
  registering.value = register
  password.value = ''
  confirmation.value = ''
  warning.value = ''
}

async function submit() {
  if (working.value) return
  warning.value = ''
  if (creating.value && password.value !== confirmation.value) {
    warning.value = '两次输入的密码不一致。'
    return
  }
  working.value = true
  const create = creating.value
  try {
    await session.authenticate(username.value, password.value, create)
    if (session.user && !layout.dirty) await router.replace({ name: create ? 'plan' : 'home' })
    password.value = ''
    confirmation.value = ''
  } catch (cause) {
    warning.value = cause instanceof Error ? cause.message : '操作失败，请重试。'
  } finally {
    working.value = false
  }
}

const nextRegister = ref(false)
function requestExit(register: boolean) {
  nextRegister.value = register
  if (layout.dirty) confirmExit.value = true
  else void exit()
}
async function exit() {
  working.value = true
  try {
    await signOut()
    session.notifyTabs()
    layout.dirty = false
    location.replace(nextRegister.value ? '/?register=1' : '/')
  } catch {
    confirmExit.value = false
    warning.value = '退出未完成，请检查连接后重试。'
  } finally {
    working.value = false
  }
}
</script>

<template>
  <div class="account" :class="{ 'account--start': !session.user }">
    <section class="account__panel panel" aria-labelledby="account-title">
      <header class="account__header">
        <span class="account__mark"><AppIcon :name="session.user ? 'person' : 'home'" :size="24" /></span>
        <div>
          <h1 id="account-title">{{ session.user?.username ?? '智能家居' }}</h1>
          <p v-if="session.user" class="hint">{{ layout.home ? layout.home.name + ' · ' + layout.floors.length + ' 层' : '还未创建住宅' }}</p>
        </div>
      </header>
      <template v-if="session.user">
        <AppButton variant="soft" @click="router.push({ name: layout.home ? 'home' : 'plan' })">
          {{ layout.home ? '返回全景首页' : '创建我的户型' }}
        </AppButton>
        <AppButton @click="settings = true"><AppIcon name="camera" :size="18" />AI 识图设置</AppButton>
        <p v-if="configured" class="hint" role="status">设置已保存，进入户型设计即可使用拍照画房。</p>
        <div class="account__other">
          <h2 class="panel__title">想从空白开始？</h2>
          <p class="hint">每个账号拥有一套住宅。用新账号画另一套，当前账号已保存的户型和设备都会保留。</p>
          <AppButton :disabled="working || layout.saving" @click="requestExit(true)">退出并注册新账号</AppButton>
        </div>
        <AppButton variant="ghost" :disabled="layout.saving || working" @click="requestExit(false)">退出登录</AppButton>
      </template>
      <template v-else>
        <div v-if="!session.setup" class="account__modes" role="group" aria-label="账号操作">
          <AppButton :variant="creating ? 'ghost' : 'secondary'" :aria-pressed="!creating" :disabled="working" @click="switchMode(false)">登录</AppButton>
          <AppButton :variant="creating ? 'secondary' : 'ghost'" :aria-pressed="creating" :disabled="working" @click="switchMode(true)">注册新账号</AppButton>
        </div>
        <p class="hint">{{ session.setup ? '请在本机创建首个账号。如有旧版户型，将保留在此账号下。' : creating ? '新账号有独立的住宅，从一张空白图开始。' : '登录后查看全景、设计户型和控制设备。' }}</p>
        <form class="account__fields" @submit.prevent="submit">
          <label class="field">用户名
            <input v-model.trim="username" class="input" name="username" autocomplete="username" required minlength="2" maxlength="40" placeholder="2 至 40 个字符" />
          </label>
          <label class="field">密码
            <input v-model="password" class="input" name="password" type="password" required :minlength="creating ? 10 : 1" maxlength="256" :autocomplete="creating ? 'new-password' : 'current-password'" :placeholder="creating ? '至少 10 个字符' : '请输入密码'" />
          </label>
          <label v-if="creating" class="field">确认密码
            <input v-model="confirmation" class="input" name="confirmation" type="password" required autocomplete="new-password" placeholder="再次输入密码" />
          </label>
          <AppButton type="submit" variant="primary" :loading="working">{{ label }}</AppButton>
        </form>
      </template>
      <p v-if="warning || session.error" class="notice notice--error" role="alert">{{ warning || session.error }}</p>
      <AppButton v-if="session.error && !session.user" variant="ghost" @click="session.check()">重新连接</AppButton>
    </section>
    <VisionSettings v-if="settings" @close="settings = false" @saved="settings = false; configured = true" />
    <AppDialog v-if="confirmExit" title="退出登录会放弃未保存的户型" size="compact" :busy="working" @close="confirmExit = false">
      <p>可先回到户型页保存，再退出登录。</p>
      <template #footer>
        <AppButton @click="confirmExit = false">取消</AppButton>
        <AppButton variant="danger" :loading="working" @click="exit">放弃改动并退出</AppButton>
      </template>
    </AppDialog>
  </div>
</template>

<style scoped lang="scss" src="./LoginPage.scss"></style>
