<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog/AppDialog.vue'
import AppIcon from '@/components/ui/AppIcon/AppIcon.vue'
import VisionSettings from '@/components/layout/VisionSettings/VisionSettings.vue'
import { useLayoutStore } from '@/stores/layout'
import { useCatalogStore } from '@/stores/catalog'
import { localStatus, prepareLocalModel, recognizePhoto, type LocalStatus } from '@/services/vision'
import { hasKey, listProviders, readPreferences, recognize, serviceAddress } from '@/services/vision'
import { prepareImage, rotateImage, scanCanvas, type PreparedImage } from '@/utils/vision/image'
import { FULL, type Crop } from '@/utils/vision/linePlan'
import { bounds, matchRooms } from '@/utils/vision/matching'
import { freeFrames, suggestPhotoRoom, turnFurniture } from '@/utils/vision/photoRoom'
import { buildProposal, validFrame } from '@/utils/vision/proposal'
import type { Provider, ReviewRoom, SourceMode, Trace, VisionResult } from '@/types/vision'
import RecognitionPreview from './RecognitionPreview.vue'
import PaperCorners from './PaperCorners.vue'
import RoomReview from './RoomReview.vue'

const props = defineProps<{ roomsOnly?: boolean }>()
const emit = defineEmits<{ close: []; applied: [message: string, trace?: Trace] }>()
const store = useLayoutStore()
const catalog = useCatalogStore()
const source = store.draft!
const floor = store.floor!
const stale = computed(() => store.draft !== source || store.floor?.id !== floor.id || !!store.conflict)
const types = computed(() => catalog.itemTypes.filter(type => type.elementKind === 'item'))
const mode = ref<SourceMode>(store.selection?.kind === 'room' ? 'photo' : 'floorplan')
const photo = computed(() => mode.value === 'photo')
const filePicker = ref<HTMLInputElement | null>(null)
const camera = ref<HTMLInputElement | null>(null)
const image = shallowRef<PreparedImage>()
const file = shallowRef<File>()
const corners = ref(false)
const edited = ref(false)
const settings = ref(false)
const services = ref<Provider[]>([])
const prefs = ref(readPreferences())
const provider = computed(() => services.value.find(p => p.baseUrl === prefs.value.baseUrl))
const ready = computed(() => provider.value && prefs.value.model && (!provider.value.requiresKey || hasKey(prefs.value)))
const model = ref<LocalStatus>()
const busy = ref<'prepare' | 'ai' | 'local' | ''>('')
const downloading = ref(false)
let mounted = false
let poll: number | undefined
const error = ref('')
const review = ref<ReviewRoom[]>([])
const skipped = ref(0)
const local = ref(false)
const snap = ref(true)
const threshold = ref(140)
const gap = ref(3)
const keepTrace = ref(false)
const crop = ref<Crop>(FULL)
const frame = ref(initialFrame())
let controller: AbortController | undefined

function initialFrame() {
  return photo.value ? suggestPhotoRoom(floor.boundary, source.rooms) : bounds(floor.boundary)
}
const free = computed(() => photo.value && showFrame.value
  ? freeFrames(floor.boundary, source.rooms, frame.value.widthCm, frame.value.depthCm) : [])
const nextFrame = computed(() => {
  const f = frame.value
  const i = free.value.findIndex(option => option.xCm === f.xCm && option.yCm === f.yCm)
  if (!free.value.length || (free.value.length === 1 && i === 0)) return
  return free.value[(i + 1) % free.value.length]
})
function moveRoom() {
  if (nextFrame.value) frame.value = { ...nextFrame.value }
}
const isReview = computed(() => review.value.length > 0)
const content = ref<HTMLElement>()
// 窄屏下识别按钮在原图下方，进入核对页时先完整展示预览。
watch(isReview, () => content.value?.scrollIntoView({ block: 'start' }), { flush: 'post' })
const showFrame = computed(() => isReview.value ? review.value.some(r => r.enabled && !r.targetId) : !!image.value && !photo.value)
const proposal = computed(() => buildProposal(source, floor.boundary, floor.heightCm, review.value,
  frame.value, types.value, snap.value, props.roomsOnly))
