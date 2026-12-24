<template>
  <div class="kr-library">
    <!-- 检索与筛选工具栏 -->
    <div class="toolbar app-panel">
      <div class="search-row">
        <div class="search-input-wrap">
          <SearchOutlined class="search-icon" />
          <input
            ref="searchInputRef"
            v-model="queryText"
            type="text"
            class="search-input"
            aria-label="搜索知识卡"
            placeholder="搜索知识卡标题、核心机制、前提与边界…（按 / 聚焦）"
            @input="onQueryInput"
            @keydown.escape="onSearchEsc"
          />
          <button
            v-if="queryText"
            type="button"
            class="clear-btn"
            aria-label="清空搜索"
            @click="clearSearch"
          >
            清空
          </button>
          <span v-else class="kbd">/</span>
        </div>

        <div class="toolbar-controls">
          <a-select
            v-model:value="daysFilter"
            class="ctrl-select"
            aria-label="时间范围"
            :options="daysOptions"
            @change="reloadCards"
          />

          <a-select
            v-model:value="sortMode"
            class="ctrl-select"
            aria-label="排序方式"
            :options="sortOptions"
            @change="reloadCards"
          />

          <button
            type="button"
            class="toggle-chip"
            :class="{ active: conflictsOnly }"
            :aria-pressed="conflictsOnly"
            @click="toggleConflictsOnly"
          >
            仅看有冲突
          </button>
        </div>
      </div>

      <!-- 领域与平台筛选标签 -->
      <div v-if="domains.length > 0 || platforms.length > 0" class="facet-rows">
        <div v-if="domains.length > 0" class="facet-line">
          <span class="facet-label">领域</span>
          <div class="chip-list">
            <button
              v-for="d in domains"
              :key="d.name"
              type="button"
              class="facet-chip"
              :class="{ active: selectedDomains.includes(d.name) }"
              @click="toggleDomain(d.name)"
            >
              <span>{{ d.name }}</span>
              <span class="chip-count num">{{ d.count }}</span>
            </button>
          </div>
        </div>

        <div v-if="platforms.length > 0" class="facet-line">
          <span class="facet-label">平台</span>
          <div class="chip-list">
            <button
              v-for="p in platforms"
              :key="p.name"
              type="button"
              class="facet-chip"
              :class="{ active: selectedPlatforms.includes(p.name) }"
              @click="togglePlatform(p.name)"
            >
              <span>{{ platformLabel(p.name) }}</span>
              <span class="chip-count num">{{ p.count }}</span>
            </button>
          </div>
        </div>

        <div v-if="hasActiveFilters" class="facet-reset">
          <button type="button" class="text-link" @click="resetFilters">重置全部筛选</button>
        </div>
      </div>
    </div>

    <!-- 结果列表 -->
    <div v-if="loading && cards.length === 0" class="sk-grid" aria-busy="true">
      <div v-for="n in 4" :key="n" class="sk-card app-panel">
        <span class="sk-bar sk-title" />
        <span class="sk-bar sk-line" />
        <span class="sk-bar sk-line short" />
      </div>
    </div>

    <div v-else-if="loadError" class="state-box app-panel" role="alert">
      <p>知识卡加载失败，请稍后重试。</p>
      <a-button type="primary" @click="reloadCards">重新加载</a-button>
    </div>

    <div v-else-if="cards.length === 0" class="state-box app-panel">
      <p v-if="hasActiveFilters">没有符合当前检索条件的知识卡。</p>
      <p v-else>知识库尚无反刍卡片。前往「投喂队列」提交链接，或等待 Mac 引擎同步。</p>
      <a-button v-if="hasActiveFilters" @click="resetFilters">清空筛选</a-button>
    </div>

    <div v-else class="card-list">
      <article
        v-for="card in cards"
        :key="card.id"
        class="kr-card app-panel"
        tabindex="0"
        @click="openCard(card.id)"
        @keydown.enter.prevent="openCard(card.id)"
      >
        <div class="card-top">
          <h3 class="card-title">
            <template v-for="(seg, idx) in parseHighlightSegments(card.title_highlight, card.title)" :key="idx">
              <mark v-if="seg.marked" class="hl">{{ seg.text }}</mark>
              <template v-else>{{ seg.text }}</template>
            </template>
          </h3>
          <div class="card-meta-right">
            <span class="plat-pill">{{ platformLabel(card.source_type) }}</span>
            <span class="card-time num">{{ relativeTime(card.digested_at || card.updated_at) }}</span>
          </div>
        </div>

        <p class="card-snippet">
          <template
            v-for="(seg, idx) in parseHighlightSegments(card.snippet_html, card.one_liner)"
            :key="idx"
          >
            <mark v-if="seg.marked" class="hl">{{ seg.text }}</mark>
            <template v-else>{{ seg.text }}</template>
          </template>
        </p>

        <!-- 实线前提标签 + 虚线边界标签 -->
        <div
          v-if="card.implicit_assumptions.length > 0 || card.boundaries.length > 0"
          class="pb-tags"
        >
          <span
            v-for="(item, idx) in card.implicit_assumptions.slice(0, 2)"
            :key="`a-${idx}`"
            class="tag-premise"
            :title="`隐含前提：${item}`"
          >
            <em class="tag-prefix">前提</em>{{ item }}
          </span>
          <span
            v-for="(item, idx) in card.boundaries.slice(0, 2)"
            :key="`b-${idx}`"
            class="tag-boundary"
            :title="`适用边界：${item}`"
          >
            <em class="tag-prefix">边界</em>{{ item }}
          </span>
        </div>

        <div class="card-foot">
          <div class="domain-tags">
            <span v-for="d in card.domains.slice(0, 3)" :key="d" class="domain-pill">{{ d }}</span>
            <span v-if="card.author" class="author-text">{{ card.author }}</span>
          </div>
          <div class="card-badges">
            <span v-if="card.active_conflict_count > 0" class="badge-conflict num">
              待裁冲突 {{ card.active_conflict_count }}
            </span>
            <span v-else-if="card.conflict_count > 0" class="badge-muted num">
              冲突 {{ card.conflict_count }}
            </span>
            <span v-if="card.related_count > 0" class="badge-rel num">关联 {{ card.related_count }}</span>
            <span v-if="card.feynman_count > 0" class="badge-feynman num">
              费曼 {{ card.feynman_count }}
            </span>
          </div>
        </div>
      </article>

      <div v-if="total > cards.length" class="load-more-row">
        <a-button :loading="loading" @click="loadMore">
          加载更多（已显示 {{ cards.length }} / {{ total }}）
        </a-button>
      </div>
    </div>

    <!-- 单卡详情抽屉（4 步结构化阅读 + ←/→ 切卡） -->
    <a-drawer
      :open="drawerOpen"
      placement="right"
      :width="drawerWidth"
      :destroy-on-close="false"
      @close="closeDrawer"
    >
      <template #title>
        <div class="drawer-head">
          <span class="drawer-head-title">{{ detail?.card.title || '知识卡详情' }}</span>
          <div v-if="detail" class="drawer-nav-btns">
            <button
              type="button"
              class="nav-step-btn"
              :disabled="!detail.prev_id"
              title="上一张卡 (←)"
              @click="detail.prev_id && openCard(detail.prev_id)"
            >
              ← 上一卡
            </button>
            <button
              type="button"
              class="nav-step-btn"
              :disabled="!detail.next_id"
              title="下一张卡 (→)"
              @click="detail.next_id && openCard(detail.next_id)"
            >
              下一卡 →
            </button>
          </div>
        </div>
      </template>

      <div v-if="loadingDetail" class="drawer-loading">
        <a-spin />
      </div>

      <div v-else-if="detailError" class="drawer-error" role="alert">
        <p>{{ detailError }}</p>
      </div>

      <div v-else-if="detail" class="detail-body">
        <div class="detail-meta">
          <span class="plat-pill">{{ platformLabel(detail.card.source_type) }}</span>
          <span v-if="detail.card.author" class="meta-item">作者：{{ detail.card.author }}</span>
          <span v-if="detail.card.zpd_level" class="meta-item">ZPD：{{ detail.card.zpd_level }}</span>
          <span v-if="detail.card.digested_at" class="meta-item num">
            反刍于 {{ relativeTime(detail.card.digested_at) }}
          </span>
          <a
            v-if="safeHttpHref(detail.card.source_url)"
            :href="safeHttpHref(detail.card.source_url)"
            target="_blank"
            rel="noopener noreferrer"
            class="source-link"
          >
            打开原文 ↗
          </a>
        </div>

        <div v-if="detail.card.domains.length > 0 || detail.card.tags.length > 0" class="detail-tags">
          <span v-for="d in detail.card.domains" :key="`dd-${d}`" class="domain-pill">{{ d }}</span>
          <span v-for="t in detail.card.tags" :key="`dt-${t}`" class="tag-pill">#{{ t }}</span>
        </div>

        <!-- Step 1: 核心机制 -->
        <section class="step-block">
          <div class="step-label">STEP 01 · 一句话精华与核心机制</div>
          <p v-if="detail.card.one_liner" class="one-liner-quote">{{ detail.card.one_liner }}</p>
          <ul v-if="detail.card.core_mechanisms.length > 0" class="step-list">
            <li v-for="(m, idx) in detail.card.core_mechanisms" :key="idx">{{ m }}</li>
          </ul>
          <p v-else class="step-empty">暂无提炼的核心机制</p>
        </section>

        <!-- Step 2: 关键事实与笔记 -->
        <section class="step-block">
          <div class="step-label">STEP 02 · 关键事实与原始语境</div>
          <ul v-if="detail.card.key_facts.length > 0" class="step-list">
            <li v-for="(f, idx) in detail.card.key_facts" :key="idx">{{ f }}</li>
          </ul>
          <div v-if="detail.card.user_note" class="user-note-box">
            <strong>我的投喂备注：</strong>{{ detail.card.user_note }}
          </div>
          <details v-if="detail.card.raw_excerpt" class="raw-excerpt">
            <summary>查看原文摘录（{{ detail.card.word_count || detail.card.raw_excerpt.length }} 字）</summary>
            <p class="excerpt-text">{{ detail.card.raw_excerpt }}</p>
          </details>
        </section>

        <!-- Step 3: 隐含前提与适用边界 -->
        <section class="step-block">
          <div class="step-label">STEP 03 · 隐含前提（实线）与适用边界（虚线）</div>
          <div class="pb-detail-grid">
            <div class="pb-col">
              <div class="pb-col-title">隐含前提</div>
              <div v-if="detail.card.implicit_assumptions.length === 0" class="step-empty">未标注</div>
              <div
                v-for="(item, idx) in detail.card.implicit_assumptions"
                :key="`da-${idx}`"
                class="pb-item premise"
              >
                {{ item }}
              </div>
            </div>
            <div class="pb-col">
              <div class="pb-col-title">适用边界</div>
              <div v-if="detail.card.boundaries.length === 0" class="step-empty">未标注</div>
              <div
                v-for="(item, idx) in detail.card.boundaries"
                :key="`db-${idx}`"
                class="pb-item boundary"
              >
                {{ item }}
              </div>
            </div>
          </div>
        </section>

        <!-- Step 4: 关联冲突与费曼检验 -->
        <section class="step-block">
          <div class="step-label">STEP 04 · 知识网络与费曼检验</div>

          <div v-if="detail.relations.length > 0" class="rel-mini-list">
            <template v-for="rel in detail.relations" :key="rel.relation_key">
              <button
                v-if="rel.peer_card"
                type="button"
                class="rel-mini-row"
                @click="openCard(rel.peer_card.id)"
              >
                <span
                  class="rel-type-pill"
                  :class="rel.relation_type === 'conflict' ? 'is-conflict' : 'is-rel'"
                >
                  {{
                    rel.relation_type === 'conflict'
                      ? `冲突 · ${verdictLabel(rel.verdict)}`
                      : rel.relation_type === 'transfer'
                        ? '跨域迁移'
                        : '知识互补'
                  }}
                </span>
                <span class="rel-peer-title">{{ rel.peer_card.title }}</span>
                <span v-if="rel.summary" class="rel-peer-summary">{{ rel.summary }}</span>
              </button>
              <div v-else class="rel-mini-row is-static">
                <span class="rel-type-pill is-rel">
                  {{ rel.transfer_domain ? `跨域迁移 → ${rel.transfer_domain}` : '跨域迁移' }}
                </span>
                <span v-if="rel.summary" class="rel-peer-title">{{ rel.summary }}</span>
                <span v-if="rel.transfer_action" class="rel-peer-summary">
                  迁移行动：{{ rel.transfer_action }}
                </span>
              </div>
            </template>
          </div>
          <p v-else class="step-empty">暂无关联或冲突记录</p>

          <div v-if="detail.feynman_cards.length > 0" class="feynman-mini-box">
            <div class="feynman-mini-head">
              <span>关联费曼自测题（{{ detail.feynman_cards.length }} 题）</span>
              <button type="button" class="text-link" @click="$emit('go-review')">
                前往费曼自测 →
              </button>
            </div>
            <ul class="step-list">
              <li v-for="q in detail.feynman_cards" :key="q.quiz_id">{{ q.question }}</li>
            </ul>
          </div>
        </section>
      </div>
    </a-drawer>
  </div>
