<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { Camera } from '@babylonjs/core/Cameras/camera'
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera'
import { Engine } from '@babylonjs/core/Engines/engine'
import { PointerEventTypes } from '@babylonjs/core/Events/pointerEvents'
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color'
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder'
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import SceneControls from './SceneControls/SceneControls.vue'
import RobotOverheadLayer from './RobotOverhead/RobotOverheadLayer.vue'
import { visibleAnchor, type SceneAnchor } from '@/utils/sceneControls'
import { useMediaQuery } from '@/utils/useMediaQuery'
import { renderCadence } from './renderCadence'
import { useDeviceFraming } from './deviceFraming'
import { modelData } from './models'
import { slabGeometry, placeTags } from '@/utils/planProjection'
import { trailRibbon } from '@/utils/trailRibbon'
import { useCatalogStore } from '@/stores/catalog'
import { Scene } from '@babylonjs/core/scene'
import '@babylonjs/core/Culling/ray'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import { deviceSummary } from '@/utils/deviceDisplay'
import { useDeviceStore } from '@/stores/devices'
import { useRobotStore } from '@/stores/robots'
import type { RobotStatus, RobotZone } from '@/types/robot'
import AppIcon from '@/components/ui/AppIcon/AppIcon.vue'
import { elementLocation, insideNormal, levelsOf, sceneFrame, selectionFor } from '@/utils/panorama'
import { floorFinish, floorTexture, softPatch } from './materials'
import { useLayoutStore } from '@/stores/layout'
// 先注册 WebGL 着色器，避免首帧并发创建材质时误向 SPA 地址请求 .fx 文件。
import '@babylonjs/core/Shaders/default.vertex'
import '@babylonjs/core/Shaders/default.fragment'
import '@babylonjs/core/Shaders/outline.vertex'
import '@babylonjs/core/Shaders/outline.fragment'
import '@babylonjs/core/Rendering/outlineRenderer'
import { doorPose, surface, wallPanels } from '@/utils/sceneGeometry'
import type { CeilingPosition, FloorPosition, Item, ItemPosition, ItemType, Room, Selection, LayoutElement, Point, FloorView, WallPosition } from '@/types/layout'
import { adjacentRoomIds, findItemRoom, pointOnWall, polygonCenter, projectOnWall, wallAngleDeg, wallLength, wallItemRooms, wallSideOfPoint, itemCenter, polygonCoversPoint } from '@/utils/geometry'

const colors = {
  canvas: '#F4F1EBFF',
  floor: '#D7C6B4',
  wall: '#E1D3C3',
  selected: '#A74424',
}

const props = defineProps<{
  floors: FloorView[]
  selection?: Selection | null
  hasFloors?: boolean
  onDetails?: (id: string) => void
  panorama?: boolean
  quiet?: boolean
  preview?: boolean
  editor?: boolean
  armedType?: ItemType | null
  /** 划区清扫：激活时俯视图上的机器人图层接收拖拽，画出矩形后上抛 zoneDrawn。 */
  zoneActive?: boolean
  pendingZone?: RobotZone | null
  /** 待确认的多框划区与点选的房间：图层据此画出全部矩形并高亮房间。 */
  pendingZones?: RobotZone[] | null
  pendingRoomIds?: string[] | null
}>()
const emit = defineEmits<{
  pick: [target: Selection | null]
  floor: [id: string]
  unavailable: []
  placing: [active: boolean, id?: string]
  'cancel-placement': []
  zoneDrawn: [zone: RobotZone]
  roomPicked: [roomId: string]
}>()
const apart = ref(true)
const levels = computed(() => levelsOf(props.floors, apart.value))
const elements = computed(() => levels.value.flatMap(entry => entry.elements))
const stacked = computed(() => levels.value.length > 1)
const footprintKey = computed(() => JSON.stringify(levels.value.map(({ floor, lift }) =>
  [floor.id, floor.boundary, lift, floor.heightCm])))
const selection = computed(() => props.selection)
const framing = useDeviceFraming()
const cadence = renderCadence()
const touchScreen = useMediaQuery('(pointer: coarse)')
function wake() { cadence.wake(performance.now()) }
const deviceStore = useDeviceStore()
const layoutStore = useLayoutStore()
const robotStore = useRobotStore()
const catalog = useCatalogStore()
const { devices } = storeToRefs(deviceStore)

const canvas = ref<HTMLCanvasElement | null>(null)
const unavailable = ref(false)
const mobile = useMediaQuery('(max-width: 720px), (max-height: 540px)')
const portrait = useMediaQuery('(orientation: portrait)')
const annotationChoice = ref<boolean>()
const annotations = computed({
  get: () => annotationChoice.value ?? (!!props.panorama && !props.preview &&
    (!stacked.value || (mobile.value && portrait.value))),
  set: (value: boolean) => { annotationChoice.value = value },
})
const showLevels = computed(() => stacked.value && !props.quiet && !props.preview)
const floorTags = ref<{ id: string; name: string; x: number; y: number }[]>([])
const textures = new Map<boolean, ReturnType<typeof floorTexture>>()
const showTags = computed(() => !props.editor && annotations.value && !props.quiet && !props.preview)
const overhead = ref(false)
// 俯视时叠一层与平面坐标对齐的机器人图层（厘米）。viewBox 由相机的正交投影反算：相机不动就不变，
// 机器人移动只靠 store 更新，不逐帧投影。只看一层时才知道机器人属于哪层；层叠全屋视图没有俯视。
const robotView = ref({ x: 0, y: 0, width: 0, height: 0, unitsPerPx: 1 })
// 机器人附加图层（按服务端位姿移动模型、充电座、光环、轨迹）只在全景首页显示。
// 户型编辑页是纯编辑器：机器人只是一件可拖动、可删除的家具，位置来自布局草稿，不能被机器人状态钉回充电座。
const robotLayer = computed(() => !props.editor)
const robotFloorId = computed(() => (props.floors.length === 1 ? props.floors[0].id : undefined))
function updateRobotView(): void {
  if (!overhead.value || !camera || !canvas.value) return
  const width = canvas.value.clientWidth, height = canvas.value.clientHeight
  const viewport = camera.viewport.toGlobal(width, height)
  const matrix = scene!.getTransformMatrix()
  const project = (v: Vector3) => Vector3.Project(v, Matrix.IdentityReadOnly, matrix, viewport)
  const { x, z } = camera.target
  const origin = project(new Vector3(x, 0, z))
  // 正交俯视下 +X 向右、+Z 向下：用两个方向各走一米量出「每米多少像素」。
  const perMetreX = project(new Vector3(x + 1, 0, z)).x - origin.x
  const perMetreZ = project(new Vector3(x, 0, z + 1)).y - origin.y
  if (!(perMetreX > 0) || !(perMetreZ > 0)) return
  const boxWidth = width / perMetreX * 100, boxHeight = height / perMetreZ * 100
  robotView.value = { x: x * 100 - boxWidth / 2, y: z * 100 - boxHeight / 2, width: boxWidth, height: boxHeight, unitsPerPx: 100 / perMetreX }
}
function setOverhead(top: boolean): void {
  if (stacked.value) return
  setView(top)
}
defineExpose({ setOverhead })
type DeviceTag = { element: LayoutElement; x: number; y: number; label: string }
const tags = ref<Array<DeviceTag & { anchorX: number; anchorY: number }>>([])
const dense = computed(() => !!props.panorama &&
  (stacked.value || elements.value.filter(element => element.deviceId).length > 3))
