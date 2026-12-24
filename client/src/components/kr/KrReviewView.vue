<template>
  <div class="kr-review">
    <div class="review-toolbar">
      <div class="seg-tabs" role="tablist" aria-label="费曼复习筛选">
        <button
          type="button"
          role="tab"
          :aria-selected="filterMode === 'due'"
          class="seg-btn"
          :class="{ active: filterMode === 'due' }"
          @click="setFilterMode('due')"
        >
          待复习 ({{ stats.due }})
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="filterMode === 'missed'"
          class="seg-btn"
          :class="{ active: filterMode === 'missed' }"
          @click="setFilterMode('missed')"
        >
          仅看答偏 ({{ stats.missed }})
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="filterMode === 'all'"
          class="seg-btn"
          :class="{ active: filterMode === 'all' }"
          @click="setFilterMode('all')"
        >
          全部题库 ({{ stats.total }})
        </button>
      </div>
      <div v-if="items.length > 0" class="progress-text num">
        第 {{ currentIndex + 1 }} / {{ items.length }} 题
      </div>
    </div>

    <div v-if="loading" class="state-box app-panel">
      <a-spin />
    </div>

    <div v-else-if="loadError" class="state-box app-panel" role="alert">
      <p>费曼自测题库加载失败。</p>
      <a-button type="primary" @click="fetchCards">重试</a-button>
    </div>

    <div v-else-if="!currentCard" class="state-box app-panel">
      <p v-if="filterMode === 'due' && stats.total > 0">
        当前待复习的费曼题已全部完成！可以切换到「全部题库」继续巩固。
      </p>
      <p v-else-if="filterMode === 'missed'">目前没有「答偏」记录。</p>
      <p v-else>还没有费曼自测题，等 Mac 反刍引擎生成并同步知识卡后会自动出现。</p>
      <a-button v-if="filterMode !== 'all' && stats.total > 0" @click="setFilterMode('all')">
        查看全部题库
      </a-button>
    </div>

    <!-- 单题居中费曼自测卡 -->
    <div v-else class="quiz-stage">
      <article class="quiz-card app-panel">
        <div class="quiz-head">
          <button
            type="button"
            class="source-chip"
            @click="$emit('open-card', currentCard.card_id)"
          >
            {{ currentCard.card_title || currentCard.card_id }}
          </button>
          <div class="quiz-meta num">
            <span>已练 {{ currentCard.attempts }} 次</span>
            <span class="rating-pill" :class="`r-${currentCard.last_rating || 'none'}`">
              {{ feynmanRatingLabel(currentCard.last_rating) }}
            </span>
          </div>
        </div>

        <h2 class="quiz-question">{{ currentCard.question }}</h2>

        <!-- 可折叠本地暂存自写答案 -->
        <div class="draft-section">
          <button
            type="button"
            class="draft-toggle"
            :aria-expanded="draftOpen"
            @click="draftOpen = !draftOpen"
          >
            {{ draftOpen ? '▾ 收起我的草稿答案（本地暂存）' : '▸ 展开写下我的理解（本地暂存）' }}
          </button>
          <div v-if="draftOpen" class="draft-editor">
            <textarea
              v-model="draftText"
              class="draft-textarea"
              rows="4"
              aria-label="自写答案草稿"
              placeholder="先用自己的话讲一遍机制与边界，再展开参考答案核对…"
              @input="persistDraft"
            />
          </div>
        </div>

        <!-- 严格遮罩：展开前 DOM 中严禁渲染参考答案与判分要点（绝不使用 CSS blur） -->
        <div v-if="!revealed" class="mask-panel">
          <p class="mask-tip">先在脑中或上方草稿里完整复述，再揭晓参考答案。</p>
          <a-button type="primary" size="large" @click="revealAnswer">
            展开参考答案 <span class="btn-kbd">Space</span>
          </a-button>
        </div>

        <div v-else class="answer-panel">
          <div class="answer-label">参考答案</div>
          <div class="answer-content">{{ currentCard.reference_answer || '（该题未提供参考答案）' }}</div>

          <div v-if="currentCard.rubric.length > 0" class="rubric-box">
            <div class="rubric-head">
              <span>判分要点自检</span>
              <span class="num">{{ checkedRubricCount }} / {{ currentCard.rubric.length }}</span>
            </div>
            <label
              v-for="(point, idx) in currentCard.rubric"
              :key="idx"
              class="rubric-row"
            >
              <input
                type="checkbox"
                :checked="Boolean(checkedRubric[idx])"
                @change="toggleRubric(idx)"
              />
              <span>{{ point }}</span>
            </label>
          </div>
        </div>

        <!-- 底部 3 档自评按钮（展开前禁用） -->
        <div class="rate-bar">
          <button
            type="button"
            class="rate-btn mastered"
            :disabled="!revealed || rating"
            @click="submitRating('mastered')"
          >
            <span class="rate-title">已掌握</span>
            <span class="rate-sub">+7 天 · 按 1</span>
          </button>
          <button
            type="button"
            class="rate-btn fuzzy"
            :disabled="!revealed || rating"
            @click="submitRating('fuzzy')"
          >
            <span class="rate-title">有点模糊</span>
            <span class="rate-sub">+2 天 · 按 2</span>
          </button>
          <button
            type="button"
            class="rate-btn missed"
            :disabled="!revealed || rating"
            @click="submitRating('missed')"
          >
            <span class="rate-title">答偏了</span>
            <span class="rate-sub">立即复习 · 按 3</span>
          </button>
        </div>

        <div class="quiz-foot">
          <span>快捷键：Space 展开答案 · 1 掌握 · 2 模糊 · 3 答偏</span>
          <div class="skip-btns">
            <button
              type="button"
              class="skip-btn"
              :disabled="items.length <= 1"
              @click="stepCard(-1)"
            >
              上一题
            </button>
            <button
              type="button"
              class="skip-btn"
              :disabled="items.length <= 1"
              @click="stepCard(1)"
            >
              跳过此题
            </button>
          </div>
        </div>
      </article>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent } from 'vue'
