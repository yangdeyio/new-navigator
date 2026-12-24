<template>
  <div class="kr-conflicts">
    <div class="filter-bar">
      <div class="seg-tabs" role="tablist" aria-label="冲突裁决筛选">
        <button
          v-for="tab in filterTabs"
          :key="tab.key"
          type="button"
          role="tab"
          :aria-selected="verdictFilter === tab.key"
          class="seg-btn"
          :class="{ active: verdictFilter === tab.key }"
          @click="setFilter(tab.key)"
        >
          {{ tab.label }}
        </button>
      </div>
      <div class="sub-toggle">
        <button
          type="button"
          class="seg-btn"
          :class="{ active: viewMode === 'conflicts' }"
          @click="viewMode = 'conflicts'"
        >
          冲突裁决 ({{ stats.total_conflicts }})
        </button>
        <button
          type="button"
          class="seg-btn"
          :class="{ active: viewMode === 'relations' }"
          @click="viewMode = 'relations'"
        >
          互补与迁移 ({{ stats.total_relations }})
        </button>
      </div>
    </div>

    <div v-if="loading" class="state-box app-panel">
      <a-spin />
    </div>

    <div v-else-if="loadError" class="state-box app-panel" role="alert">
      <p>冲突与关联数据加载失败。</p>
      <a-button type="primary" @click="fetchData">重试</a-button>
    </div>

    <!-- 冲突裁决视图 -->
    <template v-else-if="viewMode === 'conflicts'">
      <div v-if="conflicts.length === 0" class="state-box app-panel">
        <p>当前筛选下没有需要处理的观点冲突。</p>
      </div>

      <div v-else class="conflict-list">
        <article v-for="item in conflicts" :key="item.relation_key" class="conflict-card app-panel">
          <!-- 冲突带 -->
          <div class="conflict-band" :class="`verdict-${item.verdict}`">
            <div class="band-top">
              <div class="band-badges">
                <span class="conflict-type-pill">{{ conflictTypeLabel(item.conflict_type) }}</span>
                <span class="verdict-pill" :class="`v-${item.verdict}`">
                  {{ verdictLabel(item.verdict) }}
                </span>
              </div>
              <span class="band-time num">{{ relativeTime(item.created_at) }}</span>
            </div>
            <p v-if="item.summary" class="band-summary">{{ item.summary }}</p>
            <ul v-if="item.reasons.length > 0" class="band-reasons">
              <li v-for="(r, idx) in item.reasons" :key="idx">{{ r }}</li>
            </ul>
            <div v-if="item.reconciliation" class="band-reconcile">
              <strong>调和思路：</strong>{{ item.reconciliation }}
            </div>
          </div>

          <!-- 旧卡 vs 新卡逐行对比 -->
          <div class="compare-table" role="region" aria-label="旧卡与新卡逐行对比">
            <div class="cmp-row cmp-head">
              <div class="cmp-label">对比维度</div>
              <div class="cmp-cell">
                <span class="side-tag old">旧卡 / 来源</span>
                <button
                  type="button"
                  class="card-link-btn"
                  @click="$emit('open-card', item.source_card.id)"
                >
                  {{ item.source_card.title }}
                </button>
              </div>
              <div class="cmp-cell">
                <span class="side-tag new">新卡 / 参照</span>
                <button
                  v-if="item.target_card"
                  type="button"
                  class="card-link-btn"
                  @click="$emit('open-card', item.target_card.id)"
                >
                  {{ item.target_card.title }}
                </button>
                <span v-else class="muted">—</span>
              </div>
            </div>

            <div class="cmp-row">
              <div class="cmp-label">一句话机制</div>
              <div class="cmp-cell">{{ item.source_card.one_liner || '—' }}</div>
              <div class="cmp-cell">{{ item.target_card?.one_liner || '—' }}</div>
            </div>

            <div class="cmp-row">
              <div class="cmp-label">隐含前提</div>
              <div class="cmp-cell">
                <div v-if="item.source_card.implicit_assumptions.length === 0" class="muted">—</div>
                <span
                  v-for="(a, idx) in item.source_card.implicit_assumptions"
                  :key="idx"
                  class="cmp-tag premise"
                >
                  {{ a }}
                </span>
              </div>
              <div class="cmp-cell">
                <div v-if="!item.target_card || item.target_card.implicit_assumptions.length === 0" class="muted">
                  —
                </div>
                <span
                  v-for="(a, idx) in item.target_card?.implicit_assumptions || []"
                  :key="idx"
                  class="cmp-tag premise"
                >
                  {{ a }}
                </span>
              </div>
            </div>

            <div class="cmp-row">
              <div class="cmp-label">适用边界</div>
              <div class="cmp-cell">
                <div v-if="item.source_card.boundaries.length === 0" class="muted">—</div>
                <span
                  v-for="(b, idx) in item.source_card.boundaries"
                  :key="idx"
                  class="cmp-tag boundary"
                >
                  {{ b }}
                </span>
              </div>
              <div class="cmp-cell">
                <div v-if="!item.target_card || item.target_card.boundaries.length === 0" class="muted">—</div>
                <span
                  v-for="(b, idx) in item.target_card?.boundaries || []"
                  :key="idx"
                  class="cmp-tag boundary"
                >
                  {{ b }}
                </span>
              </div>
            </div>
          </div>

          <!-- 底部 3 档裁决按钮（可撤销回 pending） -->
          <div class="verdict-bar">
            <span class="verdict-hint">
              {{
                item.verdict_updated_at
                  ? `上次裁决：${relativeTime(item.verdict_updated_at)}`
                  : '尚未裁决，请选择以下结论'
              }}
            </span>
            <div class="verdict-actions">
              <button
                type="button"
                class="verdict-btn"
                :class="{ active: item.verdict === 'coexist' }"
                :disabled="savingKey === item.relation_key"
                @click="submitVerdict(item, 'coexist')"
              >
                条件共存
              </button>
              <button
                type="button"
                class="verdict-btn"
                :class="{ active: item.verdict === 'supersede' }"
                :disabled="savingKey === item.relation_key"
                @click="submitVerdict(item, 'supersede')"
              >
                新卡替代旧卡
              </button>
              <button
                type="button"
                class="verdict-btn ghost"
                :class="{ active: item.verdict === 'pending' }"
                :disabled="savingKey === item.relation_key"
                @click="submitVerdict(item, 'pending')"
              >
                待裁决 / 撤销
              </button>
            </div>
          </div>
        </article>
      </div>
    </template>

    <!-- 互补与跨域迁移关联列表 -->
    <template v-else>
      <div v-if="relations.length === 0" class="state-box app-panel">
        <p>暂无知识互补或跨域迁移关联。</p>
      </div>
      <div v-else class="relation-list">
        <article v-for="rel in relations" :key="rel.relation_key" class="relation-card app-panel">
          <div class="rel-head">
            <span class="rel-badge" :class="rel.relation_type === 'transfer' ? 'transfer' : 'comp'">
              {{ rel.relation_type === 'transfer' ? '跨域迁移' : '知识互补' }}
            </span>
            <span v-if="rel.transfer_domain && rel.target_card" class="rel-domain">
              → {{ rel.transfer_domain }}
            </span>
            <span class="band-time num">{{ relativeTime(rel.created_at) }}</span>
          </div>
          <div class="rel-cards-pair">
            <button type="button" class="card-link-btn" @click="$emit('open-card', rel.source_card.id)">
              {{ rel.source_card.title }}
            </button>
            <template v-if="rel.target_card">
              <span class="pair-arrow">⇄</span>
              <button type="button" class="card-link-btn" @click="$emit('open-card', rel.target_card.id)">
                {{ rel.target_card.title }}
              </button>
            </template>
            <template v-else-if="rel.transfer_domain">
              <span class="pair-arrow">→</span>
              <span class="rel-domain-target">{{ rel.transfer_domain }}</span>
            </template>
          </div>
          <p v-if="rel.summary" class="rel-summary">{{ rel.summary }}</p>
          <div v-if="rel.transfer_action" class="rel-action-box">
            <strong>迁移行动建议：</strong>{{ rel.transfer_action }}
          </div>
        </article>
      </div>
    </template>
  </div>