const cutaway = ref(true)
const models = new Map<string, VertexData>()
const hinges = new WeakMap<Mesh, { x: number; z: number; angle: number; side: number }>()
const openingPositions = new WeakMap<Mesh, number>()
const profiles = new Map<string, string>()
let camera: ArcRotateCamera | undefined
let reproject = true
// 视角改变时只调整已创建的墙块，不重建场景。
const wallViews: Array<(x: number, z: number) => void> = []
function updateCutaway() {
  if (!camera) return
  const x = Math.cos(camera.alpha)
  const z = Math.sin(camera.alpha)
  for (const update of wallViews) update(x, z)
}
let engine: Engine | undefined
let scene: Scene | undefined
let rebuildTimer: number | undefined
let resizeObserver: ResizeObserver | undefined
const meshes = new Map<string, Mesh>()
const materials = new Map<string, StandardMaterial>()

function fitProjection() {
  if (!camera || !canvas.value || !overhead.value) return
  const half = camera.radius * 0.4
  const aspect = canvas.value.clientWidth / Math.max(1, canvas.value.clientHeight)
  camera.orthoTop = half
  camera.orthoBottom = -half
  camera.orthoLeft = -half * aspect
  camera.orthoRight = half * aspect
}

function setView(top: boolean) {
  if (!camera) return
  framing.reset(camera)
  const frame = sceneFrame(levels.value, canvas.value?.clientWidth || 1, canvas.value?.clientHeight || 1,
    top, cutaway.value && (!props.panorama || stacked.value))
  camera.setTarget(new Vector3(frame.x, frame.y, frame.z))
  camera.lowerRadiusLimit = Math.min(2, frame.radius * .38)
  camera.upperRadiusLimit = frame.radius * 3
  camera.radius = frame.radius
  camera.minZ = .04
  camera.maxZ = Math.max(200, frame.radius * 5)
  camera.wheelDeltaPercentage = .035
  camera.panningSensibility = 0
  camera.inertialAlphaOffset = camera.inertialBetaOffset = camera.inertialRadiusOffset = 0
  camera.lowerAlphaLimit = camera.upperAlphaLimit = top ? Math.PI / 2 : null
  camera.lowerBetaLimit = top ? .001 : .08
  camera.upperBetaLimit = top ? .001 : Math.PI / 2.1
  camera.alpha = frame.alpha
  camera.beta = frame.beta
  camera.mode = top ? Camera.ORTHOGRAPHIC_CAMERA : Camera.PERSPECTIVE_CAMERA
  overhead.value = top
  fitProjection()
  reproject = true
}

function zoomBy(scale: number) {
  if (!camera) return
  camera.stopInterpolation()
  camera.radius = Math.max(camera.lowerRadiusLimit ?? 1, Math.min(camera.upperRadiusLimit ?? Infinity, camera.radius * scale))
  fitProjection()
  reproject = true
}

// 按业务标识归组。同一扇窗的多个部件都指向一个标注，随各部件的世界矩阵移动。
const parts = new Map<string, Mesh[]>()
const meshLift = new WeakMap<Mesh, number>()
const anchor = ref<SceneAnchor | null>(null)
const editorPick = ref<Selection | null>(null)
// 三维视图下的家具/设备吸附摆放状态（仅 editor 模式，不涉及墙体与房间）。
type PlacementTarget = { item: Item; floor: FloorView; lift: number; room?: Room }
type PlacementCandidate = { position: ItemPosition; wallId: string | null; roomId?: string; issue: string;
  center: Vector3; rotationY: number }
const placementItemId = ref<string | null>(null)
const placementIssue = ref('')
let placementZCm: number | null = null
let verticalStart: { y: number; zCm: number; wallId: string; offsetCm: number; roomId?: string } | null = null
let previewWall: { wallId: string; offsetCm: number; roomId?: string } | null = null
let ghostMesh: Mesh | undefined
let ghostMaterial: StandardMaterial | undefined
const placementTarget = computed<PlacementTarget | null>(() => {
  if (!props.editor || !placementItemId.value) return null
  for (const { floor, lift, elements: group } of levels.value) {
    const item = group.find(entry => entry.elementKind === 'item' && entry.id === placementItemId.value) as Item | undefined
    if (item) return { item, floor, lift, room: floor.rooms.find(room => room.id === item.roomId) }
  }
  // 新增家具写入草稿后，父级 props.floors 要到下一次渲染才会同步；
  // 先用草稿补齐目标，避免刚创建的物品无法进入摆放状态。
  const pending = layoutStore.items.find(entry => entry.id === placementItemId.value)
  const first = levels.value[0]
  if (pending && first) return { item: pending, floor: first.floor, lift: first.lift,
    room: first.floor.rooms.find(room => room.id === pending.roomId) }
  return null
})
const active = computed(() => {
  const target = selection.value
  if (props.preview || props.quiet || !target) return
  if (!props.panorama && (editorPick.value?.id !== target.id || editorPick.value.kind !== target.kind)) return
  for (const { floor, elements, lift } of levels.value) {
    const item = elements.find(entry => entry.id === target.id && entry.elementKind === target.kind)
    if (item && (props.panorama || item.deviceId)) return { item, lift, location: elementLocation(floor, item) }
  }
})

// 全屋查看下层物体时临时收起更高楼层。仅影响可见性，保留低墙、灯光等各自的启用状态。
const visibleThrough = computed(() => props.panorama && active.value ? active.value.lift : Infinity)
function updateVisibility() {
  for (const mesh of meshes.values()) mesh.isVisible = (meshLift.get(mesh) ?? 0) <= visibleThrough.value
  reproject = true
}
watch(visibleThrough, updateVisibility)

function iconFor(item: LayoutElement) {
  if (item.elementKind !== 'item') return item.elementKind
  switch (renderKey(item)) {
    case 'builtin.lamp': return 'lamp'
    case 'builtin.air-conditioner': return 'air'
    case 'builtin.curtain': return 'curtain'
    default: return item.deviceId ? 'device' : 'box'
  }
}

function modelPoint(item: LayoutElement) {
  const group = parts.get(item.elementKind + ':' + item.id)
  if (!group) return
  const local = new Vector3(0, iconFor(item) === 'lamp' ? .38 : .12, 0)
  const center = Vector3.Zero()
  let count = 0
  for (const mesh of group) {
    if (!mesh.isEnabled()) continue
    center.addInPlace(Vector3.TransformCoordinates(local, mesh.getWorldMatrix()))
    count++
  }
  if (count) return center.scaleInPlace(1 / count)
}

function focusDevice() {
  if (!camera || !active.value) return
  const point = modelPoint(active.value.item)
  if (point) {
    wake()
    framing.focus(camera, point)
  }
}

function closeControl() {
  if (props.panorama) emit('pick', null)
  else editorPick.value = null
  canvas.value?.focus({ preventScroll: true })
}

function dismiss(event: KeyboardEvent) {
  if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return
  if (placementItemId.value) cancelPlacement()
  else if (active.value) closeControl()
}

function pickElement(target?: Selection | null) {
  if (props.preview || props.quiet) return
  if (!props.panorama) {
    if (props.editor) {
      if (props.armedType && !placementItemId.value) { syncArmedType(); return }
      if (props.armedType) return
      if (target?.kind === 'doorway' || target?.kind === 'window') { emit('pick', target); return }
      if (target?.kind === 'item') beginPlacement(target.id)
      else { endPlacement(false); emit('pick', null) }
      return
    }
    editorPick.value = target ?? null
    emit('pick', target ?? null)
    return
  }
  const item = elements.value.find(entry => entry.id === target?.id && entry.elementKind === target.kind)
  emit('pick', item && item !== active.value?.item ? selectionFor(item) : null)
}

function hideGhost() {
  ghostMesh?.setEnabled(false)
  placementIssue.value = ''
  wake()
}

