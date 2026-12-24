<template>
  <div id="app">
    <a-config-provider :theme="antdTheme">
      <AppBackground />

      <router-view v-if="isAuthPage" />

      <template v-else-if="ready">
        <div class="app-shell">
          <!-- 桌面端左侧 228px 素纸边栏 -->
          <aside class="sidebar" aria-label="主导航与分类">
            <div class="brand-row">
              <router-link class="brand" to="/">
                <LogoMark :size="24" />
                <span class="brand-name">一览</span>
              </router-link>
              <button
                class="icon-btn"
                type="button"
                :aria-label="theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'"
                :title="theme === 'dark' ? '切换到浅色' : '切换到深色'"
                @click="toggleTheme"
              >
                <svg v-if="theme === 'dark'" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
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
                <svg v-else width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                </svg>
              </button>
            </div>

            <nav class="nav-group" aria-label="工作台模块">
              <router-link to="/" class="nav-item" :class="{ active: activePath === '/' }">
                <HomeOutlined class="nav-icon" />
                <span class="nav-label">书签导航</span>
                <span class="nav-count num">{{ totalBookmarks }}</span>
              </router-link>
              <router-link to="/collect" class="nav-item" :class="{ active: activePath === '/collect' }">
                <StarOutlined class="nav-icon" />
                <span class="nav-label">稍后读</span>
                <span v-if="unreadCollections > 0" class="nav-badge num">{{ unreadCollections }}</span>
                <span v-else class="nav-count num">0</span>
              </router-link>
              <router-link to="/worklog" class="nav-item" :class="{ active: activePath === '/worklog' }">
                <EditOutlined class="nav-icon" />
                <span class="nav-label">工作日志</span>
                <span v-if="openWorklogs > 0" class="nav-badge num">{{ openWorklogs }}</span>
                <span v-else class="nav-count num">0</span>
              </router-link>
              <router-link to="/ruminate" class="nav-item" :class="{ active: activePath === '/ruminate' }">
                <BulbOutlined class="nav-icon" />
                <span class="nav-label">知识反刍</span>
                <span v-if="krPendingCount > 0" class="nav-badge num">{{ krPendingCount }}</span>
                <span v-else class="nav-count num">{{ krTotalCards }}</span>
              </router-link>
            </nav>

            <div class="rail-sep" />

            <!-- 动态书签分类目录 -->
            <div class="nav-group cats-group" aria-label="书签分类">
              <div class="nav-section-title">
                <span>书签分类</span>
                <button type="button" class="text-action" @click="openNewCategory">+ 新建</button>
              </div>
              <div v-if="categories.length === 0" class="cats-empty">暂无分类</div>
              <div
                v-for="cat in categories"
                :key="cat.key"
                class="cat-row"
                :class="{ active: activePath === '/' && store.activeCategory === cat.key }"
              >
                <button type="button" class="cat-btn" @click="selectCategory(cat.key)">
                  <FolderOutlined class="nav-icon" />
                  <span class="nav-label">{{ cat.label }}</span>
                  <span class="nav-count num">{{ cat.count }}</span>
                </button>
                <a-dropdown trigger="click" placement="bottomRight">
                  <button
                    type="button"
                    class="cat-more"
                    :aria-label="`管理分类 ${cat.label}`"
                    @click.stop
                  >
                    <MoreOutlined />
                  </button>
                  <template #overlay>
                    <a-menu>
                      <a-menu-item key="rename" @click="openRenameCategory(cat.key, cat.label)">
                        重命名分类
                      </a-menu-item>
                      <a-menu-item key="delete" danger @click="confirmDeleteCategory(cat.key, cat.label, cat.count)">
                        删除分类及书签
                      </a-menu-item>
                    </a-menu>
                  </template>
                </a-dropdown>
              </div>
            </div>

            <div class="sidebar-footer">
              <a-dropdown trigger="click" placement="topLeft">
                <button type="button" class="user-btn">
                  <span class="avatar">{{ initial }}</span>
                  <span class="user-meta">
                    <span class="user-name">{{ username }}</span>
                    <span class="user-sub">账号与安全</span>
                  </span>
                </button>
                <template #overlay>
                  <a-menu>
                    <a-menu-item key="settings" @click="settingsVisible = true">
                      <SlidersOutlined /> 偏好设置
                    </a-menu-item>
                    <a-menu-item key="password" @click="pwVisible = true">
                      <SettingOutlined /> 修改密码
                    </a-menu-item>
                    <a-menu-item key="logout" @click="onLogout">
                      <LogoutOutlined /> 退出登录
                    </a-menu-item>
                  </a-menu>
                </template>
              </a-dropdown>
              <button
                type="button"
                class="icon-btn"
                aria-label="打开偏好设置"
                title="偏好设置"
                @click="settingsVisible = true"
              >
                <SlidersOutlined />
              </button>
            </div>
          </aside>

          <!-- 右侧内嵌工作纸面 -->
          <div class="workspace">
            <!-- 移动端 / 平板顶栏（桌面端隐藏，避免双顶栏） -->
            <header class="mobile-header">
              <button
                class="icon-btn"
                type="button"
                aria-label="打开导航菜单"
                @click="navDrawer = true"
              >
                <MenuOutlined />
              </button>
              <router-link class="brand" to="/">
                <LogoMark :size="22" />
                <span class="brand-name">一览</span>
              </router-link>
              <div class="mobile-actions">
                <!-- 首页已有 Omnibar，避免上下双搜索入口重叠（UI-11）；内页保留快捷搜索按钮 -->
                <button
                  v-if="activePath !== '/'"
                  class="icon-btn"
                  type="button"
                  aria-label="打开快速搜索"
                  title="快速搜索"
                  @click="cmdVisible = true"
                >
                  <SearchOutlined />
                </button>
                <button
                  class="icon-btn"
                  type="button"
                  :aria-label="theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'"
                  @click="toggleTheme"
                >
                  <svg v-if="theme === 'dark'" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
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
                  <svg v-else width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                  </svg>
                </button>
              </div>
            </header>

            <main class="app-main">
              <router-view @open-cmd="cmdVisible = true" @open-settings="settingsVisible = true" />
            </main>
          </div>
        </div>

        <!-- 移动端导航抽屉（补齐用户身份与新建/管理分类能力 UI-11） -->
        <a-drawer v-model:open="navDrawer" placement="left" :width="280">
          <template #title>
            <span class="drawer-title">
              <LogoMark :size="20" />
              <span>一览</span>
            </span>
          </template>
          <div class="drawer-user">
            <span class="avatar">{{ initial }}</span>
            <div class="user-meta">
              <div class="user-name">{{ username }}</div>
              <div class="user-sub">已登录</div>
            </div>
          </div>
          <div class="drawer-divider" />
          <div class="drawer-nav">
            <router-link
              to="/"
              class="drawer-link"
              :class="{ active: activePath === '/' }"
              @click="navDrawer = false"
            >
              <HomeOutlined />
              <span>书签导航</span>
              <span class="nav-count num">{{ totalBookmarks }}</span>
            </router-link>
            <router-link
              to="/collect"
              class="drawer-link"
              :class="{ active: activePath === '/collect' }"
              @click="navDrawer = false"
            >
              <StarOutlined />
              <span>稍后读</span>
              <span class="nav-count num">{{ unreadCollections }}</span>
            </router-link>
            <router-link
              to="/worklog"
              class="drawer-link"
              :class="{ active: activePath === '/worklog' }"
              @click="navDrawer = false"
            >
              <EditOutlined />
              <span>工作日志</span>
              <span class="nav-count num">{{ openWorklogs }}</span>
            </router-link>
            <router-link
              to="/ruminate"
              class="drawer-link"
              :class="{ active: activePath === '/ruminate' }"
              @click="navDrawer = false"
            >
              <BulbOutlined />
              <span>知识反刍</span>
              <span class="nav-count num">{{ krPendingCount > 0 ? krPendingCount : krTotalCards }}</span>
            </router-link>
          </div>
          <div class="drawer-divider" />
          <div class="drawer-section-head">
            <span class="drawer-section-label">书签分类</span>
            <button
              type="button"
              class="text-action"
              @click="navDrawer = false; openNewCategory()"
            >
              + 新建
            </button>
          </div>
          <div class="drawer-nav">
            <div
              v-for="cat in categories"
              :key="cat.key"
              class="drawer-cat-row"
              :class="{ active: activePath === '/' && store.activeCategory === cat.key }"
            >
              <button
                type="button"
                class="drawer-link"
                :class="{ active: activePath === '/' && store.activeCategory === cat.key }"
                @click="selectCategory(cat.key); navDrawer = false"
              >
                <FolderOutlined />
                <span class="nav-label">{{ cat.label }}</span>
                <span class="nav-count num">{{ cat.count }}</span>
              </button>
              <a-dropdown trigger="click" placement="bottomRight">
                <button
                  type="button"
                  class="drawer-cat-more"
                  :aria-label="`管理分类 ${cat.label}`"
                  @click.stop
                >
                  <MoreOutlined />
                </button>
                <template #overlay>
                  <a-menu>
                    <a-menu-item
                      key="rename"
                      @click="navDrawer = false; openRenameCategory(cat.key, cat.label)"
                    >
                      重命名分类
                    </a-menu-item>
                    <a-menu-item
                      key="delete"
                      danger
                      @click="navDrawer = false; confirmDeleteCategory(cat.key, cat.label, cat.count)"
                    >
                      删除分类及书签
                    </a-menu-item>
                  </a-menu>
                </template>
              </a-dropdown>
            </div>
          </div>
          <div class="drawer-divider" />
          <button type="button" class="drawer-link" @click="navDrawer = false; settingsVisible = true">
            <SlidersOutlined />
            <span>偏好设置</span>
          </button>
          <button type="button" class="drawer-link" @click="navDrawer = false; pwVisible = true">
            <SettingOutlined />
            <span>修改密码</span>
          </button>
          <button type="button" class="drawer-link" @click="navDrawer = false; onLogout()">
            <LogoutOutlined />
            <span>退出登录</span>
          </button>
        </a-drawer>

        <!-- 新建 / 重命名分类弹窗 -->
        <a-modal
          v-model:open="catModalOpen"
          :title="catModalMode === 'new' ? '新建分类' : '重命名分类'"
          ok-text="确认"
          cancel-text="取消"
          :width="380"
          @ok="confirmCatModal"
        >
          <div class="cat-modal-field">
            <label for="cat-name-input">分类名称</label>
            <a-input
              id="cat-name-input"
              v-model:value="catModalValue"
              :maxlength="64"
              placeholder="例如：AI 工具、常用研发、团队文档"
              @press-enter="confirmCatModal"
            />
          </div>
        </a-modal>
      </template>

      <template v-else>
        <div class="boot-loading">
          <a-spin size="large" />
        </div>
      </template>

      <CommandPalette
        :open="cmdVisible"
        @close="cmdVisible = false"
        @open-settings="settingsVisible = true"
      />
      <SettingsDrawer :open="settingsVisible" @close="settingsVisible = false" />
      <ChangePasswordModal :open="pwVisible" @close="pwVisible = false" />
    </a-config-provider>
  </div>
