<template>
  <div v-if="open" class="cmd-backdrop" @click.self="requestClose">
    <div
      ref="dialogRef"
      class="cmd-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="快速搜索书签与命令"
      @keydown.tab="onTrapTab"
    >
      <div class="cmd-input-row">
        <SearchOutlined class="cmd-search-icon" />
        <input
          ref="inputRef"
          v-model="query"
          type="text"
          role="combobox"
          aria-label="搜索书签与命令"
          aria-expanded="true"
          aria-controls="cmd-listbox"
          :aria-activedescendant="activeOptionId"
          autocomplete="off"
          placeholder="搜索全部书签、切换页面或输入网址直达…"
          @keydown="onKeydown"
        />
        <span class="kbd">ESC</span>
      </div>
      <div id="cmd-listbox" ref="listRef" class="cmd-results" role="listbox">
        <template v-if="flatEntries.length > 0">
          <template v-for="group in groupedSections" :key="group.title">
            <div class="cmd-group-title">{{ group.title }}</div>
            <button
              v-for="entry in group.items"
              :id="`cmd-opt-${entry.flatIndex}`"
              :key="entry.key"
              type="button"
              role="option"
              :aria-selected="entry.flatIndex === selectedIndex"
              class="cmd-item"
              :class="{ active: entry.flatIndex === selectedIndex }"
              @mouseenter="selectedIndex = entry.flatIndex"
              @click="runEntry(entry)"
            >
              <Favicon v-if="entry.kind === 'bookmark'" :href="entry.href" :name="entry.title" :size="24" />
              <span v-else class="cmd-action-icon">{{ entry.badge }}</span>
              <div class="cmd-item-info">
                <div class="cmd-item-title">{{ entry.title }}</div>
                <div class="cmd-item-sub">{{ entry.subtitle }}</div>
              </div>
              <span v-if="entry.tag" class="cmd-tag">{{ entry.tag }}</span>
            </button>
          </template>
        </template>
        <div v-else class="cmd-empty">
          没有匹配的书签，按 Enter 可直接通过 Bing 搜索「{{ query.trim() }}」
        </div>
      </div>
      <div class="cmd-foot">
        <span>↑↓ 选择</span>
        <span>Enter 打开</span>
        <span>ESC 关闭</span>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, nextTick } from 'vue'
import { SearchOutlined } from '@ant-design/icons-vue'
import Favicon from './Favicon.vue'
import { store } from '../store'
import { categoryLabel, orderedCategories } from '../utils/categories'
import { toggleTheme } from '../composables/useTheme'
import { selectPaletteBookmarks } from '../utils/uiHelpers'

interface BookmarkEntry {
  key: string
  kind: 'bookmark'
  title: string
  subtitle: string
  href: string
  tag: string
  flatIndex: number
}

interface ActionEntry {
  key: string
  kind: 'action'
  badge: string
  title: string
  subtitle: string
  tag: string
  run: () => void
  flatIndex: number
}

type CmdEntry = BookmarkEntry | ActionEntry

function hostOf(href: string): string {
  try {
    return new URL(href).hostname.replace(/^www\./, '')
  } catch {
    return href
  }
}

