<template>
  <aside class="right-rail" aria-label="今日工作台简报">
    <div>
      <div class="rail-head">
        <span class="rail-title">今日一览</span>
        <span class="rail-date num">{{ todayLabel }}</span>
      </div>
      <div class="summary-strip">
        <div class="summary-cell">
          <span class="summary-label">待办日志</span>
          <span class="summary-val num">{{ openWorklogs.length }}</span>
        </div>
        <div class="summary-cell">
          <span class="summary-label">未读文章</span>
          <span class="summary-val num">{{ unreadCollections.length }}</span>
        </div>
      </div>
    </div>

    <div>
      <div class="rail-head">
        <span class="rail-title">进行中的日志</span>
        <router-link class="rail-link" to="/worklog">查看全部</router-link>
      </div>
      <div v-if="previewWorklogs.length === 0" class="rail-empty">暂无待办，去工作日志记一条</div>
      <div v-else class="mini-list">
        <label v-for="item in previewWorklogs" :key="item.id" class="todo-row" :class="{ done: item.is_done }">
          <input type="checkbox" :checked="!!item.is_done" @change="onToggleTodo(item)" />
          <span class="todo-body">
            <span class="todo-text">{{ item.content }}</span>
            <span class="todo-time">{{ relativeTime(item.created_at) }}</span>
          </span>
        </label>
      </div>
    </div>

    <div>
      <div class="rail-head">
        <span class="rail-title">稍后读队列</span>
        <router-link class="rail-link" to="/collect">查看全部</router-link>
      </div>
      <div v-if="previewCollections.length === 0" class="rail-empty">还没有收藏文章</div>
      <div v-else class="mini-list">
        <a
          v-for="item in previewCollections"
          :key="item.id"
          class="read-row"
          :href="item.href"
          target="_blank"
          rel="noopener noreferrer"
        >
          <div class="read-title">{{ item.title }}</div>
          <div class="read-meta">
            <span class="pill" :class="item.is_read ? 'pill-ok' : 'pill-warn'">
              {{ item.is_read ? '已读' : '未读' }}
            </span>
            <span class="read-host">{{ hostOf(item.href) }}</span>
            <span class="read-time">{{ relativeTime(item.created_at) }}</span>
          </div>
        </a>
      </div>
    </div>
  </aside>
</template>

<script lang="ts">
import { defineComponent } from 'vue'
import { message } from 'ant-design-vue'
import { store, toggleWorklog } from '../store'
import { relativeTime } from '../utils/format'
import { getApiError } from '../utils/api'
import type { Worklog } from '../types'

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export default defineComponent({
  name: 'BriefingRail',
  computed: {
    todayLabel(): string {
      const now = new Date()
      return `${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()]}`
    },
    openWorklogs() {
      return store.worklogs.filter((w) => !w.is_done)
    },
    unreadCollections() {
      return store.collections.filter((c) => !c.is_read)
    },
    previewWorklogs() {
      return store.worklogs.slice(0, 4)
    },
    previewCollections() {
      return store.collections.slice(0, 4)
    }
  },
  methods: {
    relativeTime,
    hostOf(href: string): string {
      try {
        return new URL(href).hostname.replace(/^www\./, '')
      } catch {
        return ''
      }
    },
    async onToggleTodo(item: Worklog) {
      try {
        await toggleWorklog(item.id, !item.is_done)
      } catch (e) {
        message.error(getApiError(e, '更新失败'))
      }
    }
  }
})
</script>

<style lang="scss" scoped>
.right-rail {
  width: var(--right-w);
  flex-shrink: 0;
  border-left: 1px solid var(--rule);
  padding: 20px 18px;
  overflow-y: auto;
  background: var(--surface);
  display: flex;
  flex-direction: column;
  gap: 22px;
  box-sizing: border-box;
}

.rail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.rail-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-1);
}

.rail-date {
  font-size: 12px;
  color: var(--text-3);
}

.rail-link {
  font-size: 12px;
  color: var(--accent-ink);
  text-decoration: none;

  &:hover {
    text-decoration: underline;
  }
}

.summary-strip {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  overflow: hidden;
  background: var(--raised);
}

.summary-cell {
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 2px;

  &:first-child {
    border-right: 1px solid var(--border);
  }
}

.summary-label {
  font-size: 12px;
  color: var(--text-3);
}

.summary-val {
  font-size: 20px;
  font-weight: 500;
  color: var(--text-1);
}

.rail-empty {
  padding: 12px;
  border: 1px dashed var(--border);
  border-radius: var(--radius-ctrl);
  font-size: 13px;
  color: var(--text-3);
}

.mini-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.todo-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 6px;
  border-radius: 6px;
  cursor: pointer;

  &:hover {
    background: var(--raised);
  }

  input[type='checkbox'] {
    margin-top: 3px;
    accent-color: var(--accent);
    cursor: pointer;
  }

  &.done .todo-text {
    color: var(--text-3);
    text-decoration: line-through;
  }
}

.todo-body {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.todo-text {
  font-size: 13px;
  color: var(--text-1);
  line-height: 1.45;
  word-break: break-word;
}

.todo-time {
  font-size: 12px;
  color: var(--text-3);
  margin-top: 2px;
}

.read-row {
  display: block;
  padding: 8px 6px;
  border-radius: 6px;
  text-decoration: none;
  border-bottom: 1px solid var(--rule);

  &:last-child {
    border-bottom: none;
  }

  &:hover {
    background: var(--raised);
  }
}

.read-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-1);
  margin-bottom: 4px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.read-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-3);
}

.read-host {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.read-time {
  margin-left: auto;
  white-space: nowrap;
}

.pill {
  display: inline-block;
  padding: 0 6px;
  height: 18px;
  line-height: 18px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 500;
  flex-shrink: 0;
}

.pill-warn {
  background: var(--warning-bg);
  color: var(--warning);
}

.pill-ok {
  background: var(--positive-bg);
  color: var(--positive);
}
</style>
