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
          v-if="displayItems.length > 0"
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

    <!-- 常用置顶区（非搜索态、且有置顶项时展示，支持数字键 1-4 速开） -->
    <section v-if="!isSearching && pinnedItems.length > 0" class="section-block">
      <div class="section-head">
        <h2 class="section-title">常用置顶</h2>
        <span class="section-meta">数字键 1–{{ Math.min(4, pinnedItems.length) }} 速开</span>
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

    <!-- 新用户空状态引导 -->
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
        {{ isSearching ? '没有匹配的书签，切换外部搜索引擎或按 Enter 搜索全网' : '当前分类暂无书签，点击右上角「添加书签」即可新增' }}
      </div>

      <div v-else class="bm-grid" :class="{ 'list-view': prefs.viewMode === 'list' }">
        <div
          v-for="(entry, idx) in displayItems"
          :key="entry.item.id"
          class="bm-card-wrap"
          :class="{
            selected: selectedSet.has(entry.item.id),
            dragging: dragIndex === idx
          }"
          :draggable="!isSearching && !manageMode"
          @dragstart="onDragStart(idx)"
          @dragover.prevent
          @drop="onDrop(idx)"
          @dragend="dragIndex = null"
        >
          <a
            class="bm-card"
            :href="manageMode ? undefined : safeHref(entry.item.href)"
            :target="manageMode ? undefined : '_blank'"
            rel="noopener noreferrer"
            @click="manageMode ? ( $event.preventDefault(), toggleSelect(entry.item.id) ) : undefined"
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

          <div v-if="!manageMode" class="bm-ops">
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
        </div>
      </div>
    </section>
  </div>
</template>

<script lang="ts">
import { defineComponent } from 'vue'
import { EditOutlined, DeleteOutlined, PushpinOutlined } from '@ant-design/icons-vue'
import { message } from 'ant-design-vue'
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
import type { Bookmark, BookmarkCategory } from '../types'

interface DisplayEntry {
  category: BookmarkCategory
  catLabel: string
  item: Bookmark
}

export default defineComponent({
  name: 'SourceView',
  components: { Favicon, EditOutlined, DeleteOutlined, PushpinOutlined },
  props: {
    searchQuery: { type: String, default: '' },
    isLocalSearch: { type: Boolean, default: true }
  },
  emits: ['add', 'edit', 'import'],
  setup() {
    return { prefs }
  },
  data() {
    return {
      manageMode: false,
      selectedIds: [] as number[],
      batchTargetCat: undefined as BookmarkCategory | undefined,
      dragIndex: null as number | null
    }
  },
  computed: {
    list() {
      return store.bookmarks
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
      if (this.isSearching) return `跨全部分类匹配到 ${this.displayItems.length} 条书签`
      if (this.tabs.length === 0) return '支持浏览器书签导入、跨分类管理与快捷键秒搜'
      return `${this.displayItems.length} 个书签 · 支持拖拽排序、置顶速开与跨分类移动`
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
    },
    async onDrop(targetIdx: number) {
      if (this.dragIndex === null || this.dragIndex === targetIdx || this.isSearching) return
      const current = [...(store.bookmarks[this.activeKey] || [])]
      const [moved] = current.splice(this.dragIndex, 1)
      current.splice(targetIdx, 0, moved)
      this.dragIndex = null
      try {
        await reorderBookmarks(this.activeKey, current)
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
  gap: 18px;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.m-tab {
  padding: 6px 2px 9px;
  border: none;
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 13px;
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
  font-size: 11px;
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
  height: 30px;
  padding: 0 11px;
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
  height: 34px;
  padding: 0 14px;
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
  height: 26px;
  padding: 0 10px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-2);
  font-size: 12px;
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
  grid-template-columns: repeat(auto-fill, minmax(216px, 1fr));
  gap: 10px;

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

  &:hover,
  &:focus-within {
    border-color: var(--accent);
    background: var(--raised);

    .bm-ops {
      opacity: 1;
    }
  }

  &.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  &.dragging {
    opacity: 0.45;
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
  width: 15px;
  height: 15px;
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
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--raised);
  border: 1px solid var(--border);
  color: var(--text-2);
  white-space: nowrap;
  flex-shrink: 0;
}

.bm-ops {
  display: flex;
  align-items: center;
  gap: 2px;
  padding-right: 8px;
  opacity: 0;
  transition: opacity 0.12s;
  flex-shrink: 0;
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
  color: var(--text-3);
  font-size: 14px;
}

@media (max-width: 1180px) {
  .pinned-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 900px) {
  .mobile-cat-tabs {
    display: flex;
  }

  // 触屏设备下操作按钮常驻可见，修复移动端无法编辑删除书签的缺陷
  .bm-ops {
    opacity: 1;
  }
}

@media (max-width: 600px) {
  .bm-grid {
    grid-template-columns: 1fr;
  }
}
</style>
