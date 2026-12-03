<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import { useLayoutStore } from '@/stores/layout'
import { HttpError } from '@/services/http/client'
import { exportFloorItems, importFloorItems } from '@/services/layout'
import { normalizeAngle, pointInPolygon } from '@/utils/geometry'
import type { FurnitureType, LayoutItem } from '@/types/layout'

const store = useLayoutStore()
const { layout, catalog, status, error, dirty } = storeToRefs(store)
const router = useRouter()
const route = useRoute()

const keyword = ref('')
const roomFilter = ref('')
const categoryFilter = ref('')
const selectedId = ref<string | null>(typeof route.query.select === 'string' ? route.query.select : null)
const notice = ref('')
const errorMessage = ref('')
const placementError = ref('')
const importing = ref(false)
const pendingImport = ref<LayoutItem[] | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
let noticeTimer: number | undefined

const templates = computed(() => new Map(catalog.value.map(type => [type.id, type])))
const categories = computed(() => [...new Set(catalog.value.map(type => type.category))])
const selectedItem = computed(() =>
  layout.value?.items.find(item => item.id === selectedId.value) ?? null)
const filteredItems = computed(() => {
  const term = keyword.value.trim().toLowerCase()
  return (layout.value?.items ?? []).filter(item => {
    const template = templates.value.get(item.furnitureTypeId)
    if (term && !item.name.toLowerCase().includes(term)) return false
    if (categoryFilter.value && template?.category !== categoryFilter.value) return false
    if (roomFilter.value && roomIdOf(item) !== roomFilter.value) return false
    return true
  })
})

function templateOf(item: LayoutItem): FurnitureType | undefined {
  return templates.value.get(item.furnitureTypeId)
}

function roomOf(item: LayoutItem) {
  if (!layout.value) return null
  return layout.value.rooms.find(room => room.id === item.roomId)
    ?? layout.value.rooms.find(room => pointInPolygon(item, room.boundary))
    ?? null
}

function roomIdOf(item: LayoutItem): string {
  return roomOf(item)?.id ?? ''
}

function roomName(item: LayoutItem): string {
  return roomOf(item)?.name ?? '未归属房间'
}

function showNotice(message: string): void {
  notice.value = message
  if (noticeTimer) window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => { notice.value = '' }, 5000)
}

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

function goToPlan(item?: LayoutItem): void {
  if (item) void router.push({ name: 'plan', query: { select: item.id } })
  else void router.push({ name: 'plan' })
}

function renameSelected(event: Event): void {
  const input = event.target as HTMLInputElement
  if (!selectedItem.value) return
  const value = input.value.trim()
  if (!value) {
    input.value = selectedItem.value.name
    return
  }
  store.updateItem(selectedItem.value.id, { name: value }, { history: true })
}

function setSelectedPlacement(field: 'xCm' | 'yCm' | 'rotationDeg', event: Event): void {
  const item = selectedItem.value
  if (!item) return
  const input = event.target as HTMLInputElement
  const value = input.valueAsNumber
  if (!Number.isFinite(value)) {
    placementError.value = '请输入有效数值。'
  } else {
    const next = field === 'rotationDeg' ? normalizeAngle(value) : value
    const applied = store.updateItemPlacement(item.id, { [field]: next }, { history: true })
    placementError.value = applied ? '' : '物品必须完整放在同一个房间内。'
  }
  input.value = String(selectedItem.value?.[field] ?? item[field])
}

function deleteSelected(): void {
  if (!selectedItem.value) return
  store.removeItem(selectedItem.value.id)
  selectedId.value = null
  showNotice('物品已删除，点击“保存修改”写入服务器。')
}

function deleteItem(item: LayoutItem): void {
  store.removeItem(item.id)
  if (selectedId.value === item.id) selectedId.value = null
  showNotice('物品已删除，点击“保存修改”写入服务器。')
}

