import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { currentAccount, submitAccount, type Account } from '@/services/account'
import { HttpError } from '@/services/http/client'

export const useSessionStore = defineStore('session', () => {
  const user = ref<Account | null>(null)
  const admin = computed(() => user.value?.role === 'admin')
  const loading = ref(true)
  const setup = ref(false)
  const error = ref('')
  let previousId: string | undefined

  function expire() {
    if (user.value) previousId = user.value.id
    user.value = null
    loading.value = false
    error.value = '会话已失效，请重新登录。'
  }

  async function check() {
    error.value = ''
    try {
      const account = await currentAccount()
      if ((user.value?.id ?? previousId ?? account.id) !== account.id) {
        location.reload()
        return
      }
      user.value = account
    } catch (e) {
      if (e instanceof HttpError && e.status === 401) {
        setup.value = e.code === 'SETUP_REQUIRED'
        if (user.value) expire()
      } else {
        error.value = '无法读取账号，请检查后端是否已启动并支持登录。'
      }
    } finally {
      loading.value = false
    }
  }

  async function authenticate(username: string, password: string) {
    const account = await submitAccount(setup.value ? 'setup' : 'login', username, password)
    if (previousId && previousId !== account.id) {
      location.replace('/plan')
      return
    }
    user.value = account
    setup.value = false
    error.value = ''
  }

  return { user, admin, setup, error, loading, check, expire, authenticate }
})
