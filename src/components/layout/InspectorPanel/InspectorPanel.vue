<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import DeviceControlPanel from '@/components/devices/DeviceControlPanel/DeviceControlPanel.vue'
import { useCatalogStore } from '@/stores/catalog'
import { useSessionStore } from '@/stores/session'
import { useDeviceStore } from '@/stores/devices'
import { ROOM_TYPES, useLayoutStore } from '@/stores/layout'
import type {
  CeilingPosition,
  DoorSwing,
  Doorway,
  FloorPosition,
  Item,
  LayoutElement,
  Room,
  Wall,
  WallPosition,
  WindowElement,
} from '@/types/layout'
import {
  adjacentRoomIds,
  doorwayRoomPair,
  polygonArea,
  wallLength,
  wallItemRooms,
} from '@/utils/geometry'

const session = useSessionStore()
defineProps<{ saveState: string }>()

const store = useLayoutStore()
const catalogStore = useCatalogStore()
const deviceStore = useDeviceStore()
const { rooms, walls, selection, floor, home } = storeToRefs(store)
const confirming = ref<string | null>(null)
const placementError = ref('')

const selectedRoom = computed<Room | null>(() =>
  selection.value?.kind === 'room' ? store.selectedElement as Room : null)
const selectedWall = computed<Wall | null>(() =>
  selection.value?.kind === 'wall' ? store.selectedElement as Wall : null)
const selectedItem = computed<Item | null>(() =>
  selection.value?.kind === 'item' ? store.selectedElement as Item : null)
const selectedDoorway = computed<Doorway | null>(() =>
  selection.value?.kind === 'doorway' ? store.selectedElement as Doorway : null)
const selectedWindow = computed<WindowElement | null>(() =>
  selection.value?.kind === 'window' ? store.selectedElement as WindowElement : null)

const controlled = computed(() => selectedItem.value ?? selectedDoorway.value ?? selectedWindow.value)
const selectedType = computed(() => controlled.value
  ? catalogStore.itemTypesById.get(controlled.value.itemTypeId) ?? null : null)
const selectedDevice = computed(() => controlled.value?.deviceId
  ? deviceStore.devices[controlled.value.deviceId] ?? null : null)

watch(selection, () => {
  confirming.value = null
  placementError.value = ''
})

const validItemRooms = computed(() => {
  const item = selectedItem.value
  const wall = store.wallById(item?.wallId)
  if (item?.anchorType !== 'wall' || !wall) return rooms.value
  return wallItemRooms(rooms.value, wall, (item.position as WallPosition).offsetCm,
    item.dimensions.widthCm, item.dimensions.depthCm)
})

const roomStats = computed(() => store.roomStats())
const floorAreaM2 = computed(() => store.floorAreaM2())
const wallOptions = computed(() =>
  walls.value.map((wall, index) => ({ id: wall.id, label: `墙 ${index + 1} · ${Math.round(wallLength(wall))}cm` })))
const roomOptions = computed(() => rooms.value.map(room => ({ id: room.id, label: room.name })))

const wallLengthCm = computed(() => (selectedWall.value ? wallLength(selectedWall.value) : 0))
const roomAreaM2 = computed(() => (selectedRoom.value ? polygonArea(selectedRoom.value.vertices) / 10000 : 0))

function numberValue(event: Event): number | null {
  const value = (event.target as HTMLInputElement).valueAsNumber
  return Number.isFinite(value) ? value : null
}

function textValue(event: Event): string {
  return (event.target as HTMLInputElement | HTMLSelectElement).value
}

function selectRoom() {
  store.clearSelection()
  confirming.value = null
  placementError.value = ''
}

// 房间 ------------------------------------------------------------------
function renameRoom(event: Event) {
  if (!selectedRoom.value) return
  const name = textValue(event).trim()
  if (!name) return
  store.updateRoom(selectedRoom.value.id, { name })
}

function setRoomType(event: Event) {
  if (!selectedRoom.value) return
  store.updateRoom(selectedRoom.value.id, { roomType: textValue(event) })
}

