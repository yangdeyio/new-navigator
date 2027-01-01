<template>
  <div class="kr-queue">
    <!-- 投喂表单 -->
    <form class="feed-card app-panel" novalidate @submit.prevent="submitFeed">
      <div class="feed-head">
        <span class="feed-title">投喂原文链接</span>
        <span v-if="detectedPlatform" class="detect-pill">
          已识别：{{ platformLabel(detectedPlatform) }}
        </span>
        <span v-else class="detect-hint">支持 X / 知乎 / B站 / YouTube / 抖音 / 任意网页</span>
      </div>

      <div class="field">
        <a-input
          v-model:value="url"
          type="url"
          inputmode="url"
          autocomplete="off"
          aria-label="投喂链接"
          placeholder="粘贴 http:// 或 https:// 链接…"
          :maxlength="2048"
        />
      </div>

      <div class="field">
        <a-textarea
          v-model:value="note"
          :rows="2"
          aria-label="投喂备注"
          placeholder="记录为什么想反刍这篇、关注哪些问题（可选）"
          :maxlength="1000"
        />
      </div>

      <div v-if="formError" class="form-error" role="alert">
        <span>{{ formError }}</span>
        <button
          v-if="duplicateCardId"
          type="button"
          class="dup-link"
          @click="$emit('open-card', duplicateCardId)"
        >
          查看已有知识卡 →
        </button>
      </div>

      <div class="feed-actions">
        <span class="sync-note">提交后进入云端队列，由 Mac 反刍引擎自动拉取消化</span>
        <a-button type="primary" html-type="submit" :loading="submitting">加入反刍队列</a-button>
      </div>
    </form>

    <!-- 队列筛选 -->
    <div class="queue-bar">
      <div class="seg-tabs" role="tablist" aria-label="队列状态筛选">
        <button
          v-for="tab in statusTabs"
          :key="tab.key"
          type="button"
          role="tab"
          :aria-selected="statusFilter === tab.key"
          class="seg-btn"
          :class="{ active: statusFilter === tab.key }"
          @click="statusFilter = tab.key"
        >
          {{ tab.label }}
        </button>
      </div>
      <a-button size="small" :loading="loading" @click="fetchQueue">刷新状态</a-button>
    </div>

    <!-- 队列列表 -->
    <div class="queue-panel app-panel">
      <div v-if="loading && items.length === 0" class="state-box">
        <a-spin />
      </div>
      <div v-else-if="filteredItems.length === 0" class="state-box">
        {{ items.length === 0 ? '投喂队列为空，在上方粘贴链接开始反刍' : '当前状态下没有记录' }}
      </div>
      <div v-else class="queue-list">
        <div v-for="item in filteredItems" :key="item.id" class="queue-row">
          <div class="row-main">
            <div class="row-top">
              <span class="plat-pill">{{ platformLabel(item.source_type) }}</span>
              <span class="status-pill" :class="`st-${item.status}`">
                {{ queueStatusLabel(item.status) }}
              </span>
              <span v-if="isStale(item)" class="stale-pill">疑似超时</span>
              <span class="row-time num">{{ relativeTime(item.updated_at || item.created_at) }}</span>
            </div>

            <a
              v-if="safeHttpHref(item.url)"
              :href="safeHttpHref(item.url)"
              target="_blank"
              rel="noopener noreferrer"
              class="row-url"
            >
              {{ item.title || item.url }}
            </a>
            <div v-else class="row-url">{{ item.title || item.url }}</div>

            <div v-if="item.title" class="row-host">{{ shortHost(item.url) }}</div>
            <div v-if="item.user_note" class="row-note">{{ item.user_note }}</div>
            <div v-if="item.status === 'failed' && item.error_message" class="row-err">
              失败原因：{{ item.error_message }}
            </div>
          </div>

          <div class="row-ops">
            <button
              v-if="item.card_id"
              type="button"
              class="op-btn accent"
              @click="$emit('open-card', item.card_id)"
            >
              查看知识卡
            </button>
            <button
              v-if="canRetry(item)"
              type="button"
              class="op-btn"
              :disabled="retryingId === item.id"
              @click="onRetry(item.id)"
            >
              {{
                retryingId === item.id
                  ? '重试中…'
                  : item.status === 'failed'
                    ? '重试'
                    : '重置并重试'
              }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent } from 'vue'
