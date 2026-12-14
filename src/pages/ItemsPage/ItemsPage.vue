<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import { useCatalogStore } from '@/stores/catalog'
import { useSessionStore } from '@/stores/session'
import { copyItem, readItems, importProblem } from '@/utils/itemTransfer'
import { deviceSummary } from '@/utils/deviceDisplay'
import { useDeviceStore } from '@/stores/devices'
import { useLayoutStore } from '@/stores/layout'
import { exportFloorItems } from '@/services/layout'
import type { Doorway, Item, WallPosition, WindowElement } from '@/types/layout'
import { wallLength, wallItemRooms } from '@/utils/geometry'

interface Row {
  kind: 'item' | 'doorway' | 'window'
  id: string
  name: string
  category: string
  room: string
  roomIds: string[]
  location: string
  deviceId: string | null
}

const session = useSessionStore()
const store = useLayoutStore()
const catalogStore = useCatalogStore()
const deviceStore = useDeviceStore()
const router = useRouter()
const { rooms, items, doorways, windows, floor, dirty, saving, status } = storeToRefs(store)
const { devices } = storeToRefs(deviceStore)

const keyword = ref('')
const roomFilter = ref('')
const kindFilter = ref('')
const categoryFilter = ref('')
const copyMode = ref(false)
const copyIds = ref<string[]>([])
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
      roomIds: [item.roomId],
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
      roomIds: doorway.roomIds,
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
      roomIds: windowEntry.roomId ? [windowEntry.roomId] : [],
      room: windowEntry.roomId ? roomNames.value.get(windowEntry.roomId) ?? '未归属' : '未指定',
      location: positionText('window', windowEntry),
      deviceId: windowEntry.deviceId ?? null,
    })
  }
  return result
})

