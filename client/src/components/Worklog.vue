<template>
  <div class="worklog-page page-container">
    <div class="page-head">
      <div>
        <h1 class="page-title">工作日志</h1>
        <p class="page-sub num">进行中 {{ openCount }} 条 · 已完成 {{ list.length - openCount }} 条</p>
      </div>
    </div>

    <form class="composer-card app-panel" novalidate @submit.prevent="submit">
      <a-textarea
        ref="composerRef"
        v-model:value="content"
        aria-label="工作日志内容"
        :rows="3"
        :maxlength="500"
        placeholder="记录今天的工作、想法或待办…（Ctrl / ⌘ + Enter 快速提交）"
        @keydown="onComposerKeydown"
      />
      <div v-if="formError" class="form-error" role="alert">{{ formError }}</div>
      <div class="composer-actions">
        <span class="hint num">{{ content.length }}/500</span>
        <a-button type="primary" html-type="submit" :loading="posting">记录</a-button>
      </div>
    </form>

    <div class="filter-bar">
      <div class="tabs" role="tablist" aria-label="日志状态筛选">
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
        aria-label="搜索工作日志"
        placeholder="搜索日志内容…"
        allow-clear
      />
    </div>

    <div class="list-panel app-panel">
      <!-- 静态骨架加载态（UI-05） -->
      <div v-if="isInitialLoading" class="sk-rows" aria-busy="true" aria-label="日志加载中">
        <div v-for="n in 4" :key="n" class="sk-row">
          <span class="sk-check" />
          <div class="sk-lines">
            <span class="sk-bar sk-1" />
            <span class="sk-bar sk-2" />
          </div>
        </div>
      </div>

      <!-- 块内错误态 + 重试按钮（UI-03） -->
      <div v-else-if="worklogsError && list.length === 0" class="error-box" role="alert">
        <p>工作日志加载失败，请检查网络后重试。</p>
        <a-button type="primary" @click="load">重新加载</a-button>
      </div>

      <div v-else-if="filteredList.length === 0" class="empty-box">
        {{ list.length === 0 ? '还没有日志，先记录一条吧' : '没有符合筛选条件的日志' }}
      </div>

      <div v-else class="worklog-list">
        <div
          v-for="item in filteredList"
          :key="item.id"
          class="worklog-row"
          :class="{ done: item.is_done }"
        >
          <a-checkbox
            :checked="!!item.is_done"
            :aria-label="item.is_done ? '标为未完成' : '标为已完成'"
            @change="toggle(item)"
          />
          <div class="row-body">
            <template v-if="editingId === item.id">
              <a-textarea
                ref="editTextareaRef"
                v-model:value="editText"
                aria-label="编辑日志内容"
                :rows="2"
                :maxlength="500"
              />
              <div v-if="editError" class="form-error" role="alert">{{ editError }}</div>
              <div class="inline-edit-ops">
                <a-button size="small" type="primary" :loading="savingEdit" @click="saveEdit(item.id)">
                  保存
                </a-button>
                <a-button size="small" @click="cancelEdit">取消</a-button>
              </div>
            </template>
            <template v-else>
              <div class="text">{{ item.content }}</div>
              <div class="time">{{ relativeTime(item.created_at) }}</div>
            </template>
          </div>
          <div v-if="editingId !== item.id" class="row-ops">
            <button
              type="button"
              class="op-btn"
              title="编辑日志"
              aria-label="编辑日志"
              @click="startEdit(item)"
            >
              <EditOutlined />
            </button>
            <a-popconfirm
              title="确定删除该日志？"
              ok-text="删除"
              cancel-text="取消"
              @confirm="onDelete(item.id)"
            >
              <button type="button" class="op-btn danger" title="删除日志" aria-label="删除日志">
                <DeleteOutlined />
              </button>
            </a-popconfirm>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, nextTick } from 'vue'
import { DeleteOutlined, EditOutlined } from '@ant-design/icons-vue'
import { message } from 'ant-design-vue'
import {
  store,
  loadWorklogs,
  addWorklog,
  updateWorklog,
  toggleWorklog,
  removeWorklog
} from '../store'
import { relativeTime } from '../utils/format'
import { getApiError } from '../utils/api'
import type { Worklog } from '../types'

type FilterKey = 'all' | 'open' | 'done'

