<script setup lang="ts">
import { ROOM_TYPES } from '@/stores/layout'
import type { FloorContents, ItemType } from '@/types/layout'
import type { ReviewRoom, ReviewItem } from '@/types/vision'
import type { Proposal } from '@/utils/vision/proposal'
import { polygonArea } from '@/utils/geometry'

const reviews = defineModel<ReviewRoom[]>({ required: true })
const props = defineProps<{ plan: Proposal; source: FloorContents; types: ItemType[]; local: boolean }>()

function chooseType(item: ReviewItem, room: ReviewRoom, event: Event) {
  item.typeId = (event.target as HTMLSelectElement).value
  const type = props.types.find(t => t.id === item.typeId)
  const duplicate = props.source.items.some(it => it.roomId === room.targetId && it.itemTypeId === type?.id)
  item.enabled = !!type && !type.deviceTypeId && !duplicate
}
function chooseRoom(room: ReviewRoom, event: Event) {
  room.targetId = (event.target as HTMLSelectElement).value
  room.updateDetails = false
  for (const item of room.furniture) {
    const duplicate = props.source.items.some(it => it.roomId === room.targetId && it.itemTypeId === item.typeId)
    if (duplicate || props.types.find(t => t.id === item.typeId)?.deviceTypeId) item.enabled = false
  }
}
</script>

<template>
  <article v-for="(room, i) in reviews" :key="i" class="room-review">
    <header>
      <label>
        <input v-model="room.enabled" type="checkbox" :aria-label="'采用房间 ' + (i + 1)" />
        <strong>{{ room.name || '未命名房间' }}</strong>
      </label>
      <span v-if="!local && room.confidence < .65" class="pill pill--warn">待核实</span>
      <span v-if="plan.checks[i].room" class="hint">{{ (polygonArea(plan.checks[i].room!.vertices) / 10000).toFixed(2) }} m²</span>
    </header>
    <template v-if="room.enabled">
      <label v-if="source.rooms.length" class="field">匹配房间
        <select :value="room.targetId" class="select" @change="chooseRoom(room, $event)">
          <option value="">新建房间</option>
          <option v-for="r in source.rooms" :key="r.id" :value="r.id">已有 · {{ r.name }}</option>
        </select>
      </label>
      <label v-if="room.targetId" class="hint">
        <input v-model="room.updateDetails" type="checkbox" /> 同步名称和用途，保留原有轮廓
      </label>
      <div v-if="!room.targetId || room.updateDetails" class="field-row">
        <label class="field">房间名称<input v-model="room.name" maxlength="48" class="input" /></label>
        <label class="field">房间用途
          <select v-model="room.roomType" class="select">
            <option v-for="t in ROOM_TYPES" :key="t.value" :value="t.value">{{ t.label }}</option>
          </select>
        </label>
      </div>
      <p v-if="plan.checks[i].error" class="room-review__error">{{ plan.checks[i].error }}</p>
      <div v-for="(item, j) in room.furniture" :key="j" class="room-review__item">
        <label>
          <input v-model="item.enabled" type="checkbox" :aria-label="'加入' + item.name" />
          {{ item.name }}
        </label>
        <select :value="item.typeId" class="select" @change="chooseType(item, room, $event)" :aria-label="item.name + '模板'">
          <option value="">请选择模板</option>
          <option v-for="t in types" :key="t.id" :value="t.id">{{ t.name }}{{ t.deviceTypeId ? ' · 智能' : '' }}</option>
        </select>
        <select v-if="item.enabled && types.find(t => t.id === item.typeId)?.defaultAnchorType !== 'wall'"
          v-model.number="item.rotation" class="select" :aria-label="item.name + '旋转'">
          <option v-for="deg in [0, 90, 180, 270]" :key="deg" :value="deg">{{ deg }}°</option>
        </select>
        <p v-if="plan.checks[i].items[j]" class="room-review__error">{{ plan.checks[i].items[j] }}</p>
        <p v-else-if="!item.typeId" class="hint">没有对应模板，可手动选择。</p>
        <p v-else-if="types.find(t => t.id === item.typeId)?.deviceTypeId" class="hint">勾选并保存后会添加智能设备。</p>
        <p v-else-if="!item.enabled && item.confidence < .5" class="hint">请核实后再勾选。</p>
        <p v-else-if="!item.enabled && source.items.some(it => it.roomId === room.targetId && it.itemTypeId === item.typeId)" class="hint">已有同类物品，勾选将再放一件。</p>
      </div>
    </template>
  </article>
</template>

<style scoped lang="scss" src="./RoomReview.scss"></style>
