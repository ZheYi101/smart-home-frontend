<script setup lang="ts">
import { computed, defineAsyncComponent, h, onMounted, onUnmounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import InspectorPanel from '@/components/layout/InspectorPanel/InspectorPanel.vue'
import LibraryPanel from '@/components/layout/LibraryPanel/LibraryPanel.vue'
import { useLayoutStore } from '@/stores/layout'
import type { CeilingPosition, FloorPosition, ItemType, WallPosition } from '@/types/layout'
import Plan2D from './Plan2D/Plan2D.vue'
import type { EditorTool, ViewMode } from './types'

const Plan3D = defineAsyncComponent({
  loader: () => import('./Plan3D/Plan3D.vue'),
  timeout: 15000,
  delay: 0,
  loadingComponent: () => h('p', { class: 'plan__loading', role: 'status' }, '正在加载三维视图…'),
})

const modes: { value: ViewMode; label: string }[] = [
  { value: '2d', label: '二维' },
  { value: 'split', label: '分屏' },
  { value: '3d', label: '三维' },
]
const tools: { value: EditorTool; label: string; hint: string }[] = [
  { value: 'select', label: '选择', hint: '点选房间、墙体、门窗或物品；拖动可移动，Delete 删除。' },
  { value: 'wall', label: '画墙', hint: '连续点击确定墙段，Esc 结束；墙高与厚度可在检查器修改。' },
  { value: 'room', label: '画房间', hint: '逐个添加顶点，回到起点或按 Enter 闭合，Esc 取消。' },
]

const store = useLayoutStore()
const { floor, floors, status, error, dirty, canUndo, canRedo, conflict, selection, saving } = storeToRefs(store)
const mode = ref<ViewMode>('2d')
const tool = ref<EditorTool>('select')
const snapEnabled = ref(true)
const armedType = ref<ItemType | null>(null)
const notice = ref('')
const pendingFloor = ref<string | null>(null)
let noticeTimer: number | undefined

const toolHint = computed(() => tools.find(choice => choice.value === tool.value)?.hint ?? '')
const saveLabel = computed(() => (saving.value ? '保存中…' : '保存'))
const canSave = computed(() => dirty.value && !saving.value)
const saveState = computed(() => {
  if (saving.value) return '正在保存'
  if (dirty.value) return '有未保存改动'
  return '已保存'
})

function showStatus(message: string): void {
  notice.value = message
  if (noticeTimer) window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => { notice.value = '' }, 3600)
}

function armType(type: ItemType): void {
  armedType.value = type
  mode.value = '2d'
  showStatus(`已选中“${type.name}”，在画布上点击落位，按 Esc 取消。`)
}

function disarm(): void {
  armedType.value = null
}

function selectTool(value: EditorTool): void {
  tool.value = value
  armedType.value = null
}

async function detectRooms(): Promise<void> {
  const count = store.detectRooms()
  showStatus(count ? `已识别并创建 ${count} 个房间。` : '没有发现新的闭合房间。')
}

async function save(): Promise<void> {
  const ok = await store.save()
  if (ok) showStatus('布局已保存。')
}

function removeSelected(): void {
  const current = selection.value
  if (!current) return
  if (current.kind === 'room') store.removeRoom(current.id)
  else if (current.kind === 'wall') store.removeWall(current.id)
  else if (current.kind === 'item') store.removeItem(current.id)
  else if (current.kind === 'doorway') store.removeOpening('doorway', current.id)
  else store.removeOpening('window', current.id)
}

function rotateSelected(delta: number): void {
  const element = store.selectedElement
  if (!element || !('anchorType' in element) || element.anchorType === 'wall') return
  store.updateItem(element.id, {
    rotationDeg: ((element.rotationDeg + delta) % 360 + 360) % 360,
  })
}

function nudgeSelected(dx: number, dy: number): void {
  const element = store.selectedElement
  if (!element || !('anchorType' in element)) return
  if (element.anchorType === 'wall') {
    if (dx === 0) return
    const position = element.position as WallPosition
    store.updateItem(element.id, { position: { ...position, offsetCm: position.offsetCm + dx } })
    return
  }
  const position = element.position as FloorPosition | CeilingPosition
  store.updateItem(element.id, {
    position: { ...position, xCm: position.xCm + dx, yCm: position.yCm + dy },
  })
}

function onKeyDown(event: KeyboardEvent): void {
  const target = event.target as HTMLElement | null
  if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
  const modifier = event.ctrlKey || event.metaKey
  if (modifier && event.key.toLowerCase() === 's') {
    event.preventDefault()
    if (canSave.value) void save()
    return
  }
  if (modifier && event.key.toLowerCase() === 'z') {
    event.preventDefault()
    if (event.shiftKey) store.redo()
    else store.undo()
    return
  }
  if (modifier && event.key.toLowerCase() === 'y') {
    event.preventDefault()
    store.redo()
    return
  }
  if (event.key === 'Escape') {
    armedType.value = null
    return
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    if (!selection.value) return
    event.preventDefault()
    removeSelected()
    return
  }
  if (event.key.toLowerCase() === 'r' && selection.value?.kind === 'item') {
    event.preventDefault()
    rotateSelected(event.shiftKey ? -90 : 90)
    return
  }
  const step = event.shiftKey ? 10 : 1
  if (event.key === 'ArrowLeft') { event.preventDefault(); nudgeSelected(-step, 0) }
  else if (event.key === 'ArrowRight') { event.preventDefault(); nudgeSelected(step, 0) }
  else if (event.key === 'ArrowUp') { event.preventDefault(); nudgeSelected(0, -step) }
  else if (event.key === 'ArrowDown') { event.preventDefault(); nudgeSelected(0, step) }
}