import { message } from 'ant-design-vue'
import { enqueueKrItem, loadKrQueue, retryKrQueueItem, store } from '../../store'
import { relativeTime } from '../../utils/format'
import { getApiError } from '../../utils/api'
import {
  canRetryQueueItem,
  detectPlatform,
  isStaleProcessingQueueItem,
  platformLabel,
  queueStatusLabel,
  safeHttpHref,
  shortHost
} from '../../utils/krClient'
import type { KrQueueItem, KrSourceType } from '../../types'

type QueueFilter = 'all' | 'queued' | 'processing' | 'done' | 'failed'

export default defineComponent({
  name: 'KrQueueView',
  emits: ['open-card', 'updated'],
  data() {
    return {
      url: '',
      note: '',
      formError: '',
      duplicateCardId: '',
      submitting: false,
      loading: false,
      retryingId: null as number | null,
      statusFilter: 'all' as QueueFilter,
      nowMs: Date.now(),
      clockTimer: null as ReturnType<typeof setInterval> | null
    }
  },
  computed: {
    items(): KrQueueItem[] {
      return store.krQueue
    },
    detectedPlatform(): KrSourceType | null {
      return detectPlatform(this.url)
    },
    statusTabs(): { key: QueueFilter; label: string }[] {
      const queued = this.items.filter((i) => i.status === 'queued').length
      const proc = this.items.filter((i) => i.status === 'fetching' || i.status === 'digesting').length
      const done = this.items.filter((i) => i.status === 'done').length
      const failed = this.items.filter((i) => i.status === 'failed').length
      return [
        { key: 'all', label: `全部 (${this.items.length})` },
        { key: 'queued', label: `排队中 (${queued})` },
        { key: 'processing', label: `处理中 (${proc})` },
        { key: 'done', label: `已入库 (${done})` },
        { key: 'failed', label: `失败 (${failed})` }
      ]
    },
    filteredItems(): KrQueueItem[] {
      if (this.statusFilter === 'all') return this.items
      if (this.statusFilter === 'processing') {
        return this.items.filter((i) => i.status === 'fetching' || i.status === 'digesting')
      }
      return this.items.filter((i) => i.status === this.statusFilter)
    }
  },
  mounted() {
    this.clockTimer = setInterval(() => {
      this.nowMs = Date.now()
    }, 60_000)
    void this.fetchQueue()
  },
  beforeUnmount() {
    if (this.clockTimer) {
      clearInterval(this.clockTimer)
      this.clockTimer = null
    }
  },
  methods: {
    relativeTime,
    platformLabel,
    queueStatusLabel,
    safeHttpHref,
    shortHost,
    isStale(item: KrQueueItem): boolean {
      return isStaleProcessingQueueItem(item, this.nowMs)
    },
    canRetry(item: KrQueueItem): boolean {
      return canRetryQueueItem(item, this.nowMs)
    },
    async fetchQueue() {
      this.loading = true
      this.nowMs = Date.now()
      try {
        await loadKrQueue()
      } catch (e) {
        message.error(getApiError(e, '加载投喂队列失败'))
      } finally {
        this.loading = false
      }
    },
    async submitFeed() {
      const safe = safeHttpHref(this.url)
      this.duplicateCardId = ''
      if (!safe) {
        this.formError = '请输入有效的 http:// 或 https:// 链接'
        return
      }
      this.formError = ''
      this.submitting = true
      try {
        await enqueueKrItem({ url: safe, note: this.note.trim() })
        this.url = ''
        this.note = ''
        message.success('已加入反刍队列')
        this.$emit('updated')
      } catch (e) {
        const resp = (
          e as { response?: { status?: number; data?: { error?: string; card_id?: string } } }
        )?.response
        if (resp?.status === 409) {
          this.formError = resp.data?.error || '该链接已在队列或知识库中'
          this.duplicateCardId = resp.data?.card_id || ''
        } else {
          this.formError = getApiError(e, '提交失败')
        }
      } finally {
        this.submitting = false
      }
    },
    async onRetry(id: number) {
      this.retryingId = id
      try {
        await retryKrQueueItem(id)
        message.success('已重新放回待拉取队列')
        this.$emit('updated')
      } catch (e) {
        message.error(getApiError(e, '重试失败'))
      } finally {
        this.retryingId = null
      }
    }
  }
})
</script>

