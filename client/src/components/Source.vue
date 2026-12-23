<template>
  <div class="source-view">
    <!-- 移动端 / 窄屏横向分类下划线栏 -->
    <div v-if="tabs.length > 0" class="mobile-cat-tabs" role="tablist" aria-label="书签分类">
      <button
        v-for="tab in tabs"
        :key="tab.source"
        type="button"
        role="tab"
        :aria-selected="activeKey === tab.source"
        class="m-tab"
        :class="{ active: activeKey === tab.source }"
        @click="activeKey = tab.source"
      >
        <span>{{ tab.label }}</span>
        <span class="m-tab-count num">{{ (list[tab.source] || []).length }}</span>
      </button>
    </div>

    <!-- 页面标题行与视图/批量工具条 -->
    <div class="page-head">
      <div class="page-title-wrap">
        <h1 class="page-title">{{ headingTitle }}</h1>
        <p class="page-sub">{{ headingSub }}</p>
      </div>
      <div class="head-tools">
        <button
          v-if="displayItems.length > 0 && !bookmarksError"
          type="button"
          class="tool-btn"
          :class="{ active: manageMode }"
          @click="toggleManageMode"
        >
          {{ manageMode ? '完成管理' : '批量管理' }}
        </button>
        <div class="seg-group" role="group" aria-label="视图切换">
          <button
            type="button"
            class="seg-btn"
            :class="{ active: prefs.viewMode === 'grid' }"
            @click="prefs.viewMode = 'grid'"
          >
            网格
          </button>
          <button
            type="button"
            class="seg-btn"
            :class="{ active: prefs.viewMode === 'list' }"
            @click="prefs.viewMode = 'list'"
          >
            列表
          </button>
        </div>
      </div>
    </div>

    <!-- 批量管理条 -->
    <div v-if="manageMode" class="batch-bar">
      <span class="batch-info num">已选 {{ selectedIds.length }} 项</span>
      <button type="button" class="tool-btn" @click="selectAllVisible">全选当前</button>
      <a-select
        v-model:value="batchTargetCat"
        size="small"
        style="width: 140px"
        placeholder="移动到分类"
        :options="categoryOptions"
      />
      <button
        type="button"
        class="tool-btn"
        :disabled="selectedIds.length === 0 || !batchTargetCat"
        @click="onBatchMove"
      >
        移动
      </button>
      <a-popconfirm
        :title="`确定删除选中的 ${selectedIds.length} 条书签？`"
        ok-text="删除"
        cancel-text="取消"
        :disabled="selectedIds.length === 0"
        @confirm="onBatchDelete"
      >
        <button type="button" class="tool-btn danger" :disabled="selectedIds.length === 0">
          批量删除
        </button>
      </a-popconfirm>
    </div>

    <!-- 首屏加载态：等尺寸静态骨架（UI-05，不闪空状态，不阻塞外壳） -->
    <section v-if="loadingBookmarks && totalBookmarks === 0" class="section-block" aria-busy="true" aria-label="书签加载中">
      <div class="section-head">
        <span class="sk-bar sk-title" />
        <span class="sk-bar sk-meta" />
      </div>
      <div class="bm-grid">
        <div v-for="n in 9" :key="n" class="sk-card">
          <span class="sk-icon" />
          <div class="sk-lines">
            <span class="sk-bar sk-line-1" />
            <span class="sk-bar sk-line-2" />
          </div>
        </div>
      </div>
    </section>

    <!-- 块内错误态（UI-03：接口失败时绝不误显「欢迎来到一览」新用户空引导） -->
    <div v-else-if="bookmarksError && totalBookmarks === 0" class="error-panel" role="alert">
      <h2>书签加载失败</h2>
      <p>暂时无法连接服务器获取你的书签，请检查网络或稍后重试。</p>
      <button type="button" class="btn-primary" @click="$emit('retry')">重新加载</button>
    </div>

    <template v-else>
      <!-- 若已有缓存数据但刷新失败，展示顶部静默错误条 -->
      <div v-if="bookmarksError" class="inline-error-bar" role="alert">
        <span>书签同步失败，当前展示上次加载结果。</span>
        <button type="button" class="tool-btn" @click="$emit('retry')">重试</button>
      </div>

      <!-- 常用置顶区（非搜索态、且有置顶项时展示，桌面支持数字键 1-4 速开） -->
      <section v-if="!isSearching && pinnedItems.length > 0" class="section-block">
        <div class="section-head">
          <h2 class="section-title">常用置顶</h2>
          <span class="section-meta pin-hint">数字键 1–{{ Math.min(4, pinnedItems.length) }} 速开</span>
        </div>
        <div class="pinned-strip">
          <a
            v-for="(entry, idx) in pinnedItems"
            :key="entry.item.id"
            class="pin-card"
            :href="safeHref(entry.item.href)"
            target="_blank"
            rel="noopener noreferrer"
          >
            <Favicon :href="entry.item.href" :name="entry.item.value" :size="26" />
            <div class="bm-info">
              <div class="bm-name">{{ entry.item.value }}</div>
              <div class="bm-host">{{ hostOf(entry.item.href) }}</div>
            </div>
            <span v-if="idx < 4" class="pin-key">{{ idx + 1 }}</span>
          </a>
        </div>
      </section>

      <!-- 新用户空状态引导（仅真实 0 书签且非加载/非报错时展示） -->
      <div v-if="totalBookmarks === 0 && !isSearching" class="empty-guide">
        <h2>欢迎来到一览</h2>
        <p>当前还没有书签。你可以立即添加常用网站，或导入 Chrome / Edge / Firefox 导出的书签 HTML。</p>
        <div class="empty-actions">
          <button type="button" class="btn-primary" @click="$emit('add', 'document')">添加第一条书签</button>
          <button type="button" class="tool-btn" @click="$emit('import')">导入浏览器书签</button>
        </div>
      </div>

      <!-- 主书签列表 -->
      <section v-else class="section-block">
        <div class="section-head">
          <h2 class="section-title">{{ isSearching ? '匹配结果' : '分类书签' }}</h2>
          <span class="section-meta num">{{ displayItems.length }} 项</span>
        </div>

        <div v-if="displayItems.length === 0" class="empty-search">
          <template v-if="isSearching">
            <p>站内没有匹配「{{ searchQuery.trim() }}」的书签，可按 Enter 直接搜 Bing，或点下方外网引擎：</p>
            <div class="empty-search-actions">
              <button type="button" class="tool-btn" @click="openWebSearch('bing')">
                用 Bing 搜索「{{ searchQuery.trim() }}」
              </button>
              <button type="button" class="tool-btn" @click="openWebSearch('google')">
                用 Google 搜索
              </button>
              <button type="button" class="tool-btn" @click="openWebSearch('baidu')">
                用百度搜索
              </button>
            </div>
          </template>
          <span v-else>当前分类暂无书签，点击右上角「添加书签」即可新增</span>
        </div>

        <div
          v-else
          class="bm-grid"
          :class="{ 'list-view': prefs.viewMode === 'list', 'is-dragging': dragIndex !== null }"
        >
          <div
            v-for="(entry, idx) in displayItems"
            :key="entry.item.id"
            class="bm-card-wrap"
            :class="{
              selected: selectedSet.has(entry.item.id),
              dragging: dragIndex === idx,
              'drag-over': dragOverIndex === idx && dragIndex !== null && dragIndex !== idx,
              'can-drag': !isSearching && !manageMode
            }"
            :draggable="!isSearching && !manageMode"
            @dragstart="onDragStart(idx)"
            @dragover.prevent="onDragOver(idx)"
            @dragleave="onDragLeave(idx)"
            @drop="onDrop(idx)"
            @dragend="onDragEnd"
            @keydown="onCardKeydown($event, idx)"
          >
            <a
              class="bm-card"
              :href="manageMode ? undefined : safeHref(entry.item.href)"
              :target="manageMode ? undefined : '_blank'"
              rel="noopener noreferrer"
              @click="manageMode ? ($event.preventDefault(), toggleSelect(entry.item.id)) : undefined"
            >
              <input
                v-if="manageMode"
                type="checkbox"
                class="batch-check"
                :checked="selectedSet.has(entry.item.id)"
                :aria-label="`选择 ${entry.item.value}`"
                @click.stop
                @change="toggleSelect(entry.item.id)"
              />
              <Favicon :href="entry.item.href" :name="entry.item.value" :size="30" />
              <div class="bm-info">
                <div class="bm-name">{{ entry.item.value }}</div>
                <div class="bm-host">{{ hostOf(entry.item.href) }}</div>
              </div>
              <span v-if="isSearching" class="bm-cat-chip">{{ entry.catLabel }}</span>
            </a>

            <!-- 桌面端悬浮/聚焦操作浮层（UI-04：绝对定位不占文档流宽度） -->
            <div v-if="!manageMode" class="bm-ops desktop-ops">
              <button
                type="button"
                class="op-btn"
                :class="{ pinned: !!entry.item.pinned }"
                :title="entry.item.pinned ? '取消置顶' : '置顶到常用区'"
                :aria-label="entry.item.pinned ? '取消置顶' : '置顶'"
                @click="onTogglePin(entry.category, entry.item)"
              >
                <PushpinOutlined />
              </button>
              <button
                type="button"
                class="op-btn"
                title="编辑书签"
                aria-label="编辑书签"
                @click="$emit('edit', { category: entry.category, item: entry.item })"
              >
                <EditOutlined />
              </button>
              <a-popconfirm
                title="确定删除该书签？"
                ok-text="删除"
                cancel-text="取消"
                @confirm="onDelete(entry.category, entry.item.id)"
              >
                <button type="button" class="op-btn danger" title="删除书签" aria-label="删除书签">
                  <DeleteOutlined />
                </button>
              </a-popconfirm>
            </div>

            <!-- 触屏 / 平板单一 ··· 菜单入口（UI-04 + UI-06 + UI-12：消除图标风暴、≥40px 触控热区、支持前移/后移） -->
            <div v-if="!manageMode" class="mobile-ops">
              <a-dropdown trigger="click" placement="bottomRight">
                <button
                  type="button"
                  class="bm-more-btn"
                  :aria-label="`更多操作：${entry.item.value}`"
                  @click.stop
                >
                  <MoreOutlined />
                </button>
                <template #overlay>
                  <a-menu>
                    <a-menu-item key="pin" @click="onTogglePin(entry.category, entry.item)">
                      {{ entry.item.pinned ? '取消置顶' : '置顶到常用区' }}
                    </a-menu-item>
                    <a-menu-item key="edit" @click="$emit('edit', { category: entry.category, item: entry.item })">
                      编辑书签
                    </a-menu-item>
                    <a-menu-item
                      v-if="!isSearching && idx > 0"
                      key="move-prev"
                      @click="moveByOffset(idx, -1)"
                    >
                      前移一位
                    </a-menu-item>
                    <a-menu-item
                      v-if="!isSearching && idx < displayItems.length - 1"
                      key="move-next"
                      @click="moveByOffset(idx, 1)"
                    >
                      后移一位
                    </a-menu-item>
                    <a-menu-item key="delete" danger @click="confirmDelete(entry.category, entry.item)">
                      删除书签
                    </a-menu-item>
                  </a-menu>
                </template>
              </a-dropdown>
            </div>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<script lang="ts">
