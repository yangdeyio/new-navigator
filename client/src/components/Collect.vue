<template>
  <div class="collect-page page-container">
    <div class="page-head">
      <div>
        <h1 class="page-title">稍后读收藏</h1>
        <p class="page-sub num">未读 {{ unreadCount }} 篇 · 共 {{ list.length }} 篇</p>
      </div>
    </div>

    <div class="composer-card app-panel">
      <div class="url-row">
        <a-input
          v-model:value="href"
          placeholder="粘贴文章链接（http/https）"
          :maxlength="2048"
          @blur="onHrefBlur"
          @keydown.enter="onEnter"
        />
        <a-button :loading="fetchingMeta" @click="autoFetchTitle">抓取标题</a-button>
      </div>
      <div class="field">
        <a-input
          v-model:value="title"
          placeholder="文章标题（必填）"
          :maxlength="120"
          @keydown.enter="onEnter"
        />
      </div>
      <div class="field">
        <a-textarea v-model:value="note" :rows="2" placeholder="阅读备注（可选）" :maxlength="500" />
      </div>
      <div class="composer-actions">
        <span class="me">以 {{ username }} 身份收藏</span>
        <a-button type="primary" :loading="posting" @click="submit">加入稍后读</a-button>
      </div>
    </div>

    <div class="filter-bar">
      <div class="tabs" role="tablist" aria-label="收藏状态筛选">
        <button
          v-for="tab in filterTabs"
          :key="tab.key"
          type="button"
          role="tab"
          :aria-selected="statusFilter === tab.key"
          class="tab-btn"
          :class="{ active: statusFilter === tab.key }"
          @click="statusFilter = tab.key"
        >
          {{ tab.label }}
        </button>
      </div>
      <a-input
        v-model:value="keyword"
        class="filter-search"
        placeholder="搜索标题、链接或备注…"
        allow-clear
      />
    </div>

    <div class="list-panel app-panel">
      <a-spin :spinning="loading">
        <div v-if="filteredList.length === 0" class="empty-box">
          {{ list.length === 0 ? '还没有收藏，看到好文章先存下来' : '没有符合筛选条件的收藏' }}
        </div>
        <div v-else class="collect-list">
          <div v-for="item in filteredList" :key="item.id" class="collect-row">
            <Favicon :href="item.href" :name="item.title" :size="28" />
            <div class="row-body">
              <a
                :href="safeHref(item.href)"
                target="_blank"
                rel="noopener noreferrer"
                class="item-title"
                :class="{ read: item.is_read }"
              >
                {{ item.title }}
              </a>
              <div v-if="item.note" class="item-note">{{ item.note }}</div>
              <div class="item-meta">
                <span class="pill" :class="item.is_read ? 'pill-ok' : 'pill-warn'">
                  {{ item.is_read ? '已读' : '未读' }}
                </span>
                <span class="host">{{ hostOf(item.href) }}</span>
                <span class="time">{{ relativeTime(item.created_at) }}</span>
              </div>
            </div>
            <div class="row-ops">
              <button type="button" class="op-text" @click="toggle(item)">
                {{ item.is_read ? '标未读' : '标已读' }}
              </button>
              <button type="button" class="op-text" @click="openEdit(item)">编辑</button>
              <button type="button" class="op-text" @click="promoteToBookmark(item)">转书签</button>
              <a-popconfirm
                title="确定删除该收藏？"
                ok-text="删除"
                cancel-text="取消"
                @confirm="onDelete(item.id)"
              >
                <button type="button" class="op-text danger">删除</button>
              </a-popconfirm>
            </div>
          </div>
        </div>
      </a-spin>
    </div>

    <!-- 编辑收藏弹窗 -->
    <a-modal
      v-model:open="editOpen"
      title="编辑收藏"
      ok-text="保存"
      cancel-text="取消"
      :confirm-loading="savingEdit"
      :width="440"
      @ok="saveEdit"
    >
      <div class="modal-field">
        <label for="edit-c-title">标题</label>
        <a-input id="edit-c-title" v-model:value="editTitle" :maxlength="120" />
      </div>
      <div class="modal-field">
        <label for="edit-c-href">链接</label>
        <a-input id="edit-c-href" v-model:value="editHref" :maxlength="2048" />
      </div>
      <div class="modal-field">
        <label for="edit-c-note">备注</label>
        <a-textarea id="edit-c-note" v-model:value="editNote" :rows="3" :maxlength="500" />
      </div>
    </a-modal>
  </div>
