<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera'
import { Engine } from '@babylonjs/core/Engines/engine'
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder'
import { Scene } from '@babylonjs/core/scene'
import type { Layout } from '@/types/layout'

const props = defineProps<{ layout: Layout }>()
const emit = defineEmits<{ unavailable: [] }>()
const canvas = ref<HTMLCanvasElement | null>(null)
const floor = { width: 5.8, depth: 4.2 }
let engine: Engine | undefined
let observer: ResizeObserver | undefined

onMounted(() => {
  if (!canvas.value) return
  try {
    const element = canvas.value
    const renderer = new Engine(element, true)
    engine = renderer
    const scene = new Scene(renderer)
    scene.clearColor = new Color4(0.92, 0.95, 0.92, 1)
    const camera = new ArcRotateCamera('orbit', Math.PI / 4, Math.PI / 3.1, 10.5,
      new Vector3(floor.width / 2, 0.45, floor.depth / 2), scene)
    camera.attachControl(element, true)
    camera.lowerRadiusLimit = 4
    camera.upperRadiusLimit = 17
    new HemisphericLight('daylight', new Vector3(0, 1, 0), scene).intensity = 0.95

    const base = CreateBox('floor', { width: floor.width, depth: floor.depth, height: 0.08 }, scene)
    base.position.set(floor.width / 2, -0.04, floor.depth / 2)
    const floorMaterial = new StandardMaterial('floor-material', scene)
    floorMaterial.diffuseColor = Color3.FromHexString('#E8DCBD')
    base.material = floorMaterial

    const wallMaterial = new StandardMaterial('wall-material', scene)
    wallMaterial.diffuseColor = Color3.FromHexString('#BBC8BD')
    for (const wall of props.layout.walls) {
      const dx = (wall.end.xCm - wall.start.xCm) / 100
      const dz = (wall.end.yCm - wall.start.yCm) / 100
      const back = wall.start.xCm + wall.end.xCm === 0 || wall.start.yCm + wall.end.yCm === 0
      const height = back ? wall.heightCm / 100 : 0.35
      const mesh = CreateBox(wall.id, {
        width: Math.hypot(dx, dz),
        depth: wall.thicknessCm / 100,
        height,
      }, scene)
      mesh.position.set((wall.start.xCm + wall.end.xCm) / 200, height / 2,
        (wall.start.yCm + wall.end.yCm) / 200)
      mesh.rotation.y = -Math.atan2(dz, dx)
      mesh.material = wallMaterial
    }

    const itemMaterial = new StandardMaterial('item-material', scene)
    itemMaterial.diffuseColor = Color3.FromHexString('#A5BE99')
    for (const item of props.layout.items) {
      const mesh = CreateBox(item.id, {
        width: item.widthCm / 100,
        depth: item.depthCm / 100,
        height: item.heightCm / 100,
      }, scene)
      mesh.position.set(item.xCm / 100, item.heightCm / 200, item.yCm / 100)
      mesh.rotation.y = -item.rotationDeg * Math.PI / 180
      mesh.material = itemMaterial
    }
    observer = new ResizeObserver(() => renderer.resize())
    observer.observe(element)
    renderer.runRenderLoop(() => scene.render())
  } catch {
    emit('unavailable')
  }
})
onUnmounted(() => {
  observer?.disconnect()
  engine?.dispose()
})
</script>

<template>
  <div class="plan-3d">
    <div class="plan-3d__label">三维预览 · 拖动旋转视角，滚轮缩放</div>
    <canvas ref="canvas" aria-label="示例客厅三维预览"></canvas>
  </div>
</template>

<style scoped lang="scss" src="./Plan3D.scss"></style>
