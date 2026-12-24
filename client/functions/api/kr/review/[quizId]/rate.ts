import { json } from '../../../../lib/auth.ts'
import { readJsonObject } from '../../../../lib/kr.ts'
import { rateKrFeynmanCard } from '../../../../lib/krService.ts'

export async function onRequestPost(context: HandlerContext): Promise<Response> {
  const userId = context.data.user.sub
  let quizId = context.params.quizId || ''
  try {
    quizId = decodeURIComponent(quizId)
  } catch {
    // 保留原始参数
  }

  const body = await readJsonObject(context.request)
  if (!body) return json({ error: 'invalid json body' }, 400)

  const rating = typeof body.rating === 'string' ? body.rating : ''
  const result = await rateKrFeynmanCard(context.env.DB, userId, quizId, rating)
  if (!result.ok) return json({ error: result.error }, result.status)
  return json({ ok: true, card: result.card })
}
