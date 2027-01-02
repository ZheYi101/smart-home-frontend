<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import { useCatalogStore } from '@/stores/catalog'
import { useLayoutStore } from '@/stores/layout'
import { awayTarget, missingAwayDevices } from '@/utils/awayActions'
import { locationLabel } from '@/utils/panorama'
import { useDeviceStore } from '@/stores/devices'
import { useSceneStore } from '@/stores/scenes'
import { capabilityLabel, optionLabel } from '@/utils/deviceDisplay'
import { ROBOT_ACTIONS, ROBOT_TYPE_ID, robotActionLabels, type RobotSceneAction } from '@/components/scenes/sceneLabels'
import { formError } from '@/services/http/client'
import type { DeviceSnapshot } from '@/types/device'
import type { RobotZone } from '@/types/robot'
import type { Scene, SceneActionType } from '@/types/scene'

const props = defineProps<{
  scene: Scene | null
}>()
const emit = defineEmits<{ close: []; saved: [scene: Scene] }>()

const sceneStore = useSceneStore()
const layout = useLayoutStore()
const deviceStore = useDeviceStore()
const catalogStore = useCatalogStore()
const error = ref('')
const busy = ref(false)

interface ActionDraft {
  actionType: SceneActionType
  deviceId: string
  capability: string
  value: unknown
  delayMs: number
  coolTargetC: number
  heatTargetC: number
  freshnessMinutes: number
  powerOff: boolean
  reason: string
  roomIds: string[]
  // 开始清扫带的划区：编辑器原样保留、随保存写回，不在界面里新建（划区在首页的俯视图上做）。
  zones: RobotZone[]
}

const form = reactive({
  name: '',
  enabled: true,
  requireConfirmedEmpty: false,
  requireAnyDeviceOnline: false,
  actions: [] as ActionDraft[],
})

const isEdit = computed(() => Boolean(props.scene))
const deviceOptions = computed<DeviceSnapshot[]>(() => deviceStore.deviceList)

const missing = computed(() => props.scene?.kind === 'away'
  ? missingAwayDevices(deviceOptions.value, form.actions) : [])

function completeAway() {
  const extra = missing.value.slice(0, Math.max(0, 20 - form.actions.length)).map(device => ({
    ...temperatureFields(), ...awayTarget(device), reason: '离家时结束自动温控', roomIds: [], zones: [],
  }))
  form.actions.push(...extra)
}

function capabilityOptions(deviceId: string): string[] {
  const device = deviceStore.devices[deviceId]
  if (!device) return []
  const type = catalogStore.deviceTypesById.get(device.typeId)
  return type?.capabilities.filter(capability => capability.writable).map(capability => capability.key) ?? []
}

function getCapability(action: ActionDraft) {
  const device = deviceStore.devices[action.deviceId]
  return device && catalogStore.deviceTypesById.get(device.typeId)?.capabilities
    .find(cap => cap.writable && cap.key === action.capability)
}

// 设备可能还没加载、或这个动作类型当下没有可选设备：空值一律按「不是机器人」处理，不能抛错。
function isRobot(device: DeviceSnapshot | undefined) {
  return device?.typeId === ROBOT_TYPE_ID
}

function targets(action: ActionDraft) {
  return deviceOptions.value.filter(device => {
    // 扫地机器人没有可写能力，只能作为机器人指令动作的目标。
    if (action.actionType === 'robot_command') return isRobot(device)
    if (isRobot(device)) return false
    const options = capabilityOptions(device.deviceId)
    if (action.actionType === 'device_command') return options.length > 0
    return options.includes('targetTemperature')
      && (action.actionType === 'stop_temperature' || options.includes('mode'))
  })
}

function robotRooms(action: ActionDraft) {
  const device = deviceStore.devices[action.deviceId]
  if (!device) return []
  return layout.floors.find(floor => floor.id === device.floorId)?.rooms ?? []
}

function robotFloorName(action: ActionDraft) {
  const device = deviceStore.devices[action.deviceId]
  const name = layout.floors.find(floor => floor.id === device?.floorId)?.name
  return name ? '整个「' + name + '」' : '整层'
}

// 场景里存着、但机器人所在楼层已经没有的房间（房间被删了，或机器人搬到了别的楼层）：
// 列出来让用户看得见、取消得了，不能静默带着保存、也不能悄悄删掉。
function staleRoomIds(action: ActionDraft): string[] {
  if (!deviceStore.devices[action.deviceId] || !layout.floors.length) return []
  const rooms = robotRooms(action)
  return action.roomIds.filter(id => !rooms.some(room => room.id === id))
}