function showGhost(candidate: PlacementCandidate) {
  const target = placementTarget.value
  if (!scene || !target) return
  if (!ghostMesh) {
    ghostMesh = new Mesh('placement-ghost', scene)
    ghostMaterial = new StandardMaterial('placement-ghost-material', scene)
    ghostMaterial.alpha = 0.46
    ghostMaterial.disableLighting = true
    ghostMaterial.backFaceCulling = false
    ghostMesh.isPickable = false
    ghostMesh.material = ghostMaterial
  }
  const key = renderKey(target.item)
  let data = models.get(key)
  if (!data) {
    data = modelData(key)
    models.set(key, data)
  }
  data.applyToMesh(ghostMesh)
  ghostMesh.scaling.set(target.item.dimensions.widthCm / 100,
    target.item.dimensions.heightCm / 100, target.item.dimensions.depthCm / 100)
  ghostMesh.position.copyFrom(candidate.center)
  ghostMesh.rotation.y = candidate.rotationY
  const hex = candidate.issue ? '#C0392B' : '#2E8B57'
  ghostMaterial!.diffuseColor = Color3.FromHexString(hex)
  ghostMaterial!.emissiveColor = Color3.FromHexString(hex)
  ghostMesh.setEnabled(true)
  placementIssue.value = candidate.issue
  wake()
}

function wallRoomForPointer(
  floor: FloorView,
  wall: FloorView['walls'][number],
  offsetCm: number,
  width: number,
  depth: number,
  rayOrigin: Vector3,
  groundHit: Vector3,
  fallbackRoomId?: string,
): Room | undefined {
  const available = wallItemRooms(floor.rooms, wall, offsetCm, width, depth)
  if (!available.length) return undefined
  const { positive, negative } = adjacentRoomIds(floor.rooms, wall, offsetCm, width)
  const pick = (sign: number) => sign > 0 ? positive : negative
  if (!overhead.value) {
    const cameraRoomId = pick(wallSideOfPoint(wall, { xCm: rayOrigin.x * 100, yCm: rayOrigin.z * 100 }))
    const cameraRoom = available.find(room => room.id === cameraRoomId)
    if (cameraRoom) return cameraRoom
  }
  const groundRoomId = pick(wallSideOfPoint(wall, { xCm: groundHit.x * 100, yCm: groundHit.z * 100 }))
  return available.find(room => room.id === groundRoomId)
    ?? available.find(room => room.id === fallbackRoomId)
    ?? available[0]
}

function placementCandidate(event: PointerEvent): PlacementCandidate | null {
  const target = placementTarget.value
  if (!scene || !camera || !target) return null
  const ray = scene.createPickingRay(scene.pointerX, scene.pointerY, Matrix.Identity(), camera)
  if (Math.abs(ray.direction.y) < 1e-6) return null
  const floorDistance = (target.lift / 100 - ray.origin.y) / ray.direction.y
  if (floorDistance <= 0) return null
  const groundHit = ray.origin.add(ray.direction.scale(floorDistance))
  const snap = (value: number) => Math.round(value / 5) * 5
  const ground = { xCm: snap(groundHit.x * 100), yCm: snap(groundHit.z * 100) }
  const { item, floor, lift, room } = target

  if (item.anchorType === 'wall') {
    const base = item.position as WallPosition
    const build = (wall: FloorView['walls'][number], offsetCm: number, zCm: number, distance: number,
      lockedRoomId?: string) => {
      const position: WallPosition = { offsetCm, zCm }
      const width = item.dimensions.widthCm
      const depth = item.dimensions.depthCm
      const candidateRoom = lockedRoomId
        ? wallItemRooms(floor.rooms, wall, offsetCm, width, depth).find(entry => entry.id === lockedRoomId)
        : wallRoomForPointer(floor, wall, offsetCm, width, depth, ray.origin, groundHit, item.roomId)
      const candidate: Item = { ...item, wallId: wall.id, roomId: candidateRoom?.id ?? item.roomId, position }
      const issue = layoutStore.itemPlacementIssue(item.id, position, wall.id, candidate.roomId)
      const center2D = itemCenter(candidate, wall, candidateRoom)
      return { position, wallId: wall.id, roomId: candidate.roomId, issue,
        center: new Vector3(center2D.xCm / 100,
          (lift + elevationOf(candidate, candidateRoom)) / 100, center2D.yCm / 100),
        rotationY: -wallAngleDeg(wall) * Math.PI / 180, distance }
    }
    if (event.ctrlKey) {
      if (!verticalStart) {
        const locked = previewWall ?? { wallId: item.wallId ?? '', offsetCm: base.offsetCm, roomId: item.roomId }
        verticalStart = { y: event.clientY, zCm: placementZCm ?? base.zCm, ...locked }
      }
      const wall = floor.walls.find(entry => entry.id === verticalStart!.wallId)
      if (!wall) return null
      const zCm = Math.round((verticalStart.zCm + (verticalStart.y - event.clientY) * 1.2) / 5) * 5
      placementZCm = zCm
      return build(wall, verticalStart.offsetCm, zCm, 0, verticalStart.roomId)
    }
    verticalStart = null
    const candidates = floor.walls.map(wall => {
      const halfWidth = item.dimensions.widthCm / 2
      const rawOffset = Math.max(halfWidth, Math.min(projectOnWall(wall, ground).offsetCm, wallLength(wall) - halfWidth))
      const offsetCm = Math.max(halfWidth, Math.min(snap(rawOffset), wallLength(wall) - halfWidth))
      const probeRoom = wallRoomForPointer(floor, wall, offsetCm, item.dimensions.widthCm,
        item.dimensions.depthCm, ray.origin, groundHit, item.roomId)
      const ceiling = probeRoom?.ceilingHeightCm ?? 280
      const maxZ = Math.min(ceiling - item.dimensions.heightCm / 2,
        (probeRoom?.floorOffsetCm ?? 0) + wall.heightCm - item.dimensions.heightCm / 2)
      const zCm = Math.max(item.dimensions.heightCm / 2,
        Math.min(placementZCm ?? base.zCm, maxZ))
      return build(wall, offsetCm, zCm, projectOnWall(wall, ground).distanceCm)
    })
    const valid = candidates.filter(candidate => !candidate.issue)
      .sort((a, b) => a.distance - b.distance)
    const chosen = (valid.length ? valid : [...candidates].sort((a, b) => a.distance - b.distance))[0]
    if (chosen) previewWall = { wallId: chosen.wallId, offsetCm: chosen.position.offsetCm, roomId: chosen.roomId }
    return chosen ?? null
  }

  const base = item.position as FloorPosition | CeilingPosition
  const position: ItemPosition = { ...base, xCm: ground.xCm, yCm: ground.yCm }
  const issue = layoutStore.itemPlacementIssue(item.id, position, null)
  const center = new Vector3(ground.xCm / 100,
    (lift + elevationOf({ ...item, position }, room)) / 100, ground.yCm / 100)
  return { position, wallId: null, issue, center, rotationY: -item.rotationDeg * Math.PI / 180 }
}

type AddTarget = { point?: Point; wall?: FloorView['walls'][number]; offsetCm?: number; roomId?: string }
function armedCandidates(type: ItemType, floor: FloorView): AddTarget[] {
  if (type.defaultAnchorType === 'wall') {
    const targets: AddTarget[] = []
    for (const wall of floor.walls) {
      const length = wallLength(wall)
      if (length < type.widthCm) continue
      const half = type.widthCm / 2
      const rooms = wallItemRooms(floor.rooms, wall, length / 2, type.widthCm, type.depthCm)
      for (const fraction of [.5, .25, .75, .1, .9]) {
        const offsetCm = Math.max(half, Math.min(fraction * length, length - half))
        const sideRooms = wallItemRooms(floor.rooms, wall, offsetCm, type.widthCm, type.depthCm)
        for (const room of sideRooms.length ? sideRooms : rooms) {
          targets.push({ wall, offsetCm, roomId: room.id })
        }
      }
    }
    return targets
  }
  const room = floor.rooms[0]
  if (!room) return []
  const xs = room.vertices.map(p => p.xCm)
  const ys = room.vertices.map(p => p.yCm)
  const minX = Math.min(...xs) + type.widthCm / 2
  const maxX = Math.max(...xs) - type.widthCm / 2
  const minY = Math.min(...ys) + type.depthCm / 2
  const maxY = Math.max(...ys) - type.depthCm / 2
  const center = polygonCenter(room.vertices)
  const points: Point[] = [{ xCm: center.xCm, yCm: center.yCm }]
  if (minX <= maxX && minY <= maxY) {
    for (let ix = 0; ix <= 4; ix++) for (let iy = 0; iy <= 4; iy++) {
      points.push({ xCm: minX + (maxX - minX) * ix / 4, yCm: minY + (maxY - minY) * iy / 4 })
    }
  }
  return points.map(point => ({ point }))
}