</template>

<script lang="ts">
import { defineComponent } from 'vue'
import { message } from 'ant-design-vue'
import Favicon from './Favicon.vue'
import {
  store,
  loadCollections,
  addCollection,
  updateCollection,
  toggleCollection,
  removeCollection,
  addBookmark,
  fetchPageMeta
} from '../store'
import { relativeTime } from '../utils/format'
import { getApiError } from '../utils/api'
import type { Collection } from '../types'

type FilterKey = 'all' | 'unread' | 'read'

export default defineComponent({
  name: 'Collect',
  components: { Favicon },
  data() {
    return {
      title: '',
      href: '',
      note: '',
      posting: false,
      fetchingMeta: false,
      loading: false,
      statusFilter: 'all' as FilterKey,
      keyword: '',
      editOpen: false,
      savingEdit: false,
      editId: null as number | null,
      editTitle: '',
      editHref: '',
      editNote: ''
    }
  },
  computed: {
    username(): string {
      return (store.user && store.user.username) || ''
    },
    list(): Collection[] {
      return store.collections
    },
    unreadCount(): number {
      return this.list.filter((i) => !i.is_read).length
    },
    filterTabs(): { key: FilterKey; label: string }[] {
      return [
        { key: 'all', label: `全部 (${this.list.length})` },
        { key: 'unread', label: `未读 (${this.unreadCount})` },
        { key: 'read', label: `已读 (${this.list.length - this.unreadCount})` }
      ]
    },
    filteredList(): Collection[] {
      const q = this.keyword.trim().toLowerCase()
      return this.list.filter((item) => {
        if (this.statusFilter === 'unread' && item.is_read) return false
        if (this.statusFilter === 'read' && !item.is_read) return false
        if (!q) return true
        return (
          item.title.toLowerCase().includes(q) ||
          item.href.toLowerCase().includes(q) ||
          (item.note || '').toLowerCase().includes(q)
        )
      })
    }
  },
  mounted() {
    if (!store.collectionsLoaded) this.load()
  },
  methods: {
    relativeTime,
    safeHref(href: string): string | undefined {
      return /^https?:\/\//i.test(href) ? href : undefined
    },
    hostOf(href: string): string {
      try {
        return new URL(href).hostname.replace(/^www\./, '')
      } catch {
        return ''
      }
    },
    onEnter(e: KeyboardEvent) {
      if (e.isComposing) return
      this.submit()
    },
    onHrefBlur() {
      if (!this.title.trim() && /^https?:\/\/.+\..+/.test(this.href.trim())) {
        this.autoFetchTitle()
      }
    },
    async autoFetchTitle() {
      const raw = this.href.trim()
      if (!/^https?:\/\//i.test(raw)) {
        message.warning('请先输入以 http:// 或 https:// 开头的链接')
        return
      }
      this.fetchingMeta = true
      try {
        const meta = await fetchPageMeta(raw)
        if (meta.title) this.title = meta.title
        else message.info('未能自动获取标题，请手动填写')
      } catch {
        message.info('未能自动获取标题，请手动填写')
      } finally {
        this.fetchingMeta = false
      }
    },
    async load() {
      this.loading = true
      try {
        await loadCollections()
      } catch {
        message.error('收藏加载失败')
      } finally {
        this.loading = false
      }
    },
    async submit() {
      const title = this.title.trim()
      const href = this.href.trim()
      const note = this.note.trim()
      if (!title || !href) {
        message.warning('标题和链接不能为空')
        return
      }
      this.posting = true
      try {
        await addCollection({ href, title, note })
        this.title = ''
        this.href = ''
        this.note = ''
        message.success('已加入稍后读')
      } catch (e) {
        message.error(getApiError(e, '收藏失败'))
      } finally {
        this.posting = false
      }
    },
    openEdit(item: Collection) {
      this.editId = item.id
      this.editTitle = item.title
      this.editHref = item.href
      this.editNote = item.note || ''
      this.editOpen = true
    },
    async saveEdit() {
      if (!this.editId) return
      const title = this.editTitle.trim()
      const href = this.editHref.trim()
      const note = this.editNote.trim()
      if (!title || !href) {
        message.warning('标题和链接不能为空')
        return
      }
      this.savingEdit = true
      try {
        await updateCollection(this.editId, { title, href, note })
        this.editOpen = false
        message.success('已保存')
      } catch (e) {
        message.error(getApiError(e, '保存失败'))
      } finally {
        this.savingEdit = false
      }
    },
    async promoteToBookmark(item: Collection) {
      try {
        await addBookmark(store.activeCategory || 'document', item.href, item.title)
        message.success('已添加到书签导航')
      } catch (e) {
        message.error(getApiError(e, '转存失败'))
      }
    },
    async toggle(item: Collection) {
      try {
        await toggleCollection(item.id, !item.is_read)
      } catch (e) {
        message.error(getApiError(e, '更新失败'))
      }
    },
    async onDelete(id: number) {
      try {
        await removeCollection(id)
        message.success('已删除')
      } catch (e) {
        message.error(getApiError(e, '删除失败'))
      }
    }
  }
})
</script>

