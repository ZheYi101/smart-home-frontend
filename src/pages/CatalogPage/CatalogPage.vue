<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import { formError } from '@/services/http/client'
import { useSessionStore } from '@/stores/session'
import { useCatalogStore } from '@/stores/catalog'
import type { AnchorType, DeviceCapability, DeviceType, ElementKind, ItemType } from '@/types/layout'

const session = useSessionStore()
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
const categoryLabels: Record<string, string> = {
  furniture: '家具',
  lighting: '照明',
  appliance: '电器',
  opening: '门窗',
  others: '其他',
  other: '其他',
}

function categoryLabel(category: string): string {
  return categoryLabels[category] ?? category
}

const visibleItemTypes = computed(() =>
  itemTypes.value.filter(type => kindFilter.value === 'all' || type.elementKind === kindFilter.value))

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

function openEditItem(type: ItemType): void {
  Object.assign(itemForm, {
    id: type.id,
    name: type.name,
    elementKind: type.elementKind,
    category: type.category,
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
    dialogError.value = '图标和图片均为必填项，可使用内置的 /template.svg。'
    return
  }
  let configSchema: ItemType['configSchema']
  try {
    configSchema = JSON.parse(itemForm.configSchemaText || '{"properties": []}')
    if (!Array.isArray(configSchema?.properties)) {
      dialogError.value = '属性定义需要包含 properties 数组。'
      return
    }
  } catch {
    dialogError.value = '属性 schema 不是合法 JSON。'
    return
  }
  const payload = {
    elementKind: itemForm.elementKind,
    name: itemForm.name.trim(),
    category: itemForm.category.trim() || '其他',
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
  if (!deviceTypeId) return '无设备'
  return catalogStore.deviceTypesById.get(deviceTypeId)?.name ?? deviceTypeId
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
        <select v-model="kindFilter" class="select catalog__filter">
          <option value="all">全部类别</option>
          <option value="item">物品</option>
          <option value="doorway">门洞</option>
          <option value="window">窗户</option>
        </select>
        <AppButton v-if="session.admin" size="sm" variant="primary" @click="openCreateItem">新增物品模板</AppButton>
      </template>
      <AppButton v-else-if="session.admin" size="sm" variant="primary" @click="openCreateDevice">新增设备类型</AppButton>
    </header>

    <p v-if="loading" class="notice">正在加载模板…</p>
    <p v-if="error" class="notice notice--error" role="alert">{{ error }}</p>

    <template v-if="tab === 'items'">
      <p v-if="!visibleItemTypes.length" class="empty">还没有物品模板，先新增一个吧。</p>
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
          <p class="hint">设备：{{ deviceTypeName(type.deviceTypeId) }} · 渲染：{{ type.renderKey }}</p>
          <p class="hint">属性：{{ type.configSchema.properties.length }} 项</p>
          <AppButton v-if="session.admin" size="sm" variant="secondary" @click="openEditItem(type)">编辑</AppButton>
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
              <p class="hint">{{ type.id }}</p>
            </div>
          </header>
          <ul class="catalog__caps">
            <li v-for="capability in type.capabilities" :key="capability.key">
              <strong>{{ capability.key }}</strong>
              <span class="pill">{{ capability.valueType }}{{ capability.unit ? ` · ${capability.unit}` : '' }}</span>
              <span v-if="!capability.writable" class="hint">只读</span>
            </li>
          </ul>
          <AppButton v-if="session.admin" size="sm" variant="secondary" @click="openEditDevice(type)">编辑</AppButton>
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
        <label v-if="itemDialog === 'create'" class="field">
          模板 ID（可选，留空自动生成）
          <input v-model="itemForm.id" class="input" placeholder="builtin.custom-lamp" />
        </label>
        <div class="field-row">
          <label class="field">
            名称
            <input v-model="itemForm.name" class="input" />
          </label>
          <label class="field">
            分类
            <input v-model="itemForm.category" class="input" />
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
            渲染键
            <input v-model="itemForm.renderKey" class="input" placeholder="box / lamp / sofa" />
          </label>
        </div>
        <div class="field-row">
          <label class="field">
            图标地址（必填）
            <input v-model="itemForm.iconRef" class="input" placeholder="/template.svg" required />
            <small v-if="!itemForm.iconRef.trim()" role="alert">请填写地址</small>
          </label>
          <label class="field">
            图片地址（必填）
            <input v-model="itemForm.imageRef" class="input" placeholder="/template.svg" required />
            <small v-if="!itemForm.imageRef.trim()" role="alert">请填写地址</small>
          </label>
        </div>
        <label class="field">
          绑定设备类型
          <select v-model="itemForm.deviceTypeId" class="select">
            <option value="">不绑定</option>
            <option v-for="type in deviceTypes" :key="type.id" :value="type.id">{{ type.name }}</option>
          </select>
        </label>
        <label class="field">
          属性 schema（JSON）
          <textarea v-model="itemForm.configSchemaText" class="textarea catalog__code" rows="7" spellcheck="false"></textarea>
        </label>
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
        <label v-if="deviceDialog === 'create'" class="field">
          设备类型 ID（可选）
          <input v-model="deviceForm.id" class="input" placeholder="builtin.curtain" />
        </label>
        <label class="field">
          名称
          <input v-model="deviceForm.name" class="input" />
        </label>
        <label class="field">
          能力列表（JSON 数组）
          <textarea v-model="deviceForm.capabilitiesText" class="textarea catalog__code" rows="12" spellcheck="false"></textarea>
        </label>
        <p class="hint">
          每项包含 key、valueType（boolean / number / enum）、writable、unit、minimum、maximum、options、defaultValue。
        </p>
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
