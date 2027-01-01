<template>
  <div class="ruminate-page">
    <header class="page-head">
      <div class="head-main">
        <div>
          <h1 class="page-title">知识反刍</h1>
          <p class="page-sub">提炼核心机制、标注前提边界、裁决观点冲突与费曼间隔巩固</p>
        </div>
        <div class="sync-pill" :class="{ online: Boolean(heartbeatLabel) }">
          <span class="sync-dot" />
          <span>
            {{
              heartbeatLabel
                ? `Mac 反刍引擎 · ${heartbeatLabel}${syncVersion ? ` (${syncVersion})` : ''}`
                : '等待 Mac 反刍引擎首次同步'
            }}
          </span>
        </div>
      </div>

      <!-- 顶部概览指标带（诚实错误态 UI-03：失败时显式报错并提供重试，不再静默显示全 0） -->
      <div v-if="overviewError && !overview" class="overview-error app-panel" role="alert">
        <span>知识反刍概览加载失败，请检查网络后重试。</span>
        <a-button size="small" type="primary" :loading="loadingOverview" @click="refreshOverview">
          重新加载
        </a-button>
      </div>
      <template v-else>
        <div v-if="overviewError" class="overview-error compact app-panel" role="alert">
          <span>概览统计刷新失败，当前显示为上次缓存数据。</span>
          <a-button size="small" :loading="loadingOverview" @click="refreshOverview">重试</a-button>
        </div>
        <div class="metrics-strip">
          <button type="button" class="metric-cell" @click="switchTab('library')">
            <span class="metric-label">知识卡总数</span>
            <span class="metric-val num">{{ overview?.total_cards ?? 0 }}</span>
            <span class="metric-sub num">近 7 天 +{{ overview?.recent_7d_cards ?? 0 }}</span>
          </button>
          <button type="button" class="metric-cell" @click="switchTab('conflicts')">
            <span class="metric-label">活跃冲突</span>
            <span class="metric-val num" :class="{ warn: (overview?.active_conflicts ?? 0) > 0 }">
              {{ overview?.active_conflicts ?? 0 }}
            </span>
            <span class="metric-sub">双端有效 · 待裁决</span>
          </button>
          <button type="button" class="metric-cell" @click="switchTab('review')">
            <span class="metric-label">待复习费曼</span>
            <span class="metric-val num" :class="{ accent: (overview?.due_feynman ?? 0) > 0 }">
              {{ overview?.due_feynman ?? 0 }}
            </span>
            <span class="metric-sub num">共 {{ overview?.total_feynman ?? 0 }} 题</span>
          </button>
          <button type="button" class="metric-cell" @click="switchTab('queue')">
            <span class="metric-label">投喂队列</span>
            <span class="metric-val num">{{ overview?.queued_count ?? 0 }}</span>
            <span class="metric-sub">待拉取 / 处理中</span>
          </button>
        </div>
      </template>

      <!-- 4 子视图切换导航 -->
      <nav class="view-tabs" role="tablist" aria-label="知识反刍子视图">
        <button
          v-for="tab in tabs"
          :key="tab.key"
          type="button"
          role="tab"
          :aria-selected="activeTab === tab.key"
          class="view-tab"
          :class="{ active: activeTab === tab.key }"
          @click="switchTab(tab.key)"
        >
          <span>{{ tab.label }}</span>
          <span v-if="tab.badge > 0" class="tab-badge num">{{ tab.badge }}</span>
        </button>
      </nav>
    </header>

    <section class="view-stage">
      <KrLibraryView
        v-if="activeTab === 'library'"
        :domains="overview?.domains || []"
        :platforms="overview?.platforms || []"
        :initial-card-id="focusedCardId"
        @select-card="onSelectCard"
        @go-review="switchTab('review')"
      />
      <KrConflictsView
        v-else-if="activeTab === 'conflicts'"
        @open-card="openCardInLibrary"
        @updated="refreshOverview"
      />
      <KrReviewView
        v-else-if="activeTab === 'review'"
        @open-card="openCardInLibrary"
        @updated="refreshOverview"
      />
      <KrQueueView
        v-else
        @open-card="openCardInLibrary"
        @updated="refreshOverview"
      />
    </section>
  </div>
</template>

<script lang="ts">
import { defineComponent } from 'vue'
import { loadKrOverview, store } from '../store'
import { relativeTime } from '../utils/format'
import KrLibraryView from './kr/KrLibraryView.vue'
import KrConflictsView from './kr/KrConflictsView.vue'
import KrReviewView from './kr/KrReviewView.vue'
import KrQueueView from './kr/KrQueueView.vue'
import type { KrOverview } from '../types'

type RuminateTab = 'library' | 'conflicts' | 'review' | 'queue'
const VALID_TABS = new Set<RuminateTab>(['library', 'conflicts', 'review', 'queue'])

