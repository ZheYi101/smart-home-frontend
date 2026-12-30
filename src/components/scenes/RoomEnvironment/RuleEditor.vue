<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import type { RoomAutomation } from '@/types/scene'
import { ruleError } from '@/utils/roomEnvironment'

const props = defineProps<{ rules: RoomAutomation; busy: boolean }>()
const emit = defineEmits<{ save: [rules: RoomAutomation] }>()
const draft = ref({ ...props.rules })
const conflict = ref(false)
const error = computed(() => ruleError(draft.value))

function reset() {
  draft.value = { ...props.rules }
  conflict.value = false
}

watch(() => props.rules, (next, last) => {
  if (next.version === last.version) return
  const unchanged = JSON.stringify(draft.value) === JSON.stringify(last)
  const submitted = JSON.stringify({ ...draft.value, version: next.version }) === JSON.stringify(next)
  if (unchanged || submitted) reset()
  else conflict.value = true
})
</script>

<template>
  <form class="room-env__stack" @submit.prevent="!error && !conflict && emit('save', { ...draft })">
    <div class="room-env__line">
      <strong>房间自动联动</strong>
      <button type="button" role="switch" class="room-env__switch" aria-label="房间自动联动"
        :aria-checked="draft.enabled" :disabled="busy" @click="draft.enabled = !draft.enabled">
        {{ draft.enabled ? '开启' : '关闭' }}<i aria-hidden="true"></i>
      </button>
    </div>
    <div class="room-env__rule">
      <label><input v-model="draft.lighting" type="checkbox" /> 有人且光照低于</label>
      <label><input v-model.number="draft.lightBelowLux" required type="number" aria-label="补光阈值"
        min="1" max="5000" inputmode="numeric" class="input" /> lx</label>
      <small>自动开灯，回升至 {{ Number(draft.lightBelowLux) + 50 }} lx 后关掉自动开启的灯。</small>
    </div>
    <div class="room-env__rule">
      <label><input v-model="draft.drying" type="checkbox" /> 有人且湿度达到</label>
      <label><input v-model.number="draft.dryAtPercent" required type="number" aria-label="除湿阈值"
        min="40" max="95" inputmode="numeric" class="input" /> %</label>
      <small>空调切换到除湿，降至 {{ Number(draft.dryAtPercent) - 5 }}% 后停止。</small>
    </div>
    <div class="room-env__rule">
      <label><input v-model="draft.vacantOff" type="checkbox" /> 无人时关闭灯和空调</label>
      <small>同时结束自动温控。未检测到是否有人时保持原状。</small>
    </div>
    <div class="room-env__rule">
      <strong>手动接管时长</strong>
      <label><input v-model.number="draft.manualMinutes" required type="number" aria-label="手动接管时长"
        min="1" max="120" inputmode="numeric" class="input" /> 分钟</label>
      <small>手动操作只暂停该设备。到期按最新读数恢复，读数超过 30 分钟则等待更新。</small>
    </div>
    <details class="room-env__explain">
      <summary>多条规则同时满足时如何处理？</summary>
      <p>手动接管优先，其次是无人关闭。有人时优先维持自动温控，再判断除湿。光照和湿度回到正常范围时，仅关闭联动开启的设备。</p>
    </details>
    <p v-if="error" role="alert" class="room-env__error">{{ error }}</p>
    <template v-if="conflict">
      <p role="alert" class="room-env__error">另一页面修改了规则，请先载入最新设置。</p>
      <AppButton type="button" @click="reset">载入最新规则</AppButton>
    </template>
    <AppButton v-else class="room-env__save" variant="primary" type="submit" :disabled="!!error" :loading="busy">
      {{ draft.enabled ? '保存并按当前读数联动' : '保存规则' }}
    </AppButton>
  </form>
</template>
