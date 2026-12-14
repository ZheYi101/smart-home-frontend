<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import { useCatalogStore } from '@/stores/catalog'
import { useDeviceStore } from '@/stores/devices'
import { useLayoutStore } from '@/stores/layout'
import {
  exportFloorItems,
  importFloorItems,
} from '@/services/layout'
import type { Doorway, Item, WindowElement } from '@/types/layout'
import { wallLength } from '@/utils/geometry'

type Row =
  | { kind: 'item'; id: string; name: string; category: string; room: string; location: string; deviceId: string | null }
  | { kind: 'doorway' | 'window'; id: string; name: string; category: string; room: string; location: string; deviceId: string | null }

const store = useLayoutStore()
const catalogStore = useCatalogStore()
const deviceStore = useDeviceStore()
const router = useRouter()
const { rooms, items, doorways, windows, floor, dirty, saving, status } = storeToRefs(store)
const { devices } = storeToRefs(deviceStore)

const keyword = ref('')
const roomFilter = ref('')
const kindFilter = ref('')
const deviceOnly = ref(false)
const confirming = ref<string | null>(null)
const notice = ref('')
const importing = ref(false)
const importError = ref('')
const showImport = ref(false)
const importPreview = ref<Item[]>([])
const fileInput = ref<HTMLInputElement | null>(null)

const roomNames = computed(() => new Map(rooms.value.map(room => [room.id, room.name])))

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

function positionText(kind: string, value: Item | Doorway | WindowElement): string {
  if (kind === 'doorway' || kind === 'window') {
    const opening = value as Doorway | WindowElement
    const wall = store.wallById(opening.wallId)
    const length = wall ? Math.round(wallLength(wall)) : '?'
    return `沿墙 ${Math.round(opening.offsetCm)} / ${length} cm`
  }
  const item = value as Item
  if (item.anchorType === 'wall') {
    return `沿墙 ${Math.round((item.position as { offsetCm: number }).offsetCm)} cm`
  }
  const position = item.position as { xCm: number; yCm: number }
  return `${Math.round(position.xCm)}, ${Math.round(position.yCm)} cm`
}

const rows = computed<Row[]>(() => {
  const result: Row[] = []
  for (const item of items.value) {
    const type = catalogStore.itemTypesById.get(item.itemTypeId)
    result.push({
      kind: 'item',
      id: item.id,
      name: item.name,
      category: type?.category ?? '物品',
      room: roomNames.value.get(item.roomId) ?? '未归属',
      location: positionText('item', item),
      deviceId: item.deviceId ?? null,
    })
  }
  for (const doorway of doorways.value) {
    const type = catalogStore.itemTypesById.get(doorway.itemTypeId)
    result.push({
      kind: 'doorway',
      id: doorway.id,
      name: doorway.name,
      category: type?.category ?? '门洞',
      room: doorway.roomIds.map(id => roomNames.value.get(id) ?? '?').join(' / '),
      location: positionText('doorway', doorway),
      deviceId: doorway.deviceId ?? null,
    })
  }
  for (const windowEntry of windows.value) {
    const type = catalogStore.itemTypesById.get(windowEntry.itemTypeId)
    result.push({
      kind: 'window',
      id: windowEntry.id,
      name: windowEntry.name,
      category: type?.category ?? '窗户',
      room: windowEntry.roomId ? roomNames.value.get(windowEntry.roomId) ?? '未归属' : '未指定',
      location: positionText('window', windowEntry),
      deviceId: windowEntry.deviceId ?? null,
    })
  }
  return result
})

const visibleRows = computed(() => {
  const search = keyword.value.trim().toLowerCase()
  return rows.value.filter(row => {
    if (roomFilter.value && !row.room.includes(roomFilter.value)) return false
    if (kindFilter.value && row.kind !== kindFilter.value) return false
    if (deviceOnly.value && !row.deviceId) return false
    if (!search) return true
    return row.name.toLowerCase().includes(search)
      || row.category.toLowerCase().includes(search)
      || row.room.toLowerCase().includes(search)
  })
})

function deviceStatus(deviceId: string | null): { label: string; className: string } {
  if (!deviceId) return { label: '无', className: 'pill' }
  const snapshot = devices.value[deviceId]
  if (!snapshot) return { label: '未知', className: 'pill' }
  return snapshot.online
    ? { label: '在线', className: 'pill pill--good' }
    : { label: '离线', className: 'pill pill--warn' }
}

function locate(row: Row): void {
  store.select(row.kind, row.id)
  void router.push({ name: 'plan' })
}

function remove(row: Row): void {
  if (confirming.value !== row.id) {
    confirming.value = row.id
    return
  }
  if (row.kind === 'item') store.removeItem(row.id)
  else if (row.kind === 'doorway') store.removeOpening('doorway', row.id)
  else store.removeOpening('window', row.id)
  confirming.value = null
  notice.value = '已从草稿移除，保存后生效。'
}

async function save(): Promise<void> {
  const ok = await store.save()
  notice.value = ok ? '布局已保存。' : '保存失败，请查看户型页提示。'
}

async function downloadJson(): Promise<void> {
  if (!floor.value) return
  try {
    const payload = await exportFloorItems(floor.value.id)
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `items-${floor.value.name}.json`
    link.click()
    URL.revokeObjectURL(url)
    notice.value = `已导出 ${payload.items.length} 个物品。`
  } catch (cause) {
    notice.value = cause instanceof Error ? cause.message : '导出失败'
  }
}

