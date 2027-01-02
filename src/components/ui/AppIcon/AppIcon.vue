<script setup lang="ts">
// 统一使用 24px 线框图标，无外部字体或图片请求。
const paths = {
  home: 'M3 10 12 3l9 7v10H3z M9 20v-7h6v7',
  panorama: 'M2 7q10-5 20 0v10q-10 5-20 0z M2 7q10 5 20 0 M12 5v4m0 6v4',
  manage: 'M3 6h6m4 0h8M3 12h12m4 0h2M3 18h2m4 0h12 M9 4v4h4V4z M15 10v4h4v-4z M5 16v4h4v-4z',
  person: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-1a8 6 0 0 1 16 0v1',
  layers: 'm3 7 9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4',
  plan: 'M3 3h18v18H3z M3 10h7m0-7v11m0 4v3m5-10h6',
  device: 'M4 4h11v16H4z M17 9h4v11h-4M8 16h3 M7 8q2.5-2 5 0',
  box: 'm12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10M8 4.5l9 5',
  lamp: 'M8.8 16c0-3.5-3.3-3.9-3.3-8a6.5 6.5 0 0 1 13 0c0 4.1-3.3 4.5-3.3 8zM9.5 19h5m-4 3h3M12 16v-5m-2-2 2 2 2-2',
  air: 'M3 4h18v9H3zM6 10h12M16 7h2M7 16v1a2 2 0 0 1-4 0m9-1v5m5-5v1a2 2 0 0 0 4 0',
  doorway: 'M4 21V3h16v18H4zm3 0V5l10 2v14m-3-7v-1',
  window: 'M3 4h18v16H3zM12 4v16M9 11v2m6-2v2M1 20h22',
  curtain: 'M2 3h20M4 4v17h5L7 14q4-4 4-10m9 0v17h-5l2-7q-4-4-4-10M4 14h3m10 0h3',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5',
  droplet: 'M12 2C9 7 5 10 5 15a7 7 0 1 0 14 0c0-5-4-8-7-13z M9 15a3 3 0 0 0 3 3',
  temperature: 'M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0M12 9v8m-1 0a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  scene: 'm12 2 2.7 7.3L22 12l-7.3 2.7L12 22l-2.7-7.3L2 12l7.3-2.7z',
  command: 'M4 4h16v13H9l-5 4z M8 9h8M8 12h5',
  homecoming: 'M2 11 12 3l10 8 M5 10v10h14V10M9 12l3 3 3-3M12 9v6',
  away: 'M11 4H4v16h7m-2-8h12m-5-5 5 5-5 5',
  sleep: 'M20.8 14.5A9 9 0 0 1 9.5 3.2a9 9 0 1 0 11.3 11.3M16 3v5m-2.5-2.5h5m1.5 3v3m-1.5-1.5h3',
  plus: 'M5 12h14M12 5v14',
  split: 'M3 12h5m8 0h5M12 3v5m0 8v5M9.5 12a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  minus: 'M5 12h14',
  top: 'M4 4h16v16H4z M7 13h10m-5-6v10',
  reset: 'M4 10a8 8 0 1 1 1.6 7M4 4v6h6',
  pin: 'M19 10c0 5-7 11-7 11s-7-6-7-11a7 7 0 0 1 14 0M14 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  more: 'M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z',
  focus: 'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6',
  close: 'M5 5l14 14M19 5 5 19',
  wall: 'm4 8 16-5v13L4 21zM4 14.5l16-5m-9-3.7v6.5m4-1.2v6.5',
  history: 'M4 11a8 8 0 1 1 2 6M4 5v6h6m2-3v5l3 2',
  camera: 'M3 7h4l2-3h6l2 3h4v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  image: 'M3 4h18v16H3zM3 16l5-5 5 5 3-3 5 5M17 9a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0',
  scan: 'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M3 12h18M8 8h8M8 16h8',
  menu: 'M3 6h18M3 12h18M3 18h18',
  cursor: 'm4 3 16 9-7 1-3 7z',
  undo: 'M9 5 3 11l6 6M4 11h10q7 0 7 8',
  redo: 'm15 5 6 6-6 6m5-6H10q-7 0-7 8',
  grid: 'M3 3h18v18H3zM9 3v18m6-18v18M3 9h18M3 15h18',
  expand: 'm6 9 6 6 6-6',
  up: 'm5 14 7-7 7 7',
  trash: 'M4 6h16m-14 0 1 15h10l1-15m-9 0V3h6v3m-5 4v7m4-7v7',
  'smart-door': 'M4 21V3h16v18H4zm3 0V5l10 2v14m-3-7v-1m-1.5 1.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 1 0 0 3',
  'motorized-window': 'M3 4h18v16H3zM12 4v16M9 11v2m6-2v2M1 20h22m-18-4h4v-3H7z',
  check: 'm4 12 5 5L20 6',
  next: 'm9 5 7 7-7 7',
  back: 'm15 5-7 7 7 7',
  robot: 'M12 4a8 8 0 1 1-8 8 8 8 0 0 1 8-8M12 8v5l3 2M12 2v2M4 12H2m20 0h-2',
  frame: 'M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5',
}
defineProps<{ name: keyof typeof paths; size?: number }>()
</script>

<template>
  <svg :width="size ?? 20" :height="size ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="paths[name]" />
  </svg>
</template>
