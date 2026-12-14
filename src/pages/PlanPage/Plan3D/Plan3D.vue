<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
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
import { useLayoutStore } from '@/stores/layout'
// 先注册 WebGL 着色器，避免首帧并发创建材质时误向 SPA 地址请求 .fx 文件。
import '@babylonjs/core/Shaders/default.vertex'
import '@babylonjs/core/Shaders/default.fragment'
import '@babylonjs/core/Shaders/outline.vertex'
import '@babylonjs/core/Shaders/outline.fragment'
import '@babylonjs/core/Rendering/outlineRenderer'
import { surface, wallPanels } from '@/utils/sceneGeometry'
import type { Item, Room, Selection, LayoutElement, Point } from '@/types/layout'
import { pointOnWall, wallAngleDeg, itemCenter } from '@/utils/geometry'

const colors = {
  canvas: '#F4F1EBFF',
  floor: '#DAD0BE',
  wall: '#B6A591',
  selected: '#A74424',
}

const store = useLayoutStore()
const deviceStore = useDeviceStore()
const catalog = useCatalogStore()
const { rooms, walls, doorways, windows, items, boundary, selection } = storeToRefs(store)
const { devices } = storeToRefs(deviceStore)

const canvas = ref<HTMLCanvasElement | null>(null)
const unavailable = ref(false)
const annotations = ref(false)
const overhead = ref(false)
type DeviceTag = { element: LayoutElement; x: number; y: number; color: string; label: string }
const tags = ref<Array<DeviceTag & { anchorX: number; anchorY: number }>>([])
const cutaway = ref(true)
const models = new Map<string, VertexData>()
const profiles = new Map<string, string>()
let camera: ArcRotateCamera | undefined
let reproject = true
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
  const { minX, maxX, minY, maxY } = bounds()
  camera.setTarget(new Vector3((minX + maxX) / 200, 0.6, (minY + maxY) / 200))
  const aspect = (canvas.value?.clientWidth ?? 1) / (canvas.value?.clientHeight || 1)
  const width = (maxX - minX) / 100
  const depth = (maxY - minY) / 100
  const radius = top ? Math.max(width / aspect, depth) * 1.55 : Math.max(width, depth, width / aspect) * 1.65
  camera.lowerRadiusLimit = Math.min(2, radius * 0.4)
  camera.upperRadiusLimit = radius * 3
  camera.radius = radius
  camera.inertialAlphaOffset = camera.inertialBetaOffset = camera.inertialRadiusOffset = 0
  camera.alpha = top ? Math.PI / 2 : Math.PI / 3.1
  camera.beta = top ? 0.001 : 0.79
  camera.mode = top ? Camera.ORTHOGRAPHIC_CAMERA : Camera.PERSPECTIVE_CAMERA
  camera.lowerBetaLimit = top ? 0.001 : 0.08
  camera.upperBetaLimit = top ? 0.001 : Math.PI / 2.1
  camera.lowerAlphaLimit = camera.upperAlphaLimit = top ? Math.PI / 2 : null
  overhead.value = top
  fitProjection()
  reproject = true
}

function projectTags() {
  if (!scene || !camera || !reproject || !annotations.value || !canvas.value) return
  reproject = false
  const viewport = camera.viewport.toGlobal(canvas.value.clientWidth, canvas.value.clientHeight)
  const next: DeviceTag[] = []
  for (const element of [...items.value, ...doorways.value, ...windows.value]) {
    const mesh = meshes.get(element.elementKind + ':' + element.id)
    if (!mesh?.isEnabled() || !element.deviceId) continue
    const point = Vector3.Project(mesh.position, Matrix.IdentityReadOnly, scene.getTransformMatrix(), viewport)
    if (point.z < 0 || point.z > 1 || point.x < 0 || point.y < 0 || point.x > viewport.width || point.y > viewport.height) continue
    const color = (mesh.material as StandardMaterial).diffuseColor.toHexString()
    const label = element.name + ' · ' + deviceSummary(devices.value[element.deviceId])
    next.push({ element, x: point.x, y: point.y, color, label })
  }
  tags.value = placeTags(next, viewport.width, viewport.height)
}

function bounds() {
  const points = boundary.value.length >= 3
    ? boundary.value
    : [{ xCm: 0, yCm: 0 }, { xCm: 800, yCm: 0 }, { xCm: 800, yCm: 600 }, { xCm: 0, yCm: 600 }]
  const xs = points.map(point => point.xCm)
  const ys = points.map(point => point.yCm)
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) }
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

function roomFor(item: Item): Room | undefined {
  return rooms.value.find(room => room.id === item.roomId)
}

