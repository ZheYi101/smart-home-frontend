<script setup lang="ts">
import { reactive, ref } from 'vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import type { EnvironmentReading, InjectEnvironmentPayload, Season } from '@/types/scene'

const props = defineProps<{ reading: EnvironmentReading; busy: boolean }>()
const emit = defineEmits<{ submit: [sample: InjectEnvironmentPayload] }>()
const form = reactive({
  indoor: props.reading.indoorTemperature ?? 26,
  outdoor: props.reading.outdoorTemperature ?? 32,
  humidity: props.reading.humidityPercent ?? 55,
  lux: props.reading.illuminanceLux ?? '' as number | '',
  presence: props.reading.occupied == null ? '' : props.reading.occupied ? 'yes' : 'no',
  season: props.reading.season ?? 'summer' as Season,
})
const once = ref(false)
function submit() {
  emit('submit', {
    roomId: props.reading.roomId, indoorTemperature: form.indoor, outdoorTemperature: form.outdoor,
    humidityPercent: form.humidity, illuminanceLux: form.lux === '' ? null : form.lux,
    occupied: form.presence ? form.presence === 'yes' : null, season: form.season,
    adaptive: !props.reading.automation?.enabled && once.value,
  })
}
</script>

<template>
  <form class="room-env__stack" @submit.prevent="submit">
    <div class="field-row">
      <label class="field">室内温度 (°C)
        <input v-model.number="form.indoor" class="input" type="number" step="any" min="-20" max="60" required />
      </label>
      <label class="field">室外温度 (°C)
        <input v-model.number="form.outdoor" class="input" type="number" step="any" min="-40" max="60" required />
      </label>
    </div>
    <div class="field-row">
      <label class="field">相对湿度 (%)
        <input v-model.number="form.humidity" class="input" type="number" min="0" max="100" step="any" required />
      </label>
      <label class="field">光照 (lx)
        <input v-model.number="form.lux" class="input" type="number" min="0" step="any" placeholder="未采样" />
      </label>
    </div>
    <div class="field-row">
      <label class="field">人体存在
        <select v-model="form.presence" class="select">
          <option value="">未采样</option><option value="yes">有人</option><option value="no">无人</option>
        </select>
      </label>
      <label class="field">季节
        <select v-model="form.season" class="select">
          <option value="summer">夏季</option><option value="winter">冬季</option><option value="transition">过渡季</option>
        </select>
      </label>
    </div>
    <label v-if="!reading.automation?.enabled" class="room-env__check">
      <input v-model="once" type="checkbox" /> 仅本次按房间规则联动
    </label>
    <p v-if="!form.presence" class="hint">人体存在未采样时，不会自动开灯、除湿或判定无人。</p>
    <p v-else-if="reading.automation?.enabled || once" class="hint">将按本房间的规则判断是否控制灯和空调。</p>
    <AppButton class="room-env__save" variant="primary" type="submit" :loading="busy">
      {{ reading.automation?.enabled || once ? '更新读数并联动' : '更新模拟读数' }}
    </AppButton>
  </form>
</template>
