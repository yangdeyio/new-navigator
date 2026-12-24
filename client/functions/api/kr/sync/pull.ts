import { json } from '../../../lib/auth.ts'
import { pullKrSync } from '../../../lib/krService.ts'

export async function onRequestGet(context: HandlerContext): Promise<Response> {
  const userId = context.data.user.sub
  const since = new URL(context.request.url).searchParams.get('since')
  const result = await pullKrSync(context.env.DB, userId, since)
  return json(result)
}