export default defineComponent({
  name: 'Worklog',
  components: { DeleteOutlined, EditOutlined },
  data() {
    return {
      content: '',
      formError: '',
      posting: false,
      statusFilter: 'all' as FilterKey,
      keyword: '',
      editingId: null as number | null,
      editText: '',
      editError: '',
      savingEdit: false
    }
  },
  computed: {
    list(): Worklog[] {
      return store.worklogs
    },
    worklogsError(): boolean {
      return store.worklogsError
    },
    isInitialLoading(): boolean {
      return store.loadingWorklogs && !store.worklogsLoaded && this.list.length === 0
    },
    openCount(): number {
      return this.list.filter((i) => !i.is_done).length
    },
    filterTabs(): { key: FilterKey; label: string }[] {
      return [
        { key: 'all', label: `全部 (${this.list.length})` },
        { key: 'open', label: `进行中 (${this.openCount})` },
        { key: 'done', label: `已完成 (${this.list.length - this.openCount})` }
      ]
    },
    filteredList(): Worklog[] {
      const q = this.keyword.trim().toLowerCase()
      return this.list.filter((item) => {
        if (this.statusFilter === 'open' && item.is_done) return false
        if (this.statusFilter === 'done' && !item.is_done) return false
        if (!q) return true
        return item.content.toLowerCase().includes(q)
      })
    }
  },
  mounted() {
    if (!store.worklogsLoaded && !store.loadingWorklogs) this.load()
  },
  methods: {
    relativeTime,
    onComposerKeydown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.isComposing) {
        e.preventDefault()
        this.submit()
      }
    },
    async load() {
      try {
        await loadWorklogs()
      } catch {
        /* 错误由块内 error-box 展示 */
      }
    },
    async submit() {
      const content = this.content.trim()
      if (!content) {
        this.formError = '请输入日志内容'
        nextTick(() => {
          const comp = this.$refs.composerRef as { focus?: () => void } | undefined
          comp?.focus?.()
        })
        return
      }
      this.formError = ''
      this.posting = true
      try {
        await addWorklog(content)
        this.content = ''
        message.success('已记录')
      } catch (e) {
        this.formError = getApiError(e, '记录失败')
      } finally {
        this.posting = false
      }
    },
    startEdit(item: Worklog) {
      this.editingId = item.id
      this.editText = item.content
      this.editError = ''
    },
    cancelEdit() {
      this.editingId = null
      this.editText = ''
      this.editError = ''
    },
    async saveEdit(id: number) {
      const text = this.editText.trim()
      if (!text) {
        this.editError = '内容不能为空'
        return
      }
      this.editError = ''
      this.savingEdit = true
      try {
        await updateWorklog(id, text)
        this.cancelEdit()
        message.success('已保存')
      } catch (e) {
        this.editError = getApiError(e, '保存失败')
      } finally {
        this.savingEdit = false
      }
    },
    async toggle(item: Worklog) {
      try {
        await toggleWorklog(item.id, !item.is_done)
      } catch (e) {
        message.error(getApiError(e, '更新失败'))
      }
    },
    async onDelete(id: number) {
      try {
        await removeWorklog(id)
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

  .composer-actions {
    margin-top: 10px;
    display: flex;
    align-items: center;
    justify-content: space-between;

    .hint {
      color: var(--text-3);
      font-size: 13px;
    }
  }
}

.form-error {
  margin-top: 8px;
  color: var(--negative);
  font-size: 13px;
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
  min-height: 30px;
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

.sk-rows {
  padding: 8px 18px;
}

.sk-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 0;
  border-bottom: 1px solid var(--rule);

  &:last-child {
    border-bottom: none;
  }
}

.sk-check {
  width: 16px;
  height: 16px;
  border-radius: 4px;
  background: var(--raised);
  flex-shrink: 0;
}

.sk-lines {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sk-bar {
  display: block;
  border-radius: 4px;
  background: var(--raised);
}

.sk-1 {
  width: 68%;
  height: 15px;
}

.sk-2 {
  width: 24%;
  height: 12px;
}

.error-box {
  padding: 32px 20px;
  text-align: center;
  color: var(--text-2);
  font-size: 14px;

  p {
    margin: 0 0 14px;
  }
}

.empty-box {
  padding: 36px 20px;
  text-align: center;
  color: var(--text-3);
  font-size: 14px;
}

.worklog-list {
  display: flex;
  flex-direction: column;
}

.worklog-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 13px 18px;
  border-bottom: 1px solid var(--rule);

  &:last-child {
    border-bottom: none;
  }

  &:hover {
    background: var(--raised);
  }

  &.done .text {
    color: var(--text-3);
    text-decoration: line-through;
  }
}

.row-body {
  flex: 1;
  min-width: 0;

  .text {
    color: var(--text-1);
    white-space: pre-wrap;
    word-break: break-word;
    font-size: 14px;
  }

  .time {
    margin-top: 4px;
    color: var(--text-3);
    font-size: 12px;
  }
}

.inline-edit-ops {
  margin-top: 8px;
  display: flex;
  gap: 8px;
}

.row-ops {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.op-btn {
  width: 30px;
  height: 30px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;

  &:hover {
    color: var(--text-1);
    background: var(--surface);
  }

  &.danger:hover {
    color: var(--negative);
    background: var(--negative-bg);
  }
}

@media (max-width: 680px) {
  .tab-btn {
    min-height: 38px;
  }

  .filter-search {
    width: 100%;
  }

  .op-btn {
    width: 40px;
    height: 40px;
  }
}
</style>
