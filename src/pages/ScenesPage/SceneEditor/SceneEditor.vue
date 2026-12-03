<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import type { DeviceSnapshot } from '@/types/device'
import type { DeviceCapability, DeviceType } from '@/types/layout'
import type { CreateScenePayload, Scene, SceneAction, SceneActionInput, SceneActionType } from '@/types/scene'
import { capabilityLabel, sceneActionLabels, valueLabel } from '../sceneLabels'

type NumberInput = number | ''

interface ActionDraft {
  key: number
  deviceId: string
  actionType: SceneActionType
  capability: string
  value: boolean | string | number | null
  delaySeconds: NumberInput
  coolTargetC: NumberInput
  heatTargetC: NumberInput
  freshnessMinutes: NumberInput
  powerOff: boolean
  parameters: Record<string, unknown>
}

const props = defineProps<{
  scene: Scene | null
  devices: DeviceSnapshot[]
  deviceTypes: Map<string, DeviceType>
  roomNames: Record<string, string>
  devicesLoading: boolean
  deviceError: string
  saving: boolean
  error: string
}>()
const emit = defineEmits<{
  close: []
  save: [payload: CreateScenePayload]
  retryDevices: []
}>()

const actionTypes: SceneActionType[] = ['device_command', 'dynamic_temperature', 'stop_temperature']
const dialog = ref<HTMLDialogElement | null>(null)
const nameField = ref<HTMLInputElement | null>(null)
const actionDetail = ref<HTMLElement | null>(null)
const addButton = ref<HTMLButtonElement | null>(null)
const actionList = ref<HTMLOListElement | null>(null)
const validationError = ref('')
const devicesById = computed(() => new Map(props.devices.map(device => [device.deviceId, device])))
let nextKey = 0

function asObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' ? value : fallback
}

function asActionValue(value: unknown): ActionDraft['value'] {
  return typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean' ? value : null
}

function actionDraft(action?: SceneAction): ActionDraft {
  const strategy = asObject(action?.parameters.strategy)
  return {
    key: nextKey++,
    deviceId: action?.deviceId ?? '',
    actionType: action?.actionType ?? 'device_command',
    capability: action?.capability ?? '',
    value: asActionValue(action?.value),
    delaySeconds: (action?.delayMs ?? 0) / 1000,
    coolTargetC: asNumber(strategy.coolTargetC, 26),
    heatTargetC: asNumber(strategy.heatTargetC, 20),
    freshnessMinutes: asNumber(strategy.freshnessMinutes, 30),
    powerOff: action?.parameters.powerOff !== false,
    parameters: action?.parameters ?? {},
  }
}

const draft = reactive({
  name: props.scene?.name ?? '',
  enabled: props.scene?.enabled ?? true,
  conditions: {
    requireConfirmedEmpty: props.scene?.conditions.requireConfirmedEmpty ?? false,
    requireAnyDeviceOnline: props.scene?.conditions.requireAnyDeviceOnline ?? true,
  },
  actions: props.scene?.actions.map(actionDraft) ?? [],
})
const selectedKey = ref(draft.actions[0]?.key)
const selected = computed(() => draft.actions.find(action => action.key === selectedKey.value))
const selectedIndex = computed(() => draft.actions.findIndex(action => action.key === selectedKey.value))

function deviceLabel(device: DeviceSnapshot): string {
  const roomName = props.roomNames[device.roomId]
  return roomName ? `${device.name} · ${roomName}` : device.name
}

function capabilities(deviceId: string): DeviceCapability[] {
  const device = devicesById.value.get(deviceId)
  return (device && props.deviceTypes.get(device.typeId)?.capabilities) || []
}

function writableCapabilities(deviceId: string): DeviceCapability[] {
  return capabilities(deviceId).filter(capability => capability.writable)
}

function supportedActionTypes(deviceId: string): SceneActionType[] {
  const available = writableCapabilities(deviceId)
  const hasTemperature = available.some(capability => capability.key === 'targetTemperature')
  const hasMode = available.some(capability => capability.key === 'mode')
  return actionTypes.filter(type => {
    if (type === 'device_command') return available.length > 0
    return type === 'dynamic_temperature' ? hasTemperature && hasMode : hasTemperature
  })
}

function setCapability(action: ActionDraft, key: string): void {
  const item = writableCapabilities(action.deviceId).find(capability => capability.key === key)
  action.capability = item?.key ?? ''
  action.value = asActionValue(item?.defaultValue)
}

