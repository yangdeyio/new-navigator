import { json, readJsonObject } from '../../lib/auth.ts'
import { MAX_CATEGORY_LENGTH, runChunkedBatch } from '../../lib/bookmarks.ts'

// 批量删除或批量移动书签
export async function onRequestPost(context: HandlerContext): Promise<Response> {
  const { request, env, data } = context
  const userId = data.user.sub

  const body = await readJsonObject(request)
  if (!body) return json({ error: 'invalid json body' }, 400)

  const action = String(body.action || '')
  if (action !== 'delete' && action !== 'move') {
    return json({ error: '不支持的批量操作' }, 400)
  }

  if (!Array.isArray(body.ids) || body.ids.length === 0 || body.ids.length > 500) {
    return json({ error: '请选择 1-500 条书签' }, 400)
  }

  const ids: number[] = []
  for (const raw of body.ids) {
    const n = Number(raw)
    if (!Number.isSafeInteger(n) || n <= 0) return json({ error: '包含无效书签 ID' }, 400)
    ids.push(n)
  }

  if (action === 'delete') {
    const stmt = env.DB.prepare('DELETE FROM bookmarks WHERE id = ? AND user_id = ?')
    await runChunkedBatch(
      env.DB,
      ids.map((id) => stmt.bind(id, userId))
    )
    return json({ ok: true, count: ids.length })
  }

  const category = String(body.category || '').trim()
  if (!category || category.length > MAX_CATEGORY_LENGTH) {
    return json({ error: '目标分类无效' }, 400)
  }
  const maxRow = await env.DB
    .prepare('SELECT COALESCE(MAX(sort), 0) AS max_sort FROM bookmarks WHERE user_id = ? AND category = ?')
    .bind(userId, category)
    .first<{ max_sort: number }>()
  let sort = maxRow?.max_sort ?? 0

  const stmt = env.DB.prepare('UPDATE bookmarks SET category = ?, sort = ? WHERE id = ? AND user_id = ?')
  await runChunkedBatch(
    env.DB,
    ids.map((id) => stmt.bind(category, ++sort, id, userId))
  )
  return json({ ok: true, count: ids.length })
}
