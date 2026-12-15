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
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import { modelData } from './models'
import { slabGeometry, placeTags } from '@/utils/planProjection'
import { useCatalogStore } from '@/stores/catalog'
import { Scene } from '@babylonjs/core/scene'
import '@babylonjs/core/Culling/ray'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import { deviceSummary } from '@/utils/deviceDisplay'
import { useDeviceStore } from '@/stores/devices'
import AppIcon from '@/components/ui/AppIcon/AppIcon.vue'
import { insideNormal, levelsOf, sceneFrame, selectionFor } from '@/utils/panorama'
import { floorFinish, floorTexture, softPatch } from './materials'
// 先注册 WebGL 着色器，避免首帧并发创建材质时误向 SPA 地址请求 .fx 文件。
import '@babylonjs/core/Shaders/default.vertex'
import '@babylonjs/core/Shaders/default.fragment'
import '@babylonjs/core/Shaders/outline.vertex'
import '@babylonjs/core/Shaders/outline.fragment'
import '@babylonjs/core/Rendering/outlineRenderer'
import { surface, wallPanels } from '@/utils/sceneGeometry'
import type { Item, Room, Selection, LayoutElement, Point, FloorView, Opening, Wall } from '@/types/layout'
import { adjacentRoomIds, clampValue, pointOnWall, rotatePoint, wallAngleDeg, itemCenter } from '@/utils/geometry'

const colors = {
  canvas: '#F4F1EBFF',
  floor: '#D7C6B4',
  wall: '#E1D3C3',
  selected: '#A74424',
}

const props = defineProps<{
  floors: FloorView[]
  selection?: Selection | null
  panorama?: boolean
  quiet?: boolean
  preview?: boolean
}>()
const emit = defineEmits<{ pick: [target: Selection | null]; floor: [id: string]; unavailable: [] }>()
const apart = ref(false)
const levels = computed(() => levelsOf(props.floors, apart.value))
const elements = computed(() => levels.value.flatMap(entry => entry.elements))
const stacked = computed(() => levels.value.length > 1)
const footprintKey = computed(() => JSON.stringify(levels.value.map(({ floor, lift }) =>
  [floor.id, floor.boundary, lift, floor.heightCm])))
const selection = computed(() => props.selection)
const deviceStore = useDeviceStore()
const catalog = useCatalogStore()
const { devices } = storeToRefs(deviceStore)

const canvas = ref<HTMLCanvasElement | null>(null)
const unavailable = ref(false)
const annotations = ref(!!props.panorama && !props.preview && props.floors.length === 1)
const showLevels = computed(() => stacked.value && !props.quiet && !props.preview)
const floorTags = ref<{ id: string; name: string; x: number; y: number }[]>([])
const textures = new Map<boolean, ReturnType<typeof floorTexture>>()
const showTags = computed(() => annotations.value && !props.quiet && !props.preview)
const overhead = ref(false)
type DeviceTag = { element: LayoutElement; x: number; y: number; color: string; label: string }
const tags = ref<Array<DeviceTag & { anchorX: number; anchorY: number }>>([])
const dense = computed(() => !!props.panorama &&
  (stacked.value || elements.value.filter(element => element.deviceId).length > 3))
// 户型页默认显示真实墙高，矮墙才看得出来；“低墙预览”按需开启。全景需要看进室内，默认剖切。
const cutaway = ref(!!props.panorama)
const models = new Map<string, VertexData>()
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
// 门窗闭合时的位置与铰链端，开门/开窗时按设备状态绕铰链转动。
interface OpeningPose {
  center: Point
  hinge: Point
  angle: number
  hingeStart: boolean
  side: number
}
const openingPoses = new Map<string, OpeningPose>()
// 推拉窗的两扇与轨道深度，开窗时活动扇沿墙平移盖过固定扇。
interface WindowPose {
  center: Point
  angle: number
  width: number
  track: number
  y: number
}
const windowPoses = new Map<string, WindowPose>()

