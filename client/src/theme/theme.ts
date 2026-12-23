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

// 素纸案头（Editorial Desk）：
// - 全站主按钮统一为浅色近黑（#181a18 / 白字 17.6:1）、暗色反白（#f2f4f3 / 近黑字 16.9:1），无投影光晕
// - 松石青仅作点缀（聚焦框、勾选态、链接、徽标）
// - 显式固定 colorTextPlaceholder 与 colorBgElevated，保证全站表单占位符与浮层满足 WCAG AA ≥4.5:1
export const antdTheme = computed<ThemeConfig>(() => {
  if (theme.value === 'dark') {
    return {
      algorithm: antdThemeLib.darkAlgorithm,
      token: {
        ...SHARED_TOKENS,
        colorPrimary: '#2dd4bf',
        colorInfo: '#2dd4bf',
        colorBgBase: '#141618',
        colorBgElevated: '#1c1f22',
        colorBorder: '#25292e',
        colorTextPlaceholder: '#9aa39d'
      },
      components: {
        Button: {
          colorPrimary: '#f2f4f3',
          colorPrimaryHover: '#dfe3e0',
          colorPrimaryActive: '#cdd2cf',
          colorTextLightSolid: '#111312',
          primaryShadow: 'none'
        }
      }
    }
  }
  return {
    token: {
      ...SHARED_TOKENS,
      colorPrimary: '#0f766e',
      colorInfo: '#0f766e',
      colorBgBase: '#ffffff',
      colorBgElevated: '#ffffff',
      colorBorder: '#e4e7e2',
      colorTextPlaceholder: '#5c635c'
    },
    components: {
      Button: {
        colorPrimary: '#181a18',
        colorPrimaryHover: '#2c302c',
        colorPrimaryActive: '#0f110f',
        colorTextLightSolid: '#ffffff',
        primaryShadow: 'none'
      }
    }
  }
})
