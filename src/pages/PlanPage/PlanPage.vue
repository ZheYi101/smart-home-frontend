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
import type { CeilingPosition, FloorPosition, ItemType, Selection, WallPosition } from '@/types/layout'
import HomeSettings from './HomeSettings/HomeSettings.vue'
import Plan2D from './Plan2D/Plan2D.vue'
import RobotCleaning from '@/components/scenes/RobotCleaning/RobotCleaning.vue'
import { useRobotStore } from '@/stores/robots'
import type { RobotZone } from '@/types/robot'
import { zoneLabel } from '@/utils/robotOverlay'
import type { Trace } from '@/types/vision'
import type { EditStage, EditorTool } from './types'

const PhotoAssist = defineAsyncComponent(() => import('./PhotoAssist/PhotoAssist.vue'))
const assistOpen = ref(false)
const trace = ref<Trace>()
const Plan3D = defineAsyncComponent({
  loader: () => import('@/components/layout/Plan3D/Plan3D.vue'),
  timeout: 15000,
  delay: 0,
  loadingComponent: () => h('p', { class: 'plan__loading', role: 'status' }, '正在加载三维视图…'),
})

const stages: { value: EditStage; icon: 'plan' | 'box'; label: string; hint: string }[] = [
  { value: 'structure', icon: 'plan', label: '墙体房间', hint: '编辑墙体、房间与门窗位置，不放置家具。' },
  { value: 'furniture', icon: 'box', label: '家具摆放', hint: '在三维视图中摆放家具，不调整墙体与房间。' },
]
const tools: { value: EditorTool; icon: 'cursor' | 'split' | 'wall' | 'plan' | 'doorway' | 'window' | 'trash'; label: string; hint: string }[] = [
  { value: 'select', icon: 'cursor', label: '选择', hint: '选择房间、墙体、节点或门窗，拖动可调整。' },
  { value: 'split', icon: 'split', label: '分割', hint: '点击墙体分割出可拖动节点，切换“选择”后可拖动节点调整墙体与房间。' },
  { value: 'wall', icon: 'wall', label: '画墙', hint: '拖动画单墙，连续点选画相连墙段。Shift 锁方向，Esc 结束。' },
  { value: 'room', icon: 'plan', label: '画房间', hint: '拖出矩形或逐点画房间，Enter 闭合，退格撤回一点，Esc 取消。' },
  { value: 'door', icon: 'doorway', label: '门洞', hint: '在墙体上按下并沿墙拖动拉伸门洞宽度，松开完成。' },
  { value: 'window', icon: 'window', label: '窗户', hint: '在墙体上按下并沿墙拖动拉伸窗户宽度，松开完成。' },
  { value: 'delete', icon: 'trash', label: '删除', hint: '点击普通门、普通窗或一段墙体直接删除；智能门窗不可删除。' },
]

const session = useSessionStore()
const store = useLayoutStore()
const robots = useRobotStore()
const { floor, floors, status, error, dirty, canUndo, canRedo, selection, saving } = storeToRefs(store)
const previewFloors = computed(() => floor.value && store.draft ? [{ ...floor.value, ...store.draft }] : [])
const stage = ref<EditStage>('structure')
const tool = ref<EditorTool>('select')
const canvas = ref<InstanceType<typeof Plan2D> | null>(null)
const withWalls = ref(true)
const autoRooms = ref(true)
const unfinished = computed(() => !!canvas.value?.unfinished || !!canvas.value?.hasOpeningDraft)
const openingPanelVisible = computed(() => session.admin && (tool.value === 'door' || tool.value === 'window'
  || selection.value?.kind === 'doorway' || selection.value?.kind === 'window'))
const placing3D = ref(false)
const pendingUpgrade = ref<ItemType | null>(null)
const forming = computed(() => !!armedType.value || !!armedPlacementId.value || placing3D.value
  || !!pendingUpgrade.value || unfinished.value)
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
  showStatus('请先完成当前绘制，或取消当前操作。')
  return true
}
const snapEnabled = ref(true)
const armedType = ref<ItemType | null>(null)
const armedPlacementId = ref<string | null>(null)
const notice = ref('')
const settingsOpen = ref(false)
const recoverOpen = ref(false)
const pendingFloor = ref<string | null>(null)
let noticeTimer: number | undefined
const compact = useMediaQuery('(max-width: 1020px)')
const sheet = ref<'library' | 'properties' | 'robot' | null>(null)
watch(compact, () => { sheet.value = null })

