<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useCatalogStore } from '@/stores/catalog'
import type { ItemType } from '@/types/layout'

type Group = 'all' | 'furniture' | 'opening' | 'ceiling'

const groups: { value: Group; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'furniture', label: '家具' },
  { value: 'opening', label: '门窗' },
  { value: 'ceiling', label: '吊顶' },
]

const emit = defineEmits<{
  pick: [type: ItemType]
  drag: [type: ItemType]
}>()

const catalogStore = useCatalogStore()
const { itemTypes, loading, error } = storeToRefs(catalogStore)
const group = ref<Group>('all')
const keyword = ref('')

function groupOf(type: ItemType): Group {
  if (type.elementKind !== 'item') return 'opening'
  return type.defaultAnchorType === 'ceiling' ? 'ceiling' : 'furniture'
}

const visibleTypes = computed(() => {
  const search = keyword.value.trim().toLowerCase()
  return itemTypes.value.filter(type => {
    if (group.value !== 'all' && groupOf(type) !== group.value) return false
    if (!search) return true
    return type.name.toLowerCase().includes(search)
      || type.category.toLowerCase().includes(search)
  })
})

function anchorLabel(type: ItemType): string {
  if (type.elementKind === 'doorway') return '门洞'
  if (type.elementKind === 'window') return '窗户'
  if (type.defaultAnchorType === 'wall') return '墙挂'
  if (type.defaultAnchorType === 'ceiling') return '吊顶'
  return '落地'
}

function onDragStart(event: DragEvent, type: ItemType): void {
  if (!event.dataTransfer) return
  event.dataTransfer.setData('application/x-item-type', type.id)
  event.dataTransfer.effectAllowed = 'copy'
  emit('drag', type)
}
</script>

<template>
  <aside class="library" aria-label="资源库">
    <header class="library__head">
      <h2>资源库</h2>
      <span class="library__count">{{ itemTypes.length }}</span>
    </header>
    <div class="library__filters">
      <input v-model="keyword" class="input" type="search" placeholder="搜索名称或分类" />
      <div class="library__groups" role="group" aria-label="模板分组">
        <button
          v-for="choice in groups"
          :key="choice.value"
          type="button"
          :class="['library__group', { 'library__group--active': group === choice.value }]"
          :aria-pressed="group === choice.value"
          @click="group = choice.value"
        >
          {{ choice.label }}
        </button>
      </div>
    </div>

    <p v-if="loading && !itemTypes.length" class="library__hint">正在加载模板…</p>
    <p v-else-if="error && !itemTypes.length" class="library__error" role="alert">{{ error }}</p>
    <p v-else-if="!visibleTypes.length" class="library__hint">
      没有匹配的模板，可在“模板”页新增。
    </p>

    <ul v-else class="library__list">
      <li v-for="type in visibleTypes" :key="type.id">
        <button
          type="button"
          class="library__entry"
          draggable="true"
          :title="`${type.name}：点击后在画布落位，或直接拖入画布`"
          @dragstart="onDragStart($event, type)"
          @click="emit('pick', type)"
        >
          <span class="library__thumb" aria-hidden="true">
            <img v-if="type.imageRef" :src="type.imageRef" alt="" loading="lazy" />
            <span v-else>{{ type.name.slice(0, 1) }}</span>
          </span>
          <span class="library__text">
            <strong>{{ type.name }}</strong>
            <small>{{ type.widthCm }} × {{ type.depthCm }} × {{ type.heightCm }} cm</small>
          </span>
          <span class="pill">{{ anchorLabel(type) }}</span>
        </button>
      </li>
    </ul>

    <p class="library__note">
      点击或拖动模板放置。按住 Shift 可连续放置，Esc 取消。
    </p>
  </aside>
</template>

<style scoped lang="scss" src="./LibraryPanel.scss"></style>
