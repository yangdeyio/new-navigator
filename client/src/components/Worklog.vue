<template>
  <div class="worklog-page page-container">
    <div class="page-head">
      <div>
        <h1 class="page-title">工作日志</h1>
        <p class="page-sub num">进行中 {{ openCount }} 条 · 已完成 {{ list.length - openCount }} 条</p>
      </div>
    </div>

    <div class="composer-card app-panel">
      <a-textarea
        v-model:value="content"
        :rows="3"
        :maxlength="500"
        placeholder="记录今天的工作、想法或待办…（Ctrl / ⌘ + Enter 快速提交）"
        @keydown="onComposerKeydown"
      />
      <div class="composer-actions">
        <span class="hint num">{{ content.length }}/500</span>
        <a-button type="primary" :loading="posting" @click="submit">记录</a-button>
      </div>
    </div>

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
        placeholder="搜索日志内容…"
        allow-clear
      />
    </div>

    <div class="list-panel app-panel">
      <a-spin :spinning="loading">
        <div v-if="filteredList.length === 0" class="empty-box">
          {{ list.length === 0 ? '还没有日志，先记录一条吧' : '没有符合筛选条件的日志' }}
        </div>
        <div v-else class="worklog-list">
          <div
            v-for="item in filteredList"
            :key="item.id"
            class="worklog-row"
            :class="{ done: item.is_done }"
          >
            <a-checkbox :checked="!!item.is_done" @change="toggle(item)" />
            <div class="row-body">
              <template v-if="editingId === item.id">
                <a-textarea v-model:value="editText" :rows="2" :maxlength="500" />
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
      </a-spin>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent } from 'vue'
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
      posting: false,
      loading: false,
      statusFilter: 'all' as FilterKey,
      keyword: '',
      editingId: null as number | null,
      editText: '',
      savingEdit: false
    }
  },
  computed: {
    list(): Worklog[] {
      return store.worklogs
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
    if (!store.worklogsLoaded) this.load()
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
      this.loading = true
      try {
        await loadWorklogs()
      } catch {
        message.error('日志加载失败')
      } finally {
        this.loading = false
      }
    },
    async submit() {
      const content = this.content.trim()
      if (!content) {
        message.warning('内容不能为空')
        return
      }
      this.posting = true
      try {
        await addWorklog(content)
        this.content = ''
        message.success('已记录')
      } catch (e) {
        message.error(getApiError(e, '记录失败'))
      } finally {
        this.posting = false
      }
    },
    startEdit(item: Worklog) {
      this.editingId = item.id
      this.editText = item.content
    },
    cancelEdit() {
      this.editingId = null
      this.editText = ''
    },
    async saveEdit(id: number) {
      const text = this.editText.trim()
      if (!text) {
        message.warning('内容不能为空')
        return
      }
      this.savingEdit = true
      try {
        await updateWorklog(id, text)
        this.cancelEdit()
        message.success('已保存')
      } catch (e) {
        message.error(getApiError(e, '保存失败'))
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
  width: 28px;
  height: 28px;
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
  .filter-search {
    width: 100%;
  }
}
</style>
