import { json } from '../../lib/auth.ts'
import { MAX_CATEGORY_LENGTH } from '../../lib/bookmarks.ts'

// 重命名分类：将某用户下 from 分类的全部书签迁移到 to 分类
export async function onRequestPut(context: HandlerContext): Promise<Response> {
  const { request, env, data } = context
  const userId = data.user.sub

  let body: { from?: unknown; to?: unknown }
  try {
    body = await request.json()
  } catch {
    return json({ error: 'invalid json body' }, 400)
  }

  const from = String(body.from || '').trim()
  const to = String(body.to || '').trim()
  if (!from || !to || from.length > MAX_CATEGORY_LENGTH || to.length > MAX_CATEGORY_LENGTH) {
    return json({ error: '分类名无效' }, 400)
  }
  if (from === to) return json({ ok: true, moved: 0 })

  const result = await env.DB
    .prepare('UPDATE bookmarks SET category = ? WHERE user_id = ? AND category = ?')
    .bind(to, userId, from)
    .run()

  return json({ ok: true, moved: result.meta.changes })
}

// 删除整个分类及其下全部书签
export async function onRequestDelete(context: HandlerContext): Promise<Response> {
  const { request, env, data } = context
  const userId = data.user.sub
  const { searchParams } = new URL(request.url)
  const category = (searchParams.get('name') || '').trim()
  if (!category || category.length > MAX_CATEGORY_LENGTH) {
    return json({ error: '分类名无效' }, 400)
  }

  const result = await env.DB
    .prepare('DELETE FROM bookmarks WHERE user_id = ? AND category = ?')
    .bind(userId, category)
    .run()

  return json({ ok: true, deleted: result.meta.changes })
}