export default defineComponent({
  name: 'Ruminate',
  components: {
    KrLibraryView,
    KrConflictsView,
    KrReviewView,
    KrQueueView
  },
  data() {
    return {
      activeTab: 'library' as RuminateTab,
      focusedCardId: ''
    }
  },
  computed: {
    overview(): KrOverview | null {
      return store.krOverview
    },
    overviewError(): boolean {
      return store.krOverviewError
    },
    loadingOverview(): boolean {
      return store.loadingKrOverview
    },
    heartbeatLabel(): string {
      const ts =
        this.overview?.sync_state?.mac_heartbeat_at || this.overview?.sync_state?.last_push_at || ''
      return ts ? relativeTime(ts) : ''
    },
    syncVersion(): string {
      return this.overview?.sync_state?.mac_version || ''
    },
    tabs(): { key: RuminateTab; label: string; badge: number }[] {
      return [
        { key: 'library', label: '知识库', badge: 0 },
        {
          key: 'conflicts',
          label: '冲突与关联',
          badge: this.overview?.active_conflicts || 0
        },
        {
          key: 'review',
          label: '费曼自测',
          badge: this.overview?.due_feynman || 0
        },
        {
          key: 'queue',
          label: '投喂队列',
          badge: this.overview?.queued_count || 0
        }
      ]
    }
  },
  watch: {
    '$route.query': {
      immediate: true,
      handler(q: Record<string, unknown>) {
        const rawTab = typeof q.tab === 'string' ? (q.tab as RuminateTab) : 'library'
        this.activeTab = VALID_TABS.has(rawTab) ? rawTab : 'library'
        this.focusedCardId = typeof q.card === 'string' ? q.card : ''
      }
    }
  },
  mounted() {
    void this.refreshOverview()
  },
  methods: {
    async refreshOverview() {
      try {
        await loadKrOverview()
      } catch {
        /* 错误状态由 store.krOverviewError 驱动概览区显式报错与重试按钮 */
      }
    },
    switchTab(tab: RuminateTab) {
      this.activeTab = tab
      const query: Record<string, string> = tab === 'library' ? {} : { tab }
      if (tab === 'library' && this.focusedCardId) query.card = this.focusedCardId
      void this.$router.replace({ path: '/ruminate', query })
    },
    openCardInLibrary(cardId: string) {
      this.focusedCardId = cardId
      this.activeTab = 'library'
      void this.$router.replace({ path: '/ruminate', query: { tab: 'library', card: cardId } })
    },
    onSelectCard(cardId: string) {
      this.focusedCardId = cardId
      const query: Record<string, string> = {}
      if (cardId) query.card = cardId
      void this.$router.replace({ path: '/ruminate', query })
    }
  }
})
</script>

<style lang="scss" scoped>
.ruminate-page {
  width: 100%;
  max-width: 980px;
  margin: 0 auto;
  padding: 24px 24px 48px;
  box-sizing: border-box;
  overflow-x: hidden;
}

.page-head {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin-bottom: 18px;
}

.head-main {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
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

.sync-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 5px 11px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--raised);
  font-size: 12px;
  color: var(--text-3);
  max-width: 100%;
  box-sizing: border-box;

  &.online {
    color: var(--text-2);

    .sync-dot {
      background: var(--positive);
    }
  }
}

.sync-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--control);
  flex-shrink: 0;
}

.overview-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 16px;
  border-color: var(--negative);
  background: var(--negative-bg);
  color: var(--negative);
  font-size: 13.5px;

  &.compact {
    padding: 8px 14px;
    font-size: 12.5px;
  }
}

.metrics-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.metric-cell {
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  background: var(--surface);
  padding: 12px 14px;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
  display: flex;
  flex-direction: column;
  gap: 2px;
  transition: background 0.14s, border-color 0.14s;

  &:hover {
    background: var(--raised);
    border-color: var(--control);
  }
}

.metric-label {
  font-size: 12px;
  color: var(--text-3);
}

.metric-val {
  font-size: 22px;
  font-weight: 600;
  color: var(--text-1);
  line-height: 1.25;

  &.warn {
    color: var(--warning);
  }

  &.accent {
    color: var(--accent-ink);
  }
}

.metric-sub {
  font-size: 11.5px;
  color: var(--text-3);
}

.view-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
}

.view-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 14px 10px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--text-2);
  font-size: 14px;
  font-family: inherit;
  cursor: pointer;
  margin-bottom: -1px;

  &:hover {
    color: var(--text-1);
  }

  &.active {
    color: var(--text-1);
    font-weight: 600;
    border-bottom-color: var(--accent);
  }
}

.tab-badge {
  padding: 0 6px;
  height: 18px;
  line-height: 18px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent-ink);
  font-size: 11px;
  font-weight: 600;
}

.view-stage {
  min-width: 0;
}

@media (max-width: 768px) {
  .ruminate-page {
    padding: 16px 14px 36px;
  }

  .overview-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 16px;
  border-color: var(--negative);
  background: var(--negative-bg);
  color: var(--negative);
  font-size: 13.5px;

  &.compact {
    padding: 8px 14px;
    font-size: 12.5px;
  }
}

.metrics-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .view-tab {
    padding: 8px 10px 9px;
    font-size: 13.5px;
  }
}
</style>
