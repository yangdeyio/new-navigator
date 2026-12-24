import { json } from '../../../lib/auth.ts'
import { getKrCardDetail } from '../../../lib/krService.ts'

export async function onRequestGet(context: HandlerContext): Promise<Response> {
  const userId = context.data.user.sub
  let cardId = context.params.id || ''
  try {
    cardId = decodeURIComponent(cardId)
  } catch {
    // 保留原始参数
  }
  cardId = cardId.trim()
  if (!cardId) return json({ error: '卡片 ID 无效' }, 400)

  const detail = await getKrCardDetail(context.env.DB, userId, cardId)
  if (!detail) return json({ error: '知识卡不存在' }, 404)
  return json(detail)
}
