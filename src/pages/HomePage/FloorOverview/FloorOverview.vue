<script setup lang="ts">
import { computed } from 'vue'
import type { FloorView, Point, Selection } from '@/types/layout'
import { itemCenter, pointOnWall, polygonCenter } from '@/utils/geometry'
import { selectionFor } from '@/utils/panorama'

const props = defineProps<{ floors: FloorView[]; preview: boolean }>()
const emit = defineEmits<{ pick: [selection: Selection]; floor: [id: string] }>()
const points = (shape: Point[]) => shape.map(p => p.xCm + ',' + p.yCm).join(' ')
const drawings = computed(() => props.floors.map(floor => {
  const x = floor.boundary.map(p => p.xCm)
  const y = floor.boundary.map(p => p.yCm)
  const viewBox = [Math.min(...x) - 26, Math.min(...y) - 26,
    Math.max(...x) - Math.min(...x) + 52, Math.max(...y) - Math.min(...y) + 52].join(' ')
  const pins = [...floor.items, ...floor.doorways, ...floor.windows].flatMap(item => {
    const wall = floor.walls.find(w => w.id === item.wallId)
    const at = item.elementKind === 'item'
      ? itemCenter(item, wall, floor.rooms.find(room => room.id === item.roomId))
      : wall && pointOnWall(wall, item.offsetCm)
    return at ? [{ item, at }] : []
  })
  return { floor, viewBox, pins }
}))
</script>

<template>
  <section class="overview" aria-label="平面概览">
    <p class="hint">此设备暂时无法显示三维全景，已切换至平面概览。</p>
    <div class="overview__floors">
      <figure v-for="{ floor, viewBox, pins } in drawings" :key="floor.id">
        <svg :viewBox="viewBox" :aria-label="floor.name + '平面概览'">
          <polygon :points="points(floor.boundary)" fill="#dfd7cb" />
          <g v-for="room in floor.rooms" :key="room.id">
            <polygon :points="points(room.vertices)" fill="#f7eddd" stroke="#d1b797" stroke-width="2" />
            <text :x="polygonCenter(room.vertices).xCm" :y="polygonCenter(room.vertices).yCm"
              text-anchor="middle" font-size="22" fill="#715347">{{ room.name }}</text>
          </g>
          <line v-for="w in floor.walls" :key="w.id" :x1="w.start.xCm" :y1="w.start.yCm" :x2="w.end.xCm"
            :y2="w.end.yCm" stroke="#785e4d" :stroke-width="w.thicknessCm" />
          <g v-for="{ item, at } in pins" :key="item.id"
            :transform="'translate(' + at.xCm + ',' + at.yCm + ')'"
            :role="!preview ? 'button' : undefined" :tabindex="preview ? undefined : 0"
            :aria-label="item.name" @click="!preview && emit('pick', selectionFor(item))"
            @keydown.enter.prevent="!preview && emit('pick', selectionFor(item))"
            @keydown.space.prevent="!preview && emit('pick', selectionFor(item))">
            <title>{{ item.name }}</title>
            <rect v-if="item.elementKind === 'item'" :x="-item.dimensions.widthCm/2" :y="-item.dimensions.depthCm/2"
              :width="item.dimensions.widthCm" :height="item.dimensions.depthCm"
              :transform="'rotate(' + item.rotationDeg + ')'" rx="7" fill="#acb29f" />
            <circle v-if="item.deviceId || item.elementKind !== 'item'" r="15" :fill="item.deviceId ? '#a74424' : '#b9d5dc'"
              stroke="white" stroke-width="4" />
          </g>
        </svg>
        <figcaption v-if="floors.length > 1">
          <button type="button" @click="emit('floor', floor.id)">{{ floor.name }}</button>
        </figcaption>
      </figure>
    </div>
  </section>
</template>

<style scoped lang="scss" src="./FloorOverview.scss"></style>
