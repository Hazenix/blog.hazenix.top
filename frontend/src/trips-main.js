import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createWebHistory } from 'vue-router'
import Trips from './views/Trips.vue'
import './trips.css'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [{ path: '/trips/:slug?', name: 'Trips', component: Trips }],
})

document.title = '旅行 | Hazenix的后端札记'
document.documentElement.classList.toggle('dark', localStorage.getItem('theme') === 'dark')

const app = createApp(Trips)
app.use(createPinia())
app.use(router)
await router.isReady()
app.mount('#app')