export default defineComponent({
  name: 'CommandPalette',
  components: { SearchOutlined, Favicon },
  props: {
    open: { type: Boolean, default: false }
  },
  emits: ['close', 'open-settings'],
  data() {
    return {
      query: '',
      selectedIndex: 0,
      previousFocus: null as HTMLElement | null
    }
  },
  computed: {
    groupedSections(): { title: string; items: CmdEntry[] }[] {
      const q = this.query.trim().toLowerCase()
      const { groupTitle, items: bmMatches } = selectPaletteBookmarks(
        store.bookmarks,
        orderedCategories(store.bookmarks),
        categoryLabel,
        this.query
      )

      let cursor = 0
      const sections: { title: string; items: CmdEntry[] }[] = []

      if (bmMatches.length > 0) {
        const bmItems: BookmarkEntry[] = bmMatches.map((m) => ({
          key: `bm-${m.item.id}`,
          kind: 'bookmark',
          title: m.item.value,
          subtitle: hostOf(m.item.href),
          href: m.item.href,
          tag: m.catLabel,
          flatIndex: cursor++
        }))
        sections.push({ title: groupTitle, items: bmItems })
      }

      const rawActions: Omit<ActionEntry, 'flatIndex'>[] = [
        {
          key: 'nav-home',
          kind: 'action',
          badge: '导',
          title: '前往书签导航',
          subtitle: '查看并管理全部分类书签',
          tag: '页面',
          run: () => this.$router.push('/')
        },
        {
          key: 'nav-collect',
          kind: 'action',
          badge: '藏',
          title: '前往稍后读收藏',
          subtitle: '管理待读与已读文章列表',
          tag: '页面',
          run: () => this.$router.push('/collect')
        },
        {
          key: 'nav-worklog',
          kind: 'action',
          badge: '志',
          title: '前往工作日志',
          subtitle: '记录与勾选每日待办',
          tag: '页面',
          run: () => this.$router.push('/worklog')
        },
        {
          key: 'nav-ruminate',
          kind: 'action',
          badge: '刍',
          title: '前往知识反刍',
          subtitle: '检索知识卡、裁决冲突、费曼自测与投喂队列',
          tag: '页面',
          run: () => this.$router.push('/ruminate')
        },
        {
          key: 'nav-ruminate-review',
          kind: 'action',
          badge: '测',
          title: '知识反刍 · 费曼自测',
          subtitle: '间隔重复抽卡与遮罩自测',
          tag: '反刍',
          run: () => this.$router.push({ path: '/ruminate', query: { tab: 'review' } })
        },
        {
          key: 'nav-ruminate-conflicts',
          kind: 'action',
          badge: '辨',
          title: '知识反刍 · 冲突裁决',
          subtitle: '新旧卡片逐行对照与共存/替代裁决',
          tag: '反刍',
          run: () => this.$router.push({ path: '/ruminate', query: { tab: 'conflicts' } })
        },
        {
          key: 'nav-ruminate-queue',
          kind: 'action',
          badge: '喂',
          title: '知识反刍 · 投喂队列',
          subtitle: '提交文章/视频链接并查看 Mac 引擎处理状态',
          tag: '反刍',
          run: () => this.$router.push({ path: '/ruminate', query: { tab: 'queue' } })
        },
        {
          key: 'act-theme',
          kind: 'action',
          badge: '色',
          title: '切换浅色 / 深色主题',
          subtitle: '在素纸浅色与炭黑深色之间切换',
          tag: '命令',
          run: () => toggleTheme()
        },
        {
          key: 'act-settings',
          kind: 'action',
          badge: '设',
          title: '打开偏好设置',
          subtitle: '配置默认搜索引擎、视图密度与壁纸模式',
          tag: '命令',
          run: () => this.$emit('open-settings')
        }
      ]

      const matchedActions: ActionEntry[] = rawActions
        .filter((act) => !q || act.title.toLowerCase().includes(q) || act.subtitle.toLowerCase().includes(q))
        .map((act) => ({ ...act, flatIndex: cursor++ }))

      if (matchedActions.length > 0) {
        sections.push({ title: '快捷命令', items: matchedActions })
      }

      return sections
    },
    flatEntries(): CmdEntry[] {
      return this.groupedSections.flatMap((s) => s.items)
    },
    activeOptionId(): string | undefined {
      return this.flatEntries.length > 0 ? `cmd-opt-${this.selectedIndex}` : undefined
    }
  },
  watch: {
    open(val: boolean) {
      if (val) {
        this.previousFocus = document.activeElement as HTMLElement | null
        this.query = ''
        this.selectedIndex = 0
        nextTick(() => {
          ;(this.$refs.inputRef as HTMLInputElement | undefined)?.focus()
        })
      } else {
        const prev = this.previousFocus
        this.previousFocus = null
        nextTick(() => {
          prev?.focus?.()
        })
      }
    },
    query() {
      this.selectedIndex = 0
    },
    selectedIndex() {
      // 键盘上下选择时确保当前激活项始终滚入可视区（UI-08）
      nextTick(() => {
        const listEl = this.$refs.listRef as HTMLElement | undefined
        const activeEl = listEl?.querySelector<HTMLElement>('.cmd-item.active')
        activeEl?.scrollIntoView({ block: 'nearest' })
      })
    }
  },
  methods: {
    requestClose() {
      this.$emit('close')
    },
    onTrapTab(e: KeyboardEvent) {
      const dialog = this.$refs.dialogRef as HTMLElement | undefined
      if (!dialog) return
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>('input, button:not([disabled]), [tabindex]:not([tabindex="-1"])')
      )
      if (focusables.length === 0) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    },
    onKeydown(e: KeyboardEvent) {
      if (e.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        this.requestClose()
        return
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        if (this.flatEntries.length > 0) {
          this.selectedIndex = (this.selectedIndex + 1) % this.flatEntries.length
        }
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        if (this.flatEntries.length > 0) {
          this.selectedIndex = (this.selectedIndex - 1 + this.flatEntries.length) % this.flatEntries.length
        }
        return
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        if (this.flatEntries[this.selectedIndex]) {
          this.runEntry(this.flatEntries[this.selectedIndex])
          return
        }
        const q = this.query.trim()
        if (!q) return
        if (/^(https?:\/\/)?[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/i.test(q)) {
          const url = /^https?:\/\//i.test(q) ? q : `https://${q}`
          window.open(url, '_blank', 'noopener,noreferrer')
        } else {
          window.open(`https://cn.bing.com/search?q=${encodeURIComponent(q)}`, '_blank', 'noopener,noreferrer')
        }
        this.requestClose()
      }
    },
    runEntry(entry: CmdEntry) {
      if (entry.kind === 'bookmark') {
        if (/^https?:\/\//i.test(entry.href)) {
          window.open(entry.href, '_blank', 'noopener,noreferrer')
        }
      } else {
        entry.run()
      }
      this.requestClose()
    }
  }
})
</script>

