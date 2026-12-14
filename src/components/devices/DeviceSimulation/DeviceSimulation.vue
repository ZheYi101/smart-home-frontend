<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import { fetchDeviceFault, setDeviceFault, type DeviceFault } from '@/services/devices'
import { useDeviceStore } from '@/stores/devices'
import { useSessionStore } from '@/stores/session'

const props = defineProps<{ deviceId: string }>()
const session = useSessionStore()
const deviceStore = useDeviceStore()
const { connection } = storeToRefs(deviceStore)
const selectedId = computed(() => props.deviceId)
const selectedDevice = computed(() => deviceStore.devices[props.deviceId])
const faultOpen = ref(false)
const failNext = ref(false)
const delayMs = ref(0)
const confirmedFault = ref<DeviceFault | null>(null)
let readId = 0
const simNotice = ref('')
const busy = ref(false)

async function toggleOnline(): Promise<void> {
  const device = selectedDevice.value
  if (!device) return
  busy.value = true
  try {
    await deviceStore.setOnline(device.deviceId, !device.online)
    if (selectedDevice.value?.deviceId === device.deviceId) simNotice.value = `已切换为${device.online ? '离线' : '在线'}。`
  } catch (cause) {
    if (selectedDevice.value?.deviceId === device.deviceId) simNotice.value = cause instanceof Error ? cause.message : '切换失败'
  } finally {
    busy.value = false
  }
}

function updateFault(value: DeviceFault, replaceDraft: boolean) {
  const previous = confirmedFault.value
  if (replaceDraft || !previous || failNext.value === previous.failNext) failNext.value = value.failNext
  if (replaceDraft || !previous || delayMs.value === previous.delayMs) delayMs.value = value.delayMs
  confirmedFault.value = value
}

async function refreshFault() {
  const id = selectedDevice.value?.deviceId
  if (!faultOpen.value || !session.admin || !id) return
  const token = ++readId
  try {
    const fault = await fetchDeviceFault(id)
    if (token !== readId) return
    updateFault(fault, false)
    simNotice.value = ''
  } catch (cause) {
    if (token === readId) simNotice.value = cause instanceof Error ? cause.message : '未能更新模拟设置'
  }
}

watch(faultOpen, open => {
  if (open) void refreshFault()
  else ++readId
})
watch(connection, state => {
  if (state === 'open') void refreshFault()
})
watch(() => deviceStore.pending[selectedId.value], (pending, previous) => {
  if (previous && !pending && connection.value !== 'open') void refreshFault()
})
const unsubscribe = deviceStore.subscribe(event => {
  if (event.type === 'simulation.changed' && event.data.deviceId === selectedId.value) void refreshFault()
})
onUnmounted(unsubscribe)

async function applyFault(): Promise<void> {
  const device = selectedDevice.value
  if (!device || !confirmedFault.value) return
  ++readId
  busy.value = true
  try {
    const applied = await setDeviceFault(device.deviceId, failNext.value, Number(delayMs.value) || 0)
    if (selectedId.value === device.deviceId) {
      updateFault(applied, true)
      simNotice.value = ''
    }
  } catch (cause) {
    if (selectedId.value === device.deviceId) simNotice.value = cause instanceof Error ? cause.message : '未能更新模拟设置'
    return
  } finally {
    busy.value = false
  }
  void refreshFault()
}
</script>

<template>
  <div v-if="session.admin && selectedDevice" class="devices__sim">
    <button type="button" class="devices__sim-toggle" :aria-expanded="faultOpen" @click="faultOpen = !faultOpen">
      {{ faultOpen ? '收起设备模拟' : '设备模拟' }}
    </button>
    <div v-if="faultOpen" class="devices__sim-body">
      <div class="devices__sim-row">
        <span>在线状态</span>
        <AppButton size="sm" variant="secondary" :loading="busy" @click="toggleOnline">
          {{ selectedDevice.online ? '设为离线' : '设为在线' }}
        </AppButton>
      </div>
      <label class="devices__sim-row">
        <span>下一次操作失败</span>
        <input v-model="failNext" type="checkbox" :disabled="busy || !confirmedFault" />
      </label>
      <label class="devices__sim-row">
        <span>命令延迟 (ms)</span>
        <input v-model.number="delayMs" class="input devices__delay" type="number" min="0" max="60000" step="1" :disabled="busy || !confirmedFault" />
      </label>
      <AppButton size="sm" variant="secondary" :loading="busy" :disabled="!confirmedFault" @click="applyFault">应用</AppButton>
      <p v-if="confirmedFault" class="hint" role="status">
        当前延迟 {{ confirmedFault.delayMs }} ms · {{ confirmedFault.failNext ? '下一次命令将失败' : '未设置单次失败' }}
      </p>
      <p v-if="simNotice" class="hint" role="status">{{ simNotice }}</p>
    </div>
  </div>
</template>

<style scoped lang="scss" src="./DeviceSimulation.scss"></style>