// 划区清扫：结构阶段的二维画布上拖出矩形，确认后以该区域为范围开始清扫。
const zoneMode = ref(false)
const pendingZone = ref<RobotZone | null>(null)
const zoneRobot = computed(() => robots.forFloor(floor.value?.id)[0] ?? null)

function toggleZoneMode(): void {
  if (drawingHeld()) return
  if (zoneMode.value) { cancelZone(); return }
  if (!zoneRobot.value) { showStatus('当前楼层没有扫地机器人，请先在墙体房间阶段布放。'); return }
  pendingZone.value = null
  zoneMode.value = true
  showStatus('在画布上拖出矩形框选清扫区域，Esc 取消。')
}

function onZoneDrawn(zone: RobotZone): void {
  zoneMode.value = false
  pendingZone.value = zone
  const robot = zoneRobot.value
  if (robot) void robots.preview(robot.deviceId, { zone })
  showStatus(`已框选 ${zoneLabel(zone)}，可预览路径或直接清扫。`)
}

function cancelZone(): void {
  zoneMode.value = false
  pendingZone.value = null
  const robot = zoneRobot.value
  if (robot && robots.states[robot.deviceId]?.status === 'idle') robots.forgetPlan(robot.deviceId)
}

async function cleanZone(): Promise<void> {
  const zone = pendingZone.value
  const robot = zoneRobot.value
  if (!zone || !robot) return
  const state = await robots.command(robot.deviceId, 'start', { zone })
  if (state) {
    pendingZone.value = null
    showStatus('已开始清扫框选区域。')
    openRobotPanel() // 顺势打开面板：进度、电量与暂停按钮都在那里
  }
}

watch([floor, stage], cancelZone)

function openLibrary() {
  if (drawingHeld()) return
  sheet.value = 'library'
}

function openRobotPanel() {
  if (drawingHeld()) return
  zoneMode.value = false
  sheet.value = 'robot'
}

function upgradeSmartOpening(type: ItemType, openingId?: string): boolean {
  const result = store.upgradeOpening(type, openingId)
  if (result.needsSelection) {
    pendingUpgrade.value = type
    const label = type.id === 'builtin.smart-door' ? '普通门洞' : '普通窗户'
    showStatus(`请在三维视图中点击一处${label}替换为${type.name}，Esc 或右键取消。`)
    return true
  }
  pendingUpgrade.value = null
  if (result.error) {
    showStatus(result.error)
    return false
  }
  showStatus(`已替换为${type.name}，位置与尺寸继承普通门窗；保存后绑定设备。`)
  return true
}

function on3DPick(target: Selection | null) {
  if (pendingUpgrade.value && target && (target.kind === 'doorway' || target.kind === 'window')) {
    upgradeSmartOpening(pendingUpgrade.value, target.id)
    return
  }
  if (target?.kind === 'item') store.select(target.kind, target.id)
  else store.clearSelection()
}

function pickFurnitureTemplate(type: ItemType) {
  if (type.id === 'builtin.smart-door' || type.id === 'builtin.motorized-window') {
    upgradeSmartOpening(type)
    return
  }
  armType(type)
}

function chooseTemplate(type: ItemType) {
  sheet.value = null
  pickFurnitureTemplate(type)
}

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

function switchStage(value: EditStage) {
  if (value === stage.value) return
  if (dirty.value) { showStatus('请先保存或放弃当前修改，再切换编辑阶段。'); return }
  if (forming.value) { showStatus('请先完成或取消当前摆放，再切换编辑阶段。'); return }
  store.clearSelection()
  disarm()
  pendingUpgrade.value = null
  trace.value = undefined
  assistOpen.value = false
  sheet.value = null
  tool.value = 'select'
  stage.value = value
}

