<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import { formError, HttpError } from '@/services/http/client'
import { useLayoutStore } from '@/stores/layout'
import type { HomeView } from '@/types/layout'
import { distribution, houseInput, settingsFor } from '@/utils/house'
import { polygonArea } from '@/utils/geometry'

const props = defineProps<{ home: HomeView; addLevel?: boolean }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const layout = useLayoutStore()
// 整屋保存基于打开对话框时的快照，其他窗口的推送不得悄悄替换提交版本。
const source: HomeView = JSON.parse(JSON.stringify(props.home))
const settings = reactive(settingsFor(source))
const index = ref(-1)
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
  const id = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : 'floor-' + Date.now()
  settings.levels.push({
    id, name: (settings.levels.length + 1) + ' 层', heightCm: settings.defaultHeight,
    boundary: settings.boundary.map(point => ({ ...point })), inherit: true,
  })
  index.value = settings.levels.length - 1
}

if (props.addLevel && settings.levels.length < 100) addLevel()

function insertAfter(i: number) {
  const start = points.value[i]
  const end = points.value[(i + 1) % points.value.length]
  points.value.splice(i + 1, 0, { xCm: (start.xCm + end.xCm) / 2, yCm: (start.yCm + end.yCm) / 2 })
}

function inheritChanged() {
  if (current.value && !current.value.inherit) current.value.boundary = settings.boundary.map(point => ({ ...point }))
}

async function submit() {
  if (busy.value) return
  error.value = ''
  busy.value = true
  try {
    const newFloor = index.value >= source.floors.length ? current.value?.id : undefined
    await layout.updateHouse(houseInput(source, settings), newFloor)
    emit('saved')
  } catch (e) {
    error.value = formError(e, '整屋保存失败。')
    if (e instanceof HttpError && e.status === 409) {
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
          <AppButton :variant="index === -1 ? 'soft' : 'ghost'" @click="index = -1">整屋轮廓</AppButton>
          <AppButton v-for="(level, i) in settings.levels" :key="level.id"
            :variant="index === i ? 'soft' : 'ghost'" @click="index = i">
            {{ level.name }} · {{ +(Number(level.heightCm) + preview.delta).toFixed(2) }} cm
          </AppButton>
          <AppButton size="sm" :disabled="settings.levels.length >= 100" @click="addLevel">＋ 添加楼层</AppButton>
        </div>
        <div class="house__floor">
          <template v-if="current">
            <div class="field-row">
              <label class="field">楼层名称<input v-model="current.name" class="input" /></label>
              <label class="field">层高（cm）<input v-model.number="current.heightCm" class="input" type="number" min="1" /></label>
            </div>
            <label><input v-model="current.inherit" type="checkbox" @change="inheritChanged" /> 跟随整屋轮廓</label>
            <AppButton v-if="index >= source.floors.length" size="sm" variant="ghost"
              @click="settings.levels.splice(index, 1); index = -1">移除新增楼层</AppButton>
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
    </div>
    <p v-if="error" role="alert" class="notice notice--error">{{ error }}</p>
    <template #footer>
      <AppButton :disabled="busy" @click="emit('close')">取消</AppButton>
      <AppButton variant="primary" :loading="busy" @click="submit">{{ index >= source.floors.length ? '保存并进入新楼层' : '保存整屋' }}</AppButton>
    </template>
  </AppDialog>
</template>

<style scoped lang="scss" src="./HomeSettings.scss"></style>
