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

const form = reactive({
  roomId: '',
  indoorTemperature: '26',
  outdoorTemperature: '33',
  humidityPercent: '55',
  season: 'summer' as Season,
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
  busy.value = true
  try {
    await sceneStore.inject({
      roomId: form.roomId,
      indoorTemperature: indoor,
      outdoorTemperature: outdoor,
      humidityPercent: humidity,
      season: form.season,
    })
    notice.value = `已写入 ${selectedRoomName.value} 的环境读数。`
  } catch (cause) {
    notice.value = cause instanceof Error ? cause.message : '写入失败'
  } finally {
    busy.value = false
  }
}

function fillFromRoom(): void {
  const reading = readingFor(form.roomId)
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
          <strong>{{ reading.roomName }}</strong>
          <span v-if="reading.stale" class="pill pill--warn">数据陈旧</span>
          <span v-else class="pill pill--good">有效</span>
        </div>
        <p class="environment__values">
          室内 {{ reading.indoorTemperature ?? '—' }}°C ·
          室外 {{ reading.outdoorTemperature ?? '—' }}°C ·
          湿度 {{ reading.humidityPercent ?? '—' }}%
          <template v-if="reading.season"> · {{ seasonLabels[reading.season] }}</template>
        </p>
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
      <AppButton size="sm" variant="secondary" :loading="busy" @click="submit">写入模拟环境</AppButton>
      <p v-if="notice" class="hint" role="status">{{ notice }}</p>
    </div>
  </div>
</template>

<style scoped lang="scss" src="./EnvironmentPanel.scss"></style>
