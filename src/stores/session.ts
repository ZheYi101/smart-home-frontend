import { computed, onScopeDispose, ref } from 'vue'
import { defineStore } from 'pinia'
import { currentAccount, submitAccount, type Account } from '@/services/account'
import { clearVisionKey } from '@/services/vision'
import { bindAccount, HttpError } from '@/services/http/client'

export const useSessionStore = defineStore('session', () => {
  const user = ref<Account | null>(null)
  const admin = computed(() => user.value?.role === 'admin')
  const loading = ref(true)
  const setup = ref(false)
  const error = ref('')
  let previousId: string | undefined
  let sequence = 0
  const tabs = typeof document === 'undefined' || typeof BroadcastChannel === 'undefined'
    ? null : new BroadcastChannel('home-account')
  onScopeDispose(() => tabs?.close())

  function notifyTabs() { tabs?.postMessage('changed') }
  if (tabs) tabs.onmessage = () => { void check() }

  function accept(account: Account) {
    if ((user.value?.id ?? previousId ?? account.id) !== account.id) {
      // 先卸载工作区，旧草稿和请求不能流入另一个账号。
      clearVisionKey()
      user.value = null
      location.replace('/')
      return
    }
    bindAccount(account.id)
    user.value = account
    setup.value = false
    error.value = ''
  }

  function expire() {
    ++sequence
    clearVisionKey()
    if (user.value) previousId = user.value.id
    user.value = null
    loading.value = false
    error.value = '会话已失效，请重新登录。'
  }

  async function check() {
    const attempt = ++sequence
    error.value = ''
    try {
      const account = await currentAccount()
      if (attempt === sequence) accept(account)
    } catch (e) {
      if (attempt !== sequence) return
      if (e instanceof HttpError && e.status === 401) {
        setup.value = e.code === 'SETUP_REQUIRED'
        if (user.value) expire()
      } else {
        error.value = '暂时无法读取账户，请检查网络后重试。'
      }
    } finally {
      loading.value = false
    }
  }

  async function authenticate(username: string, password: string, register = false) {
    const mode = setup.value ? 'setup' : register ? 'register' : 'login'
    const account = await submitAccount(mode, username, password)
    ++sequence
    accept(account)
    notifyTabs()
  }

  return { notifyTabs, user, admin, setup, error, loading, check, expire, authenticate }
})
