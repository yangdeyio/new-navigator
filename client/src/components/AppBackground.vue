<template>
  <!-- 默认素面不渲染外链壁纸（零网络阻塞、零渐变噪点）；仅在设置中开启壁纸时渲染 -->
  <div v-if="activeUrl" class="app-background" aria-hidden="true">
    <span class="app-background__img" :style="{ backgroundImage: `url('${activeUrl}')` }" />
    <span class="app-background__scrim" />
  </div>
</template>

<script lang="ts">
import { defineComponent, computed } from 'vue'
import { backgroundUrl } from '../utils/background'
import { prefs } from '../composables/usePrefs'

export default defineComponent({
  name: 'AppBackground',
  setup() {
    const ambient = backgroundUrl()
    const activeUrl = computed(() => {
      if (prefs.wallpaperMode === 'ambient') return ambient
      if (prefs.wallpaperMode === 'custom') {
        const u = prefs.customWallpaperUrl.trim()
        return /^https?:\/\//i.test(u) ? u : ''
      }
      return ''
    })
    return { activeUrl }
  }
})
</script>

<style lang="scss" scoped>
.app-background {
  position: fixed;
  inset: 0;
  z-index: -1;
  pointer-events: none;

  &__img {
    position: absolute;
    inset: 0;
    background-size: cover;
    background-position: center;
    background-repeat: no-repeat;
  }

  // 中性半透明遮罩，确保壁纸开启时界面文字与卡片边框依然清晰可读
  &__scrim {
    position: absolute;
    inset: 0;
    background: rgba(245, 246, 243, 0.55);
  }

  html[data-theme='dark'] & {
    &__scrim {
      background: rgba(12, 13, 14, 0.72);
    }
  }
}
</style>
