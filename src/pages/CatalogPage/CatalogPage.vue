<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import { useLayoutStore } from '@/stores/layout'
import { HttpError } from '@/services/http/client'
import {
  createDeviceType,
  createFurnitureType,
  fetchDeviceTypes,
  fetchFurnitureTypes,
  updateDeviceType,
  updateFurnitureType,
} from '@/services/layout'
import type {
  ConfigProperty,
  DeviceCapability,
  DeviceType,
  FurnitureType,
} from '@/types/layout'

type Tab = 'furniture' | 'devices'
type PropertyType = ConfigProperty['type']
type CapabilityType = DeviceCapability['valueType']

interface PropertyDraft {
  key: string
  label: string
  type: PropertyType
  defaultValue: string
  unit: string
  minimum: string
  maximum: string
  options: string
}

interface FurnitureDraft {
  id: string
  name: string
  category: string
  widthCm: number
  depthCm: number
  heightCm: number
  iconRef: string
  imageRef: string
  deviceTypeId: string
  properties: PropertyDraft[]
}

interface CapabilityDraft {
  key: string
  valueType: CapabilityType
  writable: boolean
  unit: string
  minimum: string
  maximum: string
  options: string
  defaultValue: string
}

interface DeviceDraft {
  id: string
  name: string
  capabilities: CapabilityDraft[]
}

const store = useLayoutStore()
const { catalog } = storeToRefs(store)
const tab = ref<Tab>('furniture')
const deviceTypes = ref<DeviceType[]>([])
const loading = ref(true)
const saving = ref(false)
const errorMessage = ref('')
const notice = ref('')
const furnitureDraft = ref<FurnitureDraft | null>(null)
const editingFurnitureId = ref<string | null>(null)
const deviceDraft = ref<DeviceDraft | null>(null)
const editingDeviceId = ref<string | null>(null)
let noticeTimer: number | undefined

const deviceTypeNames = computed(() =>
  new Map(deviceTypes.value.map(type => [type.id, type.name])))

function formatDetails(details: unknown): string {
  if (Array.isArray(details)) {
    return details.map(item => {
      if (item && typeof item === 'object') {
        const record = item as Record<string, unknown>
        const location = Array.isArray(record.location) ? record.location.join('.') : ''
        const message = typeof record.message === 'string' ? record.message : JSON.stringify(record)
        return location ? `${location}: ${message}` : message
      }
      return String(item)
    }).join('；')
  }
  if (details && typeof details === 'object') {
    return Object.entries(details as Record<string, unknown>)
      .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
      .join('；')
  }
  return ''
}

function showError(cause: unknown): void {
  if (cause instanceof HttpError) {
    const details = formatDetails(cause.details)
    errorMessage.value = details ? `${cause.message}：${details}` : cause.message
    return
  }
  errorMessage.value = cause instanceof Error ? cause.message : '操作失败，请稍后重试。'
}

function showNotice(message: string): void {
  notice.value = message
  errorMessage.value = ''
  if (noticeTimer) window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => { notice.value = '' }, 5000)
}

async function refresh(): Promise<void> {
  loading.value = true
  errorMessage.value = ''
  try {
    const [types, devices] = await Promise.all([fetchFurnitureTypes(), fetchDeviceTypes()])
    store.setCatalog(types)
    deviceTypes.value = devices
  } catch (cause) {
    showError(cause)
  } finally {
    loading.value = false
  }
}

function setTab(value: Tab): void {
  tab.value = value
}

function emptyProperty(): PropertyDraft {
  return {
    key: '', label: '', type: 'string', defaultValue: '',
    unit: '', minimum: '', maximum: '', options: '',
  }
}

function emptyCapability(): CapabilityDraft {
  return {
    key: '', valueType: 'boolean', writable: true,
    unit: '', minimum: '', maximum: '', options: '', defaultValue: 'false',
  }
}

function startCreateFurniture(): void {
  errorMessage.value = ''
  editingFurnitureId.value = null
  furnitureDraft.value = {
    id: '', name: '', category: 'furniture',
    widthCm: 100, depthCm: 60, heightCm: 75,
    iconRef: '', imageRef: '', deviceTypeId: '', properties: [],
  }
}

function startEditFurniture(type: FurnitureType): void {
  errorMessage.value = ''
  editingFurnitureId.value = type.id
  furnitureDraft.value = {
    id: type.id,
    name: type.name,
    category: type.category,
    widthCm: type.widthCm,
    depthCm: type.depthCm,
    heightCm: type.heightCm,
    iconRef: type.iconRef,
    imageRef: type.imageRef,
    deviceTypeId: type.deviceTypeId ?? '',
    properties: (type.configSchema?.properties ?? []).map(property => ({
      key: property.key,
      label: property.label,
      type: property.type,
      defaultValue: property.default === undefined || property.default === null
        ? ''
        : String(property.default),
      unit: property.unit ?? '',
      minimum: property.minimum === undefined || property.minimum === null ? '' : String(property.minimum),
      maximum: property.maximum === undefined || property.maximum === null ? '' : String(property.maximum),
      options: (property.options ?? []).join(', '),
    })),
  }
}