</template>

<script lang="ts">
import { defineComponent, type PropType } from 'vue'
import axios from 'axios'
import { SearchOutlined } from '@ant-design/icons-vue'
import { relativeTime } from '../../utils/format'
import { getApiError } from '../../utils/api'
import {
  parseHighlightSegments,
  platformLabel,
  safeHttpHref,
  verdictLabel
} from '../../utils/krClient'
import type { KrCard, KrCardDetail, KrFacetCount } from '../../types'

export default defineComponent({
  name: 'KrLibraryView',
  components: { SearchOutlined },
  props: {
    domains: { type: Array as PropType<KrFacetCount[]>, default: () => [] },
    platforms: { type: Array as PropType<KrFacetCount[]>, default: () => [] },
    initialCardId: { type: String, default: '' }
  },
  emits: ['select-card', 'go-review'],
  data() {
    return {
      queryText: '',
      selectedDomains: [] as string[],
      selectedPlatforms: [] as string[],
      daysFilter: '',
      sortMode: 'recent' as 'recent' | 'relevance' | 'conflicts',
      conflictsOnly: false,
      cards: [] as KrCard[],
      total: 0,
      offset: 0,
      limit: 24,
      loading: false,
      loadError: false,
      listRequestSeq: 0,
      searchTimer: null as number | null,
      drawerOpen: false,
      loadingDetail: false,
      detailError: '',
      detail: null as KrCardDetail | null,
      activeCardId: '',
      detailRequestSeq: 0,
      viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1024,
      daysOptions: [
        { value: '', label: '全部时间' },
        { value: '7', label: '近 7 天' },
        { value: '30', label: '近 30 天' },
        { value: '90', label: '近 90 天' }
      ],
      sortOptions: [
        { value: 'recent', label: '最新入库' },
        { value: 'relevance', label: '相关度优先' },
        { value: 'conflicts', label: '冲突优先' }
      ]
    }
  },
  computed: {
    hasActiveFilters(): boolean {
      return Boolean(
        this.queryText.trim() ||
          this.selectedDomains.length > 0 ||
          this.selectedPlatforms.length > 0 ||
          this.daysFilter ||
          this.conflictsOnly
      )
    },
    drawerWidth(): number | string {
      return this.viewportWidth < 720 ? '100vw' : 660
    }
  },
  watch: {
    initialCardId(val: string) {
      if (val && (val !== this.activeCardId || !this.drawerOpen)) {
        void this.openCard(val)
      }
    }
  },
  mounted() {
    void this.fetchCards()
    if (this.initialCardId) {
      void this.openCard(this.initialCardId)
    }
    window.addEventListener('keydown', this.onKeydown)
    window.addEventListener('resize', this.onResize)
  },
  beforeUnmount() {
    if (this.searchTimer) window.clearTimeout(this.searchTimer)
    window.removeEventListener('keydown', this.onKeydown)
    window.removeEventListener('resize', this.onResize)
  },
  methods: {
    relativeTime,
    platformLabel,
    safeHttpHref,
    verdictLabel,
    parseHighlightSegments,
    onResize() {
      this.viewportWidth = window.innerWidth
    },
    onKeydown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null
      const inInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)

      if (e.key === '/' && !inInput && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        ;(this.$refs.searchInputRef as HTMLInputElement | undefined)?.focus()
        return
      }

      if (this.drawerOpen && this.detail && !inInput) {
        if (e.key === 'ArrowLeft' && this.detail.prev_id) {
          e.preventDefault()
          void this.openCard(this.detail.prev_id)
        } else if (e.key === 'ArrowRight' && this.detail.next_id) {
          e.preventDefault()
          void this.openCard(this.detail.next_id)
        }
      }
    },
    onQueryInput() {
      if (this.searchTimer) window.clearTimeout(this.searchTimer)
      this.searchTimer = window.setTimeout(() => {
        if (this.queryText.trim() && this.sortMode === 'recent') {
          this.sortMode = 'relevance'
        } else if (!this.queryText.trim() && this.sortMode === 'relevance') {
          this.sortMode = 'recent'
        }
        void this.fetchCards()
      }, 220)
    },
    onSearchEsc() {
      if (this.queryText) {
        this.clearSearch()
      } else {
        ;(this.$refs.searchInputRef as HTMLInputElement | undefined)?.blur()
      }
    },
    clearSearch() {
      this.queryText = ''
      if (this.sortMode === 'relevance') this.sortMode = 'recent'
      void this.fetchCards()
    },
    toggleDomain(name: string) {
      const idx = this.selectedDomains.indexOf(name)
      if (idx === -1) this.selectedDomains.push(name)
      else this.selectedDomains.splice(idx, 1)
      void this.fetchCards()
    },
    togglePlatform(name: string) {
      const idx = this.selectedPlatforms.indexOf(name)
      if (idx === -1) this.selectedPlatforms.push(name)
      else this.selectedPlatforms.splice(idx, 1)
      void this.fetchCards()
    },
    toggleConflictsOnly() {
      this.conflictsOnly = !this.conflictsOnly
      void this.fetchCards()
    },
    resetFilters() {
      this.queryText = ''
      this.selectedDomains = []
      this.selectedPlatforms = []
      this.daysFilter = ''
      this.conflictsOnly = false
      this.sortMode = 'recent'
      void this.fetchCards()
    },
    async fetchCards(append = false) {
      const reqSeq = ++this.listRequestSeq
      this.loading = true
      this.loadError = false
      const nextOffset = append ? this.offset + this.limit : 0
      try {
        const params: Record<string, string | number> = {
          sort: this.sortMode,
          limit: this.limit,
          offset: nextOffset
        }
        if (this.queryText.trim()) params.q = this.queryText.trim()
        if (this.selectedDomains.length > 0) params.domains = this.selectedDomains.join(',')
        if (this.selectedPlatforms.length > 0) params.platforms = this.selectedPlatforms.join(',')
        if (this.daysFilter) params.days = this.daysFilter
        if (this.conflictsOnly) params.conflicts_only = '1'

        const { data } = await axios.get<{ total: number; cards: KrCard[] }>('/api/kr/cards', {
          params
        })
        if (reqSeq !== this.listRequestSeq) return
        this.total = data.total
        this.offset = nextOffset
        this.cards = append ? [...this.cards, ...data.cards] : data.cards
      } catch {
        if (reqSeq !== this.listRequestSeq) return
        this.loadError = true
      } finally {
        if (reqSeq === this.listRequestSeq) {
          this.loading = false
        }
      }
    },
    reloadCards() {
      void this.fetchCards(false)
    },
    loadMore() {
      void this.fetchCards(true)
    },
    async openCard(cardId: string) {
      const reqSeq = ++this.detailRequestSeq
      this.activeCardId = cardId
      this.drawerOpen = true
      this.loadingDetail = true
      this.detailError = ''
      if (cardId !== this.initialCardId) {
        this.$emit('select-card', cardId)
      }
      try {
        const { data } = await axios.get<KrCardDetail>(
          `/api/kr/cards/${encodeURIComponent(cardId)}`
        )
        if (reqSeq !== this.detailRequestSeq) return
        this.detail = data
      } catch (e) {
        if (reqSeq !== this.detailRequestSeq) return
        this.detail = null
        this.detailError = getApiError(e, '加载知识卡详情失败')
      } finally {
        if (reqSeq === this.detailRequestSeq) {
          this.loadingDetail = false
        }
      }
    },
    closeDrawer() {
      this.detailRequestSeq++
      this.activeCardId = ''
      this.drawerOpen = false
      this.loadingDetail = false
      this.$emit('select-card', '')
    }
  }
})
</script>