</template>

<script lang="ts">
import { defineComponent } from 'vue'
import axios from 'axios'
import { message } from 'ant-design-vue'
import { relativeTime } from '../../utils/format'
import { getApiError } from '../../utils/api'
import { conflictTypeLabel, verdictLabel } from '../../utils/krClient'
import type { KrConflictPair, KrConflictsResponse, KrVerdict } from '../../types'

type VerdictFilter = 'all' | KrVerdict

export default defineComponent({
  name: 'KrConflictsView',
  emits: ['open-card', 'updated'],
  data() {
    return {
      viewMode: 'conflicts' as 'conflicts' | 'relations',
      verdictFilter: 'all' as VerdictFilter,
      conflicts: [] as KrConflictPair[],
      relations: [] as KrConflictPair[],
      stats: {
        total_conflicts: 0,
        pending: 0,
        coexist: 0,
        supersede: 0,
        total_relations: 0
      },
      loading: false,
      loadError: false,
      savingKey: ''
    }
  },
  computed: {
    filterTabs(): { key: VerdictFilter; label: string }[] {
      return [
        { key: 'all', label: `全部 (${this.stats.total_conflicts})` },
        { key: 'pending', label: `待裁决 (${this.stats.pending})` },
        { key: 'coexist', label: `共存 (${this.stats.coexist})` },
        { key: 'supersede', label: `替代 (${this.stats.supersede})` }
      ]
    }
  },
  mounted() {
    void this.fetchData()
  },
  methods: {
    relativeTime,
    conflictTypeLabel,
    verdictLabel,
    setFilter(key: VerdictFilter) {
      this.verdictFilter = key
      this.viewMode = 'conflicts'
      void this.fetchData()
    },
    async fetchData() {
      this.loading = true
      this.loadError = false
      try {
        const params: Record<string, string> = {}
        if (this.verdictFilter !== 'all') params.verdict = this.verdictFilter
        const { data } = await axios.get<KrConflictsResponse>('/api/kr/conflicts', { params })
        this.conflicts = data.conflicts || []
        this.relations = data.relations || []
        this.stats = data.stats
      } catch {
        this.loadError = true
      } finally {
        this.loading = false
      }
    },
    async submitVerdict(item: KrConflictPair, verdict: KrVerdict) {
      if (item.verdict === verdict) return
      this.savingKey = item.relation_key
      try {
        const { data } = await axios.post<{
          ok: boolean
          relation: { relation_key: string; verdict: KrVerdict; verdict_updated_at: string }
        }>('/api/kr/verdict', {
          relation_key: item.relation_key,
          verdict
        })
        item.verdict = data.relation.verdict
        item.verdict_updated_at = data.relation.verdict_updated_at
        message.success(`已标记为「${verdictLabel(verdict)}」`)
        await this.fetchData()
        this.$emit('updated')
      } catch (e) {
        message.error(getApiError(e, '更新裁决失败'))
      } finally {
        this.savingKey = ''
      }
    }
  }
})
</script>

