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
import type { Layout, LayoutItem } from '@/types/layout'
import { useDeviceStore } from '@/stores/devices'

const modelColors = {
  canvas: '#F4F1EBFF',
  floor: '#DAD0BE',
  wall: '#E5DACD',
  item: '#938474',
  selected: '#A74424',
  offline: '#77726A',
  lampOn: '#F6D99A',
  lampOff: '#B9AA99',
}

const props = defineProps<{ layout: Layout; selectedId: string | null }>()
const emit = defineEmits<{ select: [id: string | null]; unavailable: [] }>()

const canvas = ref<HTMLCanvasElement | null>(null)
const deviceStore = useDeviceStore()
const { devices: deviceSnapshots } = storeToRefs(deviceStore)
let engine: Engine | undefined
let scene: Scene | undefined
let resizeObserver: ResizeObserver | undefined
let floorMesh: Mesh | undefined
let wallMaterial: StandardMaterial | undefined
let itemMaterial: StandardMaterial | undefined
const wallMeshes = new Map<string, Mesh>()
const itemMeshes = new Map<string, Mesh>()
const deviceMaterials = new Map<string, StandardMaterial>()

function bounds() {
  const points = props.layout.boundary.length >= 3
    ? props.layout.boundary
    : [{ xCm: 0, yCm: 0 }, { xCm: 800, yCm: 0 }, { xCm: 800, yCm: 600 }, { xCm: 0, yCm: 600 }]
  const xs = points.map(point => point.xCm)
  const ys = points.map(point => point.yCm)
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  }
}

function syncScene(): void {
  if (!scene || !wallMaterial || !itemMaterial) return
  const { minX, minY, maxX, maxY } = bounds()
  const width = (maxX - minX) / 100
  const depth = (maxY - minY) / 100
  const centerX = (minX + maxX) / 200
  const centerZ = (minY + maxY) / 200

  if (!floorMesh) {
    floorMesh = CreateBox('floor', { width: 1, depth: 1, height: 0.08 }, scene)
    const material = new StandardMaterial('floor-material', scene)
    material.diffuseColor = Color3.FromHexString(modelColors.floor)
    floorMesh.material = material
  }
  floorMesh.scaling.set(width, 1, depth)
  floorMesh.position.set(centerX, -0.04, centerZ)

  const wallIds = new Set(props.layout.walls.map(wall => wall.id))
  for (const wall of props.layout.walls) {
    const dx = (wall.x2Cm - wall.x1Cm) / 100
    const dz = (wall.y2Cm - wall.y1Cm) / 100
    const length = Math.hypot(dx, dz)
    if (length === 0) continue
    let mesh = wallMeshes.get(wall.id)
    if (!mesh) {
      mesh = CreateBox(wall.id, { width: 1, depth: 1, height: 1 }, scene)
      mesh.material = wallMaterial
      wallMeshes.set(wall.id, mesh)
    }
    mesh.scaling.set(length, wall.heightCm / 100, wall.thicknessCm / 100)
    mesh.position.set((wall.x1Cm + wall.x2Cm) / 200, wall.heightCm / 200, (wall.y1Cm + wall.y2Cm) / 200)
    mesh.rotation.y = -Math.atan2(dz, dx)
  }
  for (const [id, mesh] of wallMeshes) {
    if (!wallIds.has(id)) {
      mesh.dispose()
      wallMeshes.delete(id)
    }
  }

  const itemIds = new Set(props.layout.items.map(item => item.id))
  for (const item of props.layout.items) {
    let mesh = itemMeshes.get(item.id)
    if (!mesh) {
      mesh = CreateBox(item.id, { width: 1, depth: 1, height: 1 }, scene)
      const material = materialFor(item)
      if (material) mesh.material = material
      mesh.metadata = { itemId: item.id }
      itemMeshes.set(item.id, mesh)
    }
    mesh.scaling.set(item.widthCm / 100, item.heightCm / 100, item.depthCm / 100)
    const elevation = item.zCm ?? item.heightCm / 2
    mesh.position.set(item.xCm / 100, elevation / 100, item.yCm / 100)
    mesh.rotation.y = -item.rotationDeg * Math.PI / 180
  }
  for (const [id, mesh] of itemMeshes) {
    if (!itemIds.has(id)) {
      mesh.dispose()
      itemMeshes.delete(id)
    }
  }
  applyDeviceStates()
  applySelection()
}

