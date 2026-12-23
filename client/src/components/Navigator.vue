<template>
  <div class="navigator-page">
    <!-- 顶部指挥栏：双模 Omnibar + 导入/导出 + 添加书签 -->
    <div class="topbar">
      <Search
        v-model="searchQuery"
        :has-local-matches="localMatchCount > 0"
        @mode-change="onSearchModeChange"
        @open-cmd="$emit('open-cmd')"
      />
      <div class="topbar-right">
        <a-dropdown trigger="click" placement="bottomRight">
          <button type="button" class="top-btn" aria-label="导入或导出书签" title="导入 / 导出">
            <SwapOutlined />
            <span class="btn-text">导入导出</span>
          </button>
          <template #overlay>
            <a-menu>
              <a-menu-item key="import" @click="pickFile">
                <ImportOutlined /> 导入书签（浏览器 HTML / JSON）
              </a-menu-item>
              <a-menu-item key="export-html" @click="onExportHtml">
                <ExportOutlined /> 导出浏览器书签（HTML）
              </a-menu-item>
              <a-menu-item key="export-json" @click="onExportJson">
                <ExportOutlined /> 导出备份文件（JSON）
              </a-menu-item>
            </a-menu>
          </template>
        </a-dropdown>

        <button type="button" class="top-btn primary" aria-label="添加书签" @click="onAdd()">
          <PlusOutlined />
          <span class="btn-text">添加书签</span>
        </button>
      </div>
    </div>

    <div class="body-split" :class="{ 'no-rail': !prefs.showBriefingRail }">
      <div class="main-pane">
        <!-- 窄屏（≤1200px）轻量单行简报摘要条（UI-11，替代被隐藏的右侧栏） -->
        <div v-if="prefs.showBriefingRail" class="compact-briefing" aria-label="今日工作台摘要">
          <router-link to="/worklog" class="compact-briefing-link">
            <span class="cb-label">待办日志</span>
            <strong class="cb-val num">{{ store.worklogsError ? '—' : openWorklogsCount }}</strong>
          </router-link>
          <span class="cb-sep" aria-hidden="true" />
          <router-link to="/collect" class="compact-briefing-link">
            <span class="cb-label">未读收藏</span>
            <strong class="cb-val num">{{ store.collectionsError ? '—' : unreadCollectionsCount }}</strong>
          </router-link>
        </div>

        <SourceView
          :search-query="searchQuery"
          :is-local-search="searchMode === 'local'"
          @add="onAdd"
          @edit="onEdit"
          @import="pickFile"
          @retry="retryLoad"
        />
      </div>

      <BriefingRail v-if="prefs.showBriefingRail" class="desktop-rail" />
    </div>

    <input
      ref="fileInput"
      type="file"
      accept=".json,.html,.htm"
      style="display: none"
      @change="onImportFile"
    />

    <!-- 添加 / 编辑书签弹窗：支持自动拉取标题、跨分类移动、新建分类与置顶 -->
    <a-modal
      v-model:open="visible"
      :title="mode === 'add' ? '添加书签' : '编辑书签'"
      ok-text="保存"
      cancel-text="取消"
      :confirm-loading="saving"
      :width="440"
      @ok="confirm"
      @cancel="close"
    >
      <div class="form-field">
        <label for="bm-url">网址</label>
        <div class="url-row">
          <a-input
            id="bm-url"
            ref="urlInputRef"
            v-model:value="url"
            type="url"
            inputmode="url"
            autocomplete="off"
            placeholder="https://cn.vuejs.org"
            @blur="onUrlBlur"
            @press-enter="confirm"
          />
          <a-button :loading="fetchingMeta" @click="autoFetchTitle">抓取标题</a-button>
        </div>
      </div>
      <div class="form-field">
        <label for="bm-name">名称</label>
        <a-input
          id="bm-name"
          ref="nameInputRef"
          v-model:value="name"
          :maxlength="120"
          placeholder="网站名称"
          @press-enter="confirm"
        />
      </div>
      <div class="form-field">
        <label for="bm-cat">分类</label>
        <a-select
          id="bm-cat"
          v-model:value="category"
          :options="selectOptions"
          show-search
          placeholder="选择已有分类"
          @search="onCategorySearch"
        />
      </div>
      <div v-if="pendingNewCategory" class="new-cat-hint">
        <span>未找到「{{ pendingNewCategory }}」？</span>
        <button type="button" class="link-btn" @click="useNewCategory">新建并使用该分类</button>
      </div>
      <div class="form-field pin-row">
        <label>置顶</label>
        <div class="pin-control">
          <a-checkbox :checked="pinned" @change="pinned = !pinned">
            固定在顶部「常用置顶」区（快捷键 1–4 速开）
          </a-checkbox>
        </div>
      </div>
      <div v-if="formError" class="form-error" role="alert">{{ formError }}</div>
    </a-modal>
  </div>