import { defineComponent } from 'vue'
import { EditOutlined, DeleteOutlined, PushpinOutlined, MoreOutlined } from '@ant-design/icons-vue'
import { message, Modal } from 'ant-design-vue'
import Favicon from './Favicon.vue'
import {
  store,
  removeBookmark,
  updateBookmark,
  reorderBookmarks,
  batchDeleteBookmarks,
  batchMoveBookmarks
} from '../store'
import { prefs } from '../composables/usePrefs'
import { getApiError } from '../utils/api'
import { categoryLabel, orderedCategories } from '../utils/categories'
import { moveBookmarkInList } from '../utils/uiHelpers'
import type { Bookmark, BookmarkCategory } from '../types'

interface DisplayEntry {
  category: BookmarkCategory
  catLabel: string
  item: Bookmark
}

export default defineComponent({
  name: 'SourceView',
  components: { Favicon, EditOutlined, DeleteOutlined, PushpinOutlined, MoreOutlined },
  props: {
    searchQuery: { type: String, default: '' },
    isLocalSearch: { type: Boolean, default: true }
  },
  emits: ['add', 'edit', 'import', 'retry'],
  setup() {
    return { prefs }
  },
  data() {
    return {
      manageMode: false,
      selectedIds: [] as number[],
      batchTargetCat: undefined as BookmarkCategory | undefined,
      dragIndex: null as number | null,
      dragOverIndex: null as number | null
    }
  },
  computed: {
    list() {
      return store.bookmarks
    },
    loadingBookmarks(): boolean {
      return store.loadingBookmarks
    },
    bookmarksError(): boolean {
      return store.bookmarksError
    },
    activeKey: {
      get(): BookmarkCategory {
        return store.activeCategory
      },
      set(val: BookmarkCategory) {
        store.activeCategory = val
      }
    },
    tabs(): { source: BookmarkCategory; label: string }[] {
      return orderedCategories(store.bookmarks).map((key) => ({
        source: key,
        label: categoryLabel(key)
      }))
    },
    categoryOptions() {
      return this.tabs.map((t) => ({ value: t.source, label: t.label }))
    },
    totalBookmarks(): number {
      return Object.values(store.bookmarks).reduce((sum, arr) => sum + arr.length, 0)
    },
    isSearching(): boolean {
      return this.isLocalSearch && this.searchQuery.trim().length > 0
    },
    activeLabel(): string {
      return categoryLabel(this.activeKey)
    },
    pinnedItems(): DisplayEntry[] {
      const result: DisplayEntry[] = []
      for (const cat of orderedCategories(store.bookmarks)) {
        const label = categoryLabel(cat)
        for (const item of store.bookmarks[cat] || []) {
          if (item.pinned) result.push({ category: cat, catLabel: label, item })
        }
      }
      return result.slice(0, 8)
    },
    displayItems(): DisplayEntry[] {
      if (this.isSearching) {
        const q = this.searchQuery.trim().toLowerCase()
        const hits: DisplayEntry[] = []
        for (const cat of orderedCategories(store.bookmarks)) {
          const label = categoryLabel(cat)
          for (const item of store.bookmarks[cat] || []) {
            if (
              item.value.toLowerCase().includes(q) ||
              item.href.toLowerCase().includes(q) ||
              label.toLowerCase().includes(q)
            ) {
              hits.push({ category: cat, catLabel: label, item })
            }
          }
        }
        return hits
      }
      const items = store.bookmarks[this.activeKey] || []
      return items.map((item) => ({
        category: this.activeKey,
        catLabel: this.activeLabel,
        item
      }))
    },
    headingTitle(): string {
      if (this.isSearching) return `搜索「${this.searchQuery.trim()}」`
      return this.tabs.length > 0 ? this.activeLabel : '书签导航'
    },
    headingSub(): string {
      if (this.loadingBookmarks && this.totalBookmarks === 0) return '正在同步书签…'
      if (this.bookmarksError && this.totalBookmarks === 0) return '数据同步受阻，可点击下方按钮重试'
      if (this.isSearching) return `跨全部分类匹配到 ${this.displayItems.length} 条书签`
      if (this.tabs.length === 0) return '支持浏览器书签导入、跨分类管理与快捷键秒搜'
      return `${this.displayItems.length} 个书签 · 支持拖拽或 Alt+方向键排序`
    },
    selectedSet(): Set<number> {
      return new Set(this.selectedIds)
    }
  },
  watch: {
    tabs: {
      immediate: true,
      handler(tabs: { source: BookmarkCategory }[]) {
        if (tabs.length > 0 && !tabs.some((t) => t.source === this.activeKey)) {
          this.activeKey = tabs[0].source
        }
      }
    },
    activeKey() {
      this.selectedIds = []
    }
  },
  mounted() {
    window.addEventListener('keydown', this.onQuickPinKey)
  },
  beforeUnmount() {
    window.removeEventListener('keydown', this.onQuickPinKey)
  },
  methods: {
    safeHref(href: string): string | undefined {
      return /^https?:\/\//i.test(href) ? href : undefined
    },
    hostOf(href: string): string {
      try {
        return new URL(href).hostname.replace(/^www\./, '')
      } catch {
        return href
      }
    },
    openWebSearch(engine: 'bing' | 'google' | 'baidu') {
      const q = encodeURIComponent(this.searchQuery.trim())
      if (!q) return
      const urls = {
        bing: `https://cn.bing.com/search?q=${q}`,
        google: `https://www.google.com/search?q=${q}`,
        baidu: `https://www.baidu.com/s?wd=${q}`
      }
      window.open(urls[engine], '_blank', 'noopener,noreferrer')
    },
    onQuickPinKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || this.isSearching) return
      const tag = (document.activeElement as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      const num = Number(e.key)
      if (num >= 1 && num <= 4) {
        const entry = this.pinnedItems[num - 1]
        if (entry && /^https?:\/\//i.test(entry.item.href)) {
          window.open(entry.item.href, '_blank', 'noopener,noreferrer')
        }
      }
    },
    toggleManageMode() {
      this.manageMode = !this.manageMode
      this.selectedIds = []
    },
    toggleSelect(id: number) {
      const idx = this.selectedIds.indexOf(id)
      if (idx === -1) this.selectedIds.push(id)
      else this.selectedIds.splice(idx, 1)
    },
    selectAllVisible() {
      this.selectedIds = this.displayItems.map((e) => e.item.id)
    },
    async onBatchMove() {
      if (!this.batchTargetCat || this.selectedIds.length === 0) return
      try {
        await batchMoveBookmarks(this.selectedIds, this.batchTargetCat)
        message.success(`已移动 ${this.selectedIds.length} 条书签`)
        this.selectedIds = []
        this.manageMode = false
      } catch (e) {
        message.error(getApiError(e, '批量移动失败'))
      }
    },
    async onBatchDelete() {
      if (this.selectedIds.length === 0) return
      try {
        const count = this.selectedIds.length
        await batchDeleteBookmarks(this.selectedIds)
        message.success(`已删除 ${count} 条书签`)
        this.selectedIds = []
        this.manageMode = false
      } catch (e) {
        message.error(getApiError(e, '批量删除失败'))
      }
    },
    onDragStart(idx: number) {
      this.dragIndex = idx
      this.dragOverIndex = null
    },
    onDragOver(idx: number) {
      if (this.dragIndex === null) return
      this.dragOverIndex = idx
    },
    onDragLeave(idx: number) {
      if (this.dragOverIndex === idx) this.dragOverIndex = null
    },
    onDragEnd() {
      this.dragIndex = null
      this.dragOverIndex = null
    },
    async onDrop(targetIdx: number) {
      const fromIdx = this.dragIndex
      this.dragIndex = null
      this.dragOverIndex = null
      if (fromIdx === null || fromIdx === targetIdx || this.isSearching) return
      await this.commitReorder(fromIdx, targetIdx)
    },
    async moveByOffset(idx: number, delta: -1 | 1) {
      if (this.isSearching) return
      await this.commitReorder(idx, idx + delta)
    },
    onCardKeydown(e: KeyboardEvent, idx: number) {
      if (!e.altKey || this.isSearching || this.manageMode) return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault()
        void this.moveByOffset(idx, -1)
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault()
        void this.moveByOffset(idx, 1)
      }
    },
    async commitReorder(fromIdx: number, toIdx: number) {
      const current = store.bookmarks[this.activeKey] || []
      const next = moveBookmarkInList(current, fromIdx, toIdx)
      if (!next) return
      try {
        await reorderBookmarks(this.activeKey, next)
      } catch (e) {
        message.error(getApiError(e, '保存排序失败'))
      }
    },
    async onTogglePin(category: BookmarkCategory, item: Bookmark) {
      try {
        await updateBookmark(category, item.id, { pinned: !item.pinned })
        message.success(item.pinned ? '已取消置顶' : '已置顶到常用区')
      } catch (e) {
        message.error(getApiError(e, '更新置顶状态失败'))
      }
    },
    confirmDelete(category: BookmarkCategory, item: Bookmark) {
      Modal.confirm({
        title: `确定删除「${item.value}」？`,
        okText: '删除',
        okType: 'danger',
        cancelText: '取消',
        onOk: () => this.onDelete(category, item.id)
      })
    },
    async onDelete(category: BookmarkCategory, id: number) {
      try {
        await removeBookmark(category, id)
        message.success('已删除')
      } catch (e) {
        message.error(getApiError(e, '删除失败'))
      }
    }
  }
})
</script>