function beginPlacement(id: string, known?: Item) {
  if (!props.editor) return
  if (placementItemId.value === id) return
  const item = known
    ?? (elements.value.find(entry => entry.elementKind === 'item' && entry.id === id) as Item | undefined)
    ?? layoutStore.items.find(entry => entry.id === id)
  if (!item) return
  endPlacement(false, false)
  placementZCm = item.anchorType === 'wall' ? (item.position as WallPosition).zCm : null
  verticalStart = null
  previewWall = item.anchorType === 'wall'
    ? { wallId: item.wallId ?? '', offsetCm: (item.position as WallPosition).offsetCm, roomId: item.roomId } : null
  placementItemId.value = id
  emit('pick', { kind: 'item', id })
  emit('placing', true, id)
  if (camera) camera.detachControl()
  canvas.value?.focus({ preventScroll: true })
  wake()
}

function endPlacement(cancel = true, notify = true) {
  if (camera && canvas.value) camera.attachControl(canvas.value, true)
  const activeId = placementItemId.value
  placementItemId.value = null
  placementZCm = null
  verticalStart = null
  previewWall = null
  hideGhost()
  if (notify) emit('placing', false)
  if (cancel && activeId && notify) emit('cancel-placement')
}

function cancelPlacement() {
  const target = placementTarget.value
  if (target && props.armedType) layoutStore.removeItem(target.item.id)
  endPlacement(true)
}

function confirmPlacement(candidate: PlacementCandidate | null) {
  const target = placementTarget.value
  if (!target) return
  if (!candidate || candidate.issue) {
    placementIssue.value = candidate?.issue || '无法吸附到有效位置'
    return
  }
  if (!layoutStore.moveItem(target.item.id, candidate.position, candidate.wallId, true, candidate.roomId)) {
    placementIssue.value = layoutStore.error || '无法吸附到有效位置'
    return
  }
  endPlacement(false)
}

function applyPlacement(event: PointerEvent, commit = false) {
  const target = placementTarget.value
  if (!target) return
  const candidate = placementCandidate(event)
  if (candidate) showGhost(candidate)
  else hideGhost()
  if (commit) confirmPlacement(candidate)
}

let reveal = false
watch(active, (next, previous) => {
  if (next?.item.id !== previous?.item.id) {
    if (camera) framing.leave(camera)
    anchor.value = null
    reveal = !!next && !!props.panorama
  }
  reproject = true
}, { immediate: true })

function projectTags() {
  if (!scene || !camera || !reproject || !canvas.value) return
  reproject = false
  updateRobotView()
  if (!showTags.value && !showLevels.value && !active.value) return
  const viewport = camera.viewport.toGlobal(canvas.value.clientWidth, canvas.value.clientHeight)
  const matrix = scene.getTransformMatrix()
  const project = (v: Vector3) => Vector3.Project(v, Matrix.IdentityReadOnly, matrix, viewport)
  const target = active.value?.item
  const spot = target && modelPoint(target)
  anchor.value = spot ? visibleAnchor(project(spot), viewport.width, viewport.height) : null
  if (anchor.value) framing.frame(anchor.value)
  // 从设备清单定位到画外物体时恢复全景一次，此后的缩放、旋转仍由用户掌握。
  if (reveal && spot) {
    reveal = false
    if (!anchor.value) setView(overhead.value)
  }
  if (!showTags.value && !showLevels.value) return
  const next: DeviceTag[] = []
  const floors: typeof floorTags.value = []
  for (const { floor, lift, elements: group } of levels.value) {
    if (lift > visibleThrough.value) continue
    if (showLevels.value && levels.value.length <= 8) {
      const positions = floor.boundary.map(p => project(new Vector3(p.xCm / 100, lift / 100, p.yCm / 100)))
      const left = positions.reduce((a, b) => a.x < b.x ? a : b)
      if (left.y >= 0 && left.y < viewport.height && left.x >= 0) {
        floors.push({
          id: floor.id, name: floor.rooms.length || floor.walls.length ? floor.name : floor.name + ' · 待布置',
          x: Math.max(55, left.x - 63), y: left.y,
        })
      }
    }
    if (!showTags.value || (mobile.value && anchor.value)) continue
    for (const element of group) {
      if (!element.deviceId || element === target) continue
      const position = modelPoint(element)
      if (!position) continue
      const point = visibleAnchor(project(position), viewport.width, viewport.height)
      if (!point) continue
      const state = deviceSummary(devices.value[element.deviceId])
      const label = (stacked.value ? floor.name + ' · ' : '') + element.name + ' · ' + state
      next.push({ element, x: point.x, y: point.y, label })
    }
  }
  floorTags.value = floors
  tags.value = placeTags(next, viewport.width, viewport.height, dense.value, mobile.value ? 42 : 34)
}

function materialFor(key: string, color: string): StandardMaterial {
  const current = materials.get(key)
  if (current) return current
  const material = new StandardMaterial(key, scene)
  material.onError = () => { unavailable.value = true }
  material.diffuseColor = Color3.FromHexString(color)
  material.specularColor = Color3.Black()
  materials.set(key, material)
  return material
}

function elevationOf(item: Item, room?: Room): number {
  const floorOffset = room?.floorOffsetCm ?? 0
  if (item.anchorType === 'ceiling') {
    const offset = (item.position as { offsetFromCeilingCm: number }).offsetFromCeilingCm
    return floorOffset + (room?.ceilingHeightCm ?? 260) - offset
  }
  return floorOffset + (item.position as { zCm: number }).zCm
}

function disposeMesh(id: string): void {
  if (id.startsWith('light:')) {
    materials.get(id)?.dispose()
    materials.delete(id)
  }
  meshes.get(id)?.dispose()
  meshes.delete(id)
  profiles.delete(id)
}

function model(id: string, width: number, height: number, depth: number, key = 'wall'): Mesh {
  let mesh = meshes.get(id)
  if (!mesh || profiles.get(id) !== key) {
    disposeMesh(id)
    mesh = new Mesh(id, scene)
    const data = models.get(key) ?? (key === 'soft-patch' ? softPatch() : modelData(key))
    models.set(key, data)
    data.applyToMesh(mesh)
    meshes.set(id, mesh)
    profiles.set(id, key)
  }
  mesh.scaling.set(width / 100, height / 100, depth / 100)
  return mesh
}

function slab(id: string, points: Point[], bottomCm: number, topCm: number, color: string, tile?: boolean) {
  const signature = JSON.stringify([points, bottomCm, topCm, color, tile])
  if (profiles.get(id) === signature) return
  disposeMesh(id)
  if (points.length < 3) return
  const geometry = slabGeometry(points, bottomCm, topCm)
  if (!geometry.indices.length) return
  const mesh = new Mesh(id, scene)
  const vertices = new VertexData()
  Object.assign(vertices, geometry)
  const material = materialFor('slab:' + color, color)
  if (tile !== undefined && scene) {
    if (!textures.has(tile)) textures.set(tile, floorTexture(scene, tile))
    material.diffuseTexture = textures.get(tile)!
    const uv: number[] = []
    for (let p = 0; p < geometry.positions.length; p += 3) {
      uv.push(geometry.positions[p] / 2.88, geometry.positions[p + 2] / 2.88)
    }
    vertices.uvs = uv
  }
  vertices.applyToMesh(mesh)
  mesh.material = material
  material.backFaceCulling = false
  mesh.isPickable = false
  meshes.set(id, mesh)
  profiles.set(id, signature)
}

