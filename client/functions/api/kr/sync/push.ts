import { json } from '../../../lib/auth.ts'
import { readJsonObject } from '../../../lib/kr.ts'
import { pushKrSync, type KrSyncPushPayload } from '../../../lib/krService.ts'

export async function onRequestPost(context: HandlerContext): Promise<Response> {
  const userId = context.data.user.sub
  const body = await readJsonObject(context.request)
  if (!body) return json({ error: 'invalid json body' }, 400)

  const result = await pushKrSync(context.env.DB, userId, body as KrSyncPushPayload)
  return json(result)
}