</template>

<script lang="ts">
import { defineComponent } from 'vue'
import {
  HomeOutlined,
  StarOutlined,
  EditOutlined,
  BulbOutlined,
  LogoutOutlined,
  SettingOutlined,
  MenuOutlined,
  FolderOutlined,
  MoreOutlined,
  SlidersOutlined,
  SearchOutlined
} from '@ant-design/icons-vue'
import { message, Modal } from 'ant-design-vue'
import { store, logout, renameCategory, deleteCategory } from './store'
import AppBackground from './components/AppBackground.vue'
import ChangePasswordModal from './components/ChangePasswordModal.vue'
import SettingsDrawer from './components/SettingsDrawer.vue'
import CommandPalette from './components/CommandPalette.vue'
import LogoMark from './components/LogoMark.vue'
import { theme, toggleTheme } from './composables/useTheme'
import { antdTheme } from './theme/theme'
import { categoryLabel, orderedCategories } from './utils/categories'
import { getApiError } from './utils/api'
import type { BookmarkCategory } from './types'

export default defineComponent({
  name: 'App',
  components: {
    HomeOutlined,
    StarOutlined,
    EditOutlined,
    BulbOutlined,
    LogoutOutlined,
    SettingOutlined,
    MenuOutlined,
    FolderOutlined,
    MoreOutlined,
    SlidersOutlined,
    SearchOutlined,
    AppBackground,
    ChangePasswordModal,
    SettingsDrawer,
    CommandPalette,
    LogoMark
  },
  setup() {
    return { store, theme, toggleTheme, antdTheme }
  },
  data() {
    return {
      navDrawer: false,
      pwVisible: false,
      settingsVisible: false,
      cmdVisible: false,
      catModalOpen: false,
      catModalMode: 'new' as 'new' | 'rename',
      catModalFrom: '' as BookmarkCategory,
      catModalValue: ''
    }
  },
  computed: {
    isAuthPage(): boolean {
      return !!this.$route.meta.public
    },
    ready(): boolean {
      return store.ready
    },
    username(): string {
      return (store.user && store.user.username) || ''
    },
    initial(): string {
      return (this.username[0] || '?').toUpperCase()
    },
    activePath(): string {
      return this.$route.path === '' ? '/' : this.$route.path
    },
    categories(): { key: BookmarkCategory; label: string; count: number }[] {
      return orderedCategories(store.bookmarks).map((key) => ({
        key,
        label: categoryLabel(key),
        count: (store.bookmarks[key] || []).length
      }))
    },
    totalBookmarks(): number {
      return Object.values(store.bookmarks).reduce((sum, list) => sum + list.length, 0)
    },
    unreadCollections(): number {
      return store.collections.filter((c) => !c.is_read).length
    },
    openWorklogs(): number {
      return store.worklogs.filter((w) => !w.is_done).length
    },
    krPendingCount(): number {
      if (!store.krOverview) return 0
      return store.krOverview.due_feynman + store.krOverview.active_conflicts
    },
    krTotalCards(): number {
      return store.krOverview ? store.krOverview.total_cards : 0
    }
  },
  mounted() {
    window.addEventListener('keydown', this.onGlobalKeydown)
  },
  beforeUnmount() {
    window.removeEventListener('keydown', this.onGlobalKeydown)
  },
  methods: {
    onGlobalKeydown(e: KeyboardEvent) {
      if (this.isAuthPage || !this.ready) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        this.cmdVisible = !this.cmdVisible
      }
    },
    selectCategory(key: BookmarkCategory) {
      store.activeCategory = key
      if (this.activePath !== '/') {
        this.$router.push('/')
      }
    },
    openNewCategory() {
      this.catModalMode = 'new'
      this.catModalFrom = ''
      this.catModalValue = ''
      this.catModalOpen = true
    },
    openRenameCategory(key: BookmarkCategory, label: string) {
      this.catModalMode = 'rename'
      this.catModalFrom = key
      this.catModalValue = label
      this.catModalOpen = true
    },
    async confirmCatModal() {
      const name = this.catModalValue.trim()
      if (!name) {
        message.warning('请输入分类名称')
        return
      }
      if (this.catModalMode === 'new') {
        if (!store.bookmarks[name]) {
          store.bookmarks[name] = []
        }
        store.activeCategory = name
        if (this.activePath !== '/') this.$router.push('/')
        this.catModalOpen = false
        message.success(`已创建分类「${name}」，可开始添加书签`)
        return
      }
      try {
        await renameCategory(this.catModalFrom, name)
        this.catModalOpen = false
        message.success('分类已重命名')
      } catch (e) {
        message.error(getApiError(e, '重命名失败'))
      }
    },
    confirmDeleteCategory(key: BookmarkCategory, label: string, count: number) {
      Modal.confirm({
        title: `确定删除分类「${label}」？`,
        content: count > 0 ? `该分类下的 ${count} 条书签也会一并删除，无法恢复。` : '该空分类将被移除。',
        okText: '确认删除',
        okType: 'danger',
        cancelText: '取消',
        onOk: async () => {
          try {
            if (count > 0) {
              await deleteCategory(key)
            } else {
              delete store.bookmarks[key]
            }
            message.success('分类已删除')
          } catch (e) {
            message.error(getApiError(e, '删除失败'))
          }
        }
      })
    },
    async onLogout() {
      await logout()
      this.$router.replace('/login')
    }
  }
})
</script>