async function changeFloor(event: Event): Promise<void> {
  const select = event.target as HTMLSelectElement
  const id = select.value
  if (!id || id === floor.value?.id) return
  if (dirty.value) {
    pendingFloor.value = id
    select.value = floor.value?.id ?? ''
    return
  }
  await store.setFloor(id)
  armedType.value = null
}

async function confirmFloorSwitch(): Promise<void> {
  if (!pendingFloor.value) return
  const target = pendingFloor.value
  pendingFloor.value = null
  await store.setFloor(target)
  armedType.value = null
}

onMounted(() => {
  void store.initialize()
  window.addEventListener('keydown', onKeyDown)
})
onUnmounted(() => {
  window.removeEventListener('keydown', onKeyDown)
  if (noticeTimer) window.clearTimeout(noticeTimer)
})
</script>

<template>
  <section class="plan">
    <header class="plan__toolbar">
      <div class="plan__group" role="group" aria-label="编辑工具">
        <AppButton
          v-for="choice in tools"
          :key="choice.value"
          size="sm"
          :variant="tool === choice.value ? 'soft' : 'ghost'"
          :aria-pressed="tool === choice.value"
          @click="selectTool(choice.value)"
        >
          {{ choice.label }}
        </AppButton>
      </div>
      <AppButton size="sm" variant="secondary" :disabled="!store.walls.length" @click="detectRooms">
        识别房间
      </AppButton>

      <div class="plan__group" role="group" aria-label="视图模式">
        <AppButton
          v-for="choice in modes"
          :key="choice.value"
          size="sm"
          :variant="mode === choice.value ? 'soft' : 'ghost'"
          :aria-pressed="mode === choice.value"
          @click="mode = choice.value"
        >
          {{ choice.label }}
        </AppButton>
      </div>

      <label class="plan__snap">
        <input v-model="snapEnabled" type="checkbox" />
        20cm 网格吸附
      </label>

      <label v-if="floors.length > 1" class="plan__floor">
        楼层
        <select :value="floor?.id" @change="changeFloor">
          <option v-for="entry in floors" :key="entry.id" :value="entry.id">{{ entry.name }}</option>
        </select>
      </label>

      <div class="plan__group plan__group--end" role="group" aria-label="历史操作">
        <AppButton size="sm" variant="ghost" :disabled="!canUndo" @click="store.undo()">撤销</AppButton>
        <AppButton size="sm" variant="ghost" :disabled="!canRedo" @click="store.redo()">重做</AppButton>
      </div>
      <span :class="['plan__save-state', { 'plan__save-state--dirty': dirty }]" role="status">
        {{ saveState }}
      </span>
      <AppButton size="sm" variant="primary" :disabled="!canSave" :loading="saving" @click="save">
        {{ saveLabel }}
      </AppButton>
    </header>

    <div v-if="armedType" class="plan__armed" role="status">
      正在放置 <strong>{{ armedType.name }}</strong>
      <span class="hint">{{ armedType.widthCm }} × {{ armedType.depthCm }} × {{ armedType.heightCm }} cm</span>
      <AppButton size="sm" variant="ghost" @click="disarm">取消（Esc）</AppButton>
    </div>

    <p v-if="error" class="plan__error" role="alert">{{ error }}</p>

    <div v-if="!floor && status !== 'error'" class="plan__loading" role="status">正在加载户型…</div>
    <div v-else-if="status === 'error' && !floor" class="plan__loading plan__loading--error">
      <p>{{ error }}</p>
      <AppButton size="sm" variant="secondary" @click="store.initialize(true)">重试</AppButton>
    </div>

    <div v-else class="plan__body">
      <LibraryPanel @pick="armType" />
      <div :class="['plan__views', { 'plan__views--split': mode === 'split' }]">
        <Plan2D
          v-show="mode !== '3d'"
          :tool="tool"
          :armed-type="armedType"
          :snap-enabled="snapEnabled"
          @status="showStatus"
        />
        <Plan3D v-if="mode !== '2d'" />
      </div>
      <InspectorPanel />
    </div>

    <footer class="plan__statusbar">
      <span class="plan__status-text" role="status">{{ notice || toolHint }}</span>
      <span class="hint">滚轮缩放 · 中键平移 · Ctrl+S 保存 · Ctrl+Z 撤销</span>
    </footer>

    <AppDialog
      v-if="conflict"
      title="布局版本冲突"
      size="compact"
      @close="conflict = null"
    >
      <p class="hint">
        服务器上的布局已被其他操作更新（当前版本 {{ conflict.currentRevision }}）。
        你可以载入服务器版本，或保留本地草稿后再次保存。
      </p>
      <template #footer>
        <AppButton size="sm" variant="ghost" @click="conflict = null">稍后处理</AppButton>
        <AppButton size="sm" variant="secondary" @click="store.acceptServerVersion()">载入服务器版本</AppButton>
        <AppButton size="sm" variant="primary" @click="store.keepLocalDraft()">保留本地草稿</AppButton>
      </template>
    </AppDialog>

    <AppDialog
      v-if="pendingFloor"
      title="切换楼层"
      size="compact"
      @close="pendingFloor = null"
    >
      <p class="hint">当前楼层有未保存改动，切换后将丢失这些改动。</p>
      <template #footer>
        <AppButton size="sm" variant="ghost" @click="pendingFloor = null">留在本层</AppButton>
        <AppButton size="sm" variant="primary" @click="confirmFloorSwitch">切换并放弃改动</AppButton>
      </template>
    </AppDialog>
  </section>
</template>

<style scoped lang="scss" src="./PlanPage.scss"></style>