function setRoomNumber(field: 'floorOffsetCm' | 'ceilingHeightCm', event: Event) {
  if (!selectedRoom.value) return
  const value = numberValue(event)
  if (value === null || value < 0) return
  store.updateRoom(selectedRoom.value.id, { [field]: value })
}

function deleteRoom(room: Room) {
  if (confirming.value !== room.id) {
    confirming.value = room.id
    return
  }
  store.removeRoom(room.id)
  confirming.value = null
}

// 墙体 ------------------------------------------------------------------
function setWallField(field: 'thicknessCm' | 'heightCm', event: Event) {
  if (!selectedWall.value) return
  const value = numberValue(event)
  if (value === null || value <= 0) return
  store.updateWall(selectedWall.value.id, { [field]: value })
}

const wallPresets = [
  { label: '矮墙 100', value: 100 },
  { label: '半墙 140', value: 140 },
]

function setWallHeight(value: number) {
  if (selectedWall.value) store.updateWall(selectedWall.value.id, { heightCm: value })
}

function setWallEndpoint(endpoint: 'start' | 'end', axis: 'xCm' | 'yCm', event: Event) {
  if (!selectedWall.value) return
  const value = numberValue(event)
  if (value === null) return
  const point = { ...selectedWall.value[endpoint], [axis]: value }
  store.updateWall(selectedWall.value.id, { [endpoint]: point })
}

function deleteWall(wall: Wall) {
  if (confirming.value !== wall.id) {
    confirming.value = wall.id
    return
  }
  store.removeWall(wall.id)
  confirming.value = null
}

// 物品 ------------------------------------------------------------------
function updateItem(changes: Partial<Item>) {
  if (!selectedItem.value) return
  store.updateItem(selectedItem.value.id, changes)
}

function renameItem(event: Event) {
  const name = textValue(event).trim()
  if (!name) return
  updateItem({ name })
}

function setItemNumber(field: 'xCm' | 'yCm' | 'zCm' | 'offsetCm' | 'offsetFromCeilingCm' | 'rotationDeg', event: Event) {
  const item = selectedItem.value
  if (!item) return
  const value = numberValue(event)
  if (value === null) return
  if (field === 'rotationDeg') {
    updateItem({ rotationDeg: ((value % 360) + 360) % 360 })
    return
  }
  updateItem({ position: { ...item.position, [field]: value } as Item['position'] })
}

function setDimension(field: 'widthCm' | 'depthCm' | 'heightCm', event: Event) {
  const item = selectedItem.value
  if (!item) return
  const value = numberValue(event)
  if (value === null || value <= 0) return
  updateItem({ dimensions: { ...item.dimensions, [field]: value } })
}

function setItemRoom(event: Event) {
  const roomId = textValue(event)
  if (!roomId) return
  updateItem({ roomId })
}

function setItemWall(event: Event) {
  const item = selectedItem.value
  const wall = store.wallById(textValue(event))
  if (!item || !wall) return
  const position = item.position as WallPosition
  const half = item.dimensions.widthCm / 2
  const offsetCm = Math.max(half, Math.min(wallLength(wall) - half, position.offsetCm))
  const moved = store.moveItem(item.id, { ...position, offsetCm }, wall.id, true)
  placementError.value = moved ? '' : '挂件放不下，请检查墙长、高度和相邻房间。'
  if (!moved) (event.target as HTMLSelectElement).value = item.wallId ?? ''
}

function setItemProperty(key: string, event: Event) {
  const item = controlled.value
  if (!item) return
  const property = selectedType.value?.configSchema.properties.find(candidate => candidate.key === key)
  const target = event.target as HTMLInputElement | HTMLSelectElement
  let value: unknown
  if (property?.type === 'boolean') value = (target as HTMLInputElement).checked
  else if (property?.type === 'number') {
    const parsed = Number((target as HTMLInputElement).value)
    if (!Number.isFinite(parsed)) return
    value = parsed
  } else value = target.value
  const properties = { ...item.properties, [key]: value }
  if (item.elementKind === 'item') updateItem({ properties })
  else if (item.elementKind === 'doorway') store.updateDoorway(item.id, { properties })
  else store.updateWindow(item.id, { properties })
}