function renderKey(element: LayoutElement) {
  return catalog.itemTypesById.get(element.itemTypeId)?.renderKey || element.itemTypeId
}

function patch(keep: Set<string>, id: string, x: number, y: number, z: number, width: number, depth: number, angle = 0, lit = false) {
  keep.add(id)
  const mesh = model(id, width, 1, depth, 'soft-patch')
  mesh.isPickable = false
  mesh.hasVertexAlpha = true
  mesh.position.set(x, y, z)
  mesh.rotation.y = angle
  const mat = materialFor(lit ? id : 'shade', lit ? '#FFCC59' : '#422C19')
  mat.disableLighting = true
  mat.emissiveColor = mat.diffuseColor
  mat.backFaceCulling = false
  mat.alpha = lit ? .46 : .31
  mesh.material = mat
  return mesh
}

function syncLevel(all: Set<string>, floor: FloorView, lift: number) {
  const keep = new Set<string>()
  const base = 'floor:' + floor.id
  keep.add(base)
  slab(base, floor.boundary, lift - 15, lift - .5, colors.floor)
  if (props.panorama) {
    const width = floor.boundary.map(p => p.xCm)
    const depth = floor.boundary.map(p => p.yCm)
    const w = Math.max(...width) - Math.min(...width)
    const d = Math.max(...depth) - Math.min(...depth)
    if (!stacked.value || floor.id === levels.value[0].floor.id) {
      patch(keep, 'shadow:' + floor.id, (Math.min(...width) + w * .51) / 100, (lift - 18) / 100,
        (Math.min(...depth) + d * .55) / 100, w * 1.6, d * 1.75)
    }
  }
  for (const room of floor.rooms) {
    const id = 'room:' + room.id
    keep.add(id)
    const { color, tile } = floorFinish(room)
    slab(id, room.vertices, lift - .5, lift + room.floorOffsetCm, color, tile)
  }
  const openings = [...floor.doorways, ...floor.windows]
  for (const wall of floor.walls) {
    const holes = openings.filter(entry => entry.wallId === wall.id)
    const angle = -wallAngleDeg(wall) * Math.PI / 180
    const blocks = wallPanels(wall, holes)
    const fullWalls = props.editor && placementItemId.value && placementTarget.value?.item.anchorType === 'wall'
    const normal = !fullWalls && (!props.editor || placementItemId.value) && cutaway.value && !stacked.value
      ? insideNormal(floor, wall) : null
    const highItem = cutaway.value && floor.items.some(item =>
      item.wallId === wall.id && elevationOf(item) + item.dimensions.heightCm / 2 > 92)
    const adjust: Array<(raised: boolean) => void> = []
    for (const [index, block] of blocks.entries()) {
      const id = 'wall:' + JSON.stringify([floor.id, wall.id, index])
      keep.add(id)
      const width = block.end - block.start
      const mesh = model(id, width, block.top - block.bottom, wall.thicknessCm)
      const center = pointOnWall(wall, (block.start + block.end) / 2)
      mesh.position.set(center.xCm / 100, 0, center.yCm / 100)
      mesh.rotation.y = angle
      mesh.material = materialFor('wall', colors.wall)
      mesh.metadata = { kind: 'wall', id: wall.id, floorId: floor.id }
      const capId = 'cap:' + id
      keep.add(capId)
      const cap = model(capId, width, 2.6, wall.thicknessCm + .5)
      cap.position.set(center.xCm / 100, 0, center.yCm / 100)
      cap.rotation.y = angle
      cap.isPickable = false
      const low = Math.max(block.bottom, 92)
      let backing: Mesh | undefined
      if (highItem && block.top > low) {
        const key = 'backing:' + id
        keep.add(key)
        backing = model(key, width, block.top - low, wall.thicknessCm)
        backing.position.set(center.xCm / 100, (lift + (block.top + low) / 2) / 100, center.yCm / 100)
        backing.rotation.y = angle
        const ghost = materialFor('backing', colors.wall)
        ghost.alpha = .25
        backing.material = ghost
        backing.isPickable = false
      }
      if (props.panorama && block.bottom === 0 && width > 2) {
        const key = 'trim:' + id
        keep.add(key)
        const trim = model(key, width, Math.min(block.top, 8), wall.thicknessCm + 2.4)
        trim.rotation.y = angle
        trim.position.set(center.xCm / 100, (lift + Math.min(4, block.top / 2)) / 100, center.yCm / 100)
        trim.isPickable = false
        trim.material = materialFor('trim', '#BEA58E')
      }
      adjust.push(raised => {
        const top = raised ? block.top : Math.min(block.top, 92)
        const visible = top > block.bottom
        mesh.setEnabled(visible)
        cap.setEnabled(visible)
        backing?.setEnabled(!raised)
        if (!visible) return
        mesh.scaling.y = (top - block.bottom) / 100
        mesh.position.y = (lift + (top + block.bottom) / 2) / 100
        cap.position.y = (lift + top - 1.2) / 100
        cap.material = raised ? materialFor('cap', '#F4EADC') : materialFor('cap-cut', '#AC9380')
      })
    }
    let previous: boolean | undefined
    wallViews.push((x, z) => {
      const raised = (props.editor && !placementItemId.value) || fullWalls || !cutaway.value
        || (!!normal && !overhead.value && normal.x * x + normal.z * z > .08)
      if (raised === previous) return
      previous = raised
      for (const update of adjust) update(raised)
    })
    for (const opening of holes) {
      const id = opening.elementKind + ':' + opening.id
      keep.add(id)
      const center = pointOnWall(wall, opening.offsetCm)
      const mesh = model(id, opening.widthCm, opening.heightCm, wall.thicknessCm * 0.9, renderKey(opening))
      mesh.position.set(center.xCm / 100, (lift + opening.bottomCm + opening.heightCm / 2) / 100, center.yCm / 100)
      mesh.rotation.y = angle
      hinges.delete(mesh)
      if (opening.elementKind === 'doorway' && opening.deviceId) {
        const room = floor.rooms.find(room => room.id === opening.roomIds[0])
        const inside = { xCm: center.xCm + Math.sin(angle) * 2, yCm: center.yCm + Math.cos(angle) * 2 }
        const side = room && !polygonCoversPoint(room.vertices, inside) ? -1 : 1
        hinges.set(mesh, { x: mesh.position.x, z: mesh.position.z, angle, side })
      }
      mesh.metadata = { kind: opening.elementKind, id: opening.id, wallId: wall.id, floorId: floor.id }
    }
  }

  for (const item of floor.items) {
    const room = floor.rooms.find(candidate => candidate.id === item.roomId)
    const id = `item:${item.id}`
    keep.add(id)
    const mesh = model(id, item.dimensions.widthCm, item.dimensions.heightCm, item.dimensions.depthCm, renderKey(item))
    mesh.metadata = { kind: 'item', id: item.id }
    if (item.anchorType === 'wall') {
      const wall = floor.walls.find(candidate => candidate.id === item.wallId)
      if (!wall) {
        mesh.setEnabled(false)
        continue
      }
      mesh.setEnabled(true)
      const center = itemCenter(item, wall, room)
      mesh.position.set(center.xCm / 100, (lift + elevationOf(item, room)) / 100, center.yCm / 100)
      mesh.rotation.y = -wallAngleDeg(wall) * Math.PI / 180
    } else {
      mesh.setEnabled(true)
      const position = item.position as { xCm: number; yCm: number }
      mesh.position.set(position.xCm / 100, (lift + elevationOf(item, room)) / 100, position.yCm / 100)
      mesh.rotation.y = -item.rotationDeg * Math.PI / 180
    }
    const floorY = (lift + (room?.floorOffsetCm ?? 0) + .4) / 100
    if (item.anchorType === 'floor') {
      patch(keep, 'contact:' + item.id, mesh.position.x + .04, floorY, mesh.position.z + .045,
        item.dimensions.widthCm * 1.63, item.dimensions.depthCm * 1.68, mesh.rotation.y)
    }
    if (item.deviceId && renderKey(item) === 'builtin.lamp') {
      patch(keep, 'light:' + item.id, mesh.position.x, floorY + .004, mesh.position.z, 145, 145, 0, true)
    }
  }
  for (const id of keep) {
    all.add(id)
    const mesh = meshes.get(id)
    if (mesh) meshLift.set(mesh, lift)
  }
}

