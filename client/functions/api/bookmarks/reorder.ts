import { json, readJsonObject } from '../../lib/auth.ts'
import { MAX_CATEGORY_LENGTH, runChunkedBatch } from '../../lib/bookmarks.ts'

// 批量重排某一分类内的书签顺序（ids 从前到后依次赋予递减的 sort 值）
export async function onRequestPost(context: HandlerContext): Promise<Response> {
  const { request, env, data } = context
  const userId = data.user.sub

  const body = await readJsonObject(request)
  if (!body) return json({ error: 'invalid json body' }, 400)

  const category = String(body.category || '').trim()
  if (!category || category.length > MAX_CATEGORY_LENGTH) {
    return json({ error: '分类无效' }, 400)
  }

  if (!Array.isArray(body.ids) || body.ids.length === 0 || body.ids.length > 2000) {
    return json({ error: '排序列表无效' }, 400)
  }

  const ids: number[] = []
  for (const raw of body.ids) {
    const n = Number(raw)
    if (!Number.isSafeInteger(n) || n <= 0) return json({ error: '排序包含无效 ID' }, 400)
    ids.push(n)
  }

  const stmt = env.DB.prepare('UPDATE bookmarks SET sort = ? WHERE id = ? AND user_id = ? AND category = ?')
  const total = ids.length
  await runChunkedBatch(
    env.DB,
    ids.map((id, idx) => stmt.bind(total - idx, id, userId, category))
  )

  return json({ ok: true })
}
