<script setup lang="ts">
import { computed } from 'vue'
import { useLayoutStore } from '@/stores/layout'
import { useRobotStore } from '@/stores/robots'
import { polylinePoints, statusTone, taskActive } from '@/utils/robotOverlay'

/** 二维画布上的机器人图层：充电座、剩余路径、预览路径、已走轨迹、划区范围与本体。整层不接收指针事件。 */
defineProps<{ textSize: number }>()
const store = useLayoutStore()
const robots = useRobotStore()

const layer = computed(() => robots.forFloor(store.floor?.id).map(robot => {
  const plan = robots.plans[robot.deviceId]
  // path 与 trail 的字符串按数组引用缓存：增量事件不改 path 时不会重新拼接。
  return {
    deviceId: robot.deviceId,
    name: robot.name,
    status: robot.status,
    tone: statusTone(robot.status),
    battery: Math.round(robot.batteryPercent),
    xCm: robot.xCm,
    yCm: robot.yCm,
    headingDeg: robot.headingDeg,
    dockX: robot.dockXCm ?? null,
    dockY: robot.dockYCm ?? null,
    // 划区框只在进行中的任务期间显示；任务结束后 scope 仍留在状态里供面板复用，但画布不再画。
    zone: taskActive(robot.status) ? robot.scope?.zone ?? null : null,
    path: polylinePoints(robot.path),
    trail: polylinePoints(robot.trail),
    preview: plan ? polylinePoints(plan.path) : '',
  }
}))
</script>

<template>
  <g v-if="layer.length" class="plan2d__robots" pointer-events="none">
    <template v-for="robot in layer" :key="robot.deviceId">
      <rect v-if="robot.zone" class="plan2d__robot-zone"
        :x="robot.zone.xCm" :y="robot.zone.yCm" :width="robot.zone.widthCm" :height="robot.zone.depthCm" />
      <polyline v-if="robot.preview" :points="robot.preview" class="plan2d__robot-preview" />
      <polyline v-if="robot.path" :points="robot.path" class="plan2d__robot-path" />
      <polyline v-if="robot.trail" :points="robot.trail" class="plan2d__robot-trail" />
      <g v-if="robot.dockX !== null && robot.dockY !== null" class="plan2d__robot-dock"
        :transform="`translate(${robot.dockX}, ${robot.dockY})`">
        <rect x="-16" y="-16" width="32" height="32" rx="7" />
        <path d="M 1.5 -8 L -5 1 L -0.5 1 L -1.5 8 L 5 -1 L 0.5 -1 Z" />
      </g>
      <g :class="['plan2d__robot', 'plan2d__robot--' + robot.tone]" :transform="`translate(${robot.xCm}, ${robot.yCm})`">
        <title>{{ robot.name }}</title>
        <circle r="14" class="plan2d__robot-body" />
        <path d="M -6 0 L 10 0 M 4 -5 L 10 0 L 4 5" class="plan2d__robot-heading" :transform="`rotate(${robot.headingDeg})`" />
        <text :y="textSize * 2.4" text-anchor="middle" class="plan2d__robot-label" :style="{ fontSize: textSize + 'px' }">
          {{ robot.battery }}%
        </text>
      </g>
    </template>
  </g>
</template>

<style scoped lang="scss">
.plan2d__robots {
  .plan2d__robot-zone {
    fill: none;
    stroke: var(--accent);
    stroke-width: 1.2;
    stroke-dasharray: 3 4;
    opacity: .8;
    vector-effect: non-scaling-stroke;
  }
  // 预览路径比剩余路径更淡、更细，两者同时出现时能区分。
  .plan2d__robot-preview {
    fill: none;
    stroke: var(--accent);
    stroke-width: 1;
    stroke-dasharray: 2 6;
    stroke-linecap: round;
    opacity: .4;
    vector-effect: non-scaling-stroke;
  }
  .plan2d__robot-path {
    fill: none;
    stroke: var(--accent);
    stroke-width: 1.4;
    stroke-dasharray: 5 4;
    stroke-linecap: round;
    opacity: .55;
    vector-effect: non-scaling-stroke;
  }
  .plan2d__robot-trail {
    fill: none;
    stroke: var(--robot, var(--good-dot));
    stroke-width: 2.2;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: .85;
    vector-effect: non-scaling-stroke;
  }
  .plan2d__robot-dock rect {
    fill: var(--paper);
    stroke: var(--line-strong);
    stroke-width: 1.2;
    vector-effect: non-scaling-stroke;
  }
  .plan2d__robot-dock path {
    fill: var(--warning);
  }
  .plan2d__robot-body {
    fill: var(--robot, var(--good-dot));
    stroke: var(--paper);
    stroke-width: 2.5;
    vector-effect: non-scaling-stroke;
  }
  .plan2d__robot-heading {
    fill: none;
    stroke: var(--paper);
    stroke-width: 2.2;
    stroke-linecap: round;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .plan2d__robot-label {
    fill: var(--robot-text, var(--good));
    font-weight: 700;
    paint-order: stroke;
    stroke: var(--paper);
    stroke-width: 3px;
    vector-effect: non-scaling-stroke;
  }
  // 本体颜色随状态变化：待机灰蓝、清扫绿、暂停灰、回充琥珀、充电蓝、不可达红。
  .plan2d__robot--idle { --robot: #5b7287; --robot-text: #3b4a5a; }
  .plan2d__robot--cleaning { --robot: var(--good-dot); --robot-text: var(--good); }
  .plan2d__robot--paused { --robot: #8a94a3; --robot-text: #4a5363; }
  .plan2d__robot--returning { --robot: #b7791f; --robot-text: var(--warning); }
  .plan2d__robot--charging { --robot: #2f6fb0; --robot-text: #1f4a78; }
  .plan2d__robot--unreachable { --robot: var(--danger); --robot-text: var(--danger); }
}
</style>