</template>

<script lang="ts">
import { defineComponent, nextTick } from 'vue'
import { PlusOutlined, ImportOutlined, ExportOutlined, SwapOutlined } from '@ant-design/icons-vue'
import { message, Modal } from 'ant-design-vue'
import Search from './Search.vue'
import SourceView from './Source.vue'
import BriefingRail from './BriefingRail.vue'
import {
  store,
  addBookmark,
  updateBookmark,
  loadBookmarks,
  importBookmarks,
  fetchPageMeta
} from '../store'
import { prefs, type SearchModeKey } from '../composables/usePrefs'
import { getApiError } from '../utils/api'
import { LEGACY_CATEGORIES, categoryLabel, orderedCategories } from '../utils/categories'
import { parseBookmarksHtml, looksLikeBookmarksHtml, exportBookmarksHtml } from '../utils/bookmarkHtml'
import type { Bookmark, BookmarkCategory, BookmarkImportItem } from '../types'

const MAX_VALUE_LENGTH = 120
const MAX_CATEGORY_LENGTH = 64
const MAX_HREF_LENGTH = 2048
const MAX_IMPORT = 2000

interface SelectOption {
  value: BookmarkCategory
  label: string
}

export default defineComponent({
  name: 'Navigator',
  components: { Search, SourceView, BriefingRail, PlusOutlined, ImportOutlined, ExportOutlined, SwapOutlined },
  emits: ['open-cmd', 'open-settings'],
  setup() {
    return { store, prefs }
  },
  data() {
    return {
      searchQuery: '',
      searchMode: 'local' as SearchModeKey,
      visible: false,
      saving: false,
      fetchingMeta: false,
      mode: 'add' as 'add' | 'edit',
      fromCategory: 'document' as BookmarkCategory,
      category: 'document' as BookmarkCategory,
      editingId: null as number | null,
      name: '',
      url: '',
      pinned: false,
      catSearchText: '',
      formError: ''
    }
  },
  computed: {
    openWorklogsCount(): number {
      return store.worklogs.filter((w) => !w.is_done).length
    },
    unreadCollectionsCount(): number {
      return store.collections.filter((c) => !c.is_read).length
    },
    localMatchCount(): number {
      const q = this.searchQuery.trim().toLowerCase()
      if (!q) return 0
      let count = 0
      for (const cat of orderedCategories(store.bookmarks)) {
        const label = categoryLabel(cat).toLowerCase()
        for (const item of store.bookmarks[cat] || []) {
          if (
            item.value.toLowerCase().includes(q) ||
            item.href.toLowerCase().includes(q) ||
            label.includes(q)
          ) {
            count++
          }
        }
      }
      return count
    },
    selectOptions(): SelectOption[] {
      const seen = new Set<string>()
      const opts: SelectOption[] = []
      for (const c of LEGACY_CATEGORIES) {
        seen.add(c.key)
        opts.push({ value: c.key, label: c.label })
      }
      for (const key of orderedCategories(store.bookmarks)) {
        if (!seen.has(key)) {
          seen.add(key)
          opts.push({ value: key, label: key })
        }
      }
      if (this.category && !seen.has(this.category)) {
        opts.push({ value: this.category, label: this.category })
      }
      return opts
    },
    pendingNewCategory(): string {
      const q = this.catSearchText.trim().slice(0, MAX_CATEGORY_LENGTH)
      if (!q) return ''
      const exists = this.selectOptions.some((o) => o.value === q || o.label === q)
      return exists ? '' : q
    }
  },
  methods: {
    onSearchModeChange(mode: SearchModeKey) {
      this.searchMode = mode
    },
    pickFile() {
      ;(this.$refs.fileInput as HTMLInputElement).click()
    },
    onCategorySearch(val: string) {
      this.catSearchText = val
    },
    useNewCategory() {
      if (!this.pendingNewCategory) return
      this.category = this.pendingNewCategory
      this.catSearchText = ''
    },
    onAdd(category?: BookmarkCategory) {
      this.mode = 'add'
      this.category = category || store.activeCategory || 'document'
      this.fromCategory = this.category
      this.editingId = null
      this.name = ''
      this.url = ''
      this.pinned = false
      this.catSearchText = ''
      this.formError = ''
      this.visible = true
    },
    onEdit({ category, item }: { category: BookmarkCategory; item: Bookmark }) {
      this.mode = 'edit'
      this.fromCategory = category
      this.category = category
      this.editingId = item.id
      this.name = item.value
      this.url = item.href
      this.pinned = !!item.pinned
      this.catSearchText = ''
      this.formError = ''
      this.visible = true
    },
    close() {
      this.visible = false
      this.name = ''
      this.url = ''
      this.pinned = false
      this.editingId = null
      this.catSearchText = ''
      this.formError = ''
    },
    focusRef(refName: 'urlInputRef' | 'nameInputRef') {
      nextTick(() => {
        const comp = this.$refs[refName] as { focus?: () => void } | undefined
        comp?.focus?.()
      })
    },
    onUrlBlur() {
      if (!this.name.trim() && /^https?:\/\/.+\..+/.test(this.url.trim())) {
        this.autoFetchTitle()
      }
    },
    async autoFetchTitle() {
      const raw = this.url.trim()
      if (!/^https?:\/\//i.test(raw)) {
        this.formError = '请先输入以 http:// 或 https:// 开头的网址'
        this.focusRef('urlInputRef')
        return
      }
      this.formError = ''
      this.fetchingMeta = true
      try {
        const meta = await fetchPageMeta(raw)
        if (meta.title) {
          this.name = meta.title
        } else {
          message.info('未能自动获取标题，请手动输入')
        }
      } catch {
        message.info('未能自动获取标题，请手动输入')
      } finally {
        this.fetchingMeta = false
      }
    },
    async confirm() {
      const name = this.name.trim()
      const href = this.url.trim()
      const cat = this.category.trim()
      if (!href || !/^https?:\/\/\S+$/i.test(href)) {
        this.formError = '请输入有效的 http:// 或 https:// 网址'
        this.focusRef('urlInputRef')
        return
      }
      if (!name) {
        this.formError = '请输入网站名称'
        this.focusRef('nameInputRef')
        return
      }
      if (!cat) {
        this.formError = '请选择或新建一个分类'
        return
      }
      this.formError = ''
      this.saving = true
      try {
        if (this.mode === 'add') {
          await addBookmark(cat, href, name, this.pinned)
          store.activeCategory = cat
          message.success('已添加')
        } else {
          await updateBookmark(this.fromCategory, this.editingId!, {
            href,
            value: name,
            category: cat,
            pinned: this.pinned
          })
          message.success('已保存')
        }
        this.close()
      } catch (e) {
        this.formError = getApiError(e, '操作失败')
      } finally {
        this.saving = false
      }
    },
    downloadBlob(content: string, type: string, filename: string) {
      const blob = new Blob([content], { type })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      a.click()
      URL.revokeObjectURL(url)
    },
    onExportJson() {
      const items = Object.entries(store.bookmarks).flatMap(([category, list]) =>
        list.map(({ href, value }) => ({ category, href, value }))
      )
      const data = { version: 1, exportedAt: new Date().toISOString(), bookmarks: items }
      this.downloadBlob(
        JSON.stringify(data, null, 2),
        'application/json',
        `bookmarks-${new Date().toISOString().slice(0, 10)}.json`
      )
    },
    onExportHtml() {
      const html = exportBookmarksHtml(store.bookmarks, categoryLabel)
      this.downloadBlob(
        html,
        'text/html; charset=utf-8',
        `bookmarks-${new Date().toISOString().slice(0, 10)}.html`
      )
    },
    async onImportFile(e: Event) {
      const input = e.target as HTMLInputElement
      const file = input.files && input.files[0]
      input.value = ''
      if (!file) return
      let text: string
      try {
        text = await file.text()
      } catch {
        message.error('文件读取失败')
        return
      }

      let rawItems: BookmarkImportItem[]
      if (looksLikeBookmarksHtml(text)) {
        rawItems = parseBookmarksHtml(text)
      } else {
        try {
          const parsed = JSON.parse(text) as BookmarkImportItem[] | { bookmarks?: BookmarkImportItem[] }
          rawItems = Array.isArray(parsed) ? parsed : parsed.bookmarks || []
        } catch {
          message.error('文件不是有效的书签文件（支持浏览器导出的 HTML 或本站导出的 JSON）')
          return
        }
      }
      if (!Array.isArray(rawItems) || rawItems.length === 0) {
        message.warning('文件里没有书签')
        return
      }

      const existingHrefs = new Set(
        Object.values(store.bookmarks).flatMap((list) => list.map((item) => item.href))
      )
      const seen = new Set<string>()
      let skipped = 0
      const normalized: BookmarkImportItem[] = []
      for (const item of rawItems) {
        const href = String((item && item.href) || '').trim()
        const value = String((item && item.value) || '').trim()
        if (!/^https?:\/\/\S+$/i.test(href) || href.length > MAX_HREF_LENGTH || !value) {
          skipped++
          continue
        }
        if (existingHrefs.has(href) || seen.has(href)) {
          skipped++
          continue
        }
        seen.add(href)
        const rawCat = String((item && item.category) || '未分类').trim() || '未分类'
        normalized.push({
          category: rawCat.slice(0, MAX_CATEGORY_LENGTH),
          href,
          value: value.slice(0, MAX_VALUE_LENGTH)
        })
      }
      if (normalized.length === 0) {
        message.warning('文件里没有可导入的新书签')
        return
      }
      let pending = normalized
      if (pending.length > MAX_IMPORT) {
        pending = pending.slice(0, MAX_IMPORT)
        skipped += normalized.length - MAX_IMPORT
      }

      const categoryCount = new Set(pending.map((p) => p.category)).size
      const summary = skipped > 0 ? `，已跳过 ${skipped} 条无效或重复项` : ''
      Modal.confirm({
        title: `确认导入 ${pending.length} 条书签？`,
        content: `涉及 ${categoryCount} 个分类${summary}。`,
        okText: '开始导入',
        cancelText: '取消',
        onOk: async () => {
          try {
            const imported = await importBookmarks(pending)
            message.success(`已导入 ${imported} 条书签`)
          } catch (err) {
            message.error(getApiError(err, '导入失败'))
          }
        }
      })
    },
    async retryLoad() {
      try {
        await loadBookmarks()
      } catch (e) {
        message.error(getApiError(e, '加载失败'))
      }
    }
  }
})
</script>

