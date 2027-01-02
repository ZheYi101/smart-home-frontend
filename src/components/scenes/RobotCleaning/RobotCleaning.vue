<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppIcon from '@/components/ui/AppIcon/AppIcon.vue'
import { useDeviceStore } from '@/stores/devices'
import { useSessionStore } from '@/stores/session'
import { useLayoutStore } from '@/stores/layout'
import { useRobotStore } from '@/stores/robots'
import type { RobotAction, RobotScope, RobotState, SuctionLevel } from '@/types/robot'
import { runStatusClass, runStatusLabel, runTimeLabel } from '@/utils/robotRuns'
import { SUCTION_LABELS, SUCTION_LEVELS, isSuctionLevel } from '@/utils/robotSuction'
import {
  actionHint,
  areaM2,
  formatDuration,
  resumeLeg,
  robotActions,
  sameScope,
  scopeIsEmpty,
  scopeLabel,
  statusText,
  taskActive,
  toggleRoom,
  wholeFloorScope,
  type ActionState,
  type RoomOption,
} from '@/utils/robotOverlay'

const props = defineProps<{ floorId?: string }>()
const emit = defineEmits<{ busy: [working: boolean] }>()
const robots = useRobotStore()
const session = useSessionStore()
const devices = useDeviceStore()
const layout = useLayoutStore()
const chosen = ref('')
const scope = ref<RobotScope>(wholeFloorScope())
const onFloor = computed(() => robots.forFloor(props.floorId))
const fallback = computed(() => !onFloor.value.length && robots.list.length > 0)
const list = computed(() => onFloor.value.length ? onFloor.value : robots.list)

watch(() => list.value.map(entry => entry.deviceId).join(','), ids => {
  if (ids.split(',').includes(chosen.value)) return
  chosen.value = ids.split(',')[0] ?? ''
}, { immediate: true })
watch(() => robots.busy, value => emit('busy', !!value))

const current = computed(() => robots.states[chosen.value] ?? null)
const plan = computed(() => robots.plans[chosen.value] ?? null)
const online = computed(() => {
  const device = devices.devices[chosen.value]
  return device ? device.online : true
})
const idle = computed(() => current.value?.status === 'idle' || current.value?.status === 'unreachable')
const actions = computed<Partial<Record<RobotAction, ActionState>>>(() =>
  current.value ? robotActions(current.value, online.value, session.admin) : {})
const visible = (action: RobotAction) => actions.value[action] && actions.value[action] !== 'hidden'
const disabled = (action: RobotAction) => actions.value[action] === 'disabled' || !!robots.busy
const hint = (action: RobotAction) => actionHint(current.value!, action, online.value, session.admin)

// 预览结果只有在就是当前所选范围时才能拿来卡「开始清扫」：范围一变（点房间、整层、别处清了预览）就不再信旧预览。
// 只在整个任务无法推进（目标一格都没有）时禁用；部分不可达的任务照常可以开始，后端也接受。
const blockedStart = computed(() => {
  const preview = plan.value
  if (!idle.value || !preview || !sameScope(preview.scope, scope.value)) return ''
  return !preview.reachable && preview.targetCells === 0 ? preview.message : ''
})
// 「继续」回到哪一段跟着 pausedFrom 走：回座 / 充电段的暂停写成「继续回充 / 继续充电」，让用户知道继续的是什么。
const resumeText = computed(() => {
  const leg = current.value ? resumeLeg(current.value) : 'cleaning'
  return leg === 'returning' ? '继续回充' : leg === 'charging' ? '继续充电' : '继续'
})

// 房间列表跟机器人所在楼层走：首页当前楼层或机器人自己上报的楼层。
const rooms = computed<RoomOption[]>(() => {
  const floorId = current.value?.floorId ?? props.floorId
  const floor = layout.home?.floors.find(entry => entry.id === floorId)
    ?? (layout.floor?.id === floorId ? layout.floor : null)
  return floor?.rooms.map(room => ({ id: room.id, name: room.name })) ?? []
})
const chosenRooms = computed(() => new Set(scope.value.roomIds ?? []))
// 面板消息：待机下刚做的预览比历史消息更贴近现状（例如上次任务因门关着收尾，门开了再预览就该显示新结果）。
// 门样式（琥珀色 + 门图标）只在消息本身在说门的事时才用：「已暂停」「已停止清扫」这类过程消息不该被染成门提示。
const headline = computed(() => {
  const source = idle.value && plan.value
    ? { text: plan.value.message, doors: plan.value.closedDoors ?? [], bad: !plan.value.reachable }
    : { text: current.value?.message ?? '', doors: current.value?.closedDoors ?? [], bad: current.value?.status === 'unreachable' }
  const aboutDoors = source.doors.some(name => source.text.includes(name))
  return { text: source.text, doors: aboutDoors ? source.doors : [], bad: source.bad && !aboutDoors }
})
const scopeText = computed(() => {
  if (idle.value) return scopeLabel(scope.value, rooms.value)
  return scopeLabel(current.value?.scope, rooms.value)
})

