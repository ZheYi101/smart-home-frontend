<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DeviceCapability, DeviceType } from '@/types/layout'
import { capabilityLabel, optionLabel } from '@/utils/deviceDisplay'

const text = defineModel<string>({ required: true })
const props = defineProps<{ types: DeviceType[]; creating: boolean }>()
const source = ref('')
const fields = computed<DeviceCapability[]>(() => {
  try {
    const value = JSON.parse(text.value)
    if (Array.isArray(value) && value.every(entry => typeof entry?.key === 'string'
      && ['boolean', 'enum', 'number'].includes(entry.valueType))) return value
  } catch {
    // 高级编辑尚未完成时，保留文本，等格式完整后再显示表单。
  }
  return []
})

function useExisting() {
  const type = props.types.find(entry => entry.id === source.value)
  text.value = JSON.stringify(type?.capabilities ?? [
    { key: 'power', valueType: 'boolean', writable: true, defaultValue: false },
  ], null, 2)
}
function update(index: number, change: Partial<DeviceCapability>) {
  text.value = JSON.stringify(fields.value.map((entry, i) =>
    i === index ? { ...entry, ...change } : entry), null, 2)
}
</script>

<template>
  <label v-if="creating" class="field">参照已有功能
    <select v-model="source" class="select" @change="useExisting">
      <option value="">基础开关</option>
      <option v-for="type in types" :key="type.id" :value="type.id">{{ type.name }}</option>
    </select>
  </label>
  <p class="hint">设定新增设备的初始值，已有设备仍保留当前状态。</p>
  <div v-if="fields.length" class="capabilities">
    <div v-for="(field, index) in fields" :key="index">
      <label class="field">
        {{ capabilityLabel(field.key) }}{{ field.unit ? '（' + field.unit + '）' : '' }}
        <select v-if="field.valueType === 'boolean'" class="select" :value="String(field.defaultValue)"
          @change="update(index, { defaultValue: ($event.target as HTMLSelectElement).value === 'true' })">
          <option value="true">{{ field.key === 'locked' ? '已锁' : '开' }}</option>
          <option value="false">{{ field.key === 'locked' ? '未锁' : '关' }}</option>
        </select>
        <select v-else-if="field.valueType === 'enum'" class="select" :value="field.defaultValue"
          @change="update(index, { defaultValue: ($event.target as HTMLSelectElement).value })">
          <option v-for="value in field.options" :key="value" :value="value">{{ optionLabel(value) }}</option>
        </select>
        <input v-else class="input" type="number" :value="field.defaultValue" :min="field.minimum ?? undefined"
          :max="field.maximum ?? undefined" step="any"
          @change="update(index, { defaultValue: ($event.target as HTMLInputElement).valueAsNumber })" />
      </label>
      <label class="hint">
        <input type="checkbox" :checked="field.writable !== false"
          @change="update(index, { writable: ($event.target as HTMLInputElement).checked })" />
        可控制
      </label>
    </div>
  </div>
  <p v-else class="hint">请选择已有功能或在高级设置中填写能力。</p>
</template>

<style scoped lang="scss" src="./CapabilityFields.scss"></style>
