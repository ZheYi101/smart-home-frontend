<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import HistoryChart from '../HistoryChart/HistoryChart.vue'
import { capabilityLabel, confirmationLabel, needsConfirmation, optionLabel, valueLabel } from '@/utils/deviceDisplay'
import { fetchDeviceHistory } from '@/services/devices'
import { useCatalogStore } from '@/stores/catalog'
import { interlock } from '@/utils/sceneControls'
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
function restriction(key: string) {
  const target = device.value
  if (!target || !['builtin.smart-door', 'builtin.motorized-window'].includes(target.typeId)) return ''
  return interlock(key, target.values)
}
const lockHint = computed(() => capabilities.value.map(cap => restriction(cap.key)).find(Boolean))
const busy = computed(() => Boolean(pending.value[props.deviceId]))
const feedback = ref('')
const confirmation = ref<{ capability: DeviceCapability; value: unknown; label: string }>()
watch([() => props.deviceId, () => device.value?.version], () => { confirmation.value = undefined })
const history = ref<DeviceHistoryEntry[]>([])
const historyLoading = ref(false)
const historyOpen = ref(false)

const historyError = ref('')
let sequence = 0

watch(() => props.deviceId, () => {
  ++sequence
  history.value = []
  historyOpen.value = false
  historyLoading.value = false
  historyError.value = ''
  feedback.value = ''
})

watch([historyOpen, () => device.value?.version], () => {
  if (historyOpen.value) void loadHistory()
})

async function send(capability: DeviceCapability, value: unknown, approved = false) {
  const current = device.value
  if (busy.value || !current?.online || restriction(capability.key) || current.values[capability.key] === value) return
  feedback.value = ''
  if (!approved && needsConfirmation(current.typeId, capability.key, value)) {
    confirmation.value = { capability, value, label: confirmationLabel(capability, value) }
    return
  }
  confirmation.value = undefined
  const id = props.deviceId
  const result = await deviceStore.sendCommand(id, capability.key, value)
  if (id !== props.deviceId) return
  if (result.status === 'succeeded') feedback.value = '已完成'
  else if (result.status === 'timed_out') feedback.value = result.reason ?? '等待确认超时'
  else feedback.value = result.reason ? `失败：${result.reason}` : '执行失败'
}

function toggle(capability: DeviceCapability) {
  void send(capability, !(device.value?.values[capability.key] === true))
}

function onSelect(capability: DeviceCapability, event: Event) {
  const input = event.target as HTMLSelectElement
  const value = input.value
  input.value = String(device.value?.values[capability.key] ?? '')
  void send(capability, value)
}

function onNumberChange(capability: DeviceCapability, event: Event) {
  const input = event.target as HTMLInputElement
  const value = input.valueAsNumber
  const valid = Number.isFinite(value) && input.validity.valid
  input.value = String(device.value?.values[capability.key] ?? '')
  if (valid) void send(capability, value)
  else feedback.value = '请输入范围内的数值，已恢复确认值。'
}

async function loadHistory() {
  const request = ++sequence
  historyLoading.value = true
  historyError.value = ''
  try {
    const result = await fetchDeviceHistory(props.deviceId, 50)
    if (request === sequence) history.value = result.items.slice().sort((a, b) => b.version - a.version)
  } catch {
    if (request === sequence) historyError.value = '历史记录加载失败，请重试。'
  } finally {
    if (request === sequence) historyLoading.value = false
  }
}

function historyLabel(entry: DeviceHistoryEntry) {
  return capabilities.value.map(cap => capabilityLabel(cap.key) + ' ' + valueLabel(cap, entry.values[cap.key])).join(' · ')
}

function formatTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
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

    <p class="hint">更新于 {{ formatTime(device.updatedAt) }}</p>
    <p v-if="!capabilities.length" class="hint">该设备类型没有可控制的能力。</p>

    <div v-else class="control__rows">
      <div v-for="capability in capabilities" :key="capability.key" class="control__row">
        <span class="control__label">
          {{ capabilityLabel(capability.key) }}<small v-if="capability.unit">（{{ capability.unit }}）</small>
        </span>
        <span class="control__value">{{ valueLabel(capability, device.values[capability.key]) }}</span>
        <template v-if="capability.writable">
          <AppButton
            v-if="capability.valueType === 'boolean'"
            size="sm"
            :variant="device.values[capability.key] === true ? 'soft' : 'secondary'"
            :disabled="!device.online || busy || !!confirmation || !!restriction(capability.key)"
            @click="toggle(capability)"
          >
            {{ capability.key === 'locked' ? (device.values.locked ? '解锁' : '上锁') : (device.values[capability.key] ? '关闭' : '开启') }}
          </AppButton>
          <select
            v-else-if="capability.valueType === 'enum'"
            class="select control__input"
            :aria-label="capabilityLabel(capability.key)"
            :value="String(device.values[capability.key] ?? '')"
            :disabled="!device.online || busy || !!confirmation || !!restriction(capability.key)"
            @change="onSelect(capability, $event)"
          >
            <option v-for="option in capability.options ?? []" :key="option" :value="option">{{ optionLabel(option) }}</option>
          </select>
          <input
            v-else
            class="input control__input"
            :aria-label="capabilityLabel(capability.key)"
            type="number" step="any"
            :min="capability.minimum ?? undefined"
            :max="capability.maximum ?? undefined"
            :value="Number(device.values[capability.key] ?? 0)"
            :disabled="!device.online || busy || !!confirmation || !!restriction(capability.key)"
            @change="onNumberChange(capability, $event)"
          />
        </template>
        <span v-else class="hint">只读</span>
      </div>
    </div>

    <div v-if="confirmation" class="control__confirm" role="group" aria-label="确认设备操作">
      <span role="status">确认对「{{ device.name }}」{{ confirmation.label }}？</span>
      <AppButton size="sm" variant="ghost" @click="confirmation = undefined">取消</AppButton>
      <AppButton size="sm" variant="primary" :disabled="busy || !device.online"
        @click="send(confirmation.capability, confirmation.value, true)">确认{{ confirmation.label }}</AppButton>
    </div>
    <p v-else-if="lockHint" class="hint">{{ lockHint }}</p>
    <p v-if="feedback" class="control__feedback" role="status">{{ feedback }}</p>

    <div class="control__history">
      <button type="button" class="control__history-toggle" @click="historyOpen = !historyOpen">
        {{ historyOpen ? '收起历史记录' : '查看历史记录' }}
      </button>
      <template v-if="historyOpen">
        <p v-if="historyLoading" class="hint" role="status">正在更新历史…</p>
        <p v-if="historyError" role="alert">{{ historyError }} <AppButton size="sm" @click="loadHistory">重试</AppButton></p>
        <p v-else-if="!historyLoading && !history.length" class="hint">暂无历史记录。</p>
        <template v-if="history.length">
          <HistoryChart :entries="history" :capabilities="capabilities" />
          <p class="hint">最近 {{ history.length }} 条确认记录</p>
          <div class="control__history-list">
            <ul>
              <li v-for="entry in history" :key="entry.version">
                <time :datetime="entry.observedAt">{{ formatTime(entry.observedAt) }}</time>
                <span :class="['pill', entry.online ? 'pill--good' : 'pill--warn']">{{ entry.online ? '在线' : '离线' }}</span>
                <span class="control__summary">{{ historyLabel(entry) }}</span>
              </li>
            </ul>
          </div>
        </template>
      </template>
    </div>
  </section>
  <p v-else class="hint">设备信息加载中…</p>
</template>

<style scoped lang="scss" src="./DeviceControlPanel.scss"></style>
