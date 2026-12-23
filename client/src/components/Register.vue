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
      <p class="subtitle">创建你的个人导航工作台</p>

      <div v-if="configLoaded && !allowRegister" class="closed-notice">
        <p>当前站点暂未开放自助注册，请联系管理员分配账号。</p>
        <router-link class="link" to="/login">返回登录</router-link>
      </div>

      <form v-else novalidate @submit.prevent="submit">
        <div class="field-group">
          <label class="field-label" for="reg-username">用户名</label>
          <a-input
            id="reg-username"
            ref="usernameRef"
            v-model:value="username"
            size="large"
            autocomplete="username"
            autocapitalize="off"
            spellcheck="false"
            placeholder="2-24 位字母、数字、下划线或中划线"
          >
            <template #prefix><UserOutlined /></template>
          </a-input>
        </div>
        <div class="field-group">
          <label class="field-label" for="reg-password">密码</label>
          <a-input-password
            id="reg-password"
            ref="passwordRef"
            v-model:value="password"
            size="large"
            autocomplete="new-password"
            placeholder="至少 8 位"
          >
            <template #prefix><LockOutlined /></template>
          </a-input-password>
        </div>
        <div class="field-group">
          <label class="field-label" for="reg-confirm">确认密码</label>
          <a-input-password
            id="reg-confirm"
            ref="confirmRef"
            v-model:value="confirmed"
            size="large"
            autocomplete="new-password"
            placeholder="再次输入密码"
          >
            <template #prefix><LockOutlined /></template>
          </a-input-password>
        </div>
        <div class="error" role="alert">{{ error }}</div>
        <a-button class="submit" type="primary" html-type="submit" size="large" block :loading="loading">
          注册
        </a-button>
        <div class="hint">
          <router-link class="link" to="/login">已有账号？去登录</router-link>
        </div>
      </form>
    </div>
  </div>
</template>
<script lang="ts">
import { defineComponent, nextTick } from 'vue'
import axios from 'axios'
import { UserOutlined, LockOutlined } from '@ant-design/icons-vue'
import { store, register } from '../store'
import LogoMark from './LogoMark.vue'
import { getApiError } from '../utils/api'
import { theme, toggleTheme } from '../composables/useTheme'

export default defineComponent({
  name: 'Register',
  components: { UserOutlined, LockOutlined, LogoMark },
  setup() {
    return { theme, toggleTheme }
  },
  data() {
    return {
      username: '',
      password: '',
      confirmed: '',
      loading: false,
      error: '',
      allowRegister: false,
      configLoaded: false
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
      this.allowRegister = false
    } finally {
      this.configLoaded = true
    }
  },
  methods: {
    focusRef(name: 'usernameRef' | 'passwordRef' | 'confirmRef') {
      nextTick(() => {
        const comp = this.$refs[name] as { focus?: () => void } | undefined
        comp?.focus?.()
      })
    },
    async submit() {
      const username = this.username.trim()
      const password = this.password
      if (!username || !/^[a-zA-Z0-9_-]{2,24}$/.test(username)) {
        this.error = '用户名需为 2-24 位字母、数字、下划线或中划线'
        this.focusRef('usernameRef')
        return
      }
      if (password.length < 8) {
        this.error = '密码至少 8 位'
        this.focusRef('passwordRef')
        return
      }
      if (password !== this.confirmed) {
        this.error = '两次输入的密码不一致'
        this.focusRef('confirmRef')
        return
      }
      this.loading = true
      this.error = ''
      try {
        await register(username, password)
        this.$router.replace('/')
      } catch (e) {
        this.error = getApiError(e, '注册失败')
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

  .closed-notice {
    padding: 18px 16px;
    border-radius: var(--radius-card);
    border: 1px solid var(--border);
    background: var(--raised);
    text-align: center;
    color: var(--text-2);
    font-size: 14px;

    p {
      margin: 0 0 12px;
    }

    .link {
      color: var(--accent-ink);
      font-weight: 500;
    }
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
