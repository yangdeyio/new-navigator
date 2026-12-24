import { json } from '../../../lib/auth.ts'
import { listKrCards } from '../../../lib/krService.ts'

function parseCsvList(params: URLSearchParams, key: string): string[] {
  const values: string[] = []
  for (const raw of params.getAll(key)) {
    for (const part of raw.split(',')) {
      const trimmed = part.trim()
      if (trimmed) values.push(trimmed)
    }
  }
  return values
}

export async function onRequestGet(context: HandlerContext): Promise<Response> {
  const userId = context.data.user.sub
  const params = new URL(context.request.url).searchParams

  const q = params.get('q') || ''
  const domains = parseCsvList(params, 'domains')
  const platforms = parseCsvList(params, 'platforms')
  const daysRaw = params.get('days')
  const days = daysRaw && /^\d+$/.test(daysRaw) ? Number(daysRaw) : null
  const dateFrom = params.get('date_from') || ''
  const dateTo = params.get('date_to') || ''
  const conflictsOnly = params.get('conflicts_only') === '1' || params.get('conflicts_only') === 'true'
  const sortRaw = params.get('sort') || ''
  const sort =
    sortRaw === 'recent' || sortRaw === 'relevance' || sortRaw === 'conflicts' ? sortRaw : undefined
  const limitRaw = params.get('limit')
  const offsetRaw = params.get('offset')
  const limit = limitRaw && /^\d+$/.test(limitRaw) ? Number(limitRaw) : 30
  const offset = offsetRaw && /^\d+$/.test(offsetRaw) ? Number(offsetRaw) : 0

  const result = await listKrCards(context.env.DB, userId, {
    q,
    domains,
    platforms,
    days,
    date_from: dateFrom,
    date_to: dateTo,
    conflicts_only: conflictsOnly,
    sort,
    limit,
    offset
  })
  return json(result)
}
