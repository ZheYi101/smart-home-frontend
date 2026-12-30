<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import { previewArchive, type ArchiveImpact } from '@/services/layout'
import { formError, HttpError } from '@/services/http/client'
import { useLayoutStore } from '@/stores/layout'
import type { HomeView } from '@/types/layout'
import { distribution, houseInput, moveLevel, renumber, settingsFor, type LevelSettings } from '@/utils/house'
import { polygonArea } from '@/utils/geometry'

const props = defineProps<{ home: HomeView; addLevel?: boolean }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const layout = useLayoutStore()
// 整屋保存基于打开对话框时的快照，其他窗口的推送不得悄悄替换提交版本。
const source: HomeView = JSON.parse(JSON.stringify(props.home))
const settings = reactive(settingsFor(source))
const original = new Map(source.floors.map(f => [f.id, f]))
const index = ref(source.floors.findIndex(f => f.id === layout.floor?.id))
const removed = ref<{ level: LevelSettings; index: number }[]>([])
const confirmation = ref<ArchiveImpact>()
const steps = computed(() => settings.levels.map((level, i) => ({ level, i })).reverse())
const savedCount = computed(() => source.floors.length - removed.value.length)
const saved = computed(() => current.value && original.get(current.value.id))
const canRemove = computed(() => !saved.value || savedCount.value > 1)
const creating = computed(() => !!current.value && !saved.value)
const afterSave = computed(() => creating.value ? '保存并进入新楼层' : '保存整屋')
const busy = ref(false)
const error = ref('')
const current = computed(() => settings.levels[index.value])
const points = computed(() => current.value && !current.value.inherit ? current.value.boundary : settings.boundary)
const preview = computed(() => distribution(settings))
const outline = computed(() => points.value.map(p => p.xCm + ',' + p.yCm).join(' '))
const viewBox = computed(() => {
  const xs = points.value.map(p => Number(p.xCm))
  const ys = points.value.map(p => Number(p.yCm))
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return [x - 20, y - 20, Math.max(...xs) - x + 40, Math.max(...ys) - y + 40].join(' ')
})

function addLevel() {
  const id = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `floor-${Date.now()}-${settings.levels.length}`
  settings.levels.push({
    id, name: (settings.levels.length + 1) + ' 层', heightCm: settings.defaultHeight, followsLevel: true,
    boundary: settings.boundary.map(point => ({ ...point })), inherit: true,
  })
  index.value = settings.levels.length - 1
}

if (props.addLevel && settings.levels.length < 100) addLevel()

function shift(delta: number) {
  const target = index.value + delta
  moveLevel(settings.levels, index.value, target)
  index.value = target
}

function removeLevel() {
  if (!canRemove.value || !current.value) return
  if (saved.value) removed.value.push({ level: current.value, index: index.value })
  settings.levels.splice(index.value, 1)
  index.value = Math.min(index.value, settings.levels.length - 1)
  renumber(settings.levels)
}

function restore(i: number) {
  const [entry] = removed.value.splice(i, 1)
  index.value = Math.min(entry.index, settings.levels.length)
  settings.levels.splice(index.value, 0, entry.level)
  renumber(settings.levels)
}

function insertAfter(i: number) {
  const start = points.value[i]
  const end = points.value[(i + 1) % points.value.length]
  points.value.splice(i + 1, 0, { xCm: (start.xCm + end.xCm) / 2, yCm: (start.yCm + end.yCm) / 2 })
}

function inheritChanged() {
  if (current.value && !current.value.inherit) current.value.boundary = settings.boundary.map(point => ({ ...point }))
}