function cancelFurniture(): void {
  furnitureDraft.value = null
  editingFurnitureId.value = null
}

function addProperty(): void {
  furnitureDraft.value?.properties.push(emptyProperty())
}

function removeProperty(index: number): void {
  furnitureDraft.value?.properties.splice(index, 1)
}

function parsePropertyDefault(property: PropertyDraft): unknown {
  if (property.type === 'boolean') return property.defaultValue === 'true'
  if (property.type === 'number') {
    return property.defaultValue.trim() ? Number(property.defaultValue) : null
  }
  return property.defaultValue
}

async function saveFurniture(): Promise<void> {
  const draft = furnitureDraft.value
  if (!draft || saving.value) return
  saving.value = true
  errorMessage.value = ''
  try {
    const properties: ConfigProperty[] = draft.properties
      .filter(property => property.key.trim() && property.label.trim())
      .map(property => ({
        key: property.key.trim(),
        label: property.label.trim(),
        type: property.type,
        default: parsePropertyDefault(property),
        unit: property.unit.trim() || null,
        minimum: property.type === 'number' && property.minimum.trim() ? Number(property.minimum) : null,
        maximum: property.type === 'number' && property.maximum.trim() ? Number(property.maximum) : null,
        options: property.type === 'enum'
          ? property.options.split(/[,，]/).map(option => option.trim()).filter(Boolean)
          : null,
      }))
    const payload = {
      name: draft.name.trim(),
      category: draft.category.trim(),
      widthCm: Number(draft.widthCm),
      depthCm: Number(draft.depthCm),
      heightCm: Number(draft.heightCm),
      iconRef: draft.iconRef.trim(),
      imageRef: draft.imageRef.trim(),
      configSchema: { properties },
      deviceTypeId: draft.deviceTypeId || null,
    }
    if (editingFurnitureId.value) {
      await updateFurnitureType(editingFurnitureId.value, payload)
    } else {
      await createFurnitureType({ id: draft.id.trim() || undefined, ...payload })
    }
    await refresh()
    cancelFurniture()
    showNotice('家具模板已保存。')
  } catch (cause) {
    showError(cause)
  } finally {
    saving.value = false
  }
}

function startCreateDevice(): void {
  errorMessage.value = ''
  editingDeviceId.value = null
  deviceDraft.value = { id: '', name: '', capabilities: [emptyCapability()] }
}

function startEditDevice(type: DeviceType): void {
  errorMessage.value = ''
  editingDeviceId.value = type.id
  deviceDraft.value = {
    id: type.id,
    name: type.name,
    capabilities: type.capabilities.map(capability => ({
      key: capability.key,
      valueType: capability.valueType,
      writable: capability.writable,
      unit: capability.unit ?? '',
      minimum: capability.minimum === undefined || capability.minimum === null ? '' : String(capability.minimum),
      maximum: capability.maximum === undefined || capability.maximum === null ? '' : String(capability.maximum),
      options: (capability.options ?? []).join(', '),
      defaultValue: String(capability.defaultValue),
    })),
  }
}

function cancelDevice(): void {
  deviceDraft.value = null
  editingDeviceId.value = null
}

function addCapability(): void {
  deviceDraft.value?.capabilities.push(emptyCapability())
}

function removeCapability(index: number): void {
  deviceDraft.value?.capabilities.splice(index, 1)
}

function parseCapabilityDefault(capability: CapabilityDraft): unknown {
  if (capability.valueType === 'boolean') return capability.defaultValue === 'true'
  if (capability.valueType === 'number') {
    const value = Number(capability.defaultValue)
    return Number.isFinite(value) ? value : 0
  }
  return capability.defaultValue
}

