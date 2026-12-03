<script setup lang="ts">
import { computed, defineAsyncComponent, h, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { storeToRefs } from 'pinia'
import { useLayoutStore } from '@/stores/layout'
import { normalizeAngle, pointInPolygon, polygonArea, polygonCenter } from '@/utils/geometry'
import { findOverlappingItemIds } from '@/utils/overlap'
import { detectClosedRooms, filterNewRooms } from '@/utils/roomDetection'
import type { FurnitureType, LayoutItem, Point } from '@/types/layout'
import type { EditorTool, StructureSelection, ViewMode } from './types'
import Plan2D from './Plan2D/Plan2D.vue'
import DeviceControlPanel from '@/components/devices/DeviceControlPanel/DeviceControlPanel.vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'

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
const tools: { value: EditorTool; label: string }[] = [
  { value: 'select', label: '选择' },
  { value: 'wall', label: '画墙' },
  { value: 'room', label: '画房间' },
  { value: 'structure', label: '墙/房间' },
]

const store = useLayoutStore()
const route = useRoute()
const { home, layout, catalog, status, error, dirty, canUndo, canRedo } = storeToRefs(store)
const mode = ref<ViewMode>('2d')
const tool = ref<EditorTool>('select')
const snapEnabled = ref(true)
const selectedId = ref<string | null>(null)
const selectedStructure = ref<StructureSelection | null>(null)
const notice = ref('')
const warning = ref('')
const placementError = ref('')
const placementMessage = '物品必须完整放在同一个房间内。'
let noticeTimer: number | undefined

const selectedItem = computed(() =>
  layout.value?.items.find(item => item.id === selectedId.value) ?? null)
const selectedWall = computed(() =>
  selectedStructure.value?.kind === 'wall'
    ? layout.value?.walls.find(wall => wall.id === selectedStructure.value?.id) ?? null
    : null)
const selectedRoom = computed(() =>
  selectedStructure.value?.kind === 'room'
    ? layout.value?.rooms.find(room => room.id === selectedStructure.value?.id) ?? null
    : null)
const selectedWallLength = computed(() => {
  if (!selectedWall.value) return 0
  return Math.round(Math.hypot(
    selectedWall.value.x2Cm - selectedWall.value.x1Cm,
    selectedWall.value.y2Cm - selectedWall.value.y1Cm,
  ))
})
const selectedRoomArea = computed(() =>
  selectedRoom.value ? polygonArea(selectedRoom.value.boundary) / 10000 : 0)
const overlapIds = computed(() => findOverlappingItemIds(layout.value?.items ?? []))
const overlapCount = computed(() => overlapIds.value.length)
const detectedRooms = ref<Point[][]>([])
const selectedTemplate = computed(() =>
  selectedItem.value
    ? catalog.value.find(type => type.id === selectedItem.value?.furnitureTypeId) ?? null
    : null)
const selectedRoomName = computed(() => {
  const item = selectedItem.value
  if (!item || !layout.value) return ''
  const room = layout.value.rooms.find(candidate => candidate.id === item.roomId)
    ?? layout.value.rooms.find(candidate => pointInPolygon(item, candidate.boundary))
  return room?.name ?? '未归属房间'
})
const hasRooms = computed(() => (layout.value?.rooms.length ?? 0) > 0)
const toolHint = computed(() => {
  if (tool.value === 'wall') return '点击起点和终点画墙，可连续绘制；按 Esc 结束。'
  if (tool.value === 'room') return ''
  if (tool.value === 'structure') return '点选墙体或房间；拖动端点或顶点调整结构，Delete 删除。'
  return '点选物品后可拖动；按 R 旋转，Delete 删除。'
})
const saveLabel = computed(() => status.value === 'saving' ? '保存中…' : '保存')
const canSave = computed(() => dirty.value && status.value !== 'saving')

function showNotice(message: string): void {
  notice.value = message
  if (noticeTimer) window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => { notice.value = '' }, 2800)
}

