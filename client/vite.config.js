import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  base: './',
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  build: {
    rollupOptions: {
      output: {
        // 拆离框架、组件库与图标包，降低首屏单包体积并提升浏览器长缓存命中率
        manualChunks(id) {
          if (id.includes('node_modules/@ant-design/icons-vue')) return 'vendor-icons'
          if (id.includes('node_modules/ant-design-vue')) return 'vendor-antd'
          if (id.includes('node_modules/vue') || id.includes('node_modules/@vue')) return 'vendor-vue'
          if (id.includes('node_modules/axios')) return 'vendor-http'
        }
      }
    }
  },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8788'
    }
  }
})
