<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import { fetchDeviceHistory } from '@/services/devices'
import { useCatalogStore } from '@/stores/catalog'
import { useDeviceStore } from '@/stores/devices'
import type { DeviceCapability } from '@/types/layout'
import type { DeviceHistoryEntry } from '@/types/device'

const props = withDefaults(defineProps<{
  deviceId: string
  compact?: boolean
}>(), {
  compact: false,
})

const deviceStore = useDeviceStore()
const catalogStore = useCatalogStore()
const { devices, pending } = storeToRefs(deviceStore)

const device = computed(() => devices.value[props.deviceId] ?? null)
const deviceType = computed(() => (device.value
  ? catalogStore.deviceTypesById.get(device.value.typeId) ?? null
  : null))
const capabilities = computed(() => deviceType.value?.capabilities ?? [])
const busy = computed(() => Boolean(pending.value[props.deviceId]))
const feedback = ref('')
const history = ref<DeviceHistoryEntry[]>([])
const historyLoading = ref(false)
const historyOpen = ref(false)

const capabilityLabels: Record<string, string> = {
  power: '开关',
  brightness: '亮度',
  colorTemperature: '色温',
  targetTemperature: '目标温度',
  mode: '模式',
  fanSpeed: '风速',
  opening: '开合度',
}

function capabilityLabel(key: string): string {
  return capabilityLabels[key] ?? key
}

function displayValue(capability: DeviceCapability): string {
  const value = device.value?.values[capability.key]
  if (value === undefined || value === null) return '—'
  if (typeof value === 'boolean') return value ? '开' : '关'
  return `${value}${capability.unit ?? ''}`
}

async function send(capability: DeviceCapability, value: unknown) {
  feedback.value = ''
  const result = await deviceStore.sendCommand(props.deviceId, capability.key, value)
  if (result.status === 'succeeded') feedback.value = '已完成'
  else if (result.status === 'timed_out') feedback.value = result.reason ?? '等待确认超时'
  else feedback.value = result.reason ? `失败：${result.reason}` : '执行失败'
}

function toggle(capability: DeviceCapability) {
  void send(capability, !(device.value?.values[capability.key] === true))
}

function onSelect(capability: DeviceCapability, event: Event) {
  void send(capability, (event.target as HTMLSelectElement).value)
}

function onNumberChange(capability: DeviceCapability, event: Event) {
  const value = (event.target as HTMLInputElement).valueAsNumber
  if (Number.isFinite(value)) void send(capability, value)
}

async function toggleHistory() {
  historyOpen.value = !historyOpen.value
  if (!historyOpen.value || history.value.length) return
  historyLoading.value = true
  try {
    const result = await fetchDeviceHistory(props.deviceId, 20)
    history.value = result.items
  } catch {
    feedback.value = '历史记录加载失败'
  } finally {
    historyLoading.value = false
  }
}

function formatTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleTimeString('zh-CN', { hour12: false })
}
</script>

<template>
  <section v-if="device" :class="['control', { 'control--compact': compact }]">
    <header class="control__head">
      <div class="control__title">
        <strong>{{ device.name }}</strong>
        <span :class="['pill', device.online ? 'pill--good' : 'pill--warn']">
          {{ device.online ? '在线' : '离线' }}
        </span>
      </div>
      <span v-if="busy" class="control__pending" role="status">待确认…</span>
    </header>

    <p v-if="!capabilities.length" class="hint">该设备类型没有可控制的能力。</p>

    <div v-else class="control__rows">
      <div v-for="capability in capabilities" :key="capability.key" class="control__row">
        <span class="control__label">
          {{ capabilityLabel(capability.key) }}<small v-if="capability.unit">（{{ capability.unit }}）</small>
        </span>
        <span class="control__value">{{ displayValue(capability) }}</span>
        <template v-if="capability.writable">
          <AppButton
            v-if="capability.valueType === 'boolean'"
            size="sm"
            :variant="device.values[capability.key] === true ? 'soft' : 'secondary'"
            :disabled="!device.online || busy"
            @click="toggle(capability)"
          >
            {{ device.values[capability.key] === true ? '关闭' : '开启' }}
          </AppButton>
          <select
            v-else-if="capability.valueType === 'enum'"
            class="select control__input"
            :value="String(device.values[capability.key] ?? '')"
            :disabled="!device.online || busy"
            @change="onSelect(capability, $event)"
          >
            <option v-for="option in capability.options ?? []" :key="option" :value="option">{{ option }}</option>
          </select>
          <input
            v-else
            class="input control__input"
            type="number"
            :min="capability.minimum ?? undefined"
            :max="capability.maximum ?? undefined"
            :value="Number(device.values[capability.key] ?? 0)"
            :disabled="!device.online || busy"
            @change="onNumberChange(capability, $event)"
          />
        </template>
        <span v-else class="hint">只读</span>
      </div>
    </div>

    <p v-if="feedback" class="control__feedback" role="status">{{ feedback }}</p>
    <p v-if="deviceStore.connection !== 'open'" class="hint">实时未连接，状态可能存在延迟。</p>

    <div class="control__history">
      <button type="button" class="control__history-toggle" @click="toggleHistory">
        {{ historyOpen ? '收起历史记录' : '查看历史记录' }}
      </button>
      <div v-if="historyOpen" class="control__history-list">
        <p v-if="historyLoading" class="hint">加载中…</p>
        <p v-else-if="!history.length" class="hint">暂无历史记录。</p>
        <ul v-else>
          <li v-for="entry in history" :key="entry.version">
            <span>{{ formatTime(entry.observedAt) }}</span>
            <span :class="['pill', entry.online ? 'pill--good' : 'pill--warn']">
              {{ entry.online ? '在线' : '离线' }}
            </span>
            <code>{{ JSON.stringify(entry.values) }}</code>
          </li>
        </ul>
      </div>
    </div>
  </section>
  <p v-else class="hint">设备信息加载中…</p>
</template>

<style scoped lang="scss" src="./DeviceControlPanel.scss"></style>
