<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useLayoutStore } from '@/stores/layout'
import { categoryId, categoryLabel, inventoryFloors, inventoryRows } from '@/utils/inventory'
import { capabilityLabel, valueLabel } from '@/utils/deviceDisplay'
import PropertyFields from './PropertyFields/PropertyFields.vue'
import { editableSchema, propertyProblem } from '@/utils/templateProperties'
import CapabilityFields from './CapabilityFields/CapabilityFields.vue'
import { storeToRefs } from 'pinia'
import AppIcon from '@/components/ui/AppIcon/AppIcon.vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import { formError } from '@/services/http/client'
import { useSessionStore } from '@/stores/session'
import { useCatalogStore } from '@/stores/catalog'
import type { AnchorType, DeviceCapability, DeviceType, ElementKind, ItemType } from '@/types/layout'

const router = useRouter()
const route = useRoute()
const layout = useLayoutStore()
const session = useSessionStore()
const keyword = ref('')
const catalogStore = useCatalogStore()
const { itemTypes, deviceTypes, loading, error } = storeToRefs(catalogStore)
const tab = ref<'items' | 'devices'>('items')
const kindFilter = ref<'all' | ElementKind>('all')
const dialogError = ref('')
const busy = ref(false)

interface ItemForm {
  id: string
  name: string
  elementKind: ElementKind
  category: string
  widthCm: string
  depthCm: string
  heightCm: string
  defaultAnchorType: AnchorType
  iconRef: string
  imageRef: string
  renderKey: string
  deviceTypeId: string
  configSchemaText: string
}

interface DeviceForm {
  id: string
  name: string
  capabilitiesText: string
}

const itemForm = reactive<ItemForm>({
  id: '',
  name: '',
  elementKind: 'item',
  category: '家具',
  widthCm: '100',
  depthCm: '60',
  heightCm: '80',
  defaultAnchorType: 'floor',
  iconRef: '/template.svg',
  imageRef: '/template.svg',
  renderKey: 'box',
  deviceTypeId: '',
  configSchemaText: '{"properties": []}',
})
const deviceForm = reactive<DeviceForm>({
  id: '',
  name: '',
  capabilitiesText: '[]',
})
const itemDialog = ref<'create' | 'edit' | null>(null)
const deviceDialog = ref<'create' | 'edit' | null>(null)

const anchorLabels: Record<AnchorType, string> = { floor: '落地', wall: '墙挂', ceiling: '吊顶' }
const kindLabels: Record<ElementKind, string> = { item: '物品', doorway: '门洞', window: '窗户' }
const templateId = computed(() => typeof route.query.template === 'string' ? route.query.template : '')
const targetFloor = computed(() => layout.floors.find(level => level.id === route.query.floor) ?? layout.floor)
const usage = computed(() => {
  const levels = inventoryFloors(layout.floors, layout.floor, layout.dirty ? layout.draft : null)
  const items = new Map<string, number>()
  const devices = new Map<string, number>()
  for (const entry of inventoryRows(levels, catalogStore.itemTypesById)) {
    items.set(entry.itemTypeId, 1 + (items.get(entry.itemTypeId) ?? 0))
    if (entry.deviceTypeId) devices.set(entry.deviceTypeId, 1 + (devices.get(entry.deviceTypeId) ?? 0))
  }
  return { items, devices }
})
const visibleItemTypes = computed(() => itemTypes.value.filter(type =>
  (!templateId.value || templateId.value === type.id)
  && (kindFilter.value === 'all' || type.elementKind === kindFilter.value)
  && [type.name, categoryLabel(type.category), deviceTypeName(type.deviceTypeId)]
    .some(value => value.toLowerCase().includes(keyword.value.trim().toLowerCase()))))
const placementWarning = ref('')
async function place(type: ItemType) {
  const target = targetFloor.value
  if (!target || layout.loading || layout.saving) return
  if (target.id !== layout.floor?.id && !(await layout.setFloor(target.id))) {
    placementWarning.value = layout.dirty ? '请先保存已编辑的楼层。' : layout.error
    return
  }
  await router.push({ name: 'plan', query: { place: type.id } })
}
function clearFilters() {
  keyword.value = ''
  kindFilter.value = 'all'
  void router.replace({ name: 'catalog' })
}