async function exportItems(): Promise<void> {
  if (!layout.value) return
  if (dirty.value) {
    showNotice('请先保存当前修改，再导出已保存的物品。')
    return
  }
  errorMessage.value = ''
  try {
    const data = await exportFloorItems(layout.value.floorId)
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `items-${layout.value.floorId}.json`
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
    showNotice(`已导出 ${data.items.length} 件物品。`)
  } catch (cause) {
    showError(cause)
  }
}

function chooseImportFile(): void {
  if (dirty.value) {
    showNotice('请先保存当前修改，再导入物品。')
    return
  }
  errorMessage.value = ''
  fileInput.value?.click()
}

async function onFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const data = JSON.parse(await file.text()) as { formatVersion?: number; items?: unknown }
    if (data.formatVersion !== 1 || !Array.isArray(data.items) || data.items.length === 0) {
      throw new Error('导入文件格式不正确，需要 formatVersion 为 1 且包含 items。')
    }
    pendingImport.value = data.items as LayoutItem[]
    errorMessage.value = ''
  } catch (cause) {
    pendingImport.value = null
    showError(cause)
  }
}

async function confirmImport(): Promise<void> {
  if (!layout.value || !pendingImport.value || importing.value) return
  if (dirty.value) {
    showError(new Error('请先保存当前修改，再导入物品。'))
    return
  }
  importing.value = true
  errorMessage.value = ''
  try {
    const updated = await importFloorItems(layout.value.floorId, {
      revision: layout.value.revision,
      homeRevision: layout.value.homeRevision,
      formatVersion: 1,
      items: pendingImport.value,
    })
    store.replaceLayout(updated)
    pendingImport.value = null
    showNotice('导入成功。')
  } catch (cause) {
    showError(cause)
  } finally {
    importing.value = false
  }
}

watch(selectedId, () => { placementError.value = '' })

onMounted(() => {
  if (!layout.value) void store.initialize()
})
onUnmounted(() => {
  if (noticeTimer) window.clearTimeout(noticeTimer)
})
</script>

