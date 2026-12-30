<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'
import { backdropTap } from './backdrop'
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
const backdrop = backdropTap()

// 等到 click 再关闭，避免同一次手势落到画布或下层对话框。
function dismissBackdrop(event: MouseEvent): void {
  if (!backdrop.finish(dialog.value, event)) return
  event.preventDefault()
  event.stopPropagation()
  requestClose()
}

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
    @pointerdown.capture="backdrop.start(dialog, $event, busy)"
    @pointermove.capture="backdrop.move"
    @pointercancel="backdrop.cancel"
    @click.self="dismissBackdrop"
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
