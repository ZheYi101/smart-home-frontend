<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import AppIcon from '@/components/ui/AppIcon/AppIcon.vue'
import { useCatalogStore } from '@/stores/catalog'
import { useSceneStore } from '@/stores/scenes'
import { useDeviceStore } from '@/stores/devices'
import type { DeviceCapability, LayoutElement } from '@/types/layout'
import { capabilityLabel, confirmationLabel, needsConfirmation, optionLabel, valueLabel } from '@/utils/deviceDisplay'
import { useMediaQuery } from '@/utils/useMediaQuery'
import { CARD_WIDTH, controlRows, interlock, placeControls, type SceneAnchor } from '@/utils/sceneControls'
import SceneAction from './SceneAction.vue'
import SceneSlider from './SceneSlider.vue'

const props = defineProps<{
  anchor: SceneAnchor
  element: LayoutElement
  location: string
  panorama: boolean
  hasFloors: boolean
  focused: boolean
  icon: 'lamp' | 'air' | 'window' | 'curtain' | 'doorway' | 'device' | 'box'
}>()
const emit = defineEmits<{ close: []; details: []; focus: [] }>()
const body = ref<SVGGElement>()
const store = useDeviceStore()
const scenes = useSceneStore()
const catalog = useCatalogStore()
const device = computed(() => props.element.deviceId ? store.devices[props.element.deviceId] : undefined)
const values = computed(() => device.value?.values ?? {})
const capabilities = computed(() => device.value ? catalog.deviceTypesById.get(device.value.typeId)?.capabilities ?? [] : [])
const power = computed(() => capabilities.value.find(c => c.key === 'power' && c.valueType === 'boolean'))
const priority = ['brightness', 'colorTemperature', 'targetTemperature', 'mode', 'fanSpeed', 'opening', 'open', 'locked']
const rank = (key: string) => priority.includes(key) ? priority.indexOf(key) : priority.length
const rows = computed(() => capabilities.value.filter(c => c !== power.value)
  .sort((a, b) => rank(a.key) - rank(b.key)))
const compactView = useMediaQuery('(max-width: 720px), (max-height: 540px)')
const page = ref(0)
const pageSize = computed(() => controlRows(props.anchor.height, rows.value.length))
const paged = computed(() => rows.value.length > pageSize.value)
const visibleRows = computed(() => rows.value.slice(page.value * pageSize.value, (page.value + 1) * pageSize.value))
const pages = computed(() => Math.ceil(rows.value.length / (pageSize.value || 1)))
const busy = computed(() => !!device.value && store.pending[device.value.deviceId])
const feedback = ref('')
const confirm = ref<{ cap: DeviceCapability; value: unknown; label: string }>()
const title = computed(() => props.element.name)
const size = computed(() => {
  const item = props.element
  if (item.elementKind !== 'item') return '宽 ' + item.widthCm + ' · 高 ' + item.heightCm + ' 厘米'
  const { widthCm, depthCm, heightCm } = item.dimensions
  return [widthCm, depthCm, heightCm].join(' × ') + ' 厘米'
})
const status = computed(() => {
  if (!props.element.deviceId) return size.value
  if (!device.value) return store.loaded ? '暂无设备状态' : '正在读取状态…'
  if (!device.value.online) return '设备离线'
  if (busy.value) return '等待设备确认…'
  if (feedback.value) return feedback.value
  if (!capabilities.value.length) return '暂无可用操作'
  for (const cap of rows.value) {
    const hint = interlock(cap.key, values.value)
    if (hint) return hint
  }
  const id = device.value.deviceId
  const hold = scenes.environment.find(r => r.roomId === device.value?.roomId)?.holds?.find(h => h.deviceId === id)
  if (hold && Date.parse(hold.until) > Date.now()) return '手动至' + new Date(hold.until).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  if (values.value.power === false) return '已关闭'
  if (typeof values.value.colorTemperature === 'number') {
    const kelvin = values.value.colorTemperature
    return kelvin < 3500 ? '暖光' : kelvin > 5000 ? '冷光' : '自然光'
  }
  if (power.value) return '已开启'
  return ''
})
const pagerY = computed(() => 68 + pageSize.value * 52)
const footer = computed(() => pagerY.value + (paged.value ? 42 : 0))
const height = computed(() => footer.value + 44)
const placement = computed<ReturnType<typeof placeControls>>(last =>
  placeControls(props.anchor, height.value, props.panorama, props.hasFloors, last?.side, compactView.value))