<style lang="scss" scoped>
.page-head {
  margin-bottom: 18px;
}

.page-title {
  margin: 0 0 4px;
  font-size: 22px;
  font-weight: 600;
  color: var(--text-1);
}

.page-sub {
  margin: 0;
  font-size: 13px;
  color: var(--text-2);
}

.composer-card {
  padding: 18px 20px;
  margin-bottom: 16px;

  .url-row {
    display: flex;
    gap: 8px;
    margin-bottom: 10px;
  }

  .field {
    margin-bottom: 10px;
  }

  .composer-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;

    .me {
      color: var(--text-3);
      font-size: 13px;
    }
  }
}

.filter-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}

.tabs {
  display: inline-flex;
  gap: 4px;
  background: var(--raised);
  border: 1px solid var(--border);
  border-radius: var(--radius-ctrl);
  padding: 3px;
}

.tab-btn {
  height: 28px;
  padding: 0 11px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-2);
  font-size: 13px;
  font-family: inherit;
  cursor: pointer;

  &.active {
    background: var(--surface);
    border-color: var(--border);
    color: var(--text-1);
    font-weight: 600;
  }
}

.filter-search {
  width: 240px;
}

.list-panel {
  overflow: hidden;
}

.empty-box {
  padding: 36px 20px;
  text-align: center;
  color: var(--text-3);
  font-size: 14px;
}

.collect-list {
  display: flex;
  flex-direction: column;
}

.collect-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 14px 18px;
  border-bottom: 1px solid var(--rule);

  &:last-child {
    border-bottom: none;
  }

  &:hover {
    background: var(--raised);
  }
}

.row-body {
  flex: 1;
  min-width: 0;
}

.item-title {
  display: inline-block;
  font-size: 14px;
  font-weight: 500;
  color: var(--text-1);
  text-decoration: none;
  word-break: break-word;

  &:hover {
    color: var(--accent-ink);
  }

  &.read {
    color: var(--text-3);
    text-decoration: line-through;
  }
}

.item-note {
  margin-top: 4px;
  font-size: 13px;
  color: var(--text-2);
  white-space: pre-wrap;
  word-break: break-word;
}

.item-meta {
  margin-top: 6px;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--text-3);
}

.pill {
  padding: 0 6px;
  height: 18px;
  line-height: 18px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 500;
}

.pill-warn {
  background: var(--warning-bg);
  color: var(--warning);
}

.pill-ok {
  background: var(--positive-bg);
  color: var(--positive);
}

.row-ops {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.op-text {
  border: none;
  background: transparent;
  color: var(--text-2);
  font-size: 13px;
  font-family: inherit;
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 4px;

  &:hover {
    color: var(--text-1);
    background: var(--surface);
  }

  &.danger:hover {
    color: var(--negative);
    background: var(--negative-bg);
  }
}

.modal-field {
  margin: 12px 0;
  display: flex;
  flex-direction: column;
  gap: 6px;

  label {
    font-size: 13px;
    font-weight: 500;
    color: var(--text-2);
  }
}

@media (max-width: 680px) {
  .filter-search {
    width: 100%;
  }

  .collect-row {
    flex-direction: column;
  }

  .row-ops {
    width: 100%;
    padding-top: 4px;
  }
}
</style>
