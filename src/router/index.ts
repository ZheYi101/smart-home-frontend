import LoginPage from '@/pages/LoginPage/LoginPage.vue'
import { createRouter, createWebHistory } from 'vue-router'

export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior(to, from, savedPosition) {
    return savedPosition ?? (to.path !== from.path ? { left: 0, top: 0 } : false)
  },
  routes: [
    {
      path: '/',
      component: () => import('@/app/WorkspaceLayout/WorkspaceLayout.vue'),
      children: [
        { path: '', name: 'home', component: () => import('@/pages/HomePage/HomePage.vue') },
        { path: 'manage', redirect: { name: 'items' } },
        { path: 'manage/plan', name: 'plan', meta: { admin: true }, component: () => import('@/pages/PlanPage/PlanPage.vue') },
        { path: 'manage/items', name: 'items', component: () => import('@/pages/ItemsPage/ItemsPage.vue') },
        { path: 'manage/catalog', name: 'catalog', meta: { admin: true }, component: () => import('@/pages/CatalogPage/CatalogPage.vue') },
        { path: 'manage/scenes', name: 'scenes', component: () => import('@/pages/ScenesPage/ScenesPage.vue') },
        { path: 'account', name: 'login', component: LoginPage },
      ],
    },
    ...['plan', 'items', 'catalog', 'scenes', 'login'].map(name => ({ path: '/' + name, redirect: { name } })),
    { path: '/devices', redirect: { name: 'items', query: { devices: '1' } } },
    { path: '/:pathMatch(.*)*', redirect: { name: 'home' } },
  ],
})
