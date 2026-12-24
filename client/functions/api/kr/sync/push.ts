import { json } from '../../../lib/auth.ts'
import { pushKrSync, type KrSyncPushPayload } from '../../../lib/krService.ts'

export async function onRequestPost(context: HandlerContext): Promise<Response> {
  const userId = context.data.user.sub
  let body: KrSyncPushPayload
  try {
    const parsed = await context.request.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return json({ error: 'invalid json body' }, 400)
    }
    body = parsed as KrSyncPushPayload
  } catch {
    return json({ error: 'invalid json body' }, 400)
  }

  const result = await pushKrSync(context.env.DB, userId, body)
  return json(result)
}
