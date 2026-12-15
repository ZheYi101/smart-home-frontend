<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import { clearVisionKey, hasKey, listProviders, readPreferences, savePreferences, serviceAddress } from '@/services/vision'
import type { Provider } from '@/types/vision'

const emit = defineEmits<{ close: []; saved: [] }>()
const options = ref<Provider[]>([])
const pref = reactive(readPreferences())
const key = ref('')
const loading = ref(true)
const error = ref('')
const cleared = ref(false)
const provider = computed(() => options.value.find(p => p.baseUrl === pref.baseUrl))
const needsWorkspace = computed(() => pref.baseUrl.includes('{workspace}'))
const remembered = computed(() => !cleared.value && hasKey(pref))
const address = computed(() => serviceAddress(pref))
const canSave = computed(() => provider.value && (!needsWorkspace.value || /^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}$/.test(pref.workspace)) &&
  pref.model.trim() && (!provider.value.requiresKey || remembered.value || key.value.trim()))

function changeProvider() {
  key.value = ''
  pref.model = provider.value?.model ?? ''
  pref.workspace = ''
  error.value = ''
}

async function load() {
  error.value = ''
  loading.value = true
  try {
    options.value = await listProviders()
    if (!provider.value && options.value.length) {
      pref.baseUrl = options.value[0].baseUrl
      changeProvider()
    }
  } catch {
    error.value = '暂时无法读取识图服务，请重试。'
  } finally { loading.value = false }
}
function save() {
  if (!canSave.value) return
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_./:+-]{0,119}$/.test(pref.model.trim())) {
    error.value = '模型名称格式不正确，请输入服务商提供的模型 ID。'
    return
  }
  if (key.value.trim() && !/^[!-~]+$/.test(key.value.trim())) {
    error.value = '请检查 API Key 是否含有空格或无效字符。'
    return
  }
  savePreferences({ ...pref, model: pref.model.trim() }, key.value)
  key.value = ''
  emit('saved')
}
function forget() {
  clearVisionKey()
  cleared.value = true
  key.value = ''
}
onMounted(load)
</script>

<template>
  <AppDialog title="AI 识图设置" @close="emit('close')">
    <p v-if="loading" class="hint" role="status">正在读取服务…</p>
    <form v-else-if="provider" id="vision-config" class="vision-settings" @submit.prevent="save">
      <label class="field">识图服务
        <select v-model="pref.baseUrl" class="select" @change="changeProvider">
          <option v-for="option in options" :key="option.baseUrl" :value="option.baseUrl">{{ option.name }}</option>
        </select>
      </label>
      <label v-if="needsWorkspace" class="field">业务空间 ID
        <input v-model.trim="pref.workspace" class="input" required maxlength="63" pattern="[a-zA-Z0-9][a-zA-Z0-9\-]{0,62}" placeholder="百炼控制台中的业务空间 ID" @input="key = ''" />
      </label>
      <p class="hint vision-settings__url">{{ needsWorkspace && !pref.workspace ? pref.baseUrl : address }}/chat/completions</p>
      <label class="field">视觉模型
        <input v-model.trim="pref.model" class="input" required maxlength="120" placeholder="支持图像输入的模型 ID" />
      </label>
      <label class="field">API Key{{ provider.requiresKey ? '' : '（可选）' }}
        <input v-model="key" type="password" class="input" autocomplete="off" spellcheck="false"
          :required="provider.requiresKey && !remembered" maxlength="512"
          :placeholder="remembered ? '本页已配置，留空继续使用' : '仅在当前页面使用'" />
      </label>
      <AppButton v-if="remembered" size="sm" variant="ghost" @click="forget">清除本页密钥</AppButton>
      <p class="hint">只记住当前账号的服务和模型。密钥在刷新或退出后清除。保存设置不会上传图片，也不会调用模型。</p>
    </form>
    <p v-if="error" role="alert" class="notice notice--error">{{ error }}</p>
    <template #footer>
      <AppButton @click="emit('close')">取消</AppButton>
      <AppButton v-if="!loading && !provider" @click="load">重试</AppButton>
      <AppButton v-else type="submit" form="vision-config" variant="primary" :disabled="!canSave">保存设置</AppButton>
    </template>
  </AppDialog>
</template>

<style scoped lang="scss" src="./VisionSettings.scss"></style>