<style lang="scss" scoped>
.app-shell {
  height: 100vh;
  height: 100dvh;
  display: flex;
  padding: 8px;
  gap: 8px;
  box-sizing: border-box;
  overflow: hidden;
}

.sidebar {
  width: var(--sidebar-w);
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  padding: 10px 8px;
  gap: 14px;
  overflow: hidden;
}

.brand-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 6px;
}

.brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  text-decoration: none;
  color: var(--text-1);
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0.04em;
}

.icon-btn {
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  border-radius: var(--radius-ctrl);
  background: transparent;
  color: var(--text-2);
  font-size: 15px;
  cursor: pointer;
  transition: color 0.14s, background 0.14s;

  &:hover {
    color: var(--text-1);
    background: var(--hover);
  }
}

.nav-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.cats-group {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding-right: 2px;
}

.nav-section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 10px 6px;
  font-size: 12px;
  color: var(--text-3);
}

.text-action {
  border: none;
  background: transparent;
  color: var(--accent-ink);
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
  padding: 0;

  &:hover {
    text-decoration: underline;
  }
}

.nav-item {
  height: 34px;
  padding: 0 10px;
  border-radius: var(--radius-ctrl);
  display: flex;
  align-items: center;
  gap: 9px;
  text-decoration: none;
  color: var(--text-2);
  font-size: 14px;
  transition: background 0.12s, color 0.12s;

  &:hover {
    background: var(--hover);
    color: var(--text-1);
  }

  &.active {
    background: var(--hover);
    color: var(--text-1);
    font-weight: 600;
  }
}

