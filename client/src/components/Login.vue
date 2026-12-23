<template>
  <div class="auth-page">
    <button
      class="theme-corner-btn"
      type="button"
      :aria-label="theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'"
      :title="theme === 'dark' ? '切换到浅色' : '切换到深色'"
      @click="toggleTheme"
    >
      <svg v-if="theme === 'dark'" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="12" cy="12" r="5" />
        <line x1="12" y1="1" x2="12" y2="3" />
        <line x1="12" y1="21" x2="12" y2="23" />
        <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
        <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
        <line x1="1" y1="12" x2="3" y2="12" />
        <line x1="21" y1="12" x2="23" y2="12" />
        <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
        <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
      </svg>
      <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
      </svg>
    </button>

    <div class="auth-card app-panel">
      <div class="brand">
        <LogoMark :size="32" />
        <h1 class="logo">一览</h1>
      </div>
      <p class="subtitle">一览无余，一触即达</p>
      <form novalidate @submit.prevent="submit">
        <div class="field-group">
          <label class="field-label" for="login-username">用户名</label>
          <a-input
            id="login-username"
            ref="usernameRef"
            v-model:value="username"
            size="large"
            autocomplete="username"
            autocapitalize="off"
            spellcheck="false"
            placeholder="请输入用户名"
          >
            <template #prefix><UserOutlined /></template>
          </a-input>
        </div>
        <div class="field-group">
          <label class="field-label" for="login-password">密码</label>
          <a-input-password
            id="login-password"
            ref="passwordRef"
            v-model:value="password"
            size="large"
            autocomplete="current-password"
            placeholder="请输入密码"
          >
            <template #prefix><LockOutlined /></template>
          </a-input-password>
        </div>
        <div class="error" role="alert">{{ error }}</div>
        <a-button
          class="submit"
          type="primary"
          html-type="submit"
          size="large"
          block
          :loading="loading"
        >
          登录
        </a-button>
      </form>
      <div class="hint">
        <span v-if="!allowRegister">账号由管理员分配，暂不开放自助注册</span>
        <router-link v-else class="link" to="/register">没有账号？立即注册</router-link>
      </div>
    </div>
  </div>
</template>
<script lang="ts">
import { defineComponent, nextTick } from 'vue'
import axios from 'axios'
import { UserOutlined, LockOutlined } from '@ant-design/icons-vue'
import { store, login } from '../store'
import LogoMark from './LogoMark.vue'
import { getApiError } from '../utils/api'
import { theme, toggleTheme } from '../composables/useTheme'

function safeRedirect(raw: unknown): string {
  if (typeof raw !== 'string') return '/'
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/'
  if (raw === '/login' || raw === '/register') return '/'
  return raw
}

export default defineComponent({
  name: 'Login',
  components: { UserOutlined, LockOutlined, LogoMark },
  setup() {
    return { theme, toggleTheme }
  },
  data() {
    return {
      username: '',
      password: '',
      loading: false,
      error: '',
      allowRegister: false
    }
  },
  async mounted() {
    if (store.user) {
      this.$router.replace('/')
      return
    }
    try {
      const { data } = await axios.get<{ allowRegister: boolean }>('/api/auth/config')
      this.allowRegister = data.allowRegister === true
    } catch {
      // 拿不到配置时按关闭注册处理
    }
  },
  methods: {
    focusRef(name: 'usernameRef' | 'passwordRef') {
      nextTick(() => {
        const comp = this.$refs[name] as { focus?: () => void } | undefined
        comp?.focus?.()
      })
    },
    async submit() {
      if (!this.username.trim()) {
        this.error = '请输入用户名'
        this.focusRef('usernameRef')
        return
      }
      if (!this.password) {
        this.error = '请输入密码'
        this.focusRef('passwordRef')
        return
      }
      this.loading = true
      this.error = ''
      try {
        await login(this.username.trim(), this.password)
        this.$router.replace(safeRedirect(this.$route.query.redirect))
      } catch (e) {
        this.error = getApiError(e, '登录失败')
      } finally {
        this.loading = false
      }
    }
  }
})
</script>
<style lang="scss" scoped>
.auth-page {
  min-height: 100vh;
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 20px;
  box-sizing: border-box;
  position: relative;
}

.theme-corner-btn {
  position: fixed;
  top: 16px;
  right: 16px;
  width: 36px;
  height: 36px;
  border-radius: var(--radius-ctrl);
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: color 0.15s, background 0.15s;

  &:hover {
    color: var(--text-1);
    background: var(--hover);
  }
}

.auth-card {
  width: 380px;
  max-width: 100%;
  padding: 32px 28px 26px;
  box-sizing: border-box;

  .brand {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    margin-bottom: 6px;
  }

  .logo {
    margin: 0;
    font-size: 24px;
    font-weight: 700;
    letter-spacing: 0.08em;
    color: var(--text-1);
  }

  .subtitle {
    text-align: center;
    color: var(--text-2);
    margin: 0 0 24px;
    font-size: 13px;
  }

  .field-group {
    margin-bottom: 14px;
  }

  .field-label {
    display: block;
    font-size: 13px;
    font-weight: 500;
    color: var(--text-2);
    margin-bottom: 6px;
  }

  .error {
    min-height: 20px;
    color: var(--negative);
    font-size: 13px;
    margin: 4px 0;
  }

  .submit {
    margin: 8px 0 16px;
  }

  .hint {
    text-align: center;
    color: var(--text-3);
    font-size: 13px;

    .link {
      color: var(--accent-ink);
      font-weight: 500;
    }
  }
}
</style>
