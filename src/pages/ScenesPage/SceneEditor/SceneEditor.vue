<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import { useCatalogStore } from '@/stores/catalog'
import { useDeviceStore } from '@/stores/devices'
import { useSceneStore } from '@/stores/scenes'
import type { DeviceSnapshot } from '@/types/device'
import type { Scene, SceneActionType } from '@/types/scene'

const props = defineProps<{
  scene: Scene | null
}>()
const emit = defineEmits<{ close: []; saved: [scene: Scene] }>()

const sceneStore = useSceneStore()
const deviceStore = useDeviceStore()
const catalogStore = useCatalogStore()
const error = ref('')
const busy = ref(false)

interface ActionDraft {
  actionType: SceneActionType
  deviceId: string
  capability: string
  value: string
  delayMs: string
  parametersText: string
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

function capabilityOptions(deviceId: string): string[] {
  const device = deviceStore.devices[deviceId]
  if (!device) return []
  const type = catalogStore.deviceTypesById.get(device.typeId)
  return type?.capabilities.filter(capability => capability.writable).map(capability => capability.key) ?? []
}

function blankAction(): ActionDraft {
  const device = deviceOptions.value[0]
  return {
    actionType: 'device_command',
    deviceId: device?.deviceId ?? '',
    capability: device ? capabilityOptions(device.deviceId)[0] ?? '' : '',
    value: '',
    delayMs: '0',
    parametersText: '{}',
  }
}

function loadScene(scene: Scene | null): void {
  form.name = scene?.name ?? ''
  form.enabled = scene?.enabled ?? true
  form.requireConfirmedEmpty = scene?.conditions.requireConfirmedEmpty ?? false
  form.requireAnyDeviceOnline = scene?.conditions.requireAnyDeviceOnline ?? false
  form.actions = scene?.actions.length
    ? scene.actions.map(action => ({
      actionType: action.actionType,
      deviceId: action.deviceId,
      capability: action.capability ?? '',
      value: action.value === undefined || action.value === null ? '' : JSON.stringify(action.value),
      delayMs: String(action.delayMs ?? 0),
      parametersText: JSON.stringify(action.parameters ?? {}, null, 2),
    }))
    : [blankAction()]
}

watch(() => props.scene, loadScene, { immediate: true })
watch(deviceOptions, () => {
  if (!form.actions.length) form.actions = [blankAction()]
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

function onDeviceChange(action: ActionDraft): void {
  const options = capabilityOptions(action.deviceId)
  if (!options.includes(action.capability)) action.capability = options[0] ?? ''
}

function parseValue(text: string): unknown {
  const trimmed = text.trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed)
  } catch {
    return trimmed
  }
}

async function submit(): Promise<void> {
  error.value = ''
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
      let parameters: Record<string, unknown> = {}
      if (action.parametersText.trim()) {
        try {
          parameters = JSON.parse(action.parametersText)
        } catch {
          throw new Error(`第 ${index + 1} 个动作的参数不是合法 JSON`)
        }
      }
      return {
        actionType: action.actionType,
        deviceId: action.deviceId,
        capability: action.actionType === 'device_command' ? action.capability : null,
        value: action.actionType === 'device_command' ? parseValue(action.value) : null,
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
    error.value = cause instanceof Error ? cause.message : '保存场景失败'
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
          <AppButton size="sm" variant="secondary" @click="addAction">添加动作</AppButton>
        </div>

        <div v-for="(action, index) in form.actions" :key="index" class="scene-editor__action">
          <div class="scene-editor__action-head">
            <span class="pill">{{ index + 1 }}</span>
            <select v-model="action.actionType" class="select">
              <option value="device_command">设备命令</option>
              <option value="dynamic_temperature">动态温控</option>
              <option value="stop_temperature">停止温控</option>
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
                <option v-for="device in deviceOptions" :key="device.deviceId" :value="device.deviceId">
                  {{ device.name }}
                </option>
              </select>
            </label>
            <label class="field">
              延迟 (ms)
              <input v-model="action.delayMs" class="input" type="number" min="0" step="500" />
            </label>
          </div>

          <div v-if="action.actionType === 'device_command'" class="field-row">
            <label class="field">
              能力
              <select v-model="action.capability" class="select">
                <option v-for="capability in capabilityOptions(action.deviceId)" :key="capability" :value="capability">
                  {{ capability }}
                </option>
              </select>
            </label>
            <label class="field">
              目标值
              <input v-model="action.value" class="input" placeholder="true / 70 / cool" />
            </label>
          </div>

          <label v-if="action.actionType !== 'device_command'" class="field">
            参数（JSON）
            <textarea v-model="action.parametersText" class="textarea scene-editor__code" rows="3" spellcheck="false"></textarea>
          </label>
          <p v-else class="hint">目标值按 JSON 解析；文本按字符串发送，例如 true、70、cool。</p>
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