const width = CARD_WIDTH

function shorten(text: string, limit: number) {
  const chars = Array.from(text)
  return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : text
}
function disabled(cap: DeviceCapability) {
  return !cap.writable || !device.value?.online || busy.value || !!interlock(cap.key, values.value)
}
function toggleLabel(cap: DeviceCapability) {
  return cap.key === 'locked' ? (values.value.locked ? '解锁' : '上锁') : (values.value[cap.key] ? '关闭' : '打开')
}
async function send(cap: DeviceCapability, value: unknown, approved = false) {
  const target = device.value
  if (!target || disabled(cap) || values.value[cap.key] === value) return
  feedback.value = ''
  if (!approved && needsConfirmation(target.typeId, cap.key, value)) {
    const label = confirmationLabel(cap, value)
    confirm.value = { cap, value, label }
    return
  }
  confirm.value = undefined
  const result = await store.sendCommand(target.deviceId, cap.key, value)
  if (result.status !== 'succeeded') feedback.value = result.reason || (result.status === 'timed_out' ? '等待确认超时' : '操作失败')
}
watch([pageSize, pages], () => { page.value = 0; confirm.value = undefined })
watch(() => device.value?.version, () => { confirm.value = undefined; feedback.value = '' })
onMounted(() => body.value?.focus({ preventScroll: true }))
</script>

