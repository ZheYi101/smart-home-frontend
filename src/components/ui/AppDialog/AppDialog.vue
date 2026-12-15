<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'

const props = withDefaults(defineProps<{
  title: string
  size?: 'compact' | 'standard' | 'wide'
  busy?: boolean
}>(), {
  size: 'standard',
  busy: false,
})
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const titleId = useId()
let trigger: HTMLElement | null = null

function requestClose(): void {
  if (!props.busy) emit('close')
}

onMounted(() => {
  const active = document.activeElement
  if (active instanceof HTMLElement) trigger = active
  dialog.value?.showModal()
})

onBeforeUnmount(() => {
  if (dialog.value?.open) dialog.value.close()
  if (trigger?.isConnected) trigger.focus({ preventScroll: true })
})
</script>

<template>
  <dialog
    ref="dialog"
    :class="['app-dialog', `app-dialog--${size}`]"
    :aria-labelledby="titleId"
    :aria-busy="busy || undefined"
    @cancel.prevent="requestClose"
  >
    <div class="app-dialog__frame">
      <header class="app-dialog__head">
        <h2 :id="titleId">{{ title }}</h2>
        <AppButton variant="ghost" size="icon" type="button" aria-label="关闭对话框" :disabled="busy" @click="requestClose">
          <span aria-hidden="true">×</span>
        </AppButton>
      </header>
      <div class="app-dialog__body">
        <slot />
      </div>
      <footer v-if="$slots.footer" class="app-dialog__foot">
        <slot name="footer" />
      </footer>
    </div>
  </dialog>
</template>

<style scoped lang="scss" src="./AppDialog.scss"></style>