function materialFor(item: LayoutItem): StandardMaterial | undefined {
  if (!item.deviceId || !scene || !itemMaterial) return itemMaterial
  const snapshot = deviceSnapshots.value[item.deviceId]
  if (!snapshot || snapshot.typeId !== 'builtin.light') return itemMaterial
  let material = deviceMaterials.get(item.deviceId)
  if (!material) {
    material = new StandardMaterial(`device-${item.deviceId}`, scene)
    deviceMaterials.set(item.deviceId, material)
  }
  return material
}

function applyDeviceStates(): void {
  for (const item of props.layout.items) {
    if (!item.deviceId) continue
    const snapshot = deviceSnapshots.value[item.deviceId]
    if (!snapshot || snapshot.typeId !== 'builtin.light') continue
    const mesh = itemMeshes.get(item.id)
    const material = materialFor(item)
    if (!mesh || !material) continue
    mesh.material = material
    if (!snapshot.online) {
      material.diffuseColor = Color3.FromHexString(modelColors.offline)
      material.emissiveColor = Color3.Black()
      continue
    }
    const powered = snapshot.values.power === true
    if (powered) {
      const brightness = typeof snapshot.values.brightness === 'number'
        ? snapshot.values.brightness
        : 100
      const lampColor = Color3.FromHexString(modelColors.lampOn)
      material.diffuseColor = lampColor
      material.emissiveColor = lampColor.scale(0.35 + 0.65 * brightness / 100)
    } else {
      material.diffuseColor = Color3.FromHexString(modelColors.lampOff)
      material.emissiveColor = Color3.Black()
    }
  }
}

function applySelection(): void {
  for (const [id, mesh] of itemMeshes) {
    mesh.renderOutline = id === props.selectedId
    mesh.outlineColor = Color3.FromHexString(modelColors.selected)
    mesh.outlineWidth = 0.04
  }
}

watch(() => props.layout, syncScene, { deep: true, flush: 'post' })
watch(() => props.selectedId, applySelection)
watch(() => deviceSnapshots.value, applyDeviceStates, { deep: true })

onMounted(() => {
  if (!canvas.value) return
  try {
    const element = canvas.value
    const renderer = new Engine(element, true)
    engine = renderer
    const currentScene = new Scene(renderer)
    scene = currentScene
    currentScene.clearColor = Color4.FromHexString(modelColors.canvas)

    const { minX, minY, maxX, maxY } = bounds()
    const center = new Vector3((minX + maxX) / 200, 0.45, (minY + maxY) / 200)
    const radius = Math.max((maxX - minX) / 100, (maxY - minY) / 100) * 1.8
    const camera = new ArcRotateCamera('orbit', Math.PI / 4, Math.PI / 3.1, radius, center, currentScene)
    camera.attachControl(element, true)
    camera.lowerRadiusLimit = Math.max(radius * 0.4, 2)
    camera.upperRadiusLimit = radius * 3
    new HemisphericLight('daylight', new Vector3(0, 1, 0), currentScene).intensity = 0.95

    wallMaterial = new StandardMaterial('wall-material', currentScene)
    wallMaterial.diffuseColor = Color3.FromHexString(modelColors.wall)
    itemMaterial = new StandardMaterial('item-material', currentScene)
    itemMaterial.diffuseColor = Color3.FromHexString(modelColors.item)

    syncScene()

    currentScene.onPointerObservable.add(pointerInfo => {
      if (pointerInfo.type !== PointerEventTypes.POINTERPICK) return
      const pick = currentScene.pick(currentScene.pointerX, currentScene.pointerY)
      const itemId = pick?.pickedMesh?.metadata?.itemId
      emit('select', typeof itemId === 'string' ? itemId : null)
    })

    resizeObserver = new ResizeObserver(() => renderer.resize())
    resizeObserver.observe(element)
    renderer.runRenderLoop(() => currentScene.render())
  } catch {
    emit('unavailable')
  }
})

onUnmounted(() => {
  resizeObserver?.disconnect()
  for (const material of deviceMaterials.values()) material.dispose()
  deviceMaterials.clear()
  scene?.dispose()
  engine?.dispose()
})
</script>

<template>
  <div class="plan-3d">
    <div class="plan-3d__label">三维预览 · 拖动旋转视角，滚轮缩放，点选物品</div>
    <canvas ref="canvas" aria-label="户型三维预览"></canvas>
  </div>
</template>

<style scoped lang="scss" src="./Plan3D.scss"></style>