import axios from 'axios'
import { message } from 'ant-design-vue'
import { store } from '../../store'
import { getApiError } from '../../utils/api'
import { feynmanRatingLabel } from '../../utils/krClient'
import type { KrFeynmanRating, KrReviewCard, KrReviewStats } from '../../types'

type ReviewFilter = 'due' | 'missed' | 'all'

function draftStorageKey(userId: number | string | undefined, quizId: string): string {
  return `kr-feynman-draft:${userId ?? 'anon'}:${quizId}`
}

export default defineComponent({
  name: 'KrReviewView',
  emits: ['open-card', 'updated'],
  data() {
    return {
      filterMode: 'due' as ReviewFilter,
      items: [] as KrReviewCard[],
      stats: { total: 0, due: 0, missed: 0, fuzzy: 0, mastered: 0 } as KrReviewStats,
      currentIndex: 0,
      revealed: false,
      draftOpen: false,
      draftText: '',
      checkedRubric: {} as Record<number, boolean>,
      loading: false,
      loadError: false,
      rating: false
    }
  },
  computed: {
    currentCard(): KrReviewCard | null {
      return this.items[this.currentIndex] || null
    },
    checkedRubricCount(): number {
      return Object.values(this.checkedRubric).filter(Boolean).length
    }
  },
  mounted() {
    void this.fetchCards()
    window.addEventListener('keydown', this.onKeydown)
  },
  beforeUnmount() {
    window.removeEventListener('keydown', this.onKeydown)
  },
  methods: {
    feynmanRatingLabel,
    setFilterMode(mode: ReviewFilter) {
      this.filterMode = mode
      void this.fetchCards()
    },
    resetCardUi() {
      this.revealed = false
      this.checkedRubric = {}
      this.loadDraft()
    },
    loadDraft() {
      if (!this.currentCard) {
        this.draftText = ''
        return
      }
      try {
        this.draftText =
          localStorage.getItem(draftStorageKey(store.user?.id, this.currentCard.quiz_id)) || ''
      } catch {
        this.draftText = ''
      }
    },
    persistDraft() {
      if (!this.currentCard) return
      const key = draftStorageKey(store.user?.id, this.currentCard.quiz_id)
      try {
        if (this.draftText) {
          localStorage.setItem(key, this.draftText)
        } else {
          localStorage.removeItem(key)
        }
      } catch {
        /* 忽略隐私模式存储限制 */
      }
    },
    revealAnswer() {
      this.revealed = true
    },
    toggleRubric(idx: number) {
      this.checkedRubric[idx] = !this.checkedRubric[idx]
    },
    stepCard(delta: number) {
      if (this.items.length <= 1) return
      this.currentIndex = (this.currentIndex + delta + this.items.length) % this.items.length
      this.resetCardUi()
    },
    onKeydown(e: KeyboardEvent) {
      if (!this.currentCard || this.loading || this.rating) return
      const target = e.target as HTMLElement | null
      const inInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (inInput || e.metaKey || e.ctrlKey || e.altKey) return

      if (e.code === 'Space') {
        if (!this.revealed) {
          e.preventDefault()
          this.revealAnswer()
        }
        return
      }
      if (!this.revealed) return
      if (e.key === '1') {
        e.preventDefault()
        void this.submitRating('mastered')
      } else if (e.key === '2') {
        e.preventDefault()
        void this.submitRating('fuzzy')
      } else if (e.key === '3') {
        e.preventDefault()
        void this.submitRating('missed')
      }
    },
    async fetchCards() {
      this.loading = true
      this.loadError = false
      try {
        const params: Record<string, string> = {}
        if (this.filterMode === 'due') params.due_only = '1'
        if (this.filterMode === 'missed') params.only_missed = '1'
        const { data } = await axios.get<{ items: KrReviewCard[]; stats: KrReviewStats }>(
          '/api/kr/review',
          { params }
        )
        this.items = data.items || []
        this.stats = data.stats
        this.currentIndex = 0
        this.resetCardUi()
      } catch {
        this.loadError = true
      } finally {
        this.loading = false
      }
    },
    async submitRating(rating: KrFeynmanRating) {
      if (!this.currentCard || !this.revealed || this.rating) return
      this.rating = true
      const ratedId = this.currentCard.quiz_id
      try {
        await axios.post(`/api/kr/review/${encodeURIComponent(ratedId)}/rate`, { rating })
        try {
          localStorage.removeItem(draftStorageKey(store.user?.id, ratedId))
        } catch {
          /* ignore */
        }
        const label =
          rating === 'mastered' ? '已掌握（7 天后再测）' : rating === 'fuzzy' ? '模糊（2 天后再测）' : '已记为答偏（稍后再练）'
        message.success(label)
        await this.fetchCards()
        this.$emit('updated')
      } catch (e) {
        message.error(getApiError(e, '提交自评失败'))
      } finally {
        this.rating = false
      }
    }
  }
})
</script>

