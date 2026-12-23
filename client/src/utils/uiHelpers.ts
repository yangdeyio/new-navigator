import type { Bookmark, BookmarkCategory, BookmarkGroups, Collection, Worklog } from '../types'

// 1. 「今日一览」简报栏数据口径（UI-07）：仅展示进行中日志与未读收藏，确保标题、计数与预览行严格一致
export function getBriefingPreview(
  worklogs: Worklog[],
  collections: Collection[],
  limit = 4
): {
  openWorklogs: Worklog[]
  previewWorklogs: Worklog[]
  unreadCollections: Collection[]
  previewCollections: Collection[]
} {
  const openWorklogs = worklogs.filter((w) => !w.is_done)
  const unreadCollections = collections.filter((c) => !c.is_read)
  return {
    openWorklogs,
    previewWorklogs: openWorklogs.slice(0, limit),
    unreadCollections,
    previewCollections: unreadCollections.slice(0, limit)
  }
}

// 2. 书签列表重排（UI-12）：供拖拽落点与键盘/菜单「前移 / 后移」共用
export function moveBookmarkInList<T>(list: readonly T[], fromIndex: number, toIndex: number): T[] | null {
  if (fromIndex < 0 || fromIndex >= list.length) return null
  if (toIndex < 0 || toIndex >= list.length) return null
  if (fromIndex === toIndex) return null
  const next = [...list]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved)
  return next
}

// 3. Omnibar 回车行为解析（UI-10）：网址直达 / 外部引擎 / 站内模式无匹配时兜底 Bing 搜索
export type SearchModeKeyLike = 'local' | 'bing' | 'baidu' | 'google' | 'github'

const WEB_ENGINES: Record<Exclude<SearchModeKeyLike, 'local'>, (q: string) => string> = {
  bing: (q) => `https://cn.bing.com/search?q=${q}`,
  baidu: (q) => `https://www.baidu.com/s?wd=${q}`,
  google: (q) => `https://www.google.com/search?q=${q}`,
  github: (q) => `https://github.com/search?q=${q}`
}

export function resolveSearchUrl(
  rawQuery: string,
  mode: SearchModeKeyLike,
  hasLocalMatches: boolean
): string | null {
  const q = rawQuery.trim()
  if (!q) return null
  if (/^(https?:\/\/)?[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/i.test(q)) {
    return /^https?:\/\//i.test(q) ? q : `https://${q}`
  }
  if (mode !== 'local') {
    return WEB_ENGINES[mode](encodeURIComponent(q))
  }
  // 站内模式下无匹配时按 Enter 兜底走 Bing，兑现提示文案承诺
  if (!hasLocalMatches) {
    return WEB_ENGINES.bing(encodeURIComponent(q))
  }
  return null
}

// 4. ⌘K 命令面板书签筛选与空查询分组（UI-08）：空查询时优先展示置顶书签（最多 4 条），避免挤掉快捷命令
export interface PaletteBookmarkMatch {
  category: BookmarkCategory
  catLabel: string
  item: Bookmark
}

export function selectPaletteBookmarks(
  bookmarks: BookmarkGroups,
  orderedCats: BookmarkCategory[],
  labelOf: (cat: BookmarkCategory) => string,
  rawQuery: string
): { groupTitle: string; items: PaletteBookmarkMatch[] } {
  const q = rawQuery.trim().toLowerCase()
  if (!q) {
    const pinned: PaletteBookmarkMatch[] = []
    const fallback: PaletteBookmarkMatch[] = []
    for (const cat of orderedCats) {
      const catLabel = labelOf(cat)
      for (const item of bookmarks[cat] || []) {
        if (item.pinned) pinned.push({ category: cat, catLabel, item })
        else if (fallback.length < 4) fallback.push({ category: cat, catLabel, item })
      }
    }
    if (pinned.length > 0) {
      return { groupTitle: '常用置顶', items: pinned.slice(0, 4) }
    }
    return { groupTitle: '最近书签', items: fallback.slice(0, 4) }
  }

  const hits: PaletteBookmarkMatch[] = []
  for (const cat of orderedCats) {
    const catLabel = labelOf(cat)
    for (const item of bookmarks[cat] || []) {
      if (
        item.value.toLowerCase().includes(q) ||
        item.href.toLowerCase().includes(q) ||
        catLabel.toLowerCase().includes(q)
      ) {
        hits.push({ category: cat, catLabel, item })
      }
    }
  }
  return { groupTitle: '匹配书签', items: hits.slice(0, 10) }
}