<style lang="scss" scoped>
.source-view {
  width: 100%;
}

.mobile-cat-tabs {
  display: none;
  border-bottom: 1px solid var(--border);
  margin-bottom: 16px;
  gap: 14px;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.m-tab {
  min-height: 40px;
  padding: 8px 4px;
  border: none;
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 14px;
  cursor: pointer;
  position: relative;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 5px;

  &.active {
    color: var(--text-1);
    font-weight: 600;

    &::after {
      content: '';
      position: absolute;
      left: 0;
      right: 0;
      bottom: -1px;
      height: 2px;
      background: var(--accent);
    }
  }
}

.m-tab-count {
  font-size: 12px;
  color: var(--text-3);
}

.page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 18px;
  flex-wrap: wrap;
}

.page-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.page-title {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--text-1);
}

.page-sub {
  margin: 0;
  font-size: 13px;
  color: var(--text-2);
}

.head-tools {
  display: flex;
  align-items: center;
  gap: 8px;
}

.tool-btn {
  height: 32px;
  padding: 0 12px;
  border-radius: 6px;
  border: 1px solid var(--control);
  background: var(--surface);
  color: var(--text-1);
  font-size: 13px;
  font-family: inherit;
  cursor: pointer;

  &:hover:not(:disabled) {
    background: var(--hover);
  }

  &.active {
    border-color: var(--accent);
    color: var(--accent-ink);
    background: var(--accent-soft);
  }

  &.danger {
    color: var(--negative);
    border-color: var(--negative);
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}

.btn-primary {
  height: 36px;
  padding: 0 16px;
  border-radius: var(--radius-ctrl);
  border: 1px solid var(--primary);
  background: var(--primary);
  color: var(--primary-ink);
  font-size: 13px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
}

.seg-group {
  display: inline-flex;
  background: var(--raised);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 2px;
  gap: 2px;
}

.seg-btn {
  height: 28px;
  padding: 0 10px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-2);
  font-size: 13px;
  font-family: inherit;
  border-radius: 4px;
  cursor: pointer;

  &.active {
    background: var(--surface);
    border-color: var(--border);
    color: var(--text-1);
    font-weight: 600;
  }
}

