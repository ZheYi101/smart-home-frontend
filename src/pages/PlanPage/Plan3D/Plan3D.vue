<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera'
import { Engine } from '@babylonjs/core/Engines/engine'
import { PointerEventTypes } from '@babylonjs/core/Events/pointerEvents'
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import { Scene } from '@babylonjs/core/scene'
import { useDeviceStore } from '@/stores/devices'
import { useLayoutStore } from '@/stores/layout'
import type { Item, Room } from '@/types/layout'
import { pointOnWall, wallAngleDeg, wallLength } from '@/utils/geometry'

const colors = {
  canvas: '#F4F1EBFF',
  floor: '#DAD0BE',
  wall: '#E7DCCE',
  item: '#B7A491',
  selected: '#A74424',
  offline: '#8B847B',
  lampOn: '#F6D99A',
  lampOff: '#C0AE9B',
  doorway: '#FBF8F3',
  window: '#BCD6E4',
}

const store = useLayoutStore()
const deviceStore = useDeviceStore()
const { rooms, walls, doorways, windows, items, boundary, selection } = storeToRefs(store)
const { devices } = storeToRefs(deviceStore)

const canvas = ref<HTMLCanvasElement | null>(null)
const unavailable = ref(false)
let engine: Engine | undefined
let scene: Scene | undefined
let rebuildTimer: number | undefined
let resizeObserver: ResizeObserver | undefined
const meshes = new Map<string, Mesh>()
const materials = new Map<string, StandardMaterial>()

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
  const width = (maxX - minX) / 100
  const depth = (maxY - minY) / 100
  const centerX = (minX + maxX) / 200
  const centerZ = (minY + maxY) / 200

  const floor = box('floor', maxX - minX, 8, maxY - minY)
  floor.position.set(centerX, -0.04, centerZ)
  floor.material = materialFor('floor', colors.floor)

  const keep = new Set<string>(['floor'])
  for (const wall of walls.value) {
    const length = wallLength(wall)
    if (length <= 0) continue
    const id = `wall:${wall.id}`
    keep.add(id)
    const mesh = box(id, length, wall.heightCm, wall.thicknessCm)
    mesh.position.set(
      (wall.start.xCm + wall.end.xCm) / 200,
      wall.heightCm / 200,
      (wall.start.yCm + wall.end.yCm) / 200,
    )
    mesh.rotation.y = -wallAngleDeg(wall) * Math.PI / 180
    mesh.material = materialFor('wall', colors.wall)
  }

  for (const doorway of doorways.value) {
    const wall = store.wallById(doorway.wallId)
    if (!wall) continue
    const id = `doorway:${doorway.id}`
    keep.add(id)
    const center = pointOnWall(wall, doorway.offsetCm)
    const mesh = box(id, doorway.widthCm, doorway.heightCm, wall.thicknessCm * 0.6)
    mesh.position.set(center.xCm / 100, (doorway.bottomCm + doorway.heightCm / 2) / 100, center.yCm / 100)
    mesh.rotation.y = -wallAngleDeg(wall) * Math.PI / 180
    mesh.material = materialFor('doorway', colors.doorway)
  }

  for (const windowEntry of windows.value) {
    const wall = store.wallById(windowEntry.wallId)
    if (!wall) continue
    const id = `window:${windowEntry.id}`
    keep.add(id)
    const center = pointOnWall(wall, windowEntry.offsetCm)
    const mesh = box(id, windowEntry.widthCm, windowEntry.heightCm, wall.thicknessCm * 0.6)
    mesh.position.set(
      center.xCm / 100,
      (windowEntry.bottomCm + windowEntry.heightCm / 2) / 100,
      center.yCm / 100,
    )
    mesh.rotation.y = -wallAngleDeg(wall) * Math.PI / 180
    mesh.material = materialFor('window', colors.window)
  }

  for (const item of items.value) {
    const id = `item:${item.id}`
    keep.add(id)
    const mesh = box(id, item.dimensions.widthCm, item.dimensions.heightCm, item.dimensions.depthCm)
    mesh.metadata = { itemId: item.id }
    mesh.material = materialFor(`item-type:${item.itemTypeId}`, colors.item)
    if (item.anchorType === 'wall') {
      const wall = item.wallId ? store.wallById(item.wallId) : null
      if (!wall) {
        mesh.setEnabled(false)
        continue
      }
      mesh.setEnabled(true)
      const center = pointOnWall(wall, (item.position as { offsetCm: number }).offsetCm)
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
  for (const item of items.value) {
    const mesh = meshes.get(`item:${item.id}`)
    if (!mesh) continue
    const snapshot = item.deviceId ? devices.value[item.deviceId] : undefined
    const material = materialFor(`item-type:${item.itemTypeId}`, colors.item)
    mesh.material = material
    if (!snapshot) {
      material.diffuseColor = Color3.FromHexString(colors.item)
      material.emissiveColor = Color3.Black()
      continue
    }
    if (!snapshot.online) {
      material.diffuseColor = Color3.FromHexString(colors.offline)
      material.emissiveColor = Color3.Black()
      continue
    }
    const powered = snapshot.values.power === true
    if (powered) {
      const lamp = Color3.FromHexString(colors.lampOn)
      material.diffuseColor = lamp
      const brightness = typeof snapshot.values.brightness === 'number'
        ? snapshot.values.brightness
        : 100
      material.emissiveColor = lamp.scale(0.3 + 0.6 * Math.min(Math.max(brightness, 0), 100) / 100)
    } else {
      material.diffuseColor = Color3.FromHexString(colors.lampOff)
      material.emissiveColor = Color3.Black()
    }
  }
}

function applySelection(): void {
  for (const item of items.value) {
    const mesh = meshes.get(`item:${item.id}`)
    if (!mesh) continue
    const selected = selection.value?.kind === 'item' && selection.value.id === item.id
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

watch([rooms, walls, doorways, windows, items], scheduleRebuild, { deep: true })
watch(selection, applySelection)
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
    const camera = new ArcRotateCamera('orbit', Math.PI / 4, Math.PI / 3.2, radius, center, current)
    camera.attachControl(element, true)
    camera.lowerRadiusLimit = Math.max(radius * 0.4, 2)
    camera.upperRadiusLimit = radius * 3
    new HemisphericLight('daylight', new Vector3(0, 1, 0), current).intensity = 0.95

    syncScene()

    current.onPointerObservable.add(pointerInfo => {
      if (pointerInfo.type !== PointerEventTypes.POINTERPICK) return
      const pick = current.pick(current.pointerX, current.pointerY)
      const itemId = pick?.pickedMesh?.metadata?.itemId
      if (typeof itemId === 'string') store.select('item', itemId)
      else store.clearSelection()
    })

    resizeObserver = new ResizeObserver(() => renderer.resize())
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
    <p v-else class="plan-3d__label">拖动旋转视角 · 滚轮缩放 · 点选物品</p>
  </div>
</template>

<style scoped lang="scss" src="./Plan3D.scss"></style>
