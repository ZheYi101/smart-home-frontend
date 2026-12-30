<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppIcon from '@/components/ui/AppIcon/AppIcon.vue'
import { formError, HttpError } from '@/services/http/client'
import { useLayoutStore } from '@/stores/layout'
import { useSceneStore } from '@/stores/scenes'
import { useSessionStore } from '@/stores/session'
import { useDeviceStore } from '@/stores/devices'
import type { EnvironmentReading, InjectEnvironmentPayload, ManualHold, RoomAutomation } from '@/types/scene'
import type { DeviceSnapshot } from '@/types/device'
import { deviceSummary } from '@/utils/deviceDisplay'
import {
  duration, isStale, outcomeText, presets, presetSample, ruleError, seasonText, timeLabel, triggerText,
} from '@/utils/roomEnvironment'
import ReadingEditor from './ReadingEditor.vue'
import RuleEditor from './RuleEditor.vue'
import ReadingHistory from './ReadingHistory.vue'

const props = defineProps<{ initialRoom?: string; floorId?: string }>()
const emit = defineEmits<{ room: [id: string]; busy: [working: boolean] }>()
const layout = useLayoutStore()
const scenes = useSceneStore()
const session = useSessionStore()
const devices = useDeviceStore()
const rooms = computed(() => layout.floors.filter(floor => !props.floorId || floor.id === props.floorId)
  .flatMap(floor => floor.rooms.map(room => ({
    id: room.id, name: layout.floors.length > 1 ? floor.name + ' · ' + room.name : room.name,
  }))))
const tabs = [
  { key: 'now', label: '实况' }, { key: 'data', label: '模拟读数' },
  { key: 'rules', label: '联动规则' }, { key: 'history', label: '记录' },
] as const
const tab = ref<typeof tabs[number]['key']>('now')
const selected = ref(props.initialRoom ?? '')
const reading = computed(() => scenes.environment.find(r => r.roomId === selected.value))
const rules = computed(() => reading.value?.automation)
const now = ref(Date.now())
const stale = computed(() => !!reading.value && isStale(reading.value, now.value))
const busy = ref('')
const notice = ref('')
const error = ref('')
const activeDevices = computed(() => devices.deviceList.filter(d => d.roomId === selected.value &&
  ['builtin.light', 'builtin.air_conditioner'].includes(d.typeId)))
const cards = computed(() => activeDevices.value.map(device => ({
  device,
  decision: reading.value?.lastRun?.results.find(entry => entry.deviceId === device.deviceId),
  hold: reading.value?.holds?.find(entry => entry.deviceId === device.deviceId && Date.parse(entry.until) > now.value),
  temperature: scenes.sessions.find(s => s.deviceId === device.deviceId),
})))
const measurements = computed(() => {
  const value = reading.value
  return [
    { icon: 'temperature', label: '室温', value: value?.indoorTemperature ?? '—', unit: '°C' },
    { icon: 'droplet', label: '湿度', value: value?.humidityPercent ?? '—', unit: '%' },
    { icon: 'sun', label: '光照', value: value?.illuminanceLux ?? '—', unit: 'lx' },
    { icon: 'person', label: '人体', value: value?.occupied == null ? '未测' : value.occupied ? '有人' : '无人', unit: '' },
  ] as const
})
const samples = computed(() => rules.value ? presets.map(p => ({
  ...p, sample: presetSample(p.key, selected.value, rules.value!, reading.value),
})) : [])

watch(rooms, list => {
  if (list.some(r => r.id === selected.value)) return
  selected.value = list.find(r => scenes.environment.find(e => e.roomId === r.id)?.automation?.enabled)?.id ??
    list.find(r => devices.deviceList.some(d => d.roomId === r.id && d.typeId === 'builtin.air_conditioner'))?.id ??
    list[0]?.id ?? ''
}, { immediate: true })
watch(selected, id => {
  tab.value = 'now'
  notice.value = error.value = ''
  if (id) emit('room', id)
}, { immediate: true })
watch(busy, value => emit('busy', !!value))
watch(() => reading.value?.asOf, () => { now.value = Date.now() })
watch(tab, () => { notice.value = error.value = '' }, { flush: 'sync' })
let clock = 0
onMounted(() => {
  clock = window.setInterval(() => { now.value = Date.now() }, 1000)
  void scenes.refreshEnvironment()
})
onUnmounted(() => window.clearInterval(clock))