.batch-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 10px 12px;
  margin-bottom: 16px;
  background: var(--raised);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
}

.batch-info {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-1);
  margin-right: 4px;
}

.section-block {
  margin-bottom: 24px;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.section-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-2);
}

.section-meta {
  font-size: 12px;
  color: var(--text-3);
}

/* 静态骨架占位（无渐变闪烁，与真实卡片同高） */
.sk-bar {
  display: inline-block;
  border-radius: 4px;
  background: var(--raised);
}

.sk-title {
  width: 72px;
  height: 14px;
}

.sk-meta {
  width: 36px;
  height: 12px;
}

.sk-card {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 11px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  background: var(--surface);
}

.sk-icon {
  width: 30px;
  height: 30px;
  border-radius: 7px;
  background: var(--raised);
  flex-shrink: 0;
}

.sk-lines {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sk-line-1 {
  width: 65%;
  height: 14px;
}

.sk-line-2 {
  width: 45%;
  height: 12px;
}

/* 块内错误卡片（UI-03） */
.error-panel {
  padding: 32px 24px;
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  background: var(--raised);
  text-align: center;

  h2 {
    margin: 0 0 8px;
    font-size: 17px;
    font-weight: 600;
    color: var(--text-1);
  }

  p {
    margin: 0 0 18px;
    color: var(--text-2);
    font-size: 14px;
  }
}

.inline-error-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  margin-bottom: 16px;
  border: 1px solid var(--negative);
  border-radius: var(--radius-ctrl);
  background: var(--negative-bg);
  color: var(--negative);
  font-size: 13px;
}

