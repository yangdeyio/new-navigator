import { json } from '../../lib/auth.ts'
import { getKrOverview } from '../../lib/krService.ts'

export async function onRequestGet(context: HandlerContext): Promise<Response> {
  const userId = context.data.user.sub
  const data = await getKrOverview(context.env.DB, userId)
  return json(data)
}