function propertyValue(item: LayoutElement, key: string): unknown {
  const value = item.properties?.[key]
  if (value !== undefined && value !== null) return value
  return selectedType.value?.configSchema.properties.find(property => property.key === key)?.default
}

function rotateItem(degrees: number) {
  const item = selectedItem.value
  if (!item || item.anchorType === 'wall') return
  updateItem({ rotationDeg: ((item.rotationDeg + degrees) % 360 + 360) % 360 })
}

const facings = [
  { label: '朝上', value: 0 },
  { label: '朝右', value: 90 },
  { label: '朝下', value: 180 },
  { label: '朝左', value: 270 },
]

const facing = computed(() => {
  const rotation = selectedItem.value?.rotationDeg ?? 0
  return ((rotation % 360) + 360) % 360
})

function setFacing(degrees: number) {
  updateItem({ rotationDeg: degrees })
}

const placementWarning = computed(() => {
  const item = selectedItem.value
  if (!item) return ''
  if (item.anchorType === 'wall') {
    const wall = item.wallId ? walls.value.find(candidate => candidate.id === item.wallId) : null
    if (!wall) return '未选择墙体'
    const position = item.position as WallPosition
    const length = wallLength(wall)
    if (position.offsetCm - item.dimensions.widthCm / 2 < -0.01
      || position.offsetCm + item.dimensions.widthCm / 2 > length + 0.01) return '超出墙段长度'
    const room = rooms.value.find(candidate => candidate.id === item.roomId)
    if (!room) return '所属房间不存在'
    if (!validItemRooms.value.some(candidate => candidate.id === room.id)) return '挂件须完整落在所选房间内'
    if (position.zCm + item.dimensions.heightCm / 2 > room.ceilingHeightCm) return '高出房间净高'
    if (room.floorOffsetCm + position.zCm + item.dimensions.heightCm / 2 > wall.heightCm + 0.01) return '高出墙顶'
    return ''
  }
  const room = store.itemRoomFor(item)
  if (!room) return '物品需要完整落在同一房间内'
  const half = item.dimensions.heightCm / 2
  if (item.anchorType === 'floor') {
    const position = item.position as FloorPosition
    if (position.zCm - half < -0.01) return '低于房间地面'
    if (position.zCm + half > room.ceilingHeightCm + 0.01) return '高出房间净高'
  } else {
    const position = item.position as CeilingPosition
    if (position.offsetFromCeilingCm < half - 0.01) return '穿过天花板'
    if (position.offsetFromCeilingCm + half > room.ceilingHeightCm + 0.01) return '低于房间地面'
  }
  return ''
})

// 门窗 ------------------------------------------------------------------
function openingValue(): Doorway | WindowElement | null {
  return selectedDoorway.value ?? selectedWindow.value
}

function setOpeningNumber(field: 'offsetCm' | 'widthCm' | 'bottomCm' | 'heightCm', event: Event) {
  const opening = openingValue()
  if (!opening) return
  const value = numberValue(event)
  if (value === null || (field !== 'offsetCm' && value <= 0)) return
  if (selectedDoorway.value) store.updateDoorway(opening.id, { [field]: value })
  else store.updateWindow(opening.id, { [field]: value })
}

function setOpeningWall(event: Event) {
  const wallId = textValue(event)
  if (!wallId) return
  const opening = selectedDoorway.value ?? selectedWindow.value
  const wall = store.wallById(wallId)
  if (!opening || !wall) return
  const offset = Math.min(opening.offsetCm, wallLength(wall) - opening.widthCm / 2)
  const ok = store.moveOpening(opening.elementKind, opening.id, wall, offset, true)
  placementError.value = ok ? '' : '请检查墙长、门窗重叠及两侧房间。'
  if (!ok) (event.target as HTMLSelectElement).value = opening.wallId
}

