<script setup lang="ts">
import { computed } from 'vue'
import type { ConfigProperty, ConfigSchema } from '@/types/layout'
import { editableSchema, propertyKind, propertyKinds, propertyOptions } from '@/utils/templateProperties'
import AppButton from '@/components/ui/AppButton/AppButton.vue'

const text = defineModel<string>({ required: true })
const schema = computed(() => editableSchema(text.value))

function change(edit: (fields: ConfigProperty[]) => void) {
  if (!schema.value) return
  const next: ConfigSchema = { ...schema.value, properties: schema.value.properties.slice() }
  edit(next.properties)
  text.value = JSON.stringify(next, null, 2)
}

function update(index: number, patch: Partial<ConfigProperty>) {
  change(fields => { fields[index] = { ...fields[index], ...patch } })
}

function kind(index: number, type: ConfigProperty['type']) {
  change(fields => { fields[index] = propertyKind(fields[index].key, fields[index].label, type) })
}
function value(event: Event) { return (event.target as HTMLInputElement).value }
function number(event: Event) { return value(event) === '' ? null : Number(value(event)) }
function add() {
  change(fields => {
    // 独立编号确保删除后同名的新属性不会沿用旧值。
    const key = 'property-' + (crypto.randomUUID?.() ?? Math.random().toString(36).slice(2))
    fields.push(propertyKind(key, '', 'string'))
  })
}
</script>

<template>
  <section v-if="schema" class="properties" aria-label="物品属性">
    <header>
      <strong>物品属性</strong>
      <AppButton size="sm" variant="soft" @click="add">添加属性</AppButton>
    </header>
    <div v-for="(p, index) in schema.properties" :key="p.key" class="properties__row">
      <label class="field">属性名称
        <input class="input" :value="p.label" maxlength="128" placeholder="如材质、承重" @input="update(index, { label: value($event) })" />
      </label>
      <label class="field">类型
        <select class="select" :value="p.type" @change="kind(index, value($event) as ConfigProperty['type'])">
          <option v-for="(label, key) in propertyKinds" :key="key" :value="key">{{ label }}</option>
        </select>
      </label>
      <label v-if="p.type === 'enum'" class="field properties__wide">选项（逗号分隔）
        <input class="input" :value="p.options?.join('，')" @change="update(index, propertyOptions(value($event), p.default))" />
      </label>
      <label class="field">默认值
        <select v-if="p.type === 'enum'" class="select" :value="p.default" @change="update(index, { default: value($event) })">
          <option v-for="option in p.options ?? []" :key="option" :value="option">{{ option }}</option>
        </select>
        <select v-else-if="p.type === 'boolean'" class="select" :value="String(p.default ?? false)"
          @change="update(index, { default: value($event) === 'true' })">
          <option value="true">开</option><option value="false">关</option>
        </select>
        <input v-else-if="p.type === 'number'" type="number" class="input" :value="p.default" step="any"
          @input="update(index, { default: number($event) })" />
        <input v-else class="input" :type="p.type === 'color' ? 'color' : 'text'" :value="p.default"
          @input="update(index, { default: value($event) })" />
      </label>
      <template v-if="p.type === 'number'">
        <label class="field">单位<input class="input" :value="p.unit ?? ''" placeholder="可选" @input="update(index, { unit: value($event) })" /></label>
        <label class="field">最小值<input class="input" type="number" step="any" :value="p.minimum"
          placeholder="不限" @input="update(index, { minimum: number($event) })" /></label>
        <label class="field">最大值<input class="input" type="number" step="any" :value="p.maximum"
          placeholder="不限" @input="update(index, { maximum: number($event) })" /></label>
      </template>
      <AppButton size="sm" variant="ghost" :aria-label="'移除属性 ' + (p.label || (index + 1))"
        @click="change(fields => fields.splice(index, 1))">移除</AppButton>
    </div>
    <p v-if="!schema.properties.length" class="hint">添加材质、颜色或承重等属性，布置时可逐件调整。</p>
  </section>
  <p v-else class="notice notice--error" role="alert">属性格式有误，请检查高级设置。现有内容已保留。</p>
</template>

<style scoped lang="scss" src="./PropertyFields.scss"></style>
