<script setup lang="ts">
import type { Layout } from '@/types/layout'

defineProps<{ layout: Layout }>()
</script>

<template>
  <div class="plan-2d">
    <div class="plan-2d__label">二维平面</div>
    <svg viewBox="-52 -48 684 516" role="img" aria-label="示例客厅平面图">
      <defs>
        <pattern id="floor-grid" width="20" height="20" patternUnits="userSpaceOnUse">
          <path d="M 20 0 H 0 V 20" fill="none" stroke="#dbe8e1" stroke-width="1" />
        </pattern>
      </defs>
      <rect x="-50" y="-46" width="680" height="512" fill="url(#floor-grid)" />
      <polygon v-for="room in layout.rooms" :key="room.id"
        :points="room.boundary.map(p => p.xCm + ',' + p.yCm).join(' ')" class="plan-2d__room" />
      <line v-for="wall in layout.walls" :key="wall.id" class="plan-2d__wall"
        :x1="wall.start.xCm" :y1="wall.start.yCm" :x2="wall.end.xCm" :y2="wall.end.yCm"
        :stroke-width="wall.thicknessCm" />
      <text x="36" y="363" class="plan-2d__room-name">{{ layout.rooms[0]?.name }}</text>
      <g v-for="item in layout.items" :key="item.id"
        class="plan-2d__item" :transform="`translate(${item.xCm} ${item.yCm})`">
        <rect :x="-item.widthCm / 2" :y="-item.depthCm / 2" :width="item.widthCm" :height="item.depthCm"
          :transform="`rotate(${item.rotationDeg})`" :rx="item.deviceId ? 17 : 9" />
        <text x="0" :y="item.deviceId ? 34 : 5">{{ item.name }}</text>
      </g>
    </svg>
  </div>
</template>

<style scoped lang="scss" src="./Plan2D.scss"></style>
