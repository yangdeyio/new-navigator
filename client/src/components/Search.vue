<template>
  <div class="omnibar">
    <button
      type="button"
      class="omnibar-mode"
      :class="{ web: currentMode.web }"
      title="点击切换站内筛选或外部搜索引擎"
      @click="cycleMode"
    >
      {{ currentMode.label }}
    </button>
    <input
      ref="inputRef"
      :value="modelValue"
      type="text"
      :placeholder="currentMode.placeholder"
      :aria-label="currentMode.label"
      @input="onInput"
      @keydown.enter="onEnter"
    />
    <button
      v-if="modelValue"
      type="button"
      class="clear-btn"
      aria-label="清空搜索"
      @click="$emit('update:modelValue', '')"
    >
      ×
    </button>
    <button
      v-if="currentMode.web"
      type="button"
      class="go-btn"
      aria-label="执行搜索"
      @click="runSearch"
    >
      <SearchOutlined />
    </button>
    <button
      v-else
      type="button"
      class="kbd-btn"
      title="打开全局命令面板 (⌘K / Ctrl+K)"
      @click="$emit('open-cmd')"
    >
      ⌘K
    </button>
  </div>
</template>

<script lang="ts">
import { defineComponent } from 'vue'
import { SearchOutlined } from '@ant-design/icons-vue'
import { prefs, type SearchModeKey } from '../composables/usePrefs'

interface ModeDef {
  key: SearchModeKey
  label: string
  placeholder: string
  web: boolean
  url?: (q: string) => string
}

const MODES: ModeDef[] = [
  {
    key: 'local',
    label: '站内书签',
    placeholder: '搜索全部书签，或输入网址回车直达…',
    web: false
  },
  {
    key: 'bing',
    label: 'Bing',
    placeholder: '使用 Bing 搜索全网…',
    web: true,
    url: (q) => `https://cn.bing.com/search?q=${q}`
  },
  {
    key: 'baidu',
    label: '百度',
    placeholder: '使用百度搜索全网…',
    web: true,
    url: (q) => `https://www.baidu.com/s?wd=${q}`
  },
  {
    key: 'google',
    label: 'Google',
    placeholder: '使用 Google 搜索全网…',
    web: true,
    url: (q) => `https://www.google.com/search?q=${q}`
  },
  {
    key: 'github',
    label: 'GitHub',
    placeholder: '搜索 GitHub 仓库与代码…',
    web: true,
    url: (q) => `https://github.com/search?q=${q}`
  }
]

export default defineComponent({
  name: 'Search',
  components: { SearchOutlined },
  props: {
    modelValue: { type: String, default: '' }
  },
  emits: ['update:modelValue', 'mode-change', 'open-cmd'],
  data() {
    const initialIdx = Math.max(
      0,
      MODES.findIndex((m) => m.key === prefs.defaultSearchMode)
    )
    return {
      modeIdx: initialIdx
    }
  },
  computed: {
    currentMode(): ModeDef {
      return MODES[this.modeIdx] || MODES[0]
    }
  },
  watch: {
    'currentMode.key': {
      immediate: true,
      handler(key: SearchModeKey) {
        this.$emit('mode-change', key)
      }
    }
  },
  mounted() {
    window.addEventListener('keydown', this.onSlashFocus)
  },
  beforeUnmount() {
    window.removeEventListener('keydown', this.onSlashFocus)
  },
  methods: {
    onSlashFocus(e: KeyboardEvent) {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      const tag = (document.activeElement as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      e.preventDefault()
      ;(this.$refs.inputRef as HTMLInputElement | undefined)?.focus()
    },
    cycleMode() {
      this.modeIdx = (this.modeIdx + 1) % MODES.length
    },
    onInput(e: Event) {
      this.$emit('update:modelValue', (e.target as HTMLInputElement).value)
    },
    onEnter(e: KeyboardEvent) {
      // 防止中文拼音输入法选词回车时误提交
      if (e.isComposing) return
      this.runSearch()
    },
    runSearch() {
      const q = this.modelValue.trim()
      if (!q) return
      if (/^(https?:\/\/)?[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/i.test(q)) {
        const target = /^https?:\/\//i.test(q) ? q : `https://${q}`
        window.open(target, '_blank', 'noopener,noreferrer')
        return
      }
      if (this.currentMode.web && this.currentMode.url) {
        window.open(this.currentMode.url(encodeURIComponent(q)), '_blank', 'noopener,noreferrer')
      }
    }
  }
})
</script>

<style lang="scss" scoped>
.omnibar {
  flex: 1;
  min-width: 0;
  max-width: 620px;
  height: 38px;
  background: var(--raised);
  border: 1px solid var(--border);
  border-radius: var(--radius-ctrl);
  display: flex;
  align-items: center;
  padding: 0 8px 0 10px;
  gap: 8px;
  transition: border-color 0.14s, background 0.14s;

  &:focus-within {
    border-color: var(--accent);
    background: var(--surface);
  }

  input {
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
}

.omnibar-mode {
  height: 24px;
  padding: 0 8px;
  border-radius: 5px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-1);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;

  &.web {
    color: var(--accent-ink);
    border-color: var(--accent);
    background: var(--accent-soft);
  }
}

.clear-btn {
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-3);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  flex-shrink: 0;

  &:hover {
    color: var(--text-1);
    background: var(--hover);
  }
}

.go-btn {
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 6px;
  background: var(--primary);
  color: var(--primary-ink);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
}

.kbd-btn {
  font-family: var(--mono);
  font-size: 11px;
  color: var(--text-3);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 2px 6px;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;

  &:hover {
    color: var(--text-1);
    border-color: var(--control);
  }
}

@media (max-width: 768px) {
  .kbd-btn {
    display: none;
  }
}
</style>