async function work(key: string, action: () => Promise<EnvironmentReading | void>, message = '') {
  if (busy.value) return
  notice.value = error.value = ''
  busy.value = key
  try {
    const updated = await action()
    tab.value = 'now'
    now.value = Date.now()
    notice.value = message
    const failures = updated?.lastRun?.results.filter(item => item.outcome === 'failed')
    if ((updated?.automation?.enabled || updated?.lastRun?.trigger === 'once') && failures?.length) {
      error.value = '部分设备未完成操作，请查看下方原因。'
    }
    // 命令状态通过 WebSocket 更新。断线时也取一次确认快照。
    if (updated && devices.connection !== 'open') await devices.load()
  } catch (cause) {
    error.value = formError(cause, '操作未完成，请稍后重试。')
    if (cause instanceof HttpError && cause.status === 409) await scenes.refreshEnvironment()
  } finally {
    busy.value = ''
  }
}

function save(next: RoomAutomation) {
  const invalid = ruleError(next)
  if (invalid) { error.value = invalid; return }
  void work('rules', () => scenes.configureRoom(selected.value, next),
    next.enabled ? '已按新规则开启联动，手动操作随时优先。' : '规则已保存，自动联动已关闭。')
}

function inject(sample: InjectEnvironmentPayload, key = 'manual') {
  void work(key, () => scenes.inject(sample), !rules.value?.enabled && !sample.adaptive
    ? '读数已更新。开启联动后会按最新读数调节设备。' : '')
}
function resume(hold: ManualHold) {
  void work('resume-' + hold.deviceId, () => scenes.resumeDevice(selected.value, hold), '已交回自动控制。')
}
function toggle(device: DeviceSnapshot) {
  void work(device.deviceId, async () => {
    const result = await devices.sendCommand(device.deviceId, 'power', !device.values.power)
    if (result.status !== 'succeeded') throw new Error(result.reason || '设备未确认，请重试。')
    await scenes.refreshEnvironment()
  })
}
</script>

