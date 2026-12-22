<template>
  <span class="web-icon-wrap" :style="wrapStyle">
    <img
      v-if="icon && !failed"
      :src="icon"
      :alt="name || host"
      class="web-icon"
      :class="{ visible: loaded }"
      loading="lazy"
      referrerpolicy="no-referrer"
      @load="onLoad"
      @error="onError"
    />
    <span
      v-if="!loaded"
      class="web-icon-fallback"
      :style="{ fontSize: `${Math.max(11, Math.round(size * 0.44))}px` }"
    >
      {{ letter }}
    </span>
  </span>
</template>
<script lang="ts">
import { defineComponent } from 'vue'
import { firstLetter } from '../utils/format'

const LOAD_TIMEOUT_MS = 2800

export default defineComponent({
  name: 'Favicon',
  props: {
    href: {
      type: String,
      default: ''
    },
    size: {
      type: Number,
      default: 28
    },
    name: {
      type: String,
      default: ''
    }
  },
  data() {
    return {
      host: '',
      icon: '',
      loaded: false,
      failed: false,
      timer: null as ReturnType<typeof setTimeout> | null
    }
  },
  computed: {
    letter(): string {
      return firstLetter(this.name || this.host || this.href)
    },
    wrapStyle(): Record<string, string> {
      return {
        width: `${this.size}px`,
        height: `${this.size}px`
      }
    }
  },
  watch: {
    // 编辑书签网址后同步刷新图标，修复原 created() 一次性初始化导致的旧图标残留
    href: {
      immediate: true,
      handler() {
        this.initIcon()
      }
    }
  },
  beforeUnmount() {
    this.clearTimer()
  },
  methods: {
    clearTimer() {
      if (this.timer) {
        clearTimeout(this.timer)
        this.timer = null
      }
    },
    initIcon() {
      this.clearTimer()
      this.loaded = false
      this.failed = false
      this.host = ''
      this.icon = ''
      try {
        const { hostname, protocol } = new URL(this.href)
        if (protocol !== 'http:' && protocol !== 'https:') {
          this.failed = true
          return
        }
        this.host = hostname
        this.icon = `https://${hostname}/favicon.ico`
        // 超时后放弃加载，避免不可达站点长时间挂起或卡在空白态
        this.timer = setTimeout(() => {
          if (!this.loaded) this.failed = true
        }, LOAD_TIMEOUT_MS)
      } catch {
        this.failed = true
      }
    },
    onLoad() {
      this.clearTimer()
      this.loaded = true
      this.failed = false
    },
    onError() {
      this.clearTimer()
      this.failed = true
    }
  }
})
</script>
<style lang="scss" scoped>
.web-icon-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border-radius: 7px;
  overflow: hidden;
  background: var(--raised);
  border: 1px solid var(--border);
  box-sizing: border-box;
}

.web-icon {
  width: 68%;
  height: 68%;
  object-fit: contain;
  display: block;
  opacity: 0;
  transition: opacity 0.15s ease;

  &.visible {
    opacity: 1;
  }
}

.web-icon-fallback {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 600;
  color: var(--text-1);
  line-height: 1;
  user-select: none;
}
</style>