watch(() => itemForm.elementKind, kind => {
  if (kind !== 'item') itemForm.defaultAnchorType = 'wall'
})

function resetItemForm(): void {
  Object.assign(itemForm, {
    id: '',
    name: '',
    elementKind: 'item',
    category: '家具',
    widthCm: '100',
    depthCm: '60',
    heightCm: '80',
    defaultAnchorType: 'floor',
    iconRef: '/template.svg',
    imageRef: '/template.svg',
    renderKey: 'box',
    deviceTypeId: '',
    configSchemaText: '{"properties": []}',
  })
}

function openCreateItem(): void {
  resetItemForm()
  dialogError.value = ''
  itemDialog.value = 'create'
}

const categories = computed(() => [...new Set(itemTypes.value.map(t => categoryLabel(t.category)))])
const appearances = computed(() => itemTypes.value.filter(t =>
  t.id.startsWith('builtin.') && t.elementKind === itemForm.elementKind))
const appearance = computed(() => appearances.value.find(t => t.renderKey === itemForm.renderKey &&
  t.imageRef === itemForm.imageRef)?.id ?? '')
function useAppearance(event: Event) {
  const type = appearances.value.find(t => t.id === (event.target as HTMLSelectElement).value)
  itemForm.renderKey = type?.renderKey ?? 'box'
  itemForm.imageRef = type?.imageRef ?? '/template.svg'
  itemForm.iconRef = type?.iconRef ?? '/template.svg'
}

function duplicateItem(type: ItemType) {
  openEditItem(type)
  itemForm.id = ''
  itemForm.name = type.name + ' 副本'
  itemDialog.value = 'create'
}

function openEditItem(type: ItemType): void {
  Object.assign(itemForm, {
    id: type.id,
    name: type.name,
    elementKind: type.elementKind,
    category: categoryLabel(type.category),
    widthCm: String(type.widthCm),
    depthCm: String(type.depthCm),
    heightCm: String(type.heightCm),
    defaultAnchorType: type.defaultAnchorType,
    iconRef: type.iconRef,
    imageRef: type.imageRef,
    renderKey: type.renderKey,
    deviceTypeId: type.deviceTypeId ?? '',
    configSchemaText: JSON.stringify(type.configSchema, null, 2),
  })
  dialogError.value = ''
  itemDialog.value = 'edit'
}

async function submitItem(): Promise<void> {
  dialogError.value = ''
  const widthCm = Number(itemForm.widthCm)
  const depthCm = Number(itemForm.depthCm)
  const heightCm = Number(itemForm.heightCm)
  if (!itemForm.name.trim()) {
    dialogError.value = '请填写模板名称。'
    return
  }
  if (![widthCm, depthCm, heightCm].every(value => Number.isFinite(value) && value > 0)) {
    dialogError.value = '尺寸需要是正数。'
    return
  }
  if (!itemForm.iconRef.trim() || !itemForm.imageRef.trim()) {
    dialogError.value = '请在高级设置中填写图标与图片来源。'
    return
  }
  const configSchema = editableSchema(itemForm.configSchemaText)
  if (!configSchema) {
    dialogError.value = '请检查高级设置中的属性格式。'
    return
  }
  dialogError.value = propertyProblem(configSchema)
  if (dialogError.value) return
  const payload = {
    elementKind: itemForm.elementKind,
    name: itemForm.name.trim(),
    category: categoryId(itemForm.category, catalogStore.itemTypesById.get(itemForm.id)?.category) || 'other',
    widthCm,
    depthCm,
    heightCm,
    iconRef: itemForm.iconRef.trim(),
    imageRef: itemForm.imageRef.trim(),
    defaultAnchorType: itemForm.defaultAnchorType,
    configSchema,
    renderKey: itemForm.renderKey.trim() || 'box',
    deviceTypeId: itemForm.deviceTypeId || null,
  }
  busy.value = true
  try {
    if (itemDialog.value === 'create') {
      await catalogStore.addItemType({ ...payload, id: itemForm.id.trim() || undefined })
    } else {
      await catalogStore.editItemType(itemForm.id, payload)
    }
    itemDialog.value = null
  } catch (cause) {
    dialogError.value = formError(cause, '保存模板失败')
  } finally {
    busy.value = false
  }
}

