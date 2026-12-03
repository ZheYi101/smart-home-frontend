<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useSceneStore } from '@/stores/scenes'
import type { DeviceSnapshot } from '@/types/device'
import type { DeviceCapability, DeviceType } from '@/types/layout'
import type {
  CreateScenePayload,
  Scene,
  SceneActionInput,
  SceneActionType,
} from '@/types/scene'

const props = defineProps<{
  devices: DeviceSnapshot[]
  deviceTypes: DeviceType[]
}>()
const emit = defineEmits<{
  created: [scene: Scene]
  cancel: []
}>()

const store = useSceneStore()
const name = ref('')
const enabled = ref(true)
const requireConfirmedEmpty = ref(false)
const requireAnyDeviceOnline = ref(true)
const actionType = ref<SceneActionType>('device_command')
const deviceId = ref('')
const capabilityKey = ref('')
const value = ref<string | number | boolean>(false)
const delayMs = ref(0)
const coolTargetC = ref(26)
const heatTargetC = ref(20)
const freshnessMinutes = ref(30)
const powerOff = ref(true)
const actions = ref<SceneActionInput[]>([])
const error = ref('')
const saving = ref(false)

const deviceTypeById = computed(() =>
  new Map(props.deviceTypes.map(type => [type.id, type])))
const deviceById = computed(() =>
  new Map(props.devices.map(device => [device.deviceId, device])))
const capabilityLabels: Record<string, string> = {
  power: '开关',
  brightness: '亮度',
  colorTemperature: '色温',
  targetTemperature: '目标温度',
  mode: '工作模式',
  fanSpeed: '风速',
  opening: '开合度',
}

const deviceOptions = computed(() => {
  if (actionType.value === 'dynamic_temperature') {
    return props.devices.filter(device =>
      supports(device, 'targetTemperature') && supports(device, 'mode'))
  }
  if (actionType.value === 'stop_temperature') {
    return props.devices.filter(device => supports(device, 'targetTemperature'))
  }
  return props.devices.filter(device => capabilitiesOf(device).length > 0)
})
const selectedDevice = computed(() => deviceById.value.get(deviceId.value))
const capabilityOptions = computed(() => capabilitiesOf(selectedDevice.value))
const selectedCapability = computed(() =>
  capabilityOptions.value.find(capability => capability.key === capabilityKey.value))

function capabilitiesOf(device: DeviceSnapshot | undefined): DeviceCapability[] {
  if (!device) return []
  const type = deviceTypeById.value.get(device.typeId)
  return (type?.capabilities ?? []).filter(capability => capability.writable)
}

function supports(device: DeviceSnapshot, capability: string): boolean {
  return capabilitiesOf(device).some(item => item.key === capability)
}

function defaultCapabilityValue(capability: DeviceCapability): string | number | boolean {
  const fallback = capability.defaultValue
  if (capability.valueType === 'boolean') {
    return typeof fallback === 'boolean' ? fallback : false
  }
  if (capability.valueType === 'number') {
    if (typeof fallback === 'number') return fallback
    return capability.minimum ?? 0
  }
  if (typeof fallback === 'string') return fallback
  return capability.options?.[0] ?? ''
}

function selectFirstDevice(): void {
  deviceId.value = deviceOptions.value[0]?.deviceId ?? ''
  onDeviceChange()
}

function onDeviceChange(): void {
  capabilityKey.value = ''
  value.value = false
  if (actionType.value !== 'device_command') return
  const first = capabilityOptions.value[0]
  if (!first) return
  capabilityKey.value = first.key
  value.value = defaultCapabilityValue(first)
}

function onCapabilityChange(): void {
  if (selectedCapability.value) {
    value.value = defaultCapabilityValue(selectedCapability.value)
  }
}

function actionSummary(action: SceneActionInput): string {
  const device = deviceById.value.get(action.deviceId)
  const deviceName = device?.name ?? '未知设备'
  if (action.actionType === 'dynamic_temperature') {
    return `${deviceName} · 启动自动温控`
  }
  if (action.actionType === 'stop_temperature') {
    const powerOffValue = action.parameters?.powerOff
    return `${deviceName} · 结束温控${powerOffValue === false ? '' : '并关闭设备'}`
  }
  const capability = action.capability ?? ''
  return `${deviceName} · ${capabilityLabels[capability] ?? capability} → ${valueLabel(capability, action.value)}`
}