function changeDevice(action: ActionDraft, event: Event): void {
  action.deviceId = (event.target as HTMLSelectElement).value
  const supported = supportedActionTypes(action.deviceId)
  if (!supported.includes(action.actionType)) {
    action.actionType = supported[0] ?? 'device_command'
    action.parameters = {}
  }
  setCapability(action, writableCapabilities(action.deviceId)[0]?.key ?? '')
}

function changeType(action: ActionDraft, event: Event): void {
  const type = (event.target as HTMLSelectElement).value as SceneActionType
  action.actionType = type
  action.parameters = {}
  if (type === 'device_command') setCapability(action, writableCapabilities(action.deviceId)[0]?.key ?? '')
}

const selectableDevices = computed(() =>
  props.devices.filter(device => supportedActionTypes(device.deviceId).length > 0),
)
const activeCapability = computed(() => {
  const action = selected.value
  return action && writableCapabilities(action.deviceId).find(item => item.key === action.capability)
})

function rowTitle(action: ActionDraft): string {
  return devicesById.value.get(action.deviceId)?.name
    ?? (action.deviceId ? '设备不可用' : '选择设备')
}

function rowDescription(action: ActionDraft): string {
  if (!action.deviceId) return ''
  if (action.actionType !== 'device_command') return sceneActionLabels[action.actionType]
  return action.capability
    ? `${capabilityLabel(action.capability)} · ${valueLabel(action.capability, action.value)}`
    : '选择控制项'
}

function selectAction(key: number): void {
  selectedKey.value = key
  validationError.value = ''
}

async function addAction(): Promise<void> {
  if (draft.actions.length >= 20) return
  const action = actionDraft()
  draft.actions.push(action)
  selectAction(action.key)
  await nextTick()
  actionDetail.value?.querySelector('select')?.focus()
}

async function focusSelectedAction(): Promise<void> {
  await nextTick()
  const button = actionList.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
  const target = button ?? addButton.value
  target?.focus()
}

function moveAction(distance: number, event: MouseEvent): void {
  const current = selectedIndex.value
  const destination = current + distance
  const action = draft.actions[current]
  if (!action || destination < 0 || destination >= draft.actions.length) return
  draft.actions.splice(current, 1)
  draft.actions.splice(destination, 0, action)
  if (event.detail === 0) void focusSelectedAction()
}

function removeAction(): void {
  const index = selectedIndex.value
  if (index === -1) return
  draft.actions.splice(index, 1)
  selectedKey.value = draft.actions[Math.min(index, draft.actions.length - 1)]?.key
  validationError.value = ''
  void focusSelectedAction()
}

function inRange(value: unknown, min = -Infinity, max = Infinity): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

function actionError(action: ActionDraft): string | null {
  if (!selectableDevices.value.some(device => device.deviceId === action.deviceId)) return '请选择可用设备'
  if (!supportedActionTypes(action.deviceId).includes(action.actionType)) return '请选择设备支持的动作'
  if (!inRange(action.delaySeconds, 0, 600)) return '延时请输入 0 到 600 秒'
  if (action.actionType === 'dynamic_temperature') {
    if (!inRange(action.coolTargetC, 24, 28)) return '夏季目标温度请输入 24 到 28°C'
    if (!inRange(action.heatTargetC, 18, 22)) return '冬季目标温度请输入 18 到 22°C'
    if (!inRange(action.freshnessMinutes, 1, 1440) || !Number.isInteger(action.freshnessMinutes)) {
      return '读数有效期请输入 1 到 1440 的整数分钟'
    }
  }
  if (action.actionType !== 'device_command') return null
  const item = writableCapabilities(action.deviceId).find(capability => capability.key === action.capability)
  if (!item) return '请选择控制项'
  if (item.valueType === 'boolean' && typeof action.value !== 'boolean') return '请选择开关状态'
  if (item.valueType === 'enum' && !item.options?.includes(String(action.value))) return '请选择有效选项'
  if (item.valueType === 'number' && !inRange(action.value, item.minimum ?? undefined, item.maximum ?? undefined)) {
    return '请输入设备支持的数值'
  }
  return null
}

function actionPayload(action: ActionDraft): SceneActionInput {
  const input: SceneActionInput = {
    actionType: action.actionType,
    deviceId: action.deviceId,
    delayMs: Math.round(Number(action.delaySeconds) * 1000),
  }
  if (action.actionType === 'device_command') {
    input.capability = action.capability
    input.value = action.value
  } else if (action.actionType === 'dynamic_temperature') {
    input.parameters = {
      ...action.parameters,
      strategy: {
        ...asObject(action.parameters.strategy),
        coolTargetC: action.coolTargetC,
        heatTargetC: action.heatTargetC,
        freshnessMinutes: action.freshnessMinutes,
      },
    }
  } else {
    input.parameters = { ...action.parameters, powerOff: action.powerOff }
  }
  return input
}