function openCreateDevice(): void {
  Object.assign(deviceForm, {
    id: '',
    name: '',
    capabilitiesText: JSON.stringify([
      { key: 'power', valueType: 'boolean', writable: true, defaultValue: false },
    ], null, 2),
  })
  dialogError.value = ''
  deviceDialog.value = 'create'
}

function openEditDevice(type: DeviceType): void {
  Object.assign(deviceForm, {
    id: type.id,
    name: type.name,
    capabilitiesText: JSON.stringify(type.capabilities, null, 2),
  })
  dialogError.value = ''
  deviceDialog.value = 'edit'
}

async function submitDevice(): Promise<void> {
  dialogError.value = ''
  if (!deviceForm.name.trim()) {
    dialogError.value = '请填写设备类型名称。'
    return
  }
  let capabilities: DeviceCapability[]
  try {
    const parsed = JSON.parse(deviceForm.capabilitiesText)
    if (!Array.isArray(parsed)) throw new Error()
    capabilities = parsed as DeviceCapability[]
  } catch {
    dialogError.value = '能力列表需要是 JSON 数组。'
    return
  }
  busy.value = true
  try {
    if (deviceDialog.value === 'create') {
      await catalogStore.addDeviceType({
        id: deviceForm.id.trim() || undefined,
        name: deviceForm.name.trim(),
        capabilities,
      })
    } else {
      await catalogStore.editDeviceType(deviceForm.id, {
        name: deviceForm.name.trim(),
        capabilities,
      })
    }
    deviceDialog.value = null
  } catch (cause) {
    dialogError.value = formError(cause, '保存设备类型失败')
  } finally {
    busy.value = false
  }
}

function deviceTypeName(deviceTypeId?: string | null): string {
  if (!deviceTypeId) return '普通物品'
  return catalogStore.deviceTypesById.get(deviceTypeId)?.name ?? '未找到设备类型'
}
</script>

