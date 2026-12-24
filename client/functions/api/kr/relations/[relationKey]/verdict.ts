import { json } from '../../../../lib/auth.ts'
import { readJsonObject } from '../../../../lib/kr.ts'
import { updateRelationVerdict } from '../../../../lib/krService.ts'

export async function onRequestPost(context: HandlerContext): Promise<Response> {
  const userId = context.data.user.sub
  let relationKey = context.params.relationKey || ''
  try {
    relationKey = decodeURIComponent(relationKey)
  } catch {
    // 保留原始参数
  }

  const body = await readJsonObject(context.request)
  if (!body) return json({ error: 'invalid json body' }, 400)

  const verdict = typeof body.verdict === 'string' ? body.verdict : ''
  const result = await updateRelationVerdict(context.env.DB, userId, relationKey, verdict)
  if (!result.ok) return json({ error: result.error }, result.status)
  return json({ ok: true, relation: result.relation })
}