<template>
  <section class="items">
    <h1 class="visually-hidden">家居物品</h1>
    <header class="items__toolbar">
      <div class="items__actions">
        <AppButton variant="soft" @click="goToPlan()">去户型页添加</AppButton>
        <AppButton @click="exportItems">导出 JSON</AppButton>
        <AppButton @click="chooseImportFile">导入 JSON</AppButton>
        <AppButton
          variant="primary"
          :disabled="!dirty"
          :loading="status === 'saving'"
          @click="store.save()"
        >
          {{ status === 'saving' ? '保存中…' : '保存修改' }}
        </AppButton>
        <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="onFileChange" />
      </div>
    </header>

    <p v-if="!layout && status !== 'error'" class="items__state">正在加载物品…</p>
    <p v-else-if="!layout && status === 'error'" class="items__state items__state--error">
      {{ error }}
      <AppButton size="sm" @click="store.initialize(true)">重试</AppButton>
    </p>

    <template v-else-if="layout">
      <div class="items__filters">
        <input v-model="keyword" type="search" placeholder="按名称搜索" aria-label="按名称搜索" />
        <select v-model="roomFilter" aria-label="按房间筛选">
          <option value="">全部房间</option>
          <option v-for="room in layout.rooms" :key="room.id" :value="room.id">{{ room.name }}</option>
        </select>
        <select v-model="categoryFilter" aria-label="按类别筛选">
          <option value="">全部类别</option>
          <option v-for="category in categories" :key="category" :value="category">{{ category }}</option>
        </select>
        <span class="items__count">{{ filteredItems.length }} / {{ layout.items.length }} 件</span>
      </div>

      <p v-if="notice" class="items__notice" role="status">{{ notice }}</p>
      <p v-if="errorMessage && !pendingImport" class="items__error" role="alert">{{ errorMessage }}</p>

      <div class="items__body">
        <div class="items__table-wrap">
          <table class="items__table">
            <thead>
              <tr>
                <th>名称</th>
                <th>类型</th>
                <th>类别</th>
                <th>房间</th>
                <th>位置</th>
                <th>设备</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="item in filteredItems"
                :key="item.id"
                :class="{ 'items__row--selected': item.id === selectedId }"
              >
                <td>{{ item.name }}</td>
                <td>{{ templateOf(item)?.name ?? item.furnitureTypeId }}</td>
                <td>{{ templateOf(item)?.category ?? '—' }}</td>
                <td>{{ roomName(item) }}</td>
                <td>{{ Math.round(item.xCm) }}, {{ Math.round(item.yCm) }}</td>
                <td>{{ item.deviceId ? '已绑定' : '—' }}</td>
                <td class="items__row-actions">
                  <AppButton size="sm" variant="ghost" @click="goToPlan(item)">定位</AppButton>
                  <AppButton size="sm" variant="soft" @click="selectedId = item.id">编辑</AppButton>
                  <AppButton size="sm" variant="danger" @click="deleteItem(item)">删除</AppButton>
                </td>
              </tr>
              <tr v-if="filteredItems.length === 0">
                <td colspan="7" class="items__empty">
                  {{ layout.items.length === 0 ? '还没有物品，去户型页布放家具。' : '没有符合条件的物品。' }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <aside v-if="selectedItem" class="items__editor" aria-label="编辑物品">
          <h2>编辑物品</h2>
          <label class="items__field">
            名称
            <input :value="selectedItem.name" @change="renameSelected" />
          </label>
          <p class="items__meta">类型：{{ templateOf(selectedItem)?.name ?? selectedItem.furnitureTypeId }}</p>
          <p class="items__meta">房间：{{ roomName(selectedItem) }}</p>
          <p v-if="selectedItem.deviceId" class="items__meta">已绑定设备：{{ selectedItem.deviceId }}</p>
          <div class="items__pair">
            <label class="items__field">
              X (cm)
              <input type="number" :value="selectedItem.xCm" @change="setSelectedPlacement('xCm', $event)" />
            </label>
            <label class="items__field">
              Y (cm)
              <input type="number" :value="selectedItem.yCm" @change="setSelectedPlacement('yCm', $event)" />
            </label>
          </div>
          <label class="items__field">
            旋转 (°)
            <input type="number" min="0" max="359" :value="selectedItem.rotationDeg" @change="setSelectedPlacement('rotationDeg', $event)" />
          </label>
          <p v-if="placementError" class="items__error" role="alert">{{ placementError }}</p>
          <p class="items__meta">
            尺寸：{{ selectedItem.widthCm }} × {{ selectedItem.depthCm }} × {{ selectedItem.heightCm }} cm
          </p>
          <div class="items__editor-actions">
            <AppButton size="sm" @click="goToPlan(selectedItem)">在户型页查看</AppButton>
            <AppButton size="sm" variant="danger" @click="deleteSelected">删除物品</AppButton>
          </div>
        </aside>
      </div>

      <AppDialog
        v-if="pendingImport"
        title="确认导入物品"
        size="compact"
        :busy="importing"
        @close="pendingImport = null"
      >
        <p>将从 JSON 文件导入 <strong>{{ pendingImport.length }}</strong> 件物品。</p>
        <p class="items__import-note">如果物品 ID 与现有物品重复，本次导入会取消。</p>
        <p v-if="errorMessage" class="items__error" role="alert">{{ errorMessage }}</p>

        <template #footer>
          <AppButton autofocus :disabled="importing" @click="pendingImport = null">取消</AppButton>
          <AppButton variant="primary" :loading="importing" @click="confirmImport">
            {{ importing ? '导入中…' : '确认导入' }}
          </AppButton>
        </template>
      </AppDialog>
    </template>
  </section>
</template>

<style scoped lang="scss" src="./ItemsPage.scss"></style>
