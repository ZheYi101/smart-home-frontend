<script setup lang="ts">
// 模型标注层中的矢量热区，坐标跟随整个标注缩放。
const props = withDefaults(defineProps<{
  x: number
  y: number
  width: number
  height: number
  label: string
  disabled?: boolean
  checked?: boolean
  selected?: boolean
}>(), { checked: undefined, selected: undefined })
const emit = defineEmits<{ activate: [] }>()
function activate() {
  if (!props.disabled) emit('activate')
}
</script>

<template>
  <g :transform="'translate(' + x + ' ' + y + ')'" :role="checked == null ? 'button' : 'switch'"
    :aria-label="label" :aria-disabled="disabled" :aria-checked="checked" :aria-pressed="selected"
    :tabindex="disabled ? -1 : 0" class="scene-action" @click.stop="activate"
    @keydown.enter.prevent.stop="activate" @keydown.space.prevent.stop="activate">
    <rect class="scene-action__hit" :width="width" :y="(height - 42) / 2" height="42" rx="9" fill="transparent" />
    <slot />
  </g>
</template>

<style scoped lang="scss" src="./SceneAction.scss"></style>
