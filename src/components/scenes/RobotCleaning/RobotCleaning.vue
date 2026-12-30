<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import { useDeviceStore } from '@/stores/devices'
import { useRobotStore } from '@/stores/robots'
import { ROBOT_STATUS_TEXT, type RobotAction } from '@/types/robot'

const props = defineProps<{ floorId?: string }>()
const emit = defineEmits<{ busy: [working: boolean] }>()
const robots = useRobotStore()
const devices = useDeviceStore()
const chosen = ref('')
const list = computed(() => robots.forFloor(props.floorId).length
  ? robots.forFloor(props.floorId) : robots.list)

watch(() => list.value.map(entry => entry.deviceId).join(','), ids => {
  if (ids.split(',').includes(chosen.value)) return
  chosen.value = ids.split(',')[0] ?? ''
}, { immediate: true })
watch(() => robots.busy, value => emit('busy', !!value))

const current = computed(() => robots.states[chosen.value] ?? null)
const plan = computed(() => robots.plans[chosen.value] ?? null)
const online = computed(() => {
  const device = devices.devices[chosen.value]
  return device ? device.online : true
})

async function run(action: RobotAction): Promise<void> {
  if (!current.value || robots.busy) return
  await robots.command(current.value.deviceId, action)
  // 命令结果通过 store 更新按钮状态，断线时再取一次确认快照。
  if (devices.connection !== 'open') await devices.load()
}

async function preview(): Promise<void> {
  if (!current.value || robots.busy) return
  await robots.preview(current.value.deviceId)
}
</script>

<template>
  <div class="robot-cleaning">
    <div v-if="robots.error" class="notice notice--error" role="alert">{{ robots.error }}</div>
    <p v-if="!list.length" class="empty">
      当前户型还没有扫地机器人。可在「模板库」中选用「扫地机器人」并布放到平面图。
    </p>
    <template v-else>
      <div v-if="list.length > 1" class="robot-cleaning__choose">
        <AppButton v-for="entry in list" :key="entry.deviceId"
          :variant="entry.deviceId === chosen ? 'soft' : 'ghost'" @click="chosen = entry.deviceId">
          {{ entry.name }}
        </AppButton>
      </div>
      <template v-if="current">
        <div class="robot-cleaning__head">
          <div>
            <strong>{{ current.name }}</strong>
            <span class="robot-cleaning__status" :class="'robot-cleaning__status--' + current.status">
              {{ ROBOT_STATUS_TEXT[current.status] }}
            </span>
            <small v-if="!online" class="robot-cleaning__offline">设备离线</small>
          </div>
          <span class="robot-cleaning__battery">电量 {{ Math.round(current.batteryPercent) }}%</span>
        </div>
        <div class="robot-cleaning__meter" role="progressbar" :aria-valuenow="Math.round(current.batteryPercent)"
          aria-valuemin="0" aria-valuemax="100" aria-label="机器人电量">
          <span :style="{ width: current.batteryPercent + '%' }" />
        </div>
        <dl class="robot-cleaning__facts">
          <div><dt>坐标</dt><dd>{{ Math.round(current.xCm) }}, {{ Math.round(current.yCm) }} cm</dd></div>
          <div><dt>朝向</dt><dd>{{ Math.round(current.headingDeg) }}°</dd></div>
          <div><dt>覆盖</dt><dd>{{ current.coveragePercent }}%</dd></div>
          <div><dt>轨迹点</dt><dd>{{ current.trail.length }}</dd></div>
        </dl>
        <p v-if="current.message" class="robot-cleaning__message">{{ current.message }}</p>
        <div v-if="plan" class="robot-cleaning__plan">
          <span :class="{ 'robot-cleaning__bad': !plan.reachable }">{{ plan.message }}</span>
          <small>栅格 {{ plan.cellCm }} cm · 可通行 {{ plan.freeCells }} 格 · 不可达 {{ plan.unreachableCells }} 格</small>
        </div>
        <div class="robot-cleaning__actions">
          <AppButton v-if="current.status === 'idle' || current.status === 'unreachable'"
            variant="primary" :disabled="!!robots.busy || !online" @click="run('start')">开始清扫</AppButton>
          <AppButton v-if="current.status === 'cleaning' || current.status === 'returning'"
            :disabled="!!robots.busy" @click="run('pause')">暂停</AppButton>
          <AppButton v-if="current.status === 'paused'"
            variant="primary" :disabled="!!robots.busy || !online" @click="run('resume')">继续</AppButton>
          <AppButton v-if="current.status !== 'idle' && current.status !== 'unreachable'"
            :disabled="!!robots.busy" @click="run('stop')">停止</AppButton>
          <AppButton :disabled="!!robots.busy || !online" @click="run('dock')">回充</AppButton>
          <AppButton variant="ghost" :disabled="!!robots.busy" @click="preview">预览路径</AppButton>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped lang="scss" src="./RobotCleaning.scss"></style>