async function submit(confirmed = false) {
  if (busy.value) return
  error.value = ''
  busy.value = true
  try {
    const input = houseInput(source, settings)
    if (input.removedFloorIds?.length) {
      if (!confirmed || !confirmation.value) {
        confirmation.value = await previewArchive(input.revision, input.removedFloorIds)
        return
      }
      input.archiveToken = confirmation.value.token
    }
    await layout.updateHouse(input, current.value?.id)
    emit('saved')
  } catch (e) {
    confirmation.value = undefined
    error.value = formError(e, '整屋保存失败。')
    if (e instanceof HttpError && e.code === 'REVISION_CONFLICT') {
      error.value = '布局版本已更新。请关闭设置并核对最新布局。'
      await layout.syncHome()
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <AppDialog :title="props.addLevel ? '新增楼层' : '房屋设置'" size="wide" :busy="busy" @close="emit('close')">
    <div class="house">
      <p v-if="error" role="alert" class="notice notice--error">{{ error }}</p>
      <div class="house__fields">
        <label class="field">房屋名称<input v-model="settings.name" class="input" required /></label>
        <label class="field">默认层高（cm）<input v-model.number="settings.defaultHeight" type="number" min="1" class="input" /></label>
        <label class="field">目标总高（cm）
          <input v-model.number="settings.target" type="number" min="1" class="input" :placeholder="String(preview.total)" />
        </label>
      </div>
      <p class="hint">共 {{ settings.levels.length }} 层 · 总高 {{ preview.target }} cm。填写目标总高后，差额按楼层均分，通顶墙体和房间净高同步调整。</p>
      <div class="house__layout">
        <div class="house__levels">
          <select v-model.number="index" class="select house__picker" aria-label="设置范围">
            <option :value="-1">整屋轮廓</option>
            <option v-for="{ level, i } in steps" :key="level.id" :value="i">
              {{ i + 1 }}F · {{ level.name || '未命名楼层' }}
            </option>
          </select>
          <AppButton class="house__outline" :variant="index === -1 ? 'soft' : 'ghost'" @click="index = -1">整屋轮廓</AppButton>
          <AppButton v-for="{ level, i } in steps" :key="level.id" class="house__step"
            :aria-pressed="index === i" :variant="index === i ? 'soft' : 'ghost'" @click="index = i">
            <b>{{ i + 1 }}F</b>
            <span>{{ level.name || '未命名楼层' }}<small>{{ +(Number(level.heightCm) + preview.delta).toFixed(2) }} cm</small></span>
          </AppButton>
          <AppButton size="sm" :disabled="settings.levels.length >= 100" @click="addLevel">＋ 添加楼层</AppButton>
        </div>
        <div class="house__floor">
          <template v-if="current">
            <div class="house__tools">
              <strong>第 {{ index + 1 }} 层</strong>
              <AppButton size="sm" :disabled="index === settings.levels.length - 1" @click="shift(1)">上移一层</AppButton>
              <AppButton size="sm" :disabled="index === 0" @click="shift(-1)">下移一层</AppButton>
              <AppButton size="sm" variant="ghost" class="house__remove" :disabled="!canRemove"
                @click="removeLevel">{{ saved ? '删除楼层' : '移除新增层' }}</AppButton>
            </div>
            <p v-if="saved" class="hint">原 {{ saved.level + 1 }}F · {{ saved.rooms.length }} 个房间 · {{ saved.items.length }} 件物品。{{ canRemove ? '调整顺序时房间和设备随楼层一起移动。' : '至少保留一个已保存的楼层。' }}</p>
            <div class="field-row">
              <label class="field">楼层名称<input v-model="current.name" maxlength="128" class="input" @input="current.followsLevel = false" /></label>
              <label class="field">层高（cm）<input v-model.number="current.heightCm" class="input" type="number" min="1" /></label>
            </div>
            <label><input v-model="current.inherit" type="checkbox" @change="inheritChanged" /> 跟随整屋轮廓</label>
            <p class="hint">默认层名随楼层顺序编号，自定义名称保持不变。</p>
          </template>
          <svg :viewBox="viewBox" aria-label="轮廓预览" role="img">
            <polygon :points="outline" vector-effect="non-scaling-stroke" />
            <circle v-for="(point, i) in points" :key="i" :cx="point.xCm" :cy="point.yCm" r="6" />
          </svg>
          <p class="hint">{{ (polygonArea(points) / 10000).toFixed(2) }} m² · 依次连接各点并自动闭合</p>
          <template v-if="!current?.inherit">
            <div v-for="(point, i) in points" :key="i" class="house__point">
              <span>{{ i + 1 }}</span>
              <label class="field">X（cm）<input v-model.number="point.xCm" type="number" class="input" /></label>
              <label class="field">Y（cm）<input v-model.number="point.yCm" type="number" class="input" /></label>
              <AppButton size="sm" variant="ghost" @click="insertAfter(i)">插入</AppButton>
              <AppButton size="sm" variant="ghost" :disabled="points.length <= 3" @click="points.splice(i, 1)">删除</AppButton>
            </div>
          </template>
        </div>
      </div>
      <div v-if="removed.length" class="house__removed">
        <strong>待归档 · 确认保存前可撤回</strong>
        <div v-for="({ level }, i) in removed" :key="level.id">
          <span>原 {{ original.get(level.id)!.level + 1 }}F · {{ original.get(level.id)!.name }}</span>
          <AppButton size="sm" :disabled="settings.levels.length >= 100" @click="restore(i)">撤回删除</AppButton>
        </div>
      </div>
    </div>
    <template #footer>
      <AppButton :disabled="busy" @click="emit('close')">取消</AppButton>
      <AppButton variant="primary" :loading="busy" @click="submit()">{{ removed.length ? '核对删除影响' : afterSave }}</AppButton>
    </template>
  </AppDialog>
  <AppDialog v-if="confirmation" title="确认归档楼层" :busy="busy" @close="confirmation = undefined">
    <div class="house__impact">
      <strong>{{ confirmation.floorNames.join('、') }}</strong>
      <p>将从户型中移除 {{ confirmation.roomCount }} 个房间、{{ confirmation.elementCount }} 件物品及门窗，其中有 {{ confirmation.deviceCount }} 台智能设备。</p>
      <p v-if="confirmation.sessionCount">将结束 {{ confirmation.sessionCount }} 个自动温控会话。</p>
      <p v-if="confirmation.sceneNames.length" class="notice notice--warn">
        将停用“{{ confirmation.sceneNames.join('”、“') }}”，移除 {{ confirmation.actionCount }} 个关联动作。其他动作仍保留，核对后可重新启用场景。
      </p>
      <p v-else>没有关联的场景动作。</p>
      <p class="hint">楼层快照和历史记录将保留。保存后无法在界面撤销，其他楼层设置也会一起保存。</p>
    </div>
    <template #footer>
      <AppButton :disabled="busy" @click="confirmation = undefined">返回修改</AppButton>
      <AppButton variant="danger" :loading="busy" @click="submit(true)">确认归档并保存</AppButton>
    </template>
  </AppDialog>
</template>

<style scoped lang="scss" src="./HomeSettings.scss"></style>
