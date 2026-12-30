<script setup>
import { onMounted, ref, nextTick } from 'vue'
import Plan2D from '@/pages/PlanPage/Plan2D/Plan2D.vue'
import { useLayoutStore } from '@/stores/layout'
import { createFloor, position, p95 } from './fixture.mjs'

const store = useLayoutStore()
const { floor, contents } = createFloor()
store.floor = floor
store.home = { id: 'local', name: '画布复测', floors: [floor], defaultFloorHeightCm: 280 }
store.draft = structuredClone(contents)
store.select('item', 'chair0')

const stage = ref(null)
const message = ref('保持窗口在前台，先测空闲基线 3 秒，再各测 10 秒。')
const running = ref(false)
const results = ref([])
const stamp = ref('')
const count = () => document.querySelectorAll('polygon.plan2d__item').length
const context = () => count() + ' 件家具 · ' + innerWidth + ' × ' + innerHeight
onMounted(() => { stamp.value = context() })

// 只数浏览器实际给出的回调。后台、超时和尺寸变化不能当成正常样本。
function frame() {
  return new Promise((resolve, reject) => {
    const id = requestAnimationFrame(t => {
      clearTimeout(watch)
      if (document.hidden) reject(new Error('页面转入后台，请回到前台重测。'))
      else resolve(t)
    })
    const watch = setTimeout(() => {
      cancelAnimationFrame(id)
      reject(new Error('窗口没有可用的帧时钟。请切回前台重测或选择测更新耗时。'))
    }, 2000)
  })
}

async function sample(mode, cpuOnly) {
  message.value = '正在测量' + mode + '…'
  stage.value.fitView()
  store.beginGesture()
  try {
    await nextTick()
    const target = document.querySelector('.plan2d__item--selected')
    const start = cpuOnly ? 0 : await frame()
    const times = []
    let elapsed = 0
    let steps = 0
    let previousScale = 1
    const duration = mode === '空闲' ? 3000 : 10000
    while (cpuOnly ? steps < 200 : elapsed < duration) {
      elapsed = cpuOnly ? steps * 16.667 : (await frame()) - start
      steps++
      if (mode === '空闲') continue
      const ts = performance.now()
      if (mode === '移动') {
        if (!store.moveItem('chair0', position(elapsed))) throw new Error('移动未生效')
      } else {
        const scale = 1 + Math.sin(elapsed / 280) * 0.23
        stage.value.zoom(scale / previousScale)
        previousScale = scale
      }
      await nextTick()
      if (!target?.getBoundingClientRect().width) throw new Error('选中物品不可见')
      times.push(performance.now() - ts)
    }
    if (count() !== 50 || stamp.value !== context()) throw new Error('画布条件已变化，请重测。')
    const rate = cpuOnly ? null : steps * 1000 / elapsed
    results.value.push({
      mode,
      frames: rate ? rate.toFixed(1) + ' FPS · ' + steps + ' 帧 / ' + (elapsed / 1000).toFixed(2) + ' 秒' : steps + ' 次更新',
      cost: times.length ? '更新至布局 P95 ' + p95(times).toFixed(2) + ' ms' : '',
    })
    return rate
  } finally {
    store.endGesture(true)
    stage.value.fitView()
  }
}

async function run(cpuOnly) {
  if (running.value) return
  running.value = true
  results.value = []
  stamp.value = context()
  try {
    const baseline = cpuOnly ? null : await sample('空闲', false)
    const move = await sample('移动', cpuOnly)
    const zoom = await sample('缩放', cpuOnly)
    if (cpuOnly) message.value = '已完成 200 次移动与 200 次缩放，仅计更新至布局，未包含屏幕呈现。'
    else if (baseline < 30) message.value = '空闲基线不足 30 FPS。请检查窗口节流或显示设置，在前台重测。'
    else if (Math.min(move, zoom) < 30) message.value = '至少一项没有达到 30 FPS，请记录设备与窗口尺寸。'
    else message.value = '移动和缩放的平均帧回调频率均达到 30 FPS。'
  } catch (error) {
    results.value = []
    message.value = error.message
  } finally {
    running.value = false
  }
}
</script>

<template>
  <main class="bench">
    <header>
      <div><h1>二维户型画布</h1><small>{{ stamp }}</small></div>
      <nav>
        <button :disabled="running" @click="run(false)">测移动和缩放</button>
        <button :disabled="running" @click="run(true)">测更新耗时</button>
      </nav>
    </header>
    <section aria-live="polite">
      <strong>{{ message }}</strong>
      <p v-for="r in results" :key="r.mode">{{ r.mode }} · {{ r.frames }} <span>{{ r.cost }}</span></p>
    </section>
    <div class="stage" :inert="running">
      <Plan2D ref="stage" tool="select" :armed-type="null" :snap-enabled="true" :with-walls="true" :auto-rooms="true" />
    </div>
    <footer>独立内存户型 · 使用正式二维画布和布局逻辑 · 不写入住宅 · FPS 按动画帧回调计算</footer>
  </main>
</template>

<style scoped>
.bench { height: 100dvh; display: flex; flex-direction: column; background: #fffaf3; color: #30261e; }
header, section, footer { padding: 12px 4vw; }
header, nav { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
h1 { font-size: 20px; margin: 0; }
small, footer { font-size: 12px; color: #685544; }
button { border-radius: 12px; color: white; background: #9b4121; border: none; font: inherit; padding: 12px 14px; cursor: pointer; }
button + button { background: #ebddcc; color: #503626; }
button:disabled { opacity: 0.6; }
section { background: white; min-height: 116px; font-size: 14px; line-height: 1.6; }
section p { margin: 0; color: #1a5644; font-variant-numeric: tabular-nums; }
section span { margin-left: 10px; }
.stage { flex: 1; min-height: 160px; display: flex; }
@media (max-width: 600px) {
  section { font-size: 12px; min-height: 164px; }
  section span { display: block; }
  button { font-size: 14px; }
}
</style>