<style lang="scss" scoped>
.kr-library {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.toolbar {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.search-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.search-input-wrap {
  flex: 1;
  min-width: 220px;
  height: 36px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-ctrl);
  background: var(--raised);
  display: flex;
  align-items: center;
  gap: 8px;

  &:focus-within {
    border-color: var(--accent);
    background: var(--surface);
  }
}

.search-icon {
  color: var(--text-3);
  font-size: 14px;
  flex-shrink: 0;
}

.search-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--text-1);
  font-size: 14px;
  font-family: inherit;

  &::placeholder {
    color: var(--text-3);
  }
}

.clear-btn {
  border: none;
  background: transparent;
  color: var(--text-3);
  font-size: 12px;
  cursor: pointer;
  padding: 2px 4px;

  &:hover {
    color: var(--text-1);
  }
}

.kbd {
  font-family: var(--mono);
  font-size: 11px;
  color: var(--text-3);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 0 6px;
}

.toolbar-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ctrl-select {
  width: 118px;
}

.toggle-chip {
  height: 32px;
  padding: 0 11px;
  border: 1px solid var(--border);
  border-radius: var(--radius-ctrl);
  background: var(--raised);
  color: var(--text-2);
  font-size: 13px;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;

  &:hover {
    background: var(--hover);
    color: var(--text-1);
  }

  &.active {
    background: var(--warning-bg);
    border-color: var(--warning);
    color: var(--warning);
    font-weight: 600;
  }
}

