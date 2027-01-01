<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import AppIcon from '@/components/ui/AppIcon/AppIcon.vue'
import { useCatalogStore } from '@/stores/catalog'
import type { ItemType } from '@/types/layout'

type Group = 'all' | 'furniture' | 'opening'

const groups: { value: Group; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'furniture', label: '家具' },
  { value: 'opening', label: '门窗' },
]

const props = defineProps<{ itemsOnly?: boolean; smartOpeningsOnly?: boolean; withSmartOpenings?: boolean }>()
const emit = defineEmits<{ pick: [type: ItemType] }>()

const catalogStore = useCatalogStore()
const { itemTypes, loading, error } = storeToRefs(catalogStore)
const group = ref<Group>('all')
const keyword = ref('')
const smartOpeningTypes = new Set(['builtin.smart-door', 'builtin.motorized-window'])
const visibleGroups = computed(() => {
  if (props.smartOpeningsOnly) return groups.filter(item => item.value === 'opening')
  return props.itemsOnly && !props.withSmartOpenings
    ? groups.filter(item => item.value !== 'opening') : groups
})

function groupOf(type: ItemType): Group {
  return type.elementKind !== 'item' ? 'opening' : 'furniture'
}

const visibleTypes = computed(() => {
  const search = keyword.value.trim().toLowerCase()
  return itemTypes.value.filter(type => {
    const smart = smartOpeningTypes.has(type.id)
    if (props.smartOpeningsOnly && !smart) return false
    if (props.itemsOnly && type.elementKind !== 'item' && !(props.withSmartOpenings && smart)) return false
    if (group.value !== 'all' && groupOf(type) !== group.value) return false
    if (!search) return true
    return type.name.toLowerCase().includes(search)
      || type.category.toLowerCase().includes(search)
  })
})

function anchorLabel(type: ItemType): string {
  if (type.id === 'builtin.smart-door') return '智能门'
  if (type.id === 'builtin.motorized-window') return '电动窗'
  if (type.elementKind === 'doorway') return '门洞'
  if (type.elementKind === 'window') return '窗户'
  if (type.defaultAnchorType === 'wall') return '墙挂'
  if (type.defaultAnchorType === 'ceiling') return '吊顶'
  return '落地'
}

</script>

<template>
  <aside class="library" :class="{ 'library--items': props.itemsOnly, 'library--openings': props.smartOpeningsOnly }" aria-label="资源库">
    <header class="library__head">
      <h2>资源库</h2>
      <span class="library__count">{{ itemTypes.length }}</span>
    </header>
    <div class="library__filters">
      <input v-model="keyword" class="input" type="search" placeholder="搜索名称或分类" />
      <div class="library__groups" role="group" aria-label="模板分组">
        <button
          v-for="choice in visibleGroups"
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
          :title="smartOpeningTypes.has(type.id) && (props.smartOpeningsOnly || props.withSmartOpenings)
            ? `将对应的普通门窗替换为${type.name}`
            : `${type.name}：点击后在三维视图中摆放`"
          @click="emit('pick', type)"
        >
          <span class="library__thumb" aria-hidden="true">
            <img v-if="type.imageRef" :src="type.imageRef" alt="" loading="lazy" />
            <AppIcon v-else-if="type.id === 'builtin.smart-door'" name="smart-door" :size="22" />
            <AppIcon v-else-if="type.id === 'builtin.motorized-window'" name="motorized-window" :size="22" />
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

    <p v-if="!props.smartOpeningsOnly && !props.withSmartOpenings" class="library__note">
      点击模板后在三维视图中移动鼠标预吸附，左键放置，右键取消。
    </p>
  </aside>
</template>

<style scoped lang="scss" src="./LibraryPanel.scss"></style>
