<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import { useDeviceStore } from '@/stores/devices'
import { useLayoutStore } from '@/stores/layout'
import { useCatalogStore } from '@/stores/catalog'
import { useSessionStore } from '@/stores/session'
import { useRobotStore } from '@/stores/robots'
import { parseCommand, type Intent } from '@/utils/voiceCommand'
import { robotActions } from '@/utils/robotOverlay'
import { deviceSummary } from '@/utils/deviceDisplay'
import type { RobotAction } from '@/types/robot'

const emit = defineEmits<{ close: []; select: [id: string] }>()
const devices = useDeviceStore()
const layout = useLayoutStore()
const catalog = useCatalogStore()
const robots = useRobotStore()
const text = ref('')
const busy = ref(false)
const message = ref('')
const prompt = ref(false)
const options = shallowRef<Intent[]>([])
const selected = ref('')
const chosen = computed(() => options.value.find(intent => intent.device.deviceId === selected.value))
const isRobot = computed(() => chosen.value?.key === 'robot')
const session = useSessionStore()
// 成员只能看：机器人指令后端只允许住宅所有者，这里提前把候选锁住并说明原因，而不是等执行时才收到 403。
const robotLocked = (intent: Intent) => intent.key === 'robot' && !session.admin
// 机器人正在执行任务时再说「开始清扫」，后端会先停掉当前任务再从头扫：必须像开门那样二次确认。
const robotRunning = computed(() => {
  const choice = chosen.value
  if (choice?.key !== 'robot' || choice.value !== 'start') return false
  const state = robots.states[choice.device.deviceId]
  return !!state && robotActions(state, true, true).start === 'hidden'
})

function clear() {
  prompt.value = false
  options.value = []
  selected.value = ''
  message.value = ''
}
watch(text, clear)
watch(selected, () => { prompt.value = false })

function parse() {
  return parseCommand(text.value, devices.deviceList, layout.floors, catalog.deviceTypesById)
}

function preview() {
  clear()
  try {
    options.value = parse()
    if (options.value.length === 1) selected.value = options.value[0].device.deviceId
  } catch (error) {
    message.value = error instanceof Error ? error.message : '指令未识别。'
  }
}

async function send() {
  const choice = chosen.value
  if (busy.value || !choice) return
  if ((choice.sensitive || robotRunning.value) && !prompt.value) {
    prompt.value = true
    return
  }
  busy.value = true
  try {
    const id = choice.device.deviceId
    await Promise.all([devices.load(), layout.syncHome()])
    const current = parse().find(intent => intent.device.deviceId === id)
    // 设备指令要求版本与所在位置都没变；机器人一走动这两项就一直在变，只核对名字、动作与清扫范围。
    const stable = !!current && current.device.name === choice.device.name
      && current.value === choice.value && current.key === choice.key
      && (choice.key === 'robot'
        ? JSON.stringify(current.scope ?? null) === JSON.stringify(choice.scope ?? null)
        : current.location === choice.location && current.device.version === choice.device.version)
    if (devices.error || !current?.device.online || !stable) {
      throw new Error('设备状态或位置已变化，请重新识别并核对。')
    }
    emit('select', id)
    if (choice.key === 'robot') {
      // 机器人指令走独立通道，不经过设备能力表。
      const state = await robots.command(id, choice.value as RobotAction, choice.scope ?? null)
      message.value = state ? choice.device.name + ' · ' + choice.description + '，已执行。'
        : robots.error || '机器人指令发送失败'
    } else {
      const result = await devices.sendCommand(id, choice.key, choice.value)
      message.value = result.status === 'succeeded'
        ? choice.device.name + ' · ' + choice.description + '，设备已确认。'
        : result.reason || '命令未完成，请核对设备状态。'
    }
  } catch (error) {
    message.value = error instanceof Error ? error.message : '设备状态已变化，请重新识别。'
  } finally {
    busy.value = false
    options.value = []
    prompt.value = false
  }
}
</script>

<template>
  <AppDialog title="中文指令" :busy="busy" @close="emit('close')">
    <div class="command">
      <label class="field">输入一句话
        <input v-model="text" autofocus class="input" :disabled="busy || prompt" placeholder="把客厅灯的亮度调到 60%" @keydown.enter.prevent="preview" />
      </label>
      <p class="hint">按实际房间和设备名称输入，例如“打开书房灯”“开始打扫”“打扫卧室”“扫地机回充”。一次控制一台设备。</p>
      <p v-if="options.length > 1" class="hint">匹配到多台设备，请选定一台。</p>
      <label v-for="intent in options" :key="intent.device.deviceId" class="command__option">
        <input v-model="selected" type="radio" name="target" :value="intent.device.deviceId"
          :disabled="busy || prompt || !intent.device.online || robotLocked(intent)" />
        <span>
          <strong>{{ intent.device.name }} · {{ intent.description }}</strong>
          <small>{{ intent.location }} · {{ deviceSummary(intent.device) }}</small>
          <small v-if="robotLocked(intent)" class="command__locked">只有住宅所有者能操作机器人</small>
        </span>
      </label>
      <p v-if="prompt && chosen" role="alert" class="notice notice--warn">
        <template v-if="robotRunning">扫地机器人正在执行任务，{{ chosen.description }}会先停止当前清扫再重新开始，请再次确认。</template>
        <template v-else>即将对{{ chosen.location }}的“{{ chosen.device.name }}”执行{{ chosen.description }}，请再次确认。</template>
      </p>
      <p v-if="message" role="status">{{ message }}</p>
    </div>
    <template #footer>
      <AppButton :disabled="busy" @click="prompt ? prompt = false : emit('close')">{{ prompt ? '返回' : '关闭' }}</AppButton>
      <AppButton v-if="!options.length" variant="primary" :disabled="!text.trim()" @click="preview">识别指令</AppButton>
      <AppButton v-else :variant="prompt ? 'danger' : 'primary'"
        :disabled="!chosen?.device.online || (!!chosen && robotLocked(chosen)) || (!isRobot && !!devices.pending[selected])"
        :loading="busy" @click="send">{{ prompt ? '再次确认并执行' : '确认执行' }}</AppButton>
    </template>
  </AppDialog>
</template>

<style scoped lang="scss" src="./CommandDialog.scss"></style>