.facet-rows {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--rule);
}

.facet-line {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
}

.facet-label {
  font-size: 12px;
  color: var(--text-3);
  padding-top: 4px;
  flex-shrink: 0;
  width: 30px;
}

.chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.facet-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 9px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text-2);
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;

  &:hover {
    background: var(--hover);
    color: var(--text-1);
  }

  &.active {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent-ink);
    font-weight: 600;
  }
}

.chip-count {
  font-size: 11px;
  opacity: 0.78;
}

.facet-reset {
  display: flex;
  justify-content: flex-end;
}

.text-link {
  border: none;
  background: transparent;
  color: var(--accent-ink);
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
  padding: 0;

  &:hover {
    text-decoration: underline;
  }
}

.sk-grid {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sk-card {
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sk-bar {
  display: block;
  border-radius: 4px;
  background: var(--raised);
  height: 14px;
}

.sk-title {
  width: 48%;
  height: 18px;
}

.sk-line {
  width: 86%;

  &.short {
    width: 62%;
  }
}

.state-box {
  padding: 36px 20px;
  text-align: center;
  color: var(--text-2);

  p {
    margin: 0 0 14px;
  }
}

.card-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.kr-card {
  padding: 16px 18px;
  cursor: pointer;
  transition: background 0.14s, border-color 0.14s;
  min-width: 0;

  &:hover {
    background: var(--raised);
    border-color: var(--control);
  }
}

.card-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 6px;
}

.card-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-1);
  line-height: 1.45;
  word-break: break-word;
  min-width: 0;
}