// 最近清扫行：最多 8 条，范围用房间名、面积按栅格换算、时长 m:ss；完整消息放在行的 title 里。
const runRows = computed(() => (robots.runs[chosen.value] ?? []).slice(0, 8).map(run => ({
  run,
  scope: scopeLabel(run.scope, rooms.value),
  area: areaM2(run.coveredCells, run.cellCm),
  duration: formatDuration(run.durationSeconds),
})))

watch(chosen, () => { scope.value = wholeFloorScope() })
// 面板打开或换机器人时拉一次清扫记录；任务收尾时 store 会自己补拉，接口没上线就安静地空着。
watch(chosen, id => { if (id) void robots.loadRuns(id) }, { immediate: true })

function pickRoom(id: string): void {
  scope.value = toggleRoom(scope.value, id)
  robots.forgetPlan(chosen.value)
}

function pickWholeFloor(): void {
  scope.value = wholeFloorScope()
  robots.forgetPlan(chosen.value)
}

async function run(action: RobotAction): Promise<void> {
  if (!current.value || robots.busy) return
  await robots.command(current.value.deviceId, action, action === 'start' ? scope.value : null)
  // 命令结果通过 store 更新按钮状态，断线时再取一次确认快照。
  if (devices.connection !== 'open') await devices.load()
}

async function preview(): Promise<void> {
  if (!current.value || robots.busy) return
  await robots.preview(current.value.deviceId, scope.value)
}

// 吸力档位：显示以机器人快照为准（别处改档也会跟着走），下发期间先按所选显示，失败拨回原档。
const suctionChoice = ref<SuctionLevel>('standard')
const suctionBusy = ref(false)
watch(() => current.value?.suction, level => {
  suctionChoice.value = isSuctionLevel(level) ? level : 'standard'
}, { immediate: true })

async function pickSuction(event: Event): Promise<void> {
  const level = (event.target as HTMLSelectElement | null)?.value
  if (!current.value || !isSuctionLevel(level) || suctionBusy.value || robots.busy) return
  const previous = suctionChoice.value
  suctionChoice.value = level
  suctionBusy.value = true
  const state = await robots.command(current.value.deviceId, 'suction', null, level)
  suctionBusy.value = false
  if (!state) suctionChoice.value = previous
}

const batteryTone = (state: RobotState) => state.batteryPercent < 15 ? 'low' : state.batteryPercent < 40 ? 'mid' : 'ok'

// 「已运行」计时：基线取服务端两个时间戳之差（updatedAt − startedAt），本地只在两次落库之间走表，
// 浏览器与服务器时钟不一致也不会跳；暂停期间没有事件，表照走。
const now = ref(Date.now())
const clockAnchor = ref({ base: 0, at: Date.now() })
let clock = 0
let lastUpdated = ''
watch(current, state => {
  if (!state?.startedAt || !state.updatedAt || state.updatedAt === lastUpdated) return
  const updated = Date.parse(state.updatedAt), started = Date.parse(state.startedAt)
  if (!Number.isFinite(updated) || !Number.isFinite(started)) return
  lastUpdated = state.updatedAt
  clockAnchor.value = { base: Math.max(0, (updated - started) / 1000), at: Date.now() }
})
const elapsed = computed(() => taskActive(current.value?.status) && current.value?.startedAt
  ? formatDuration(clockAnchor.value.base + (now.value - clockAnchor.value.at) / 1000) : '')
// 预计剩余只在真的在推进时显示：暂停时后端给空，这里也不显示。
const eta = computed(() => typeof current.value?.etaSeconds === 'number' && current.value?.status !== 'paused'
  && taskActive(current.value?.status) ? formatDuration(current.value.etaSeconds!) : '')
