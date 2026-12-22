<template>
  <!-- 「一览」图形标：圆角窗口内排布 4 块书签瓦片，一块最亮，寓意"一眼总览" -->
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 48 48"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    :aria-label="label"
    role="img"
  >
    <rect x="3" y="3" width="42" height="42" rx="12" fill="var(--accent, #0f766e)" />
    <rect x="11" y="11" width="12" height="12" rx="3" fill="#ffffff" fill-opacity="0.96" />
    <rect x="25" y="11" width="12" height="12" rx="3" fill="#ffffff" fill-opacity="0.46" />
    <rect x="11" y="25" width="12" height="12" rx="3" fill="#ffffff" fill-opacity="0.56" />
    <rect x="25" y="25" width="12" height="12" rx="3" fill="#ffffff" fill-opacity="0.82" />
  </svg>
</template>

<script lang="ts">
import { defineComponent } from 'vue'

export default defineComponent({
  name: 'LogoMark',
  props: {
    size: { type: Number, default: 26 },
    label: { type: String, default: '一览' }
  }
})
</script>