function placeSash(mesh: Mesh, center: Point, angleDeg: number, along: number, across: number, y: number) {
  const radians = angleDeg * Math.PI / 180
  const ux = Math.cos(radians)
  const uy = Math.sin(radians)
  mesh.position.set(
    (center.xCm + ux * along - uy * across) / 100,
    y,
    (center.yCm + uy * along + ux * across) / 100,
  )
  mesh.rotation.y = -radians
}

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
  camera.radius = Math.max(camera.lowerRadiusLimit ?? 1, Math.min(camera.upperRadiusLimit ?? Infinity, camera.radius * scale))
  fitProjection()
  reproject = true
}

function pickElement(target?: Selection | null) {
  if (props.preview) return
  if (!props.panorama) { emit('pick', target ?? null); return }
  const element = elements.value.find(item => item.id === target?.id && item.elementKind === target.kind)
  emit('pick', element ? selectionFor(element) : null)
}

function projectTags() {
  if (!scene || !camera || !reproject || (!showTags.value && !showLevels.value) || !canvas.value) return
  reproject = false
  const viewport = camera.viewport.toGlobal(canvas.value.clientWidth, canvas.value.clientHeight)
  const matrix = scene.getTransformMatrix()
  const project = (v: Vector3) => Vector3.Project(v, Matrix.IdentityReadOnly, matrix, viewport)
  const next: DeviceTag[] = []
  const floors: typeof floorTags.value = []
  for (const { floor, lift, elements: group } of levels.value) {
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
    if (!showTags.value) continue
    for (const element of group) {
      const mesh = meshes.get(element.elementKind + ':' + element.id)
      if (!mesh?.isEnabled() || !element.deviceId || !mesh.material) continue
      const point = project(mesh.position)
      if (point.z < 0 || point.z > 1 || point.x < 0 || point.y < 0 || point.x > viewport.width || point.y > viewport.height) continue
      const color = (mesh.material as StandardMaterial).diffuseColor.toHexString()
      const state = deviceSummary(devices.value[element.deviceId])
      const label = (stacked.value ? floor.name + ' · ' : '') + element.name + ' · ' + state
      next.push({ element, x: point.x, y: point.y, color, label })
    }
  }
  floorTags.value = floors
  tags.value = placeTags(next, viewport.width, viewport.height, dense.value)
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
  meshes.get(id)?.dispose()
  meshes.delete(id)
  profiles.delete(id)
}

/** 门窗以哪一端为铰链、朝墙的哪一侧打开，闭合时回到墙洞中央。 */
function openingPose(opening: Opening, wall: Wall, floor: FloorView): OpeningPose {
  const half = opening.widthCm / 2
  const hingeStart = opening.elementKind === 'doorway'
    ? (opening.swing?.hinge ?? 'start') === 'start'
    : true
  const sides = adjacentRoomIds(floor.rooms, wall, opening.offsetCm, opening.widthCm)
  // 门按“开向房间”打开；窗户向外开，避开室内家具。
  const roomId = opening.elementKind === 'doorway'
    ? opening.swing?.roomId ?? opening.roomIds[1] ?? null
    : opening.roomId ?? null
  let side = roomId && roomId === sides.negative ? -1 : 1
  if (opening.elementKind === 'window') side = -side
  return {
    center: pointOnWall(wall, opening.offsetCm),
    hinge: pointOnWall(wall, opening.offsetCm + (hingeStart ? -half : half)),
    angle: wallAngleDeg(wall),
    hingeStart,
    side,
  }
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
  const mat = materialFor(lit ? 'pool' : 'shade', lit ? '#FFCC59' : '#422C19')
  mat.disableLighting = true
  mat.emissiveColor = mat.diffuseColor
  mat.backFaceCulling = false
  mat.alpha = lit ? .46 : .31
  mesh.material = mat
  return mesh
}