function valueLabel(capability: string, actionValue: unknown): string {
  if (capability === 'power') return actionValue ? '开启' : '关闭'
  if (capability === 'brightness' || capability === 'opening') return `${actionValue}%`
  if (capability === 'colorTemperature') return `${actionValue}K`
  if (capability === 'targetTemperature') return `${actionValue}°C`
  return String(actionValue)
}

function buildAction(): SceneActionInput | null {
  error.value = ''
  if (!deviceId.value) {
    error.value = '请选择动作目标设备'
    return null
  }
  const action: SceneActionInput = {
    actionType: actionType.value,
    deviceId: deviceId.value,
    delayMs: Math.max(0, Math.trunc(Number(delayMs.value) || 0)),
    parameters: {},
  }
  if (actionType.value === 'device_command') {
    const capability = selectedCapability.value
    if (!capability) {
      error.value = '请选择可写能力'
      return null
    }
    let payload: string | number | boolean = value.value
    if (capability.valueType === 'number') {
      const number = Number(payload)
      if (!Number.isFinite(number)) {
        error.value = '请输入有效数值'
        return null
      }
      if (capability.minimum != null && number < capability.minimum) {
        error.value = `数值不能小于 ${capability.minimum}`
        return null
      }
      if (capability.maximum != null && number > capability.maximum) {
        error.value = `数值不能大于 ${capability.maximum}`
        return null
      }
      payload = number
    } else if (capability.valueType === 'boolean') {
      payload = typeof payload === 'boolean' ? payload : Boolean(payload)
    } else if (typeof payload !== 'string' || payload.length === 0) {
      error.value = '请选择能力值'
      return null
    }
    action.capability = capability.key
    action.value = payload
  } else if (actionType.value === 'dynamic_temperature') {
    const cool = Number(coolTargetC.value)
    const heat = Number(heatTargetC.value)
    const freshness = Number(freshnessMinutes.value)
    if (!Number.isFinite(cool) || cool < 24 || cool > 28) {
      error.value = '夏季目标温度必须在 24～28°C'
      return null
    }
    if (!Number.isFinite(heat) || heat < 18 || heat > 22) {
      error.value = '冬季目标温度必须在 18～22°C'
      return null
    }
    if (!Number.isFinite(freshness) || freshness < 1 || freshness > 1440) {
      error.value = '读数有效期必须在 1～1440 分钟'
      return null
    }
    action.parameters = {
      strategy: {
        coolTargetC: cool,
        heatTargetC: heat,
        freshnessMinutes: Math.trunc(freshness),
      },
    }
  } else {
    action.parameters = { powerOff: powerOff.value }
  }
  return action
}

function addAction(): void {
  if (actions.value.length >= 20) {
    error.value = '最多添加 20 个动作'
    return
  }
  const action = buildAction()
  if (!action) return
  actions.value = [...actions.value, action]
  delayMs.value = 0
  error.value = ''
}

function removeAction(index: number): void {
  actions.value = actions.value.filter((_, current) => current !== index)
}

async function submit(): Promise<void> {
  error.value = ''
  const trimmed = name.value.trim()
  if (!trimmed) {
    error.value = '请输入场景名称'
    return
  }
  if (actions.value.length === 0) {
    error.value = '请至少添加一个动作'
    return
  }
  saving.value = true
  try {
    const payload: CreateScenePayload = {
      name: trimmed,
      enabled: enabled.value,
      conditions: {
        requireConfirmedEmpty: requireConfirmedEmpty.value,
        requireAnyDeviceOnline: requireAnyDeviceOnline.value,
      },
      actions: actions.value,
    }
    const scene = await store.create(payload)
    emit('created', scene)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '场景创建失败'
  } finally {
    saving.value = false
  }
}

watch(actionType, selectFirstDevice)
watch(() => props.devices, () => {
  if (!deviceOptions.value.some(device => device.deviceId === deviceId.value)) {
    selectFirstDevice()
  }
})
watch(() => props.deviceTypes, () => {
  if (!deviceOptions.value.some(device => device.deviceId === deviceId.value)) {
    selectFirstDevice()
  }
})
onMounted(selectFirstDevice)
</script>

