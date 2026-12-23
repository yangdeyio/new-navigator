import type { BookmarkImportItem, BookmarkCategory } from '../types'

// 解析浏览器导出的 Netscape 书签 HTML（Chrome/Edge/Firefox 的"导出书签"格式）。
// 每个链接的分类取其最近的父文件夹名；直接位于根层级（未进任何文件夹）的链接归入"未分类"。
const ROOT_CATEGORY: BookmarkCategory = '未分类'

export function parseBookmarksHtml(html: string): BookmarkImportItem[] {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const rootDl = doc.querySelector('dl')
  if (!rootDl) return []

  const items: BookmarkImportItem[] = []
  walk(rootDl, ROOT_CATEGORY)
  return items

  function walk(dl: Element, category: BookmarkCategory): void {
    for (const dt of Array.from(dl.children)) {
      if (dt.tagName !== 'DT') continue
      const h3 = dt.querySelector(':scope > h3')
      const a = dt.querySelector(':scope > a')
      if (h3) {
        // 子文件夹：嵌套的 DL 通常在 DT 内部，部分导出格式里是其兄弟节点
        const childDl = dt.querySelector(':scope > dl') || nextSiblingDl(dt)
        if (childDl) walk(childDl, h3.textContent?.trim() || category)
      } else if (a) {
        items.push({
          category,
          href: (a.getAttribute('href') || '').trim(),
          value: (a.textContent || '').trim()
        })
      }
    }
  }
}

function nextSiblingDl(dt: Element): Element | null {
  let sibling = dt.nextElementSibling
  while (sibling) {
    if (sibling.tagName === 'DL') return sibling
    if (sibling.tagName !== 'DT' && sibling.tagName !== 'P' && sibling.tagName !== 'DD') return null
    sibling = sibling.nextElementSibling
  }
  return null
}

// 粗略判断文件内容是否为 Netscape 书签 HTML（区别于本站导出的 JSON）
export function looksLikeBookmarksHtml(text: string): boolean {
  const head = text.slice(0, 512).toLowerCase()
  return head.includes('<!doctype netscape-bookmark') || head.includes('<dt>') || head.includes('<h1>')
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

// 导出标准 Netscape 书签 HTML，可直接导入 Chrome / Edge / Firefox
export function exportBookmarksHtml(
  groups: Record<BookmarkCategory, { href: string; value: string }[]>,
  labelOf: (cat: BookmarkCategory) => string = (c) => c
): string {
  const nowSec = Math.floor(Date.now() / 1000)
  const lines = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>一览书签导出</TITLE>',
    '<H1>一览书签</H1>',
    '<DL><p>'
  ]
  for (const [cat, items] of Object.entries(groups)) {
    if (!items || items.length === 0) continue
    lines.push(`  <DT><H3 ADD_DATE="${nowSec}">${escapeHtml(labelOf(cat))}</H3>`)
    lines.push('  <DL><p>')
    for (const item of items) {
      lines.push(`    <DT><A HREF="${escapeHtml(item.href)}" ADD_DATE="${nowSec}">${escapeHtml(item.value)}</A>`)
    }
    lines.push('  </DL><p>')
  }
  lines.push('</DL><p>')
  return lines.join('\n') + '\n'
}
