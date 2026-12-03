<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import { useDeviceStore } from '@/stores/devices'
import { fetchDeviceHistory } from '@/services/devices'
import type { DeviceHistoryEntry } from '@/types/device'
import type { DeviceCapability } from '@/types/layout'

const props = defineProps<{ deviceId: string }>()

const store = useDeviceStore()
const { devices, commands, deviceTypesById } = storeToRefs(store)
const snapshot = computed(() => devices.value[props.deviceId] ?? null)
const deviceType = computed(() =>
  snapshot.value ? deviceTypesById.value.get(snapshot.value.typeId) ?? null : null)
const capabilities = computed(() => deviceType.value?.capabilities ?? [])
const writableCapabilities = computed(() => capabilities.value.filter(capability => capability.writable))
const readOnlyCapabilities = computed(() => capabilities.value.filter(capability => !capability.writable))

const drafts = ref<Record<string, unknown>>({})
const errorMessage = ref('')
const successMessage = ref('')
const busy = ref(false)
const pendingRequestId = ref<string | null>(null)
const showHistory = ref(false)
const historyLoading = ref(false)
const history = ref<DeviceHistoryEntry[]>([])
let successTimer: number | undefined

const statusLabels: Record<string, string> = {
  pending: '等待执行',
  running: '执行中',
  succeeded: '已确认',
  failed: '执行失败',
  timed_out: '确认超时',
}
const capabilityLabels: Record<string, string> = {
  power: '开关',
  brightness: '亮度',
  colorTemperature: '色温',
  targetTemperature: '目标温度',
  mode: '模式',
  fanSpeed: '风速',
  opening: '开合度',
}
const enumLabels: Record<string, string> = {
  cool: '制冷',
  heat: '制热',
  fan: '送风',
  dry: '除湿',
  auto: '自动',
  low: '低',
  medium: '中',
  high: '高',
}

const pendingStatus = computed(() => {
  if (!pendingRequestId.value) return 'pending'
  return commands.value[pendingRequestId.value]?.status ?? 'pending'
})

watch([snapshot, deviceType], () => {
  const next: Record<string, unknown> = {}
  for (const capability of capabilities.value) {
    next[capability.key] = snapshot.value?.values[capability.key] ?? capability.defaultValue
  }
  drafts.value = next
}, { immediate: true })

watch(() => props.deviceId, () => {
  errorMessage.value = ''
  successMessage.value = ''
  pendingRequestId.value = null
  showHistory.value = false
  history.value = []
})

function labelFor(key: string): string {
  return capabilityLabels[key] ?? key
}

function enumLabel(value: unknown): string {
  return enumLabels[String(value)] ?? String(value)
}

function currentValue(capability: DeviceCapability): unknown {
  return snapshot.value?.values[capability.key] ?? capability.defaultValue
}

function formatCapabilityValue(capability: DeviceCapability, value: unknown): string {
  if (capability.valueType === 'boolean') return value ? '开启' : '关闭'
  if (capability.valueType === 'enum') return enumLabel(value)
  return `${String(value ?? '-')}${capability.unit ? ` ${capability.unit}` : ''}`
}

function displayValue(capability: DeviceCapability): string {
  return formatCapabilityValue(capability, currentValue(capability))
}

function formatTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function summarizeValues(values: Record<string, unknown>): string {
  if (capabilities.value.length === 0) return JSON.stringify(values)
  return capabilities.value
    .map(capability =>
      `${labelFor(capability.key)} ${formatCapabilityValue(capability, values[capability.key])}`)
    .join(' · ')
}

async function send(capability: string, value: unknown): Promise<void> {
  if (!snapshot.value || busy.value) return
  errorMessage.value = ''
  successMessage.value = ''
  busy.value = true
  try {
    const command = await store.sendCommand(snapshot.value.deviceId, capability, value)
    pendingRequestId.value = command.requestId
    const final = await store.waitForCommand(snapshot.value.deviceId, command.requestId)
    if (final.status !== 'succeeded') {
      errorMessage.value = final.reason ?? `命令${statusLabels[final.status] ?? final.status}`
    } else {
      successMessage.value = '命令已确认'
      if (successTimer) window.clearTimeout(successTimer)
      successTimer = window.setTimeout(() => { successMessage.value = '' }, 2500)
    }
  } catch (cause) {
    errorMessage.value = cause instanceof Error ? cause.message : '命令下发失败'
  } finally {
    busy.value = false
    pendingRequestId.value = null
  }
}

function toggleCapability(capability: DeviceCapability): void {
  void send(capability.key, !Boolean(currentValue(capability)))
}

function changeEnum(capability: DeviceCapability, event: Event): void {
  void send(capability.key, (event.target as HTMLSelectElement).value)
}

function applyNumber(capability: DeviceCapability): void {
  const value = drafts.value[capability.key]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    successMessage.value = ''
    errorMessage.value = `请输入有效的${labelFor(capability.key)}数值`
    return
  }
  void send(capability.key, value)
}