<template>
  <div class="app-page catalog">
    <header class="catalog__bar">
      <div class="catalog__tabs" role="tablist" aria-label="模板分类">
        <button
          type="button"
          role="tab"
          :aria-selected="tab === 'items'"
          :class="['catalog__tab', { 'catalog__tab--active': tab === 'items' }]"
          @click="tab = 'items'"
        >
          物品模板
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="tab === 'devices'"
          :class="['catalog__tab', { 'catalog__tab--active': tab === 'devices' }]"
          @click="tab = 'devices'"
        >
          设备类型
        </button>
      </div>

      <template v-if="tab === 'items'">
        <input v-model="keyword" class="input catalog__search" type="search" aria-label="搜索模板" placeholder="搜索名称或分类" />
        <select v-model="kindFilter" class="select catalog__filter" aria-label="模板种类">
          <option value="all">全部类别</option>
          <option value="item">物品</option>
          <option value="doorway">门洞</option>
          <option value="window">窗户</option>
        </select>
        <AppButton v-if="session.admin" size="sm" class="catalog__create" aria-label="新增物品模板" variant="primary" @click="openCreateItem">
          <AppIcon name="plus" :size="16" />新增<span>物品模板</span>
        </AppButton>
      </template>
      <AppButton v-else-if="session.admin" size="sm" class="catalog__create" aria-label="新增设备类型" variant="primary" @click="openCreateDevice">
        <AppIcon name="plus" :size="16" />新增<span>设备类型</span>
      </AppButton>
    </header>

    <p v-if="tab === 'items'" class="hint catalog__target">
      布置到 {{ targetFloor?.name || '当前楼层' }}{{ layout.dirty ? ' · 使用数量包含当前草稿' : '' }}
      <AppButton v-if="templateId || keyword || kindFilter !== 'all'" size="sm" variant="ghost" @click="clearFilters">查看全部模板</AppButton>
    </p>
    <p v-if="placementWarning" class="notice notice--warn" role="alert">{{ placementWarning }}</p>
    <p v-if="loading" class="notice">正在加载模板…</p>
    <p v-if="error" class="notice notice--error" role="alert">{{ error }}</p>

    <template v-if="tab === 'items'">
      <p v-if="!visibleItemTypes.length" class="empty">没有符合条件的模板。</p>
      <div v-else class="catalog__grid">
        <article v-for="type in visibleItemTypes" :key="type.id" class="catalog__card">
          <header class="catalog__card-head">
            <span class="catalog__thumb" aria-hidden="true">
              <img v-if="type.imageRef" :src="type.imageRef" alt="" loading="lazy" />
              <span v-else>{{ type.name.slice(0, 1) }}</span>
            </span>
            <div>
              <h2>{{ type.name }}</h2>
              <p class="hint">{{ categoryLabel(type.category) }} · {{ kindLabels[type.elementKind] }} · {{ anchorLabels[type.defaultAnchorType] }}</p>
            </div>
          </header>
          <p class="catalog__size">{{ type.widthCm }} × {{ type.depthCm }} × {{ type.heightCm }} cm</p>
          <p class="hint">{{ deviceTypeName(type.deviceTypeId) }} · {{ type.configSchema.properties.length }} 项属性</p>
          <div class="catalog__actions">
            <RouterLink v-if="usage.items.has(type.id)" :to="{ name: 'items', query: { template: type.id } }">
              已布置 {{ usage.items.get(type.id) }} 件
            </RouterLink>
            <span v-else class="hint">未布置</span>
            <AppButton size="sm" variant="ghost" :aria-label="'复制模板 ' + type.name" @click="duplicateItem(type)">复制</AppButton>
            <AppButton size="sm" variant="ghost" @click="openEditItem(type)">编辑</AppButton>
            <AppButton size="sm" variant="soft" :disabled="layout.loading || layout.saving" @click="place(type)">去布置</AppButton>
          </div>
        </article>
      </div>
    </template>

    <template v-else>
      <p v-if="!deviceTypes.length" class="empty">还没有设备类型。</p>
      <div v-else class="catalog__grid">
        <article v-for="type in deviceTypes" :key="type.id" class="catalog__card">
          <header class="catalog__card-head">
            <div>
              <h2>{{ type.name }}</h2>
              <p class="hint">{{ type.capabilities.length }} 项能力 · {{ itemTypes.filter(t => t.deviceTypeId === type.id).length }} 个物品模板</p>
            </div>
          </header>
          <ul class="catalog__caps">
            <li v-for="capability in type.capabilities" :key="capability.key">
              <strong>{{ capabilityLabel(capability.key) }}</strong>
              <span class="pill">默认{{ valueLabel(capability, capability.defaultValue) }}</span>
              <span v-if="!capability.writable" class="hint">只读</span>
            </li>
          </ul>
          <div class="catalog__actions">
            <RouterLink v-if="usage.devices.has(type.id)" :to="{ name: 'items', query: { deviceType: type.id, devices: '1' } }">
              查看 {{ usage.devices.get(type.id) }} 台设备
            </RouterLink>
            <span v-else class="hint">未布置</span>
            <AppButton size="sm" @click="openEditDevice(type)">编辑</AppButton>
          </div>
        </article>
      </div>
    </template>

    <AppDialog
      v-if="itemDialog"
      :title="itemDialog === 'create' ? '新增物品模板' : '编辑物品模板'"
      size="wide"
      :busy="busy"
      @close="itemDialog = null"
    >
      <div class="catalog__form">
        <div class="field-row">
          <label class="field">
            名称
            <input v-model="itemForm.name" class="input" />
          </label>
          <label class="field">
            分类
            <input v-model="itemForm.category" class="input" list="template-categories" />
            <datalist id="template-categories">
              <option v-for="category in categories" :key="category" :value="category" />
            </datalist>
          </label>
        </div>
        <div class="field-row">
          <label class="field">
            元素类别
            <select v-model="itemForm.elementKind" class="select">
              <option value="item">物品</option>
              <option value="doorway">门洞</option>
              <option value="window">窗户</option>
            </select>
          </label>
          <label class="field">
            默认安装方式
            <select v-model="itemForm.defaultAnchorType" class="select" :disabled="itemForm.elementKind !== 'item'">
              <option value="floor">落地</option>
              <option value="wall">墙挂</option>
              <option value="ceiling">吊顶</option>
            </select>
          </label>
        </div>
        <div class="field-row">
          <label class="field">
            宽 (cm)
            <input v-model="itemForm.widthCm" class="input" type="number" min="1" />
          </label>
          <label class="field">
            深 (cm)
            <input v-model="itemForm.depthCm" class="input" type="number" min="1" />
          </label>
        </div>
        <div class="field-row">
          <label class="field">
            高 (cm)
            <input v-model="itemForm.heightCm" class="input" type="number" min="1" />
          </label>
          <label class="field">
            绑定设备类型
            <select v-model="itemForm.deviceTypeId" class="select">
              <option value="">不绑定</option>
              <option v-for="type in deviceTypes" :key="type.id" :value="type.id">{{ type.name }}</option>
            </select>
          </label>
        </div>
        <div v-if="itemForm.deviceTypeId" class="catalog__features">
          <span v-for="cap in catalogStore.deviceTypesById.get(itemForm.deviceTypeId)?.capabilities" :key="cap.key" class="pill">
            {{ capabilityLabel(cap.key) }}
          </span>
        </div>
        <div class="catalog__appearance">
          <span class="catalog__thumb"><img :src="itemForm.imageRef" alt="模板示意图" /></span>
          <label class="field">三维外观与示意图
            <select class="select" :value="appearance" @change="useAppearance">
              <option value="">{{ itemForm.renderKey === 'box' ? '通用方形' : '自定义外观' }}</option>
              <option v-for="t in appearances" :key="t.id" :value="t.id">{{ t.name }}</option>
            </select>
          </label>
        </div>
        <PropertyFields v-model="itemForm.configSchemaText" />
        <details class="catalog__advanced">
          <summary>高级设置 · 外观与属性</summary>
          <label v-if="itemDialog === 'create'" class="field">模板编号（留空自动生成）<input v-model="itemForm.id" class="input" /></label>
          <label class="field">三维外观标识<input v-model="itemForm.renderKey" class="input" placeholder="box" /></label>
          <label class="field">图标来源<input v-model="itemForm.iconRef" class="input" required /></label>
          <label class="field">图片来源<input v-model="itemForm.imageRef" class="input" required /></label>
          <label class="field">自定义属性（JSON）
            <textarea v-model="itemForm.configSchemaText" class="textarea catalog__code" rows="7" spellcheck="false"></textarea>
          </label>
        </details>
      </div>
      <p v-if="dialogError" class="notice notice--error" role="alert">{{ dialogError }}</p>
      <template #footer>
        <AppButton size="sm" variant="ghost" :disabled="busy" @click="itemDialog = null">取消</AppButton>
        <AppButton size="sm" variant="primary" :loading="busy" @click="submitItem">保存</AppButton>
      </template>
    </AppDialog>

    <AppDialog
      v-if="deviceDialog"
      :title="deviceDialog === 'create' ? '新增设备类型' : '编辑设备类型'"
      size="wide"
      :busy="busy"
      @close="deviceDialog = null"
    >
      <div class="catalog__form">
        <label class="field">名称<input v-model="deviceForm.name" class="input" /></label>
        <CapabilityFields v-model="deviceForm.capabilitiesText" :types="deviceTypes" :creating="deviceDialog === 'create'" />
        <details class="catalog__advanced">
          <summary>高级设置 · 自定义设备能力</summary>
          <label v-if="deviceDialog === 'create'" class="field">
            设备类型编号（留空自动生成）
            <input v-model="deviceForm.id" class="input" />
          </label>
          <label class="field">能力列表（JSON）
            <textarea v-model="deviceForm.capabilitiesText" class="textarea catalog__code" rows="12" spellcheck="false"></textarea>
          </label>
        </details>
      </div>
      <p v-if="dialogError" class="notice notice--error" role="alert">{{ dialogError }}</p>
      <template #footer>
        <AppButton size="sm" variant="ghost" :disabled="busy" @click="deviceDialog = null">取消</AppButton>
        <AppButton size="sm" variant="primary" :loading="busy" @click="submitDevice">保存</AppButton>
      </template>
    </AppDialog>
  </div>
</template>

<style scoped lang="scss" src="./CatalogPage.scss"></style>
