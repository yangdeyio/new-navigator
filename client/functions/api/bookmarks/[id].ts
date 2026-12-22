import { json, parsePositiveIntId } from '../../lib/auth.ts'
import { MAX_CATEGORY_LENGTH, MAX_VALUE_LENGTH, isValidHref } from '../../lib/bookmarks.ts'

export async function onRequestPut(context: HandlerContext): Promise<Response> {
  const { request, env, data, params } = context
  const userId = data.user.sub
  const id = parsePositiveIntId(params.id)
  if (!id) return json({ error: '书签 ID 无效' }, 400)

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return json({ error: 'invalid json body' }, 400)
  }

  const updates: Record<string, string | number> = {}

  if (body.href !== undefined) {
    const href = String(body.href || '').trim()
    if (!isValidHref(href)) return json({ error: '网址无效' }, 400)
    updates.href = href
  }
  if (body.value !== undefined) {
    const value = String(body.value || '').trim()
    if (!value || value.length > MAX_VALUE_LENGTH) {
      return json({ error: `名称需为 1-${MAX_VALUE_LENGTH} 个字符` }, 400)
    }
    updates.value = value
  }
  if (body.category !== undefined) {
    const category = String(body.category || '').trim()
    if (!category || category.length > MAX_CATEGORY_LENGTH) {
      return json({ error: '分类无效' }, 400)
    }
    updates.category = category
  }
  if (body.pinned !== undefined) {
    updates.pinned = body.pinned ? 1 : 0
  }

  if (Object.keys(updates).length === 0) return json({ error: '没有可更新的字段' }, 400)

  // 若移动了分类，将其置入目标分类顶部（sort = MAX + 1）
  if (typeof updates.category === 'string') {
    const current = await env.DB
      .prepare('SELECT category FROM bookmarks WHERE id = ? AND user_id = ?')
      .bind(id, userId)
      .first<{ category: string }>()
    if (!current) return json({ error: '书签不存在' }, 404)
    if (current.category !== updates.category) {
      const maxRow = await env.DB
        .prepare('SELECT COALESCE(MAX(sort), 0) AS max_sort FROM bookmarks WHERE user_id = ? AND category = ?')
        .bind(userId, updates.category)
        .first<{ max_sort: number }>()
      updates.sort = (maxRow?.max_sort ?? 0) + 1
    }
  }

  const entries = Object.entries(updates)
  const setClause = entries.map(([k]) => `${k} = ?`).join(', ')
  const result = await env.DB
    .prepare(`UPDATE bookmarks SET ${setClause} WHERE id = ? AND user_id = ?`)
    .bind(...entries.map(([, v]) => v), id, userId)
    .run()

  if (!result.meta.changes) return json({ error: '书签不存在' }, 404)
  return json({ ok: true })
}

export async function onRequestDelete(context: HandlerContext): Promise<Response> {
  const { env, data, params } = context
  const userId = data.user.sub
  const id = parsePositiveIntId(params.id)
  if (!id) return json({ error: '书签 ID 无效' }, 400)

  const result = await env.DB
    .prepare('DELETE FROM bookmarks WHERE id = ? AND user_id = ?')
    .bind(id, userId)
    .run()

  if (!result.meta.changes) return json({ error: '书签不存在' }, 404)
  return json({ ok: true })
}