async function toggleHistory(): Promise<void> {
  if (showHistory.value) {
    showHistory.value = false
    return
  }
  showHistory.value = true
  historyLoading.value = true
  errorMessage.value = ''
  try {
    history.value = (await fetchDeviceHistory(props.deviceId, 20)).items
  } catch (cause) {
    errorMessage.value = cause instanceof Error ? cause.message : '历史加载失败'
  } finally {
    historyLoading.value = false
  }
}

async function toggleOnline(): Promise<void> {
  if (!snapshot.value) return
  errorMessage.value = ''
  busy.value = true
  try {
    await store.setOnline(snapshot.value.deviceId, !snapshot.value.online)
  } catch (cause) {
    errorMessage.value = cause instanceof Error ? cause.message : '模拟状态切换失败'
  } finally {
    busy.value = false
  }
}

onMounted(() => {
  if (!store.loaded || !snapshot.value) void store.load()
})
onUnmounted(() => {
  if (successTimer) window.clearTimeout(successTimer)
})
</script>

<template>
  <section class="device-panel">
    <p v-if="!snapshot" class="device-panel__empty">设备信息加载中…</p>
    <template v-else>
      <header class="device-panel__head">
        <div>
          <h2>{{ snapshot.name }}</h2>
          <p>{{ deviceType?.name ?? snapshot.typeId }}</p>
        </div>
        <span :class="['device-panel__badge', snapshot.online ? 'is-online' : 'is-offline']">
          {{ snapshot.online ? '在线' : '离线' }}
        </span>
      </header>

      <p class="device-panel__meta">
        最近确认 {{ formatTime(snapshot.updatedAt) }} · 版本 v{{ snapshot.version }}
      </p>
      <p v-if="errorMessage" class="device-panel__error" role="alert">{{ errorMessage }}</p>
      <p v-if="successMessage" class="device-panel__success" role="status">{{ successMessage }}</p>
      <p v-if="busy" class="device-panel__pending" role="status">
        命令{{ statusLabels[pendingStatus] ?? pendingStatus }}…
      </p>
      <p v-if="!snapshot.online" class="device-panel__offline">设备离线，命令会被拒绝。</p>

      <div class="device-panel__capabilities">
        <div v-for="capability in writableCapabilities" :key="capability.key" class="device-panel__capability">
          <div class="device-panel__capability-head">
            <span>{{ labelFor(capability.key) }}</span>
            <small v-if="capability.unit">{{ capability.unit }}</small>
          </div>
          <AppButton
            v-if="capability.valueType === 'boolean'"
            class="device-panel__toggle"
            size="sm"
            variant="soft"
            :disabled="busy || !snapshot.online"
            @click="toggleCapability(capability)"
          >
            {{ Boolean(currentValue(capability)) ? '关闭' : '开启' }}
          </AppButton>
          <select
            v-else-if="capability.valueType === 'enum'"
            :value="String(currentValue(capability) ?? '')"
            :disabled="busy || !snapshot.online"
            @change="changeEnum(capability, $event)"
          >
            <option v-for="option in capability.options ?? []" :key="option" :value="option">
              {{ enumLabel(option) }}
            </option>
          </select>
          <div v-else class="device-panel__number">
            <input
              v-model.number="drafts[capability.key]"
              type="number"
              :aria-label="labelFor(capability.key)"
              :min="capability.minimum ?? undefined"
              :max="capability.maximum ?? undefined"
              :disabled="busy || !snapshot.online"
            />
            <AppButton size="sm" variant="soft" :disabled="busy || !snapshot.online" @click="applyNumber(capability)">
              应用
            </AppButton>
          </div>
        </div>
      </div>

      <dl v-if="readOnlyCapabilities.length" class="device-panel__readonly">
        <template v-for="capability in readOnlyCapabilities" :key="capability.key">
          <dt>{{ labelFor(capability.key) }}</dt>
          <dd>{{ displayValue(capability) }}</dd>
        </template>
      </dl>

      <div class="device-panel__actions">
        <AppButton size="sm" :aria-expanded="showHistory" @click="toggleHistory">
          {{ showHistory ? '收起历史' : '查看历史' }}
        </AppButton>
        <AppButton size="sm" :disabled="busy" @click="toggleOnline">
          {{ snapshot.online ? '模拟离线' : '模拟上线' }}
        </AppButton>
      </div>

      <div v-if="showHistory" class="device-panel__history">
        <p v-if="historyLoading">正在加载历史…</p>
        <p v-else-if="history.length === 0">暂无状态历史。</p>
        <table v-else>
          <thead>
            <tr>
              <th>版本</th>
              <th>时间</th>
              <th>在线</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="entry in history" :key="entry.version">
              <td>v{{ entry.version }}</td>
              <td>{{ formatTime(entry.observedAt) }}</td>
              <td>{{ entry.online ? '在线' : '离线' }}</td>
              <td>{{ summarizeValues(entry.values) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
</template>

<style scoped lang="scss" src="./DeviceControlPanel.scss"></style>