function setMode(value: ViewMode): void {
  warning.value = ''
  mode.value = value
}

function show2D(): void {
  warning.value = '三维视图暂时无法启动，已切回二维。'
  mode.value = '2d'
}

function selectItem(id: string | null): void {
  selectedId.value = id
  selectedStructure.value = null
}

function selectStructure(selection: StructureSelection | null): void {
  selectedStructure.value = selection
  selectedId.value = null
}

function onMoveItem(payload: { id: string; xCm: number; yCm: number }): void {
  const { id, xCm, yCm } = payload
  if (!store.updateItemPlacement(id, { xCm, yCm })) {
    if (notice.value !== placementMessage) showNotice(placementMessage)
  } else {
    if (notice.value === placementMessage) notice.value = ''
    placementError.value = ''
  }
}

function onMoveWallEndpoint(payload: {
  wallId: string
  endpoint: 'start' | 'end'
  xCm: number
  yCm: number
}): void {
  store.updateWall(payload.wallId, payload.endpoint === 'start'
    ? { x1Cm: payload.xCm, y1Cm: payload.yCm }
    : { x2Cm: payload.xCm, y2Cm: payload.yCm })
}

function onMoveRoomVertex(payload: {
  roomId: string
  index: number
  xCm: number
  yCm: number
}): void {
  const room = layout.value?.rooms.find(candidate => candidate.id === payload.roomId)
  if (!room) return
  const boundary = room.boundary.map((point, index) =>
    index === payload.index ? { xCm: payload.xCm, yCm: payload.yCm } : point)
  store.updateRoom(room.id, { boundary })
}

function onAddWall(payload: { start: Point; end: Point }): void {
  store.addWall(payload.start, payload.end)
}

function onAddRoom(boundary: Point[]): void {
  store.addRoom(boundary)
  tool.value = 'select'
  showNotice('房间已添加，接着从左侧家具库拖入家具。')
}

function detectRooms(): void {
  if (!layout.value || layout.value.walls.length < 3) {
    showNotice('至少需要三段墙才能围成房间。')
    return
  }
  const floor = layout.value.boundary
  const candidates = detectClosedRooms(layout.value.walls)
    .filter(room => pointInPolygon(polygonCenter(room), floor))
  const newRooms = filterNewRooms(candidates, layout.value.rooms)
  detectedRooms.value = newRooms
  if (!newRooms.length) showNotice('没有发现新的闭合房间。')
}

function confirmDetectedRooms(): void {
  if (!detectedRooms.value.length) return
  const count = store.addRooms(detectedRooms.value)
  detectedRooms.value = []
  if (count) showNotice(`已创建 ${count} 个房间，可切到“墙/房间”工具检查。`)
}

function cancelDetectedRooms(): void {
  detectedRooms.value = []
}

function placeItem(templateId: string, point: Point): void {
  if (!layout.value?.rooms.length) {
    showNotice('请先画一个房间，再布放物品。')
    return
  }
  const template = catalog.value.find(type => type.id === templateId)
  if (!template) return
  const item = store.addItem(template, point)
  if (!item) {
    showNotice(placementMessage)
    return
  }
  selectItem(item.id)
}

function onAddItem(payload: { templateId: string; xCm: number; yCm: number }): void {
  placeItem(payload.templateId, { xCm: payload.xCm, yCm: payload.yCm })
}

function addFromLibrary(template: FurnitureType): void {
  if (!layout.value?.rooms.length) {
    showNotice('请先画一个房间，再布放物品。')
    return
  }
  const center = polygonCenter(layout.value.rooms[0].boundary)
  placeItem(template.id, center)
}

function onDragStart(event: DragEvent, template: FurnitureType): void {
  if (!hasRooms.value) {
    event.preventDefault()
    showNotice('请先画一个房间，再布放物品。')
    return
  }
  if (!event.dataTransfer) return
  event.dataTransfer.setData('application/x-furniture-type', template.id)
  event.dataTransfer.effectAllowed = 'copy'
}

