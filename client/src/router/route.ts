import { createRouter, createWebHashHistory } from 'vue-router'
import { initAuth, store } from '../store'

// 路由级懒加载，降低首屏单包体积（P1-5）
const Navigator = () => import('../components/Navigator.vue')
const Collect = () => import('../components/Collect.vue')
const Worklog = () => import('../components/Worklog.vue')
const Ruminate = () => import('../components/Ruminate.vue')
const Login = () => import('../components/Login.vue')
const Register = () => import('../components/Register.vue')

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    {
      name: 'source',
      path: '/',
      component: Navigator
    },
    {
      name: 'collect',
      path: '/collect',
      component: Collect
    },
    {
      name: 'worklog',
      path: '/worklog',
      component: Worklog
    },
    {
      name: 'ruminate',
      path: '/ruminate',
      component: Ruminate
    },
    {
      name: 'login',
      path: '/login',
      component: Login,
      meta: { public: true }
    },
    {
      name: 'register',
      path: '/register',
      component: Register,
      meta: { public: true }
    },
    {
      path: '/:pathMatch(.*)*',
      redirect: '/'
    }
  ]
})

router.beforeEach(async (to) => {
  if (to.meta.public) return true
  await initAuth()
  if (!store.user) return { name: 'login', query: { redirect: to.fullPath } }
})

export default router
