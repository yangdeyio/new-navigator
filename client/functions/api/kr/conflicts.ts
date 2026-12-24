import { json } from '../../lib/auth.ts'
import { listKrConflictsAndRelations } from '../../lib/krService.ts'

export async function onRequestGet(context: HandlerContext): Promise<Response> {
  const userId = context.data.user.sub
  const verdict = new URL(context.request.url).searchParams.get('verdict') || undefined
  const data = await listKrConflictsAndRelations(context.env.DB, userId, verdict)
  return json(data)
}
