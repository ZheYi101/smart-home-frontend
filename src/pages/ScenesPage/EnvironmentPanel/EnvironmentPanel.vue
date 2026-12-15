<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { storeToRefs } from 'pinia'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import { useSessionStore } from '@/stores/session'
import { useLayoutStore } from '@/stores/layout'
import { useSceneStore } from '@/stores/scenes'
import type { Season } from '@/types/scene'

const sceneStore = useSceneStore()
const layoutStore = useLayoutStore()
const { environment } = storeToRefs(sceneStore)
const session = useSessionStore()
const rooms = computed(() => layoutStore.floors.flatMap(floor => floor.rooms.map(room => ({
  id: room.id, name: layoutStore.floors.length > 1 ? floor.name + ' · ' + room.name : room.name,
}))))

const roomNames = computed(() => new Map(rooms.value.map(room => [room.id, room.name])))

const form = reactive({
  roomId: '',
  indoorTemperature: '26',
  outdoorTemperature: '33',
  humidityPercent: '55',
  season: 'summer' as Season,
  illuminanceLux: '' as number | '',
  occupancy: '',
  adaptive: false,
})
const notice = ref('')
const busy = ref(false)

const selectedRoomName = computed(() =>
  rooms.value.find(room => room.id === form.roomId)?.name ?? '')

const seasonLabels: Record<Season, string> = {
  summer: '夏季',
  winter: '冬季',
  transition: '过渡季',
}

function readingFor(roomId: string) {
  return environment.value.find(reading => reading.roomId === roomId)
}

async function submit(): Promise<void> {
  notice.value = ''
  if (!form.roomId) {
    notice.value = '请选择要注入环境的房间。'
    return
  }
  const indoor = Number(form.indoorTemperature)
  const outdoor = Number(form.outdoorTemperature)
  const humidity = Number(form.humidityPercent)
  if ([form.indoorTemperature, form.outdoorTemperature, form.humidityPercent].some(value => value === '')
    || ![indoor, outdoor, humidity].every(value => Number.isFinite(value)) || humidity < 0 || humidity > 100) {
    notice.value = '温湿度需要填写数字。'
    return
  }
  if (indoor < -20 || indoor > 60 || outdoor < -40 || outdoor > 60) {
    notice.value = '室温范围为 -20～60°C，室外温度范围为 -40～60°C。'
    return
  }
  if (form.illuminanceLux !== '' && form.illuminanceLux < 0) {
    notice.value = '光照强度不能为负。'
    return
  }
  if (form.adaptive && !form.occupancy) {
    notice.value = '启用联动前请选择房间是否有人。'
    return
  }
  busy.value = true
  try {
    await sceneStore.inject({
      roomId: form.roomId,
      indoorTemperature: indoor,
      outdoorTemperature: outdoor,
      humidityPercent: humidity,
      season: form.season,
      illuminanceLux: form.illuminanceLux === '' ? null : form.illuminanceLux,
      occupied: form.occupancy ? form.occupancy === 'yes' : null,
      adaptive: form.adaptive,
    })
    form.adaptive = false
    notice.value = `已写入 ${selectedRoomName.value} 的环境读数。`
  } catch (cause) {
    notice.value = cause instanceof Error ? cause.message : '写入失败'
  } finally {
    busy.value = false
  }
}

function fillFromRoom(): void {
  const reading = readingFor(form.roomId)
  form.adaptive = false
  form.illuminanceLux = reading?.illuminanceLux ?? ''
  form.occupancy = reading?.occupied == null ? '' : (reading.occupied ? 'yes' : 'no')
  if (!reading) return
  if (reading.indoorTemperature != null) form.indoorTemperature = String(reading.indoorTemperature)
  if (reading.outdoorTemperature != null) form.outdoorTemperature = String(reading.outdoorTemperature)
  if (reading.humidityPercent != null) form.humidityPercent = String(reading.humidityPercent)
  if (reading.season) form.season = reading.season
}
</script>

<template>
  <div class="environment">
    <ul v-if="environment.length" class="environment__readings">
      <li v-for="reading in environment" :key="reading.roomId">
        <div class="environment__room">
          <strong>{{ roomNames.get(reading.roomId) ?? reading.roomName }}</strong>
          <span v-if="!reading.observedAt" class="hint">暂无读数</span>
          <span v-else-if="reading.stale" class="pill pill--warn">读数已过期</span>
          <span v-else class="pill pill--good">有效</span>
        </div>
        <p v-if="reading.observedAt" class="environment__values">
          室内 {{ reading.indoorTemperature ?? '—' }}°C ·
          室外 {{ reading.outdoorTemperature ?? '—' }}°C ·
          湿度 {{ reading.humidityPercent ?? '—' }}%
          <template v-if="reading.season"> · {{ seasonLabels[reading.season] }}</template>
          <template v-if="reading.illuminanceLux != null"> · {{ reading.illuminanceLux }} lx</template>
          <template v-if="reading.occupied != null"> · {{ reading.occupied ? '有人' : '无人' }}</template>
        </p>
        <p v-for="(decision, index) in reading.decisions" :key="index" class="environment__decision">{{ decision }}</p>
      </li>
    </ul>
    <p v-else class="hint">还没有环境读数。</p>

    <div v-if="session.admin" class="environment__form">
      <label class="field">
        房间
        <select v-model="form.roomId" class="select" @change="fillFromRoom">
          <option value="">选择房间</option>
          <option v-for="room in rooms" :key="room.id" :value="room.id">{{ room.name }}</option>
        </select>
      </label>
      <div class="field-row">
        <label class="field">
          室内 (°C)
          <input v-model="form.indoorTemperature" class="input" type="number" step="0.5" />
        </label>
        <label class="field">
          室外 (°C)
          <input v-model="form.outdoorTemperature" class="input" type="number" step="0.5" />
        </label>
      </div>
      <div class="field-row">
        <label class="field">
          湿度 (%)
          <input v-model="form.humidityPercent" class="input" type="number" min="0" max="100" />
        </label>
        <label class="field">
          季节
          <select v-model="form.season" class="select">
            <option value="summer">夏季</option>
            <option value="winter">冬季</option>
            <option value="transition">过渡季</option>
          </select>
        </label>
      </div>
      <div class="field-row">
        <label class="field">光照（lx）
          <input v-model.number="form.illuminanceLux" class="input" type="number" min="0" placeholder="未采样" />
        </label>
        <label class="field">人体存在
          <select v-model="form.occupancy" class="select">
            <option value="">未采样</option>
            <option value="yes">有人</option>
            <option value="no">无人</option>
          </select>
        </label>
      </div>
      <label><input v-model="form.adaptive" type="checkbox" /> 仅本次联动灯和空调</label>
      <p v-if="form.adaptive" class="hint">有人时低于 150 lx 开灯，湿度达到 70% 开除湿。无人时关灯和空调。手动操作 10 分钟内、自动温控期间均优先保留原控制。</p>
      <AppButton size="sm" variant="secondary" :loading="busy" @click="submit">
        {{ form.adaptive ? '写入并联动' : '写入模拟环境' }}
      </AppButton>
      <p v-if="notice" class="hint" role="status">{{ notice }}</p>
    </div>
  </div>
</template>

<style scoped lang="scss" src="./EnvironmentPanel.scss"></style>