function renameItem(event: Event): void {
  const input = event.target as HTMLInputElement
  if (!selectedItem.value) return
  const value = input.value.trim()
  if (!value) {
    input.value = selectedItem.value.name
    return
  }
  store.updateItem(selectedItem.value.id, { name: value }, { history: true })
}

function setPlacementField(field: 'xCm' | 'yCm' | 'rotationDeg', event: Event): void {
  const item = selectedItem.value
  if (!item) return
  const input = event.target as HTMLInputElement
  const value = input.valueAsNumber
  if (!Number.isFinite(value)) {
    placementError.value = '请输入有效数值。'
  } else {
    const next = field === 'rotationDeg' ? normalizeAngle(value) : value
    const applied = store.updateItemPlacement(item.id, { [field]: next }, { history: true })
    placementError.value = applied ? '' : placementMessage
  }
  input.value = String(selectedItem.value?.[field] ?? item[field])
}

function propertyValue(item: LayoutItem, key: string): unknown {
  const value = item.properties?.[key]
  if (value !== undefined && value !== null) return value
  return selectedTemplate.value?.configSchema.properties.find(property => property.key === key)?.default
}

function setItemProperty(key: string, event: Event): void {
  const property = selectedTemplate.value?.configSchema.properties.find(candidate => candidate.key === key)
  if (!property || !selectedItem.value) return
  const target = event.target as HTMLInputElement | HTMLSelectElement
  let value: unknown
  if (property.type === 'boolean') {
    value = (target as HTMLInputElement).checked
  } else if (property.type === 'number') {
    const number = Number((target as HTMLInputElement).value)
    if (!Number.isFinite(number)) return
    value = number
  } else {
    value = target.value
  }
  store.updateItem(selectedItem.value.id, {
    properties: { ...selectedItem.value.properties, [key]: value },
  }, { history: true })
}

function rotateSelected(degrees: number): void {
  if (!selectedItem.value) return
  const applied = store.updateItemPlacement(selectedItem.value.id, {
    rotationDeg: normalizeAngle(selectedItem.value.rotationDeg + degrees),
  }, { history: true })
  placementError.value = applied ? '' : placementMessage
}

function updateWallField(field: 'thicknessCm' | 'heightCm', event: Event): void {
  const value = Number((event.target as HTMLInputElement).value)
  if (!selectedWall.value || !Number.isFinite(value) || value <= 0) return
  store.updateWall(selectedWall.value.id, { [field]: value }, { history: true })
}

function renameRoom(event: Event): void {
  const input = event.target as HTMLInputElement
  if (!selectedRoom.value) return
  const value = input.value.trim()
  if (!value) {
    input.value = selectedRoom.value.name
    return
  }
  store.updateRoom(selectedRoom.value.id, { name: value }, { history: true })
}

function roomHasItems(roomId: string): boolean {
  if (!layout.value) return false
  const room = layout.value.rooms.find(candidate => candidate.id === roomId)
  if (!room) return false
  return layout.value.items.some(item =>
    item.roomId === roomId || pointInPolygon(item, room.boundary))
}

function removeSelected(): void {
  if (selectedItem.value) {
    store.removeItem(selectedItem.value.id)
    selectedId.value = null
    return
  }
  if (selectedWall.value) {
    store.removeWall(selectedWall.value.id)
    selectedStructure.value = null
    return
  }
  if (selectedRoom.value) {
    if (roomHasItems(selectedRoom.value.id)) {
      showNotice('请先移出房间内的物品，再删除房间。')
      return
    }
    store.removeRoom(selectedRoom.value.id)
    selectedStructure.value = null
  }
}

