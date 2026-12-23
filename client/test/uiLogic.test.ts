import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  getBriefingPreview,
  moveBookmarkInList,
  resolveSearchUrl,
  selectPaletteBookmarks
} from '../src/utils/uiHelpers.ts'

test('getBriefingPreview only surfaces open worklogs and unread collections (UI-07)', () => {
  const worklogs = [
    { id: 1, content: 'open 1', is_done: 0 as const, created_at: '2026-12-22 10:00:00' },
    { id: 2, content: 'open 2', is_done: 0 as const, created_at: '2026-12-22 09:00:00' },
    { id: 3, content: 'done 1', is_done: 1 as const, created_at: '2026-12-21 09:00:00' }
  ]
  const collections = [
    { id: 1, href: 'https://a.com', title: 'unread 1', note: null, is_read: 0 as const, created_at: '2026-12-22 10:00:00' },
    { id: 2, href: 'https://b.com', title: 'read 1', note: null, is_read: 1 as const, created_at: '2026-12-21 10:00:00' }
  ]

  const preview = getBriefingPreview(worklogs, collections, 4)
  assert.equal(preview.openWorklogs.length, 2)
  assert.deepEqual(preview.previewWorklogs.map((w) => w.id), [1, 2])
  assert.equal(preview.unreadCollections.length, 1)
  assert.deepEqual(preview.previewCollections.map((c) => c.id), [1])
})

test('moveBookmarkInList reorders items safely and rejects out-of-bounds moves (UI-12)', () => {
  const items = ['A', 'B', 'C']
  assert.deepEqual(moveBookmarkInList(items, 0, 2), ['B', 'C', 'A'])
  assert.deepEqual(moveBookmarkInList(items, 2, 1), ['A', 'C', 'B'])
  assert.equal(moveBookmarkInList(items, 0, -1), null)
  assert.equal(moveBookmarkInList(items, 2, 3), null)
  assert.equal(moveBookmarkInList(items, 1, 1), null)
})

test('resolveSearchUrl falls back to Bing on Enter when local mode has 0 matches (UI-10)', () => {
  assert.equal(resolveSearchUrl('cn.vuejs.org', 'local', true), 'https://cn.vuejs.org')
  assert.equal(resolveSearchUrl('vue', 'local', true), null)
  assert.equal(resolveSearchUrl('nonexistent query', 'local', false), 'https://cn.bing.com/search?q=nonexistent%20query')
  assert.equal(resolveSearchUrl('vue', 'google', true), 'https://www.google.com/search?q=vue')
  assert.equal(resolveSearchUrl('   ', 'bing', false), null)
})

test('selectPaletteBookmarks prioritizes up to 4 pinned bookmarks on empty query (UI-08)', () => {
  const bookmarks = {
    document: [
      { id: 1, href: 'https://a.dev', value: 'A', pinned: 0 as const },
      { id: 2, href: 'https://b.dev', value: 'Vue Docs', pinned: 1 as const },
      { id: 3, href: 'https://c.dev', value: 'C', pinned: 0 as const }
    ],
    blog: [
      { id: 4, href: 'https://d.dev', value: 'GitHub', pinned: 1 as const }
    ]
  }
  const emptyResult = selectPaletteBookmarks(bookmarks, ['document', 'blog'], (k) => k, '')
  assert.equal(emptyResult.groupTitle, '常用置顶')
  assert.deepEqual(emptyResult.items.map((x) => x.item.id), [2, 4])

  const searchResult = selectPaletteBookmarks(bookmarks, ['document', 'blog'], (k) => k, 'vue')
  assert.equal(searchResult.groupTitle, '匹配书签')
  assert.deepEqual(searchResult.items.map((x) => x.item.id), [2])
})