async function saveDevice(): Promise<void> {
  const draft = deviceDraft.value
  if (!draft || saving.value) return
  saving.value = true
  errorMessage.value = ''
  try {
    const capabilities: DeviceCapability[] = draft.capabilities
      .filter(capability => capability.key.trim())
      .map(capability => ({
        key: capability.key.trim(),
        valueType: capability.valueType,
        writable: capability.writable,
        unit: capability.unit.trim() || null,
        minimum: capability.valueType === 'number' && capability.minimum.trim()
          ? Number(capability.minimum)
          : null,
        maximum: capability.valueType === 'number' && capability.maximum.trim()
          ? Number(capability.maximum)
          : null,
        options: capability.valueType === 'enum'
          ? capability.options.split(/[,，]/).map(option => option.trim()).filter(Boolean)
          : null,
        defaultValue: parseCapabilityDefault(capability),
      }))
    const payload = { name: draft.name.trim(), capabilities }
    if (editingDeviceId.value) {
      await updateDeviceType(editingDeviceId.value, payload)
    } else {
      await createDeviceType({ id: draft.id.trim() || undefined, ...payload })
    }
    await refresh()
    cancelDevice()
    showNotice('设备类型已保存。')
  } catch (cause) {
    showError(cause)
  } finally {
    saving.value = false
  }
}

onMounted(() => { void refresh() })
onUnmounted(() => {
  if (noticeTimer) window.clearTimeout(noticeTimer)
})
</script>

