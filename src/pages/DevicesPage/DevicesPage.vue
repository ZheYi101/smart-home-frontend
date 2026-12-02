<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useDeviceStore } from '@/stores/devices'
import { useLayoutStore } from '@/stores/layout'
import DeviceControlPanel from '@/components/devices/DeviceControlPanel/DeviceControlPanel.vue'
import type { DeviceSnapshot } from '@/types/device'

const deviceStore = useDeviceStore()
const { deviceList, deviceTypes, connection, error, loaded } = storeToRefs(deviceStore)
const layoutStore = useLayoutStore()
const { layout } = storeToRefs(layoutStore)

const roomFilter = ref('')
const typeFilter = ref('')
const selectedId = ref<string | null>(null)

const filteredDevices = computed(() =>
  deviceList.value.filter(device => {
    if (roomFilter.value && device.roomId !== roomFilter.value) return false
    if (typeFilter.value && device.typeId !== typeFilter.value) return false
    return true
  }))
const selectedDevice = computed(() =>
  filteredDevices.value.find(device => device.deviceId === selectedId.value)
  ?? filteredDevices.value[0]
  ?? null)
const deviceTypeNames = computed(() =>
  new Map(deviceTypes.value.map(type => [type.id, type.name])))
const roomNames = computed(() =>
  new Map((layout.value?.rooms ?? []).map(room => [room.id, room.name])))

watch(filteredDevices, devices => {
  if (!selectedId.value || !devices.some(device => device.deviceId === selectedId.value)) {
    selectedId.value = devices[0]?.deviceId ?? null
  }
}, { immediate: true })

function roomName(device: DeviceSnapshot): string {
  return roomNames.value.get(device.roomId) ?? '未归属房间'
}

function typeName(device: DeviceSnapshot): string {
  return deviceTypeNames.value.get(device.typeId) ?? device.typeId
}

function stateSummary(device: DeviceSnapshot): string {
  const values = device.values
  const parts: string[] = []
  if (typeof values.power === 'boolean') parts.push(values.power ? '开启' : '关闭')
  if (typeof values.brightness === 'number') parts.push(`亮度 ${values.brightness}%`)
  if (typeof values.targetTemperature === 'number') parts.push(`${values.targetTemperature}°C`)
  if (typeof values.opening === 'number') parts.push(`开合 ${values.opening}%`)
  return parts.join(' · ') || '—'
}

function formatTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

onMounted(() => {
  if (!layout.value) void layoutStore.initialize()
  void deviceStore.load()
})
</script>

<template>
  <section class="devices">
    <header class="devices__heading">
      <div>
        <p class="devices__context">设备控制与状态</p>
        <h1>设备控制</h1>
      </div>
      <p :class="['devices__connection', { 'is-open': connection === 'open' }]">
        {{ connection === 'open' ? '实时连接已建立' : '实时连接未建立，命令结果将通过查询确认' }}
      </p>
    </header>

    <div class="devices__filters">
      <select v-model="roomFilter" aria-label="按房间筛选">
        <option value="">全部房间</option>
        <option v-for="room in layout?.rooms ?? []" :key="room.id" :value="room.id">{{ room.name }}</option>
      </select>
      <select v-model="typeFilter" aria-label="按设备类型筛选">
        <option value="">全部设备类型</option>
        <option v-for="type in deviceTypes" :key="type.id" :value="type.id">{{ type.name }}</option>
      </select>
      <span class="devices__count">{{ filteredDevices.length }} / {{ deviceList.length }} 台设备</span>
    </div>

    <p v-if="error" class="devices__error" role="alert">{{ error }}</p>

    <p v-if="!loaded" class="devices__state">正在加载设备…</p>
    <p v-else-if="filteredDevices.length === 0" class="devices__state">
      没有符合条件的设备。先在户型页布放智能灯、空调或窗帘，设备会在这里出现。
    </p>
    <div v-else class="devices__body">
      <div class="devices__list">
        <button
          v-for="device in filteredDevices"
          :key="device.deviceId"
          type="button"
          :class="['devices__item', { 'devices__item--selected': device.deviceId === selectedDevice?.deviceId }]"
          @click="selectedId = device.deviceId"
        >
          <span :class="['devices__dot', device.online ? 'is-online' : 'is-offline']" aria-hidden="true"></span>
          <span class="devices__item-main">
            <span class="devices__item-name">{{ device.name }}</span>
            <small>{{ typeName(device) }} · {{ roomName(device) }}</small>
            <span class="devices__item-state">{{ stateSummary(device) }}</span>
          </span>
          <span class="devices__item-time">
            {{ formatTime(device.updatedAt) }}
            <small>v{{ device.version }}</small>
          </span>
        </button>
      </div>

      <aside v-if="selectedDevice" class="devices__panel" aria-label="设备控制面板">
        <DeviceControlPanel :device-id="selectedDevice.deviceId" />
      </aside>
    </div>
  </section>
</template>

<style scoped lang="scss" src="./DevicesPage.scss"></style>
