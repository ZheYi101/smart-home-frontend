<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import { useCatalogStore } from '@/stores/catalog'
import { useSessionStore } from '@/stores/session'
import { useLayoutStore } from '@/stores/layout'
import { copyItem, readItems, importProblem } from '@/utils/itemTransfer'
import { exportFloorItems } from '@/services/layout'
import { adjacentRoomIds, doorwayRoomPair, wallLength, wallItemRooms } from '@/utils/geometry'
import type { Item, LayoutElement, Opening, WallPosition } from '@/types/layout'

const props = defineProps<{ scope: string }>()
const emit = defineEmits<{ notice: [message: string] }>()
const store = useLayoutStore()
const session = useSessionStore()
const catalogStore = useCatalogStore()
const { floor, items, rooms, dirty, saving, loading, floors } = storeToRefs(store)
const fileTarget = ref('')
const choosing = ref<'import' | 'export' | null>(null)
const busy = computed(() => dirty.value || loading.value || saving.value || !floor.value)
const copyMode = ref(false)
const copyIds = ref<string[]>([])
const importing = ref(false)
const importError = ref('')
const showImport = ref(false)
const importPreview = ref<LayoutElement[]>([])
const picking = ref(false)
const included = ref<boolean[]>([])
const chosen = computed(() => importPreview.value.flatMap((item, index) =>
  included.value[index] ? [{ item, copyId: copyIds.value[index] }] : []))
const fileInput = ref<HTMLInputElement | null>(null)

function choose(action: 'import' | 'export') {
  if (!floor.value || busy.value) return
  fileTarget.value = props.scope || floor.value.id
  if (!props.scope && floors.value.length > 1) choosing.value = action
  else void start(action)
}

async function start(action: 'import' | 'export') {
  if (!fileTarget.value || busy.value) return
  choosing.value = null
  if (action === 'import') {
    fileInput.value?.click()
    return
  }
  await downloadJson()
}

