// 首屏渲染前确定主题状态，避免闪烁（与 composables/useTheme.ts 保持一致）
;(function () {
  var t
  try {
    t = localStorage.getItem('navigator-theme')
    if (t !== 'light' && t !== 'dark') {
      t = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    }
  } catch {
    t = 'light'
  }
  document.documentElement.setAttribute('data-theme', t)
})()