function readZones(raw: unknown): RobotZone[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap(item => {
    const zone = item as Partial<RobotZone> | null
    const values = zone ? [zone.xCm, zone.yCm, zone.widthCm, zone.depthCm] : []
    return values.length === 4 && values.every(value => typeof value === 'number' && Number.isFinite(value))
      ? [zone as RobotZone] : []
  })
}

function temperatureFields(parameters: Record<string, unknown> = {}) {
  const strategy = parameters.strategy as Record<string, number> | undefined
  return {
    coolTargetC: strategy?.coolTargetC ?? 26,
    heatTargetC: strategy?.heatTargetC ?? 20,
    freshnessMinutes: strategy?.freshnessMinutes ?? 30,
    powerOff: parameters.powerOff !== false,
    reason: String(parameters.reason ?? ''),
  }
}

function blankAction(): ActionDraft {
  const action: ActionDraft = {
    actionType: 'device_command', deviceId: '', capability: '', value: null, delayMs: 0, roomIds: [], zones: [],
    ...temperatureFields(),
  }
  selectType(action)
  return action
}

function loadScene(scene: Scene | null): void {
  form.name = scene?.name ?? ''
  form.enabled = scene?.enabled ?? true
  form.requireConfirmedEmpty = scene?.conditions.requireConfirmedEmpty ?? false
  form.requireAnyDeviceOnline = scene?.conditions.requireAnyDeviceOnline ?? false
  form.actions = scene
    ? scene.actions.map(action => ({
      actionType: action.actionType,
      deviceId: action.deviceId,
      capability: action.capability ?? '',
      value: action.value,
      delayMs: action.delayMs ?? 0,
      roomIds: Array.isArray(action.parameters.roomIds)
        ? action.parameters.roomIds.filter((id): id is string => typeof id === 'string')
        : [],
      zones: readZones(action.parameters.zones),
      ...temperatureFields(action.parameters),
    }))
    : [blankAction()]
}

watch(() => props.scene, loadScene, { immediate: true })
watch(deviceOptions, () => {
  for (const action of form.actions) {
    if (!action.deviceId) selectType(action)
  }
}, { immediate: true })

function addAction(): void {
  form.actions = [...form.actions, blankAction()]
}

function removeAction(index: number): void {
  form.actions = form.actions.filter((_, current) => current !== index)
}

function moveAction(index: number, offset: number): void {
  const target = index + offset
  if (target < 0 || target >= form.actions.length) return
  const next = [...form.actions]
  const [moved] = next.splice(index, 1)
  next.splice(target, 0, moved)
  form.actions = next
}

function selectType(action: ActionDraft) {
  const choices = targets(action)
  if (!choices.some(device => device.deviceId === action.deviceId)) action.deviceId = choices[0]?.deviceId ?? ''
  onDeviceChange(action)
}

function onDeviceChange(action: ActionDraft) {
  // 选中扫地机器人时切到机器人指令；换成普通设备则退回设备命令。
  if (isRobot(deviceStore.devices[action.deviceId])) {
    action.actionType = 'robot_command'
    if (!ROBOT_ACTIONS.includes(action.capability as RobotSceneAction)) action.capability = 'start'
    // 清扫范围（房间与划区）只对原来那台机器人所在的楼层有意义：换了设备就清掉，免得旧楼层的房间随保存提交。
    action.roomIds = []
    action.zones = []
    resetValue(action)
    return
  }
  if (action.actionType === 'robot_command') action.actionType = 'device_command'
  const options = capabilityOptions(action.deviceId)
  if (!options.includes(action.capability)) action.capability = options[0] ?? ''
  resetValue(action)
}

function resetValue(action: ActionDraft) {
  action.value = getCapability(action)?.defaultValue ?? null
}

function parametersOf(action: ActionDraft, index: number): Record<string, unknown> {
  const label = '第 ' + (index + 1) + ' 个动作'
  if (!Number.isInteger(action.delayMs) || action.delayMs < 0 || action.delayMs > 600000) {
    throw new Error(label + '的延迟应为 0 至 600000 毫秒的整数。')
  }
  if (action.actionType === 'dynamic_temperature') {
    const { coolTargetC, heatTargetC, freshnessMinutes } = action
    if (!(coolTargetC >= 24 && coolTargetC <= 28 && heatTargetC >= 18 && heatTargetC <= 22)) {
      throw new Error(label + '的夏季目标须在 24～28°C，冬季目标须在 18～22°C。')
    }
    if (!Number.isInteger(freshnessMinutes) || freshnessMinutes < 1 || freshnessMinutes > 1440) {
      throw new Error(label + '的有效期须为 1～1440 分钟的整数。')
    }
    return { strategy: { coolTargetC, heatTargetC, freshnessMinutes } }
  }
  if (action.actionType === 'stop_temperature') {
    return { powerOff: action.powerOff, reason: action.reason.trim() }
  }
  if (action.actionType === 'robot_command') {
    // 只有开始清扫携带清扫范围（房间 + 划区取并集），缺省表示机器人所在的整层。
    if (action.capability !== 'start') return {}
    return { roomIds: action.roomIds, ...(action.zones.length ? { zones: action.zones } : {}) }
  }
  const cap = getCapability(action)
  if (!cap) throw new Error(label + '的设备能力不可用。')
  if (cap.valueType === 'number' && (typeof action.value !== 'number'
    || action.value < (cap.minimum ?? -Infinity) || action.value > (cap.maximum ?? Infinity))) {
    throw new Error(label + '的目标值超出范围。')
  }
  return {}
}

