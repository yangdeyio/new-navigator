import { json } from '../../../lib/auth.ts'
import { readJsonObject } from '../../../lib/kr.ts'
import { enqueueKrUrl, listKrQueue } from '../../../lib/krService.ts'

export async function onRequestGet(context: HandlerContext): Promise<Response> {
  const userId = context.data.user.sub
  const status = new URL(context.request.url).searchParams.get('status') || undefined
  const data = await listKrQueue(context.env.DB, userId, status)
  return json(data)
}

export async function onRequestPost(context: HandlerContext): Promise<Response> {
  const userId = context.data.user.sub
  const body = await readJsonObject(context.request)
  if (!body) return json({ error: 'invalid json body' }, 400)

  const result = await enqueueKrUrl(context.env.DB, userId, {
    url: body.url,
    note: body.note ?? body.user_note,
    title: body.title,
    collection_id: body.collection_id
  })

  if (!result.ok) {
    return json(
      {
        error: result.error,
        ...(result.card_id !== undefined ? { card_id: result.card_id } : {}),
        ...(result.queue_id !== undefined ? { queue_id: result.queue_id } : {}),
        ...(result.queue_status !== undefined ? { status: result.queue_status } : {}),
        ...(result.existing ? { existing: result.existing } : {})
      },
      result.status
    )
  }

  return json({ item: result.item }, 201)
}