function syncLevel(keep: Set<string>, floor: FloorView, lift: number) {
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
    const normal = props.panorama && cutaway.value && !stacked.value ? insideNormal(floor, wall) : null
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
      const raised = !cutaway.value || (!!normal && !overhead.value && normal.x * x + normal.z * z > .08)
      if (raised === previous) return
      previous = raised
      for (const update of adjust) update(raised)
    })
    for (const opening of holes) {
      const id = opening.elementKind + ':' + opening.id
      if (opening.elementKind === 'window') {
        // 推拉窗：左扇固定，右扇开窗时沿墙向左平移盖过左扇。
        const spot = pointOnWall(wall, opening.offsetCm)
        const track = wall.thicknessCm * .23
        const angle = wallAngleDeg(wall)
        for (const side of ['a', 'b']) {
          const sashId = id + ':' + side
          keep.add(sashId)
          const sash = model(sashId, opening.widthCm / 2, opening.heightCm, wall.thicknessCm * .46, 'window-sash')
          sash.metadata = { kind: 'window', id: opening.id, wallId: wall.id, floorId: floor.id }
          placeSash(sash, spot, angle, side === 'a' ? -opening.widthCm / 4 : opening.widthCm / 4,
            side === 'a' ? -track : track, (lift + opening.bottomCm + opening.heightCm / 2) / 100)
        }
        windowPoses.set(id, {
          center: spot, angle, width: opening.widthCm, track,
          y: (lift + opening.bottomCm + opening.heightCm / 2) / 100,
        })
        continue
      }
      keep.add(id)
      const center = pointOnWall(wall, opening.offsetCm)
      // 开口与墙体同厚，略微加宽避免两个面重合产生缝隙或闪烁。
      const mesh = model(id, opening.widthCm, opening.heightCm, wall.thicknessCm + 0.4, renderKey(opening))
      mesh.position.set(center.xCm / 100, (lift + opening.bottomCm + opening.heightCm / 2) / 100, center.yCm / 100)
      mesh.rotation.y = angle
      mesh.metadata = { kind: opening.elementKind, id: opening.id, wallId: wall.id, floorId: floor.id }
      openingPoses.set(id, openingPose(opening, wall, floor))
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
}

function syncScene(): void {
  if (!scene) return
  wallViews.length = 0
  openingPoses.clear()
  const keep = new Set<string>()
  for (const { floor, lift } of levels.value) syncLevel(keep, floor, lift)
  for (const id of [...meshes.keys()]) {
    if (!keep.has(id)) disposeMesh(id)
  }

  updateCutaway()
  applyDeviceStates()
  applySelection()
}

function applyDeviceStates(): void {
  reproject = true
  const used = new Set<string>()
  for (const element of elements.value) {
    const state = element.deviceId ? devices.value[element.deviceId] : undefined
    const { key, color, glow } = surface(element, state)
    const isWindow = element.elementKind === 'window'
    const targets = (isWindow
      ? [meshes.get('window:' + element.id + ':a'), meshes.get('window:' + element.id + ':b')]
      : [meshes.get(element.elementKind + ':' + element.id)])
      .filter((entry): entry is Mesh => !!entry)
    if (!targets.length) continue
    meshes.get('light:' + element.id)?.setEnabled(glow > 0)
    used.add(key)
    const material = materialFor(key, color)
    material.diffuseColor = Color3.FromHexString(color)
    material.emissiveColor = material.diffuseColor.scale(glow)
    for (const mesh of targets) mesh.material = material
    const opening = state?.values.opening
    if (isWindow) {
      // 推拉窗：固定扇不动，活动扇按开合度向左滑过固定扇。
      const pose = windowPoses.get('window:' + element.id)
      if (!pose) continue
      const amount = clampValue(Number(opening ?? 0), 0, 100) / 100
      placeSash(targets[0], pose.center, pose.angle, -pose.width / 4, -pose.track, pose.y)
      placeSash(targets[1], pose.center, pose.angle, pose.width / 4 - pose.width / 2 * amount, pose.track, pose.y)
      continue
    }
    const mesh = targets[0]
    if (element.elementKind === 'item') {
      // 窗帘用横向收拢表示开合，其余物品按实际宽度还原。
      const widthCm = element.dimensions.widthCm
      mesh.scaling.x = element.itemTypeId === 'builtin.curtain' && typeof opening === 'number'
        ? widthCm / 100 * Math.max(.18, 1 - Math.min(100, Math.max(0, opening)) / 125)
        : widthCm / 100
    }
    const pose = openingPoses.get(element.elementKind + ':' + element.id)
    if (!pose) continue
    // 门按开关状态绕铰链转到开向一侧，关闭时回到墙洞中央。
    const amount = state?.values.open === true ? 72 : 0
    const delta = amount * (pose.hingeStart ? pose.side : -pose.side)
    const center = rotatePoint(pose.center, pose.hinge, delta)
    mesh.position.x = center.xCm / 100
    mesh.position.z = center.yCm / 100
    mesh.rotation.y = -(pose.angle + delta) * Math.PI / 180
  }
  for (const [key, material] of materials) {
    if ((key.startsWith('device:') || key.startsWith('static:')) && !used.has(key)) {
      material.dispose()
      materials.delete(key)
    }
  }
}