function syncScene(): void {
  if (!scene) return
  wallViews.length = 0
  const keep = new Set<string>()
  for (const { floor, lift } of levels.value) syncLevel(keep, floor, lift)
  // robot- 前缀的充电座与轨迹网格由机器人状态维护，不随布局重建销毁；没有机器人图层时一并清掉。
  for (const id of [...meshes.keys()]) {
    if (keep.has(id)) continue
    if (id.startsWith('robot-') && robotLayer.value) continue
    disposeMesh(id)
    if (id.startsWith('robot-')) robotExtras.delete(id.slice(id.indexOf(':') + 1))
  }

  parts.clear()
  for (const mesh of meshes.values()) {
    const meta = mesh.metadata as Selection | undefined
    if (!meta || meta.kind === 'wall') continue
    const key = meta.kind + ':' + meta.id
    if (!parts.has(key)) parts.set(key, [])
    parts.get(key)!.push(mesh)
  }
  updateVisibility()
  updateCutaway()
  applyDeviceStates()
  applySelection()
  // 机器人是附加图层：即使它出错，也不能挡住房间的选择高亮与渲染循环。
  try {
    applyRobotStates()
  } catch {
    reproject = true
  }
}

function applyDeviceStates(): void {
  reproject = true
  const used = new Set<string>()
  for (const element of elements.value) {
    const mesh = meshes.get(element.elementKind + ':' + element.id)
    if (!mesh) continue
    const state = element.deviceId ? devices.value[element.deviceId] : undefined
    const hinge = hinges.get(mesh)
    if (hinge) {
      const door = doorPose(hinge.x, hinge.z, mesh.scaling.x, hinge.angle, hinge.side, state?.values.open === true)
      mesh.position.x = door.x
      mesh.position.z = door.z
      mesh.rotation.y = door.angle
      mesh.computeWorldMatrix(true)
    }
    const profile = renderKey(element)
    if (profile === 'builtin.curtain' || profile === 'builtin.motorized-window') {
      const opening = Number(state?.values.opening) || 0
      if ((openingPositions.get(mesh) ?? 0) !== opening) {
        // 保持原网格与命中绑定，只在确认值变化时替换局部几何，不为每种开度缓存模型。
        modelData(profile, opening).applyToMesh(mesh)
        openingPositions.set(mesh, opening)
      }
    }
    const fields = catalog.itemTypesById.get(element.itemTypeId)?.configSchema.properties
    const colorField = fields?.find(p => p.type === 'color' && p.key === 'color') ?? fields?.find(p => p.type === 'color')
    const { key, color, glow } = surface(element, state, colorField?.key)
    meshes.get('light:' + element.id)?.setEnabled(glow > 0)
    used.add(key)
    const material = materialFor(key, color)
    material.diffuseColor = Color3.FromHexString(color)
    const pool = meshes.get('light:' + element.id)?.material as StandardMaterial | undefined
    if (pool) {
      pool.emissiveColor = material.diffuseColor
      pool.alpha = glow * .78
    }
    material.emissiveColor = material.diffuseColor.scale(glow)
    mesh.material = material
  }
  for (const [key, material] of materials) {
    if ((key.startsWith('device:') || key.startsWith('static:')) && !used.has(key)) {
      material.dispose()
      materials.delete(key)
    }
  }
}

// 机器人实时位置：布局里的机器人模型跟随服务端位姿移动，充电座留在原位，轨迹按需重建。
const robotExtras = new Map<string, { trail?: Mesh; count: number; at: number }>()
const TRAIL_REBUILD_MS = 500
const TRAIL_WIDTH = .07
// 本体在全景里只有十来个像素，加一圈按状态着色的光环：清扫绿、暂停灰、回充琥珀、充电蓝、不可达红；待机不显示。
const HALO_COLOR: Record<RobotStatus, string> = {
  idle: '', cleaning: '#3E8E63', paused: '#8A94A3', returning: '#B7791F', charging: '#2F6FB0', unreachable: '#C2503F',
}

function applyRobotStates(): void {
  if (!scene || !robotLayer.value) return
  const now = performance.now()
  const seen = new Set<string>()
  for (const robot of Object.values(robotStore.states)) {
    const level = levels.value.find(entry => entry.floor.id === robot.floorId)
    if (!level) continue
    seen.add(robot.deviceId)
    const lift = level.lift
    const mesh = meshes.get('item:' + robot.itemId)
    if (mesh) {
      mesh.position.x = robot.xCm / 100
      mesh.position.z = robot.yCm / 100
      mesh.rotation.y = -robot.headingDeg * Math.PI / 180
      mesh.computeWorldMatrix(true)
      const contact = meshes.get('contact:' + robot.itemId)
      if (contact) {
        contact.position.x = mesh.position.x + .04
        contact.position.z = mesh.position.z + .045
      }
      const haloId = 'robot-halo:' + robot.deviceId
      let halo = meshes.get(haloId)
      if (!halo) {
        halo = CreateTorus(haloId, { diameter: .62, thickness: .07, tessellation: 48 }, scene)
        halo.rotation.x = Math.PI / 2
        halo.isPickable = false
        meshLift.set(halo, lift)
        meshes.set(haloId, halo)
      }
      halo.setEnabled(robot.status !== 'idle')
      halo.position.set(mesh.position.x, (lift + 1) / 100, mesh.position.z)
      if (HALO_COLOR[robot.status]) halo.material = materialFor('robot-halo:' + robot.status, HALO_COLOR[robot.status])
    }
    if (robot.dockXCm != null && robot.dockYCm != null) {
      const id = 'robot-dock:' + robot.deviceId
      let dock = meshes.get(id)
      if (!dock) {
        dock = CreateCylinder(id, { diameter: .36, height: .025, tessellation: 24 }, scene)
        dock.material = materialFor('robot-dock', '#8C7B6B')
        dock.isPickable = false
        meshLift.set(dock, lift)
        meshes.set(id, dock)
      }
      dock.position.set(robot.dockXCm / 100, (lift + .4) / 100 + .0125, robot.dockYCm / 100)
    }
    const record = robotExtras.get(robot.deviceId) ?? { count: -1, at: 0 }
    const id = 'robot-trail:' + robot.deviceId
    // 任务收尾会把轨迹一次清空，而收尾后机器人空闲、不再有状态更新：这次清空若落在节流窗口里被跳过，就永远不会重放，
    // 轨迹带会一直留到下一次任务。所以轨迹已空时直接释放，不参与节流；只在网格还在时做一次，空闲后的每次同步都不会再碰它。
    if (!robot.trail.length && record.trail) {
      disposeMesh(id)
      record.trail = undefined
      record.count = 0
    }
    if (robot.trail.length !== record.count && now - record.at >= TRAIL_REBUILD_MS) {
      disposeMesh(id)
      record.trail = undefined
      if (robot.trail.length > 1) {
        // 贴地带状网格而不是线图元：线图元在部分 WebGL 环境里不画，一条像素宽在全景里也看不清。
        const ribbon = new Mesh(id, scene)
        const vertices = new VertexData()
        Object.assign(vertices, trailRibbon(robot.trail, TRAIL_WIDTH, (lift + 1.2) / 100))
        vertices.applyToMesh(ribbon)
        ribbon.material = materialFor('robot-trail', '#347557')
        ribbon.material.backFaceCulling = true
        ribbon.isPickable = false
        meshLift.set(ribbon, lift)
        meshes.set(id, ribbon)
        record.trail = ribbon
      }
      record.count = robot.trail.length
      record.at = now
    }
    robotExtras.set(robot.deviceId, record)
  }
  for (const id of [...meshes.keys()]) {
    if (!id.startsWith('robot-')) continue
    if (!seen.has(id.slice(id.indexOf(':') + 1))) {
      disposeMesh(id)
      robotExtras.delete(id.slice(id.indexOf(':') + 1))
    }
  }
  reproject = true
  wake()
}