<style lang="scss" scoped>
.cmd-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.44);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 10vh;
  z-index: 1000;
}

.cmd-dialog {
  width: min(560px, 92vw);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: 0 20px 48px rgba(0, 0, 0, 0.22);
  overflow: hidden;
}

.cmd-input-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);

  .cmd-search-icon {
    font-size: 15px;
    color: var(--text-3);
  }

  input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: transparent;
    color: var(--text-1);
    font-size: 15px;
    font-family: inherit;

    &::placeholder {
      color: var(--text-3);
    }
  }
}

.kbd {
  font-family: var(--mono);
  font-size: 11px;
  color: var(--text-3);
  background: var(--raised);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 1px 6px;
}

.cmd-results {
  max-height: 380px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 6px;
}

.cmd-group-title {
  padding: 6px 10px 4px;
  font-size: 12px;
  font-weight: 500;
  color: var(--text-3);
}

.cmd-item {
  width: 100%;
  border: none;
  background: transparent;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 8px;
  color: var(--text-1);
  text-align: left;
  cursor: pointer;
  font-family: inherit;

  &.active,
  &:hover {
    background: var(--hover);
  }
}

.cmd-action-icon {
  width: 24px;
  height: 24px;
  border-radius: 6px;
  background: var(--accent-soft);
  color: var(--accent-ink);
  font-size: 12px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.cmd-item-info {
  flex: 1;
  min-width: 0;
}

.cmd-item-title {
  font-size: 14px;
  font-weight: 500;
  color: var(--text-1);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.cmd-item-sub {
  font-size: 12px;
  color: var(--text-3);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.cmd-tag {
  font-size: 12px;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--raised);
  border: 1px solid var(--border);
  color: var(--text-2);
  white-space: nowrap;
}

.cmd-empty {
  padding: 24px 16px;
  text-align: center;
  color: var(--text-3);
  font-size: 13px;
}

.cmd-foot {
  display: flex;
  gap: 14px;
  padding: 8px 16px;
  border-top: 1px solid var(--rule);
  background: var(--raised);
  font-size: 12px;
  color: var(--text-3);
}
</style>
