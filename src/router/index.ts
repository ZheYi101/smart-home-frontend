import LoginPage from '@/pages/LoginPage/LoginPage.vue'
import { createRouter, createWebHistory } from 'vue-router'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      component: () => import('@/app/WorkspaceLayout/WorkspaceLayout.vue'),
      children: [
        { path: '', redirect: '/plan' },
        { path: 'plan', name: 'plan', component: () => import('@/pages/PlanPage/PlanPage.vue') },
        { path: 'items', name: 'items', component: () => import('@/pages/ItemsPage/ItemsPage.vue') },
        { path: 'catalog', name: 'catalog', component: () => import('@/pages/CatalogPage/CatalogPage.vue') },
        { path: 'devices', name: 'devices', component: () => import('@/pages/DevicesPage/DevicesPage.vue') },
        { path: 'scenes', name: 'scenes', component: () => import('@/pages/ScenesPage/ScenesPage.vue') },
        { path: 'login', name: 'login', component: LoginPage },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: '/plan' },
  ],
})
