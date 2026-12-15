<script setup lang="ts">
import { computed } from 'vue'
import type { FloorContents, Point, Room } from '@/types/layout'
import type { Proposal } from '@/utils/vision/proposal'
import { bounds } from '@/utils/vision/matching'
import { itemFootprint, polygonCenter, polygonCoversPoint } from '@/utils/geometry'

const props = defineProps<{ plan: Proposal; source: FloorContents; boundary: Point[] }>()
const frame = computed(() => bounds(props.boundary))
const side = computed(() => Math.max(frame.value.widthCm, frame.value.depthCm))
const viewport = computed(() => {
  const f = frame.value, gap = side.value * .04
  return [f.xCm - gap, f.yCm - gap, f.widthCm + gap * 2, f.depthCm + gap * 2].join(' ')
})
function points(vertices: Point[]) { return vertices.map(p => [p.xCm, p.yCm].join(',')).join(' ') }
function label(room: Room) {
  const center = polygonCenter(room.vertices)
  if (polygonCoversPoint(room.vertices, center)) return center
  const corner = room.vertices[0]
  return { xCm: corner.xCm * .7 + center.xCm * .3, yCm: corner.yCm * .7 + center.yCm * .3 }
}
const furniture = computed(() => {
  const next = props.plan.next
  return next.items.map((item, index) => ({
    item, isNew: index >= props.source.items.length,
    vertices: itemFootprint(item, next.walls.find(w => w.id === item.wallId), next.rooms.find(r => r.id === item.roomId)),
  }))
})
</script>

<template>
  <svg class="recognition-preview" role="img" aria-label="应用后的户型预览" :viewBox="viewport">
    <polygon :points="points(boundary)" fill="#fffefa" stroke="#b5a794" stroke-dasharray="8 6" vector-effect="non-scaling-stroke" />
    <polygon v-for="(room, i) in plan.next.rooms" :key="room.id" :points="points(room.vertices)"
      :fill="i < source.rooms.length ? '#e9e1d6' : '#f8ddc7'" />
    <line v-for="(wall, i) in plan.next.walls" :key="wall.id" :x1="wall.start.xCm" :y1="wall.start.yCm"
      :x2="wall.end.xCm" :y2="wall.end.yCm" :stroke="i < source.walls.length ? '#a79782' : '#b6603d'"
      stroke-width="3" vector-effect="non-scaling-stroke" stroke-linecap="round" />
    <polygon v-for="entry in furniture" :key="entry.item.id" :points="points(entry.vertices)"
      :fill="entry.isNew ? '#609481' : '#b4ac9e'" stroke="white" vector-effect="non-scaling-stroke">
      <title>{{ entry.item.name }}</title>
    </polygon>
    <text v-for="(room, i) in plan.next.rooms" :key="room.id" :x="label(room).xCm" :y="label(room).yCm"
      text-anchor="middle" dominant-baseline="central" stroke="#fffefa" :stroke-width="side * .009" paint-order="stroke"
      :font-size="side * .038" :fill="i < source.rooms.length ? '#565048' : '#803b23'">{{ room.name.slice(0, 8) }}</text>
  </svg>
</template>