<style lang="scss" scoped>
.kr-queue {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.feed-card {
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.feed-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.feed-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-1);
}

.detect-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent-ink);
  font-size: 12px;
  font-weight: 600;
}

.detect-hint {
  font-size: 12px;
  color: var(--text-3);
}

.form-error {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 13px;
  color: var(--negative);
}

.dup-link {
  border: none;
  background: transparent;
  color: var(--accent-ink);
  font-size: 13px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  padding: 0;

  &:hover {
    text-decoration: underline;
  }
}

.feed-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.sync-note {
  font-size: 12.5px;
  color: var(--text-3);
}

.queue-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.seg-tabs {
  display: inline-flex;
  gap: 4px;
  background: var(--raised);
  border: 1px solid var(--border);
  border-radius: var(--radius-ctrl);
  padding: 3px;
  flex-wrap: wrap;
}

.seg-btn {
  min-height: 30px;
  padding: 0 10px;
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

.queue-panel {
  overflow: hidden;
}

.state-box {
  padding: 34px 20px;
  text-align: center;
  color: var(--text-3);
  font-size: 14px;
}

.queue-list {
  display: flex;
  flex-direction: column;
}

.queue-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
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

.row-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.row-top {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.plat-pill {
  padding: 1px 7px;
  border-radius: 4px;
  background: var(--raised);
  border: 1px solid var(--border);
  font-size: 11px;
  color: var(--text-2);
}

.status-pill {
  padding: 1px 7px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;

  &.st-queued {
    background: var(--warning-bg);
    color: var(--warning);
  }

  &.st-fetching,
  &.st-digesting {
    background: var(--accent-soft);
    color: var(--accent-ink);
  }

  &.st-done {
    background: var(--positive-bg);
    color: var(--positive);
  }

  &.st-failed {
    background: var(--negative-bg);
    color: var(--negative);
  }
}

.row-time {
  font-size: 12px;
  color: var(--text-3);
}

.stale-pill {
  padding: 1px 7px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;
  background: var(--warning-bg);
  color: var(--warning);
}

.row-url {
  font-size: 14px;
  font-weight: 500;
  color: var(--text-1);
  text-decoration: none;
  word-break: break-all;

  &:hover {
    color: var(--accent-ink);
  }
}

.row-host {
  font-size: 12px;
  color: var(--text-3);
}

.row-note {
  font-size: 13px;
  color: var(--text-2);
  white-space: pre-wrap;
  word-break: break-word;
}

.row-err {
  font-size: 12.5px;
  color: var(--negative);
  word-break: break-word;
}

.row-ops {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.op-btn {
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-2);
  font-size: 12.5px;
  font-family: inherit;
  padding: 4px 10px;
  border-radius: 6px;
  cursor: pointer;

  &:hover:not(:disabled) {
    color: var(--text-1);
    background: var(--hover);
  }

  &.accent {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent-ink);
    font-weight: 500;
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
}

@media (max-width: 680px) {
  .queue-row {
    flex-direction: column;
  }

  .row-ops {
    width: 100%;
    flex-wrap: wrap;
  }
}
</style>