function setOpeningRoom(slot: 'single' | 0 | 1, event: Event) {
  const roomId = textValue(event)
  if (selectedDoorway.value) {
    const roomIds = [...selectedDoorway.value.roomIds]
    const index = slot === 'single' ? -1 : slot
    if (index < 0) return
    roomIds[index] = roomId
    store.updateDoorway(selectedDoorway.value.id, { roomIds })
    return
  }
  if (selectedWindow.value) {
    store.updateWindow(selectedWindow.value.id, { roomId: roomId || null })
  }
}

const doorwaySwing = computed<DoorSwing | null>(() => {
  const doorway = selectedDoorway.value
  if (!doorway) return null
  return {
    roomId: doorway.swing?.roomId ?? doorway.roomIds[1] ?? null,
    hinge: doorway.swing?.hinge ?? 'start',
  }
})

function doorwayRoomName(id?: string | null): string {
  return rooms.value.find(room => room.id === id)?.name ?? '未指定房间'
}

function setDoorwaySwing(changes: Partial<DoorSwing>) {
  const doorway = selectedDoorway.value
  const swing = doorwaySwing.value
  if (!doorway || !swing) return
  store.updateDoorway(doorway.id, { swing: { ...swing, ...changes } })
}

function renameOpening(event: Event) {
  const name = textValue(event).trim()
  if (!name) return
  if (selectedDoorway.value) store.updateDoorway(selectedDoorway.value.id, { name })
  else if (selectedWindow.value) store.updateWindow(selectedWindow.value.id, { name })
}

function deleteOpening(kind: 'doorway' | 'window', id: string) {
  if (confirming.value !== id) {
    confirming.value = id
    return
  }
  store.removeOpening(kind, id)
  confirming.value = null
}

function removeSelectedItem(item: Item) {
  if (confirming.value !== item.id) {
    confirming.value = item.id
    return
  }
  store.removeItem(item.id)
  confirming.value = null
}

const openingWarning = computed(() => {
  const opening = selectedDoorway.value ?? selectedWindow.value
  if (!opening) return ''
  const wall = walls.value.find(candidate => candidate.id === opening.wallId)
  if (!wall) return '未选择墙体'
  const length = wallLength(wall)
  if (opening.offsetCm - opening.widthCm / 2 < -0.01
    || opening.offsetCm + opening.widthCm / 2 > length + 0.01) return '开口超出墙段长度'
  if (opening.bottomCm + opening.heightCm > wall.heightCm + 0.01) return '开口高度超出墙体'
  if (selectedDoorway.value) {
    const pair = doorwayRoomPair(rooms.value, wall, opening.offsetCm, opening.widthCm)
    if (!pair || !pair.every(id => selectedDoorway.value?.roomIds.includes(id))) {
      return '门洞全宽需要与指定的两个不同房间相邻'
    }
  } else if (selectedWindow.value?.roomId) {
    const room = rooms.value.find(candidate => candidate.id === selectedWindow.value?.roomId)
    if (!room) return '窗户所属房间不存在'
    const sides = adjacentRoomIds([room], wall, opening.offsetCm, opening.widthCm)
    if (!sides.positive && !sides.negative) return '窗户全宽需要与所属房间相邻'
  }
  return ''
})

</script>