let hovered: Selection | undefined
function hover(target?: Selection) {
  if (hovered?.id === target?.id && hovered?.kind === target?.kind) return
  hovered = target
  if (canvas.value) canvas.value.style.cursor = target ? 'pointer' : ''
  applySelection()
}

function applySelection(): void {
  wake()
  for (const mesh of meshes.values()) {
    const target = mesh.metadata as Selection | undefined
    const selected = !!target && selection.value?.kind === target.kind && selection.value.id === target.id
    const pointed = !!target && hovered?.kind === target.kind && hovered.id === target.id
    mesh.renderOutline = selected || pointed
    if (!mesh.renderOutline) continue
    mesh.outlineColor = Color3.FromHexString(selected ? colors.selected : '#D6964B')
    mesh.outlineWidth = selected ? .04 : .025
  }
}

function scheduleRebuild(): void {
  if (rebuildTimer) window.clearTimeout(rebuildTimer)
  rebuildTimer = window.setTimeout(() => {
    rebuildTimer = undefined
    syncScene()
  }, 80)
}

watch(levels, scheduleRebuild, { deep: true })
watch(selection, value => {
  if (editorPick.value?.id !== value?.id || editorPick.value?.kind !== value?.kind) editorPick.value = null
  if (props.editor && placementItemId.value && value?.kind !== 'item') endPlacement(false)
  applySelection()
})
function syncArmedType() {
  if (!props.editor) return
  const type = props.armedType
  if (type && levels.value[0]) {
    if (placementItemId.value && placementTarget.value?.item.itemTypeId === type.id) return
    endPlacement(false, false)
    let lastError = ''
    for (const target of armedCandidates(type, levels.value[0].floor)) {
      const { value: created, error } = layoutStore.addItem(type, target)
      if (created) { beginPlacement(created.id, created); return }
      lastError = error || lastError
    }
    layoutStore.error = lastError || '当前没有可放置该模板的位置'
    endPlacement(false)
  } else if (!type && placementItemId.value) {
    cancelPlacement()
  }
}
watch([() => props.armedType, () => levels.value[0]?.floor.id], syncArmedType, { immediate: true })
watch(() => props.editor, value => { if (!value) endPlacement(false, false) })
watch(placementItemId, () => { if (scene) syncScene(); updateCutaway(); wake() })
watch(cutaway, () => { syncScene(); setView(overhead.value) })
watch(() => catalog.itemTypes, scheduleRebuild)
watch(() => props.quiet, () => hover())
watch([showTags, showLevels, mobile], () => { reproject = true })
watch(stacked, () => { annotationChoice.value = undefined })
watch(footprintKey, () => {
  tags.value = []
  floorTags.value = []
  syncScene()
  setView(stacked.value ? false : overhead.value)
})
watch(unavailable, value => { if (value) emit('unavailable') })
watch(devices, applyDeviceStates, { deep: true })
watch(() => robotStore.states, applyRobotStates, { deep: true })

onMounted(() => {
  if (!canvas.value) return
  if (robotLayer.value) {
    robotStore.subscribe()
    void robotStore.load()
  }
  window.addEventListener('keydown', dismiss)
  document.addEventListener('visibilitychange', wake)
  try {
    const element = canvas.value
    // 小屏提高模型边缘的清晰度，限制高像素比手机的绘制开销。
    const renderer = new Engine(element, true, {
      alpha: true, stencil: true, adaptToDeviceRatio: true, limitDeviceRatio: 1.5,
    })
    engine = renderer
    const current = new Scene(renderer)
    scene = current
    // 右手系俯视下 +X 向右、+Z 向下，与平面坐标及顺时针旋转一致。
    current.useRightHandedSystem = true
    current.doNotHandleCursors = true
    current.pointerMovePredicate = mesh => mesh.isPickable && mesh.isVisible && mesh.isEnabled() && !!mesh.metadata
    current.clearColor = props.panorama ? new Color4(0, 0, 0, 0) : Color4.FromHexString(colors.canvas)
    camera = new ArcRotateCamera('orbit', Math.PI / 4, Math.PI / 3.2, 12, Vector3.Zero(), current)
    camera.attachControl(element, true)
    camera.useNaturalPinchZoom = true
    camera.onAfterCheckInputsObservable.add(() => { if (camera) framing.update(camera, element.clientHeight) })
    setView(false)
    camera.onViewMatrixChangedObservable.add(() => { wake(); fitProjection(); updateCutaway(); reproject = true })
    current.onAfterRenderObservable.add(projectTags)
    const daylight = new HemisphericLight('daylight', new Vector3(-.38, 1, .21), current)
    daylight.intensity = 0.99
    daylight.groundColor = new Color3(.38, .35, .33)

    syncScene()
    syncArmedType()

    // 引擎会把短时间内的两次点选归为双击。独立跟踪每次按下与抬起，旋转和捏合不改变选中项。
    let start: { id: number; x: number; y: number } | null = null
    current.onPointerObservable.add(pointerInfo => {
      const event = pointerInfo.event
      if (pointerInfo.type === PointerEventTypes.POINTERWHEEL) wake()
      if (!(event instanceof PointerEvent)) return
      if (event.buttons || pointerInfo.type === PointerEventTypes.POINTERDOWN) wake()
      if (props.editor && placementItemId.value) {
        if (pointerInfo.type === PointerEventTypes.POINTERDOWN) {
          if (event.button === 2) { cancelPlacement(); return }
          if (event.button === 0) {
            start = event.isPrimary ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null
            applyPlacement(event)
          } else start = null
          return
        }
        if (pointerInfo.type === PointerEventTypes.POINTERMOVE) {
          applyPlacement(event)
          return
        }
        if (pointerInfo.type === PointerEventTypes.POINTERUP) {
          if (!start || start.id !== event.pointerId) return
          const dragged = Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5
          start = null
          if (dragged || event.type === 'pointercancel') return
          applyPlacement(event, true)
          return
        }
        return
      }
      if (pointerInfo.type === PointerEventTypes.POINTERMOVE && !event.buttons && event.pointerType === 'mouse') {
        if (!props.quiet && !props.preview) {
          const target = pointerInfo.pickInfo?.pickedMesh?.metadata as Selection | undefined
          hover(target?.kind === 'wall' ? undefined : target)
        }
        return
      }
      if (pointerInfo.type === PointerEventTypes.POINTERDOWN) {
        hover()
        if (props.editor && event.button === 2) { emit('cancel-placement'); return }
        // 第二指接管时废弃第一指的点选，即使第一指已开始旋转。
        start = event.isPrimary && event.button === 0
          ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null
        return
      }
      if (!start || start.id !== event.pointerId) return
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) {
        start = null
        return
      }
      if (pointerInfo.type !== PointerEventTypes.POINTERUP) return
      start = null
      if (event.type === 'pointercancel') return
      const pick = current.pick(current.pointerX, current.pointerY)
      let target = pick?.pickedMesh?.metadata as (Selection & { floorId?: string }) | undefined
      if (target?.kind === 'wall') {
        // 俯视时射线先穿过门楣或窗上墙体，只补查本段墙上的开口。
        const wallId = target.id
        const floorId = target.floorId
        const opening = current.pick(current.pointerX, current.pointerY,
          mesh => mesh.isVisible && mesh.isEnabled() && mesh.metadata?.wallId === wallId && mesh.metadata?.floorId === floorId)
        target = opening?.pickedMesh?.metadata ?? target
      }
      pickElement(target)
    })

    let aspect = element.clientWidth / (element.clientHeight || 1)
    resizeObserver = new ResizeObserver(() => {
      renderer.resize()
      const next = element.clientWidth / (element.clientHeight || 1)
      if (Math.abs(next - aspect) > .03) setView(overhead.value)
      aspect = next
      fitProjection()
      reproject = true
    })
    resizeObserver.observe(element)
    renderer.runRenderLoop(() => {
      if (document.hidden || unavailable.value) return
      if (cadence.shouldDraw(performance.now(), mobile.value || touchScreen.value, reproject)) current.render()
    })
  } catch {
    unavailable.value = true
  }
})