function elevationOf(item: Item): number {
  const room = roomFor(item)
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

function model(id: string, width: number, height: number, depth: number, key = 'wall'): Mesh {
  let mesh = meshes.get(id)
  if (!mesh || profiles.get(id) !== key) {
    disposeMesh(id)
    mesh = new Mesh(id, scene)
    const data = models.get(key) ?? modelData(key)
    models.set(key, data)
    data.applyToMesh(mesh)
    meshes.set(id, mesh)
    profiles.set(id, key)
  }
  mesh.scaling.set(width / 100, height / 100, depth / 100)
  return mesh
}

function slab(id: string, points: Point[], bottomCm: number, topCm: number, color: string) {
  const signature = JSON.stringify([points, bottomCm, topCm, color])
  if (profiles.get(id) === signature) return
  disposeMesh(id)
  if (points.length < 3) return
  const geometry = slabGeometry(points, bottomCm, topCm)
  if (!geometry.indices.length) return
  const mesh = new Mesh(id, scene)
  const vertices = new VertexData()
  Object.assign(vertices, geometry)
  vertices.applyToMesh(mesh)
  mesh.material = materialFor('slab:' + color, color)
  mesh.material.backFaceCulling = false
  mesh.isPickable = false
  meshes.set(id, mesh)
  profiles.set(id, signature)
}

function renderKey(element: LayoutElement) {
  return catalog.itemTypesById.get(element.itemTypeId)?.renderKey || element.itemTypeId
}

function syncScene(): void {
  if (!scene) return
  const keep = new Set<string>(['floor'])
  slab('floor', boundary.value, -8, -0.5, colors.floor)
  for (const room of rooms.value) {
    const id = 'room:' + room.id
    keep.add(id)
    slab(id, room.vertices, -0.5, room.floorOffsetCm, room.floorOffsetCm ? '#E8D8BF' : '#F0E9DC')
  }
  const openings = [...doorways.value, ...windows.value]
  for (const wall of walls.value) {
    const holes = openings.filter(entry => entry.wallId === wall.id)
    const angle = -wallAngleDeg(wall) * Math.PI / 180
    const blocks = wallPanels(wall, holes)
    for (const [index, block] of blocks.entries()) {
      const id = 'wall:' + wall.id + ':' + index
      keep.add(id)
      const top = cutaway.value ? Math.min(block.top, 92) : block.top
      if (top <= block.bottom) {
        disposeMesh(id)
        continue
      }
      const mesh = model(id, block.end - block.start, top - block.bottom, wall.thicknessCm)
      const center = pointOnWall(wall, (block.start + block.end) / 2)
      mesh.position.set(center.xCm / 100, (top + block.bottom) / 200, center.yCm / 100)
      mesh.rotation.y = angle
      mesh.material = materialFor('wall', colors.wall)
      mesh.metadata = { kind: 'wall', id: wall.id }
    }
    for (const opening of holes) {
      const id = opening.elementKind + ':' + opening.id
      keep.add(id)
      const center = pointOnWall(wall, opening.offsetCm)
      const mesh = model(id, opening.widthCm, opening.heightCm, wall.thicknessCm * 0.9, renderKey(opening))
      mesh.position.set(center.xCm / 100, (opening.bottomCm + opening.heightCm / 2) / 100, center.yCm / 100)
      mesh.rotation.y = angle
      mesh.metadata = { kind: opening.elementKind, id: opening.id, wallId: wall.id }
    }
  }

  for (const item of items.value) {
    const id = `item:${item.id}`
    keep.add(id)
    const mesh = model(id, item.dimensions.widthCm, item.dimensions.heightCm, item.dimensions.depthCm, renderKey(item))
    mesh.metadata = { kind: 'item', id: item.id }
    if (item.anchorType === 'wall') {
      const wall = item.wallId ? store.wallById(item.wallId) : null
      if (!wall) {
        mesh.setEnabled(false)
        continue
      }
      mesh.setEnabled(true)
      const center = itemCenter(item, wall, roomFor(item))
      mesh.position.set(center.xCm / 100, elevationOf(item) / 100, center.yCm / 100)
      mesh.rotation.y = -wallAngleDeg(wall) * Math.PI / 180
    } else {
      mesh.setEnabled(true)
      const position = item.position as { xCm: number; yCm: number }
      mesh.position.set(position.xCm / 100, elevationOf(item) / 100, position.yCm / 100)
      mesh.rotation.y = -item.rotationDeg * Math.PI / 180
    }
  }

  for (const id of [...meshes.keys()]) {
    if (!keep.has(id)) disposeMesh(id)
  }

  applyDeviceStates()
  applySelection()
}

function applyDeviceStates(): void {
  reproject = true
  const used = new Set<string>()
  for (const element of [...items.value, ...doorways.value, ...windows.value]) {
    const mesh = meshes.get(element.elementKind + ':' + element.id)
    if (!mesh) continue
    const state = element.deviceId ? devices.value[element.deviceId] : undefined
    const { key, color, glow } = surface(element, state)
    used.add(key)
    const material = materialFor(key, color)
    material.diffuseColor = Color3.FromHexString(color)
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

watch([rooms, walls, doorways, windows, items, boundary], scheduleRebuild, { deep: true })
watch(selection, applySelection)
watch(cutaway, syncScene)
watch(() => catalog.itemTypes, scheduleRebuild)
watch(annotations, () => { reproject = true })
watch(() => store.floor?.id, () => setView(overhead.value))
watch(devices, applyDeviceStates, { deep: true })

onMounted(() => {
  if (!canvas.value) return
  try {
    const element = canvas.value
    const renderer = new Engine(element, true)
    engine = renderer
    const current = new Scene(renderer)
    scene = current
    // 右手系俯视下 +X 向右、+Z 向下，与平面坐标及顺时针旋转一致。
    current.useRightHandedSystem = true
    current.clearColor = Color4.FromHexString(colors.canvas)

    const { minX, minY, maxX, maxY } = bounds()
    const center = new Vector3((minX + maxX) / 200, 0.6, (minY + maxY) / 200)
    const radius = Math.max((maxX - minX) / 100, (maxY - minY) / 100) * 1.7
    camera = new ArcRotateCamera('orbit', Math.PI / 4, Math.PI / 3.2, radius, center, current)
    camera.attachControl(element, true)
    setView(false)
    camera.onViewMatrixChangedObservable.add(() => { fitProjection(); reproject = true })
    current.onAfterRenderObservable.add(projectTags)
    const daylight = new HemisphericLight('daylight', new Vector3(0.28, 1, -0.35), current)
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
      let target = pick?.pickedMesh?.metadata as Selection | undefined
      if (target?.kind === 'wall') {
        // 俯视时射线先穿过门楣或窗上墙体，只补查本段墙上的开口。
        const wallId = target.id
        const opening = current.pick(current.pointerX, current.pointerY,
          mesh => mesh.isEnabled() && mesh.metadata?.wallId === wallId)
        target = opening?.pickedMesh?.metadata ?? target
      }
      if (target) store.select(target.kind, target.id)
      else store.clearSelection()
    })

    resizeObserver = new ResizeObserver(() => {
      renderer.resize()
      fitProjection()
      reproject = true
    })
    resizeObserver.observe(element)
    renderer.runRenderLoop(() => current.render())
  } catch {
    unavailable.value = true
  }
})

onUnmounted(() => {
  resizeObserver?.disconnect()
  if (rebuildTimer) window.clearTimeout(rebuildTimer)
  for (const material of materials.values()) material.dispose()
  materials.clear()
  meshes.clear()
  profiles.clear()
  models.clear()
  scene?.dispose()
  engine?.dispose()
})
</script>

<template>
  <div class="plan-3d">
    <canvas ref="canvas" aria-label="户型三维视图"></canvas>
    <div v-if="unavailable" class="plan-3d__fallback">
      <p>三维视图无法启动，已保留二维编辑能力。</p>
    </div>
    <template v-else>
      <div class="plan-3d__tools">
        <AppButton size="sm" @click="setView(!overhead)">{{ overhead ? '立体视角' : '俯视' }}</AppButton>
        <AppButton size="sm" :aria-pressed="!cutaway" @click="cutaway = !cutaway">
          {{ cutaway ? '完整墙体' : '低墙预览' }}
        </AppButton>
        <AppButton size="sm" :aria-pressed="annotations" @click="annotations = !annotations">
          {{ annotations ? '隐藏标注' : '设备标注' }}
        </AppButton>
      </div>
      <template v-if="annotations">
        <svg class="plan-3d__leaders" aria-hidden="true">
          <line v-for="tag in tags" :key="tag.element.id" :x1="tag.anchorX" :y1="tag.anchorY" :x2="tag.x" :y2="tag.y" />
        </svg>
        <button v-for="tag in tags" :key="tag.element.id" type="button" class="plan-3d__tag"
          :class="{ 'plan-3d__tag--selected': selection?.id === tag.element.id }"
          :style="{ left: tag.x + 'px', top: tag.y + 'px' }"
          @click="store.select(tag.element.elementKind, tag.element.id)">
          <i :style="{ backgroundColor: tag.color }" aria-hidden="true"></i>
          {{ tag.label }}
        </button>
      </template>
      <p class="plan-3d__label">{{ overhead ? '俯视' : '拖动旋转视角' }} · 滚轮缩放 · 点选物品与门窗</p>
    </template>
  </div>
</template>

<style scoped lang="scss" src="./Plan3D.scss"></style>