function pickFile(): void {
  fileInput.value?.click()
}

async function onFileChosen(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  importError.value = ''
  try {
    const text = await file.text()
    const payload = JSON.parse(text) as { formatVersion?: number; items?: Item[] }
    if (payload.formatVersion !== 2 || !Array.isArray(payload.items)) {
      throw new Error('文件不是 formatVersion 2 的物品导出格式。')
    }
    importPreview.value = payload.items
    showImport.value = true
  } catch (cause) {
    importError.value = cause instanceof Error ? cause.message : '无法读取文件'
  }
  ;(event.target as HTMLInputElement).value = ''
}

async function confirmImport(): Promise<void> {
  if (!floor.value || !importPreview.value.length) return
  importing.value = true
  importError.value = ''
  try {
    const updated = await importFloorItems(floor.value.id, {
      revision: floor.value.revision,
      homeRevision: floor.value.homeRevision,
      formatVersion: 2,
      items: importPreview.value,
    })
    showImport.value = false
    importPreview.value = []
    notice.value = `已导入 ${updated.items.length} 个物品，正在刷新。`
    await store.reload()
  } catch (cause) {
    importError.value = cause instanceof Error ? cause.message : '导入失败'
  } finally {
    importing.value = false
  }
}

onMounted(() => {
  void store.initialize()
})
</script>

<template>
  <div class="app-page items">
    <header class="items__toolbar">
      <input v-model="keyword" class="input items__search" type="search" placeholder="搜索名称、类别或房间" />
      <select v-model="roomFilter" class="select">
        <option value="">全部房间</option>
        <option v-for="room in rooms" :key="room.id" :value="room.name">{{ room.name }}</option>
      </select>
      <select v-model="kindFilter" class="select">
        <option value="">全部类别</option>
        <option value="item">物品</option>
        <option value="doorway">门洞</option>
        <option value="window">窗户</option>
      </select>
      <label class="items__check">
        <input v-model="deviceOnly" type="checkbox" />
        仅看设备
      </label>
      <div class="items__actions">
        <AppButton size="sm" variant="ghost" :disabled="dirty || !floor" @click="downloadJson">导出物品</AppButton>
        <AppButton size="sm" variant="secondary" :disabled="dirty || !floor" @click="pickFile">导入物品</AppButton>
        <AppButton size="sm" variant="primary" :disabled="!dirty" :loading="saving" @click="save">保存布局</AppButton>
      </div>
      <input ref="fileInput" class="visually-hidden" type="file" accept="application/json" @change="onFileChosen" />
    </header>

    <p v-if="dirty" class="notice notice--warn">当前有未保存的改动，导入导出仅在已保存的布局上操作。</p>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <p v-if="importError" class="notice notice--error" role="alert">{{ importError }}</p>

    <section class="panel items__panel">
      <div class="panel__head">
        <h2 class="panel__title">空间清单</h2>
        <span class="hint">{{ visibleRows.length }} 项 · {{ floor?.name ?? '未加载' }}</span>
      </div>

      <div v-if="status === 'loading' && !floor" class="empty">正在加载布局…</div>
      <div v-else-if="!visibleRows.length" class="empty">
        <p>没有符合条件的对象。</p>
        <AppButton size="sm" variant="secondary" @click="router.push({ name: 'plan' })">去户型页布置</AppButton>
      </div>
      <div v-else class="items__table-wrap">
        <table class="items__table">
          <thead>
            <tr>
              <th>名称</th>
              <th>类别</th>
              <th>房间</th>
              <th>位置</th>
              <th>设备</th>
              <th aria-label="操作"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in visibleRows" :key="`${row.kind}:${row.id}`">
              <td>
                <button type="button" class="items__name" @click="locate(row)">{{ row.name }}</button>
              </td>
              <td>{{ categoryLabel(row.category) }}</td>
              <td>{{ row.room }}</td>
              <td class="items__mono">{{ row.location }}</td>
              <td><span :class="deviceStatus(row.deviceId).className">{{ deviceStatus(row.deviceId).label }}</span></td>
              <td class="items__row-actions">
                <AppButton size="sm" variant="ghost" @click="locate(row)">定位</AppButton>
                <AppButton size="sm" variant="danger" @click="remove(row)">
                  {{ confirming === row.id ? '确认删除' : '删除' }}
                </AppButton>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <AppDialog v-if="showImport" title="导入物品" size="standard" @close="showImport = false">
      <p class="hint">将向当前楼层追加 {{ importPreview.length }} 个物品，设备由服务端按模板自动创建。</p>
      <ul class="items__preview">
        <li v-for="item in importPreview.slice(0, 8)" :key="item.id">
          <strong>{{ item.name }}</strong>
          <span>{{ item.anchorType === 'wall' ? '墙挂' : item.anchorType === 'ceiling' ? '吊顶' : '落地' }}</span>
        </li>
        <li v-if="importPreview.length > 8" class="hint">以及另外 {{ importPreview.length - 8 }} 件…</li>
      </ul>
      <p v-if="importError" class="notice notice--error" role="alert">{{ importError }}</p>
      <template #footer>
        <AppButton size="sm" variant="ghost" :disabled="importing" @click="showImport = false">取消</AppButton>
        <AppButton size="sm" variant="primary" :loading="importing" @click="confirmImport">确认导入</AppButton>
      </template>
    </AppDialog>
  </div>
</template>

<style scoped lang="scss" src="./ItemsPage.scss"></style>