<template>
  <form class="create-scene" @submit.prevent="submit">
    <header class="create-scene__head">
      <div>
        <p class="create-scene__context">自定义场景</p>
        <h2>新增场景</h2>
        <p class="create-scene__note">填写名称、运行条件，并按顺序添加设备动作。</p>
      </div>
      <button type="button" class="create-scene__close" @click="emit('cancel')">取消</button>
    </header>

    <p v-if="error" class="create-scene__error" role="alert">{{ error }}</p>

    <div class="create-scene__basics">
      <label>
        场景名称
        <input v-model="name" maxlength="40" placeholder="例如：观影模式">
      </label>
      <label class="create-scene__check">
        <input v-model="enabled" type="checkbox">
        创建后立即启用
      </label>
      <fieldset class="create-scene__conditions">
        <legend>运行条件</legend>
        <label class="create-scene__check">
          <input v-model="requireConfirmedEmpty" type="checkbox">
          执行前需确认家中无人
        </label>
        <label class="create-scene__check">
          <input v-model="requireAnyDeviceOnline" type="checkbox">
          至少一台设备在线
        </label>
      </fieldset>
    </div>

    <section class="create-scene__editor">
      <h3>添加动作</h3>
      <p v-if="deviceOptions.length === 0" class="create-scene__hint">
        当前没有适合该动作类型的设备。请先在户型页布放并确认设备。
      </p>
      <div class="create-scene__fields">
        <label>
          动作类型
          <select v-model="actionType">
            <option value="device_command">设备命令</option>
            <option value="dynamic_temperature">启动自动温控</option>
            <option value="stop_temperature">结束自动温控</option>
          </select>
        </label>
        <label>
          目标设备
          <select v-model="deviceId" @change="onDeviceChange">
            <option v-for="device in deviceOptions" :key="device.deviceId" :value="device.deviceId">
              {{ device.name }}{{ device.online ? '' : '（离线）' }}
            </option>
          </select>
        </label>

        <template v-if="actionType === 'device_command'">
          <label>
            能力
            <select v-model="capabilityKey" @change="onCapabilityChange">
              <option v-for="capability in capabilityOptions" :key="capability.key" :value="capability.key">
                {{ capabilityLabels[capability.key] ?? capability.key }}
              </option>
            </select>
          </label>
          <label v-if="selectedCapability">
            目标值
            <select v-if="selectedCapability.valueType === 'boolean'" v-model="value">
              <option :value="true">开启</option>
              <option :value="false">关闭</option>
            </select>
            <input
              v-else-if="selectedCapability.valueType === 'number'"
              v-model.number="value"
              type="number"
              :min="selectedCapability.minimum ?? undefined"
              :max="selectedCapability.maximum ?? undefined"
              step="1"
            >
            <select v-else v-model="value">
              <option v-for="option in selectedCapability.options ?? []" :key="option" :value="option">
                {{ option }}
              </option>
            </select>
          </label>
        </template>

        <template v-if="actionType === 'dynamic_temperature'">
          <label>
            夏季目标（24～28°C）
            <input v-model.number="coolTargetC" type="number" min="24" max="28" step="0.5">
          </label>
          <label>
            冬季目标（18～22°C）
            <input v-model.number="heatTargetC" type="number" min="18" max="22" step="0.5">
          </label>
          <label>
            读数有效期（分钟）
            <input v-model.number="freshnessMinutes" type="number" min="1" max="1440">
          </label>
        </template>

        <label v-if="actionType === 'stop_temperature'" class="create-scene__check">
          <input v-model="powerOff" type="checkbox">
          结束时关闭设备
        </label>

        <label>
          延时（毫秒）
          <input v-model.number="delayMs" type="number" min="0" max="600000" step="100">
        </label>
      </div>
      <button type="button" class="create-scene__add" @click="addAction">添加到场景</button>
    </section>

    <ol v-if="actions.length > 0" class="create-scene__actions">
      <li v-for="(action, index) in actions" :key="index">
        <span class="create-scene__index">{{ index + 1 }}</span>
        <div>
          <strong>{{ actionSummary(action) }}</strong>
          <small v-if="action.delayMs > 0">执行前延时 {{ action.delayMs }} 毫秒</small>
        </div>
        <button type="button" @click="removeAction(index)">删除</button>
      </li>
    </ol>
    <p v-else class="create-scene__hint">尚未添加动作，至少添加一个后才能创建场景。</p>

    <footer class="create-scene__footer">
      <button type="submit" class="create-scene__submit" :disabled="saving">
        {{ saving ? '创建中…' : '创建场景' }}
      </button>
      <button type="button" class="create-scene__cancel" @click="emit('cancel')">取消</button>
    </footer>
  </form>
</template>

<style scoped lang="scss" src="./CreateScenePanel.scss"></style>