const changeCount = computed(() => proposal.value.newItems + proposal.value.newRooms + proposal.value.updatedRooms)

async function loadOptions() {
  try { services.value = await listProviders() }
  catch { services.value = [] }
}
function configSaved() {
  settings.value = false
  error.value = ''
  prefs.value = readPreferences()
  void loadOptions()
}
function restart() {
  review.value = []
  error.value = ''
  crop.value = FULL
  keepTrace.value = false
}
function changeMode(value: SourceMode) {
  if (value === mode.value || busy.value) return
  mode.value = value
  restart()
  frame.value = initialFrame()
}
function replaceImage(changed: PreparedImage) {
  image.value = changed
  corners.value = false
  edited.value = true
  restart()
}
function rotate() {
  if (!image.value) return
  try { replaceImage(rotateImage(image.value.canvas)) }
  catch (e) { error.value = e instanceof Error ? e.message : '旋转失败。' }
}
async function pick(sourceFile?: File) {
  if (!sourceFile || busy.value) return
  busy.value = 'prepare'
  restart()
  try {
    image.value = await prepareImage(sourceFile)
    file.value = sourceFile
    edited.value = false
  } catch (e) {
    image.value = undefined
    file.value = undefined
    error.value = e instanceof Error ? e.message : '图片读取失败。'
  } finally { busy.value = '' }
}
function pasted(event: ClipboardEvent) {
  if (settings.value || corners.value || busy.value || isReview.value) return
  const selected = event.clipboardData?.files[0]
  if (!selected?.type.startsWith('image/')) return
  event.preventDefault()
  void pick(selected)
}
function chosen(event: Event) {
  const input = event.target as HTMLInputElement
  void pick(input.files?.[0])
  input.value = ''
}
function reviewResult(result: VisionResult, area?: Crop) {
  local.value = !!area
  crop.value = area ?? FULL
  skipped.value = result.skipped
  const target = store.selection?.kind === 'room' ? store.selection.id : undefined
  review.value = matchRooms(result, source, types.value, frame.value, mode.value, target)
}
function scan() {
  if (!image.value || busy.value) return
  error.value = ''
  try {
    const result = scanCanvas(image.value.canvas, threshold.value, gap.value)
    reviewResult(result.result, result.crop)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '图片线条不清晰，请尝试底图描绘。'
  }
}
async function checkModel() {
  window.clearTimeout(poll)
  try { model.value = await localStatus() }
  catch { if (!downloading.value) model.value = undefined }
  if (mounted && (downloading.value || model.value?.downloading)) {
    poll = window.setTimeout(checkModel, 1500)
  }
}
async function prepareModel() {
  if (busy.value || downloading.value) return
  downloading.value = true
  error.value = ''
  window.clearTimeout(poll)
  poll = window.setTimeout(checkModel, 1200)
  try { model.value = await prepareLocalModel() }
  catch (e) {
    if (photo.value && !busy.value && !isReview.value) {
      error.value = e instanceof Error ? e.message : '无法准备模型，请稍后重试。'
    }
  } finally {
    downloading.value = false
    if (mounted) void checkModel()
  }
}
async function send(useLocal = false) {
  if (!image.value || (!useLocal && !ready.value) || busy.value) return
  const request = new AbortController()
  controller = request
  busy.value = useLocal ? 'local' : 'ai'
  error.value = ''
  try {
    const result = useLocal ? await recognizePhoto(image.value.url, request.signal)
      : await recognize(prefs.value, mode.value, image.value.url, request.signal)
    if (!request.signal.aborted) reviewResult(result)
  } catch (e) {
    if (!request.signal.aborted) error.value = e instanceof Error ? e.message : '识别未完成，请重试。'
    if (useLocal && mounted) void checkModel()
  } finally {
    controller = undefined
    busy.value = ''
  }
}
function makeTrace(): Trace {
  const f = frame.value, c = crop.value
  const widthCm = f.widthCm / c.width, depthCm = f.depthCm / c.height
  return { image: image.value!.url, opacity: .47, widthCm, depthCm,
    xCm: f.xCm - c.left * widthCm, yCm: f.yCm - c.top * depthCm }
}
function apply() {
  if (stale.value || !proposal.value.valid) return
  const plan = proposal.value
  if (!store.acceptRecognition(source, plan.next)) {
    error.value = '当前楼层已变化，请重新打开识图。'
    return
  }
  const trace = keepTrace.value && !photo.value && validFrame(frame.value) ? makeTrace() : undefined
  emit('applied', props.roomsOnly ? '已加入房间与墙体草稿。可整批撤销，确认后请保存。' : '已加入草稿。可整批撤销，确认后请保存。', trace)
}
function traceOnly() {
  if (!image.value || stale.value || !validFrame(frame.value)) return
  emit('applied', '已铺底图。切换楼层或离开设计页会清除底图。', makeTrace())
}
onMounted(() => {
  mounted = true
  window.addEventListener('paste', pasted)
  void loadOptions()
  void checkModel()
})
onBeforeUnmount(() => {
  mounted = false
  window.removeEventListener('paste', pasted)
  window.clearTimeout(poll)
  controller?.abort()
})
</script>

