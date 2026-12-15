<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import AppButton from '@/components/ui/AppButton/AppButton.vue'
import AppIcon from '@/components/ui/AppIcon/AppIcon.vue'
import { useLayoutStore } from '@/stores/layout'
import { STARTER, starterPlan } from '@/utils/starterPlan'

const layout = useLayoutStore()
const router = useRouter()
const name = ref('我的家')
const count = ref(1)
const width = ref(800)
const depth = ref(600)
const height = ref(280)
const sample = ref(false)
const working = ref(false)
const size = computed(() => sample.value ? STARTER : {
  widthCm: width.value, depthCm: depth.value, heightCm: height.value,
})

async function create() {
  working.value = true
  try {
    const { widthCm, depthCm, heightCm } = size.value
    const ok = await layout.provision({
      name: name.value, widthCm, depthCm, floorCount: count.value, totalHeightCm: heightCm * count.value,
    }, sample.value ? starterPlan() : undefined)
    if (ok) await router.replace({ name: 'plan' })
  } finally { working.value = false }
}
</script>

<template>
  <form class="setup panel" @submit.prevent="create">
    <header>
      <h1>创建你的户型</h1>
      <p class="hint">每个账号有一套独立住宅。选好画布大小，就可以开始画墙和房间。</p>
    </header>
    <label class="field">住宅名称
      <input v-model.trim="name" class="input" required maxlength="128" />
    </label>
    <div class="field-row" role="group" aria-label="起始户型">
      <AppButton :variant="sample ? 'secondary' : 'soft'" :aria-pressed="!sample" @click="sample = false">
        <AppIcon name="plan" :size="18" />空白绘制
      </AppButton>
      <AppButton :variant="sample ? 'soft' : 'secondary'" :aria-pressed="sample" @click="sample = true">
        <AppIcon name="home" :size="18" />参考户型
      </AppButton>
    </div>
    <div v-if="!sample" class="field-row">
      <label class="field">宽度（厘米）<input v-model.number="width" type="number" required min="1" class="input" /></label>
      <label class="field">进深（厘米）<input v-model.number="depth" type="number" required min="1" class="input" /></label>
    </div>
    <p v-else class="hint">首层采用 940 × 740 厘米的客厅、卧室和书房，其余楼层留空。保存布局后才会添加设备。</p>
    <div class="field-row">
      <label class="field">楼层数
        <input v-model.number="count" type="number" required min="1" max="100" class="input" />
      </label>
      <label class="field">每层高度（厘米）
        <input v-if="!sample" v-model.number="height" type="number" required min="1" class="input" />
        <input v-else :value="size.heightCm" readonly class="input" />
      </label>
    </div>
    <p class="hint">共 {{ count || 0 }} 层，整屋高 {{ Math.round(size.heightCm * count) / 100 }} 米。建好后可以在楼层设置里调整。</p>
    <p v-if="layout.error" class="notice notice--error" role="alert">{{ layout.error }}</p>
    <AppButton type="submit" variant="primary" :loading="working" :disabled="!name">{{ sample ? '使用参考户型' : '从空白开始画' }}</AppButton>
  </form>
</template>

<style scoped lang="scss" src="./HouseSetup.scss"></style>
