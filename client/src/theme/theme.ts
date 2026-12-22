import { computed } from 'vue'
import { theme as antdThemeLib } from 'ant-design-vue'
import type { ThemeConfig } from 'ant-design-vue/es/config-provider/context'
import { theme } from '../composables/useTheme'

const FONT_FAMILY =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'HarmonyOS Sans SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', sans-serif"

const SHARED_TOKENS = {
  borderRadius: 8,
  fontFamily: FONT_FAMILY
}

// 与素纸案头（Editorial Desk）对齐：克制松石青点缀 + 纯中性炭黑深色基底
export const antdTheme = computed<ThemeConfig>(() => {
  if (theme.value === 'dark') {
    return {
      algorithm: antdThemeLib.darkAlgorithm,
      token: {
        ...SHARED_TOKENS,
        colorPrimary: '#2dd4bf',
        colorInfo: '#2dd4bf',
        colorBgBase: '#141618',
        colorBorder: '#25292e'
      }
    }
  }
  return {
    token: {
      ...SHARED_TOKENS,
      colorPrimary: '#0f766e',
      colorInfo: '#0f766e',
      colorBgBase: '#ffffff',
      colorBorder: '#e4e7e2'
    }
  }
})
