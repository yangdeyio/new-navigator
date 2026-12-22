import { json } from '../../lib/auth.ts'
import { validateBookmark } from '../../lib/bookmarks.ts'

interface BookmarkRow {
  id: number
  category: string
  href: string
  value: string
  sort: number
  pinned?: number
}

export async function onRequestGet(context: HandlerContext): Promise<Response> {
  const userId = context.data.user.sub
  let results: BookmarkRow[]
  try {
    const res = await context.env.DB.prepare(
      'SELECT id, category, href, value, sort, pinned FROM bookmarks WHERE user_id = ? ORDER BY category, sort DESC, id DESC'
    )
      .bind(userId)
      .all<BookmarkRow>()
    results = res.results
  } catch {
    // 兼容尚未执行 0005 迁移的库
    const res = await context.env.DB.prepare(
      'SELECT id, category, href, value, sort FROM bookmarks WHERE user_id = ? ORDER BY category, sort DESC, id DESC'
    )
      .bind(userId)
      .all<BookmarkRow>()
    results = res.results
  }

  // 使用无原型对象，避免分类名为 constructor / toString 等触发原型链冲突
  const grouped: Record<string, { id: number; href: string; value: string; pinned: 0 | 1 }[]> = Object.create(null)
  for (const row of results) {
    if (!Object.hasOwn(grouped, row.category)) grouped[row.category] = []
    grouped[row.category].push({
      id: row.id,
      href: row.href,
      value: row.value,
      pinned: row.pinned ? 1 : 0
    })
  }
  return json({ bookmarks: grouped })
}

export async function onRequestPost(context: HandlerContext): Promise<Response> {
  const { request } = context
  const userId = context.data.user.sub

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return json({ error: 'invalid json body' }, 400)
  }

  const category = String(body.category || '').trim()
  const href = String(body.href || '').trim()
  const value = String(body.value || '').trim()
  const pinned: 0 | 1 = body.pinned ? 1 : 0

  const error = validateBookmark({ category, href, value })
  if (error) return json({ error }, 400)

  let row: { id: number } | null
  try {
    row = await context.env.DB
      .prepare(
        `INSERT INTO bookmarks (user_id, category, href, value, sort, pinned)
         VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM bookmarks WHERE user_id = ? AND category = ?), ?)
         RETURNING id`
      )
      .bind(userId, category, href, value, userId, category, pinned)
      .first<{ id: number }>()
  } catch {
    row = await context.env.DB
      .prepare(
        `INSERT INTO bookmarks (user_id, category, href, value, sort)
         VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM bookmarks WHERE user_id = ? AND category = ?))
         RETURNING id`
      )
      .bind(userId, category, href, value, userId, category)
      .first<{ id: number }>()
  }

  return json({ bookmark: { id: row!.id, href, value, pinned } }, 201)
}