<style lang="scss" scoped>
.kr-conflicts {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.filter-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.seg-tabs,
.sub-toggle {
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

.state-box {
  padding: 36px 20px;
  text-align: center;
  color: var(--text-2);

  p {
    margin: 0 0 12px;
  }
}

.conflict-list,
.relation-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.conflict-card {
  overflow: hidden;
}

.conflict-band {
  padding: 14px 16px;
  border-bottom: 1px solid var(--border);
  background: var(--raised);

  &.verdict-pending {
    border-left: 3px solid var(--warning);
  }

  &.verdict-coexist {
    border-left: 3px solid var(--accent);
  }

  &.verdict-supersede {
    border-left: 3px solid var(--positive);
  }
}

.band-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  flex-wrap: wrap;
}

.band-badges {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.conflict-type-pill {
  padding: 2px 8px;
  border-radius: 4px;
  background: var(--surface);
  border: 1px solid var(--border);
  color: var(--text-1);
  font-size: 12px;
  font-weight: 600;
}

.verdict-pill {
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 11.5px;
  font-weight: 600;

  &.v-pending {
    background: var(--warning-bg);
    color: var(--warning);
  }

  &.v-coexist {
    background: var(--accent-soft);
    color: var(--accent-ink);
  }

  &.v-supersede {
    background: var(--positive-bg);
    color: var(--positive);
  }
}

.band-time {
  font-size: 12px;
  color: var(--text-3);
}

.band-summary {
  margin: 0 0 6px;
  font-size: 14px;
  font-weight: 500;
  color: var(--text-1);
  line-height: 1.55;
}

.band-reasons {
  margin: 0 0 8px;
  padding-left: 18px;
  color: var(--text-2);
  font-size: 13px;
}

.band-reconcile {
  font-size: 13px;
  color: var(--text-2);
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--surface);
  border: 1px solid var(--border);
}

.compare-table {
  display: flex;
  flex-direction: column;
}

.cmp-row {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr) minmax(0, 1fr);
  border-bottom: 1px solid var(--rule);

  &:last-child {
    border-bottom: none;
  }

  &.cmp-head {
    background: var(--surface);
  }
}

