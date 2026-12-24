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
          <span class="summary-val num">
            {{ store.worklogsError ? '—' : briefing.openWorklogs.length }}
          </span>
        </div>
        <div class="summary-cell">
          <span class="summary-label">未读收藏</span>
          <span class="summary-val num">
            {{ store.collectionsError ? '—' : briefing.unreadCollections.length }}
          </span>
        </div>
      </div>
    </div>

    <!-- 知识反刍轻量简报 -->
    <div>
      <div class="rail-head">
        <span class="rail-title">知识反刍</span>
        <router-link class="rail-link" to="/ruminate">进入知识库</router-link>
      </div>
      <div v-if="store.loadingKrOverview && !store.krOverviewLoaded" class="sk-list" aria-busy="true">
        <span class="sk-row" />
      </div>
      <div v-else-if="store.krOverviewError && !store.krOverview" class="rail-error" role="alert">
        <span>反刍状态加载失败</span>
        <button type="button" class="rail-retry" @click="retryKrOverview">重试</button>
      </div>
      <div v-else class="kr-strip">
        <router-link
          class="kr-cell"
          :to="{ path: '/ruminate', query: { tab: 'review' } }"
        >
          <span class="kr-cell-label">待复习费曼</span>
          <span class="kr-cell-val num" :class="{ accent: (store.krOverview?.due_feynman || 0) > 0 }">
            {{ store.krOverview?.due_feynman ?? 0 }}
          </span>
          <span class="kr-cell-action">去自测 →</span>
        </router-link>
        <router-link
          class="kr-cell"
          :to="{ path: '/ruminate', query: { tab: 'conflicts' } }"
        >
          <span class="kr-cell-label">活跃冲突</span>
          <span class="kr-cell-val num" :class="{ warn: (store.krOverview?.active_conflicts || 0) > 0 }">
            {{ store.krOverview?.active_conflicts ?? 0 }}
          </span>
          <span class="kr-cell-action">去裁决 →</span>
        </router-link>
      </div>
    </div>

    <!-- 进行中的日志（严格只展示未完成项，口径与上方待办数一致 UI-07） -->
    <div>
      <div class="rail-head">
        <span class="rail-title">进行中的日志</span>
        <router-link class="rail-link" to="/worklog">查看全部</router-link>
      </div>
      <div v-if="store.loadingWorklogs && !store.worklogsLoaded" class="sk-list" aria-busy="true">
        <span v-for="n in 3" :key="n" class="sk-row" />
      </div>
      <div v-else-if="store.worklogsError" class="rail-error" role="alert">
        <span>日志加载失败</span>
        <button type="button" class="rail-retry" @click="retryWorklogs">重试</button>
      </div>
      <div v-else-if="briefing.previewWorklogs.length === 0" class="rail-empty">
        {{ store.worklogs.length > 0 ? '今日待办已全部完成' : '暂无待办，去工作日志记一条' }}
      </div>
      <div v-else class="mini-list">
        <label v-for="item in briefing.previewWorklogs" :key="item.id" class="todo-row">
          <input type="checkbox" :checked="false" @change="onToggleTodo(item)" />
          <span class="todo-body">
            <span class="todo-text">{{ item.content }}</span>
            <span class="todo-time">{{ relativeTime(item.created_at) }}</span>
          </span>
        </label>
      </div>
    </div>

    <!-- 未读收藏（严格只展示未读项，口径与上方未读数一致 UI-07） -->
    <div>
      <div class="rail-head">
        <span class="rail-title">未读收藏</span>
        <router-link class="rail-link" to="/collect">查看全部</router-link>
      </div>
      <div v-if="store.loadingCollections && !store.collectionsLoaded" class="sk-list" aria-busy="true">
        <span v-for="n in 3" :key="n" class="sk-row" />
      </div>
      <div v-else-if="store.collectionsError" class="rail-error" role="alert">
        <span>收藏加载失败</span>
        <button type="button" class="rail-retry" @click="retryCollections">重试</button>
      </div>
      <div v-else-if="briefing.previewCollections.length === 0" class="rail-empty">
        {{ store.collections.length > 0 ? '收藏文章已全部读完' : '还没有收藏文章' }}
      </div>
      <div v-else class="mini-list">
        <a
          v-for="item in briefing.previewCollections"
          :key="item.id"
          class="read-row"
          :href="item.href"
          target="_blank"
          rel="noopener noreferrer"
        >
          <div class="read-title">{{ item.title }}</div>
          <div class="read-meta">
            <span class="pill pill-warn">未读</span>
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
import { store, toggleWorklog, loadWorklogs, loadCollections, loadKrOverview } from '../store'
import { relativeTime } from '../utils/format'
import { getApiError } from '../utils/api'
import { getBriefingPreview } from '../utils/uiHelpers'
import type { Worklog } from '../types'

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export default defineComponent({
  name: 'BriefingRail',
  setup() {
    return { store }
  },
  computed: {
    todayLabel(): string {
      const now = new Date()
      return `${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()]}`
    },
    briefing() {
      return getBriefingPreview(store.worklogs, store.collections, 4)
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
        await toggleWorklog(item.id, true)
      } catch (e) {
        message.error(getApiError(e, '更新失败'))
      }
    },
    async retryWorklogs() {
      try {
        await loadWorklogs()
      } catch {
        message.error('日志加载失败')
      }
    },
    async retryCollections() {
      try {
        await loadCollections()
      } catch {
        message.error('收藏加载失败')
      }
    },
    async retryKrOverview() {
      try {
        await loadKrOverview()
      } catch {
        message.error('知识反刍概览加载失败')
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

.sk-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sk-row {
  display: block;
  height: 42px;
  border-radius: 6px;
  background: var(--raised);
}

.rail-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border: 1px solid var(--negative);
  border-radius: var(--radius-ctrl);
  background: var(--negative-bg);
  color: var(--negative);
  font-size: 13px;
}

.rail-retry {
  border: none;
  background: transparent;
  color: var(--negative);
  font-weight: 600;
  font-size: 13px;
  font-family: inherit;
  cursor: pointer;
  text-decoration: underline;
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

.kr-strip {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px;
}

.kr-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 11px;
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  background: var(--raised);
  text-decoration: none;
  transition: background 0.14s, border-color 0.14s;

  &:hover {
    background: var(--hover);
    border-color: var(--control);
  }
}

.kr-cell-label {
  font-size: 12px;
  color: var(--text-3);
}

.kr-cell-val {
  font-size: 20px;
  font-weight: 500;
  color: var(--text-1);

  &.accent {
    color: var(--accent-ink);
  }

  &.warn {
    color: var(--warning);
  }
}

.kr-cell-action {
  margin-top: 2px;
  font-size: 11px;
  color: var(--accent-ink);
}
</style>