<style lang="scss" scoped>
.navigator-page {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.topbar {
  padding: 12px 24px;
  border-bottom: 1px solid var(--rule);
  display: flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
  background: var(--surface);
}

.topbar-right {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.top-btn {
  height: 34px;
  padding: 0 12px;
  border-radius: var(--radius-ctrl);
  border: 1px solid var(--control);
  background: var(--surface);
  color: var(--text-1);
  font-size: 13px;
  font-weight: 500;
  font-family: inherit;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  cursor: pointer;
  white-space: nowrap;

  &:hover {
    background: var(--hover);
  }

  &.primary {
    background: var(--primary);
    color: var(--primary-ink);
    border-color: var(--primary);

    &:hover {
      opacity: 0.9;
    }
  }
}

.body-split {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}

.main-pane {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  padding: 20px 24px 36px;
  box-sizing: border-box;
}

.compact-briefing {
  display: none;
  align-items: center;
  gap: 14px;
  padding: 8px 12px;
  margin-bottom: 14px;
  background: var(--raised);
  border: 1px solid var(--border);
  border-radius: var(--radius-ctrl);
}

.compact-briefing-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  text-decoration: none;
  color: var(--text-2);
  font-size: 13px;

  &:hover {
    color: var(--text-1);
  }
}

.cb-val {
  color: var(--text-1);
  font-weight: 600;
}

.cb-sep {
  width: 1px;
  height: 14px;
  background: var(--border);
}

.form-field {
  display: flex;
  align-items: center;
  margin: 14px 0;
  gap: 10px;

  // 严格用直接子代选择器，避免误命中 a-checkbox 内部的 label.ant-checkbox-wrapper（UI-01）
  > label {
    width: 48px;
    flex-shrink: 0;
    color: var(--text-2);
    font-size: 14px;
  }

  :deep(.ant-input),
  :deep(.ant-select) {
    flex: 1;
  }
}

.url-row {
  flex: 1;
  display: flex;
  gap: 8px;
}

.new-cat-hint {
  margin: -6px 0 10px 58px;
  font-size: 12px;
  color: var(--text-3);

  .link-btn {
    border: none;
    background: none;
    color: var(--accent-ink);
    cursor: pointer;
    padding: 0 4px;
    font-family: inherit;
    font-size: 12px;
    text-decoration: underline;
  }
}

.pin-row {
  margin-top: 16px;
  align-items: flex-start;

  > label {
    padding-top: 2px;
  }
}

.pin-control {
  flex: 1;
  min-width: 0;
}

.form-error {
  margin: 8px 0 0 58px;
  color: var(--negative);
  font-size: 13px;
}

@media (max-width: 1200px) {
  .desktop-rail {
    display: none;
  }

  .compact-briefing {
    display: flex;
  }
}

@media (max-width: 768px) {
  .topbar {
    padding: 10px 16px;
    gap: 8px;

    .btn-text {
      display: none;
    }

    .top-btn {
      min-width: 40px;
      height: 40px;
      padding: 0 10px;
    }
  }

  .main-pane {
    padding: 16px 16px calc(28px + env(safe-area-inset-bottom, 0px));
  }
}
</style>