.cmp-label {
  padding: 12px 12px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-3);
  border-right: 1px solid var(--rule);
  background: var(--raised);
}

.cmp-cell {
  padding: 12px 14px;
  font-size: 13px;
  color: var(--text-1);
  line-height: 1.55;
  word-break: break-word;
  display: flex;
  flex-direction: column;
  gap: 6px;

  & + .cmp-cell {
    border-left: 1px solid var(--rule);
  }
}

.side-tag {
  align-self: flex-start;
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;

  &.old {
    background: var(--raised);
    color: var(--text-2);
  }

  &.new {
    background: var(--accent-soft);
    color: var(--accent-ink);
  }
}

.card-link-btn {
  border: none;
  background: transparent;
  padding: 0;
  color: var(--text-1);
  font-size: 14px;
  font-weight: 600;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  word-break: break-word;

  &:hover {
    color: var(--accent-ink);
    text-decoration: underline;
  }
}

.cmp-tag {
  padding: 4px 8px;
  border-radius: 6px;
  font-size: 12.5px;
  color: var(--text-2);

  &.premise {
    border: 1px solid var(--control);
    background: var(--surface);
  }

  &.boundary {
    border: 1px dashed var(--control);
    background: var(--raised);
  }
}

.muted {
  color: var(--text-3);
}

.verdict-bar {
  padding: 12px 16px;
  border-top: 1px solid var(--border);
  background: var(--raised);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.verdict-hint {
  font-size: 12px;
  color: var(--text-3);
}

.verdict-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.verdict-btn {
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-ctrl);
  background: var(--surface);
  color: var(--text-1);
  font-size: 13px;
  font-family: inherit;
  cursor: pointer;

  &:hover:not(:disabled) {
    border-color: var(--accent);
    color: var(--accent-ink);
  }

  &.active {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-ink);
    font-weight: 600;
  }

  &.ghost.active {
    background: var(--warning-bg);
    border-color: var(--warning);
    color: var(--warning);
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
}

.relation-card {
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rel-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.rel-badge {
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 11.5px;
  font-weight: 600;

  &.comp {
    background: var(--accent-soft);
    color: var(--accent-ink);
  }

  &.transfer {
    background: var(--positive-bg);
    color: var(--positive);
  }
}

.rel-domain {
  font-size: 12.5px;
  color: var(--text-2);
  font-weight: 500;
}

.rel-domain-target {
  padding: 2px 8px;
  border-radius: 6px;
  background: var(--positive-bg);
  color: var(--positive);
  font-size: 13px;
  font-weight: 600;
}

.rel-cards-pair {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.pair-arrow {
  color: var(--text-3);
}

.rel-summary {
  margin: 0;
  font-size: 13.5px;
  color: var(--text-2);
  line-height: 1.55;
}

.rel-action-box {
  padding: 9px 12px;
  border-radius: 6px;
  background: var(--raised);
  font-size: 13px;
  color: var(--text-1);
}

@media (max-width: 680px) {
  .cmp-row {
    grid-template-columns: 1fr;
  }

  .cmp-label {
    border-right: none;
    border-bottom: 1px solid var(--rule);
    padding: 8px 12px;
  }

  .cmp-cell + .cmp-cell {
    border-left: none;
    border-top: 1px dashed var(--rule);
  }

  .verdict-actions {
    width: 100%;
  }

  .verdict-btn {
    flex: 1;
    min-height: 36px;
  }
}
</style>