.nav-icon {
  font-size: 14px;
  flex-shrink: 0;
}

.nav-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.nav-count {
  font-size: 12px;
  color: var(--text-3);
  margin-left: auto;
}

.nav-badge {
  margin-left: auto;
  padding: 0 6px;
  height: 18px;
  line-height: 18px;
  border-radius: 4px;
  background: var(--accent-soft);
  color: var(--accent-ink);
  font-size: 11px;
  font-weight: 600;
}

.rail-sep {
  height: 1px;
  background: var(--border);
  margin: 0 8px;
}

.cats-empty {
  padding: 8px 10px;
  font-size: 13px;
  color: var(--text-3);
}

.cat-row {
  display: flex;
  align-items: center;
  border-radius: var(--radius-ctrl);
  transition: background 0.12s;

  &:hover,
  &:focus-within {
    background: var(--hover);

    .cat-more {
      opacity: 1;
    }
  }

  &.active {
    background: var(--hover);

    .cat-btn {
      color: var(--text-1);
      font-weight: 600;
    }
  }
}

.cat-btn {
  flex: 1;
  min-width: 0;
  height: 33px;
  padding: 0 6px 0 10px;
  border: none;
  background: transparent;
  display: flex;
  align-items: center;
  gap: 9px;
  color: var(--text-2);
  font-family: inherit;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
}

