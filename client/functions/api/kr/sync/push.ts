import { json } from '../../../lib/auth.ts'
import { readJsonObject } from '../../../lib/kr.ts'
import { KrSyncLimitError, pushKrSync, type KrSyncPushPayload } from '../../../lib/krService.ts'

export async function onRequestPost(context: HandlerContext): Promise<Response> {
  const userId = context.data.user.sub
  const body = await readJsonObject(context.request)
  if (!body) return json({ error: 'invalid json body' }, 400)

  try {
    const result = await pushKrSync(context.env.DB, userId, body as KrSyncPushPayload)
    return json(result)
  } catch (err) {
    if (err instanceof KrSyncLimitError) {
      return json({ error: err.message }, err.status)
    }
    throw err
  }
}