<template>
  <div class="room-env">
    <p v-if="!rooms.length" class="hint">在户型设计中画好并保存房间，就能设置环境联动。</p>
    <template v-else>
      <div class="room-env__line">
        <select v-model="selected" class="select room-env__room" aria-label="环境房间" :disabled="!!busy">
          <option v-for="room in rooms" :key="room.id" :value="room.id">{{ room.name }}</option>
        </select>
        <button v-if="rules && session.admin && tab !== 'rules'" class="room-env__switch" role="switch" aria-label="房间自动联动"
          :aria-checked="rules.enabled" :disabled="!!busy" @click="save({ ...rules, enabled: !rules.enabled })">
          {{ rules.enabled ? '自动联动' : '开启联动' }}<i aria-hidden="true"></i>
        </button>
      </div>
      <template v-if="reading && rules">
        <section class="room-env__measure" aria-label="环境读数">
          <div v-for="m in measurements" :key="m.label">
            <span><AppIcon :name="m.icon" :size="15" />{{ m.label }}</span>
            <b>{{ m.value }}<small v-if="m.unit && m.value !== '—'">{{ m.unit }}</small></b>
          </div>
        </section>
        <div v-if="reading.observedAt" class="room-env__caption">
          <span>{{ reading.season ? seasonText[reading.season] + ' · ' : '' }}室外 {{ reading.outdoorTemperature ?? '—' }}°C</span>
          <span :class="{ 'room-env__warn': stale }">{{ stale ? '已过期' : reading.source === 'simulation' ? '模拟' : '更新' }} · {{ timeLabel(reading.observedAt, stale) }}</span>
        </div>
        <p v-else class="hint">还没有读数。选择下方情境，或在「模拟读数」中填写。</p>
        <nav class="room-env__tabs" aria-label="房间环境功能">
          <button v-for="item in tabs.filter(t => session.admin || ['now', 'history'].includes(t.key))"
            :key="item.key" type="button" :aria-pressed="tab === item.key" :disabled="!!busy"
            @click="tab = item.key">{{ item.label }}</button>
        </nav>
        <p v-if="error" class="room-env__error" role="alert">{{ error }}</p>
        <p v-else-if="notice" class="room-env__notice" role="status">{{ notice }}</p>
        <template v-if="tab === 'now'">
          <template v-if="session.admin">
            <div class="room-env__line">
              <strong>快捷模拟</strong>
              <small>{{ rules.enabled ? '应用读数并联动' : '仅更新读数' }}</small>
            </div>
            <div class="room-env__presets">
              <button v-for="p in samples" :key="p.key" :disabled="!!busy" :aria-label="'模拟' + p.title"
                :title="(p.sample.occupied ? '有人' : '无人') + ' · ' + p.sample.illuminanceLux + ' lx · ' + p.sample.humidityPercent + '%'"
                :aria-busy="busy === p.key" @click="inject(p.sample, p.key)">
                <span><AppIcon :name="p.icon" :size="16" />{{ p.title }}</span>
                <small>{{ p.key === 'away' ? '暗且潮湿' : p.key === 'wet' ? p.sample.humidityPercent + '%' : p.sample.illuminanceLux + ' lx' }}</small>
              </button>
            </div>
          </template>
          <div v-if="stale && reading.observedAt" class="room-env__warn">已超过 30 分钟，自动联动等待新读数。</div>
          <div class="room-env__line room-env__subhead">
            <strong>灯与空调</strong>
            <small v-if="reading.lastRun">{{ triggerText[reading.lastRun.trigger] }} · {{ timeLabel(reading.lastRun.at) }}</small>
          </div>
          <p v-if="!cards.length && devices.loaded" class="hint">这里还没有智能灯或空调。可以在户型设计中添加并保存。</p>
          <div v-for="{ device, hold, decision, temperature } in cards" :key="device.deviceId" class="room-env__device">
            <div class="room-env__line">
              <i :class="{ lit: device.online && !!device.values.power }">
                <AppIcon :name="device.typeId === 'builtin.light' ? 'lamp' : 'air'" :size="20" />
              </i>
              <div><strong>{{ device.name }}</strong><small>{{ deviceSummary(device) }}</small></div>
              <button class="room-env__switch" role="switch" :aria-label="device.name + '电源'"
                :aria-checked="device.values.power === true"
                :disabled="!!busy || !device.online || !!devices.pending[device.deviceId]" @click="toggle(device)">
                <i aria-hidden="true"></i>
              </button>
            </div>
            <div v-if="hold" class="room-env__hold">
              <span class="room-env__sr">{{ device.name }}</span>
              <b>手动接管 · {{ duration(hold.until, now, rules.manualMinutes) }}</b>
              <AppButton v-if="session.admin" variant="ghost" size="sm" :disabled="!!busy" @click="resume(hold)">恢复自动</AppButton>
            </div>
            <p v-else-if="temperature" class="room-env__decision">
              自动温控优先 · {{ temperature.mode === 'cool' ? '制冷' : '制热' }} {{ temperature.targetC }}°C
              <span v-if="decision?.outcome === 'temperature' && (reading.humidityPercent ?? 0) >= rules.dryAtPercent && rules.drying">，暂不切换到除湿</span>
            </p>
            <p v-else-if="decision && (rules.enabled || reading.lastRun?.trigger === 'once')" class="room-env__decision"
              :class="{ 'room-env__error': decision.outcome === 'failed' }">
              <b>{{ outcomeText[decision.outcome] }}</b> · {{ decision.reason }}
            </p>
          </div>
          <p v-if="rules.enabled && cards.length" class="hint">手动调节后，该设备暂停联动 {{ rules.manualMinutes }} 分钟。</p>
        </template>
        <ReadingEditor v-else-if="tab === 'data'" :key="selected" :reading="reading" :busy="!!busy" @submit="inject" />
        <RuleEditor v-else-if="tab === 'rules'" :key="selected" :rules="rules" :busy="!!busy" @save="save" />
        <ReadingHistory v-else :key="selected" :reading="reading" />
      </template>
      <p v-else-if="scenes.loading" class="hint">正在读取房间环境…</p>
      <div v-else class="room-env__stack">
        <p role="alert">无法获取这个房间的联动设置。请先保存户型并确认后端已更新。</p>
        <AppButton @click="scenes.load">重新读取</AppButton>
      </div>
    </template>
  </div>
</template>

<style lang="scss" src="./RoomEnvironment.scss"></style>