<template>
  <aside class="inspector" aria-label="检查器">
    <header class="inspector__head">
      <h2>检查器</h2>
      <button
        v-if="selection"
        type="button"
        class="inspector__clear"
        aria-label="取消选择"
        @click="selectRoom"
      >
        取消选择
      </button>
    </header>

    <div class="inspector__body">
      <p v-if="placementError" class="notice notice--error" role="alert">{{ placementError }}</p>

      <!-- 房间 -->
      <template v-if="!session.admin && selection">
        <strong>{{ controlled?.name ?? selectedRoom?.name ?? '墙段' }}</strong>
        <p v-if="selectedRoom" class="hint">{{ roomAreaM2.toFixed(2) }} m² · 净高 {{ selectedRoom.ceilingHeightCm }} cm</p>
        <p v-if="selectedWall" class="hint">长度 {{ Math.round(wallLengthCm) }} cm</p>
        <p v-if="controlled" class="hint">{{ selectedType?.name }}</p>
      </template>
      <template v-else-if="selectedRoom">
        <p class="inspector__eyebrow">房间</p>
        <label class="field">
          名称
          <input class="input" :value="selectedRoom.name" @change="renameRoom" />
        </label>
        <label class="field">
          用途
          <select class="select" :value="selectedRoom.roomType" @change="setRoomType">
            <option v-for="option in ROOM_TYPES" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </select>
        </label>
        <div class="field-row">
          <label class="field">
            地面抬高 (cm)
            <input
              class="input"
              type="number"
              min="0"
              :value="selectedRoom.floorOffsetCm"
              @change="setRoomNumber('floorOffsetCm', $event)"
            />
          </label>
          <label class="field">
            净高 (cm)
            <input
              class="input"
              type="number"
              min="1"
              :value="selectedRoom.ceilingHeightCm"
              @change="setRoomNumber('ceilingHeightCm', $event)"
            />
          </label>
        </div>
        <p class="inspector__meta">面积 {{ roomAreaM2.toFixed(2) }} m² · {{ selectedRoom.vertices.length }} 个顶点</p>
        <p class="hint">在画布上拖动房间顶点可调整轮廓。</p>
        <AppButton size="sm" variant="danger" @click="deleteRoom(selectedRoom)">
          {{ confirming === selectedRoom.id ? '确认删除房间及房内物品' : '删除房间' }}
        </AppButton>
      </template>

      <!-- 墙体 -->
      <template v-else-if="selectedWall">
        <p class="inspector__eyebrow">墙体</p>
        <p class="inspector__meta">
          长度 {{ Math.round(wallLengthCm) }} cm · 高度 {{ selectedWall.heightCm }} cm
          <template v-if="selectedWall.heightCm < (floor?.heightCm ?? 0)">· 矮墙</template>
        </p>
        <div class="field-row">
          <label class="field">
            厚度 (cm)
            <input class="input" type="number" min="1" :value="selectedWall.thicknessCm" @change="setWallField('thicknessCm', $event)" />
          </label>
          <label class="field">
            高度 (cm)
            <input class="input" type="number" min="1" :value="selectedWall.heightCm" @change="setWallField('heightCm', $event)" />
          </label>
        </div>
        <div class="inspector__chips">
          <AppButton v-for="preset in wallPresets" :key="preset.value" size="sm"
            :variant="selectedWall.heightCm === preset.value ? 'soft' : 'secondary'"
            @click="setWallHeight(preset.value)">{{ preset.label }}</AppButton>
        </div>
        <div class="field-row">
          <label class="field">
            起点 X
            <input class="input" type="number" :value="selectedWall.start.xCm" @change="setWallEndpoint('start', 'xCm', $event)" />
          </label>
          <label class="field">
            起点 Y
            <input class="input" type="number" :value="selectedWall.start.yCm" @change="setWallEndpoint('start', 'yCm', $event)" />
          </label>
        </div>
        <div class="field-row">
          <label class="field">
            终点 X
            <input class="input" type="number" :value="selectedWall.end.xCm" @change="setWallEndpoint('end', 'xCm', $event)" />
          </label>
          <label class="field">
            终点 Y
            <input class="input" type="number" :value="selectedWall.end.yCm" @change="setWallEndpoint('end', 'yCm', $event)" />
          </label>
        </div>
        <p class="hint">在画布上拖动墙体端点可调整走向；删除墙体同时移除其上的门窗与墙挂物品。</p>
        <AppButton size="sm" variant="danger" @click="deleteWall(selectedWall)">
          {{ confirming === selectedWall.id ? '确认删除墙体' : '删除墙体' }}
        </AppButton>
      </template>

      <!-- 物品 -->
      <template v-else-if="selectedItem">
        <p class="inspector__eyebrow">物品</p>
        <label class="field">
          名称
          <input class="input" :value="selectedItem.name" @change="renameItem" />
        </label>
        <p class="inspector__meta">
          {{ selectedType?.name ?? selectedItem.itemTypeId }} ·
          {{ selectedItem.dimensions.widthCm }} × {{ selectedItem.dimensions.depthCm }} × {{ selectedItem.dimensions.heightCm }} cm
        </p>
        <p v-if="placementWarning" class="notice notice--warn">{{ placementWarning }}</p>

        <label class="field">
          所属房间
          <select class="select" :value="selectedItem.roomId" @change="setItemRoom">
            <option v-for="room in validItemRooms" :key="room.id" :value="room.id">{{ room.name }}</option>
          </select>
        </label>

        <template v-if="selectedItem.anchorType === 'wall'">
          <label class="field">
            所在墙体
            <select class="select" :value="selectedItem.wallId ?? ''" @change="setItemWall">
              <option v-for="wall in wallOptions" :key="wall.id" :value="wall.id">{{ wall.label }}</option>
            </select>
          </label>
          <div class="field-row">
            <label class="field">
              沿墙偏移 (cm)
              <input class="input" type="number" step="0.1" :value="Number((selectedItem.position as WallPosition).offsetCm.toFixed(1))" @change="setItemNumber('offsetCm', $event)" />
            </label>
            <label class="field">
              中心高度 (cm)
              <input class="input" type="number" :value="(selectedItem.position as WallPosition).zCm" @change="setItemNumber('zCm', $event)" />
            </label>
          </div>
          <p class="hint">墙挂物品朝向由墙体决定，高度从房间地面算起。</p>
        </template>

        <template v-else-if="selectedItem.anchorType === 'ceiling'">
          <div class="field-row">
            <label class="field">
              X (cm)
              <input class="input" type="number" :value="(selectedItem.position as CeilingPosition).xCm" @change="setItemNumber('xCm', $event)" />
            </label>
            <label class="field">
              Y (cm)
              <input class="input" type="number" :value="(selectedItem.position as CeilingPosition).yCm" @change="setItemNumber('yCm', $event)" />
            </label>
          </div>
          <label class="field">
            距天花板 (cm)
            <input class="input" type="number" min="0" :value="(selectedItem.position as CeilingPosition).offsetFromCeilingCm" @change="setItemNumber('offsetFromCeilingCm', $event)" />
          </label>
        </template>

        <template v-else>
          <div class="field-row">
            <label class="field">
              X (cm)
              <input class="input" type="number" :value="(selectedItem.position as FloorPosition).xCm" @change="setItemNumber('xCm', $event)" />
            </label>
            <label class="field">
              Y (cm)
              <input class="input" type="number" :value="(selectedItem.position as FloorPosition).yCm" @change="setItemNumber('yCm', $event)" />
            </label>
          </div>
          <div class="field-row">
            <label class="field">
              中心高度 (cm)
              <input class="input" type="number" :value="(selectedItem.position as FloorPosition).zCm" @change="setItemNumber('zCm', $event)" />
            </label>
            <label class="field">
              旋转 (°)
              <input class="input" type="number" min="0" max="359" :value="selectedItem.rotationDeg" @change="setItemNumber('rotationDeg', $event)" />
            </label>
          </div>
        </template>

        <div v-if="selectedItem.anchorType !== 'wall'" class="field">
          朝向
          <div class="inspector__chips" role="group" aria-label="物品朝向">
            <AppButton v-for="option in facings" :key="option.value" size="sm"
              :variant="facing === option.value ? 'soft' : 'secondary'"
              @click="setFacing(option.value)">{{ option.label }}</AppButton>
          </div>
        </div>

        <details class="inspector__group">
          <summary>尺寸</summary>
          <div class="field-row">
            <label class="field">
              宽 (cm)
              <input class="input" type="number" min="1" :value="selectedItem.dimensions.widthCm" @change="setDimension('widthCm', $event)" />
            </label>
            <label class="field">
              深 (cm)
              <input class="input" type="number" min="1" :value="selectedItem.dimensions.depthCm" @change="setDimension('depthCm', $event)" />
            </label>
          </div>
          <label class="field">
            高 (cm)
            <input class="input" type="number" min="1" :value="selectedItem.dimensions.heightCm" @change="setDimension('heightCm', $event)" />
          </label>
        </details>

        <div class="inspector__actions">
          <AppButton v-if="selectedItem.anchorType !== 'wall'" size="sm" variant="secondary" @click="rotateItem(90)">旋转 90°</AppButton>
          <AppButton size="sm" variant="danger" @click="removeSelectedItem(selectedItem)">
            {{ confirming === selectedItem.id ? '确认删除物品' : '删除物品' }}
          </AppButton>
        </div>

      </template>

      <!-- 门窗 -->
      <template v-else-if="selectedDoorway || selectedWindow">
        <p class="inspector__eyebrow">{{ selectedDoorway ? '门洞' : '窗户' }}</p>
        <label class="field">
          名称
          <input class="input" :value="(selectedDoorway ?? selectedWindow)?.name" @change="renameOpening" />
        </label>
        <p class="inspector__meta">
          {{ selectedType?.name }} · 宽 {{ (selectedDoorway ?? selectedWindow)?.widthCm }} cm
        </p>
        <p v-if="openingWarning" class="notice notice--warn">{{ openingWarning }}</p>
        <label class="field">
          所在墙体
          <select class="select" :value="(selectedDoorway ?? selectedWindow)?.wallId" @change="setOpeningWall">
            <option v-for="wall in wallOptions" :key="wall.id" :value="wall.id">{{ wall.label }}</option>
          </select>
        </label>
        <div class="field-row">
          <label class="field">
            沿墙偏移 (cm)
            <input class="input" type="number" step="0.1" :value="Number((selectedDoorway ?? selectedWindow)?.offsetCm.toFixed(1))" @change="setOpeningNumber('offsetCm', $event)" />
          </label>
          <label class="field">
            宽度 (cm)
            <input class="input" type="number" min="1" :value="(selectedDoorway ?? selectedWindow)?.widthCm" @change="setOpeningNumber('widthCm', $event)" />
          </label>
        </div>
        <div class="field-row">
          <label class="field">
            离地 (cm)
            <input class="input" type="number" min="0" :value="(selectedDoorway ?? selectedWindow)?.bottomCm" @change="setOpeningNumber('bottomCm', $event)" />
          </label>
          <label class="field">
            高度 (cm)
            <input class="input" type="number" min="1" :value="(selectedDoorway ?? selectedWindow)?.heightCm" @change="setOpeningNumber('heightCm', $event)" />
          </label>
        </div>
        <template v-if="selectedDoorway">
          <div class="field-row">
            <label class="field">
              一侧房间
              <select class="select" :value="selectedDoorway.roomIds[0]" @change="setOpeningRoom(0, $event)">
                <option v-for="room in roomOptions" :key="room.id" :value="room.id">{{ room.label }}</option>
              </select>
            </label>
            <label class="field">
              另一侧房间
              <select class="select" :value="selectedDoorway.roomIds[1]" @change="setOpeningRoom(1, $event)">
                <option v-for="room in roomOptions" :key="room.id" :value="room.id">{{ room.label }}</option>
              </select>
            </label>
          </div>
          <label class="field">
            开向房间
            <select class="select" :value="doorwaySwing?.roomId ?? ''"
              @change="setDoorwaySwing({ roomId: textValue($event) })">
              <option v-for="id in selectedDoorway.roomIds" :key="id" :value="id">{{ doorwayRoomName(id) }}</option>
            </select>
          </label>
          <div class="field">
            铰链端
            <div class="inspector__chips">
              <AppButton size="sm" variant="secondary"
                @click="setDoorwaySwing({ hinge: doorwaySwing?.hinge === 'start' ? 'end' : 'start' })">
                换铰链边
              </AppButton>
            </div>
          </div>
          <p class="hint">门洞全宽需要同时贴近两侧不同的房间。二维图会把门扇和开启弧线画在开向的房间一侧，换铰链边可改变转轴位置。</p>
        </template>
        <label v-else class="field">
          所属房间
          <select class="select" :value="selectedWindow?.roomId ?? ''" @change="setOpeningRoom('single', $event)">
            <option value="">不指定</option>
            <option v-for="room in roomOptions" :key="room.id" :value="room.id">{{ room.label }}</option>
          </select>
        </label>
        <AppButton
          size="sm"
          variant="danger"
          @click="deleteOpening(selectedDoorway ? 'doorway' : 'window', (selectedDoorway ?? selectedWindow)!.id)"
        >
          {{ confirming === (selectedDoorway ?? selectedWindow)?.id ? '确认删除' : `删除${selectedDoorway ? '门洞' : '窗户'}` }}
        </AppButton>
      </template>

      <!-- 未选中 -->
      <template v-else>
        <div class="inspector__overview">
          <p class="inspector__eyebrow">房屋</p>
          <p class="inspector__home">{{ home?.name ?? '我的家' }}</p>
          <p class="inspector__meta">{{ floor?.name ?? '楼层' }} · 层高 {{ floor?.heightCm ?? '-' }} cm</p>
          <p class="inspector__meta">楼层面积 {{ floorAreaM2.toFixed(2) }} m² · {{ rooms.length }} 个房间</p>
          <p class="inspector__save-note">{{ saveState }}</p>
        </div>
        <p class="inspector__eyebrow">房间统计</p>
        <ul v-if="roomStats.length" class="inspector__rooms">
          <li v-for="room in roomStats" :key="room.id">
            <button type="button" @click="store.select('room', room.id)">
              <span>{{ room.name }}</span>
              <small>{{ room.areaM2.toFixed(2) }} m²</small>
            </button>
          </li>
        </ul>
        <p v-else class="hint">还没有房间。用“画墙”把墙连成闭合区域会自动生成房间，用“画房间”勾勒轮廓，也可以点“拍照画房”导入图纸或照片。</p>
        <p class="hint">在画布中点选房间、墙体、门窗或物品，可在此检查并修改属性。</p>
      </template>
      <template v-if="controlled">
        <template v-if="session.admin && selectedType && selectedType.configSchema.properties.length">
          <p class="inspector__eyebrow">物品属性</p>
          <label v-for="property in selectedType.configSchema.properties" :key="property.key" class="field">
            {{ property.label }}<span v-if="property.unit">（{{ property.unit }}）</span>
            <select
              v-if="property.type === 'enum'"
              class="select"
              :value="String(propertyValue(controlled, property.key) ?? '')"
              @change="setItemProperty(property.key, $event)"
            >
              <option v-for="option in property.options ?? []" :key="option" :value="option">{{ option }}</option>
            </select>
            <input
              v-else-if="property.type === 'number'"
              class="input"
              type="number"
              :min="property.minimum ?? undefined"
              :max="property.maximum ?? undefined"
              :value="Number(propertyValue(controlled, property.key) ?? 0)"
              @change="setItemProperty(property.key, $event)"
            />
            <input
              v-else-if="property.type === 'boolean'"
              type="checkbox"
              :checked="Boolean(propertyValue(controlled, property.key))"
              @change="setItemProperty(property.key, $event)"
            />
            <input
              v-else-if="property.type === 'color'"
              class="input"
              type="color"
              :value="String(propertyValue(controlled, property.key) ?? '#ffffff')"
              @change="setItemProperty(property.key, $event)"
            />
            <input
              v-else
              class="input"
              type="text"
              :value="String(propertyValue(controlled, property.key) ?? '')"
              @change="setItemProperty(property.key, $event)"
            />
          </label>
        </template>
        <DeviceControlPanel v-if="selectedDevice" :key="selectedDevice.deviceId" :device-id="selectedDevice.deviceId" compact />
        <p v-else-if="controlled.deviceId" class="hint">设备尚未同步或已归档，请核对最新布局。</p>
        <p v-else-if="selectedType?.deviceTypeId" class="hint">保存后将自动创建设备。</p>
      </template>
    </div>
  </aside>
</template>

<style scoped lang="scss" src="./InspectorPanel.scss"></style>
