import { parsePositiveIntId } from './auth.ts'
import {
  KR_CONFLICT_TYPES,
  KR_FEYNMAN_RATINGS,
  KR_QUEUE_STATUSES,
  KR_RELATION_TYPES,
  KR_VERDICTS,
  buildCardSearchText,
  buildHighlightedSnippet,
  computeNextReviewAt,
  detectSourceType,
  highlightPlainText,
  isFeynmanDue,
  isTimestampGreaterThanSince,
  isTimestampNewer,
  matchesAllTerms,
  normalizeUrl,
  nowUtcIso,
  parseUtcTimestampMs,
  safeJsonStringArray,
  sanitizeHttpUrl,
  scoreCardRelevance,
  toJsonStringArray,
  tokenizeSearchQuery,
  type KrConflictType,
  type KrDb,
  type KrDbStatement,
  type KrFeynmanRating,
  type KrQueueStatus,
  type KrRelationType,
  type KrVerdict
} from './kr.ts'

export interface KrSyncStateRow {
  last_push_at: string
  last_pull_at: string
  mac_heartbeat_at: string
  mac_version: string
}

export interface KrQueueRow {
  id: number
  user_id?: number
  url: string
  normalized_url: string
  source_type: string
  user_note: string
  title: string
  status: KrQueueStatus
  error_message: string
  retries: number
  card_id: string
  collection_id: number | null
  created_at: string
  updated_at: string
}

export interface KrCardDbRow {
  user_id?: number
  id: string
  slug: string
  card_path: string
  title: string
  source_type: string
  source_url: string
  normalized_source_url?: string
  author: string
  captured_at: string
  digested_at: string
  model: string
  domains_json: string
  tags_json: string
  zpd_level: string
  user_note: string
  one_liner: string
  core_mechanisms_json: string
  key_facts_json: string
  implicit_assumptions_json: string
  boundaries_json: string
  raw_excerpt: string
  word_count: number
  fetch_method: string
  related_count: number
  conflict_count: number
  feynman_count: number
  search_text: string
  updated_at: string
}

type KrCardListDbRow = Omit<KrCardDbRow, 'raw_excerpt' | 'search_text'> & {
  raw_excerpt?: string
  search_text?: string
}

export interface KrCardDto {
  id: string
  slug: string
  card_path: string
  title: string
  source_type: string
  source_url: string
  author: string
  captured_at: string
  digested_at: string
  model: string
  domains: string[]
  tags: string[]
  zpd_level: string
  user_note: string
  one_liner: string
  core_mechanisms: string[]
  key_facts: string[]
  implicit_assumptions: string[]
  boundaries: string[]
  raw_excerpt: string
  word_count: number
  fetch_method: string
  related_count: number
  conflict_count: number
  active_conflict_count: number
  feynman_count: number
  updated_at: string
  title_highlight?: string
  snippet_html?: string
}

export interface KrRelationDbRow {
  relation_key: string
  source_card_id: string
  target_card_id: string
  relation_type: KrRelationType
  conflict_type: KrConflictType
  summary: string
  reasons_json: string
  reconciliation: string
  transfer_domain: string
  transfer_action: string
  verdict: KrVerdict
  verdict_updated_at: string
  created_at: string
}

export interface KrFeynmanDbRow {
  quiz_id: string
  card_id: string
  question: string
  reference_answer: string
  rubric_json: string
  attempts: number
  last_rating: '' | KrFeynmanRating
  next_review_at: string
  rating_updated_at: string
  created_at: string
  card_title?: string | null
  card_one_liner?: string | null
  card_domains_json?: string | null
  card_source_type?: string | null
}

// 列表/冲突视图必需列（刻意排除大字段 raw_excerpt 与 search_text，大幅降低 Worker 内存与 CPU 消耗）
const KR_CARD_LIST_COLUMNS = `id, slug, card_path, title, source_type, source_url, author,
  captured_at, digested_at, model, domains_json, tags_json, zpd_level,
  user_note, one_liner, core_mechanisms_json, key_facts_json,
  implicit_assumptions_json, boundaries_json, word_count, fetch_method,
  related_count, conflict_count, feynman_count, updated_at`

// Cloudflare D1 单条 SQL 绑定参数硬上限为 100；IN (...) 按 90 分片预留 user_id 等固定参数
export const KR_D1_IN_CHUNK_SIZE = 90
export const KR_PREFETCH_IN_LIMIT = 270
export const KR_SYNC_BATCH_SIZE = 50
export const KR_SYNC_MAX_ITEMS = 1000
export const KR_SYNC_MAX_WRITE_STATEMENTS = 1000

const MAX_SQL_FILTER_FACETS = 20
const MAX_SQL_RELEVANCE_TERMS = 3

export class KrSyncLimitError extends Error {
  readonly status: number = 413

  constructor(message: string) {
    super(message)
    this.name = 'KrSyncLimitError'
  }
}

function asString(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : val == null ? fallback : String(val)
}

function asNonNegativeInt(val: unknown, fallback = 0): number {
  const n = Number(val)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback
}

function parseOptionalCollectionId(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null
  if (typeof val === 'number' && Number.isSafeInteger(val) && val > 0) return val
  if (typeof val === 'string') return parsePositiveIntId(val.trim())
  return null
}