<template>
  <svg class="scene-controls" role="group" :aria-label="title + (element.deviceId ? '控制' : '信息')">
    <g aria-hidden="true" fill="none">
      <g stroke-dasharray="0 11 2000 0">
        <path :d="placement.path" stroke="#fffaf0" stroke-width="4" />
        <path :d="placement.path" stroke="var(--accent)" stroke-width="1.6" />
      </g>
      <circle :cx="anchor.x" :cy="anchor.y" r="11" stroke="#fffcf3" stroke-width="4" />
      <circle :cx="anchor.x" :cy="anchor.y" r="11" stroke="var(--accent)" stroke-width="1.6" />
    </g>
    <g :transform="'translate(' + placement.x + ' ' + placement.y + ') scale(' + placement.scale + ')'">
      <g ref="body" class="scene-controls__body" tabindex="-1"
        :style="{ transformOrigin: (anchor.x - placement.x) / placement.scale + 'px ' + (anchor.y - placement.y) / placement.scale + 'px' }"
        @pointerdown.stop @wheel.prevent.stop
        @keydown.esc.prevent.stop="confirm ? confirm = undefined : emit('close')" @keydown.stop>
        <rect class="scene-controls__paper" :width="width" :height="height" rx="19" />
        <circle cx="34" cy="32" r="19" :fill="values.power && icon === 'lamp' ? '#ffe3a8' : '#f5e9de'" />
        <g class="scene-controls__icon" transform="translate(23 21)"><AppIcon :name="icon" :size="22" /></g>
        <text x="62" y="28" font-size="15" font-weight="700"><title>{{ title }}</title>{{ shorten(title, power ? 7 : 11) }}</text>
        <text class="scene-controls__location" x="62" y="46"><title>{{ location }}</title>{{ shorten(location, power ? 10 : 14) }}</text>
        <SceneAction v-if="power" :x="179" :y="12" :width="54" :height="40"
          label="电源开关" :checked="values.power === true" :disabled="disabled(power) || !!confirm" @activate="send(power, !values.power)">
          <rect x="6" y="8" width="42" height="24" rx="12" :fill="values.power ? 'var(--accent)' : '#b9b0a7'" />
          <circle :cx="values.power ? 36 : 18" cy="20" r="9" fill="white" />
        </SceneAction>
        <SceneAction :x="235" :y="12" :width="44" :height="40" :label="element.deviceId ? '收起控制' : '收起信息'" @activate="emit('close')">
          <g transform="translate(10 12)"><AppIcon name="close" :size="16" /></g>
        </SceneAction>
        <path d="M18 62H262" stroke="#eae2d9" />
        <g v-for="(cap, index) in visibleRows" :key="cap.key" :transform="'translate(0 ' + (68 + index * 52) + ')'">
          <SceneSlider v-if="cap.writable && cap.valueType === 'number' && cap.minimum != null && cap.maximum != null && cap.maximum > cap.minimum"
            :capability="cap" :value="Number(values[cap.key] ?? cap.minimum)" :disabled="disabled(cap) || !!confirm"
            @change="send(cap, $event)" />
          <template v-else-if="cap.writable && cap.valueType === 'enum' && cap.options?.length">
            <text x="18" y="12">{{ capabilityLabel(cap.key) }}</text>
            <rect x="16" y="17" width="248" height="32" rx="10" fill="#f3eee7" />
            <SceneAction v-for="(option, i) in cap.options" :key="option"
              :x="16 + i * 248 / cap.options.length" :y="17" :width="248 / cap.options.length" :height="32"
              :label="capabilityLabel(cap.key) + ' · ' + optionLabel(option)" :selected="option === values[cap.key]"
              :disabled="disabled(cap) || !!confirm" @activate="send(cap, option)">
              <rect v-if="option === values[cap.key]" x="2" y="2" :width="248 / cap.options.length - 4" height="28" rx="8" fill="white" />
              <text :x="124 / cap.options.length" y="20" text-anchor="middle" :class="{ active: option === values[cap.key] }">
                {{ optionLabel(option) }}
              </text>
            </SceneAction>
          </template>
          <template v-else>
            <text x="18" y="30">{{ capabilityLabel(cap.key) }}</text>
            <text x="148" y="30" text-anchor="end">{{ valueLabel(cap, values[cap.key]) }}</text>
            <SceneAction v-if="cap.writable && cap.valueType === 'boolean'" :x="165" :y="7" :width="98" :height="38"
              :label="toggleLabel(cap)" :disabled="disabled(cap) || !!confirm" @activate="send(cap, !values[cap.key])">
              <rect x="2" y="2" width="94" height="34" rx="10" fill="#f8eadf" />
              <text x="49" y="24" text-anchor="middle" class="active">{{ toggleLabel(cap) }}</text>
            </SceneAction>
          </template>
        </g>
        <g v-if="paged" :transform="'translate(0 ' + pagerY + ')'">
          <SceneAction :x="15" :y="1" :width="90" :height="40" label="上一组" :disabled="page === 0 || !!confirm" @activate="page--">
            <text x="45" y="25" text-anchor="middle" class="active">上一组</text>
          </SceneAction>
          <text x="140" y="26" text-anchor="middle" class="scene-controls__status">{{ page + 1 }} / {{ pages }}</text>
          <SceneAction :x="175" :y="1" :width="90" :height="40" label="下一组" :disabled="page >= pages - 1 || !!confirm" @activate="page++">
            <text x="45" y="25" text-anchor="middle" class="active">下一组</text>
          </SceneAction>
        </g>
        <g :transform="'translate(0 ' + footer + ')'" role="status" aria-live="polite">
          <template v-if="confirm">
            <text x="16" y="24">{{ confirm.label }}？</text>
            <SceneAction :x="136" :y="2" :width="56" :height="34" label="取消" @activate="confirm = undefined">
              <text x="28" y="22" text-anchor="middle">取消</text>
            </SceneAction>
            <SceneAction :x="194" :y="2" :width="73" :height="34" :label="'确认' + confirm.label"
              @activate="send(confirm.cap, confirm.value, true)">
              <rect x="1" y="1" width="71" height="32" rx="10" fill="var(--accent)" />
              <text x="36" y="22" text-anchor="middle" fill="white">确认</text>
            </SceneAction>
          </template>
          <template v-else>
            <text x="18" y="24" class="scene-controls__status" :class="{ active: feedback }">
              <title>{{ status }}</title>{{ shorten(status, element.deviceId ? (feedback ? (panorama ? 13 : 20) : 8) : 26) }}
            </text>
            <SceneAction v-if="element.deviceId && !feedback && !busy && device?.online" :x="panorama ? 114 : 188"
              :y="2" :width="70" :height="34" :label="focused ? '回到原视角' : '近看设备'" @activate="emit('focus')">
              <g transform="translate(9 10)"><AppIcon :name="focused ? 'reset' : 'focus'" :size="15" /></g>
              <text x="29" y="21" class="scene-controls__status">{{ focused ? '还原' : '近看' }}</text>
            </SceneAction>
            <SceneAction v-if="element.deviceId && panorama" :x="185" :y="2" :width="85" :height="34" label="查看设备详情" @activate="emit('details')">
              <text x="10" y="21" class="active">设备详情</text>
              <g transform="translate(62 10)" class="scene-controls__icon"><AppIcon name="next" :size="14" /></g>
            </SceneAction>
          </template>
        </g>
      </g>
    </g>
  </svg>
</template>

<style scoped lang="scss" src="./SceneControls.scss"></style>