.card-meta-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.plat-pill {
  padding: 1px 7px;
  border-radius: 4px;
  background: var(--raised);
  border: 1px solid var(--border);
  font-size: 11px;
  color: var(--text-2);
  white-space: nowrap;
}

.card-time {
  font-size: 12px;
  color: var(--text-3);
  white-space: nowrap;
}

.card-snippet {
  margin: 0 0 10px;
  font-size: 13.5px;
  color: var(--text-2);
  line-height: 1.6;
  word-break: break-word;
}

.hl {
  background: var(--warning-bg);
  color: var(--text-1);
  padding: 0 2px;
  border-radius: 3px;
}

.pb-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 10px;
}

.tag-premise,
.tag-boundary {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 12px;
  color: var(--text-2);
  background: var(--surface);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tag-premise {
  border: 1px solid var(--control);
}

.tag-boundary {
  border: 1px dashed var(--control);
}

.tag-prefix {
  font-style: normal;
  font-size: 10.5px;
  font-weight: 600;
  color: var(--text-3);
  flex-shrink: 0;
}

.card-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.domain-tags {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
}

.domain-pill {
  padding: 1px 7px;
  border-radius: 4px;
  background: var(--accent-soft);
  color: var(--accent-ink);
  font-size: 11.5px;
  font-weight: 500;
}

.tag-pill {
  padding: 1px 7px;
  border-radius: 4px;
  background: var(--raised);
  color: var(--text-3);
  font-size: 11.5px;
}

.author-text {
  font-size: 12px;
  color: var(--text-3);
}

.card-badges {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.badge-conflict,
.badge-rel,
.badge-feynman,
.badge-muted {
  padding: 1px 7px;
  border-radius: 4px;
  font-size: 11.5px;
  font-weight: 500;
}

.badge-conflict {
  background: var(--warning-bg);
  color: var(--warning);
}

.badge-rel {
  background: var(--raised);
  color: var(--text-2);
}

.badge-feynman {
  background: var(--positive-bg);
  color: var(--positive);
}

.badge-muted {
  background: var(--raised);
  color: var(--text-3);
}

.load-more-row {
  display: flex;
  justify-content: center;
  padding-top: 6px;
}

/* 详情抽屉样式 */
.drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.drawer-head-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-1);
  word-break: break-word;
}

