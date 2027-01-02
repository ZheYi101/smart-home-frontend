<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import AppIcon from '@/components/ui/AppIcon/AppIcon.vue'
import DeviceControlPanel from '@/components/devices/DeviceControlPanel/DeviceControlPanel.vue'
import DeviceSimulation from '@/components/devices/DeviceSimulation/DeviceSimulation.vue'
import CommandDialog from '@/components/devices/CommandDialog/CommandDialog.vue'
import { useCatalogStore } from '@/stores/catalog'
import { useSessionStore } from '@/stores/session'
import { deviceSummary } from '@/utils/deviceDisplay'
import { inventoryFloors, inventoryRows, matchesRow, type InventoryRow } from '@/utils/inventory'
import { ROBOT_TYPE_ID } from '@/types/robot'
import { useDeviceStore } from '@/stores/devices'
import { useLayoutStore } from '@/stores/layout'
import ItemTransfer from './ItemTransfer/ItemTransfer.vue'

const session = useSessionStore()
const store = useLayoutStore()
const catalog = useCatalogStore()
const deviceStore = useDeviceStore()
const router = useRouter()
const route = useRoute()
const { floor, dirty, saving, loading } = storeToRefs(store)
const { devices } = storeToRefs(deviceStore)
const transfer = ref<InstanceType<typeof ItemTransfer> | null>(null)
const defaults = {
  floor: '', room: '', category: '', kind: '', keyword: '', devices: false, deviceType: '', type: '',
}
const filters = reactive({ ...defaults })
const showFilters = ref(false)
const notice = ref('')
const commandOpen = ref(false)
const afterCommand = ref('')
const selectedId = ref('')
const confirming = ref(false)
const levels = computed(() => inventoryFloors(store.floors, store.floor, dirty.value ? store.draft : null))
const rooms = computed(() => levels.value
  .filter(f => !filters.floor || filters.floor === f.id)
  .flatMap(f => f.rooms.map(room => ({
    id: room.id,
    label: filters.floor || levels.value.length === 1 ? room.name : f.name + ' · ' + room.name,
  }))))
const rows = computed(() => inventoryRows(levels.value, catalog.itemTypesById))
const categories = computed(() => [...new Set(rows.value.map(row => row.category))])
const visibleRows = computed(() => rows.value.filter(row => matchesRow(row, filters)))
const selected = computed(() => rows.value.find(row => row.id === selectedId.value))
const currentDevice = computed(() => selected.value?.deviceId ? devices.value[selected.value.deviceId] : null)
const robotDevice = computed(() => currentDevice.value?.typeId === ROBOT_TYPE_ID)
const selectedType = computed(() => catalog.itemTypesById.get(filters.type))
const controlCount = computed(() => visibleRows.value.filter(row => !!row.deviceId).length)
const filtered = computed(() => Object.values(filters).some(Boolean))
const extra = computed(() => !!(filters.kind || filters.category || filters.deviceType))
const activeFilters = computed(() => [filters.floor, filters.room, filters.kind, filters.category, filters.deviceType].filter(Boolean).length)
const otherDraft = computed(() => dirty.value && floor.value?.id !== selected.value?.floorId)

watch(() => route.query, query => {
  filters.type = typeof query.template === 'string' ? query.template : ''
  filters.devices = query.devices === '1'
  filters.deviceType = typeof query.deviceType === 'string' ? query.deviceType : ''
  if (filters.deviceType) showFilters.value = true
}, { immediate: true })

watch(() => route.query.item, id => {
  if (typeof id !== 'string') return
  selectedId.value = id
  void router.replace({ name: 'items' })
}, { immediate: true })

function reset() {
  Object.assign(filters, defaults)
  if (Object.keys(route.query).length) void router.replace({ name: 'items' })
}
function detail(row?: InventoryRow) {
  confirming.value = false
  selectedId.value = row?.id ?? ''
}
function closeCommand() {
  commandOpen.value = false
  if (afterCommand.value) {
    const row = rows.value.find(entry => entry.deviceId === afterCommand.value)
    if (row) detail(row)
    afterCommand.value = ''
  }
}

async function prepare(row: InventoryRow) {
  if (!session.admin || loading.value || saving.value) return false
  if (floor.value?.id !== row.floorId && !(await store.setFloor(row.floorId))) return false
  const current = rows.value.find(item => item.id === row.id && item.floorId === row.floorId)
  if (!current || current.name !== row.name || current.deviceId !== row.deviceId || current.kind !== row.kind) {
    notice.value = '物品已变化，请再次核对。'
    return false
  }
  return true
}

