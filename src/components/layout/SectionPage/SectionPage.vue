<script setup lang="ts">
defineProps<{ title: string; note?: string }>()
</script>

<template>
  <section class="section-page">
    <h1 class="visually-hidden">{{ title }}</h1>
    <p v-if="note" class="section-page__note">{{ note }}</p>
    <div class="section-page__body"><slot /></div>
  </section>
</template>

<style scoped lang="scss" src="./SectionPage.scss"></style>
