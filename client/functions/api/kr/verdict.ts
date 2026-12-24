import { json } from '../../lib/auth.ts'
import { readJsonObject } from '../../lib/kr.ts'
import { updateRelationVerdict } from '../../lib/krService.ts'

export async function onRequestPost(context: HandlerContext): Promise<Response> {
  const userId = context.data.user.sub
  const body = await readJsonObject(context.request)
  if (!body) return json({ error: 'invalid json body' }, 400)

  const relationKey = typeof body.relation_key === 'string' ? body.relation_key : ''
  const verdict = typeof body.verdict === 'string' ? body.verdict : ''

  const result = await updateRelationVerdict(context.env.DB, userId, relationKey, verdict)
  if (!result.ok) return json({ error: result.error }, result.status)
  return json({ ok: true, relation: result.relation })
}