function onKeyDown(event: KeyboardEvent): void {
  const target = event.target as HTMLElement | null
  if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
  const modifier = event.ctrlKey || event.metaKey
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
  if (!selectedItem.value && !selectedWall.value && !selectedRoom.value) return
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    removeSelected()
  } else if (event.key.toLowerCase() === 'r' && selectedItem.value) {
    event.preventDefault()
    rotateSelected(90)
  }
}

watch(() => layout.value, current => {
  if (selectedId.value && !current?.items.some(item => item.id === selectedId.value)) {
    selectedId.value = null
  }
  if (selectedStructure.value?.kind === 'wall'
    && !current?.walls.some(wall => wall.id === selectedStructure.value?.id)) {
    selectedStructure.value = null
  }
  if (selectedStructure.value?.kind === 'room'
    && !current?.rooms.some(room => room.id === selectedStructure.value?.id)) {
    selectedStructure.value = null
  }
})
watch(selectedId, () => { placementError.value = '' })

watch(() => layout.value?.walls, () => {
  if (detectedRooms.value.length) detectedRooms.value = []
})

watch(() => route.query.select, value => {
  if (typeof value !== 'string') return
  selectedId.value = value
  selectedStructure.value = null
  tool.value = 'select'
})

onMounted(() => {
  if (!layout.value) void store.initialize()
  const select = route.query.select
  if (typeof select === 'string') {
    selectedId.value = select
    selectedStructure.value = null
    tool.value = 'select'
  }
  window.addEventListener('keydown', onKeyDown)
})
onUnmounted(() => {
  window.removeEventListener('keydown', onKeyDown)
  if (noticeTimer) window.clearTimeout(noticeTimer)
})
</script>

