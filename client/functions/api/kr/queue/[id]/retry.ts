import { json, parsePositiveIntId } from '../../../../lib/auth.ts'
import { retryKrQueueItem } from '../../../../lib/krService.ts'

export async function onRequestPost(context: HandlerContext): Promise<Response> {
  const userId = context.data.user.sub
  const id = parsePositiveIntId(context.params.id)
  if (!id) return json({ error: '队列 ID 无效' }, 400)

  const result = await retryKrQueueItem(context.env.DB, userId, id)
  if (!result.ok) return json({ error: result.error }, result.status)
  return json({ item: result.item })
}