<template>
  <AppDialog class="photo-assist" :title="isReview ? '核对识别结果' : '拍照画房'" size="wide"
    :busy="!!busy" @close="emit('close')">
    <div ref="content" class="assist">
      <div class="assist__left">
        <div v-if="isReview" class="assist__preview">
          <RecognitionPreview :plan="proposal" :source="source" :boundary="floor.boundary" />
          <p class="assist__legend"><span>已有布局</span><span>新增房间</span><span>新增物品</span></p>
        </div>
        <div v-else class="assist__image" @dragover.prevent @drop.prevent="pick($event.dataTransfer?.files[0])">
          <img v-if="image" :src="image.url" alt="待识别原图" />
          <template v-else>
            <AppIcon :name="photo ? 'camera' : 'image'" :size="40" />
            <strong>{{ photo ? '拍下房间和家具' : '选择一张户型图' }}</strong>
            <p class="assist__drop-hint">拖入图片，或从剪贴板粘贴</p>
            <p>JPG、PNG、WebP · 最大 16 MB</p>
          </template>
        </div>
        <template v-if="!isReview">
          <input ref="filePicker" type="file" hidden accept="image/jpeg,image/png,image/webp" @change="chosen" />
          <input ref="camera" type="file" hidden accept="image/jpeg,image/png,image/webp" capture="environment" @change="chosen" />
          <div class="assist__file">
            <AppButton size="sm" :disabled="!!busy" @click="filePicker?.click()"><AppIcon name="image" :size="16" />{{ image ? '换图' : '选择图片' }}</AppButton>
            <AppButton size="sm" :disabled="!!busy" @click="camera?.click()"><AppIcon name="camera" :size="16" />拍照</AppButton>
            <AppButton v-if="image" size="sm" variant="ghost" :disabled="!!busy" @click="rotate">
              <AppIcon name="reset" :size="16" />旋转
            </AppButton>
            <AppButton v-if="image && !photo" size="sm" :disabled="!!busy" @click="corners = true">校正纸张</AppButton>
            <AppButton v-if="edited && image" size="sm" variant="ghost" :disabled="!!busy" @click="pick(file)">还原原图</AppButton>
          </div>
        </template>
        <details v-else class="assist__original">
          <summary>对照原图</summary><img :src="image?.url" alt="识别原图" />
        </details>
        <div v-if="isReview && photo" class="assist__file">
          <AppButton v-if="nextFrame" size="sm" @click="moveRoom">换个空位</AppButton>
          <AppButton v-if="review.some(r => r.enabled && r.furniture.length)" size="sm" @click="turnFurniture(review)">
            <AppIcon name="reset" :size="16" />家具转向 90°
          </AppButton>
        </div>
        <template v-if="showFrame">
          <div class="field-row">
            <label class="field">{{ photo ? '房间宽度' : '图纸宽度' }}（cm）
              <input v-model.number="frame.widthCm" class="input" type="number" min="10" max="100000" />
            </label>
            <label class="field">进深（cm）
              <input v-model.number="frame.depthCm" class="input" type="number" min="10" max="100000" />
            </label>
          </div>
          <details>
            <summary>调整左上角位置</summary>
            <div class="field-row">
              <label class="field">起点 X（cm）<input v-model.number="frame.xCm" type="number" class="input" /></label>
              <label class="field">起点 Y（cm）<input v-model.number="frame.yCm" type="number" class="input" /></label>
            </div>
          </details>
        </template>
      </div>
      <div v-if="!isReview" class="assist__options">
        <div class="assist__modes" role="group" aria-label="图片类型">
          <AppButton :aria-pressed="!photo" :variant="photo ? 'ghost' : 'secondary'" :disabled="!!busy" @click="changeMode('floorplan')">户型图</AppButton>
          <AppButton :aria-pressed="photo" :variant="photo ? 'secondary' : 'ghost'" :disabled="!!busy" @click="changeMode('photo')">室内照片</AppButton>
        </div>
        <p class="hint">{{ photo ? '拍清墙角与空间，AI 将给出房间用途参考；家具请在家具阶段摆放。' : '拍摄单层平面图。纸张倾斜时，先用“校正纸张”框选四角，再核对尺寸。' }}</p>
        <div v-if="!photo" class="assist__method">
          <h3><AppIcon name="scan" :size="17" />本地识别</h3>
          <p class="hint">从清晰的横竖墙线生成房间，图片留在本机。</p>
          <details>
            <summary>调整墙线识别</summary>
            <label class="field">深色阈值 {{ threshold }}<input v-model.number="threshold" type="range" min="50" max="220" /></label>
            <label class="field">补齐断口 {{ gap }}%<input v-model.number="gap" type="range" min="0" max="10" /></label>
          </details>
          <AppButton :disabled="!image || !!busy || stale" variant="primary" @click="scan">按墙线识别</AppButton>
        </div>
        <div v-else class="assist__method">
          <h3><AppIcon name="scan" :size="17" />本地模型 · 免密钥</h3>
          <p class="hint">由本应用后端识别沙发、床、餐桌等物品并推断房间用途，照片不会传给外部服务。</p>
          <AppButton v-if="model?.ready" variant="primary" :disabled="!image || !!busy || stale"
            :loading="busy === 'local'" @click="send(true)">{{ busy === 'local' ? '正在识别…' : '本地识别照片' }}</AppButton>
          <div v-else-if="downloading || model?.downloading" class="assist__progress" role="status">
            <progress :value="model?.progress || 0" max="100" aria-label="识图模型下载进度" />
            <p class="hint">正在下载模型 {{ model?.progress || 0 }}% · 可关闭窗口继续绘图，稍后再来识别。</p>
          </div>
          <template v-else-if="model?.canPrepare">
            <p class="hint">首次使用会从 Hugging Face 下载 YOLOS-Tiny 到本机，约 26 MB。下载时不发送照片。</p>
            <AppButton variant="soft" :disabled="!!busy" @click="prepareModel">下载本地模型</AppButton>
          </template>
          <template v-else>
            <p class="hint">请在运行后端的电脑上准备模型，或使用下方 AI 服务。</p>
            <AppButton size="sm" @click="checkModel">刷新模型状态</AppButton>
          </template>
        </div>
        <div class="assist__method">
          <h3><AppIcon name="scene" :size="17" />AI 识别
            <AppButton size="sm" variant="ghost" :disabled="!!busy" @click="settings = true">识图设置</AppButton>
          </h3>
          <template v-if="ready">
            <strong class="assist__model">{{ provider?.name }} · {{ prefs.model }}</strong>
            <p class="hint">点击后将图片经本应用发送至 {{ serviceAddress(prefs) }}，服务商可能收费。请先遮挡隐私信息。</p>
            <AppButton variant="soft" :disabled="!image || !!busy || stale" :loading="busy === 'ai'" @click="send(false)">
              {{ busy === 'ai' ? '正在识别…' : '发送图片并识别' }}
            </AppButton>
          </template>
          <template v-else>
            <p class="hint">匹配房间用途和家具模板，识别后可逐项修改。</p>
            <AppButton variant="secondary" :disabled="!!busy" @click="settings = true">配置 AI 服务</AppButton>
          </template>
        </div>
      </div>
      <div v-else class="assist__options">
        <header class="assist__summary">
          <strong>{{ floor.name }} · {{ review.length }} 个候选房间</strong>
          <p class="hint">{{ photo ? '照片提供布局参考，请核对实际尺寸；仅加入房间与墙段，不放置家具。' : '核对尺寸与用途。勾选的房间将加入本层草稿，可一次撤销；家具请在家具阶段摆放。' }}</p>
          <p v-if="skipped" class="notice notice--warn">另有 {{ skipped }} 项结果缺少有效轮廓或属性，已跳过。</p>
          <p v-if="catalog.error" class="notice notice--warn">模板暂时无法读取，稍后重试可匹配家具。</p>
          <label v-if="!photo && showFrame"><input v-model="snap" type="checkbox" />对齐相距 6 cm 内的墙角</label>
          <label v-if="!photo && showFrame"><input v-model="keepTrace" type="checkbox" />在画布保留底图作参考</label>
        </header>
        <RoomReview v-model="review" :plan="proposal" :source="source" :types="types" :local="local" :furniture="!props.roomsOnly" />
      </div>
    </div>
    <template #footer>
      <p v-if="stale || error" role="alert" class="notice notice--error assist__alert">{{ stale ? '楼层已变化，请关闭并重新识别。' : error }}</p>
      <template v-if="busy === 'ai' || busy === 'local'">
        <p v-if="busy === 'ai'" class="hint">停止等待无法撤回已发送的图片。</p>
        <AppButton @click="controller?.abort()">停止等待</AppButton>
      </template>
      <template v-else-if="isReview">
        <span class="hint assist__counts" role="status">
          {{ changeCount ? '新增 ' + proposal.newRooms + ' 间房' + (props.roomsOnly ? '' : ' · ' + proposal.newItems + ' 件物品') + (proposal.updatedRooms ? ' · 更新 ' + proposal.updatedRooms + ' 间房' : '') : '请勾选需要加入的房间' + (props.roomsOnly ? '' : '或物品') }}
        </span>
        <AppButton @click="restart">返回选图</AppButton>
        <AppButton variant="primary" :disabled="!proposal.valid || stale || store.saving" @click="apply">加入草稿</AppButton>
      </template>
      <template v-else>
        <span class="hint assist__counts">{{ floor.name }} · 先预览，确认后再加入草稿</span>
        <AppButton variant="ghost" :disabled="!!busy" @click="emit('close')">取消</AppButton>
        <AppButton v-if="!photo" :disabled="!image || !!busy || stale || !validFrame(frame)" @click="traceOnly">仅铺底图</AppButton>
      </template>
    </template>
  </AppDialog>
  <PaperCorners v-if="image && corners" :image="image" @close="corners = false" @apply="replaceImage" />
  <VisionSettings v-if="settings" @close="configSaved" @saved="configSaved" />
</template>

<style scoped lang="scss" src="./PhotoAssist.scss"></style>