async function locate(row: InventoryRow) {
  if (!session.admin) {
    await router.push({ name: 'home', query: { floor: row.floorId, item: row.id } })
    return
  }
  if (await prepare(row)) {
    store.select(row.kind, row.id)
    await router.push({ name: 'plan' })
  } else detail()
}
async function copy(row: InventoryRow) {
  const ok = await prepare(row)
  detail()
  if (ok) transfer.value?.copyRow(row.id)
}
async function remove(row: InventoryRow) {
  if (!confirming.value) {
    confirming.value = true
    return
  }
  const ok = await prepare(row)
  detail()
  if (!ok) return
  if (row.kind === 'item') store.removeItem(row.id)
  else store.removeOpening(row.kind, row.id)
  if (store.error) {
    notice.value = store.error
    return
  }
  const saved = await store.save()
  notice.value = saved ? row.name + '已删除并同步到户型布局。'
    : store.error || '删除未保存，请重试。'
}
async function save() {
  const ok = await store.save()
  notice.value = ok ? (dirty.value ? '仍有后续改动待保存。' : '布局已保存。') : ''
}
</script>

<template>
  <div class="app-page items" :class="{ 'items--expanded': showFilters }">
    <header class="items__toolbar">
      <input v-model="filters.keyword" class="input items__search" type="search" aria-label="搜索物品与设备" placeholder="搜索名称、模板或房间" />
      <select v-model="filters.floor" class="select" aria-label="所在楼层" @change="filters.room = ''">
        <option value="">全部楼层</option>
        <option v-for="level in levels" :key="level.id" :value="level.id">{{ level.name }}</option>
      </select>
      <select v-model="filters.room" class="select" aria-label="所在房间">
        <option value="">全部房间</option>
        <option v-for="room in rooms" :key="room.id" :value="room.id">{{ room.label }}</option>
      </select>
      <label class="items__check">
        <input v-model="filters.devices" type="checkbox" />仅看设备
      </label>
      <AppButton class="items__expand" size="sm" :variant="extra ? 'soft' : 'ghost'" :aria-expanded="showFilters" @click="showFilters = !showFilters">
        <span class="items__wide">{{ showFilters ? '收起筛选' : '更多筛选' }}{{ !showFilters && extra ? ' · 已选' : '' }}</span>
        <span class="items__compact">{{ showFilters ? '收起' : '筛选' }}{{ activeFilters ? ' · ' + activeFilters : '' }}</span>
        <AppIcon class="items__compact" name="manage" :size="16" />
      </AppButton>
      <div class="items__actions">
        <AppButton class="items__command" size="sm" @click="commandOpen = true"><AppIcon name="command" :size="16" />中文指令</AppButton>
        <AppButton v-if="session.admin" aria-label="从模板布置" title="从模板布置" class="items__add" size="sm" variant="primary" @click="router.push({ name: 'catalog', query: { floor: filters.floor || undefined } })">
          <AppIcon class="items__compact" name="plus" :size="20" />
          <span class="items__wide">从模板布置</span>
        </AppButton>
      </div>
      <div v-if="showFilters" class="items__filters">
        <select v-model="filters.kind" class="select" aria-label="元素种类">
          <option value="">全部种类</option>
          <option value="item">物品</option>
          <option value="doorway">门洞</option>
          <option value="window">窗户</option>
        </select>
        <select v-model="filters.category" class="select" aria-label="模板类别">
          <option value="">全部类别</option>
          <option v-for="category in categories" :key="category" :value="category">{{ category }}</option>
        </select>
        <select v-model="filters.deviceType" class="select" aria-label="设备类型">
          <option value="">全部设备类型</option>
          <option v-for="type in catalog.deviceTypes" :key="type.id" :value="type.id">{{ type.name }}</option>
        </select>
        <AppButton size="sm" variant="ghost" @click="deviceStore.load()">刷新设备</AppButton>
      </div>
    </header>
    <div v-if="dirty && session.admin" class="notice notice--warn items__draft">
      <span>{{ floor?.name }}有未保存的布局。导入、复制或编辑其他楼层前请先保存。</span>
      <div>
        <AppButton size="sm" :disabled="!store.canUndo || saving" @click="store.undo(); notice = ''">撤销</AppButton>
        <AppButton size="sm" variant="primary" :loading="saving" @click="save">保存布局</AppButton>
      </div>
    </div>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <p v-if="store.error || deviceStore.error || catalog.error" role="alert" class="notice notice--error">
      {{ store.error || deviceStore.error || catalog.error }}
    </p>

    <section class="panel items__panel">
      <div class="panel__head">
        <div class="items__total">
          <h2 class="panel__title">{{ selectedType?.name || '空间清单' }}</h2>
          <span class="hint">{{ visibleRows.length }} 项 · {{ controlCount }} 台设备</span>
          <AppButton v-if="filtered" size="sm" class="items__clear" variant="ghost" @click="reset">清除筛选</AppButton>
        </div>
        <div class="items__actions items__transfer">
          <ItemTransfer ref="transfer" :scope="filters.floor" @notice="notice = $event" />
        </div>
      </div>
      <div v-if="loading && !floor" class="empty">正在打开布局…</div>
      <div v-else-if="!visibleRows.length" class="empty">
        <p>{{ filtered ? '没有符合条件的物品。' : '还没有布置物品。' }}</p>
        <AppButton v-if="filtered" size="sm" variant="secondary" @click="reset">查看全部物品</AppButton>
        <AppButton v-else-if="session.admin" size="sm" @click="router.push({ name: 'plan' })">进入户型设计</AppButton>
      </div>
      <div v-else class="items__table-wrap">
        <table class="items__table">
          <thead>
            <tr><th>名称</th><th>类别</th><th>所在位置</th><th>模板</th><th>设备状态</th><th aria-label="详情"></th></tr>
          </thead>
          <tbody>
            <tr v-for="row in visibleRows" :key="row.id" @click="detail(row)">
              <td>
                <button type="button" class="items__name" @click.stop="detail(row)">{{ row.name }}</button>
              </td>
              <td>{{ row.category }}</td>
              <td>{{ row.floorName }} · {{ row.room }}</td>
              <td class="items__mono">{{ row.template || '—' }}</td>
              <td>
                <span v-if="row.deviceId" :class="['pill', devices[row.deviceId]?.online ? 'pill--good' : 'pill--warn']">
                  {{ deviceSummary(devices[row.deviceId]) }}
                </span>
                <span v-else class="hint">{{ row.deviceTypeId ? '保存后启用' : '—' }}</span>
              </td>
              <td><AppIcon name="next" :size="15" /></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <CommandDialog v-if="commandOpen" @select="afterCommand = $event" @close="closeCommand" />
    <AppDialog v-if="selected" :title="selected.name" :busy="loading" @close="detail()">
      <div class="items__info">
        <p><AppIcon name="pin" :size="16" />{{ selected.floorName }} · {{ selected.room }} · {{ selected.location }}</p>
        <p v-if="selected.template">
          <AppIcon name="box" :size="16" />{{ selected.template }}
          <RouterLink v-if="session.admin" :to="{ name: 'catalog', query: { template: selected.itemTypeId, floor: selected.floorId } }">查看模板</RouterLink>
        </p>
      </div>
      <template v-if="currentDevice">
        <!-- 机器人没有可写的设备能力，通用控制卡上什么都点不了：这里指路到首页的清扫面板（深链会直接打开它）。 -->
        <div v-if="robotDevice" class="items__robot">
          <p class="hint">扫地机器人在首页操作：开始、暂停、回充、划区清扫和清扫记录都在首页的清扫面板里。</p>
          <RouterLink :to="{ name: 'home', query: { floor: selected.floorId, item: selected.id } }">去首页操作 <AppIcon name="next" :size="16" /></RouterLink>
        </div>
        <DeviceControlPanel v-else :key="currentDevice.deviceId" :device-id="currentDevice.deviceId" />
        <DeviceSimulation v-if="session.admin" :key="'sim-' + currentDevice.deviceId" :device-id="currentDevice.deviceId" />
      </template>
      <p v-else-if="selected.deviceId" class="hint">设备状态暂不可用，请稍后重试。</p>
      <p v-else-if="selected.deviceTypeId" class="hint">保存布局后即可控制这台设备。</p>
      <p v-if="otherDraft" class="notice notice--warn">请先保存 {{ floor?.name }} 的草稿，再修改这一层。</p>
      <p v-if="confirming" class="notice notice--warn" role="alert">
        确认删除{{ selected.floorName }}的“{{ selected.name }}”？删除后立即保存。
        {{ selected.deviceId ? '关联的设备也会一并删除。' : '' }}
      </p>
      <template #footer>
        <AppButton v-if="confirming" size="sm" @click="confirming = false">取消</AppButton>
        <AppButton v-if="session.admin" size="sm" variant="danger" :disabled="otherDraft || loading || saving"
          @click="remove(selected)">{{ confirming ? '确认删除' : '删除' }}</AppButton>
        <template v-if="!confirming">
          <AppButton v-if="session.admin && selected.kind === 'item'" size="sm" :disabled="dirty || saving || loading" @click="copy(selected)">复制</AppButton>
          <AppButton size="sm" variant="primary" :disabled="otherDraft || saving || loading" @click="locate(selected)">
            {{ session.admin ? '在户型中定位' : '在全景中查看' }}
          </AppButton>
        </template>
      </template>
    </AppDialog>
  </div>
</template>

<style scoped lang="scss" src="./ItemsPage.scss"></style>