<style lang="scss" scoped>
.kr-review {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.review-toolbar {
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

.progress-text {
  font-size: 13px;
  color: var(--text-3);
}

.state-box {
  padding: 38px 20px;
  text-align: center;
  color: var(--text-2);

  p {
    margin: 0 0 14px;
  }
}

.quiz-stage {
  display: flex;
  justify-content: center;
}

.quiz-card {
  width: 100%;
  max-width: 680px;
  padding: 22px 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  box-sizing: border-box;
}

.quiz-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.source-chip {
  max-width: 100%;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--raised);
  color: var(--accent-ink);
  font-size: 12.5px;
  font-family: inherit;
  padding: 3px 9px;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;

  &:hover {
    background: var(--accent-soft);
  }
}

.quiz-meta {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-3);
}

.rating-pill {
  padding: 1px 7px;
  border-radius: 4px;
  font-size: 11.5px;
  font-weight: 500;

  &.r-none {
    background: var(--raised);
    color: var(--text-3);
  }

  &.r-mastered {
    background: var(--positive-bg);
    color: var(--positive);
  }

  &.r-fuzzy {
    background: var(--warning-bg);
    color: var(--warning);
  }

  &.r-missed {
    background: var(--negative-bg);
    color: var(--negative);
  }
}

.quiz-question {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--text-1);
  line-height: 1.55;
  word-break: break-word;
}