.drawer-nav-btns {
  display: inline-flex;
  gap: 6px;
}

.nav-step-btn {
  border: 1px solid var(--border);
  background: var(--raised);
  color: var(--text-2);
  font-size: 12px;
  font-family: inherit;
  padding: 3px 9px;
  border-radius: 6px;
  cursor: pointer;

  &:hover:not(:disabled) {
    background: var(--hover);
    color: var(--text-1);
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}

.drawer-loading {
  padding: 48px 0;
  text-align: center;
}

.drawer-error {
  padding: 20px;
  color: var(--negative);
}

.detail-body {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.detail-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 12.5px;
  color: var(--text-3);
}

.source-link {
  margin-left: auto;
  color: var(--accent-ink);
  text-decoration: none;
  font-weight: 500;

  &:hover {
    text-decoration: underline;
  }
}

.detail-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.step-block {
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  background: var(--surface);
}

.step-label {
  font-family: var(--mono);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--text-3);
  margin-bottom: 10px;
}

.one-liner-quote {
  margin: 0 0 10px;
  padding: 10px 12px;
  border-left: 3px solid var(--accent);
  background: var(--raised);
  border-radius: 0 6px 6px 0;
  color: var(--text-1);
  font-size: 14px;
  font-weight: 500;
  line-height: 1.6;
}