function applySelection(): void {
  for (const mesh of meshes.values()) {
    const target = mesh.metadata as Selection | undefined
    const selected = !!target && selection.value?.kind === target.kind && selection.value.id === target.id
    mesh.renderOutline = selected
    mesh.outlineColor = Color3.FromHexString(colors.selected)
    mesh.outlineWidth = 0.04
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
watch(selection, applySelection)
watch(cutaway, () => { syncScene(); setView(overhead.value) })
watch(() => catalog.itemTypes, scheduleRebuild)
watch([showTags, showLevels], () => { reproject = true })
watch(stacked, value => {
  if (props.panorama && !props.preview) annotations.value = !value
})
watch(footprintKey, () => {
  tags.value = []
  floorTags.value = []
  syncScene()
  setView(stacked.value ? false : overhead.value)
})
watch(unavailable, value => { if (value) emit('unavailable') })
watch(devices, applyDeviceStates, { deep: true })

onMounted(() => {
  if (!canvas.value) return
  try {
    const element = canvas.value
    const renderer = new Engine(element, true, { alpha: true, stencil: true })
    engine = renderer
    const current = new Scene(renderer)
    scene = current
    // 右手系俯视下 +X 向右、+Z 向下，与平面坐标及顺时针旋转一致。
    current.useRightHandedSystem = true
    current.clearColor = props.panorama ? new Color4(0, 0, 0, 0) : Color4.FromHexString(colors.canvas)
    camera = new ArcRotateCamera('orbit', Math.PI / 4, Math.PI / 3.2, 12, Vector3.Zero(), current)
    camera.attachControl(element, true)
    setView(false)
    camera.onViewMatrixChangedObservable.add(() => { fitProjection(); updateCutaway(); reproject = true })
    current.onAfterRenderObservable.add(projectTags)
    const daylight = new HemisphericLight('daylight', new Vector3(-.38, 1, .21), current)
    daylight.intensity = 0.99
    daylight.groundColor = new Color3(.38, .35, .33)

    syncScene()

    // 引擎会把短时间内的两次点选归为双击。独立跟踪每次按下与抬起，旋转和捏合不改变选中项。
    let start: { id: number; x: number; y: number } | null = null
    current.onPointerObservable.add(pointerInfo => {
      const event = pointerInfo.event
      if (!(event instanceof PointerEvent)) return
      if (pointerInfo.type === PointerEventTypes.POINTERDOWN) {
        start = !start && event.button === 0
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
      const pick = current.pick(current.pointerX, current.pointerY)
      let target = pick?.pickedMesh?.metadata as (Selection & { floorId?: string }) | undefined
      if (target?.kind === 'wall') {
        // 俯视时射线先穿过门楣或窗上墙体，只补查本段墙上的开口。
        const wallId = target.id
        const floorId = target.floorId
        const opening = current.pick(current.pointerX, current.pointerY,
          mesh => mesh.isEnabled() && mesh.metadata?.wallId === wallId && mesh.metadata?.floorId === floorId)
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
      if (!document.hidden && !unavailable.value) current.render()
    })
  } catch {
    unavailable.value = true
  }
})

onUnmounted(() => {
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
  <div :class="['plan-3d', { 'plan-3d--panorama': panorama }]">
    <canvas ref="canvas" aria-label="户型三维视图"></canvas>
    <div v-if="unavailable" class="plan-3d__fallback">
      <slot name="fallback"><p>三维视图暂时不可用，仍可切回二维视图。</p></slot>
    </div>
    <template v-else>
      <div v-if="panorama && !quiet" class="plan-3d__rail" role="group" aria-label="全景视角">
        <AppButton size="icon" variant="ghost" title="还原视角" aria-label="还原视角" @click="setView(false)"><AppIcon name="reset" /></AppButton>
        <AppButton v-if="!stacked" size="icon" variant="ghost" :title="overhead ? '立体视角' : '俯视'"
          :aria-label="overhead ? '立体视角' : '俯视'" :aria-pressed="overhead" @click="setView(!overhead)">
          <AppIcon :name="overhead ? 'box' : 'top'" />
        </AppButton>
        <AppButton v-else size="icon" variant="ghost" :title="apart ? '合拢楼层' : '分开展示'"
          :aria-label="apart ? '合拢楼层' : '分开展示'" :aria-pressed="apart" @click="apart = !apart">
          <AppIcon name="layers" />
        </AppButton>
        <AppButton size="icon" variant="ghost" :title="cutaway ? '低墙预览' : '完整墙体'" :aria-pressed="cutaway"
          :aria-label="cutaway ? '低墙预览' : '完整墙体'" @click="cutaway = !cutaway"><AppIcon name="wall" /></AppButton>
        <AppButton v-if="!preview" size="icon" variant="ghost" :title="annotations ? '隐藏标注' : '显示标注'"
          :aria-label="annotations ? '隐藏标注' : '显示标注'" :aria-pressed="annotations" @click="annotations = !annotations">
          <AppIcon name="pin" />
        </AppButton>
        <span aria-hidden="true"></span>
        <AppButton size="icon" variant="ghost" aria-label="放大" title="放大" @click="zoomBy(.81)"><AppIcon name="plus" /></AppButton>
        <AppButton size="icon" variant="ghost" aria-label="缩小" title="缩小" @click="zoomBy(1/.81)"><AppIcon name="minus" /></AppButton>
      </div>
      <div v-else-if="!panorama" class="plan-3d__tools">
        <AppButton v-if="stacked" size="sm" :aria-pressed="apart" @click="apart = !apart">
          {{ apart ? '拼接楼层' : '分开楼层' }}
        </AppButton>
        <AppButton size="sm" @click="setView(!overhead)">{{ overhead ? '立体视角' : '俯视' }}</AppButton>
        <AppButton size="sm" :aria-pressed="cutaway" @click="cutaway = !cutaway">
          {{ cutaway ? '低墙预览' : '完整墙体' }}
        </AppButton>
        <AppButton size="sm" :aria-pressed="annotations" @click="annotations = !annotations">
          {{ annotations ? '隐藏标注' : '设备标注' }}
        </AppButton>
      </div>
      <template v-if="showLevels">
        <button v-for="level in floorTags" :key="level.id" type="button" class="plan-3d__level" :title="level.name" :aria-label="'转到' + level.name"
          :style="{ left: level.x + 'px', top: level.y + 'px' }" @click="emit('floor', level.id)">{{ level.name }}</button>
      </template>
      <template v-if="showTags">
        <svg class="plan-3d__leaders" aria-hidden="true">
          <line v-for="tag in tags" :key="tag.element.id" :x1="tag.anchorX" :y1="tag.anchorY" :x2="tag.x" :y2="tag.y" />
        </svg>
        <button v-for="tag in tags" :key="tag.element.id" type="button" class="plan-3d__tag"
          :class="{ 'plan-3d__tag--selected': selection?.id === tag.element.id, 'plan-3d__tag--pin': dense }"
          :style="{ left: tag.x + 'px', top: tag.y + 'px' }"
          :title="tag.label" :aria-label="tag.label" @click="pickElement(selectionFor(tag.element))">
          <i :style="{ backgroundColor: tag.color }" aria-hidden="true"></i>
          <span>{{ tag.label }}</span>
        </button>
      </template>
      <p v-if="!panorama" class="plan-3d__label">{{ overhead ? '俯视' : '拖动旋转视角' }} · 滚轮缩放 · 点选物品与门窗</p>
    </template>
  </div>
</template>

<style scoped lang="scss" src="./Plan3D.scss"></style>
