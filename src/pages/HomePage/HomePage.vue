<script setup lang="ts">
import { computed, defineAsyncComponent, h, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppIcon from '@/components/ui/AppIcon/AppIcon.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import CommandDialog from '@/components/devices/CommandDialog/CommandDialog.vue'
import DeviceControlPanel from '@/components/devices/DeviceControlPanel/DeviceControlPanel.vue'
import { useLayoutStore } from '@/stores/layout'
import { useDeviceStore } from '@/stores/devices'
import { useRobotStore } from '@/stores/robots'
import { useSessionStore } from '@/stores/session'
import { useSceneStore } from '@/stores/scenes'
import { isStale } from '@/utils/roomEnvironment'
import RoomEnvironment from '@/components/scenes/RoomEnvironment/RoomEnvironment.vue'
import RobotCleaning from '@/components/scenes/RobotCleaning/RobotCleaning.vue'
import { deviceSummary } from '@/utils/deviceDisplay'
import { elementLocation, locationLabel, roomCount } from '@/utils/panorama'
import { starterPlan } from '@/utils/starterPlan'
import type { Selection } from '@/types/layout'
import { ROBOT_STATUS_TEXT, ROBOT_TYPE_ID, type RobotScope, type RobotStatus, type RobotZone } from '@/types/robot'
import { areaM2, robotActions, scopeIsEmpty, scopeLabel, taskActive, zonesLabel } from '@/utils/robotOverlay'
import {
  browserStore, loadSavedZones, removeSavedZone, saveSavedZone, savedZoneKey, writeSavedZones,
  type SavedZone,
} from '@/utils/savedZones'
import SceneDock from './SceneDock/SceneDock.vue'
import FloorOverview from './FloorOverview/FloorOverview.vue'

const route = useRoute()
const router = useRouter()
const layout = useLayoutStore()
const devices = useDeviceStore()
const robots = useRobotStore()
const session = useSessionStore()
const sample = [starterPlan()]
const preview = computed(() => !layout.home && layout.status === 'empty')
const floors = computed(() => preview.value ? sample : layout.floors)
const floorId = ref(typeof route.query.floor === 'string' ? route.query.floor : undefined)
// 初次打开优先看有设备的一层。显式选择全屋才展示层叠视图，避免楼板挡住设备。
const current = computed(() => {
  const list = floors.value
  if (floorId.value === '' && list.length > 1) return null
  return list.find(f => f.id === floorId.value) ??
    list.find(f => [...f.items, ...f.doorways, ...f.windows].some(item => item.id === route.query.item)) ??
    list.find(f => f.items.some(item => item.deviceId)) ?? list.find(f => f.rooms.length) ?? list[0] ?? null
})
const visible = computed(() => current.value ? [current.value] : floors.value)
const quiet = ref(false)
const viewTools = ref(false)
const noScene = ref(false)
const panel = ref<'environment' | 'robot' | 'devices' | 'command' | 'element' | 'floors' | null>(null)
const selection = ref<Selection | null>(null)
const elements = computed(() => visible.value.flatMap(floor =>
  [...floor.items, ...floor.doorways, ...floor.windows].map(item => ({ item, floor }))))
const chosen = computed(() => elements.value.find(({ item }) =>
  item.id === selection.value?.id && item.elementKind === selection.value?.kind))
const chosenLocation = computed(() => chosen.value ? elementLocation(chosen.value.floor, chosen.value.item) : '')
const deviceList = computed(() => devices.deviceList.filter(d => visible.value.some(f => f.id === d.floorId)))
const empty = computed(() => visible.value.every(f => !f.rooms.length && !f.walls.length && !f.items.length))
const needsSetup = computed(() => preview.value || empty.value)
const scenes = useSceneStore()
const envBusy = ref(false)
const roomChoice = ref('')
const visibleRooms = computed(() => visible.value.flatMap(f => f.rooms))
const environmentRoom = computed(() => {
  const rooms = visibleRooms.value
  const chosenRoom = deviceList.value.find(d => d.deviceId === chosen.value?.item.deviceId)?.roomId
  const last = rooms.find(r => r.id === roomChoice.value)
  const active = rooms.find(r => scenes.environment.some(e => e.roomId === r.id && e.automation?.enabled))
  const equipped = rooms.find(r => deviceList.value.some(d => d.roomId === r.id && d.typeId === 'builtin.air_conditioner'))
  return chosenRoom || last?.id || active?.id || equipped?.id || rooms[0]?.id
})
const summary = computed(() => scenes.environment.find(e => e.roomId === environmentRoom.value))
const now = ref(Date.now())
let freshnessClock = 0
function openEnvironment() {
  roomChoice.value = environmentRoom.value ?? ''
  envBusy.value = false
  panel.value = 'environment'
}
const floorLevels = computed(() => [...floors.value].reverse())

const Plan3D = defineAsyncComponent({
  loader: () => import('@/components/layout/Plan3D/Plan3D.vue'),
  delay: 200,
  timeout: 20000,
  loadingComponent: () => h('p', { class: 'empty', role: 'status' }, '正在打开全景…'),
  errorComponent: { setup() { noScene.value = true; return () => null } },
})

function changeFloor(id: string) {
  floorId.value = id
  viewTools.value = false
  close()
}
// 选中元素的归类：机器人开清扫面板，其余开通用控制卡。机器人状态与设备列表都要到首页挂载之后才加载，
// 深链却在 setup 阶段就跑 select()：两个来源都还不认识这台设备时先不开面板（避免先闪一下通用控制卡再跳清扫面板），
// 等任一来源到了再补判；机器人状态加载结束后仍不认识的按普通设备打开，不让这次点击石沉大海。
const deferredPick = ref<Selection | null>(null)
const robotsSettled = ref(false)
function pickedKind(target: Selection): 'robot' | 'device' | 'unknown' {
  const deviceId = elements.value.find(({ item }) => item.id === target.id && item.elementKind === target.kind)?.item.deviceId
  if (!deviceId) return 'device'
  const device = devices.devices[deviceId]
  if (robots.states[deviceId] || device?.typeId === ROBOT_TYPE_ID) return 'robot'
  return device ? 'device' : 'unknown'
}
function select(target: Selection | null): void {
  viewTools.value = false
  if (preview.value || quiet.value) return
  deferredPick.value = null
  if (target) {
    const kind = pickedKind(target)
    // 机器人没有可写的设备能力，通用控制卡上什么都点不了：点它直接打开清扫面板。
    if (kind === 'robot') {
      selection.value = null
      panel.value = 'robot'
      return
    }
    if (kind === 'unknown') {
      deferredPick.value = target
      selection.value = null
      panel.value = null
      return
    }
  }
  selection.value = target
  panel.value = noScene.value && chosen.value ? 'element' : null
}
// 只在来源的成员变化时补判（机器人每 tick 的位姿更新不算），避免深链选中的机器人状态到达前一直悬着。
watch([() => Object.keys(robots.states).join(), () => Object.keys(devices.devices).join(), robotsSettled], () => {
  if (deferredPick.value) select(deferredPick.value)
})
function openDevice(id: string) {
  const record = elements.value.find(({ item }) => item.deviceId === id)
  if (record) select({ kind: record.item.elementKind, id: record.item.id })
}
function close() {
  panel.value = null
  selection.value = null
}
watch([() => route.query.item, () => layout.home], ([itemId, home]) => {
  if (!home || typeof itemId !== 'string') return
  const owner = home.floors.find(f => [...f.items, ...f.windows, ...f.doorways].some(item => item.id === itemId))
  if (owner) floorId.value = owner.id
  const found = elements.value.find(({ item }) => item.id === itemId)
  if (found) select({ kind: found.item.elementKind, id: found.item.id })
  void router.replace({ name: 'home' })
}, { immediate: true })
watch(chosen, entry => { if (!entry && selection.value) close() })
watch(noScene, unavailable => { if (unavailable && chosen.value) panel.value = 'element' })
watch([panel, quiet], ([open, silent]) => {
  if (silent || open) viewTools.value = false
  if (silent || (open && open !== 'element')) selection.value = null
})
// 划区清扫：先切到俯视，可以连拖好几块矩形、也可以直接点房间，确认后按合并范围开始清扫；只在单层视图下可用。
const scene = ref<{ setOverhead: (top: boolean) => void } | null>(null)
const zoneMode = ref(false)
const pendingZones = ref<RobotZone[]>([])
const pendingRooms = ref<string[]>([])
const zonePending = computed(() => pendingZones.value.length > 0 || pendingRooms.value.length > 0)
// 只认当前楼层那台：全屋层叠视图没有俯视图层（forFloor(undefined) 会返回全部机器人），进去了也画不出东西。
const zoneRobot = computed(() => current.value ? robots.forFloor(current.value.id)[0] ?? null : null)
const zoneArmed = computed(() => zoneMode.value || zonePending.value)
// 按钮禁用时 title 写原因，可用时才介绍用法。
const zoneTitle = computed(() => {
  if (zoneArmed.value) return '划区清扫 · 拖出矩形或点一下房间，Esc 取消'
  if (!session.admin) return '只有住宅所有者能操作机器人'
  if (!current.value) return '先选择一个楼层，再划区清扫'
  if (!zoneRobot.value) return '当前楼层没有清扫机器人'
  return '划区清扫 · 切到俯视图拖矩形或点房间，只清扫选中的范围'
})
// 划区预览属于哪台机器人。取消时按它清预览：切换楼层也会触发取消，那时 zoneRobot 已经是新楼层的了。
const zonePlanRobot = ref<string | null>(null)
function clearPendingScope(): void {
  pendingZones.value = []
  pendingRooms.value = []
  robots.error = ''
  if (zonePlanRobot.value) robots.forgetPlan(zonePlanRobot.value)
  zonePlanRobot.value = null
}
function cancelZone(): void {
  zoneMode.value = false
  savingZone.value = false
  zoneConfirming.value = false
  clearPendingScope()
}
// 只带非空字段：roomIds 与 zones 都为空的对象等于整层，宁可不发。
function combinedScope(): RobotScope {
  const scope: RobotScope = {}
  if (pendingRooms.value.length) scope.roomIds = [...pendingRooms.value]
  if (pendingZones.value.length) scope.zones = [...pendingZones.value]
  return scope
}
function previewPending(): void {
  const robot = zoneRobot.value
  const scope = combinedScope()
  zonePlanRobot.value = robot?.deviceId ?? null
  if (robot && !scopeIsEmpty(scope)) void robots.preview(robot.deviceId, scope)
}
function toggleZoneMode(): void {
  if (zoneArmed.value) { cancelZone(); return }
  // 与按钮的禁用条件一致：成员只读，全屋层叠视图没有俯视图层；按钮禁用挡不住的调用路径也不会进到划区态。
  if (!session.admin || !zoneRobot.value || preview.value || quiet.value) return
  // 确认条复用全局 robots.error：面板里上一次失败的预览不该在刚进划区态时冒出来。
  robots.error = ''
  close()
  scene.value?.setOverhead(true)
  zoneMode.value = true
}
function onZoneDrawn(zone: RobotZone): void {
  // 多框划区：每拖一次追加一块，划区模式保持，预览按合并范围重算。
  pendingZones.value = [...pendingZones.value, zone]
  previewPending()
}
function onRoomPicked(roomId: string): void {
  // 点房间即扫：再点一次同一个房间取消它。
  pendingRooms.value = pendingRooms.value.includes(roomId)
    ? pendingRooms.value.filter(id => id !== roomId)
    : [...pendingRooms.value, roomId]
  if (!zonePending.value) {
    // 点在已选房间上取消后一无所剩：回到继续框选，不弹空确认条。
    robots.error = ''
    if (zonePlanRobot.value) robots.forgetPlan(zonePlanRobot.value)
    zonePlanRobot.value = null
    return
  }
  previewPending()
}
// 机器人正在执行任务时，确认条的「清扫」会顶掉当前任务：面板在这种情况下藏起了「开始清扫」，这里先确认再下发。
const zoneConfirming = ref(false)
const zoneBusyText = computed(() => zoneRobot.value ? ROBOT_STATUS_TEXT[zoneRobot.value.status] : '')
function requestCleanZone(): void {
  const robot = zoneRobot.value
  if (!robot || robots.busy) return
  if (robotActions(robot, true, true).start === 'hidden') { zoneConfirming.value = true; return }
  void cleanZone()
}
async function cleanZone(): Promise<void> {
  const robot = zoneRobot.value
  if (!robot || robots.busy) return
  const scope = combinedScope()
  if (scopeIsEmpty(scope)) return
  // 关掉确认弹窗再下发：失败原因显示在确认条里，不被弹窗盖住。
  zoneConfirming.value = false
  if (await robots.command(robot.deviceId, 'start', scope)) {
    // command 成功开始时已清掉预览，这里只收尾界面状态；不弹面板，用户刚在图上框了范围，留着图看它扫。
    zoneMode.value = false
    savingZone.value = false
    clearPendingScope()
  }
}
// 确认条上的范围说明：房间名在前、多框划区在后。
const zoneScopeLabel = computed(() => scopeLabel(
  { roomIds: [...pendingRooms.value], zones: pendingZones.value },
  (current.value?.rooms ?? []).map(room => ({ id: room.id, name: room.name })),
))
// 常用区域：按账号 + 楼层存 localStorage；点 chip 直接载入，× 直接删。
const savedList = ref<SavedZone[]>([])
const savingZone = ref(false)
const zoneName = ref('')
const zoneNameInput = ref<HTMLInputElement | null>(null)
const savedKey = computed(() => savedZoneKey(session.user?.id, current.value?.id ?? ''))
watch([zoneMode, savedKey], ([active]) => {
  savedList.value = active ? loadSavedZones(browserStore, savedKey.value) : []
})
function applySavedZone(saved: SavedZone): void {
  if (!zoneRobot.value || preview.value || quiet.value) return
  pendingZones.value = saved.zones.map(zone => ({ ...zone }))
  pendingRooms.value = [...saved.roomIds]
  previewPending()
}
function dropSavedZone(id: string): void {
  const list = removeSavedZone(loadSavedZones(browserStore, savedKey.value), id)
  writeSavedZones(browserStore, savedKey.value, list)
  savedList.value = list
}
function revealZoneSave(): void {
  // 默认名称就用范围说明（房间在前、矩形在后），改起来最省事。
  zoneName.value = zoneScopeLabel.value
  savingZone.value = true
  void nextTick(() => zoneNameInput.value?.focus())
}
function saveCurrentZone(): void {
  const name = zoneName.value.trim()
  // 存的是整个范围：矩形和点选的房间一起存，载入时原样恢复。
  if (!name || !zonePending.value) return
  const list = saveSavedZone(loadSavedZones(browserStore, savedKey.value), {
    name, zones: [...pendingZones.value], roomIds: [...pendingRooms.value],
  })
  writeSavedZones(browserStore, savedKey.value, list)
  savedList.value = list
  savingZone.value = false
  zoneName.value = ''
}
watch(current, () => { if (zoneArmed.value) cancelZone() })
// 顶栏「清扫」胶囊显示当前楼层那台（全屋层叠视图退回第一台）；多台时 title 列出每台的名字与电量。
const capsuleRobot = computed(() => robots.forFloor(current.value?.id)[0] ?? robots.list[0])
const capsuleTitle = computed(() => robots.list.length > 1
  ? '清扫机器人 · ' + robots.list.map(robot => `${robot.name} ${Math.round(robot.batteryPercent)}%`).join(' · ')
  : (capsuleRobot.value?.name ?? '') + ' · 清扫机器人')
// 中文指令执行后关掉对话框：执行的是机器人就打开清扫面板（与物品页执行后定位到设备行对齐），普通设备保持原样。
const commandTarget = ref('')
function closeCommand(): void {
  const id = commandTarget.value
  commandTarget.value = ''
  close()
  if (id && (robots.states[id] || devices.devices[id]?.typeId === ROBOT_TYPE_ID)) panel.value = 'robot'
}
function onEscape(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    // 确认弹窗自己处理 Esc（关掉弹窗、保留框选内容），不再顺带退出划区。
    if (zoneConfirming.value) return
    // 正在输入常用区域名称时先收起输入框，再退划区模式。
    if (savingZone.value) { savingZone.value = false; return }
    if (zoneArmed.value) { cancelZone(); return }
    quiet.value = false
    viewTools.value = false
  }
}
onMounted(() => {
  freshnessClock = window.setInterval(() => { now.value = Date.now() }, 30_000)
  window.addEventListener('keydown', onEscape)
  robots.subscribe()
  void robots.load().then(() => { robotsSettled.value = true })
  if (layout.home) void layout.syncHome()
})
// 机器人收尾提示：任务从运行中回到待机或不可达时弹一次结果；用户自己点的停止不提示。
const robotNotice = ref('')
let robotNoticeTimer = 0
const robotStatuses = new Map<string, RobotStatus>()
watch(() => robots.states, states => {
  for (const [id, state] of Object.entries(states)) {
    const before = robotStatuses.get(id)
    robotStatuses.set(id, state.status)
    if (!before || !taskActive(before) || taskActive(state.status) || state.message.startsWith('已停止')) continue
    robotNotice.value = state.status === 'idle' && state.message.startsWith('清扫完成')
      ? `${state.name}清扫完成，覆盖 ${areaM2(state.coveredCells, state.cellCm)} m²`
      : `${state.name}：${state.message}`
    window.clearTimeout(robotNoticeTimer)
    robotNoticeTimer = window.setTimeout(() => { robotNotice.value = '' }, 6000)
  }
}, { deep: true })
onUnmounted(() => {
  window.clearInterval(freshnessClock)
  window.clearTimeout(robotNoticeTimer)
  window.removeEventListener('keydown', onEscape)
})
</script>