.step-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: var(--text-1);
  font-size: 13.5px;
  line-height: 1.55;
}

.step-empty {
  margin: 0;
  font-size: 13px;
  color: var(--text-3);
}

.user-note-box {
  margin-top: 10px;
  padding: 9px 12px;
  border-radius: 6px;
  background: var(--raised);
  font-size: 13px;
  color: var(--text-2);
}

.raw-excerpt {
  margin-top: 10px;
  font-size: 13px;
  color: var(--text-2);

  summary {
    cursor: pointer;
    color: var(--accent-ink);
  }
}

.excerpt-text {
  margin: 8px 0 0;
  padding: 10px 12px;
  border-radius: 6px;
  background: var(--raised);
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 240px;
  overflow-y: auto;
  line-height: 1.6;
}

.pb-detail-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.pb-col {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pb-col-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-2);
}

.pb-item {
  padding: 8px 10px;
  border-radius: 7px;
  font-size: 13px;
  color: var(--text-1);
  line-height: 1.5;
  word-break: break-word;

  &.premise {
    border: 1px solid var(--control);
    background: var(--surface);
  }

  &.boundary {
    border: 1px dashed var(--control);
    background: var(--raised);
  }
}

.rel-mini-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rel-mini-row {
  width: 100%;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--raised);
  padding: 9px 11px;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
  display: flex;
  flex-direction: column;
  gap: 4px;

  &:hover {
    background: var(--hover);
  }

  &.is-static {
    cursor: default;

    &:hover {
      background: var(--raised);
    }
  }
}

.rel-type-pill {
  align-self: flex-start;
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;

  &.is-conflict {
    background: var(--warning-bg);
    color: var(--warning);
  }

  &.is-rel {
    background: var(--accent-soft);
    color: var(--accent-ink);
  }
}

.rel-peer-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--text-1);
}

.rel-peer-summary {
  font-size: 12.5px;
  color: var(--text-2);
}

.feynman-mini-box {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--rule);
}

.feynman-mini-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-1);
}

@media (max-width: 680px) {
  .search-input-wrap {
    min-width: 100%;
  }

  .toolbar-controls {
    width: 100%;
  }

  .ctrl-select {
    flex: 1;
    min-width: 110px;
  }

  .card-top {
    flex-direction: column;
    gap: 6px;
  }

  .pb-detail-grid {
    grid-template-columns: 1fr;
  }
}
</style>