clock = window.setInterval(() => { now.value = Date.now() }, 1000)
onUnmounted(() => window.clearInterval(clock))
</script>

<template>
  <div class="robot-cleaning">
    <div v-if="robots.error" class="notice notice--error" role="alert">{{ robots.error }}</div>
    <!-- 没读完之前不断言「没有机器人」；空态按角色指路：成员看不到「模板库」，该去找住宅所有者。 -->
    <p v-if="!robots.loaded && !robots.error" class="empty">正在读取机器人状态…</p>
    <p v-else-if="!list.length && !robots.error" class="empty">
      {{ session.admin
        ? '当前户型还没有扫地机器人。可在「模板库」中选用「扫地机器人」并布放到平面图。'
        : '当前户型还没有扫地机器人。住宅所有者可以在「模板库」中选用「扫地机器人」并布放到平面图。' }}
    </p>
    <template v-else>
      <div v-if="list.length > 1" class="robot-cleaning__choose">
        <AppButton v-for="entry in list" :key="entry.deviceId"
          :variant="entry.deviceId === chosen ? 'soft' : 'ghost'" @click="chosen = entry.deviceId">
          {{ entry.name }}
        </AppButton>
      </div>
      <p v-if="fallback" class="robot-cleaning__hint">当前楼层没有机器人，显示的是其他楼层的机器人。</p>
      <template v-if="current">
        <div class="robot-cleaning__head">
          <div>
            <strong>{{ current.name }}</strong>
            <span class="robot-cleaning__status" :class="'robot-cleaning__status--' + current.status">
              {{ statusText(current.status) }}
            </span>
            <small v-if="!online" class="robot-cleaning__offline">设备离线</small>
          </div>
          <span class="robot-cleaning__battery">电量 {{ Math.round(current.batteryPercent) }}%</span>
        </div>
        <div class="robot-cleaning__meter" :class="'robot-cleaning__meter--' + batteryTone(current)" role="progressbar"
          :aria-valuenow="Math.round(current.batteryPercent)" aria-valuemin="0" aria-valuemax="100" aria-label="机器人电量">
          <span :style="{ width: current.batteryPercent + '%' }" />
        </div>

        <div v-if="idle && rooms.length" class="robot-cleaning__scope">
          <span class="robot-cleaning__scope-label">清扫范围</span>
          <div class="robot-cleaning__choose">
            <AppButton :variant="scopeIsEmpty(scope) ? 'soft' : 'ghost'" :aria-pressed="scopeIsEmpty(scope)"
              @click="pickWholeFloor">整层</AppButton>
            <AppButton v-for="room in rooms" :key="room.id"
              :variant="chosenRooms.has(room.id) ? 'soft' : 'ghost'" :aria-pressed="chosenRooms.has(room.id)"
              @click="pickRoom(room.id)">{{ room.name }}</AppButton>
          </div>
        </div>

        <dl class="robot-cleaning__facts">
          <div><dt>坐标</dt><dd>{{ Math.round(current.xCm) }}, {{ Math.round(current.yCm) }} cm</dd></div>
          <div><dt>朝向</dt><dd>{{ Math.round(current.headingDeg) }}°</dd></div>
          <!-- 进度只在任务进行中显示：待机 / 不可达时这些仍是上一次任务的数，切换范围后容易被误读成当前范围的进度
               （每次任务的面积与时长在「最近清扫」里）。数字按面积说，格数放进 title。 -->
          <template v-if="taskActive(current.status)">
            <div><dt>覆盖</dt><dd>{{ current.coveragePercent }}%</dd></div>
            <div :title="`${current.coveredCells} / ${current.totalCells} 格`">
              <dt>已扫</dt><dd>{{ areaM2(current.coveredCells, current.cellCm) }} / {{ areaM2(current.totalCells, current.cellCm) }} m²</dd>
            </div>
          </template>
          <div v-if="elapsed"><dt>已运行</dt><dd>{{ elapsed }}</dd></div>
          <div v-if="eta"><dt>预计剩余</dt><dd>{{ eta }}</dd></div>
          <!-- 不可达计数跟整个任务走：清扫、暂停与回充收尾腿都有意义，任务因不可达收尾时保留点名，待机后才算历史。 -->
          <div v-if="current.unreachableCells && (taskActive(current.status) || current.status === 'unreachable')"
            :title="`${current.unreachableCells} 格`">
            <dt>不可达</dt><dd>约 {{ areaM2(current.unreachableCells, current.cellCm) }} m²</dd>
          </div>
          <!-- 范围同样跟整个任务走：回充、充电是收尾腿而非新任务，范围不消失；任务结束（待机/不可达）后才隐藏。 -->
          <div v-if="taskActive(current.status)"><dt>范围</dt><dd>{{ scopeText }}</dd></div>
        </dl>
        <p v-if="headline.text" class="robot-cleaning__message"
          :class="{ 'robot-cleaning__message--door': headline.doors.length, 'robot-cleaning__message--bad': headline.bad }">
          <AppIcon v-if="headline.doors.length" name="doorway" :size="15" />{{ headline.text }}
        </p>
        <!-- 预览详情只在待机时显示：预览消息已提到消息位，这里按面积补范围与不可达（为 0 时省略），格数放进 title。 -->
        <div v-if="plan && idle" class="robot-cleaning__plan"
          :title="`目标 ${plan.targetCells} 格 · 不可达 ${plan.unreachableCells} 格 · 栅格 ${plan.cellCm} cm`">
          <small>范围 {{ scopeLabel(plan.scope, rooms) }} · 清扫面积约 {{ areaM2(plan.targetCells, plan.cellCm) }} m²<template v-if="plan.unreachableCells">
            · 不可达约 {{ areaM2(plan.unreachableCells, plan.cellCm) }} m²</template></small>
        </div>
        <div class="robot-cleaning__actions">
          <!-- 当前所选范围一格都到不了时禁用开始，title 用预览给出的原因（如某扇门未开）。 -->
          <AppButton v-if="visible('start')" variant="primary" :disabled="disabled('start') || !!blockedStart"
            :title="hint('start') || blockedStart" @click="run('start')">开始清扫</AppButton>
          <AppButton v-if="visible('pause')" :disabled="disabled('pause')" @click="run('pause')">暂停</AppButton>
          <AppButton v-if="visible('resume')" variant="primary" :disabled="disabled('resume')" :title="hint('resume')"
            @click="run('resume')">{{ resumeText }}</AppButton>
          <AppButton v-if="visible('stop')" :disabled="disabled('stop')" @click="run('stop')">停止</AppButton>
          <AppButton v-if="visible('dock')" :disabled="disabled('dock')" :title="hint('dock')" @click="run('dock')">回充</AppButton>
          <AppButton v-if="idle" variant="ghost" :disabled="!!robots.busy || !session.admin"
            :title="session.admin ? '' : '只有住宅所有者能操作机器人'" @click="preview">预览路径</AppButton>
          <!-- 吸力档位任何状态都能调（清扫中也行）；成员只读，下发失败时复用面板顶部的错误横幅。 -->
          <label class="robot-cleaning__suction"
            :title="session.admin ? '清扫中也可以调节吸力' : '只有住宅所有者能操作机器人'">
            吸力
            <select class="select" :value="suctionChoice" :disabled="!session.admin || suctionBusy || !!robots.busy"
              @change="pickSuction">
              <option v-for="level in SUCTION_LEVELS" :key="level" :value="level">{{ SUCTION_LABELS[level] }}</option>
            </select>
          </label>
        </div>
        <!-- 最近清扫放在操作行之后：记录再多也不能把「开始清扫」挤出面板的可视区。
             超过 8 条不再往下排，列表内部滚动；接口没上线时安静地显示空态，不弹错误。 -->
        <div class="robot-cleaning__runs">
          <span class="robot-cleaning__scope-label">最近清扫</span>
          <p v-if="!runRows.length" class="robot-cleaning__runs-empty">还没有清扫记录</p>
          <ul v-else class="robot-cleaning__runs-list">
            <li v-for="row in runRows" :key="row.run.id" class="robot-cleaning__run" :title="row.run.message">
              <div class="robot-cleaning__run-head">
                <span class="robot-cleaning__run-time">{{ runTimeLabel(row.run.startedAt) }}</span>
                <span :class="runStatusClass(row.run.status)">{{ runStatusLabel(row.run.status) }}</span>
              </div>
              <small class="robot-cleaning__run-meta">{{ row.scope }} · {{ row.area }} m² · {{ row.duration }}</small>
            </li>
          </ul>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped lang="scss" src="./RobotCleaning.scss"></style>
