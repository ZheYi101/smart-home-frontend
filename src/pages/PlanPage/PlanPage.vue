<script setup lang="ts">
import { computed, defineAsyncComponent, h, onMounted, onUnmounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { useMediaQuery } from '@/utils/useMediaQuery'
import { useCatalogStore } from '@/stores/catalog'
import { storeToRefs } from 'pinia'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppIcon from '@/components/ui/AppIcon/AppIcon.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import InspectorPanel from '@/components/layout/InspectorPanel/InspectorPanel.vue'
import LibraryPanel from '@/components/layout/LibraryPanel/LibraryPanel.vue'
import { useSessionStore } from '@/stores/session'
import { useLayoutStore } from '@/stores/layout'
import type { CeilingPosition, FloorPosition, ItemType, WallPosition } from '@/types/layout'
import HomeSettings from './HomeSettings/HomeSettings.vue'
import Plan2D from './Plan2D/Plan2D.vue'
import type { Trace } from '@/types/vision'
import type { EditorTool, ViewMode } from './types'

const PhotoAssist = defineAsyncComponent(() => import('./PhotoAssist/PhotoAssist.vue'))
const assistOpen = ref(false)
const trace = ref<Trace>()
const Plan3D = defineAsyncComponent({
  loader: () => import('@/components/layout/Plan3D/Plan3D.vue'),
  timeout: 15000,
  delay: 0,
  loadingComponent: () => h('p', { class: 'plan__loading', role: 'status' }, '正在加载三维视图…'),
})

const modes: { value: ViewMode; label: string }[] = [
  { value: '2d', label: '二维' },
  { value: 'split', label: '分屏' },
  { value: '3d', label: '三维' },
]
const tools: { value: EditorTool; icon: 'cursor' | 'wall' | 'plan'; label: string; hint: string }[] = [
  { value: 'select', icon: 'cursor', label: '选择', hint: '选择房间、墙体、门窗或物品，拖动可移动。' },
  { value: 'wall', icon: 'wall', label: '画墙', hint: '拖动画单墙，连续点选画相连墙段。Shift 锁方向，Esc 结束。' },
  { value: 'room', icon: 'plan', label: '画房间', hint: '拖出矩形或逐点画房间，Enter 闭合，退格撤回一点，Esc 取消。' },
]

const session = useSessionStore()
const store = useLayoutStore()
const { floor, floors, status, error, dirty, canUndo, canRedo, selection, saving } = storeToRefs(store)
const previewFloors = computed(() => floor.value && store.draft ? [{ ...floor.value, ...store.draft }] : [])
const mode = ref<ViewMode>('2d')
const compactMode = computed({ get: () => mode.value, set: setMode })
const tool = ref<EditorTool>('select')
const canvas = ref<InstanceType<typeof Plan2D> | null>(null)
const withWalls = ref(true)
const autoRooms = ref(true)
const unfinished = computed(() => !!canvas.value?.unfinished)
const addLevel = ref(false)
const route = useRoute()
const router = useRouter()
const catalog = useCatalogStore()
const leaving = ref(false)
let resume: ((answer: boolean) => void) | undefined

// 轮廓闭合前还没有写入楼层草稿，不能随路由或工具切换默默丢弃。
onBeforeRouteLeave(() => {
  if (!unfinished.value) return true
  resume?.(false)
  leaving.value = true
  return new Promise<boolean>(resolve => { resume = resolve })
})
function resolveLeave(allow: boolean) {
  leaving.value = false
  resume?.(allow)
  resume = undefined
}
function warnDrawing(event: BeforeUnloadEvent) {
  if (unfinished.value) { event.preventDefault(); event.returnValue = true }
}
function drawingHeld() {
  if (!unfinished.value) return false
  showStatus('请先完成房间，或取消当前轮廓。')
  return true
}
const snapEnabled = ref(true)
const armedType = ref<ItemType | null>(null)
const notice = ref('')
const settingsOpen = ref(false)
const recoverOpen = ref(false)
const pendingFloor = ref<string | null>(null)
let noticeTimer: number | undefined
const compact = useMediaQuery('(max-width: 1020px)')
const sheet = ref<'library' | 'properties' | 'assist' | null>(null)
watch(compact, () => { sheet.value = null })

function openLibrary() {
  if (drawingHeld()) return
  sheet.value = 'library'
}

function chooseTemplate(type: ItemType) {
  sheet.value = null
  armType(type)
}

const toolHint = computed(() => tools.find(choice => choice.value === tool.value)?.hint ?? '')
const canSave = computed(() => session.admin && dirty.value && !store.archived && !saving.value && !store.loading && !unfinished.value)
const saveState = computed(() => {
  if (store.archived) return '本层已归档'
  if (unfinished.value) return '轮廓待闭合'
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
  if (drawingHeld()) return
  selectTool('select')
  armedType.value = type
  if (mode.value === '3d') mode.value = '2d'
  showStatus(`已选中“${type.name}”，点击画布放置，按住 Shift 连续放置。`)
  if (compact.value) notice.value = '轻点画布放置' + type.name
}

function disarm(): void {
  armedType.value = null
}

function selectTool(value: EditorTool): void {
  if (tool.value !== value && drawingHeld()) return
  if (value !== 'select' && mode.value === '3d') mode.value = '2d'
  if (value !== 'select') store.clearSelection()
  tool.value = value
  armedType.value = null
  showStatus('')
}

function setMode(value: ViewMode) {
  if (value === '3d') {
    if (drawingHeld()) return
    selectTool('select')
  }
  mode.value = value
}

function openPhoto() {
  if (drawingHeld() || !store.draft || store.conflict) return
  selectTool('select')
  assistOpen.value = true
}

function applied(message: string, layer?: Trace) {
  assistOpen.value = false
  if (layer) {
    trace.value = layer
    mode.value = '2d'
    selectTool('wall')
  } else if (mode.value === '3d') mode.value = 'split'
  showStatus(message)
}

function outerWalls() {
  if (drawingHeld()) return
  canvas.value?.resetDrawing()
  const count = store.addOuterWalls()
  showStatus(count ? '沿楼层轮廓补了 ' + count + ' 段墙。可以继续添加隔墙。' : '楼层外墙已完整。')
}

function detectRooms() {
  if (drawingHeld()) return
  canvas.value?.resetDrawing()
  const result = store.detectRooms()
  if (!result) return
  const info = result.divided.length ? '已分隔' + result.divided.join('、') + '。' : ''
  const message = result.added ? info + '新增 ' + result.added + ' 个房间。'
    : result.blocked.length ? '' : '没有新的闭合区域，请检查墙体端点是否相接。'
  if (result.added) selectTool('select')
  showStatus(message + result.blocked.join(' '))
}

function undo() {
  showStatus('')
  if (canvas.value?.hasPath) canvas.value.undoPoint()
  else store.undo()
}
function redo() {
  showStatus('')
  if (canvas.value?.hasRedo) canvas.value.redoPoint()
  else store.redo()
}

async function save(): Promise<void> {
  const ok = await store.save()
  if (ok) showStatus(dirty.value ? '上一版已保存，后续改动仍在草稿中。' : '布局已保存。')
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
  if (!session.admin || document.querySelector('dialog[open]')) return
  const target = event.target as HTMLElement | null
  if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
  const modifier = event.ctrlKey || event.metaKey
  if (event.key === 'Enter' && target?.closest('button,a') && !canvas.value?.hasPath) return
  if (canvas.value?.handleKey(event)) return
  if (modifier && event.key.toLowerCase() === 's') {
    event.preventDefault()
    if (!drawingHeld() && canSave.value) void save()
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
    if (armedType.value) showStatus('')
    armedType.value = null
    return
  }
  if (armedType.value) return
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

async function recover() {
  if (await store.recoverDraft()) showStatus('已将草稿另存为新楼层。')
  recoverOpen.value = false
}

function rememberLocation(id?: string) {
  if (!id || route.name !== 'plan' || route.query.place || id === route.query.floor) return
  void router.replace({ name: 'plan', query: { floor: id } })
}

async function changeFloor(event: Event): Promise<void> {
  const select = event.target as HTMLSelectElement
  const id = select.value
  if (!id || id === floor.value?.id) return
  if (drawingHeld() || dirty.value) {
    if (!unfinished.value) pendingFloor.value = id
    select.value = floor.value?.id ?? ''
    return
  }
  await store.setFloor(id)
  armedType.value = null
}

async function confirmFloorSwitch(saveFirst = false): Promise<void> {
  if (!pendingFloor.value) return
  const target = pendingFloor.value
  pendingFloor.value = null
  if (saveFirst && (!(await store.save()) || dirty.value)) return
  await store.setFloor(target, !saveFirst)
  armedType.value = null
}

function openSettings(add: boolean) {
  if (drawingHeld()) return
  if (dirty.value) {
    showStatus('请先保存当前楼层，再修改房屋或添加楼层。')
    return
  }
  addLevel.value = add
  settingsOpen.value = true
}

watch(() => store.floor?.id, (id, previous) => {
  if (previous && id !== previous) {
    selectTool('select')
    canvas.value?.resetDrawing()
    trace.value = undefined
    assistOpen.value = false
    recoverOpen.value = false
    sheet.value = null
    rememberLocation(id)
  }
})

watch([() => route.query.place, () => catalog.itemTypes, () => store.floor?.id], ([typeId]) => {
  if (!session.admin || !store.floor || typeof typeId !== 'string' || !catalog.itemTypes.length) return
  const type = catalog.itemTypesById.get(typeId)
  if (type) armType(type)
  else showStatus('该模板已不可用，请重新选择。')
  void router.replace({ name: 'plan', query: { floor: store.floor.id } })
}, { immediate: true })

onMounted(() => {
  void store.initialize()
  const target = route.query.floor
  if (typeof target === 'string' && target !== floor.value?.id && store.floors.some(f => f.id === target)) {
    if (dirty.value) {
      pendingFloor.value = target
      rememberLocation(floor.value?.id)
    } else void store.setFloor(target).then(() => rememberLocation(floor.value?.id))
  } else rememberLocation(floor.value?.id)
  window.addEventListener('beforeunload', warnDrawing)
  window.addEventListener('keydown', onKeyDown)
})
onUnmounted(() => {
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('beforeunload', warnDrawing)
  resolveLeave(false)
  if (noticeTimer) window.clearTimeout(noticeTimer)
})
</script>

<template>
  <section class="plan">
    <div class="plan__toolbar">
      <div class="plan__house">
        <label class="plan__floor">
          <AppIcon name="layers" :size="17" />
          <select aria-label="编辑楼层" :title="floor?.name" :disabled="saving || store.loading || !floor" :value="floor?.id" @change="changeFloor">
            <option v-if="store.archived && floor" :value="floor.id" disabled>{{ floor.name }} · 已归档</option>
            <option v-for="entry in floors" :key="entry.id" :value="entry.id">{{ entry.name }}</option>
          </select>
        </label>
        <AppButton v-if="!compact" size="sm" variant="ghost" title="新增楼层" aria-label="新增楼层" :disabled="!store.home || saving || store.loading || floors.length >= 100"
          @click="openSettings(true)"><AppIcon name="plus" :size="18" /></AppButton>
        <AppButton size="sm" variant="ghost" :disabled="!store.home || saving || store.loading" title="房屋与楼层设置" aria-label="楼层设置"
          @click="openSettings(false)"><AppIcon name="manage" :size="16" /><span>楼层设置</span></AppButton>
      </div>
      <div v-if="!compact" class="plan__controls">
        <div class="plan__group" role="group" aria-label="编辑工具">
          <AppButton v-for="choice in tools" :key="choice.value" size="sm"
            :variant="tool === choice.value ? 'soft' : 'ghost'" :aria-pressed="tool === choice.value"
            :title="choice.hint" @click="selectTool(choice.value)">
            <AppIcon :name="choice.icon" :size="16" />{{ choice.label }}
          </AppButton>
          <span class="plan__separator"></span>
          <AppButton size="sm" variant="ghost" title="根据已闭合的墙体生成房间" :disabled="!store.walls.length" @click="detectRooms">识别房间</AppButton>
          <AppButton size="sm" class="plan__photo" variant="ghost" :disabled="saving || store.loading || !store.draft || !!store.conflict"
            @click="openPhoto"><AppIcon name="camera" :size="16" />拍照画房</AppButton>
        </div>
        <div class="plan__group plan__modes" role="group" aria-label="视图模式">
          <AppButton v-for="choice in modes" :key="choice.value" size="sm"
            :variant="mode === choice.value ? 'soft' : 'ghost'" :aria-pressed="mode === choice.value"
            @click="setMode(choice.value)">{{ choice.label }}</AppButton>
        </div>
      </div>
      <div class="plan__actions">
        <div class="plan__history" role="group" aria-label="历史操作">
          <AppButton size="sm" aria-label="撤销" title="撤销 (Ctrl+Z)" variant="ghost" :disabled="!canUndo && !canvas?.hasPath" @click="undo">
            <AppIcon name="undo" :size="18" />
          </AppButton>
          <AppButton size="sm" aria-label="重做" title="重做 (Ctrl+Y)" variant="ghost" :disabled="!canRedo && !canvas?.hasRedo" @click="redo">
            <AppIcon name="redo" :size="18" />
          </AppButton>
        </div>
        <select v-if="compact" v-model="compactMode" class="plan__compact-mode" aria-label="视图模式">
          <option v-for="choice in modes" :key="choice.value" :value="choice.value"
            :disabled="unfinished && choice.value === '3d'">{{ choice.label }}</option>
        </select>
        <span :class="['plan__save-state', { 'plan__save-state--dirty': dirty || unfinished }]" role="status">{{ saveState }}</span>
        <AppButton class="plan__save" size="sm" variant="primary" :disabled="!canSave" :loading="saving" @click="save">{{ compact && !dirty && !unfinished && !saving ? '已保存' : '保存' }}</AppButton>
      </div>
    </div>

    <div v-if="store.archived" class="plan__armed plan__archived" role="alert">
      <span>另一窗口已归档本层，未保存的草稿还在。</span>
      <AppButton size="sm" :disabled="store.loading || unfinished" @click="recoverOpen = true">另存为新楼层</AppButton>
      <AppButton size="sm" variant="ghost" @click="pendingFloor = floors[0].id">切换楼层</AppButton>
    </div>

    <div v-if="trace && mode !== '3d'" class="plan__trace">
      <label>底图透明度<input v-model.number="trace.opacity" type="range" min="0" max="1" step=".05" /></label>
      <span class="hint">仅本页可见</span>
      <AppButton size="sm" variant="ghost" @click="trace = undefined">移除底图</AppButton>
    </div>
    <p v-if="error" class="plan__error" role="alert">{{ error }}</p>

    <div v-if="!floor && status !== 'error'" class="plan__loading" role="status">正在加载户型…</div>
    <div v-else-if="status === 'error' && !floor" class="plan__loading plan__loading--error">
      <p>{{ error }}</p>
      <AppButton size="sm" variant="secondary" @click="store.initialize(true)">重试</AppButton>
    </div>

    <div v-else class="plan__body">
      <LibraryPanel v-if="session.admin && !compact" @pick="armType" />
      <div :class="['plan__views', { 'plan__views--split': mode === 'split' }]">
        <Plan2D
          ref="canvas"
          :trace="trace"
          :with-walls="withWalls"
          :auto-rooms="autoRooms"
          @finish="selectTool('select')"
          @outer-walls="outerWalls"
          @placing="disarm(); tool = 'select'"
          @cancel-placement="disarm(); showStatus('')"
          v-show="mode !== '3d'"
          :tool="tool"
          :armed-type="armedType"
          :snap-enabled="snapEnabled"
          @status="showStatus"
        />
        <Plan3D v-if="mode !== '2d'" :floors="previewFloors" :selection="selection"
          @pick="target => target ? store.select(target.kind, target.id) : store.clearSelection()" />
      </div>
      <InspectorPanel v-if="!compact" :save-state="saveState" />
    </div>

    <div v-if="notice" class="plan__toast" role="status">{{ notice }}</div>
    <footer v-if="!compact" class="plan__statusbar">
      <span class="plan__status-text" role="status">{{ toolHint }}</span>
      <label v-if="mode !== '3d'" class="plan__snap"><input v-model="snapEnabled" type="checkbox" />吸附网格</label>
      <label v-if="tool === 'wall'" class="plan__snap"><input v-model="autoRooms" type="checkbox" />自动识别房间</label>
      <label v-if="tool === 'room'" class="plan__snap"><input v-model="withWalls" type="checkbox" />同步建墙</label>
      <span class="hint">滚轮缩放 · 中键平移 · Ctrl+S 保存</span>
    </footer>

    <nav v-if="compact && floor" class="plan__mobile" aria-label="户型工具">
      <AppButton v-for="item in tools" :key="item.value" size="sm"
        :variant="tool === item.value && !armedType ? 'soft' : 'ghost'" :aria-pressed="tool === item.value && !armedType"
        @click="selectTool(item.value)">
        <AppIcon :name="item.icon" />{{ item.label }}
      </AppButton>
      <AppButton size="sm" :variant="armedType ? 'soft' : 'ghost'" aria-label="添加物品" @click="openLibrary">
        <AppIcon name="box" />物品
      </AppButton>
      <AppButton size="sm" variant="ghost" :class="{ 'plan__has-selection': selection }" @click="sheet = 'properties'">
        <AppIcon name="manage" />属性{{ !selection && store.hints.length ? ' · ' + store.hints.length : '' }}
      </AppButton>
      <AppButton size="sm" variant="ghost" aria-label="绘图辅助" @click="sheet = 'assist'">
        <AppIcon name="camera" />辅助
      </AppButton>
    </nav>

    <AppDialog v-if="sheet === 'library'" title="添加物品" @close="sheet = null">
      <LibraryPanel class="plan__library" @pick="chooseTemplate" />
    </AppDialog>
    <AppDialog v-else-if="sheet === 'properties'" title="属性" @close="sheet = null">
      <InspectorPanel class="plan__properties" :save-state="saveState" />
    </AppDialog>
    <AppDialog v-else-if="sheet === 'assist'" title="绘图辅助" @close="sheet = null">
      <div class="plan__assist">
        <AppButton variant="soft" :disabled="saving || store.loading || !store.draft || !!store.conflict"
          @click="sheet = null; openPhoto()"><AppIcon name="camera" />拍照画房</AppButton>
        <AppButton :disabled="!store.walls.length" @click="sheet = null; detectRooms()">
          <AppIcon name="plan" />识别房间
        </AppButton>
        <label class="plan__snap">吸附网格<input v-model="snapEnabled" type="checkbox" /></label>
        <label class="plan__snap">画墙时自动识别房间 <input v-model="autoRooms" type="checkbox" /></label>
        <label class="plan__snap">画房间时同步建墙<input v-model="withWalls" type="checkbox" /></label>
        <p class="hint">单指拖动画墙或画房间，双指缩放和平移。{{ autoRooms ? '墙体围合后自动生成房间，可一步撤销。' : '墙体围合后可点「识别房间」。' }}</p>
      </div>
    </AppDialog>

    <AppDialog v-if="leaving" title="房间轮廓还未闭合" size="compact" @close="resolveLeave(false)">
      <p>离开后会取消还没完成的轮廓，画好的墙和房间会留在草稿中。</p>
      <template #footer>
        <AppButton @click="resolveLeave(false)">继续画</AppButton>
        <AppButton variant="danger" @click="resolveLeave(true)">放弃轮廓并离开</AppButton>
      </template>
    </AppDialog>

    <AppDialog v-if="recoverOpen" title="另存为新楼层" :busy="store.loading" @close="recoverOpen = false">
      <p>把当前草稿作为新楼层添加到顶层。智能物品将创建新设备，不继承已归档的设备状态、历史或场景。</p>
      <template #footer>
        <AppButton :disabled="store.loading" @click="recoverOpen = false">取消</AppButton>
        <AppButton variant="primary" :loading="store.loading" @click="recover">确认另存</AppButton>
      </template>
    </AppDialog>

    <PhotoAssist v-if="assistOpen && floor && store.draft" @close="assistOpen = false" @applied="applied" />

    <HomeSettings v-if="settingsOpen && store.home" :home="store.home" :add-level="addLevel" @close="settingsOpen = false"
      @saved="settingsOpen = false; showStatus('房屋与楼层已保存。')" />

    <AppDialog
      v-if="pendingFloor"
      title="切换楼层"
      size="compact"
      @close="pendingFloor = null"
    >
      <p v-if="store.archived" class="hint">切换后会丢弃当前草稿。要保留改动，请先返回本层并另存。</p>
      <p v-else class="hint">“{{ floor?.name }}”还有未保存的改动。要先保存再切换吗？</p>
      <template #footer>
        <AppButton size="sm" variant="ghost" @click="pendingFloor = null">留在本层</AppButton>
        <AppButton size="sm" variant="danger" @click="confirmFloorSwitch()">放弃改动</AppButton>
        <AppButton v-if="!store.archived" size="sm" variant="primary" @click="confirmFloorSwitch(true)">保存并切换</AppButton>
      </template>
    </AppDialog>
  </section>
</template>

<style scoped lang="scss" src="./PlanPage.scss"></style>
