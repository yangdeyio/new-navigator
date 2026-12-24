import { json } from '../../../lib/auth.ts'
import { listKrReviewCards } from '../../../lib/krService.ts'

export async function onRequestGet(context: HandlerContext): Promise<Response> {
  const userId = context.data.user.sub
  const params = new URL(context.request.url).searchParams
  const onlyMissed = params.get('only_missed') === '1' || params.get('only_missed') === 'true'
  const dueOnly = params.get('due_only') === '1' || params.get('due_only') === 'true'

  const result = await listKrReviewCards(context.env.DB, userId, { onlyMissed, dueOnly })
  return json(result)
}