.draft-section {
  border: 1px solid var(--border);
  border-radius: var(--radius-ctrl);
  background: var(--raised);
  overflow: hidden;
}

.draft-toggle {
  width: 100%;
  border: none;
  background: transparent;
  padding: 9px 12px;
  text-align: left;
  font-size: 13px;
  font-family: inherit;
  color: var(--text-2);
  cursor: pointer;

  &:hover {
    color: var(--text-1);
  }
}

.draft-editor {
  padding: 0 12px 12px;
}

.draft-textarea {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text-1);
  font-size: 13.5px;
  font-family: inherit;
  line-height: 1.55;
  padding: 9px 10px;
  resize: vertical;

  &:focus {
    outline: none;
    border-color: var(--accent);
  }
}

.mask-panel {
  padding: 28px 18px;
  border: 1px dashed var(--control);
  border-radius: var(--radius-card);
  background: var(--raised);
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.mask-tip {
  margin: 0;
  font-size: 13px;
  color: var(--text-2);
}

.btn-kbd {
  margin-left: 6px;
  font-family: var(--mono);
  font-size: 11px;
  opacity: 0.8;
}

.answer-panel {
  padding: 16px;
  border: 1px solid var(--border);
  border-left: 3px solid var(--accent);
  border-radius: var(--radius-card);
  background: var(--raised);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.answer-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--accent-ink);
  letter-spacing: 0.04em;
}

.answer-content {
  font-size: 14px;
  color: var(--text-1);
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}

.rubric-box {
  padding-top: 12px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rubric-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-2);
}

.rubric-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 13px;
  color: var(--text-1);
  cursor: pointer;
  line-height: 1.5;

  input[type='checkbox'] {
    margin-top: 3px;
    accent-color: var(--accent);
    flex-shrink: 0;
  }
}

.rate-bar {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.rate-btn {
  padding: 10px 10px;
  border-radius: var(--radius-ctrl);
  border: 1px solid var(--border);
  background: var(--surface);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  font-family: inherit;
  transition: background 0.14s, border-color 0.14s;

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  &.mastered:not(:disabled):hover {
    background: var(--positive-bg);
    border-color: var(--positive);
    color: var(--positive);
  }

  &.fuzzy:not(:disabled):hover {
    background: var(--warning-bg);
    border-color: var(--warning);
    color: var(--warning);
  }

  &.missed:not(:disabled):hover {
    background: var(--negative-bg);
    border-color: var(--negative);
    color: var(--negative);
  }
}

.rate-title {
  font-size: 14px;
  font-weight: 600;
  color: inherit;
}

.rate-sub {
  font-size: 11.5px;
  color: var(--text-3);
}

.quiz-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--text-3);
  padding-top: 8px;
  border-top: 1px solid var(--rule);
}

.skip-btns {
  display: inline-flex;
  gap: 8px;
}

.skip-btn {
  border: none;
  background: transparent;
  color: var(--text-2);
  font-size: 12.5px;
  font-family: inherit;
  cursor: pointer;
  padding: 2px 6px;

  &:hover:not(:disabled) {
    color: var(--text-1);
    text-decoration: underline;
  }

  &:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
}

@media (max-width: 680px) {
  .quiz-card {
    padding: 16px;
  }

  .quiz-question {
    font-size: 16px;
  }

  .rate-bar {
    grid-template-columns: 1fr;
  }
}
</style>