async function submit(): Promise<void> {
  if (props.saving) return
  validationError.value = ''
  const name = draft.name.trim()
  if (!name) {
    validationError.value = '请输入场景名称'
    nameField.value?.focus()
    return
  }
  for (const [index, action] of draft.actions.entries()) {
    const error = actionError(action)
    if (error) {
      selectedKey.value = action.key
      validationError.value = `第 ${index + 1} 步：${error}`
      await nextTick()
      actionDetail.value?.querySelector('select')?.focus()
      return
    }
  }
  emit('save', { name, enabled: draft.enabled, conditions: { ...draft.conditions }, actions: draft.actions.map(actionPayload) })
}

function close(): void {
  if (!props.saving) emit('close')
}

onMounted(() => {
  dialog.value?.showModal()
  nameField.value?.focus()
})
onBeforeUnmount(() => dialog.value?.close())
</script>

<template>
  <dialog ref="dialog" class="scene-editor" aria-labelledby="scene-editor-title" @cancel.prevent="close">
    <form class="scene-editor__frame" @submit.prevent="submit">
      <header class="scene-editor__head">
        <h2 id="scene-editor-title">{{ scene ? '编辑场景' : '新建场景' }}</h2>
        <button type="button" class="scene-editor__icon" aria-label="关闭" :disabled="saving" @click="close">×</button>
      </header>

      <div class="scene-editor__body">
        <fieldset class="scene-editor__content" :disabled="saving">
          <div class="scene-editor__setup">
            <label class="scene-editor__name">
              场景名称
              <input ref="nameField" v-model="draft.name" type="text" maxlength="80" placeholder="例如：观影" required>
            </label>
            <label class="scene-editor__check scene-editor__enabled">
              <input v-model="draft.enabled" type="checkbox">
              启用场景
            </label>
          </div>

          <details
            class="scene-editor__conditions"
            :open="scene?.conditions.requireConfirmedEmpty || scene?.conditions.requireAnyDeviceOnline === false"
          >
            <summary>运行条件</summary>
            <div class="scene-editor__checks">
              <label class="scene-editor__check">
                <input v-model="draft.conditions.requireAnyDeviceOnline" type="checkbox">
                至少一台设备在线
              </label>
              <label class="scene-editor__check">
                <input v-model="draft.conditions.requireConfirmedEmpty" type="checkbox">
                执行前确认家中无人
              </label>
            </div>
          </details>

          <section class="scene-editor__actions" aria-labelledby="scene-action-title">
            <header class="scene-editor__actions-head">
              <h3 id="scene-action-title">动作顺序</h3>
              <button
                ref="addButton"
                type="button"
                class="scene-editor__quiet"
                :disabled="devicesLoading || selectableDevices.length === 0 || draft.actions.length >= 20"
                @click="addAction"
              >添加动作</button>
            </header>
            <p v-if="devicesLoading" class="scene-editor__note" role="status">正在加载可控制设备…</p>
            <p v-else-if="deviceError" class="scene-editor__note" role="status">
              设备加载失败。
              <button class="scene-editor__link" type="button" @click="emit('retryDevices')">重试</button>
            </p>
            <p v-else-if="selectableDevices.length === 0" class="scene-editor__note">
              请先在户型中放置支持控制的设备。
            </p>
            <p v-else-if="draft.actions.length === 0" class="scene-editor__note">添加设备动作后即可执行场景。</p>
            <p v-if="draft.actions.length >= 20" class="scene-editor__note">已达到 20 个动作上限。</p>

            <div v-if="selected" class="scene-editor__steps">
              <ol ref="actionList" class="scene-editor__list">
                <li v-for="(action, index) in draft.actions" :key="action.key">
                  <button type="button" :aria-pressed="selectedKey === action.key" @click="selectAction(action.key)">
                    <span class="scene-editor__number">{{ index + 1 }}</span>
                    <span>
                      <strong>{{ rowTitle(action) }}</strong>
                      <small v-if="rowDescription(action)">{{ rowDescription(action) }}</small>
                    </span>
                  </button>
                </li>
              </ol>

              <section ref="actionDetail" class="scene-editor__detail" :aria-label="`第 ${selectedIndex + 1} 步`">
                <header class="scene-editor__detail-head">
                  <h4>第 {{ selectedIndex + 1 }} 步</h4>
                  <div class="scene-editor__step-tools">
                    <button type="button" :disabled="selectedIndex === 0" @click="moveAction(-1, $event)">上移</button>
                    <button type="button" :disabled="selectedIndex === draft.actions.length - 1" @click="moveAction(1, $event)">下移</button>
                    <button type="button" class="scene-editor__remove" @click="removeAction">移除</button>
                  </div>
                </header>
                <div class="scene-editor__fields">
                  <label class="scene-editor__wide">
                    设备
                    <select :value="selected.deviceId" required @change="changeDevice(selected, $event)">
                      <option value="" disabled>请选择设备</option>
                      <option
                        v-if="selected.deviceId && !selectableDevices.some(device => device.deviceId === selected?.deviceId)"
                        :value="selected.deviceId"
                        disabled
                      >当前设备不可用</option>
                      <option v-for="device in selectableDevices" :key="device.deviceId" :value="device.deviceId">
                        {{ deviceLabel(device) }}
                      </option>
                    </select>
                  </label>
                  <label v-if="selected.deviceId">
                    动作
                    <select :value="selected.actionType" @change="changeType(selected, $event)">
                      <option v-for="type in supportedActionTypes(selected.deviceId)" :key="type" :value="type">
                        {{ sceneActionLabels[type] }}
                      </option>
                    </select>
                  </label>
                  <label>
                    执行前延时（秒）
                    <input v-model.number="selected.delaySeconds" type="number" min="0" max="600" step="any" required>
                  </label>
                  <template v-if="selected.deviceId && selected.actionType === 'device_command'">
                    <label>
                      控制项
                      <select :value="selected.capability" required @change="setCapability(selected, ($event.target as HTMLSelectElement).value)">
                        <option value="" disabled>请选择控制项</option>
                        <option v-for="item in writableCapabilities(selected.deviceId)" :key="item.key" :value="item.key">
                          {{ capabilityLabel(item.key) }}
                        </option>
                      </select>
                    </label>
                    <label v-if="activeCapability?.valueType === 'boolean'">
                      设为
                      <select v-model="selected.value" required>
                        <option :value="null" disabled>请选择</option>
                        <option :value="true">开启</option>
                        <option :value="false">关闭</option>
                      </select>
                    </label>
                    <label v-else-if="activeCapability?.valueType === 'enum'">
                      设为
                      <select v-model="selected.value" required>
                        <option :value="null" disabled>请选择</option>
                        <option v-for="option in activeCapability.options" :key="option" :value="option">
                          {{ valueLabel(activeCapability.key, option) }}
                        </option>
                      </select>
                    </label>
                    <label v-else-if="activeCapability?.valueType === 'number'">
                      设为{{ activeCapability.unit ? `（${activeCapability.unit}）` : '' }}
                      <input
                        v-model.number="selected.value"
                        type="number"
                        :min="activeCapability.minimum ?? undefined"
                        :max="activeCapability.maximum ?? undefined"
                        step="any"
                        required
                      >
                    </label>
                  </template>
                  <template v-else-if="selected.deviceId && selected.actionType === 'dynamic_temperature'">
                    <label>
                      夏季目标（°C）
                      <input v-model.number="selected.coolTargetC" type="number" min="24" max="28" step="any" required>
                    </label>
                    <label>
                      冬季目标（°C）
                      <input v-model.number="selected.heatTargetC" type="number" min="18" max="22" step="any" required>
                    </label>
                    <label>
                      读数有效期（分钟）
                      <input v-model.number="selected.freshnessMinutes" type="number" min="1" max="1440" required>
                    </label>
                  </template>
                  <label
                    v-else-if="selected.deviceId && selected.actionType === 'stop_temperature'"
                    class="scene-editor__check scene-editor__wide"
                  >
                    <input v-model="selected.powerOff" type="checkbox">
                    结束时关闭空调
                  </label>
                </div>
              </section>
            </div>
          </section>
        </fieldset>
      </div>

      <footer class="scene-editor__foot">
        <p v-if="validationError || error" class="scene-editor__error" role="alert">{{ validationError || error }}</p>
        <div class="scene-editor__foot-actions">
          <button type="button" class="scene-editor__quiet" :disabled="saving" @click="close">取消</button>
          <button type="submit" class="scene-editor__save" :disabled="saving">
            {{ saving ? '保存中…' : scene ? '保存修改' : '创建场景' }}
          </button>
        </div>
      </footer>
    </form>
  </dialog>
</template>

<style scoped lang="scss" src="./SceneEditor.scss"></style>