.pinned-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.pin-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  background: var(--raised);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  text-decoration: none;
  color: var(--text-1);
  min-width: 0;
  transition: border-color 0.14s, background 0.14s;

  &:hover {
    border-color: var(--accent);
    background: var(--surface);
  }
}

.pin-key {
  margin-left: auto;
  font-family: var(--mono);
  font-size: 11px;
  color: var(--text-3);
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid var(--border);
  background: var(--surface);
  flex-shrink: 0;
}

.bm-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 10px;

  &.is-dragging {
    user-select: none;
  }

  &.list-view {
    grid-template-columns: 1fr;
    gap: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-card);
    overflow: hidden;

    .bm-card-wrap {
      border: none;
      border-bottom: 1px solid var(--rule);
      border-radius: 0;

      &:last-child {
        border-bottom: none;
      }
    }
  }
}

.bm-card-wrap {
  position: relative;
  display: flex;
  align-items: center;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  min-width: 0;
  transition: border-color 0.14s, background 0.14s;

  &.can-drag {
    cursor: grab;
  }

  &:hover,
  &:focus-within {
    border-color: var(--accent);
    background: var(--raised);

    .desktop-ops {
      opacity: 1;
      pointer-events: auto;
    }
  }

  &.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  &.dragging {
    opacity: 0.42;
    cursor: grabbing;
  }

  // 拖拽落点高亮指示（UI-12）
  &.drag-over {
    border-color: var(--accent);
    box-shadow: inset 3px 0 0 var(--accent);
    background: var(--accent-soft);
  }
}