<template>
  <section class="catalog">
    <h1 class="visually-hidden">家具库</h1>
    <header class="catalog__navigation">
      <div class="catalog__tabs" role="group" aria-label="家具库分类">
        <AppButton size="sm" :variant="tab === 'furniture' ? 'soft' : 'ghost'" :aria-pressed="tab === 'furniture'" @click="setTab('furniture')">
          家具模板
        </AppButton>
        <AppButton size="sm" :variant="tab === 'devices' ? 'soft' : 'ghost'" :aria-pressed="tab === 'devices'" @click="setTab('devices')">
          设备类型
        </AppButton>
      </div>
    </header>

    <p v-if="notice" class="catalog__notice" role="status">{{ notice }}</p>
    <p v-if="errorMessage" class="catalog__error" role="alert">{{ errorMessage }}</p>
    <p v-if="loading" class="catalog__state">正在加载家具库…</p>

    <template v-else-if="tab === 'furniture'">
      <div class="catalog__toolbar">
        <span>共 {{ catalog.length }} 个模板</span>
        <AppButton variant="primary" @click="startCreateFurniture">新增模板</AppButton>
      </div>

      <div class="catalog__body">
        <div class="catalog__grid">
          <article v-for="type in catalog" :key="type.id" class="catalog__card">
            <img :src="type.imageRef" :alt="type.name" />
            <div class="catalog__card-main">
              <h2>{{ type.name }}</h2>
              <p>{{ type.category }} · {{ type.widthCm }} × {{ type.depthCm }} × {{ type.heightCm }} cm</p>
              <p class="catalog__meta">
                设备类型：{{ type.deviceTypeId ? (deviceTypeNames.get(type.deviceTypeId) ?? type.deviceTypeId) : '无' }}
              </p>
              <p class="catalog__meta">物品属性：{{ type.configSchema?.properties?.length ?? 0 }} 项</p>
            </div>
            <AppButton size="sm" variant="soft" class="catalog__edit" @click="startEditFurniture(type)">编辑</AppButton>
          </article>
        </div>

        <aside v-if="furnitureDraft" class="catalog__editor" aria-label="家具模板编辑">
          <h2>{{ editingFurnitureId ? '编辑家具模板' : '新增家具模板' }}</h2>
          <label class="catalog__field">
            模板 ID
            <input v-model="furnitureDraft.id" :disabled="!!editingFurnitureId" placeholder="留空自动生成" />
          </label>
          <label class="catalog__field">
            名称
            <input v-model="furnitureDraft.name" />
          </label>
          <label class="catalog__field">
            类别
            <input v-model="furnitureDraft.category" placeholder="furniture / lighting / appliance / curtain" />
          </label>
          <div class="catalog__pair">
            <label class="catalog__field">宽 (cm)<input v-model.number="furnitureDraft.widthCm" type="number" min="1" /></label>
            <label class="catalog__field">深 (cm)<input v-model.number="furnitureDraft.depthCm" type="number" min="1" /></label>
            <label class="catalog__field">高 (cm)<input v-model.number="furnitureDraft.heightCm" type="number" min="1" /></label>
          </div>
          <label class="catalog__field">
            图标标识
            <input v-model="furnitureDraft.iconRef" />
          </label>
          <label class="catalog__field">
            示意图（URL 或 data URI）
            <textarea v-model="furnitureDraft.imageRef" rows="3" />
          </label>
          <label class="catalog__field">
            关联设备类型
            <select v-model="furnitureDraft.deviceTypeId">
              <option value="">无（普通家具）</option>
              <option v-for="type in deviceTypes" :key="type.id" :value="type.id">{{ type.name }}</option>
            </select>
          </label>

          <h3 class="catalog__subhead">可配置物品属性</h3>
          <div v-for="(property, index) in furnitureDraft.properties" :key="index" class="catalog__row">
            <label class="catalog__field">键<input v-model="property.key" /></label>
            <label class="catalog__field">名称<input v-model="property.label" /></label>
            <label class="catalog__field">
              类型
              <select v-model="property.type">
                <option value="string">文本</option>
                <option value="number">数值</option>
                <option value="boolean">布尔</option>
                <option value="enum">枚举</option>
                <option value="color">颜色</option>
              </select>
            </label>
            <label class="catalog__field">默认值<input v-model="property.defaultValue" /></label>
            <label class="catalog__field">单位<input v-model="property.unit" /></label>
            <label v-if="property.type === 'number'" class="catalog__field">最小值<input v-model="property.minimum" type="number" /></label>
            <label v-if="property.type === 'number'" class="catalog__field">最大值<input v-model="property.maximum" type="number" /></label>
            <label v-if="property.type === 'enum'" class="catalog__field">选项（逗号分隔）<input v-model="property.options" /></label>
            <AppButton size="sm" variant="danger" class="catalog__remove" @click="removeProperty(index)">删除属性</AppButton>
          </div>
          <AppButton variant="soft" class="catalog__add" @click="addProperty">添加属性</AppButton>

          <div class="catalog__actions">
            <AppButton variant="primary" :loading="saving" @click="saveFurniture">
              {{ saving ? '保存中…' : '保存模板' }}
            </AppButton>
            <AppButton @click="cancelFurniture">取消</AppButton>
          </div>
        </aside>
      </div>
    </template>

    <template v-else>
      <div class="catalog__toolbar">
        <span>共 {{ deviceTypes.length }} 个设备类型</span>
        <AppButton variant="primary" @click="startCreateDevice">新增设备类型</AppButton>
      </div>

      <div class="catalog__body">
        <div class="catalog__grid">
          <article v-for="type in deviceTypes" :key="type.id" class="catalog__card catalog__card--device">
            <div class="catalog__card-main">
              <h2>{{ type.name }}</h2>
              <p class="catalog__meta">{{ type.id }}</p>
              <ul class="catalog__capabilities">
                <li v-for="capability in type.capabilities" :key="capability.key">
                  <strong>{{ capability.key }}</strong>
                  <span>{{ capability.valueType }}{{ capability.unit ? ` · ${capability.unit}` : '' }}</span>
                </li>
              </ul>
            </div>
            <AppButton size="sm" variant="soft" class="catalog__edit" @click="startEditDevice(type)">编辑</AppButton>
          </article>
        </div>

        <aside v-if="deviceDraft" class="catalog__editor" aria-label="设备类型编辑">
          <h2>{{ editingDeviceId ? '编辑设备类型' : '新增设备类型' }}</h2>
          <label class="catalog__field">
            类型 ID
            <input v-model="deviceDraft.id" :disabled="!!editingDeviceId" placeholder="留空自动生成" />
          </label>
          <label class="catalog__field">
            名称
            <input v-model="deviceDraft.name" />
          </label>

          <h3 class="catalog__subhead">能力</h3>
          <div v-for="(capability, index) in deviceDraft.capabilities" :key="index" class="catalog__row">
            <label class="catalog__field">键<input v-model="capability.key" /></label>
            <label class="catalog__field">
              值类型
              <select v-model="capability.valueType">
                <option value="boolean">布尔</option>
                <option value="number">数值</option>
                <option value="enum">枚举</option>
              </select>
            </label>
            <label class="catalog__field catalog__field--check">
              可写
              <input v-model="capability.writable" type="checkbox" />
            </label>
            <label class="catalog__field">单位<input v-model="capability.unit" /></label>
            <label v-if="capability.valueType === 'number'" class="catalog__field">最小值<input v-model="capability.minimum" type="number" /></label>
            <label v-if="capability.valueType === 'number'" class="catalog__field">最大值<input v-model="capability.maximum" type="number" /></label>
            <label v-if="capability.valueType === 'enum'" class="catalog__field">选项（逗号分隔）<input v-model="capability.options" /></label>
            <label class="catalog__field">默认值<input v-model="capability.defaultValue" /></label>
            <AppButton size="sm" variant="danger" class="catalog__remove" @click="removeCapability(index)">删除能力</AppButton>
          </div>
          <AppButton variant="soft" class="catalog__add" @click="addCapability">添加能力</AppButton>

          <div class="catalog__actions">
            <AppButton variant="primary" :loading="saving" @click="saveDevice">
              {{ saving ? '保存中…' : '保存设备类型' }}
            </AppButton>
            <AppButton @click="cancelDevice">取消</AppButton>
          </div>
        </aside>
      </div>
    </template>
  </section>
</template>

<style scoped lang="scss" src="./CatalogPage.scss"></style>
