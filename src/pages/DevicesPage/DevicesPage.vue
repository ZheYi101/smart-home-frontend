<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import DeviceControlPanel from '@/components/devices/DeviceControlPanel/DeviceControlPanel.vue'
import CommandDialog from '@/components/devices/CommandDialog/CommandDialog.vue'
import { fetchDeviceFault, setDeviceFault, type DeviceFault } from '@/services/devices'
import { useCatalogStore } from '@/stores/catalog'
import { useDeviceStore } from '@/stores/devices'
import type { DeviceSnapshot } from '@/types/device'
import { deviceSummary } from '@/utils/deviceDisplay'
import { useSessionStore } from '@/stores/session'
import { useLayoutStore } from '@/stores/layout'

const session = useSessionStore()
const deviceStore = useDeviceStore()
const catalogStore = useCatalogStore()
const layoutStore = useLayoutStore()
const { deviceList, devices, connection, loaded, error } = storeToRefs(deviceStore)
const rooms = computed(() => layoutStore.floors.flatMap(floor =>
  floor.rooms.map(room => ({ id: room.id, name: layoutStore.floors.length > 1 ? floor.name + ' · ' + room.name : room.name }))))

const commandOpen = ref(false)
function focusDevice(id: string) {
  roomFilter.value = ''
  typeFilter.value = ''
  keyword.value = ''
  selectedId.value = id
}

const keyword = ref('')
const roomFilter = ref('')
const typeFilter = ref('')
const selectedId = ref<string | null>(null)
const faultOpen = ref(false)
const failNext = ref(false)
const delayMs = ref(0)
const confirmedFault = ref<DeviceFault | null>(null)
let readId = 0
const simNotice = ref('')
const busy = ref(false)

const roomNames = computed(() => new Map(rooms.value.map(room => [room.id, room.name])))

const sharedRooms = computed(() => new Map(layoutStore.floors.flatMap(floor =>
  floor.doorways.map(door => [door.id, door.roomIds] as const))))

function roomIds(device: DeviceSnapshot): string[] {
  return sharedRooms.value.get(device.itemId) ?? (device.roomId ? [device.roomId] : [])
}

function roomLabel(device: DeviceSnapshot) {
  return roomIds(device).map(id => roomNames.value.get(id)).filter(Boolean).join(' / ') || '未归属'
}

const visibleDevices = computed(() => {
  const search = keyword.value.trim().toLowerCase()
  return deviceList.value.filter(device => {
    if (roomFilter.value && !roomIds(device).includes(roomFilter.value)) return false
    if (typeFilter.value && device.typeId !== typeFilter.value) return false
    if (!search) return true
    return device.name.toLowerCase().includes(search)
  })
})

const selectedDevice = computed(() =>
  visibleDevices.value.find(device => device.deviceId === selectedId.value) ?? visibleDevices.value[0] ?? null)

watch(() => selectedDevice.value?.deviceId, id => {
  selectedId.value = id ?? null
  simNotice.value = ''
  failNext.value = false
  ++readId
  confirmedFault.value = null
  delayMs.value = 0
  faultOpen.value = false
}, { immediate: true })

const deviceCounts = computed(() => {
  const online = deviceList.value.filter(device => device.online).length
  return { online, total: deviceList.value.length }
})

function typeName(typeId: string): string {
  return catalogStore.deviceTypesById.get(typeId)?.name ?? typeId
}

function primaryState(deviceId: string): string {
  return deviceSummary(devices.value[deviceId])
}

function relativeTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const seconds = Math.round((Date.now() - date.getTime()) / 1000)
  if (seconds < 60) return `${seconds} 秒前`
  if (seconds < 3600) return `${Math.round(seconds / 60)} 分钟前`
  return date.toLocaleTimeString('zh-CN', { hour12: false })
}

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
watch(() => deviceStore.pending[selectedId.value ?? ''], (pending, previous) => {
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
    if (selectedId.value === device.deviceId) simNotice.value = cause instanceof Error ? cause.message : '故障注入失败'
    return
  } finally {
    busy.value = false
  }
  void refreshFault()
}

