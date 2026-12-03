<script setup lang="ts">
withDefaults(defineProps<{
  variant?: 'primary' | 'secondary' | 'soft' | 'ghost' | 'danger'
  size?: 'md' | 'sm' | 'icon'
  type?: 'button' | 'submit' | 'reset'
  disabled?: boolean
  loading?: boolean
}>(), {
  variant: 'secondary',
  size: 'md',
  type: 'button',
})
</script>

<template>
  <button
    :class="['app-button', `app-button--${variant}`, `app-button--${size}`]"
    :type="type"
    :disabled="disabled || loading"
    :aria-busy="loading ? 'true' : undefined"
  >
    <span v-if="loading" class="app-button__progress" aria-hidden="true"></span>
    <span v-else-if="$slots.icon" class="app-button__icon" aria-hidden="true"><slot name="icon" /></span>
    <slot />
  </button>
</template>

<style scoped lang="scss" src="./AppButton.scss"></style>
