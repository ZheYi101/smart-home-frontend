<script setup lang="ts">
import { computed, ref } from 'vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import { useLayoutStore } from '@/stores/layout'
import type { Resolution } from '@/utils/layoutMerge'

const layout = useLayoutStore()
const choices = ref<Record<string, Resolution>>({})
const discard = ref(false)
const resolved = computed(() => layout.conflict?.collisions.every(c => choices.value[c.key]))
function defer() {
  layout.conflict = null
  layout.error = '本地草稿已保留。再次保存可重新对比最新版本。'
}
</script>

<template>
  <AppDialog v-if="layout.conflict" title="布局版本冲突" :busy="layout.loading" @close="defer">
    <p v-if="discard">放弃本地所有未保存的改动，重新载入服务器上的布局？</p>
    <template v-else>
      <p>服务器已更新到第 {{ layout.conflict.latest.revision }} 版。互不影响的修改会一起保留，合并后请核对草稿并保存。</p>
      <fieldset v-for="change in layout.conflict.collisions" :key="change.key" class="change">
        <legend>{{ change.name }}</legend>
        <label>
          <input v-model="choices[change.key]" type="radio" :name="change.key" value="local" :disabled="!change.allowLocal" />
          本地 · {{ change.local }}
        </label>
        <label>
          <input v-model="choices[change.key]" type="radio" :name="change.key" value="remote" />
          服务器 · {{ change.remote }}
        </label>
        <p v-if="!change.allowLocal" class="hint">编号已归档或被占用。请保留服务器版本，合并后重新添加。</p>
      </fieldset>
    </template>
    <p v-if="layout.status === 'error'" role="alert">{{ layout.error }}</p>
    <template #footer>
      <template v-if="discard">
        <AppButton :disabled="layout.loading" @click="discard = false">返回对比</AppButton>
        <AppButton variant="danger" :loading="layout.loading" @click="layout.acceptServerVersion()">放弃并载入</AppButton>
      </template>
      <template v-else>
        <AppButton variant="ghost" @click="defer">稍后处理</AppButton>
        <AppButton @click="discard = true">载入服务器版本</AppButton>
        <AppButton variant="primary" :disabled="!resolved" @click="layout.combineChanges(choices)">合并到草稿</AppButton>
      </template>
    </template>
  </AppDialog>
</template>

<style scoped lang="scss" src="./LayoutConflict.scss"></style>