.cat-more {
  width: 24px;
  height: 24px;
  margin-right: 4px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.12s, color 0.12s;

  &:hover {
    color: var(--text-1);
  }
}

.sidebar-footer {
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px solid var(--border);
  display: flex;
  align-items: center;
  gap: 6px;
}

.user-btn {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  padding: 5px 6px;
  border-radius: var(--radius-ctrl);
  display: flex;
  align-items: center;
  gap: 9px;
  cursor: pointer;
  text-align: left;
  font-family: inherit;

  &:hover {
    background: var(--hover);
  }
}

.avatar {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--accent-soft);
  color: var(--accent-ink);
  border: 1px solid var(--border);
  font-size: 12px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.user-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.user-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-1);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.user-sub {
  font-size: 11px;
  color: var(--text-3);
}

.workspace {
  flex: 1;
  min-width: 0;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-sheet);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.mobile-header {
  display: none;
  height: 54px;
  padding: 0 12px;
  border-bottom: 1px solid var(--rule);
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  background: var(--surface);

  .icon-btn {
    width: 44px;
    height: 44px;
  }
}

.mobile-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 4px;
}

.app-main {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}

.boot-loading {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.drawer-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.drawer-nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.drawer-user {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 8px;
}

.drawer-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 10px 6px;
}

.drawer-section-label {
  font-size: 12px;
  color: var(--text-3);
}

.drawer-cat-row {
  display: flex;
  align-items: center;
  gap: 4px;
}

.drawer-cat-more {
  width: 36px;
  height: 36px;
  border: none;
  border-radius: var(--radius-ctrl);
  background: transparent;
  color: var(--text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  cursor: pointer;

  &:hover {
    background: var(--hover);
    color: var(--text-1);
  }
}

.drawer-link {
  width: 100%;
  border: none;
  background: transparent;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 42px;
  padding: 0 10px;
  border-radius: var(--radius-ctrl);
  color: var(--text-2);
  font-size: 14px;
  font-family: inherit;
  cursor: pointer;
  text-decoration: none;
  text-align: left;

  &:hover {
    color: var(--text-1);
    background: var(--hover);
  }

  &.active {
    color: var(--text-1);
    background: var(--hover);
    font-weight: 600;
  }
}

.drawer-divider {
  height: 1px;
  margin: 12px 0;
  background: var(--border);
}

.cat-modal-field {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 12px 0 4px;

  label {
    font-size: 13px;
    font-weight: 500;
    color: var(--text-2);
  }
}

@media (max-width: 900px) {
  .app-shell {
    padding: 0;
    gap: 0;
  }

  .sidebar {
    display: none;
  }

  .workspace {
    border: none;
    border-radius: 0;
  }

  .mobile-header {
    display: flex;
  }
}
</style>
