import { useDeviceStore } from './devices'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  createDeviceType,
  createItemType,
  fetchDeviceTypes,
  fetchItemTypes,
  updateDeviceType,
  updateItemType,
} from '@/services/layout'
import type { DeviceType, ItemType } from '@/types/layout'
import type { CreateDeviceTypeInput, CreateItemTypeInput, SaveDeviceTypeInput, SaveItemTypeInput } from '@/services/layout'

function describeError(cause: unknown): string {
  return cause instanceof Error ? cause.message : '模板加载失败'
}

export const useCatalogStore = defineStore('catalog', () => {
  const itemTypes = ref<ItemType[]>([])
  const deviceTypes = ref<DeviceType[]>([])
  const loading = ref(false)
  const loaded = ref(false)
  const error = ref('')

  const itemTypesById = computed(() => new Map(itemTypes.value.map(type => [type.id, type])))
  const deviceTypesById = computed(() => new Map(deviceTypes.value.map(type => [type.id, type])))

  let request = 0
  async function load(force = false): Promise<void> {
    if ((loading.value || loaded.value) && !force) return
    const version = ++request
    loading.value = true
    try {
      const [items, devices] = await Promise.all([fetchItemTypes(), fetchDeviceTypes()])
      if (version !== request) return
      itemTypes.value = items
      deviceTypes.value = devices
      loaded.value = true
      error.value = ''
    } catch (cause) {
      if (version === request) error.value = describeError(cause)
    } finally {
      if (version === request) loading.value = false
    }
  }

  async function addItemType(input: CreateItemTypeInput): Promise<ItemType> {
    const created = await createItemType(input)
    itemTypes.value = [...itemTypes.value.filter(item => item.id !== created.id), created]
    return created
  }

  async function editItemType(typeId: string, input: SaveItemTypeInput): Promise<ItemType> {
    const updated = await updateItemType(typeId, input)
    itemTypes.value = itemTypes.value.map(type => (type.id === updated.id ? updated : type))
    loaded.value = true
    return updated
  }

  async function addDeviceType(input: CreateDeviceTypeInput): Promise<DeviceType> {
    const created = await createDeviceType(input)
    deviceTypes.value = [...deviceTypes.value.filter(item => item.id !== created.id), created]
    return created
  }

  async function editDeviceType(typeId: string, input: SaveDeviceTypeInput): Promise<DeviceType> {
    const updated = await updateDeviceType(typeId, input)
    await useDeviceStore().load()
    deviceTypes.value = deviceTypes.value.map(type => (type.id === updated.id ? updated : type))
    return updated
  }

  return {
    itemTypes,
    deviceTypes,
    itemTypesById,
    deviceTypesById,
    loading,
    loaded,
    error,
    load,
    addItemType,
    editItemType,
    addDeviceType,
    editDeviceType,
  }
})
