<script setup lang="ts">
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import type { Scene } from '@/types/scene'

defineProps<{ scene: Scene }>()
const emit = defineEmits<{ close: []; confirm: [] }>()
</script>

<template>
  <AppDialog title="确认家中无人" size="compact" @close="emit('close')">
    <p>“{{ scene.name }}”将执行 {{ scene.actions.length }} 个动作。请确认所有房间都已无人。</p>
    <template #footer>
      <AppButton @click="emit('close')">取消</AppButton>
      <AppButton variant="primary" @click="emit('confirm')">确认无人并执行</AppButton>
    </template>
  </AppDialog>
</template>