onUnmounted(() => {
  window.removeEventListener('keydown', dismiss)
  document.removeEventListener('visibilitychange', wake)
  endPlacement(false)
  ghostMesh?.dispose()
  ghostMaterial?.dispose()
  parts.clear()
  resizeObserver?.disconnect()
  if (rebuildTimer) window.clearTimeout(rebuildTimer)
  for (const material of materials.values()) material.dispose()
  materials.clear()
  for (const texture of textures.values()) texture.dispose()
  textures.clear()
  wallViews.length = 0
  meshes.clear()
  profiles.clear()
  models.clear()
  scene?.dispose()
  engine?.dispose()
})
</script>

<template>
  <div :class="['plan-3d', { 'plan-3d--panorama': panorama, 'plan-3d--active': !!active }]">
    <canvas ref="canvas" @keydown="wake" @pointerleave="hover()" @contextmenu.prevent="props.editor && cancelPlacement()" tabindex="0" aria-label="户型三维视图"></canvas>
    <RobotOverheadLayer v-if="robotLayer && overhead && !quiet && !preview && robotView.width" :view-box="robotView" :units-per-px="robotView.unitsPerPx"
      :floor-id="robotFloorId" :zone-active="!!zoneActive" :pending-zone="pendingZone ?? null"
      :pending-zones="pendingZones ?? null" :pending-room-ids="pendingRoomIds ?? null"
      @zone-drawn="zone => emit('zoneDrawn', zone)"
      @room-picked="id => emit('roomPicked', id)" />
    <div v-if="unavailable" class="plan-3d__fallback">
      <slot name="fallback"><p>三维视图暂时不可用，仍可切回二维视图。</p></slot>
    </div>
    <template v-else>
      <div v-if="panorama && !quiet" id="camera-tools" class="plan-3d__rail" role="group" aria-label="全景视角">
        <AppButton size="icon" variant="ghost" title="还原视角" aria-label="还原视角" @click="setView(false)"><AppIcon name="reset" /></AppButton>
        <AppButton v-if="!stacked" size="icon" variant="ghost" :title="overhead ? '立体视角' : '俯视'"
          :aria-label="overhead ? '立体视角' : '俯视'" :aria-pressed="overhead" @click="setView(!overhead)">
          <AppIcon :name="overhead ? 'box' : 'top'" />
        </AppButton>
        <AppButton v-else size="icon" variant="ghost" :title="apart ? '合拢楼层' : '分开展示'"
          :aria-label="apart ? '合拢楼层' : '分开展示'" :aria-pressed="apart" @click="apart = !apart">
          <AppIcon name="layers" />
        </AppButton>
        <AppButton size="icon" variant="ghost" :title="cutaway ? '完整墙体' : '低墙预览'" :aria-pressed="!cutaway"
          :aria-label="cutaway ? '完整墙体' : '低墙预览'" @click="cutaway = !cutaway"><AppIcon name="wall" /></AppButton>
        <AppButton v-if="!preview && !editor" size="icon" variant="ghost" :title="annotations ? '隐藏标注' : '显示标注'"
          :aria-label="annotations ? '隐藏标注' : '显示标注'" :aria-pressed="annotations" @click="annotations = !annotations">
          <AppIcon name="pin" />
        </AppButton>
        <span aria-hidden="true"></span>
        <AppButton size="icon" variant="ghost" aria-label="放大" title="放大" @click="zoomBy(.81)"><AppIcon name="plus" /></AppButton>
        <AppButton size="icon" variant="ghost" aria-label="缩小" title="缩小" @click="zoomBy(1/.81)"><AppIcon name="minus" /></AppButton>
      </div>
      <div v-else-if="!panorama" class="plan-3d__tools">
        <AppButton size="sm" @click="setView(!overhead)">{{ overhead ? '立体视角' : '俯视' }}</AppButton>
        <AppButton v-if="!editor" size="sm" :aria-pressed="!cutaway" @click="cutaway = !cutaway">
          {{ cutaway ? '完整墙体' : '低墙预览' }}
        </AppButton>
        <AppButton v-if="!editor" size="sm" :aria-pressed="annotations" @click="annotations = !annotations">
          {{ annotations ? '隐藏标注' : '设备标注' }}
        </AppButton>
      </div>
      <template v-if="showLevels">
        <button v-for="level in floorTags" :key="level.id" type="button" class="plan-3d__level" :title="level.name" :aria-label="'转到' + level.name"
          :style="{ left: level.x + 'px', top: level.y + 'px' }" @click="emit('floor', level.id)">{{ level.name }}</button>
      </template>
      <template v-if="showTags && !(mobile && anchor)">
        <svg class="plan-3d__leaders" aria-hidden="true">
          <line v-for="tag in tags" :key="tag.element.id" :x1="tag.anchorX" :y1="tag.anchorY" :x2="tag.x" :y2="tag.y" />
        </svg>
        <button v-for="tag in tags" :key="tag.element.id" type="button" class="plan-3d__tag"
          :class="{ 'plan-3d__tag--muted': !!anchor, 'plan-3d__tag--pin': dense, 'plan-3d__tag--on': tag.element.deviceId && devices[tag.element.deviceId]?.values.power }"
          :style="{ left: tag.x + 'px', top: tag.y + 'px' }"
          :title="tag.label" :aria-label="tag.label" @click="pickElement(selectionFor(tag.element))">
          <AppIcon :name="iconFor(tag.element)" :size="16" />
          <span>{{ tag.label }}</span>
        </button>
      </template>
      <SceneControls v-if="!editor && active && anchor" :key="active.item.id" :anchor="anchor" :element="active.item"
        :icon="iconFor(active.item)" :location="active.location" :panorama="!!panorama" :has-floors="!!hasFloors"
        :focused="!!framing.previous.value" @focus="focusDevice" @close="closeControl" @details="onDetails?.(active.item.id)" />
      <p v-if="editor && placementItemId" class="plan-3d__placement" :class="{ 'plan-3d__placement--invalid': !!placementIssue }">
        {{ placementIssue || (placementTarget?.item.anchorType === 'wall'
          ? '移动鼠标沿墙左右移动 · 按住 Ctrl 仅上下移动 · 左键放置 · 右键取消'
          : '移动鼠标预吸附 · 左键放置 · 右键取消') }}
      </p>
      <p v-else-if="!panorama && !active" class="plan-3d__label">{{ overhead ? '俯视' : '拖动旋转视角' }} · 滚轮缩放 · 点选物品与门窗</p>
    </template>
  </div>
</template>

<style scoped lang="scss" src="./Plan3D.scss"></style>