onMounted(() => {
  void deviceStore.load()
  void catalogStore.load()
  void layoutStore.initialize()
})
</script>

<template>
  <div class="app-page devices">
    <header class="devices__bar">
      <input v-model="keyword" class="input devices__search" type="search" aria-label="搜索设备名称" placeholder="搜索设备名称" />
      <select v-model="roomFilter" class="select" aria-label="设备所在房间">
        <option value="">全部房间</option>
        <option v-for="room in rooms" :key="room.id" :value="room.id">{{ room.name }}</option>
      </select>
      <select v-model="typeFilter" class="select" aria-label="设备类型">
        <option value="">全部类型</option>
        <option v-for="type in catalogStore.deviceTypes" :key="type.id" :value="type.id">{{ type.name }}</option>
      </select>
      <span class="pill">{{ deviceCounts.online }} / {{ deviceCounts.total }} 在线</span>
      <span :class="['pill', connection === 'open' ? 'pill--good' : 'pill--warn']">
        {{ connection === 'open' ? '实时已连接' : '实时未连接' }}
      </span>
      <AppButton size="sm" variant="secondary" @click="deviceStore.load()">刷新</AppButton>
      <AppButton size="sm" variant="primary" @click="commandOpen = true">中文指令</AppButton>
    </header>

    <CommandDialog v-if="commandOpen" @select="focusDevice" @close="commandOpen = false" />
    <p v-if="error" class="notice notice--error" role="alert">{{ error }}</p>

    <div class="devices__body">
      <section class="panel devices__list">
        <div class="panel__head">
          <h2 class="panel__title">设备</h2>
          <span class="hint">{{ visibleDevices.length }}</span>
        </div>
        <div v-if="!loaded && !deviceList.length" class="empty">正在加载设备…</div>
        <div v-else-if="!visibleDevices.length" class="empty">
          <p>没有符合条件的设备。</p>
          <p class="hint">设备由户型中的物品模板自动创建，先在户型页放置带设备的物品。</p>
        </div>
        <ul v-else class="devices__items">
          <li v-for="device in visibleDevices" :key="device.deviceId">
            <button
              type="button"
              :class="['devices__item', { 'devices__item--active': selectedDevice?.deviceId === device.deviceId }]"
              @click="selectedId = device.deviceId"
            >
              <span :class="['devices__dot', device.online ? 'devices__dot--on' : 'devices__dot--off']" aria-hidden="true"></span>
              <span class="devices__text">
                <strong>{{ device.name }}</strong>
                <small>{{ typeName(device.typeId) }} · {{ roomLabel(device) }}</small>
                <small class="devices__state">{{ primaryState(device.deviceId) }}</small>
              </span>
              <small class="devices__time">{{ relativeTime(device.updatedAt) }}</small>
            </button>
          </li>
        </ul>
      </section>

      <section class="panel devices__detail">
        <div class="panel__head">
          <h2 class="panel__title">{{ selectedDevice?.name ?? '设备详情' }}</h2>
          <span v-if="selectedDevice" class="hint">{{ typeName(selectedDevice.typeId) }}</span>
        </div>
        <div class="devices__detail-body">
          <template v-if="selectedDevice">
            <DeviceControlPanel :key="selectedDevice.deviceId" :device-id="selectedDevice.deviceId" />

            <div v-if="session.admin" class="devices__sim">
              <button type="button" class="devices__sim-toggle" @click="faultOpen = !faultOpen">
                {{ faultOpen ? '收起演示工具' : '演示：在线状态与故障注入' }}
              </button>
              <div v-if="faultOpen" class="devices__sim-body">
                <div class="devices__sim-row">
                  <span>在线状态</span>
                  <AppButton size="sm" variant="secondary" :loading="busy" @click="toggleOnline">
                    {{ selectedDevice.online ? '设为离线' : '设为在线' }}
                  </AppButton>
                </div>
                <label class="devices__sim-row">
                  <span>下一次命令失败</span>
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
          <p v-else class="empty">选择左侧设备查看控制与历史记录。</p>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped lang="scss" src="./DevicesPage.scss"></style>
