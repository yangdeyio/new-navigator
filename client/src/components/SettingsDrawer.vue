<template>
  <a-drawer :open="open" title="偏好设置" placement="right" :width="drawerWidth" @close="$emit('close')">
    <div class="settings-list">
      <section class="setting-block">
        <div class="setting-label">界面主题</div>
        <div class="seg-row" role="group" aria-label="界面主题">
          <button
            type="button"
            class="seg-btn"
            :class="{ active: theme === 'light' }"
            @click="setTheme('light')"
          >
            浅色素纸
          </button>
          <button
            type="button"
            class="seg-btn"
            :class="{ active: theme === 'dark' }"
            @click="setTheme('dark')"
          >
            炭黑深色
          </button>
        </div>
      </section>

      <section class="setting-block">
        <div class="setting-label">书签视图密度</div>
        <div class="seg-row" role="group" aria-label="书签视图密度">
          <button
            type="button"
            class="seg-btn"
            :class="{ active: prefs.viewMode === 'grid' }"
            @click="prefs.viewMode = 'grid'"
          >
            卡片网格
          </button>
          <button
            type="button"
            class="seg-btn"
            :class="{ active: prefs.viewMode === 'list' }"
            @click="prefs.viewMode = 'list'"
          >
            紧凑列表
          </button>
        </div>
      </section>

      <section class="setting-block">
        <label class="setting-label" for="pref-default-search">默认搜索模式</label>
        <a-select
          id="pref-default-search"
          v-model:value="prefs.defaultSearchMode"
          style="width: 100%"
          :options="searchModeOptions"
        />
      </section>

      <section class="setting-block setting-row">
        <div>
          <div class="setting-label">首页「今日一览」简报</div>
          <div class="setting-desc">宽屏（≥1200px）显示在右侧栏，窄屏折叠为顶部摘要条</div>
        </div>
        <a-checkbox
          aria-label="显示首页今日一览简报"
          :checked="prefs.showBriefingRail"
          @change="prefs.showBriefingRail = !prefs.showBriefingRail"
        />
      </section>

      <section class="setting-block">
        <div class="setting-label">背景模式</div>
        <div class="setting-desc">默认纯素面高对比，不依赖外部图床</div>
        <div class="seg-row" role="group" aria-label="背景模式">
          <button
            type="button"
            class="seg-btn"
            :class="{ active: prefs.wallpaperMode === 'none' }"
            @click="prefs.wallpaperMode = 'none'"
          >
            素面
          </button>
          <button
            type="button"
            class="seg-btn"
            :class="{ active: prefs.wallpaperMode === 'ambient' }"
            @click="prefs.wallpaperMode = 'ambient'"
          >
            氛围图
          </button>
          <button
            type="button"
            class="seg-btn"
            :class="{ active: prefs.wallpaperMode === 'custom' }"
            @click="prefs.wallpaperMode = 'custom'"
          >
            自定义
          </button>
        </div>
        <a-input
          v-if="prefs.wallpaperMode === 'custom'"
          v-model:value="prefs.customWallpaperUrl"
          type="url"
          inputmode="url"
          autocomplete="off"
          aria-label="自定义壁纸图片链接"
          placeholder="输入 https:// 图片链接"
          style="margin-top: 10px"
        />
      </section>
    </div>
  </a-drawer>
</template>

<script lang="ts">
import { defineComponent, ref, onMounted, onBeforeUnmount } from 'vue'
import { theme, setTheme } from '../composables/useTheme'
import { prefs, type SearchModeKey } from '../composables/usePrefs'

const SEARCH_MODE_OPTIONS: { value: SearchModeKey; label: string }[] = [
  { value: 'local', label: '站内书签秒搜' },
  { value: 'bing', label: 'Bing 搜索' },
  { value: 'baidu', label: '百度搜索' },
  { value: 'google', label: 'Google 搜索' },
  { value: 'github', label: 'GitHub 搜索' }
]

export default defineComponent({
  name: 'SettingsDrawer',
  props: {
    open: { type: Boolean, default: false }
  },
  emits: ['close'],
  setup() {
    const computeWidth = () =>
      typeof window !== 'undefined' ? Math.min(340, Math.round(window.innerWidth * 0.86)) : 340
    const drawerWidth = ref(computeWidth())
    const onResize = () => {
      drawerWidth.value = computeWidth()
    }
    onMounted(() => window.addEventListener('resize', onResize))
    onBeforeUnmount(() => window.removeEventListener('resize', onResize))
    return { theme, setTheme, prefs, drawerWidth, searchModeOptions: SEARCH_MODE_OPTIONS }
  }
})
</script>

<style lang="scss" scoped>
.settings-list {
  display: flex;
  flex-direction: column;
  gap: 22px;
}

.setting-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.setting-row {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.setting-label {
  font-size: 14px;
  font-weight: 500;
  color: var(--text-1);
}

.setting-desc {
  font-size: 12px;
  color: var(--text-3);
}

.seg-row {
  display: flex;
  background: var(--raised);
  border: 1px solid var(--border);
  border-radius: var(--radius-ctrl);
  padding: 3px;
  gap: 3px;
}

.seg-btn {
  flex: 1;
  min-height: 34px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-2);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;

  &:hover {
    color: var(--text-1);
  }

  &.active {
    background: var(--surface);
    border-color: var(--border);
    color: var(--text-1);
    font-weight: 600;
  }
}
</style>