<template>
  <section class="panorama" :class="{ 'panorama--quiet': quiet, 'panorama--environment': panel === 'environment' || panel === 'robot' }" aria-label="全景首页">
    <p v-if="robotNotice" class="notice panorama__notice" role="status">{{ robotNotice }}</p>
    <template v-if="floors.length">
      <div class="panorama__view" :class="{ 'panorama__view--tools': viewTools }">
        <Plan3D v-if="!noScene" :key="String(preview)" ref="scene" :floors="visible" :has-floors="floors.length > 1" panorama :preview="preview" :quiet="quiet"
          @details="id => router.push({ name: 'items', query: { item: id } })"
          :selection="selection" @floor="changeFloor" @pick="select" @unavailable="noScene = true"
          :zone-active="zoneMode" :pending-zones="pendingZones" :pending-room-ids="pendingRooms"
          @zone-drawn="onZoneDrawn" @room-picked="onRoomPicked" />
        <FloorOverview v-else :floors="visible" :preview="preview || quiet" @floor="changeFloor" @pick="select" />
      </div>
      <div class="panorama__tools">
        <template v-if="!quiet && !preview">
          <AppButton v-if="visibleRooms.length" class="panorama__weather" :class="{ 'panorama__weather--auto': summary?.automation?.enabled }" aria-label="房间环境"
            :title="(summary?.roomName || '') + ' · 房间环境'" @click="openEnvironment">
            <AppIcon name="temperature" :size="19" />
            <span>环境</span>
            <b v-if="summary && !isStale(summary, now) && summary.indoorTemperature != null">{{ summary.indoorTemperature }}°</b>
          </AppButton>
          <AppButton v-if="robots.list.length" class="panorama__weather" aria-label="清扫机器人"
            :class="{ 'panorama__weather--auto': !!capsuleRobot && taskActive(capsuleRobot.status) }"
            :title="capsuleTitle" @click="panel = 'robot'">
            <AppIcon name="robot" :size="19" />
            <span>清扫</span>
            <b>{{ Math.round(capsuleRobot?.batteryPercent ?? 0) }}%</b>
          </AppButton>
          <AppButton v-if="robots.list.length" class="panorama__weather" :class="{ 'panorama__weather--auto': zoneArmed }"
            aria-label="划区清扫" :aria-pressed="zoneArmed" :disabled="!session.admin || !zoneRobot || preview || quiet"
            :title="zoneTitle" @click="toggleZoneMode">
            <AppIcon name="frame" :size="18" /><span>划区</span>
          </AppButton>
          <AppButton aria-label="中文指令" title="中文指令" @click="panel = 'command'">
            <AppIcon name="command" :size="18" /><span>中文指令</span>
          </AppButton>
          <AppButton aria-label="查看设备" title="查看设备" @click="panel = 'devices'">
            <AppIcon name="device" :size="18" /><span>设备</span><b>{{ deviceList.length }}</b>
          </AppButton>
        </template>
        <AppButton v-if="!noScene && !quiet" class="panorama__view-toggle" aria-label="视角工具" title="视角工具"
          :aria-expanded="viewTools" aria-controls="camera-tools" @click="selection = null; viewTools = !viewTools">
          <AppIcon :name="viewTools ? 'close' : 'panorama'" :size="19" /><span>视角</span>
        </AppButton>
        <AppButton :aria-label="quiet ? '退出沉浸' : '沉浸浏览'" :title="quiet ? '退出沉浸' : '沉浸浏览'"
          :aria-pressed="quiet" @click="quiet = !quiet">
          <AppIcon :name="quiet ? 'close' : 'focus'" :size="18" />
        </AppButton>
      </div>
      <template v-if="!quiet">
        <div class="panorama__title">
          <AppButton v-if="floors.length > 1" class="panorama__switch" aria-label="选择楼层"
            @click="panel = 'floors'">
            <AppIcon name="layers" :size="18" />
            <span>{{ current?.name ?? '全屋' }}</span>
            <AppIcon name="next" :size="14" />
          </AppButton>
          <strong :class="{ panorama__current: floors.length > 1 }">{{ current?.name ?? '全屋' }}</strong>
          <span v-if="!preview">{{ current ? '' : floors.length + ' 层 · ' }}{{ roomCount(visible) }} 个房间</span>
        </div>
        <nav v-if="floors.length > 1" class="panorama__levels" aria-label="浏览楼层">
          <AppButton :variant="current ? 'ghost' : 'soft'" :aria-pressed="!current" @click="changeFloor('')">
            <AppIcon name="layers" :size="16" />全屋
          </AppButton>
          <AppButton v-for="floor in floorLevels" :key="floor.id" :title="floor.name"
            :variant="floor === current ? 'soft' : 'ghost'" :aria-pressed="floor === current" @click="changeFloor(floor.id)">
            <span>{{ floor.name }}</span>
          </AppButton>
        </nav>
      </template>
      <div v-if="needsSetup && !quiet" class="panorama__welcome">
        <p v-if="preview">这是参考户型。你的账号还没有住宅。</p>
        <p v-else>{{ current ? current.name : '我的家' }}还没有房间。{{ layout.dirty ? '全景会在保存后更新。' : '' }}</p>
        <RouterLink v-if="session.admin" :to="{ name: 'plan', query: current && !preview ? { floor: current.id } : {} }">
          {{ preview ? '创建我的户型' : '前往户型设计' }} <AppIcon name="next" :size="16" />
        </RouterLink>
      </div>
      <div v-if="layout.home" v-show="!quiet"><SceneDock /></div>
      <!-- 划区相关的底部叠层：常用区域、引导、确认条。宽屏各自绝对定位；划区态改成贴在场景坞上方的纵向堆叠，互不遮挡也不压场景坞。 -->
      <div class="panorama__zone-ui" :class="{ 'panorama__zone-ui--stack': zoneArmed }">
        <div v-if="zoneMode && !quiet && savedList.length" class="panorama__saved" aria-label="常用区域">
          <span v-for="saved in savedList" :key="saved.id" class="panorama__chip">
            <button type="button" :title="'载入 ' + saved.name" @click="applySavedZone(saved)">{{ saved.name }}</button>
            <button type="button" class="panorama__chip-x" :aria-label="'删除 ' + saved.name" title="删除"
              @click.stop="dropSavedZone(saved.id)">×</button>
          </span>
        </div>
        <p v-if="!quiet && !noScene && !needsSetup" class="panorama__guide" :class="{ 'panorama__guide--zone': zoneMode }">
          <template v-if="zoneMode"><span class="panorama__guide-long">拖出矩形框选区域，或点一下某个房间 · Esc 取消</span><span class="panorama__guide-short">拖出矩形或点房间 · Esc 取消</span></template>
          <template v-else>拖动旋转 · 滚轮缩放 · 点设备调节</template>
        </p>
        <div v-if="zonePending && !quiet" class="panorama__zonebar" role="group" aria-label="划区清扫确认">
          <strong>清扫范围 {{ zoneScopeLabel }}</strong>
          <!-- 框到了地板外或全被家具占住时预览会报错，原因直接显示在确认条里。 -->
          <small v-if="robots.error" role="status">{{ robots.error }}</small>
          <!-- 框出矩形或点选了房间就能存为常用；默认名称就是范围说明。 -->
          <template v-if="zonePending">
            <input v-if="savingZone" ref="zoneNameInput" v-model="zoneName" class="panorama__zone-name"
              placeholder="常用区域名称" maxlength="24" @keydown.enter.prevent="saveCurrentZone"
              @keydown.esc.stop.prevent="savingZone = false" />
            <AppButton v-else size="sm" variant="ghost" @click="revealZoneSave">存为常用</AppButton>
            <AppButton v-if="savingZone" size="sm" variant="primary" :disabled="!zoneName.trim()" @click="saveCurrentZone">保存</AppButton>
          </template>
          <AppButton size="sm" variant="primary" :disabled="!zoneRobot || !!robots.busy" @click="requestCleanZone">
            {{ pendingZones.length ? '清扫此区域' : '清扫此房间' }}
          </AppButton>
          <AppButton size="sm" variant="ghost" @click="cancelZone">取消</AppButton>
        </div>
      </div>
    </template>
    <div v-else-if="layout.status === 'error'" class="empty">
      <p role="alert">{{ layout.error }}</p>
      <AppButton @click="layout.initialize(true)">重新打开</AppButton>
    </div>
    <p v-else class="empty" role="status">正在打开我的家…</p>

    <AppDialog v-if="panel === 'environment'" class="panorama__environment" title="房间环境"
      size="compact" :busy="envBusy" @close="close">
      <RoomEnvironment :initial-room="roomChoice" :floor-id="current?.id"
        @room="roomChoice = $event" @busy="envBusy = $event" />
    </AppDialog>
    <AppDialog v-if="panel === 'robot'" class="panorama__environment" title="清扫机器人"
      size="compact" :busy="!!robots.busy" @close="close">
      <RobotCleaning :floor-id="current?.id" />
    </AppDialog>
    <AppDialog v-if="panel === 'floors'" size="compact" title="选择楼层" @close="close">
      <AppButton class="panorama__row" :variant="current ? 'ghost' : 'soft'" @click="changeFloor('')">
        <strong>全屋</strong><span>{{ floors.length }} 层</span>
      </AppButton>
      <AppButton v-for="floor in floorLevels" :key="floor.id" class="panorama__row"
        :variant="floor === current ? 'soft' : 'ghost'" @click="changeFloor(floor.id)">
        <strong>{{ floor.name }}</strong><span>{{ floor.rooms.length }} 个房间</span>
      </AppButton>
    </AppDialog>
    <AppDialog v-if="panel === 'devices'" :title="(current?.name || '全屋') + '设备'" @close="close">
      <p v-if="devices.error" role="alert" class="notice notice--error">{{ devices.error }}</p>
      <p v-if="!deviceList.length" class="empty">此处尚未布置智能设备。</p>
      <AppButton v-for="d in deviceList" :key="d.deviceId" class="panorama__row" variant="ghost"
        @click="openDevice(d.deviceId)">
        <strong>{{ d.name }}<small>{{ locationLabel(layout.floors, d) }}</small></strong>
        <span>{{ deviceSummary(d) }}</span><AppIcon name="next" :size="16" />
      </AppButton>
    </AppDialog>
    <AppDialog v-if="panel === 'element' && chosen" :title="chosenLocation" size="compact" @close="close">
      <DeviceControlPanel v-if="chosen.item.deviceId" :device-id="chosen.item.deviceId" />
      <div v-else>
        <strong>{{ chosen.item.name }}</strong>
        <p v-if="chosen.item.elementKind === 'item'" class="hint">
          {{ chosen.item.dimensions.widthCm }} × {{ chosen.item.dimensions.depthCm }} × {{ chosen.item.dimensions.heightCm }} 厘米
        </p>
        <p v-else class="hint">宽 {{ chosen.item.widthCm }} 厘米 · 高 {{ chosen.item.heightCm }} 厘米</p>
      </div>
    </AppDialog>
    <CommandDialog v-if="panel === 'command'" @select="commandTarget = $event" @close="closeCommand" />
    <AppDialog v-if="zoneConfirming" title="确认开始新清扫" size="compact" @close="zoneConfirming = false">
      <p>扫地机器人{{ zoneBusyText }}，开始新任务会先结束当前任务。仍要开始？</p>
      <template #footer>
        <AppButton @click="zoneConfirming = false">取消</AppButton>
        <AppButton variant="primary" @click="cleanZone">仍要开始</AppButton>
      </template>
    </AppDialog>
  </section>
</template>

<style scoped lang="scss" src="./HomePage.scss"></style>