async function downloadJson(): Promise<void> {
  const target = floors.value.find(f => f.id === fileTarget.value)
  if (!target) return
  try {
    const payload = await exportFloorItems(target.id)
    if (!payload.items.length) {
      emit('notice', target.name + '还没有可导出的物品。')
      return
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `items-${target.name}.json`
    link.click()
    URL.revokeObjectURL(url)
    const openings = payload.items.filter(item => item.elementKind !== 'item').length
    emit('notice', target.name + '已导出 ' + payload.items.length + ' 件物品，含 ' + openings + ' 个门窗。场景与设备状态留在原户型。')
  } catch (cause) {
    emit('notice', cause instanceof Error ? cause.message : '导出失败')
  }
}

async function onFileChosen(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  importError.value = ''
  try {
    const batch = readItems(await file.text())
    if (busy.value || (fileTarget.value !== floor.value?.id && !(await store.setFloor(fileTarget.value)))) {
      throw new Error('请先保存当前楼层，再重新选择导入文件。')
    }
    preview(batch, false)
  } catch (cause) {
    importError.value = cause instanceof Error ? cause.message : '无法读取文件'
  }
  ;(event.target as HTMLInputElement).value = ''
}

function preview(batch: LayoutElement[], copy: boolean) {
  importError.value = ''
  picking.value = batch.length > 1
  included.value = batch.map(() => true)
  copyMode.value = copy
  copyIds.value = batch.map(item => copyItem(item).id)
  importPreview.value = batch.map(item => ({ ...item, deviceId: null }))
  for (const item of importPreview.value) {
    if (item.elementKind !== 'item') resolveOpening(item)
    else if (item.anchorType === 'wall') resolveWall(item)
  }
  showImport.value = true
}

function copyRow(id: string) {
  const item = items.value.find(entry => entry.id === id)
  if (item) preview([{ ...item, name: item.name + ' 副本', position: { ...item.position } }], true)
}

function candidates(item: Item) {
  const wall = store.wallById(item.wallId)
  if (!wall) return []
  return wallItemRooms(rooms.value, wall, (item.position as WallPosition).offsetCm,
    item.dimensions.widthCm, item.dimensions.depthCm)
}

function resolveWall(item: Item) {
  if (!store.wallById(item.wallId)) item.wallId = null
  const options = candidates(item)
  if (!options.some(room => room.id === item.roomId)) item.roomId = options.length === 1 ? options[0].id : ''
}

function adjacent(entry: Opening) {
  const wall = store.wallById(entry.wallId)
  if (!wall) return []
  const sides = adjacentRoomIds(rooms.value, wall, entry.offsetCm, entry.widthCm)
  return rooms.value.filter(r => r.id === sides.positive || r.id === sides.negative)
}

function resolveOpening(entry: Opening) {
  const wall = store.wallById(entry.wallId)
  if (!wall) entry.wallId = ''
  if (entry.elementKind === 'doorway') {
    entry.roomIds = wall ? doorwayRoomPair(rooms.value, wall, entry.offsetCm, entry.widthCm) ?? [] : []
  } else {
    const options = adjacent(entry)
    if (!options.some(r => r.id === entry.roomId)) entry.roomId = options.length === 1 ? options[0].id : null
  }
}

function includeAll(value: boolean) {
  included.value = importPreview.value.map(() => value)
}

const problem = computed(() => {
  const known = new Set(store.floors.flatMap(f => [...f.items, ...f.doorways, ...f.windows].map(el => el.id)))
  const openings: Opening[] = []
  for (const [index, { item: entry }] of chosen.value.entries()) {
    const label = '第 ' + (index + 1) + ' 件「' + entry.name + '」'
    if (!copyMode.value && known.has(entry.id)) return label + '编号已有记录，如需副本请选择复制模式。'
    known.add(entry.id)
    if (!catalogStore.itemTypesById.has(entry.itemTypeId)) return label + '模板不存在，请核对文件。'
    if (!entry.name.trim()) return label + '请填写名称。'
    if (entry.elementKind !== 'item') {
      const wall = store.wallById(entry.wallId)
      if (!wall) return label + '请选择目标墙段。'
      if (!Number.isFinite(entry.offsetCm) || entry.offsetCm < entry.widthCm / 2 ||
        entry.offsetCm + entry.widthCm / 2 > wallLength(wall) + .01) return label + '开口超出墙段。'
      if (entry.elementKind === 'doorway' && entry.roomIds.length !== 2) return label + '门洞须连接两个房间。'
      const clash = openings.find(other => other.wallId === entry.wallId &&
        Math.abs(other.offsetCm - entry.offsetCm) < (other.widthCm + entry.widthCm) / 2 - .01 &&
        Math.min(other.bottomCm + other.heightCm, entry.bottomCm + entry.heightCm) -
          Math.max(other.bottomCm, entry.bottomCm) > .01)
      if (clash) return label + '与本次导入的「' + clash.name + '」重叠，请调整位置。'
      openings.push(entry)
      if (store.openingConflict(entry.wallId, entry.offsetCm, entry.widthCm, entry.bottomCm, entry.heightCm)) {
        return label + '与已有门窗重叠，请调整沿墙位置。'
      }
    } else if (entry.anchorType === 'wall') {
      if (!entry.wallId) return label + '请选择目标墙段。'
      if (!candidates(entry).some(room => room.id === entry.roomId)) return label + '请核对沿墙位置并选择相邻房间。'
    }
  }
  return ''
})

async function confirmImport(): Promise<void> {
  if (problem.value || !chosen.value.length || picking.value || importing.value) return
  importing.value = true
  importError.value = ''
  const batch = chosen.value.map(({ item, copyId }) =>
    copyMode.value ? { ...item, id: copyId } : item)
  try {
    await store.appendItems(batch)
    showImport.value = false
    importPreview.value = []
    emit('notice', floor.value?.name + '已导入 ' + batch.length + ' 件物品。')
  } catch (cause) {
    importError.value = importProblem(cause, batch)
    await store.syncHome()
  } finally {
    importing.value = false
  }
}

defineExpose({ copyRow })
</script>

<template>
  <AppButton size="sm" variant="ghost" :disabled="busy" @click="choose('export')">导出物品</AppButton>
  <AppButton v-if="session.admin" size="sm" variant="secondary" :disabled="busy" @click="choose('import')">导入物品</AppButton>
  <input ref="fileInput" class="visually-hidden" type="file" aria-label="选择物品文件" accept="application/json" @change="onFileChosen" />
  <AppDialog v-if="choosing" :title="choosing === 'export' ? '导出哪一层的物品？' : '将物品导入哪一层？'"
    size="compact" @close="choosing = null">
    <label class="field">选择楼层
      <select v-model="fileTarget" class="select">
        <option v-for="level in floors" :key="level.id" :value="level.id">{{ level.name }}</option>
      </select>
    </label>
    <template #footer>
      <AppButton @click="choosing = null">取消</AppButton>
      <AppButton variant="primary" :disabled="busy" @click="start(choosing)">{{ choosing === 'export' ? '确认导出' : '选择文件' }}</AppButton>
    </template>
  </AppDialog>
  <AppDialog v-if="importError && !showImport" title="文件未导入" size="compact" @close="importError = ''">
    <p class="notice notice--error" role="alert">{{ importError }}</p>
  </AppDialog>
  <AppDialog v-if="showImport" title="导入物品" size="standard" :busy="importing" @close="showImport = false">
    <template v-if="picking">
      <div class="items__choices">
        <strong>选入 {{ floor?.name }} · {{ chosen.length }} / {{ importPreview.length }}</strong>
        <AppButton size="sm" variant="ghost" @click="includeAll(true)">全选</AppButton>
        <AppButton size="sm" variant="ghost" @click="includeAll(false)">清空选择</AppButton>
        <AppButton v-if="importPreview.some(row => row.elementKind !== 'item')" size="sm" variant="ghost"
          @click="included = importPreview.map(row => row.elementKind !== 'item')">只选门窗</AppButton>
      </div>
      <div class="items__picker">
        <label v-for="(row, index) in importPreview" :key="index">
          <input v-model="included[index]" type="checkbox" :aria-label="'导入 ' + row.name" />
          <span>{{ row.name }}</span>
          <small>{{ catalogStore.itemTypesById.get(row.itemTypeId)?.name ?? '未知模板' }}</small>
        </label>
      </div>
    </template>
    <template v-else>
      <p class="hint">向 {{ floor?.name }} 追加 {{ chosen.length }} 件物品。请核对位置，设备将按模板重新创建。</p>
      <label class="items__check">
        <input v-model="copyMode" type="checkbox" @change="importError = ''" />
        复制为新物品（分配新编号）
      </label>
      <ol class="items__mapping">
        <li v-for="({ item, copyId }, index) in chosen" :key="copyId" @input="importError = ''">
          <label class="field">{{ index + 1 }} · {{ catalogStore.itemTypesById.get(item.itemTypeId)?.name ?? '未知模板' }}
            <input v-model="item.name" class="input" required />
          </label>
          <template v-if="item.elementKind !== 'item'">
            <label class="field">目标墙段
              <select v-model="item.wallId" class="select" @change="resolveOpening(item)">
                <option value="">请选择墙段</option>
                <option v-for="(wall, w) in store.walls" :key="wall.id" :value="wall.id">墙 {{ w + 1 }} · {{ Math.round(wallLength(wall)) }} cm</option>
              </select>
            </label>
            <label class="field">沿墙位置（cm）
              <input v-model.number="item.offsetCm" class="input" type="number" @input="resolveOpening(item)" />
            </label>
            <label v-if="item.elementKind === 'window'" class="field">目标房间
              <select v-model="item.roomId" class="select">
                <option :value="null">不指定</option>
                <option v-for="r in adjacent(item)" :key="r.id" :value="r.id">{{ r.name }}</option>
              </select>
            </label>
            <p v-else class="hint">门洞连接 {{ adjacent(item).map(r => r.name).join(' 与 ') || '待指定' }}</p>
          </template>
          <template v-else-if="item.anchorType === 'wall'">
            <label class="field">目标墙段
              <select v-model="item.wallId" class="select" @change="resolveWall(item)">
                <option :value="null">请选择墙段</option>
                <option v-for="(wall, w) in store.walls" :key="wall.id" :value="wall.id">墙 {{ w + 1 }} · {{ Math.round(wallLength(wall)) }} cm</option>
              </select>
            </label>
            <label class="field">沿墙位置（cm）
              <input v-model.number="(item.position as WallPosition).offsetCm" class="input" type="number" @change="resolveWall(item)" />
            </label>
            <label class="field">目标房间
              <select v-model="item.roomId" class="select">
                <option value="">选择相邻房间</option>
                <option v-for="room in candidates(item)" :key="room.id" :value="room.id">{{ room.name }}</option>
              </select>
            </label>
          </template>
          <template v-else>
            <label v-for="axis in (['xCm', 'yCm'] as const)" :key="axis" class="field">
              {{ axis === 'xCm' ? '横向' : '纵向' }}（cm）
              <input v-model.number="(item.position as { xCm: number; yCm: number })[axis]" class="input" type="number" />
            </label>
          </template>
        </li>
      </ol>
      <p v-if="problem || importError" class="notice notice--error" role="alert">{{ problem || importError }}</p>
    </template>
    <template v-if="picking" #footer>
      <AppButton size="sm" variant="ghost" @click="showImport = false">取消</AppButton>
      <AppButton size="sm" variant="primary" :disabled="!chosen.length"
        @click="picking = false; importError = ''">核对位置（{{ chosen.length }}）</AppButton>
    </template>
    <template v-else #footer>
      <AppButton v-if="importPreview.length > 1" size="sm" variant="ghost" :disabled="importing"
        @click="picking = true">重选物品</AppButton>
      <AppButton v-else size="sm" variant="ghost" :disabled="importing" @click="showImport = false">取消</AppButton>
      <AppButton size="sm" variant="primary" :loading="importing" :disabled="!!problem" @click="confirmImport">确认导入</AppButton>
    </template>
  </AppDialog>
</template>

<style scoped lang="scss" src="./ItemTransfer.scss"></style>