<template>
  <section class="plan">
    <h1 class="visually-hidden">户型编辑</h1>
    <header class="plan__view-toolbar">
      <div class="plan__modes" aria-label="视图模式" role="group">
        <AppButton
          v-for="choice in modes"
          :key="choice.value"
          size="sm"
          :variant="mode === choice.value ? 'soft' : 'ghost'"
          :aria-pressed="mode === choice.value"
          @click="setMode(choice.value)"
        >
          {{ choice.label }}
        </AppButton>
      </div>
      <span v-if="layout" class="plan__layout-name">
        {{ home ? `${home.name} · ${layout.name}` : layout.name }}
      </span>
    </header>

    <div v-if="!layout && status !== 'error'" class="plan__loading" role="status">正在加载户型…</div>
    <div v-else-if="status === 'error' && !layout" class="plan__loading plan__loading--error">
      <p>{{ error }}</p>
      <AppButton size="sm" variant="secondary" @click="store.initialize(true)">重试</AppButton>
    </div>

    <template v-else-if="layout">
      <div class="plan__toolbar">
        <div class="plan__tools" role="group" aria-label="编辑工具">
          <AppButton
            v-for="choice in tools"
            :key="choice.value"
            size="sm"
            :variant="tool === choice.value ? 'soft' : 'ghost'"
            :aria-pressed="tool === choice.value"
            @click="tool = choice.value"
          >
            {{ choice.label }}
          </AppButton>
        </div>
        <AppButton class="plan__detect" size="sm" variant="secondary" :disabled="!layout.walls.length" @click="detectRooms">
          检测闭合房间
        </AppButton>
        <label class="plan__snap">
          <input v-model="snapEnabled" type="checkbox" />
          网格与端点吸附
        </label>
        <p v-if="toolHint" class="plan__hint">{{ toolHint }}</p>
        <div class="plan__actions">
          <div class="plan__history" role="group" aria-label="历史操作">
            <AppButton size="sm" variant="ghost" :disabled="!canUndo" @click="store.undo()">撤销</AppButton>
            <AppButton size="sm" variant="ghost" :disabled="!canRedo" @click="store.redo()">重做</AppButton>
          </div>
          <span :class="['plan__save-state', { 'plan__save-state--dirty': dirty }]" role="status">
            {{ status === 'saving' ? '正在保存…' : dirty ? '有未保存修改' : '已保存' }}
          </span>
          <AppButton size="sm" variant="primary" :disabled="!canSave" :loading="status === 'saving'" @click="store.save()">
            {{ saveLabel }}
          </AppButton>
        </div>
      </div>

      <p v-if="error" class="plan__error" role="alert">{{ error }}</p>
      <p v-if="notice" class="plan__notice" role="status">{{ notice }}</p>
      <p v-if="warning" class="plan__warning" role="status">{{ warning }}</p>
      <p v-if="overlapCount" class="plan__overlap" role="status">
        有 {{ overlapCount }} 件物品相互重叠（仅提示，不影响保存）。
      </p>
      <div v-if="detectedRooms.length" class="plan__detection" role="status">
        <span>检测到 {{ detectedRooms.length }} 个新的闭合房间。</span>
        <AppButton size="sm" variant="primary" @click="confirmDetectedRooms">创建房间</AppButton>
        <AppButton size="sm" variant="ghost" @click="cancelDetectedRooms">取消</AppButton>
      </div>

      <div class="plan__workspace">
        <div :class="['plan__views', { 'plan__views--split': mode === 'split' }]">
          <Plan2D
            :visible="mode !== '3d'"
            :layout="layout"
            :selected-id="selectedId"
            :selected-wall-id="selectedWall?.id ?? null"
            :selected-room-id="selectedRoom?.id ?? null"
            :overlap-ids="overlapIds"
            :detected-rooms="detectedRooms"
            :tool="tool"
            :snap-enabled="snapEnabled"
            @select="selectItem"
            @select-structure="selectStructure"
            @begin-gesture="store.beginGesture()"
            @move-item="onMoveItem"
            @move-wall-endpoint="onMoveWallEndpoint"
            @move-room-vertex="onMoveRoomVertex"
            @add-wall="onAddWall"
            @add-room="onAddRoom"
            @add-item="onAddItem"
          />
          <Plan3D
            v-if="mode !== '2d'"
            :layout="layout"
            :selected-id="selectedId"
            @select="selectItem"
            @unavailable="show2D"
          />
        </div>

        <aside class="plan__library" aria-label="家具库">
          <h2>家具库</h2>
          <p v-if="!hasRooms" class="plan__library-hint">先画一个房间，再把家具拖进画布。</p>
          <div class="plan__types">
            <button
              v-for="type in catalog"
              :key="type.id"
              type="button"
              class="plan__type"
              :draggable="hasRooms"
              @dragstart="onDragStart($event, type)"
              @click="addFromLibrary(type)"
            >
              <img :src="type.imageRef" :alt="type.name" />
              <span>{{ type.name }}</span>
              <small>{{ type.widthCm }} × {{ type.depthCm }} cm</small>
            </button>
          </div>
        </aside>

        <aside class="plan__inspector" aria-label="属性面板">
          <template v-if="selectedItem">
            <h2>物品属性</h2>
            <label class="plan__field">
              名称
              <input :value="selectedItem.name" @change="renameItem" />
            </label>
            <p class="plan__meta">类型：{{ selectedTemplate?.name ?? selectedItem.furnitureTypeId }}</p>
            <p class="plan__meta">房间：{{ selectedRoomName }}</p>
            <p v-if="selectedItem.deviceId" class="plan__meta">已绑定设备：{{ selectedItem.deviceId }}</p>
            <p v-else-if="selectedTemplate?.deviceTypeId" class="plan__meta">保存后将自动绑定设备。</p>
            <template v-if="selectedTemplate && selectedTemplate.configSchema.properties.length > 0">
              <h3 class="plan__subhead">物品属性</h3>
              <label
                v-for="property in selectedTemplate.configSchema.properties"
                :key="property.key"
                class="plan__field"
              >
                {{ property.label }}<span v-if="property.unit" class="plan__unit">（{{ property.unit }}）</span>
                <select
                  v-if="property.type === 'enum'"
                  :value="String(propertyValue(selectedItem, property.key) ?? '')"
                  @change="setItemProperty(property.key, $event)"
                >
                  <option v-for="option in property.options ?? []" :key="option" :value="option">
                    {{ option }}
                  </option>
                </select>
                <input
                  v-else-if="property.type === 'number'"
                  type="number"
                  :min="property.minimum ?? undefined"
                  :max="property.maximum ?? undefined"
                  :value="Number(propertyValue(selectedItem, property.key) ?? 0)"
                  @change="setItemProperty(property.key, $event)"
                />
                <input
                  v-else-if="property.type === 'boolean'"
                  type="checkbox"
                  :checked="Boolean(propertyValue(selectedItem, property.key))"
                  @change="setItemProperty(property.key, $event)"
                />
                <input
                  v-else-if="property.type === 'color'"
                  type="color"
                  :value="String(propertyValue(selectedItem, property.key) ?? '#ffffff')"
                  @change="setItemProperty(property.key, $event)"
                />
                <input
                  v-else
                  type="text"
                  :value="String(propertyValue(selectedItem, property.key) ?? '')"
                  @change="setItemProperty(property.key, $event)"
                />
              </label>
            </template>
            <div class="plan__pair">
              <label class="plan__field">
                X (cm)
                <input type="number" :value="selectedItem.xCm" @change="setPlacementField('xCm', $event)" />
              </label>
              <label class="plan__field">
                Y (cm)
                <input type="number" :value="selectedItem.yCm" @change="setPlacementField('yCm', $event)" />
              </label>
            </div>
            <label class="plan__field">
              旋转 (°)
              <input type="number" min="0" max="359" :value="selectedItem.rotationDeg" @change="setPlacementField('rotationDeg', $event)" />
            </label>
            <p v-if="placementError" class="plan__error" role="alert">{{ placementError }}</p>
            <p class="plan__size">
              {{ selectedItem.widthCm }} × {{ selectedItem.depthCm }} × {{ selectedItem.heightCm }} cm
            </p>
            <div class="plan__inspector-actions">
              <AppButton size="sm" variant="secondary" @click="rotateSelected(90)">旋转 90°</AppButton>
              <AppButton size="sm" variant="danger" @click="removeSelected">删除</AppButton>
            </div>
            <DeviceControlPanel v-if="selectedItem.deviceId" :device-id="selectedItem.deviceId" />
          </template>
          <template v-else-if="selectedWall">
            <h2>墙体属性</h2>
            <p class="plan__meta">长度：{{ selectedWallLength }} cm</p>
            <label class="plan__field">
              厚度 (cm)
              <input type="number" min="1" :value="selectedWall.thicknessCm" @change="updateWallField('thicknessCm', $event)" />
            </label>
            <label class="plan__field">
              高度 (cm)
              <input type="number" min="1" :value="selectedWall.heightCm" @change="updateWallField('heightCm', $event)" />
            </label>
            <div class="plan__inspector-actions">
              <AppButton size="sm" variant="danger" @click="removeSelected">删除墙体</AppButton>
            </div>
          </template>
          <template v-else-if="selectedRoom">
            <h2>房间属性</h2>
            <label class="plan__field">
              名称
              <input :value="selectedRoom.name" @change="renameRoom" />
            </label>
            <p class="plan__meta">面积：{{ selectedRoomArea.toFixed(2) }} m²</p>
            <div class="plan__inspector-actions">
              <AppButton size="sm" variant="danger" @click="removeSelected">删除房间</AppButton>
            </div>
          </template>
          <template v-else>
            <h2>属性面板</h2>
            <p class="plan__meta">在画布或三维视图中点选物品；切到“墙/房间”工具可编辑墙体和房间。</p>
          </template>
        </aside>
      </div>
    </template>
  </section>
</template>

<style scoped lang="scss" src="./PlanPage.scss"></style>