function escapeSqlLike(term: string): string {
  return term.replace(/[\\%_]/g, '\\$&')
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

function mapCardRow(row: KrCardListDbRow, activeConflictCount = 0): KrCardDto {
  return {
    id: row.id,
    slug: row.slug,
    card_path: row.card_path,
    title: row.title,
    source_type: row.source_type,
    source_url: sanitizeHttpUrl(row.source_url),
    author: row.author,
    captured_at: row.captured_at,
    digested_at: row.digested_at,
    model: row.model,
    domains: safeJsonStringArray(row.domains_json),
    tags: safeJsonStringArray(row.tags_json),
    zpd_level: row.zpd_level,
    user_note: row.user_note,
    one_liner: row.one_liner,
    core_mechanisms: safeJsonStringArray(row.core_mechanisms_json),
    key_facts: safeJsonStringArray(row.key_facts_json),
    implicit_assumptions: safeJsonStringArray(row.implicit_assumptions_json),
    boundaries: safeJsonStringArray(row.boundaries_json),
    raw_excerpt: row.raw_excerpt ?? '',
    word_count: row.word_count,
    fetch_method: row.fetch_method,
    related_count: row.related_count,
    conflict_count: row.conflict_count,
    active_conflict_count: activeConflictCount,
    feynman_count: row.feynman_count,
    updated_at: row.updated_at
  }
}

export async function getSyncState(db: KrDb, userId: number | string): Promise<KrSyncStateRow | null> {
  const row = await db
    .prepare(
      'SELECT last_push_at, last_pull_at, mac_heartbeat_at, mac_version FROM kr_sync_state WHERE user_id = ?'
    )
    .bind(userId)
    .first<KrSyncStateRow>()
  return row || null
}

// ============================================================
// A. Sync API: pull & push
// ============================================================

export async function pullKrSync(
  db: KrDb,
  userId: number | string,
  since: string | null | undefined,
  serverTime: string = nowUtcIso()
) {
  const queueRes = await db
    .prepare(
      `SELECT id, url, normalized_url, source_type, user_note, title, collection_id, created_at, updated_at
       FROM kr_queue
       WHERE user_id = ? AND status = 'queued'
       ORDER BY created_at ASC, id ASC`
    )
    .bind(userId)
    .all<KrQueueRow>()

  const verdictRes = await db
    .prepare(
      `SELECT relation_key, source_card_id, target_card_id, relation_type, verdict, verdict_updated_at
       FROM kr_relations
       WHERE user_id = ? AND verdict_updated_at != ''`
    )
    .bind(userId)
    .all<{
      relation_key: string
      source_card_id: string
      target_card_id: string
      relation_type: string
      verdict: string
      verdict_updated_at: string
    }>()

  const verdict_updates = (verdictRes.results || []).filter((r) =>
    isTimestampGreaterThanSince(r.verdict_updated_at, since)
  )

  const feynmanRes = await db
    .prepare(
      `SELECT quiz_id, card_id, attempts, last_rating, next_review_at, rating_updated_at
       FROM kr_feynman_cards
       WHERE user_id = ? AND rating_updated_at != ''`
    )
    .bind(userId)
    .all<{
      quiz_id: string
      card_id: string
      attempts: number
      last_rating: string
      next_review_at: string
      rating_updated_at: string
    }>()

  const feynman_updates = (feynmanRes.results || []).filter((r) =>
    isTimestampGreaterThanSince(r.rating_updated_at, since)
  )

  await db
    .prepare(
      `INSERT INTO kr_sync_state (user_id, last_pull_at)
       VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET last_pull_at = excluded.last_pull_at`
    )
    .bind(userId, serverTime)
    .run()

  return {
    server_time: serverTime,
    queued_items: queueRes.results || [],
    verdict_updates,
    feynman_updates
  }
}

export interface KrSyncPushPayload {
  heartbeat_at?: string
  mac_version?: string
  cards?: Record<string, unknown>[]
  relations?: Record<string, unknown>[]
  feynman_cards?: Record<string, unknown>[]
  queue_updates?: Record<string, unknown>[]
}

interface KrQueueLiteRow {
  id: number
  normalized_url: string
  status: KrQueueStatus
  retries: number
  collection_id: number | null
  updated_at: string
}

async function executeWriteStatements(db: KrDb, statements: KrDbStatement[]): Promise<void> {
  if (statements.length === 0) return
  if (typeof db.batch === 'function') {
    for (let i = 0; i < statements.length; i += KR_SYNC_BATCH_SIZE) {
      await db.batch(statements.slice(i, i + KR_SYNC_BATCH_SIZE))
    }
    return
  }
  for (const stmt of statements) {
    await stmt.run()
  }
}

async function prefetchRelations(
  db: KrDb,
  userId: number | string,
  keys: string[]
): Promise<{ relation_key: string; verdict: KrVerdict; verdict_updated_at: string }[]> {
  if (keys.length === 0) return []
  if (keys.length > KR_PREFETCH_IN_LIMIT) {
    const res = await db
      .prepare('SELECT relation_key, verdict, verdict_updated_at FROM kr_relations WHERE user_id = ?')
      .bind(userId)
      .all<{ relation_key: string; verdict: KrVerdict; verdict_updated_at: string }>()
    return res.results || []
  }
  const chunks = chunkArray(keys, KR_D1_IN_CHUNK_SIZE)
  const settled = await Promise.all(
    chunks.map((chunk) => {
      const placeholders = chunk.map(() => '?').join(', ')
      return db
        .prepare(
          `SELECT relation_key, verdict, verdict_updated_at
           FROM kr_relations
           WHERE user_id = ? AND relation_key IN (${placeholders})`
        )
        .bind(userId, ...chunk)
        .all<{ relation_key: string; verdict: KrVerdict; verdict_updated_at: string }>()
    })
  )
  return settled.flatMap((res) => res.results || [])
}

async function prefetchFeynmanCards(
  db: KrDb,
  userId: number | string,
  quizIds: string[]
): Promise<
  {
    quiz_id: string
    attempts: number
    last_rating: '' | KrFeynmanRating
    next_review_at: string
    rating_updated_at: string
  }[]
> {
  if (quizIds.length === 0) return []
  if (quizIds.length > KR_PREFETCH_IN_LIMIT) {
    const res = await db
      .prepare(
        `SELECT quiz_id, attempts, last_rating, next_review_at, rating_updated_at
         FROM kr_feynman_cards
         WHERE user_id = ?`
      )
      .bind(userId)
      .all<{
        quiz_id: string
        attempts: number
        last_rating: '' | KrFeynmanRating
        next_review_at: string
        rating_updated_at: string
      }>()
    return res.results || []
  }
  const chunks = chunkArray(quizIds, KR_D1_IN_CHUNK_SIZE)
  const settled = await Promise.all(
    chunks.map((chunk) => {
      const placeholders = chunk.map(() => '?').join(', ')
      return db
        .prepare(
          `SELECT quiz_id, attempts, last_rating, next_review_at, rating_updated_at
           FROM kr_feynman_cards
           WHERE user_id = ? AND quiz_id IN (${placeholders})`
        )
        .bind(userId, ...chunk)
        .all<{
          quiz_id: string
          attempts: number
          last_rating: '' | KrFeynmanRating
          next_review_at: string
          rating_updated_at: string
        }>()
    })
  )
  return settled.flatMap((res) => res.results || [])
}

async function prefetchQueueRows(
  db: KrDb,
  userId: number | string,
  queueIds: number[],
  normalizedUrls: string[]
): Promise<KrQueueLiteRow[]> {
  const totalKeys = queueIds.length + normalizedUrls.length
  if (totalKeys === 0) return []

  if (totalKeys > KR_PREFETCH_IN_LIMIT) {
    const res = await db
      .prepare(
        `SELECT id, normalized_url, status, retries, collection_id, updated_at
         FROM kr_queue
         WHERE user_id = ?`
      )
      .bind(userId)
      .all<KrQueueLiteRow>()
    return res.results || []
  }

  // id 与 normalized_url 合计 <= 90 时合并为单条 OR IN 查询（1 + <=90 <= 91 参数）
  if (totalKeys <= KR_D1_IN_CHUNK_SIZE) {
    const clauses: string[] = []
    const params: unknown[] = [userId]
    if (queueIds.length > 0) {
      clauses.push(`id IN (${queueIds.map(() => '?').join(', ')})`)
      params.push(...queueIds)
    }
    if (normalizedUrls.length > 0) {
      clauses.push(`normalized_url IN (${normalizedUrls.map(() => '?').join(', ')})`)
      params.push(...normalizedUrls)
    }
    const res = await db
      .prepare(
        `SELECT id, normalized_url, status, retries, collection_id, updated_at
         FROM kr_queue
         WHERE user_id = ? AND (${clauses.join(' OR ')})`
      )
      .bind(...params)
      .all<KrQueueLiteRow>()
    return res.results || []
  }

  // 91..270 之间按 90 分片并发查 id 与 normalized_url，再按 id 去重
  const queries: Promise<{ results?: KrQueueLiteRow[] }>[] = []
  for (const chunk of chunkArray(queueIds, KR_D1_IN_CHUNK_SIZE)) {
    const placeholders = chunk.map(() => '?').join(', ')
    queries.push(
      db
        .prepare(
          `SELECT id, normalized_url, status, retries, collection_id, updated_at
           FROM kr_queue
           WHERE user_id = ? AND id IN (${placeholders})`
        )
        .bind(userId, ...chunk)
        .all<KrQueueLiteRow>()
    )
  }
  for (const chunk of chunkArray(normalizedUrls, KR_D1_IN_CHUNK_SIZE)) {
    const placeholders = chunk.map(() => '?').join(', ')
    queries.push(
      db
        .prepare(
          `SELECT id, normalized_url, status, retries, collection_id, updated_at
           FROM kr_queue
           WHERE user_id = ? AND normalized_url IN (${placeholders})`
        )
        .bind(userId, ...chunk)
        .all<KrQueueLiteRow>()
    )
  }
  const settled = await Promise.all(queries)
  const dedup = new Map<number, KrQueueLiteRow>()
  for (const res of settled) {
    for (const row of res.results || []) {
      dedup.set(row.id, row)
    }
  }
  return [...dedup.values()]
}

async function prefetchOwnedCollectionIds(
  db: KrDb,
  userId: number | string,
  colIds: number[]
): Promise<Set<number>> {
  const owned = new Set<number>()
  if (colIds.length === 0) return owned
  const chunks = chunkArray(colIds, KR_D1_IN_CHUNK_SIZE)
  const settled = await Promise.all(
    chunks.map((chunk) => {
      const placeholders = chunk.map(() => '?').join(', ')
      return db
        .prepare(`SELECT id FROM collections WHERE user_id = ? AND id IN (${placeholders})`)
        .bind(userId, ...chunk)
        .all<{ id: number }>()
    })
  )
  for (const res of settled) {
    for (const row of res.results || []) {
      owned.add(row.id)
    }
  }
  return owned
}

export async function pushKrSync(
  db: KrDb,
  userId: number | string,
  payload: KrSyncPushPayload,
  serverTime: string = nowUtcIso()
) {
  const cards = Array.isArray(payload.cards) ? payload.cards : []
  const relations = Array.isArray(payload.relations) ? payload.relations : []
  const feynmanCards = Array.isArray(payload.feynman_cards) ? payload.feynman_cards : []
  const queueUpdates = Array.isArray(payload.queue_updates) ? payload.queue_updates : []

  const totalIncomingItems =
    cards.length + relations.length + feynmanCards.length + queueUpdates.length
  if (totalIncomingItems > KR_SYNC_MAX_ITEMS) {
    throw new KrSyncLimitError(
      `单次同步条目数超限（${totalIncomingItems} > ${KR_SYNC_MAX_ITEMS}），请分批推送`
    )
  }

  // 先抽取入站有效去重 key，<=270 时按 90 分片 IN (...) 精确预取，避免增量同步全表扫描
  const incomingRelKeySet = new Set<string>()
  for (const raw of relations) {
    if (!raw || typeof raw !== 'object') continue
    const sourceCardId = asString(raw.source_card_id).trim()
    const targetCardId = asString(raw.target_card_id).trim()
    const relationTypeRaw = asString(raw.relation_type).trim() as KrRelationType
    if (!KR_RELATION_TYPES.has(relationTypeRaw)) continue
    if (!sourceCardId) continue
    if (relationTypeRaw !== 'transfer' && !targetCardId) continue
    const relationKey =
      asString(raw.relation_key).trim() || `${sourceCardId}|${targetCardId}|${relationTypeRaw}|0`
    incomingRelKeySet.add(relationKey)
  }

  const incomingQuizIdSet = new Set<string>()
  for (const raw of feynmanCards) {
    if (!raw || typeof raw !== 'object') continue
    const quizId = asString(raw.quiz_id).trim()
    const cardId = asString(raw.card_id).trim()
    if (!quizId || !cardId) continue
    incomingQuizIdSet.add(quizId)
  }

  const incomingQueueIdSet = new Set<number>()
  const incomingQueueNormUrlSet = new Set<string>()
  const incomingColIdSet = new Set<number>()
  for (const raw of queueUpdates) {
    if (!raw || typeof raw !== 'object') continue
    const cloudQueueId = parseOptionalCollectionId(raw.cloud_queue_id ?? raw.id)
    const rawUrl = sanitizeHttpUrl(raw.url)
    const normalizedUrl =
      (typeof raw.normalized_url === 'string' && raw.normalized_url.trim()) ||
      (rawUrl ? normalizeUrl(rawUrl) : '')
    const colId = parseOptionalCollectionId(raw.collection_id)
    if (cloudQueueId) incomingQueueIdSet.add(cloudQueueId)
    if (normalizedUrl) incomingQueueNormUrlSet.add(normalizedUrl)
    if (colId) incomingColIdSet.add(colId)
  }

  const [relRows, feynmanRows, queueRows, ownedCollectionIds] = await Promise.all([
    prefetchRelations(db, userId, [...incomingRelKeySet]),
    prefetchFeynmanCards(db, userId, [...incomingQuizIdSet]),
    prefetchQueueRows(db, userId, [...incomingQueueIdSet], [...incomingQueueNormUrlSet]),
    prefetchOwnedCollectionIds(db, userId, [...incomingColIdSet])
  ])

  const existingRelations = new Map<string, { verdict: KrVerdict; verdict_updated_at: string }>()
  for (const row of relRows) {
    existingRelations.set(row.relation_key, {
      verdict: row.verdict,
      verdict_updated_at: row.verdict_updated_at
    })
  }

  const existingFeynman = new Map<
    string,
    {
      attempts: number
      last_rating: '' | KrFeynmanRating
      next_review_at: string
      rating_updated_at: string
    }
  >()
  for (const row of feynmanRows) {
    existingFeynman.set(row.quiz_id, {
      attempts: row.attempts,
      last_rating: row.last_rating,
      next_review_at: row.next_review_at,
      rating_updated_at: row.rating_updated_at
    })
  }

  const existingQueueById = new Map<number, KrQueueLiteRow>()
  const existingQueueByNormUrl = new Map<string, KrQueueLiteRow>()
  for (const row of queueRows) {
    const entry: KrQueueLiteRow = { ...row }
    existingQueueById.set(entry.id, entry)
    if (entry.normalized_url) {
      existingQueueByNormUrl.set(entry.normalized_url, entry)
    }
  }

  // 循环外按需复用 7 条写 SQL 的 prepared statement，避免每条记录重复 prepare()
  type PreparedSql = ReturnType<KrDb['prepare']>
  let cardUpsertStmt: PreparedSql | null = null
  let relationUpsertStmt: PreparedSql | null = null
  let feynmanUpsertStmt: PreparedSql | null = null
  let queueUpdateByIdStmt: PreparedSql | null = null
  let queueUpdateByUrlStmt: PreparedSql | null = null
  let queueInsertStmt: PreparedSql | null = null
  let collectionReadStmt: PreparedSql | null = null

  const writeStatements: KrDbStatement[] = []
  let upsertedCards = 0
  let upsertedRelations = 0
  let upsertedFeynman = 0
  let updatedQueue = 0

  for (const raw of cards) {
    if (!raw || typeof raw !== 'object') continue
    const id = asString(raw.id).trim()
    if (!id) continue

    const sourceUrl = sanitizeHttpUrl(raw.source_url)
    const normalizedSourceUrl = sourceUrl ? normalizeUrl(sourceUrl) : ''
    // 先归一化为 string[]，一次 JSON.stringify 落库并直接复用于 search_text，消除双重序列化
    const domains = safeJsonStringArray(raw.domains_json ?? raw.domains)
    const tags = safeJsonStringArray(raw.tags_json ?? raw.tags)
    const coreMechanisms = safeJsonStringArray(raw.core_mechanisms_json ?? raw.core_mechanisms)
    const keyFacts = safeJsonStringArray(raw.key_facts_json ?? raw.key_facts)
    const implicitAssumptions = safeJsonStringArray(
      raw.implicit_assumptions_json ?? raw.implicit_assumptions
    )
    const boundaries = safeJsonStringArray(raw.boundaries_json ?? raw.boundaries)

    const domainsJson = JSON.stringify(domains)
    const tagsJson = JSON.stringify(tags)
    const coreMechanismsJson = JSON.stringify(coreMechanisms)
    const keyFactsJson = JSON.stringify(keyFacts)
    const implicitAssumptionsJson = JSON.stringify(implicitAssumptions)
    const boundariesJson = JSON.stringify(boundaries)

    const title = asString(raw.title).trim()
    const oneLiner = asString(raw.one_liner).trim()
    const author = asString(raw.author).trim()
    const userNote = asString(raw.user_note).trim()
    const rawExcerpt = asString(raw.raw_excerpt)
    const providedSearch = asString(raw.search_text).trim()
    const searchText =
      providedSearch ||
      buildCardSearchText({
        title,
        one_liner: oneLiner,
        author,
        user_note: userNote,
        raw_excerpt: rawExcerpt,
        domains,
        tags,
        core_mechanisms: coreMechanisms,
        key_facts: keyFacts,
        implicit_assumptions: implicitAssumptions,
        boundaries
      })

    const sourceType = asString(raw.source_type).trim() || detectSourceType(sourceUrl)
    const updatedAt = asString(raw.updated_at).trim() || serverTime

    if (!cardUpsertStmt) {
      cardUpsertStmt = db.prepare(
        `INSERT INTO kr_cards (
           user_id, id, slug, card_path, title, source_type, source_url, normalized_source_url, author,
           captured_at, digested_at, model, domains_json, tags_json, zpd_level,
           user_note, one_liner, core_mechanisms_json, key_facts_json,
           implicit_assumptions_json, boundaries_json, raw_excerpt, word_count,
           fetch_method, related_count, conflict_count, feynman_count, search_text, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, id) DO UPDATE SET
           slug = excluded.slug,
           card_path = excluded.card_path,
           title = excluded.title,
           source_type = excluded.source_type,
           source_url = excluded.source_url,
           normalized_source_url = excluded.normalized_source_url,
           author = excluded.author,
           captured_at = excluded.captured_at,
           digested_at = excluded.digested_at,
           model = excluded.model,
           domains_json = excluded.domains_json,
           tags_json = excluded.tags_json,
           zpd_level = excluded.zpd_level,
           user_note = excluded.user_note,
           one_liner = excluded.one_liner,
           core_mechanisms_json = excluded.core_mechanisms_json,
           key_facts_json = excluded.key_facts_json,
           implicit_assumptions_json = excluded.implicit_assumptions_json,
           boundaries_json = excluded.boundaries_json,
           raw_excerpt = excluded.raw_excerpt,
           word_count = excluded.word_count,
           fetch_method = excluded.fetch_method,
           related_count = excluded.related_count,
           conflict_count = excluded.conflict_count,
           feynman_count = excluded.feynman_count,
           search_text = excluded.search_text,
           updated_at = excluded.updated_at`
      )
    }

    writeStatements.push(
      cardUpsertStmt.bind(
        userId,
        id,
        asString(raw.slug).trim(),
        asString(raw.card_path).trim(),
        title,
        sourceType,
        sourceUrl,
        normalizedSourceUrl,
        author,
        asString(raw.captured_at).trim(),
        asString(raw.digested_at).trim(),
        asString(raw.model).trim(),
        domainsJson,
        tagsJson,
        asString(raw.zpd_level).trim(),
        userNote,
        oneLiner,
        coreMechanismsJson,
        keyFactsJson,
        implicitAssumptionsJson,
        boundariesJson,
        rawExcerpt,
        asNonNegativeInt(raw.word_count, 0),
        asString(raw.fetch_method).trim(),
        asNonNegativeInt(raw.related_count, 0),
        asNonNegativeInt(raw.conflict_count, 0),
        asNonNegativeInt(raw.feynman_count, 0),
        searchText,
        updatedAt
      )
    )
    upsertedCards++
  }

  for (const raw of relations) {
    if (!raw || typeof raw !== 'object') continue
    const sourceCardId = asString(raw.source_card_id).trim()
    const targetCardId = asString(raw.target_card_id).trim()
    const relationTypeRaw = asString(raw.relation_type).trim() as KrRelationType
    if (!KR_RELATION_TYPES.has(relationTypeRaw)) continue
    if (!sourceCardId) continue
    // transfer（跨域迁移）允许 target_card_id 为空字符串；conflict / complement 必须有双端卡 ID
    if (relationTypeRaw !== 'transfer' && !targetCardId) continue
    const relationKey =
      asString(raw.relation_key).trim() || `${sourceCardId}|${targetCardId}|${relationTypeRaw}|0`

    const conflictTypeRaw = asString(raw.conflict_type).trim() as KrConflictType
    const conflictType: KrConflictType = KR_CONFLICT_TYPES.has(conflictTypeRaw) ? conflictTypeRaw : ''
    const incomingVerdictRaw = asString(raw.verdict, 'pending').trim() as KrVerdict
    const incomingVerdict: KrVerdict = KR_VERDICTS.has(incomingVerdictRaw)
      ? incomingVerdictRaw
      : 'pending'
    const incomingVerdictUpdatedAt = asString(raw.verdict_updated_at).trim()

    // LWW（按解析后的 UTC 时间戳严格大于才允许覆写，与 Track A 对称）：
    // 若云端已有 verdict_updated_at 且入站时间戳不严格晚于云端（含相等或为空），保留云端裁决
    const existing = existingRelations.get(relationKey)
    const baselineVerdictUpdatedAt = existing?.verdict_updated_at ?? ''

    let finalVerdict: KrVerdict = incomingVerdict
    let finalVerdictUpdatedAt = incomingVerdictUpdatedAt
    if (
      existing &&
      existing.verdict_updated_at &&
      !isTimestampNewer(incomingVerdictUpdatedAt, existing.verdict_updated_at)
    ) {
      finalVerdict = existing.verdict
      finalVerdictUpdatedAt = existing.verdict_updated_at
    }
    // 同步更新内存基线，保证同一批次内出现重复 relation_key 时 LWW 语义与逐条执行一致
    existingRelations.set(relationKey, {
      verdict: finalVerdict,
      verdict_updated_at: finalVerdictUpdatedAt
    })

    const reasonsJson = toJsonStringArray(raw.reasons_json ?? raw.reasons)
    const createdAt = asString(raw.created_at).trim() || serverTime

    if (!relationUpsertStmt) {
      // ON CONFLICT 加基线时间戳乐观锁：仅当库中 verdict_updated_at 仍等于预取基线时才更新裁决，
      // 防止预取与批量落库窗口期内的并发 Web 端裁决被覆盖
      relationUpsertStmt = db.prepare(
        `INSERT INTO kr_relations (
           user_id, relation_key, source_card_id, target_card_id, relation_type,
           conflict_type, summary, reasons_json, reconciliation, transfer_domain,
           transfer_action, verdict, verdict_updated_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, relation_key) DO UPDATE SET
           source_card_id = excluded.source_card_id,
           target_card_id = excluded.target_card_id,
           relation_type = excluded.relation_type,
           conflict_type = excluded.conflict_type,
           summary = excluded.summary,
           reasons_json = excluded.reasons_json,
           reconciliation = excluded.reconciliation,
           transfer_domain = excluded.transfer_domain,
           transfer_action = excluded.transfer_action,
           verdict = CASE
             WHEN kr_relations.verdict_updated_at = ? THEN excluded.verdict
             ELSE kr_relations.verdict
           END,
           verdict_updated_at = CASE
             WHEN kr_relations.verdict_updated_at = ? THEN excluded.verdict_updated_at
             ELSE kr_relations.verdict_updated_at
           END,
           created_at = CASE WHEN kr_relations.created_at != '' THEN kr_relations.created_at ELSE excluded.created_at END`
      )
    }

    writeStatements.push(
      relationUpsertStmt.bind(
        userId,
        relationKey,
        sourceCardId,
        targetCardId,
        relationTypeRaw,
        conflictType,
        asString(raw.summary).trim(),
        reasonsJson,
        asString(raw.reconciliation).trim(),
        asString(raw.transfer_domain).trim(),
        asString(raw.transfer_action).trim(),
        finalVerdict,
        finalVerdictUpdatedAt,
        createdAt,
        baselineVerdictUpdatedAt,
        baselineVerdictUpdatedAt
      )
    )
    upsertedRelations++
  }

  for (const raw of feynmanCards) {
    if (!raw || typeof raw !== 'object') continue
    const quizId = asString(raw.quiz_id).trim()
    const cardId = asString(raw.card_id).trim()
    if (!quizId || !cardId) continue

    const incomingRatingRaw = asString(raw.last_rating).trim()
    const incomingRating: '' | KrFeynmanRating = KR_FEYNMAN_RATINGS.has(
      incomingRatingRaw as KrFeynmanRating
    )
      ? (incomingRatingRaw as KrFeynmanRating)
      : ''
    const incomingAttempts = asNonNegativeInt(raw.attempts, 0)
    const incomingNextReviewAt = asString(raw.next_review_at).trim()
    const incomingRatingUpdatedAt = asString(raw.rating_updated_at).trim()

    // LWW（按解析后的 UTC 时间戳严格大于才允许覆写，与 Track A 对称）：
    // 若云端已有 rating_updated_at 且入站时间戳不严格晚于云端（含相等或为空），保留云端复习进度
    const existing = existingFeynman.get(quizId)
    const baselineRatingUpdatedAt = existing?.rating_updated_at ?? ''

    let finalAttempts = incomingAttempts
    let finalRating: '' | KrFeynmanRating = incomingRating
    let finalNextReviewAt = incomingNextReviewAt
    let finalRatingUpdatedAt = incomingRatingUpdatedAt

    if (
      existing &&
      existing.rating_updated_at &&
      !isTimestampNewer(incomingRatingUpdatedAt, existing.rating_updated_at)
    ) {
      finalAttempts = existing.attempts
      finalRating = existing.last_rating
      finalNextReviewAt = existing.next_review_at
      finalRatingUpdatedAt = existing.rating_updated_at
    }
    // 同步更新内存基线，保证同一批次内出现重复 quiz_id 时 LWW 语义与逐条执行一致
    existingFeynman.set(quizId, {
      attempts: finalAttempts,
      last_rating: finalRating,
      next_review_at: finalNextReviewAt,
      rating_updated_at: finalRatingUpdatedAt
    })

    const rubricJson = toJsonStringArray(raw.rubric_json ?? raw.rubric)
    const createdAt = asString(raw.created_at).trim() || serverTime

    if (!feynmanUpsertStmt) {
      // ON CONFLICT 基线时间戳乐观锁：保护预取期间的并发 Web 端费曼自评不被覆盖
      feynmanUpsertStmt = db.prepare(
        `INSERT INTO kr_feynman_cards (
           user_id, quiz_id, card_id, question, reference_answer, rubric_json,
           attempts, last_rating, next_review_at, rating_updated_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, quiz_id) DO UPDATE SET
           card_id = excluded.card_id,
           question = excluded.question,
           reference_answer = excluded.reference_answer,
           rubric_json = excluded.rubric_json,
           attempts = CASE
             WHEN kr_feynman_cards.rating_updated_at = ? THEN excluded.attempts
             ELSE kr_feynman_cards.attempts
           END,
           last_rating = CASE
             WHEN kr_feynman_cards.rating_updated_at = ? THEN excluded.last_rating
             ELSE kr_feynman_cards.last_rating
           END,
           next_review_at = CASE
             WHEN kr_feynman_cards.rating_updated_at = ? THEN excluded.next_review_at
             ELSE kr_feynman_cards.next_review_at
           END,
           rating_updated_at = CASE
             WHEN kr_feynman_cards.rating_updated_at = ? THEN excluded.rating_updated_at
             ELSE kr_feynman_cards.rating_updated_at
           END,
           created_at = CASE WHEN kr_feynman_cards.created_at != '' THEN kr_feynman_cards.created_at ELSE excluded.created_at END`
      )
    }

    writeStatements.push(
      feynmanUpsertStmt.bind(
        userId,
        quizId,
        cardId,
        asString(raw.question).trim(),
        asString(raw.reference_answer).trim(),
        rubricJson,
        finalAttempts,
        finalRating,
        finalNextReviewAt,
        finalRatingUpdatedAt,
        createdAt,
        baselineRatingUpdatedAt,
        baselineRatingUpdatedAt,
        baselineRatingUpdatedAt,
        baselineRatingUpdatedAt
      )
    )
    upsertedFeynman++
  }

  const markedReadCollections = new Set<number>()
  for (const raw of queueUpdates) {
    if (!raw || typeof raw !== 'object') continue
    const cloudQueueId = parseOptionalCollectionId(raw.cloud_queue_id ?? raw.id)
    const rawUrl = sanitizeHttpUrl(raw.url)
    const normalizedUrl =
      (typeof raw.normalized_url === 'string' && raw.normalized_url.trim()) ||
      (rawUrl ? normalizeUrl(rawUrl) : '')
    const statusRaw = asString(raw.status, 'done').trim() as KrQueueStatus
    const status: KrQueueStatus = KR_QUEUE_STATUSES.has(statusRaw) ? statusRaw : 'done'
    const errorMessage = asString(raw.error_message).trim()
    const retries = raw.retries !== undefined ? asNonNegativeInt(raw.retries, 0) : null
    const cardId = asString(raw.card_id).trim()
    const title = asString(raw.title).trim()
    const userNote = asString(raw.user_note).trim()
    const rawUpdatedAt = asString(raw.updated_at).trim()
    const updatedAt = rawUpdatedAt || serverTime
    const incomingCollectionId = parseOptionalCollectionId(raw.collection_id)

    let existing: KrQueueLiteRow | null = null
    if (cloudQueueId) {
      existing = existingQueueById.get(cloudQueueId) ?? null
    }
    if (!existing && normalizedUrl) {
      existing = existingQueueByNormUrl.get(normalizedUrl) ?? null
    }

    let effectiveCollectionId: number | null = existing?.collection_id ?? null

    if (existing) {
      // 状态机防旧更新：
      // 1) 终态 done 优先：入站 status === 'done' 且现有非 done 时绝不因历史 digested_at 跳过
      // 2) 防止 done 回退：现有已是 done 且入站非 done 时，仅入站时间戳严格晚于现有 updated_at 才允许变更
      // 3) 精确保护 Web 重试：仅现有为 queued 且入站非 done 时按秒级对齐比对，避免同秒 .000 vs .789Z 误杀
      if (existing.status === 'done' && status !== 'done') {
        if (!rawUpdatedAt || !isTimestampNewer(rawUpdatedAt, existing.updated_at)) {
          continue
        }
      } else if (existing.status === 'queued' && status !== 'done') {
        const existingMs = parseUtcTimestampMs(existing.updated_at)
        const incomingMs = parseUtcTimestampMs(rawUpdatedAt)
        if (existingMs !== null && incomingMs !== null) {
          const floorSec = Math.floor(existingMs / 1000) * 1000
          if (incomingMs < floorSec || (existing.retries > 0 && incomingMs <= floorSec)) {
            continue
          }
        } else if (!rawUpdatedAt && existing.updated_at && isTimestampNewer(existing.updated_at, serverTime)) {
          continue
        }
      }

      const effectiveUpdatedAt =
        status === 'done' && existing.status !== 'done'
          ? isTimestampNewer(updatedAt, existing.updated_at)
            ? updatedAt
            : serverTime
          : updatedAt

      if (!effectiveCollectionId && incomingCollectionId && ownedCollectionIds.has(incomingCollectionId)) {
        effectiveCollectionId = incomingCollectionId
      }

      const nextRetries = retries !== null ? retries : existing.retries
      if (existing.id > 0) {
        if (!queueUpdateByIdStmt) {
          queueUpdateByIdStmt = db.prepare(
            `UPDATE kr_queue
             SET status = ?,
                 error_message = ?,
                 retries = ?,
                 card_id = CASE WHEN ? != '' THEN ? ELSE card_id END,
                 title = CASE WHEN ? != '' THEN ? ELSE title END,
                 collection_id = COALESCE(collection_id, ?),
                 updated_at = ?
             WHERE id = ? AND user_id = ?`
          )
        }
        writeStatements.push(
          queueUpdateByIdStmt.bind(
            status,
            errorMessage,
            nextRetries,
            cardId,
            cardId,
            title,
            title,
            effectiveCollectionId,
            effectiveUpdatedAt,
            existing.id,
            userId
          )
        )
      } else {
        if (!queueUpdateByUrlStmt) {
          queueUpdateByUrlStmt = db.prepare(
            `UPDATE kr_queue
             SET status = ?,
                 error_message = ?,
                 retries = ?,
                 card_id = CASE WHEN ? != '' THEN ? ELSE card_id END,
                 title = CASE WHEN ? != '' THEN ? ELSE title END,
                 collection_id = COALESCE(collection_id, ?),
                 updated_at = ?
             WHERE user_id = ? AND normalized_url = ?`
          )
        }
        writeStatements.push(
          queueUpdateByUrlStmt.bind(
            status,
            errorMessage,
            nextRetries,
            cardId,
            cardId,
            title,
            title,
            effectiveCollectionId,
            effectiveUpdatedAt,
            userId,
            existing.normalized_url
          )
        )
      }
      existing.status = status
      existing.retries = nextRetries
      existing.collection_id = existing.collection_id ?? effectiveCollectionId
      existing.updated_at = effectiveUpdatedAt
      updatedQueue++
    } else if (rawUrl && normalizedUrl) {
      const validCollectionId =
        incomingCollectionId && ownedCollectionIds.has(incomingCollectionId) ? incomingCollectionId : null
      effectiveCollectionId = validCollectionId
      const sourceType = asString(raw.source_type).trim() || detectSourceType(rawUrl)
      const createdAt = asString(raw.created_at).trim() || updatedAt
      const initialRetries = retries !== null ? retries : 0

      if (!queueInsertStmt) {
        queueInsertStmt = db.prepare(
          `INSERT INTO kr_queue (
             user_id, url, normalized_url, source_type, user_note, title,
             status, error_message, retries, card_id, collection_id, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, normalized_url) DO UPDATE SET
             status = excluded.status,
             error_message = excluded.error_message,
             retries = excluded.retries,
             card_id = CASE WHEN excluded.card_id != '' THEN excluded.card_id ELSE kr_queue.card_id END,
             title = CASE WHEN excluded.title != '' THEN excluded.title ELSE kr_queue.title END,
             collection_id = COALESCE(kr_queue.collection_id, excluded.collection_id),
             updated_at = excluded.updated_at`
        )
      }
      writeStatements.push(
        queueInsertStmt.bind(
          userId,
          rawUrl,
          normalizedUrl,
          sourceType,
          userNote,
          title,
          status,
          errorMessage,
          initialRetries,
          cardId,
          validCollectionId,
          createdAt,
          updatedAt
        )
      )
      existingQueueByNormUrl.set(normalizedUrl, {
        id: -1,
        normalized_url: normalizedUrl,
        status,
        retries: initialRetries,
        collection_id: validCollectionId,
        updated_at: updatedAt
      })
      updatedQueue++
    } else {
      continue
    }

    if (status === 'done' && effectiveCollectionId && !markedReadCollections.has(effectiveCollectionId)) {
      markedReadCollections.add(effectiveCollectionId)
      if (!collectionReadStmt) {
        collectionReadStmt = db.prepare('UPDATE collections SET is_read = 1 WHERE id = ? AND user_id = ?')
      }
      writeStatements.push(collectionReadStmt.bind(effectiveCollectionId, userId))
    }
  }

  // 写语句上限按业务数据语句计（在追加末尾 1 条 kr_sync_state 元数据 upsert 前校验，避免恰好 1000 条有效数据误报 413）
  if (writeStatements.length > KR_SYNC_MAX_WRITE_STATEMENTS) {
    throw new KrSyncLimitError(
      `单次同步写语句数超限（${writeStatements.length} > ${KR_SYNC_MAX_WRITE_STATEMENTS}），请分批推送`
    )
  }

  const macHeartbeatAt = asString(payload.heartbeat_at).trim() || serverTime
  const macVersion = asString(payload.mac_version).trim()

  writeStatements.push(
    db
      .prepare(
        `INSERT INTO kr_sync_state (user_id, last_push_at, mac_heartbeat_at, mac_version)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           last_push_at = excluded.last_push_at,
           mac_heartbeat_at = CASE WHEN excluded.mac_heartbeat_at != '' THEN excluded.mac_heartbeat_at ELSE kr_sync_state.mac_heartbeat_at END,
           mac_version = CASE WHEN excluded.mac_version != '' THEN excluded.mac_version ELSE kr_sync_state.mac_version END`
      )
      .bind(userId, serverTime, macHeartbeatAt, macVersion)
  )

  await executeWriteStatements(db, writeStatements)

  return {
    ok: true,
    upserted_cards: upsertedCards,
    upserted_relations: upsertedRelations,
    upserted_feynman: upsertedFeynman,
    updated_queue: updatedQueue,
    server_time: serverTime
  }
}

// ============================================================
// B. Browser User APIs
// ============================================================

export async function getKrOverview(
  db: KrDb,
  userId: number | string,
  nowMs: number = Date.now()
) {
  const [cardsRes, activeConflictsRow, feynmanRes, queueRes, syncState] = await Promise.all([
    db
      .prepare('SELECT id, source_type, domains_json, digested_at, updated_at FROM kr_cards WHERE user_id = ?')
      .bind(userId)
      .all<{
        id: string
        source_type: string
        domains_json: string
        digested_at: string
        updated_at: string
      }>(),
    // 严格校验两端卡片均存在且 verdict = 'pending' 的有效活跃冲突
    db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM kr_relations r
         INNER JOIN kr_cards s ON s.user_id = r.user_id AND s.id = r.source_card_id
         INNER JOIN kr_cards t ON t.user_id = r.user_id AND t.id = r.target_card_id
         WHERE r.user_id = ? AND r.relation_type = 'conflict' AND r.verdict = 'pending'`
      )
      .bind(userId)
      .first<{ cnt: number }>(),
    db
      .prepare('SELECT attempts, last_rating, next_review_at FROM kr_feynman_cards WHERE user_id = ?')
      .bind(userId)
      .all<{ attempts: number; last_rating: string; next_review_at: string }>(),
    // 使用 SQL GROUP BY status 聚合队列计数，避免全表拉回 Worker
    db
      .prepare('SELECT status, COUNT(*) AS cnt FROM kr_queue WHERE user_id = ? GROUP BY status')
      .bind(userId)
      .all<{ status: KrQueueStatus; cnt: number }>(),
    getSyncState(db, userId)
  ])

  const cards = cardsRes.results || []
  const sevenDaysAgoMs = nowMs - 7 * 24 * 60 * 60 * 1000
  let recent7dCards = 0
  const domainCounts = new Map<string, number>()
  const platformCounts = new Map<string, number>()

  for (const c of cards) {
    const ts = parseUtcTimestampMs(c.digested_at || c.updated_at)
    if (ts !== null && ts >= sevenDaysAgoMs) recent7dCards++

    const p = c.source_type || 'web'
    platformCounts.set(p, (platformCounts.get(p) || 0) + 1)

    for (const d of safeJsonStringArray(c.domains_json)) {
      domainCounts.set(d, (domainCounts.get(d) || 0) + 1)
    }
  }

  const feynmanList = feynmanRes.results || []
  const dueFeynman = feynmanList.filter((f) => isFeynmanDue(f, nowMs)).length

  let queued = 0
  let processing = 0
  let done = 0
  let failed = 0
  for (const q of queueRes.results || []) {
    const cnt = Number(q.cnt || 0)
    if (q.status === 'queued') queued += cnt
    else if (q.status === 'fetching' || q.status === 'digesting') processing += cnt
    else if (q.status === 'done') done += cnt
    else if (q.status === 'failed') failed += cnt
  }

  const domains = [...domainCounts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => (b.count === a.count ? a.name.localeCompare(b.name) : b.count - a.count))

  const platforms = [...platformCounts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => (b.count === a.count ? a.name.localeCompare(b.name) : b.count - a.count))

  return {
    total_cards: cards.length,
    recent_7d_cards: recent7dCards,
    active_conflicts: Number(activeConflictsRow?.cnt || 0),
    due_feynman: dueFeynman,
    total_feynman: feynmanList.length,
    queued_count: queued + processing,
    queue_breakdown: { queued, processing, done, failed },
    domains,
    platforms,
    sync_state: syncState
  }
}

export interface ListCardsQuery {
  q?: string
  domains?: string[]
  platforms?: string[]
  days?: number | null
  date_from?: string
  date_to?: string
  conflicts_only?: boolean
  sort?: 'recent' | 'relevance' | 'conflicts'
  limit?: number
  offset?: number
}

export async function listKrCards(
  db: KrDb,
  userId: number | string,
  query: ListCardsQuery,
  nowMs: number = Date.now()
) {
  const terms = tokenizeSearchQuery(query.q || '')
  const domainFilters = [
    ...new Set((query.domains || []).map((d) => d.trim().toLowerCase()).filter(Boolean))
  ].slice(0, MAX_SQL_FILTER_FACETS)
  const platformFilters = [
    ...new Set((query.platforms || []).map((p) => p.trim().toLowerCase()).filter(Boolean))
  ].slice(0, MAX_SQL_FILTER_FACETS)

  const minDaysMs = query.days && query.days > 0 ? nowMs - query.days * 24 * 60 * 60 * 1000 : null
  const fromMs = query.date_from ? parseUtcTimestampMs(`${query.date_from}T00:00:00Z`) : null
  const toMs = query.date_to ? parseUtcTimestampMs(`${query.date_to}T23:59:59.999Z`) : null
  const effectiveMinMs =
    minDaysMs !== null && fromMs !== null
      ? Math.max(minDaysMs, fromMs)
      : (minDaysMs ?? fromMs)

  // 将 source_type、domain、日期区间、conflicts_only、LIKE 关键词粗筛全部下推到 SQL，
  // 排除大字段 raw_excerpt，并先完成分页再对当前页做精排与 <mark> 高亮
  const whereClauses: string[] = ['user_id = ?']
  const whereParams: unknown[] = [userId]

  if (platformFilters.length > 0) {
    whereClauses.push(`LOWER(source_type) IN (${platformFilters.map(() => '?').join(', ')})`)
    whereParams.push(...platformFilters)
  }

  if (domainFilters.length > 0) {
    whereClauses.push(
      `json_valid(domains_json) AND EXISTS (
        SELECT 1 FROM json_each(domains_json)
        WHERE LOWER(CAST(value AS TEXT)) IN (${domainFilters.map(() => '?').join(', ')})
      )`
    )
    whereParams.push(...domainFilters)
  }

  // 统一使用 SQLite julianday(...) 解析 digested_at / updated_at（兼容 +08:00 偏移、纯日期 YYYY-MM-DD、空格分隔时间，
  // 无效或空时间戳兜底为 0），避免原始字符串比较导致时区/格式漏筛与排序错位
  const cardTsJulianExpr =
    "COALESCE(julianday(NULLIF(digested_at, '')), julianday(NULLIF(updated_at, '')), 0)"

  if (effectiveMinMs !== null) {
    whereClauses.push(`${cardTsJulianExpr} >= julianday(?)`)
    whereParams.push(new Date(effectiveMinMs).toISOString())
  }

  if (toMs !== null) {
    whereClauses.push(`${cardTsJulianExpr} < julianday(?)`)
    whereParams.push(new Date(toMs + 1).toISOString())
  }

  if (query.conflicts_only) {
    whereClauses.push(
      `EXISTS (
        SELECT 1
        FROM kr_relations r
        INNER JOIN kr_cards s ON s.user_id = r.user_id AND s.id = r.source_card_id
        INNER JOIN kr_cards t ON t.user_id = r.user_id AND t.id = r.target_card_id
        WHERE r.user_id = kr_cards.user_id
          AND r.relation_type = 'conflict'
          AND (r.source_card_id = kr_cards.id OR r.target_card_id = kr_cards.id)
      )`
    )
  }

  for (const rawTerm of terms) {
    const pattern = `%${escapeSqlLike(rawTerm.toLowerCase())}%`
    whereClauses.push(
      "LOWER(CASE WHEN search_text != '' THEN search_text ELSE title || ' ' || one_liner || ' ' || domains_json || ' ' || tags_json END) LIKE ? ESCAPE '\\'"
    )
    whereParams.push(pattern)
  }

  const whereSql = whereClauses.join(' AND ')
  const sortMode = query.sort || (terms.length > 0 ? 'relevance' : 'recent')
  const limit = Math.min(Math.max(query.limit ?? 30, 1), 100)
  const offset = Math.max(query.offset ?? 0, 0)

  const orderParams: unknown[] = []
  let orderSql = `${cardTsJulianExpr} DESC, id DESC`
  if (sortMode === 'conflicts') {
    orderSql = `(
      SELECT COUNT(*)
      FROM kr_relations r
      INNER JOIN kr_cards s ON s.user_id = r.user_id AND s.id = r.source_card_id
      INNER JOIN kr_cards t ON t.user_id = r.user_id AND t.id = r.target_card_id
      WHERE r.user_id = kr_cards.user_id
        AND r.relation_type = 'conflict'
        AND r.verdict = 'pending'
        AND (r.source_card_id = kr_cards.id OR r.target_card_id = kr_cards.id)
    ) DESC, (
      SELECT COUNT(*)
      FROM kr_relations r
      INNER JOIN kr_cards s ON s.user_id = r.user_id AND s.id = r.source_card_id
      INNER JOIN kr_cards t ON t.user_id = r.user_id AND t.id = r.target_card_id
      WHERE r.user_id = kr_cards.user_id
        AND r.relation_type = 'conflict'
        AND (r.source_card_id = kr_cards.id OR r.target_card_id = kr_cards.id)
    ) DESC, ${cardTsJulianExpr} DESC, id DESC`
  } else if (sortMode === 'relevance' && terms.length > 0) {
    const scoreTerms = terms.slice(0, MAX_SQL_RELEVANCE_TERMS)
    const scoreExprs: string[] = []
    for (const t of scoreTerms) {
      const pattern = `%${escapeSqlLike(t.toLowerCase())}%`
      scoreExprs.push("(CASE WHEN LOWER(title) LIKE ? ESCAPE '\\' THEN 10 ELSE 0 END)")
      orderParams.push(pattern)
      scoreExprs.push("(CASE WHEN LOWER(one_liner) LIKE ? ESCAPE '\\' THEN 6 ELSE 0 END)")
      orderParams.push(pattern)
    }
    orderSql = `(${scoreExprs.join(' + ')}) DESC, ${cardTsJulianExpr} DESC, id DESC`
  }

  // 无检索词时连 search_text 也一并排除；有检索词时仅取 search_text 供当前页片段高亮，始终排除 raw_excerpt
  const selectCols = terms.length > 0 ? `${KR_CARD_LIST_COLUMNS}, search_text` : KR_CARD_LIST_COLUMNS

  const [countRow, pageRes] = await Promise.all([
    db
      .prepare(`SELECT COUNT(*) AS total FROM kr_cards WHERE ${whereSql}`)
      .bind(...whereParams)
      .first<{ total: number }>(),
    db
      .prepare(`SELECT ${selectCols} FROM kr_cards WHERE ${whereSql} ORDER BY ${orderSql} LIMIT ? OFFSET ?`)
      .bind(...whereParams, ...orderParams, limit, offset)
      .all<KrCardListDbRow>()
  ])

  const pageRows = pageRes.results || []
  const pageIds = pageRows.map((r) => r.id)

  // 仅查询当前页卡片涉及的冲突计数（每片 45 个 id -> 1 + 45*2 = 91 <= 100 参数）
  const activeConflictByCard = new Map<string, number>()
  const totalConflictByCard = new Map<string, number>()
  if (pageIds.length > 0) {
    const pageIdSet = new Set(pageIds)
    const conflictChunks = chunkArray(pageIds, 45)
    const settledConflicts = await Promise.all(
      conflictChunks.map((chunk) => {
        const ph = chunk.map(() => '?').join(', ')
        return db
          .prepare(
            `SELECT r.relation_key, r.source_card_id, r.target_card_id, r.verdict
             FROM kr_relations r
             INNER JOIN kr_cards s ON s.user_id = r.user_id AND s.id = r.source_card_id
             INNER JOIN kr_cards t ON t.user_id = r.user_id AND t.id = r.target_card_id
             WHERE r.user_id = ? AND r.relation_type = 'conflict'
               AND (r.source_card_id IN (${ph}) OR r.target_card_id IN (${ph}))`
          )
          .bind(userId, ...chunk, ...chunk)
          .all<{ relation_key: string; source_card_id: string; target_card_id: string; verdict: KrVerdict }>()
      })
    )
    const seenRelKeys = new Set<string>()
    for (const res of settledConflicts) {
      for (const r of res.results || []) {
        if (seenRelKeys.has(r.relation_key)) continue
        seenRelKeys.add(r.relation_key)
        if (pageIdSet.has(r.source_card_id)) {
          totalConflictByCard.set(r.source_card_id, (totalConflictByCard.get(r.source_card_id) || 0) + 1)
          if (r.verdict === 'pending') {
            activeConflictByCard.set(
              r.source_card_id,
              (activeConflictByCard.get(r.source_card_id) || 0) + 1
            )
          }
        }
        if (pageIdSet.has(r.target_card_id)) {
          totalConflictByCard.set(r.target_card_id, (totalConflictByCard.get(r.target_card_id) || 0) + 1)
          if (r.verdict === 'pending') {
            activeConflictByCard.set(
              r.target_card_id,
              (activeConflictByCard.get(r.target_card_id) || 0) + 1
            )
          }
        }
      }
    }
  }

  interface ScoredEntry {
    card: KrCardDto
    score: number
    sortTs: number
  }

  const scored: ScoredEntry[] = []
  for (const row of pageRows) {
    const activeConflicts = activeConflictByCard.get(row.id) || 0
    const liveConflicts = totalConflictByCard.get(row.id) || 0
    const dto = mapCardRow(row, activeConflicts)
    dto.conflict_count = Math.max(liveConflicts, activeConflicts)

    const cardTs = parseUtcTimestampMs(dto.digested_at) ?? parseUtcTimestampMs(dto.updated_at) ?? 0
    const haystack =
      row.search_text || `${dto.title}\n${dto.one_liner}\n${dto.domains.join(' ')}\n${dto.tags.join(' ')}`

    dto.title_highlight = highlightPlainText(dto.title, terms)
    const snippetSource =
      terms.length > 0 && !matchesAllTerms(dto.one_liner, terms) ? haystack : dto.one_liner || haystack
    dto.snippet_html = buildHighlightedSnippet(snippetSource, terms, 200)

    const score = scoreCardRelevance(
      {
        title: dto.title,
        one_liner: dto.one_liner,
        domains: dto.domains,
        tags: dto.tags,
        search_text: haystack
      },
      terms
    )

    scored.push({ card: dto, score, sortTs: cardTs })
  }

  scored.sort((a, b) => {
    if (sortMode === 'relevance') {
      if (b.score !== a.score) return b.score - a.score
      return b.sortTs - a.sortTs
    }
    if (sortMode === 'conflicts') {
      if (b.card.active_conflict_count !== a.card.active_conflict_count) {
        return b.card.active_conflict_count - a.card.active_conflict_count
      }
      if (b.card.conflict_count !== a.card.conflict_count) {
        return b.card.conflict_count - a.card.conflict_count
      }
      return b.sortTs - a.sortTs
    }
    return b.sortTs - a.sortTs
  })

  return {
    total: Number(countRow?.total || 0),
    limit,
    offset,
    cards: scored.map((m) => m.card)
  }
}

async function fetchCardMapByIds(
  db: KrDb,
  userId: number | string,
  cardIds: string[]
): Promise<Map<string, KrCardDto>> {
  const cardMap = new Map<string, KrCardDto>()
  if (cardIds.length === 0) return cardMap
  const chunks = chunkArray(cardIds, KR_D1_IN_CHUNK_SIZE)
  const settled = await Promise.all(
    chunks.map((chunk) => {
      const placeholders = chunk.map(() => '?').join(', ')
      return db
        .prepare(
          `SELECT ${KR_CARD_LIST_COLUMNS}
           FROM kr_cards
           WHERE user_id = ? AND id IN (${placeholders})`
        )
        .bind(userId, ...chunk)
        .all<KrCardListDbRow>()
    })
  )
  for (const res of settled) {
    for (const row of res.results || []) {
      cardMap.set(row.id, mapCardRow(row))
    }
  }
  return cardMap
}

export async function getKrCardDetail(db: KrDb, userId: number | string, cardId: string) {
  const row = await db
    .prepare('SELECT * FROM kr_cards WHERE user_id = ? AND id = ?')
    .bind(userId, cardId)
    .first<KrCardDbRow>()
  if (!row) return null

  const [relRes, feynmanRes, orderRes] = await Promise.all([
    db
      .prepare(
        `SELECT * FROM kr_relations
         WHERE user_id = ? AND (source_card_id = ? OR target_card_id = ?)
         ORDER BY created_at DESC`
      )
      .bind(userId, cardId, cardId)
      .all<KrRelationDbRow>(),
    db
      .prepare('SELECT * FROM kr_feynman_cards WHERE user_id = ? AND card_id = ? ORDER BY created_at ASC')
      .bind(userId, cardId)
      .all<KrFeynmanDbRow>(),
    db
      .prepare('SELECT id FROM kr_cards WHERE user_id = ? ORDER BY digested_at DESC, updated_at DESC, id DESC')
      .bind(userId)
      .all<{ id: string }>()
  ])

  const relRows = relRes.results || []
  const peerIds = new Set<string>()
  for (const r of relRows) {
    if (r.source_card_id && r.source_card_id !== cardId) peerIds.add(r.source_card_id)
    if (r.target_card_id && r.target_card_id !== cardId) peerIds.add(r.target_card_id)
  }

  // 按 90 分片并发查询关联 peer 卡片且排除 raw_excerpt / search_text 大字段
  const peerMap = await fetchCardMapByIds(db, userId, [...peerIds])

  const activeConflicts = relRows.filter(
    (r) =>
      r.relation_type === 'conflict' &&
      r.verdict === 'pending' &&
      (r.source_card_id === cardId ? peerMap.has(r.target_card_id) : peerMap.has(r.source_card_id))
  ).length

  const card = mapCardRow(row, activeConflicts)
  const relations = relRows
    .map((r) => {
      const peerId = r.source_card_id === cardId ? r.target_card_id : r.source_card_id
      const peerCard = peerId ? peerMap.get(peerId) || null : null
      // transfer 允许 target_card_id 为空（此时 peer_card 为 null）；其他关系必须两端卡片均存在
      if (!peerCard && !(r.relation_type === 'transfer' && !peerId)) return null
      return {
        relation_key: r.relation_key,
        source_card_id: r.source_card_id,
        target_card_id: r.target_card_id,
        relation_type: r.relation_type,
        conflict_type: r.conflict_type,
        summary: r.summary,
        reasons: safeJsonStringArray(r.reasons_json),
        reconciliation: r.reconciliation,
        transfer_domain: r.transfer_domain,
        transfer_action: r.transfer_action,
        verdict: r.verdict,
        verdict_updated_at: r.verdict_updated_at,
        created_at: r.created_at,
        peer_card: peerCard
      }
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)

  const feynmanCards = (feynmanRes.results || []).map((f) => ({
    quiz_id: f.quiz_id,
    card_id: f.card_id,
    question: f.question,
    reference_answer: f.reference_answer,
    rubric: safeJsonStringArray(f.rubric_json),
    attempts: f.attempts,
    last_rating: f.last_rating,
    next_review_at: f.next_review_at,
    rating_updated_at: f.rating_updated_at,
    created_at: f.created_at
  }))

  const orderedIds = (orderRes.results || []).map((r) => r.id)
  const idx = orderedIds.indexOf(cardId)
  const prevId = idx > 0 ? orderedIds[idx - 1] : null
  const nextId = idx >= 0 && idx < orderedIds.length - 1 ? orderedIds[idx + 1] : null

  return {
    card,
    relations,
    conflicts: relations.filter((r) => r.relation_type === 'conflict'),
    feynman_cards: feynmanCards,
    prev_id: prevId,
    next_id: nextId
  }
}

export async function listKrConflictsAndRelations(
  db: KrDb,
  userId: number | string,
  verdictFilter?: string
) {
  const relRes = await db
    .prepare('SELECT * FROM kr_relations WHERE user_id = ? ORDER BY created_at DESC')
    .bind(userId)
    .all<KrRelationDbRow>()

  const relRows = relRes.results || []
  const referencedCardIds = new Set<string>()
  for (const r of relRows) {
    if (r.source_card_id) referencedCardIds.add(r.source_card_id)
    if (r.target_card_id) referencedCardIds.add(r.target_card_id)
  }

  // 仅查询 kr_relations 实际引用的 card_id 集合，并排除 raw_excerpt / search_text
  const cardMap = await fetchCardMapByIds(db, userId, [...referencedCardIds])

  const allValid = relRows
    .map((r) => {
      const sourceCard = cardMap.get(r.source_card_id)
      if (!sourceCard) return null
      const targetCard = r.target_card_id ? cardMap.get(r.target_card_id) || null : null
      // conflict / complement 严格要求两端卡片均存在；transfer 允许 target_card_id === ''（target_card 为 null）
      if (r.relation_type !== 'transfer' && !targetCard) return null
      if (r.relation_type === 'transfer' && r.target_card_id && !targetCard) return null
      return {
        relation_key: r.relation_key,
        source_card_id: r.source_card_id,
        target_card_id: r.target_card_id,
        relation_type: r.relation_type,
        conflict_type: r.conflict_type,
        summary: r.summary,
        reasons: safeJsonStringArray(r.reasons_json),
        reconciliation: r.reconciliation,
        transfer_domain: r.transfer_domain,
        transfer_action: r.transfer_action,
        verdict: r.verdict,
        verdict_updated_at: r.verdict_updated_at,
        created_at: r.created_at,
        source_card: sourceCard,
        target_card: targetCard
      }
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)

  const allConflicts = allValid.filter((r) => r.relation_type === 'conflict')
  const relations = allValid.filter((r) => r.relation_type !== 'conflict')

  const vf = (verdictFilter || '').trim().toLowerCase()
  const filteredConflicts =
    vf && vf !== 'all' && KR_VERDICTS.has(vf as KrVerdict)
      ? allConflicts.filter((c) => c.verdict === vf)
      : allConflicts

  const stats = {
    total_conflicts: allConflicts.length,
    pending: allConflicts.filter((c) => c.verdict === 'pending').length,
    coexist: allConflicts.filter((c) => c.verdict === 'coexist').length,
    supersede: allConflicts.filter((c) => c.verdict === 'supersede').length,
    total_relations: relations.length
  }

  return {
    conflicts: filteredConflicts,
    relations,
    stats
  }
}

export async function updateRelationVerdict(
  db: KrDb,
  userId: number | string,
  relationKey: string,
  verdict: string,
  nowIso: string = nowUtcIso()
): Promise<
  | { ok: true; relation: { relation_key: string; verdict: KrVerdict; verdict_updated_at: string } }
  | { ok: false; status: number; error: string }
> {
  const key = relationKey.trim()
  const v = verdict.trim() as KrVerdict
  if (!key) return { ok: false, status: 400, error: 'relation_key 不能为空' }
  if (!KR_VERDICTS.has(v)) {
    return { ok: false, status: 400, error: 'verdict 仅允许 coexist、supersede 或 pending' }
  }

  const res = await db
    .prepare(
      `UPDATE kr_relations
       SET verdict = ?, verdict_updated_at = ?
       WHERE user_id = ? AND relation_key = ?`
    )
    .bind(v, nowIso, userId, key)
    .run()

  if (!res.meta.changes) {
    return { ok: false, status: 404, error: '关联记录不存在' }
  }

  return {
    ok: true,
    relation: {
      relation_key: key,
      verdict: v,
      verdict_updated_at: nowIso
    }
  }
}

export async function listKrReviewCards(
  db: KrDb,
  userId: number | string,
  options: { onlyMissed?: boolean; dueOnly?: boolean },
  nowMs: number = Date.now()
) {
  const { results } = await db
    .prepare(
      `SELECT f.*,
              c.title AS card_title,
              c.one_liner AS card_one_liner,
              c.domains_json AS card_domains_json,
              c.source_type AS card_source_type
       FROM kr_feynman_cards f
       LEFT JOIN kr_cards c ON c.user_id = f.user_id AND c.id = f.card_id
       WHERE f.user_id = ?
       ORDER BY f.created_at DESC`
    )
    .bind(userId)
    .all<KrFeynmanDbRow>()

  const all = (results || []).map((row) => ({
    quiz_id: row.quiz_id,
    card_id: row.card_id,
    question: row.question,
    reference_answer: row.reference_answer,
    rubric: safeJsonStringArray(row.rubric_json),
    attempts: row.attempts,
    last_rating: row.last_rating,
    next_review_at: row.next_review_at,
    rating_updated_at: row.rating_updated_at,
    created_at: row.created_at,
    card_title: row.card_title || '',
    card_one_liner: row.card_one_liner || '',
    card_domains: safeJsonStringArray(row.card_domains_json),
    card_source_type: row.card_source_type || 'web',
    is_due: isFeynmanDue(row, nowMs)
  }))

  const stats = {
    total: all.length,
    due: all.filter((c) => c.is_due).length,
    missed: all.filter((c) => c.last_rating === 'missed').length,
    fuzzy: all.filter((c) => c.last_rating === 'fuzzy').length,
    mastered: all.filter((c) => c.last_rating === 'mastered').length
  }

  let items = all
  if (options.onlyMissed) {
    items = items.filter((c) => c.last_rating === 'missed')
  }
  if (options.dueOnly) {
    items = items.filter((c) => c.is_due)
  }

  // 优先展示未答过与答偏的，再按 next_review_at 升序
  items.sort((a, b) => {
    const rank = (x: typeof a) => {
      if (x.last_rating === 'missed') return 0
      if (!x.attempts || !x.last_rating) return 1
      if (x.is_due) return 2
      return 3
    }
    const ra = rank(a)
    const rb = rank(b)
    if (ra !== rb) return ra - rb
    const ta = parseUtcTimestampMs(a.next_review_at) ?? 0
    const tb = parseUtcTimestampMs(b.next_review_at) ?? 0
    return ta - tb
  })

  return { items, stats }
}

export async function rateKrFeynmanCard(
  db: KrDb,
  userId: number | string,
  quizId: string,
  rating: string,
  nowMs: number = Date.now()
): Promise<
  | {
      ok: true
      card: {
        quiz_id: string
        card_id: string
        attempts: number
        last_rating: KrFeynmanRating
        next_review_at: string
        rating_updated_at: string
      }
    }
  | { ok: false; status: number; error: string }
> {
  const qid = quizId.trim()
  const r = rating.trim() as KrFeynmanRating
  if (!qid) return { ok: false, status: 400, error: 'quiz_id 不能为空' }
  if (!KR_FEYNMAN_RATINGS.has(r)) {
    return { ok: false, status: 400, error: 'rating 仅允许 mastered、fuzzy 或 missed' }
  }

  const nowIso = new Date(nowMs).toISOString()
  const nextReviewAt = computeNextReviewAt(r, nowMs)

  const res = await db
    .prepare(
      `UPDATE kr_feynman_cards
       SET attempts = attempts + 1,
           last_rating = ?,
           next_review_at = ?,
           rating_updated_at = ?
       WHERE user_id = ? AND quiz_id = ?`
    )
    .bind(r, nextReviewAt, nowIso, userId, qid)
    .run()

  if (!res.meta.changes) {
    return { ok: false, status: 404, error: '费曼自测题不存在' }
  }

  const updated = await db
    .prepare(
      `SELECT quiz_id, card_id, attempts, last_rating, next_review_at, rating_updated_at
       FROM kr_feynman_cards
       WHERE user_id = ? AND quiz_id = ?`
    )
    .bind(userId, qid)
    .first<{
      quiz_id: string
      card_id: string
      attempts: number
      last_rating: KrFeynmanRating
      next_review_at: string
      rating_updated_at: string
    }>()

  return { ok: true, card: updated! }
}

export async function listKrQueue(db: KrDb, userId: number | string, statusFilter?: string) {
  const sf = (statusFilter || '').trim() as KrQueueStatus
  const useFilter = Boolean(sf && KR_QUEUE_STATUSES.has(sf))

  const [rowsRes, syncState] = await Promise.all([
    useFilter
      ? db
          .prepare(
            `SELECT * FROM kr_queue
             WHERE user_id = ? AND status = ?
             ORDER BY created_at DESC, id DESC LIMIT 200`
          )
          .bind(userId, sf)
          .all<KrQueueRow>()
      : db
          .prepare('SELECT * FROM kr_queue WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 200')
          .bind(userId)
          .all<KrQueueRow>(),
    getSyncState(db, userId)
  ])

  return {
    items: rowsRes.results || [],
    sync_state: syncState
  }
}

export async function enqueueKrUrl(
  db: KrDb,
  userId: number | string,
  input: { url: unknown; note?: unknown; title?: unknown; collection_id?: unknown },
  nowIso: string = nowUtcIso()
): Promise<
  | { ok: true; item: KrQueueRow }
  | {
      ok: false
      status: number
      error: string
      card_id?: string
      queue_id?: number
      queue_status?: string
      existing?: KrQueueRow
    }
> {
  const safeUrl = sanitizeHttpUrl(input.url)
  if (!safeUrl) {
    return { ok: false, status: 400, error: '请输入有效的 http:// 或 https:// 链接' }
  }

  const note = asString(input.note).trim()
  const title = asString(input.title).trim()
  if (note.length > 1000) return { ok: false, status: 400, error: '备注最长 1000 字' }
  if (title.length > 200) return { ok: false, status: 400, error: '标题最长 200 字' }

  const normalizedUrl = normalizeUrl(safeUrl)
  const sourceType = detectSourceType(safeUrl)

  let collectionId: number | null = null
  if (input.collection_id !== undefined && input.collection_id !== null && input.collection_id !== '') {
    const cid = parseOptionalCollectionId(input.collection_id)
    if (!cid) return { ok: false, status: 400, error: 'collection_id 无效' }
    const col = await db
      .prepare('SELECT id, title FROM collections WHERE id = ? AND user_id = ?')
      .bind(cid, userId)
      .first<{ id: number; title: string }>()
    if (!col) return { ok: false, status: 404, error: '关联的收藏项不存在' }
    collectionId = col.id
  }

  const existingQueue = await db
    .prepare('SELECT * FROM kr_queue WHERE user_id = ? AND normalized_url = ?')
    .bind(userId, normalizedUrl)
    .first<KrQueueRow>()

  if (existingQueue) {
    return {
      ok: false,
      status: 409,
      error: existingQueue.card_id ? '该链接已反刍入库' : '该链接已在反刍队列中',
      card_id: existingQueue.card_id || '',
      queue_id: existingQueue.id,
      queue_status: existingQueue.status,
      existing: existingQueue
    }
  }

  // O(1) 索引查重（0007_p1_indexes.sql: idx_kr_cards_user_norm_url）
  const indexedCard = await db
    .prepare(
      `SELECT id FROM kr_cards
       WHERE user_id = ? AND normalized_source_url = ?
       LIMIT 1`
    )
    .bind(userId, normalizedUrl)
    .first<{ id: string }>()
  if (indexedCard) {
    return {
      ok: false,
      status: 409,
      error: '该链接已生成知识卡',
      card_id: indexedCard.id,
      queue_status: 'done'
    }
  }

  // 兼容 0007 迁移前存量空 normalized_source_url 行（同样命中 (user_id, normalized_source_url) 索引）
  const legacyCardsRes = await db
    .prepare(
      `SELECT id, source_url FROM kr_cards
       WHERE user_id = ? AND normalized_source_url = '' AND source_url != ''`
    )
    .bind(userId)
    .all<{ id: string; source_url: string }>()
  for (const c of legacyCardsRes.results || []) {
    if (normalizeUrl(c.source_url) === normalizedUrl) {
      return {
        ok: false,
        status: 409,
        error: '该链接已生成知识卡',
        card_id: c.id,
        queue_status: 'done'
      }
    }
  }

  try {
    const inserted = await db
      .prepare(
        `INSERT INTO kr_queue (
           user_id, url, normalized_url, source_type, user_note, title,
           status, error_message, retries, card_id, collection_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 'queued', '', 0, '', ?, ?, ?)
         RETURNING *`
      )
      .bind(userId, safeUrl, normalizedUrl, sourceType, note, title, collectionId, nowIso, nowIso)
      .first<KrQueueRow>()

    return { ok: true, item: inserted! }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/UNIQUE constraint failed|SQLITE_CONSTRAINT/i.test(msg)) {
      const raceExisting = await db
        .prepare('SELECT * FROM kr_queue WHERE user_id = ? AND normalized_url = ?')
        .bind(userId, normalizedUrl)
        .first<KrQueueRow>()
      return {
        ok: false,
        status: 409,
        error: raceExisting?.card_id ? '该链接已反刍入库' : '该链接已在反刍队列中',
        card_id: raceExisting?.card_id || '',
        queue_id: raceExisting?.id,
        queue_status: raceExisting?.status,
        existing: raceExisting || undefined
      }
    }
    throw err
  }
}

export async function retryKrQueueItem(
  db: KrDb,
  userId: number | string,
  queueId: number,
  nowIso: string = nowUtcIso()
): Promise<{ ok: true; item: KrQueueRow } | { ok: false; status: number; error: string }> {
  const existing = await db
    .prepare('SELECT * FROM kr_queue WHERE id = ? AND user_id = ?')
    .bind(queueId, userId)
    .first<KrQueueRow>()
  if (!existing) return { ok: false, status: 404, error: '队列记录不存在' }
  if (existing.status === 'done') {
    return { ok: false, status: 409, error: '该条已完成入库，无需重试' }
  }

  await db
    .prepare(
      `UPDATE kr_queue
       SET status = 'queued', error_message = '', retries = retries + 1, updated_at = ?
       WHERE id = ? AND user_id = ?`
    )
    .bind(nowIso, queueId, userId)
    .run()

  const updated = await db
    .prepare('SELECT * FROM kr_queue WHERE id = ? AND user_id = ?')
    .bind(queueId, userId)
    .first<KrQueueRow>()
  return { ok: true, item: updated! }
}
