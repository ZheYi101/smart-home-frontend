import { createApp } from 'vue'
import { createPinia } from 'pinia'
import '@/styles/global.scss'
import Bench from './PlanBenchmark.vue'
createApp(Bench).use(createPinia()).mount('#app')