function armType(type: ItemType): void {
  if (stage.value !== 'furniture') return
  if (forming.value) { showStatus('请先完成或取消当前摆放。'); return }
  armedType.value = type
  showStatus(`已选中“${type.name}”，在三维视图中移动鼠标预吸附，左键放置，右键取消。`)
}

function disarm(): void {
  armedType.value = null
  armedPlacementId.value = null
  placing3D.value = false
  pendingUpgrade.value = null
}

function selectTool(value: EditorTool): void {
  if (stage.value !== 'structure') return
  if (forming.value && value !== tool.value) { showStatus('请先完成或取消当前摆放。'); return }
  if (value !== 'select') store.clearSelection()
  tool.value = value
  showStatus('')
}

function on3DPlacing(value: boolean, id?: string) {
  placing3D.value = value
  armedPlacementId.value = value ? id ?? null : null
  if (!value && armedType.value) disarm()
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
    tool.value = 'wall'
  }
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

function discard(): void {
  if (saving.value || store.loading) return
  canvas.value?.resetDrawing()
  armedType.value = null
  trace.value = undefined
  if (store.discardChanges()) showStatus('已放弃未保存修改。')
}

function removeSelected(): void {
  const current = selection.value
  if (!current) return
  if (current.kind === 'room') store.removeRoom(current.id)
  else if (current.kind === 'wall') store.removeWall(current.id)
  else if (current.kind === 'item') store.removeItem(current.id)
  else if (current.kind === 'doorway') store.removeOpening('doorway', current.id)
  else store.removeOpening('window', current.id)
  showStatus(store.error || (current.kind === 'room' ? '已删除房间。' : ''))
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
  if (event.key === 'Escape' && (zoneMode.value || pendingZone.value)) {
    event.preventDefault()
    cancelZone()
    return
  }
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
    if (canvas.value?.hasOpeningDraft) {
      canvas.value.cancelDraft()
      return
    }
    if (pendingUpgrade.value) showStatus('已取消替换。')
    if (armedType.value) showStatus('')
    armedType.value = null
    pendingUpgrade.value = null
    return
  }
  if (armedType.value || pendingUpgrade.value) return
  if (event.key === 'Delete' || event.key === 'Backspace') {
    if (!selection.value) return
    if (stage.value === 'structure' && selection.value.kind === 'item') return
    if (stage.value === 'furniture' && selection.value.kind !== 'item') return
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

function openSettings() {
  if (drawingHeld()) return
  if (dirty.value) {
    showStatus('请先保存当前楼层，再修改房屋或添加楼层。')
    return
  }
  settingsOpen.value = true
}

watch(() => store.floor?.id, (id, previous) => {
  if (previous && id !== previous) {
    tool.value = 'select'
    disarm()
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
  if (type) {
    switchStage('furniture')
    if (type.id === 'builtin.smart-door' || type.id === 'builtin.motorized-window') upgradeSmartOpening(type)
    else armType(type)
  } else showStatus('该模板已不可用，请重新选择。')
  void router.replace({ name: 'plan', query: { floor: store.floor.id } })
}, { immediate: true })

onMounted(() => {
  void store.initialize()
  robots.subscribe()
  void robots.load()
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
    <aside class="plan__sidebar" aria-label="户型编辑侧栏">
      <div class="plan__section">
        <label class="plan__floor plan__floor--icon" :title="`当前楼层：${floor?.name ?? '未选择'}（点击切换）`">
          <AppIcon name="layers" :size="18" />
          <span v-if="floor" class="plan__floor-level">{{ floor.level + 1 }}F</span>
          <select aria-label="编辑楼层" :disabled="saving || store.loading || !floor" :value="floor?.id" @change="changeFloor">
            <option v-if="store.archived && floor" :value="floor.id" disabled>{{ floor.name }} · 已归档</option>
            <option v-for="entry in floors" :key="entry.id" :value="entry.id">{{ entry.name }}</option>
          </select>
        </label>
        <AppButton size="sm" variant="ghost" :disabled="!store.home || saving || store.loading" title="房屋与楼层设置" aria-label="楼层设置"
          @click="openSettings"><AppIcon name="manage" :size="16" /></AppButton>
      </div>

      <div class="plan__section" role="group" aria-label="编辑阶段">
        <AppButton v-for="item in stages" :key="item.value" size="sm"
          :variant="stage === item.value ? 'soft' : 'ghost'" :aria-pressed="stage === item.value"
          :title="`${item.label} · ${item.hint}`" :aria-label="item.label" @click="switchStage(item.value)">
          <AppIcon :name="item.icon" :size="17" />
        </AppButton>
      </div>

      <div class="plan__section" role="group" aria-label="清扫机器人">
        <AppButton size="sm" :variant="sheet === 'robot' ? 'soft' : 'ghost'" aria-label="清扫机器人" aria-haspopup="dialog"
          title="清扫机器人 · 预览路径、开始清扫、按房间清扫" @click="openRobotPanel">
          <AppIcon name="robot" :size="16" />
        </AppButton>
        <AppButton v-if="stage === 'structure'" size="sm" :variant="zoneMode || pendingZone ? 'soft' : 'ghost'"
          :aria-pressed="zoneMode || !!pendingZone" aria-label="划区清扫" :disabled="!zoneRobot"
          title="划区清扫 · 在画布上拖出矩形，只清扫框选区域" @click="toggleZoneMode">
          <AppIcon name="frame" :size="16" />
        </AppButton>
      </div>

      <div v-if="stage === 'structure'" class="plan__section" role="group" aria-label="墙体与房间工具">
        <AppButton v-for="choice in tools" :key="choice.value" size="sm"
          :variant="tool === choice.value ? 'soft' : 'ghost'" :aria-pressed="tool === choice.value"
          :title="`${choice.label} · ${choice.hint}`" :aria-label="choice.label" @click="selectTool(choice.value)">
          <AppIcon :name="choice.icon" :size="16" />
        </AppButton>
        <AppButton size="sm" variant="ghost" title="识别房间 · 根据已闭合的墙体生成房间" aria-label="识别房间" :disabled="!store.walls.length" @click="detectRooms">
          <AppIcon name="scan" :size="16" />
        </AppButton>
        <AppButton size="sm" class="plan__photo" variant="ghost" title="拍照画房 · 导入房间与墙体" aria-label="拍照画房"
          :disabled="saving || store.loading || !store.draft || !!store.conflict" @click="openPhoto">
          <AppIcon name="camera" :size="16" />
        </AppButton>
      </div>

      <div v-else-if="compact" class="plan__section" role="group" aria-label="家具面板">
        <AppButton size="sm" :variant="sheet === 'library' ? 'soft' : 'ghost'" title="家具资源库" aria-label="家具资源库" @click="openLibrary">
          <AppIcon name="box" :size="16" />
        </AppButton>
        <AppButton size="sm" :variant="sheet === 'properties' ? 'soft' : 'ghost'" title="家具信息" aria-label="家具信息" @click="sheet = 'properties'">
          <AppIcon name="manage" :size="16" />
        </AppButton>
      </div>

      <div class="plan__section plan__section--actions">
        <AppButton size="sm" aria-label="撤销" title="撤销 (Ctrl+Z)" variant="ghost" :disabled="!canUndo && !canvas?.hasPath" @click="undo">
          <AppIcon name="undo" :size="18" />
        </AppButton>
        <AppButton size="sm" aria-label="重做" title="重做 (Ctrl+Y)" variant="ghost" :disabled="!canRedo && !canvas?.hasRedo" @click="redo">
          <AppIcon name="redo" :size="18" />
        </AppButton>
        <AppButton class="plan__discard" size="sm" variant="ghost" title="放弃修改" aria-label="放弃修改"
          :disabled="saving || store.loading || (!dirty && !unfinished && !store.conflict)" @click="discard">
          <AppIcon name="reset" :size="16" />
        </AppButton>
        <AppButton class="plan__save" size="sm" variant="primary" :title="saving ? '保存中' : saveState" aria-label="保存布局" :disabled="!canSave" :loading="saving" @click="save">
          <AppIcon name="scene" :size="16" />
        </AppButton>
      </div>
    </aside>

    <div class="plan__main" :class="{ 'plan__main--robot': sheet === 'robot' }">
      <div v-if="store.archived" class="plan__armed plan__archived" role="alert">
        <span>另一窗口已归档本层，未保存的草稿还在。</span>
        <AppButton size="sm" :disabled="store.loading || unfinished" @click="recoverOpen = true">另存为新楼层</AppButton>
        <AppButton size="sm" variant="ghost" @click="pendingFloor = floors[0].id">切换楼层</AppButton>
      </div>

      <div v-if="trace && stage === 'structure'" class="plan__trace">
        <label>底图透明度<input v-model.number="trace.opacity" type="range" min="0" max="1" step=".05" /></label>
        <span class="hint">仅本页可见</span>
        <AppButton size="sm" variant="ghost" @click="trace = undefined">移除底图</AppButton>
      </div>
      <p v-if="error" class="plan__error" role="alert">{{ error }}</p>

      <div v-if="pendingZone" class="plan__trace plan__zonebar" role="group" aria-label="划区清扫确认">
        <strong>清扫范围 {{ zoneLabel(pendingZone) }}</strong>
        <AppButton size="sm" variant="primary" :disabled="!zoneRobot || !!robots.busy" @click="cleanZone">清扫此区域</AppButton>
        <AppButton size="sm" variant="ghost" @click="cancelZone">取消</AppButton>
      </div>

      <div v-if="!floor && status !== 'error'" class="plan__loading" role="status">正在加载户型…</div>
      <div v-else-if="status === 'error' && !floor" class="plan__loading plan__loading--error">
        <p>{{ error }}</p>
        <AppButton size="sm" variant="secondary" @click="store.initialize(true)">重试</AppButton>
      </div>

      <div v-else class="plan__body">
        <template v-if="stage === 'structure'">
          <Plan2D
            ref="canvas"
            :trace="trace"
            :with-walls="withWalls"
            :auto-rooms="autoRooms"
            @finish="selectTool('select')"
            @outer-walls="outerWalls"
            :tool="tool"
            :snap-enabled="snapEnabled"
            :zone-mode="zoneMode"
            :pending-zone="pendingZone"
            @status="showStatus"
            @zone-drawn="onZoneDrawn"
            @zone-cancel="cancelZone"
          />
          <InspectorPanel v-if="openingPanelVisible" class="plan__inspector" openings-only :save-state="saveState" />
        </template>
        <template v-else>
          <LibraryPanel v-if="session.admin && !compact" items-only with-smart-openings @pick="pickFurnitureTemplate" />
          <div class="plan__views">
            <Plan3D :floors="previewFloors" :selection="selection" :armed-type="armedType" editor
              @pick="on3DPick"
              @placing="on3DPlacing"
              @cancel-placement="disarm(); showStatus('')" />
          </div>
          <InspectorPanel v-if="!compact" items-only :save-state="saveState" />
        </template>
      </div>
    </div>

    <div v-if="notice" class="plan__toast" role="status">{{ notice }}</div>

    <AppDialog v-if="sheet === 'library'" title="家具资源库" @close="sheet = null">
      <LibraryPanel class="plan__library" items-only with-smart-openings @pick="chooseTemplate" />
    </AppDialog>
    <AppDialog v-else-if="sheet === 'properties'" title="家具信息" @close="sheet = null">
      <InspectorPanel class="plan__properties" items-only :save-state="saveState" />
    </AppDialog>
    <AppDialog v-else-if="sheet === 'robot'" class="plan__robot" title="清扫机器人" size="compact" :busy="!!robots.busy" @close="sheet = null">
      <RobotCleaning :floor-id="floor?.id" />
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

    <PhotoAssist v-if="assistOpen && floor && store.draft" rooms-only @close="assistOpen = false" @applied="applied" />

    <HomeSettings v-if="settingsOpen && store.home" :home="store.home" @close="settingsOpen = false"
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
