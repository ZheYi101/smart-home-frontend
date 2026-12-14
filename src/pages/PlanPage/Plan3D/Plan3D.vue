<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera'
import { Engine } from '@babylonjs/core/Engines/engine'
import { PointerEventTypes } from '@babylonjs/core/Events/pointerEvents'
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color'
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector'
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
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
import type { Item, Room, Selection, LayoutElement } from '@/types/layout'
import { pointOnWall, wallAngleDeg, itemCenter } from '@/utils/geometry'

const colors = {
  canvas: '#F4F1EBFF',
  floor: '#DAD0BE',
  wall: '#E7DCCE',
  selected: '#A74424',
}

const store = useLayoutStore()
const deviceStore = useDeviceStore()
const { rooms, walls, doorways, windows, items, boundary, selection } = storeToRefs(store)
const { devices } = storeToRefs(deviceStore)

const canvas = ref<HTMLCanvasElement | null>(null)
const unavailable = ref(false)
const annotations = ref(false)
const overhead = ref(false)
const tags = ref<Array<{ element: LayoutElement; x: number; y: number; color: string; state: string }>>([])
let camera: ArcRotateCamera | undefined
let reproject = true
let engine: Engine | undefined
let scene: Scene | undefined
let rebuildTimer: number | undefined
let resizeObserver: ResizeObserver | undefined
const meshes = new Map<string, Mesh>()
const materials = new Map<string, StandardMaterial>()

function setView(top: boolean) {
  if (!camera) return
  const { minX, maxX, minY, maxY } = bounds()
  camera.setTarget(new Vector3((minX + maxX) / 200, 0.6, (minY + maxY) / 200))
  const radius = Math.max(maxX - minX, maxY - minY) / 100 * (top ? 1.4 : 1.7)
  camera.lowerRadiusLimit = Math.min(2, radius * 0.4)
  camera.upperRadiusLimit = radius * 3
  camera.radius = radius
  camera.alpha = top ? -Math.PI / 2 : Math.PI / 4
  camera.beta = top ? 0.01 : Math.PI / 3.2
  overhead.value = top
  reproject = true
}

function projectTags() {
  if (!scene || !camera || !reproject || !annotations.value || !canvas.value) return
  reproject = false
  const viewport = camera.viewport.toGlobal(canvas.value.clientWidth, canvas.value.clientHeight)
  const next: typeof tags.value = []
  for (const element of [...items.value, ...doorways.value, ...windows.value]) {
    const mesh = meshes.get(element.elementKind + ':' + element.id)
    if (!mesh?.isEnabled() || !element.deviceId) continue
    const point = Vector3.Project(mesh.position, Matrix.IdentityReadOnly, scene.getTransformMatrix(), viewport)
    if (point.z < 0 || point.z > 1 || point.x < 0 || point.y < 0 || point.x > viewport.width || point.y > viewport.height) continue
    const color = (mesh.material as StandardMaterial).diffuseColor.toHexString()
    next.push({ element, x: point.x, y: point.y, color, state: deviceSummary(devices.value[element.deviceId]) })
  }
  tags.value = next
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
}

function box(id: string, width: number, height: number, depth: number): Mesh {
  let mesh = meshes.get(id)
  if (!mesh) {
    mesh = CreateBox(id, { width: 1, depth: 1, height: 1 }, scene)
    meshes.set(id, mesh)
  }
  mesh.scaling.set(width / 100, height / 100, depth / 100)
  return mesh
}

function syncScene(): void {
  if (!scene) return
  const { minX, minY, maxX, maxY } = bounds()
  const centerX = (minX + maxX) / 200
  const centerZ = (minY + maxY) / 200

  const floor = box('floor', maxX - minX, 8, maxY - minY)
  floor.position.set(centerX, -0.04, centerZ)
  floor.material = materialFor('floor', colors.floor)

  const keep = new Set<string>(['floor'])
  const openings = [...doorways.value, ...windows.value]
  for (const wall of walls.value) {
    const holes = openings.filter(entry => entry.wallId === wall.id)
    const angle = -wallAngleDeg(wall) * Math.PI / 180
    const blocks = wallPanels(wall, holes)
    for (const [index, block] of blocks.entries()) {
      const id = 'wall:' + wall.id + ':' + index
      keep.add(id)
      const mesh = box(id, block.end - block.start, block.top - block.bottom, wall.thicknessCm)
      const center = pointOnWall(wall, (block.start + block.end) / 2)
      mesh.position.set(center.xCm / 100, (block.top + block.bottom) / 200, center.yCm / 100)
      mesh.rotation.y = angle
      mesh.material = materialFor('wall', colors.wall)
      mesh.metadata = { kind: 'wall', id: wall.id }
    }
    for (const opening of holes) {
      const id = opening.elementKind + ':' + opening.id
      keep.add(id)
      const center = pointOnWall(wall, opening.offsetCm)
      const mesh = box(id, opening.widthCm, opening.heightCm, wall.thicknessCm * 0.7)
      mesh.position.set(center.xCm / 100, (opening.bottomCm + opening.heightCm / 2) / 100, center.yCm / 100)
      mesh.rotation.y = angle
      mesh.metadata = { kind: opening.elementKind, id: opening.id, wallId: wall.id }
    }
  }

  for (const item of items.value) {
    const id = `item:${item.id}`
    keep.add(id)
    const mesh = box(id, item.dimensions.widthCm, item.dimensions.heightCm, item.dimensions.depthCm)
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
    if (key.startsWith('device:') && !used.has(key)) {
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
    current.clearColor = Color4.FromHexString(colors.canvas)

    const { minX, minY, maxX, maxY } = bounds()
    const center = new Vector3((minX + maxX) / 200, 0.6, (minY + maxY) / 200)
    const radius = Math.max((maxX - minX) / 100, (maxY - minY) / 100) * 1.7
    camera = new ArcRotateCamera('orbit', Math.PI / 4, Math.PI / 3.2, radius, center, current)
    camera.attachControl(element, true)
    setView(false)
    camera.onViewMatrixChangedObservable.add(() => { reproject = true })
    current.onAfterRenderObservable.add(projectTags)
    new HemisphericLight('daylight', new Vector3(0, 1, 0), current).intensity = 0.95

    syncScene()

    current.onPointerObservable.add(pointerInfo => {
      if (pointerInfo.type !== PointerEventTypes.POINTERPICK) return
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
        <AppButton size="sm" :aria-pressed="annotations" @click="annotations = !annotations">
          {{ annotations ? '隐藏标注' : '设备标注' }}
        </AppButton>
      </div>
      <template v-if="annotations">
        <button v-for="tag in tags" :key="tag.element.id" type="button" class="plan-3d__tag"
          :class="{ 'plan-3d__tag--selected': selection?.id === tag.element.id }"
          :style="{ left: tag.x + 'px', top: tag.y + 'px' }"
          @click="store.select(tag.element.elementKind, tag.element.id)">
          <i :style="{ backgroundColor: tag.color }" aria-hidden="true"></i>
          {{ tag.element.name }} · {{ tag.state }}
        </button>
      </template>
      <p class="plan-3d__label">拖动旋转视角 · 滚轮缩放 · 点选物品与门窗</p>
    </template>
  </div>
</template>

<style scoped lang="scss" src="./Plan3D.scss"></style>