async function submit(): Promise<void> {
  error.value = ''
  if (form.actions.length > 20) {
    error.value = '一个场景最多支持 20 个动作。'
    return
  }
  if (!form.name.trim()) {
    error.value = '请填写场景名称。'
    return
  }
  for (const [index, action] of form.actions.entries()) {
    if (!action.deviceId) {
      error.value = `第 ${index + 1} 个动作缺少设备。`
      return
    }
    if (action.actionType === 'device_command' && !action.capability) {
      error.value = `第 ${index + 1} 个动作缺少能力。`
      return
    }
  }
  busy.value = true
  try {
    const actions = form.actions.map((action, index) => {
      const parameters = parametersOf(action, index)
      return {
        actionType: action.actionType,
        deviceId: action.deviceId,
        capability: action.actionType === 'device_command' || action.actionType === 'robot_command'
          ? action.capability : null,
        value: action.actionType === 'device_command' ? action.value : null,
        delayMs: Number(action.delayMs) || 0,
        parameters,
      }
    })
    const payload = {
      name: form.name.trim(),
      enabled: form.enabled,
      conditions: {
        requireConfirmedEmpty: form.requireConfirmedEmpty,
        requireAnyDeviceOnline: form.requireAnyDeviceOnline,
      },
      actions,
    }
    const saved = props.scene
      ? await sceneStore.save(props.scene.id, payload)
      : await sceneStore.create(payload)
    emit('saved', saved)
  } catch (cause) {
    error.value = formError(cause, '保存场景失败')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <AppDialog
    :title="isEdit ? '编辑场景' : '新增场景'"
    size="wide"
    :busy="busy"
    @close="emit('close')"
  >
    <div class="scene-editor">
      <div class="field-row">
        <label class="field">
          场景名称
          <input v-model="form.name" class="input" placeholder="回家 / 离家 / 睡眠" />
        </label>
        <label class="field scene-editor__check">
          <span>启用</span>
          <input v-model="form.enabled" type="checkbox" />
        </label>
      </div>

      <fieldset class="scene-editor__conditions">
        <legend>执行条件</legend>
        <label>
          <input v-model="form.requireConfirmedEmpty" type="checkbox" />
          需要所有房间确认无人
        </label>
        <label>
          <input v-model="form.requireAnyDeviceOnline" type="checkbox" />
          需要至少一台设备在线
        </label>
      </fieldset>

      <div class="scene-editor__actions">
        <div class="scene-editor__actions-head">
          <strong>动作（按顺序执行）</strong>
          <AppButton size="sm" variant="secondary" :disabled="form.actions.length >= 20" @click="addAction">添加动作</AppButton>
        </div>

        <div v-if="missing.length" class="scene-editor__suggest">
          <p>另有 {{ missing.length }} 台灯、空调或窗帘尚未纳入离家场景。</p>
          <p class="hint">{{ missing.map(d => d.name).join('、') }}</p>
          <p v-if="form.actions.length + missing.length > 20" class="hint">最多 20 个动作，当前可再加入 {{ 20 - form.actions.length }} 台。</p>
          <AppButton v-if="form.actions.length < 20" variant="soft" size="sm" @click="completeAway">
            补充关闭动作（{{ Math.min(missing.length, 20 - form.actions.length) }}）
          </AppButton>
        </div>
        <div v-for="(action, index) in form.actions" :key="index" class="scene-editor__action">
          <div class="scene-editor__action-head">
            <span class="pill">{{ index + 1 }}</span>
            <select v-model="action.actionType" class="select" @change="selectType(action)">
              <option value="device_command">设备命令</option>
              <option value="dynamic_temperature">动态温控</option>
              <option value="stop_temperature">停止温控</option>
              <option value="robot_command">机器人指令</option>
            </select>
            <div class="scene-editor__action-tools">
              <AppButton size="sm" variant="ghost" :disabled="index === 0" @click="moveAction(index, -1)">上移</AppButton>
              <AppButton size="sm" variant="ghost" :disabled="index === form.actions.length - 1" @click="moveAction(index, 1)">下移</AppButton>
              <AppButton size="sm" variant="danger" @click="removeAction(index)">移除</AppButton>
            </div>
          </div>

          <div class="field-row">
            <label class="field">
              设备
              <select v-model="action.deviceId" class="select" @change="onDeviceChange(action)">
                <option v-if="!targets(action).length" value="">没有符合条件的设备</option>
                <option v-for="device in targets(action)" :key="device.deviceId" :value="device.deviceId">
                  {{ locationLabel(layout.floors, device) }} {{ device.name }}
                </option>
              </select>
            </label>
            <label class="field">
              延迟 (ms)
              <input v-model.number="action.delayMs" class="input" type="number" min="0" max="600000" step="1" />
            </label>
          </div>

          <div v-if="action.actionType === 'device_command'" class="field-row">
            <label class="field">
              能力
              <select v-model="action.capability" class="select" @change="resetValue(action)">
                <option v-for="capability in capabilityOptions(action.deviceId)" :key="capability" :value="capability">
                  {{ capabilityLabel(capability) }}
                </option>
              </select>
            </label>
            <label class="field">
              目标值
              <select v-if="getCapability(action)?.valueType === 'boolean'" v-model="action.value" class="select">
                <option :value="true">{{ action.capability === 'locked' ? '上锁' : '开启' }}</option>
                <option :value="false">{{ action.capability === 'locked' ? '解锁' : '关闭' }}</option>
              </select>
              <select v-else-if="getCapability(action)?.valueType === 'enum'" v-model="action.value" class="select">
                <option v-for="value in getCapability(action)?.options ?? []" :key="value" :value="value">{{ optionLabel(value) }}</option>
              </select>
              <input v-else v-model.number="action.value" class="input" type="number" step="any"
                :min="getCapability(action)?.minimum ?? undefined" :max="getCapability(action)?.maximum ?? undefined" />
            </label>
          </div>
          <div v-else-if="action.actionType === 'dynamic_temperature'" class="field-row">
            <label class="field">夏季目标（24～28°C）
              <input v-model.number="action.coolTargetC" class="input" type="number" min="24" max="28" step="0.5" />
            </label>
            <label class="field">冬季目标（18～22°C）
              <input v-model.number="action.heatTargetC" class="input" type="number" min="18" max="22" step="0.5" />
            </label>
            <label class="field">读数有效期（分钟）
              <input v-model.number="action.freshnessMinutes" class="input" type="number" min="1" max="1440" step="1" />
            </label>
          </div>
          <div v-else-if="action.actionType === 'robot_command'" class="field-row">
            <label class="field">
              机器人指令
              <select v-model="action.capability" class="select">
                <option v-for="entry in ROBOT_ACTIONS" :key="entry" :value="entry">{{ robotActionLabels[entry] }}</option>
              </select>
            </label>
            <div v-if="action.capability === 'start'" class="field">
              <span>清扫范围，不选就扫{{ robotFloorName(action) }}</span>
              <div class="scene-editor__rooms">
                <label v-for="room in robotRooms(action)" :key="room.id">
                  <input v-model="action.roomIds" type="checkbox" :value="room.id" />
                  {{ room.name }}
                </label>
                <label v-for="id in staleRoomIds(action)" :key="id" class="scene-editor__stale">
                  <input v-model="action.roomIds" type="checkbox" :value="id" />
                  已不在本层的房间（{{ id }}），取消勾选即可移除
                </label>
              </div>
              <p v-if="action.deviceId && !robotRooms(action).length && layout.floors.length" class="hint">
                这台机器人所在楼层还没有房间，先去户型编辑页画好房间并保存。
              </p>
              <p v-if="action.zones.length" class="hint">
                另带 {{ action.zones.length }} 块划区
                <AppButton size="sm" variant="ghost" @click="action.zones = []">清除划区</AppButton>
              </p>
            </div>
          </div>
          <div v-else class="field-row">
            <label><input v-model="action.powerOff" type="checkbox" /> 结束温控后关机</label>
            <label class="field">结束原因（可选）
              <input v-model="action.reason" class="input" />
            </label>
          </div>
        </div>
      </div>
    </div>

    <p v-if="error" class="notice notice--error" role="alert">{{ error }}</p>

    <template #footer>
      <AppButton size="sm" variant="ghost" :disabled="busy" @click="emit('close')">取消</AppButton>
      <AppButton size="sm" variant="primary" :loading="busy" @click="submit">保存场景</AppButton>
    </template>
  </AppDialog>
</template>

<style scoped lang="scss" src="./SceneEditor.scss"></style>