const categories = computed(() => [...new Set(rows.value.map(row => row.category))])
const visibleRows = computed(() => {
  const search = keyword.value.trim().toLowerCase()
  return rows.value.filter(row => {
    if (roomFilter.value && !row.roomIds.includes(roomFilter.value)) return false
    if (categoryFilter.value && row.category !== categoryFilter.value) return false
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
    ? { label: deviceSummary(snapshot), className: 'pill pill--good' }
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
  notice.value = ok ? (dirty.value ? '仍有后续改动待保存。' : '布局已保存。') : ''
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
    notice.value = `已导出 ${payload.items.length} 件物品，不含门窗、场景和设备状态。`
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
    preview(readItems(await file.text()), false)
  } catch (cause) {
    importError.value = cause instanceof Error ? cause.message : '无法读取文件'
  }
  ;(event.target as HTMLInputElement).value = ''
}

function preview(batch: Item[], copy: boolean) {
  importError.value = ''
  copyMode.value = copy
  copyIds.value = batch.map(item => copyItem(item).id)
  importPreview.value = batch.map(item => ({ ...item, deviceId: null }))
  for (const item of importPreview.value) {
    if (item.anchorType === 'wall') resolveWall(item)
  }
  showImport.value = true
}

function copyRow(id: string) {
  const item = items.value.find(entry => entry.id === id)
  if (item) preview([{ ...item, name: item.name + ' 副本', position: { ...item.position } }], true)
}

function candidates(item: Item) {
  const wall = store.wallById(item.wallId)
  if (!wall) return []
  return wallItemRooms(rooms.value, wall, (item.position as WallPosition).offsetCm,
    item.dimensions.widthCm, item.dimensions.depthCm)
}

function resolveWall(item: Item) {
  if (!store.wallById(item.wallId)) item.wallId = null
  const options = candidates(item)
  if (!options.some(room => room.id === item.roomId)) item.roomId = options.length === 1 ? options[0].id : ''
}

const problem = computed(() => {
  const known = new Set(store.floors.flatMap(f => [...f.items, ...f.doorways, ...f.windows].map(el => el.id)))
  for (const [index, entry] of importPreview.value.entries()) {
    const label = '第 ' + (index + 1) + ' 件「' + entry.name + '」'
    if (!copyMode.value && known.has(entry.id)) return label + '编号已有记录，如需副本请选择复制模式。'
    known.add(entry.id)
    if (!catalogStore.itemTypesById.has(entry.itemTypeId)) return label + '模板不存在，请核对文件。'
    if (!entry.name.trim()) return label + '请填写名称。'
    if (entry.anchorType === 'wall') {
      if (!entry.wallId) return label + '请选择目标墙段。'
      if (!candidates(entry).some(room => room.id === entry.roomId)) return label + '请核对沿墙位置并选择相邻房间。'
    }
  }
  return ''
})

async function confirmImport(): Promise<void> {
  if (problem.value || !importPreview.value.length || importing.value) return
  importing.value = true
  importError.value = ''
  const batch = importPreview.value.map((item, index) =>
    copyMode.value ? { ...item, id: copyIds.value[index] } : item)
  try {
    await store.appendItems(batch)
    showImport.value = false
    importPreview.value = []
    notice.value = '已导入 ' + batch.length + ' 件物品。'
  } catch (cause) {
    importError.value = importProblem(cause, batch)
    await store.syncHome()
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
      <select v-model="roomFilter" class="select" aria-label="所在房间">
        <option value="">全部房间</option>
        <option v-for="room in rooms" :key="room.id" :value="room.id">{{ room.name }}</option>
      </select>
      <select v-model="kindFilter" class="select" aria-label="元素种类">
        <option value="">全部种类</option>
        <option value="item">物品</option>
        <option value="doorway">门洞</option>
        <option value="window">窗户</option>
      </select>
      <select v-model="categoryFilter" class="select" aria-label="模板类别">
        <option value="">全部类别</option>
        <option v-for="category in categories" :key="category" :value="category">{{ categoryLabel(category) }}</option>
      </select>
      <label class="items__check">
        <input v-model="deviceOnly" type="checkbox" />
        仅看设备
      </label>
      <div class="items__actions">
        <AppButton size="sm" variant="ghost" :disabled="dirty || !floor" @click="downloadJson">导出物品</AppButton>
        <AppButton v-if="session.admin" size="sm" variant="secondary" :disabled="dirty || !floor || saving" @click="pickFile">导入物品</AppButton>
        <AppButton v-if="session.admin" size="sm" variant="primary" :disabled="!dirty" :loading="saving" @click="save">保存布局</AppButton>
      </div>
      <input ref="fileInput" class="visually-hidden" type="file" accept="application/json" @change="onFileChosen" />
    </header>

    <p v-if="dirty" class="notice notice--warn">当前有未保存的改动，导入导出仅在已保存的布局上操作。</p>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <p v-if="store.error" role="alert" class="notice notice--error">{{ store.error }}</p>
    <p v-if="importError && !showImport" class="notice notice--error" role="alert">{{ importError }}</p>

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
                <AppButton v-if="session.admin && row.kind === 'item'" size="sm" variant="ghost" :disabled="dirty || saving" @click="copyRow(row.id)">复制</AppButton>
                <AppButton v-if="session.admin" size="sm" variant="danger" @click="remove(row)">
                  {{ confirming === row.id ? '确认删除' : '删除' }}
                </AppButton>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <AppDialog v-if="showImport" title="导入物品" size="standard" :busy="importing" @close="showImport = false">
      <p class="hint">向 {{ floor?.name }} 追加 {{ importPreview.length }} 件物品。门窗不在交换文件内，智能设备将重新创建。</p>
      <label class="items__check">
        <input v-model="copyMode" type="checkbox" @change="importError = ''" />
        复制为新物品（分配新编号）
      </label>
      <ol class="items__mapping">
        <li v-for="(item, index) in importPreview" :key="index" @input="importError = ''">
          <label class="field">{{ index + 1 }} · {{ catalogStore.itemTypesById.get(item.itemTypeId)?.name ?? item.itemTypeId }}
            <input v-model="item.name" class="input" required />
          </label>
          <template v-if="item.anchorType === 'wall'">
            <label class="field">目标墙段
              <select v-model="item.wallId" class="select" @change="resolveWall(item)">
                <option :value="null">请选择墙段</option>
                <option v-for="(wall, w) in store.walls" :key="wall.id" :value="wall.id">墙 {{ w + 1 }} · {{ Math.round(wallLength(wall)) }} cm</option>
              </select>
            </label>
            <label class="field">沿墙位置（cm）
              <input v-model.number="(item.position as WallPosition).offsetCm" class="input" type="number" @change="resolveWall(item)" />
            </label>
            <label class="field">目标房间
              <select v-model="item.roomId" class="select">
                <option value="">选择相邻房间</option>
                <option v-for="room in candidates(item)" :key="room.id" :value="room.id">{{ room.name }}</option>
              </select>
            </label>
          </template>
          <template v-else>
            <label v-for="axis in (['xCm', 'yCm'] as const)" :key="axis" class="field">
              {{ axis === 'xCm' ? '横向' : '纵向' }}（cm）
              <input v-model.number="(item.position as { xCm: number; yCm: number })[axis]" class="input" type="number" />
            </label>
          </template>
        </li>
      </ol>
      <p v-if="problem || importError" class="notice notice--error" role="alert">{{ problem || importError }}</p>
      <template #footer>
        <AppButton size="sm" variant="ghost" :disabled="importing" @click="showImport = false">取消</AppButton>
        <AppButton size="sm" variant="primary" :loading="importing" :disabled="!!problem" @click="confirmImport">确认导入</AppButton>
      </template>
    </AppDialog>
  </div>
</template>

<style scoped lang="scss" src="./ItemsPage.scss"></style>
