import { defineStore } from 'pinia'
import { shallowRef } from 'vue'
import { sampleLayout } from '@/fixtures/sampleLayout'

export const useLayoutStore = defineStore('layout', () => {
  const layout = shallowRef(sampleLayout)
  return { layout }
})