.bm-card {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 11px 12px;
  text-decoration: none;
  color: var(--text-1);
}

.batch-check {
  accent-color: var(--accent);
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.bm-info {
  flex: 1;
  min-width: 0;
}

.bm-name {
  font-size: 14px;
  font-weight: 500;
  color: var(--text-1);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.bm-host {
  font-size: 13px;
  color: var(--text-3);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.bm-cat-chip {
  font-size: 12px;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--raised);
  border: 1px solid var(--border);
  color: var(--text-2);
  white-space: nowrap;
  flex-shrink: 0;
}

// 桌面端悬浮操作浮层：脱离文档流，平时释放全部 90px 给标题和域名（UI-04）
.desktop-ops {
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px 4px;
  border-radius: 7px;
  background: var(--raised);
  border: 1px solid var(--border);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s;
}

.mobile-ops {
  display: none;
  flex-shrink: 0;
  padding-right: 4px;
}

.bm-more-btn {
  width: 40px;
  height: 40px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  cursor: pointer;

  &:hover {
    background: var(--hover);
    color: var(--text-1);
  }
}

.op-btn {
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  cursor: pointer;

  &:hover {
    color: var(--text-1);
    background: var(--surface);
  }

  &.pinned {
    color: var(--accent);
  }

  &.danger:hover {
    color: var(--negative);
    background: var(--negative-bg);
  }
}

.empty-guide {
  padding: 36px 24px;
  border: 1px dashed var(--border);
  border-radius: var(--radius-card);
  text-align: center;

  h2 {
    margin: 0 0 8px;
    font-size: 18px;
    font-weight: 600;
    color: var(--text-1);
  }

  p {
    margin: 0 0 18px;
    color: var(--text-2);
    font-size: 14px;
  }

  .empty-actions {
    display: inline-flex;
    gap: 10px;
    flex-wrap: wrap;
    justify-content: center;
  }
}

.empty-search {
  padding: 28px 16px;
  border: 1px dashed var(--border);
  border-radius: var(--radius-card);
  text-align: center;
  color: var(--text-2);
  font-size: 14px;

  p {
    margin: 0 0 14px;
  }
}

.empty-search-actions {
  display: inline-flex;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: center;
}

@media (max-width: 1180px) {
  .pinned-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 900px), (hover: none) {
  .desktop-ops {
    display: none;
  }

  .mobile-ops {
    display: flex;
  }
}

@media (max-width: 900px) {
  .mobile-cat-tabs {
    display: flex;
  }

  .bm-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .tool-btn {
    min-height: 40px;
    padding: 0 14px;
  }

  .seg-btn {
    min-height: 36px;
    padding: 0 12px;
  }
}

@media (max-width: 768px), (hover: none) {
  .pin-hint,
  .pin-key {
    display: none;
  }
}

@media (max-width: 600px) {
  .bm-grid {
    grid-template-columns: 1fr;
  }
}
</style>
