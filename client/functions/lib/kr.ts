// 个人知识反刍系统（Knowledge Ruminator）共享纯逻辑：
// URL 协议安全与规范化、平台识别、UTC 时间戳比对（LWW）、安全 <mark> 高亮、费曼复习调度

// 最小 D1 子集结构接口，兼容 Workers D1Database 与 Node 侧单测替身
export interface KrDbBatchResult<T = unknown> {
  results?: T[]
  meta?: { changes?: number }
}

export interface KrDbStatement {
  first<T = unknown>(): Promise<T | null>
  all<T = unknown>(): Promise<{ results?: T[] }>
  run(): Promise<{ meta: { changes?: number } }>
}

export interface KrDb {
  prepare(sql: string): {
    bind(...values: unknown[]): KrDbStatement
  }
  batch?<T = unknown>(statements: KrDbStatement[]): Promise<KrDbBatchResult<T>[]>
}

export type KrSourceType =
  | 'x'
  | 'zhihu'
  | 'bilibili'
  | 'youtube'
  | 'douyin'
  | 'weixin'
  | 'github'
  | 'web'

export type KrQueueStatus = 'queued' | 'fetching' | 'digesting' | 'done' | 'failed'
export type KrRelationType = 'complement' | 'conflict' | 'transfer'
export type KrConflictType = 'premise_diff' | 'boundary_diff' | 'fact_opposite' | 'scale_diff' | ''
export type KrVerdict = 'pending' | 'coexist' | 'supersede'
export type KrFeynmanRating = 'mastered' | 'fuzzy' | 'missed'

export const KR_QUEUE_STATUSES = new Set<KrQueueStatus>(['queued', 'fetching', 'digesting', 'done', 'failed'])
export const KR_RELATION_TYPES = new Set<KrRelationType>(['complement', 'conflict', 'transfer'])
export const KR_CONFLICT_TYPES = new Set<KrConflictType>([
  'premise_diff',
  'boundary_diff',
  'fact_opposite',
  'scale_diff',
  ''
])
export const KR_VERDICTS = new Set<KrVerdict>(['pending', 'coexist', 'supersede'])
export const KR_FEYNMAN_RATINGS = new Set<KrFeynmanRating>(['mastered', 'fuzzy', 'missed'])

const MAX_URL_LENGTH = 2048
const TRACKING_QUERY_PARAMS = new Set([
  'fbclid',
  'gclid',
  'msclkid',
  'spm',
  'vd_source',
  'share_source',
  'share_medium',
  'share_plat',
  'share_session_id',
  'share_tag',
  'ref_src',
  'ref_url',
  'si',
  'from_source',
  'isappinstalled',
  'chksm'
])

export function nowUtcIso(): string {
  return new Date().toISOString()
}

/**
 * 严格校验并清理 URL：仅允许 http: / https: 协议且含有效 hostname，杜绝 javascript:/data: XSS。
 * 非法输入返回空字符串。
 */
export function sanitizeHttpUrl(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || /[\s\u0000-\u001f]/.test(trimmed)) return ''
  try {
    const parsed = new URL(trimmed)
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
      return ''
    }
    return parsed.href
  } catch {
    return ''
  }
}

export function isValidHttpUrl(raw: unknown): boolean {
  return Boolean(sanitizeHttpUrl(raw))
}

export async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed = await request.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}

/**
 * URL 规范化（用于去重）：
 * - 小写协议与主机名、去掉默认端口、移除 hash
 * - 对齐 twitter.com / mobile.x.com -> x.com，以及 youtu.be/<id> / m.youtube.com -> www.youtube.com
 * - 剔除常见追踪参数（utm_*、spm、vd_source 等）并按参数名排序
 * - 去除非根路径末尾斜杠
 */
export function normalizeUrl(raw: string): string {
  const safe = sanitizeHttpUrl(raw)
  if (!safe) return ''
  const parsed = new URL(safe)
  const protocol = parsed.protocol.toLowerCase()
  let hostname = parsed.hostname.toLowerCase()
  const port =
    (protocol === 'http:' && parsed.port === '80') || (protocol === 'https:' && parsed.port === '443')
      ? ''
      : parsed.port
  let pathname = parsed.pathname.replace(/\/+$/, '') || '/'

  const keptParams: [string, string][] = []
  parsed.searchParams.forEach((value, key) => {
    const lowerKey = key.toLowerCase()
    if (lowerKey.startsWith('utm_') || TRACKING_QUERY_PARAMS.has(lowerKey)) return
    keptParams.push([key, value])
  })

  // 平台主域名规范化：twitter.com -> x.com；youtu.be/<id> -> www.youtube.com/watch?v=<id>
  if (
    hostname === 'twitter.com' ||
    hostname === 'www.twitter.com' ||
    hostname === 'mobile.twitter.com' ||
    hostname === 'mobile.x.com' ||
    hostname === 'www.x.com'
  ) {
    hostname = 'x.com'
  } else if (hostname === 'youtu.be') {
    const videoId = pathname.slice(1).split('/')[0]
    if (videoId) {
      hostname = 'www.youtube.com'
      pathname = '/watch'
      if (!keptParams.some(([k]) => k === 'v')) {
        keptParams.push(['v', videoId])
      }
    }
  } else if (hostname === 'youtube.com' || hostname === 'm.youtube.com') {
    hostname = 'www.youtube.com'
  }

  keptParams.sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)))

  const search = keptParams.length > 0 ? `?${new URLSearchParams(keptParams).toString()}` : ''
  const hostPart = port ? `${hostname}:${port}` : hostname
  return `${protocol}//${hostPart}${pathname}${search}`
}

export function detectSourceType(raw: string): KrSourceType {
  const safe = sanitizeHttpUrl(raw)
  if (!safe) return 'web'
  const host = new URL(safe).hostname.toLowerCase()
  if (
    host === 'x.com' ||
    host.endsWith('.x.com') ||
    host === 'twitter.com' ||
    host.endsWith('.twitter.com')
  ) {
    return 'x'
  }
  if (host === 'zhihu.com' || host.endsWith('.zhihu.com')) return 'zhihu'
  if (host === 'bilibili.com' || host.endsWith('.bilibili.com') || host === 'b23.tv') return 'bilibili'
  if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') return 'youtube'
  if (host === 'douyin.com' || host.endsWith('.douyin.com') || host === 'iesdouyin.com') return 'douyin'
  if (host === 'mp.weixin.qq.com') return 'weixin'
  if (host === 'github.com') return 'github'
  return 'web'
}

/**
 * 解析 ISO8601（含 Z、+08:00、-0500、微秒）或 SQLite UTC 时间字符串为毫秒级 UTC 时间戳。
 */
export function parseUtcTimestampMs(input: unknown): number | null {
  if (typeof input !== 'string') return null
  const trimmed = input.trim()
  if (!trimmed) return null

  // 归一化无冒号偏移如 +0800 -> +08:00，以及过长小数秒（微秒 -> 毫秒）
  let normalized = trimmed
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(normalized)) {
    normalized = normalized.replace(' ', 'T')
  }
  normalized = normalized.replace(/(\.\d{3})\d+/, '$1')
  normalized = normalized.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')
  if (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(normalized)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
      normalized = `${normalized}T00:00:00Z`
    } else {
      normalized = `${normalized}Z`
    }
  }
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}

/**
 * 判断 candidate 是否严格晚于 baseline（按解析后的 UTC 毫秒时间戳比对，防格式/时区差异导致字符串误判）。
 */
export function isTimestampNewer(
  candidate: string | null | undefined,
  baseline: string | null | undefined
): boolean {
  const cMs = parseUtcTimestampMs(candidate)
  if (cMs === null) return false
  const bMs = parseUtcTimestampMs(baseline)
  if (bMs === null) return true
  return cMs > bMs
}

export function isTimestampGreaterThanSince(
  ts: string | null | undefined,
  since: string | null | undefined
): boolean {
  const tsMs = parseUtcTimestampMs(ts)
  if (tsMs === null) return false
  if (!since || !since.trim()) return true
  const sinceMs = parseUtcTimestampMs(since)
  if (sinceMs === null) return true
  return tsMs > sinceMs
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function tokenizeSearchQuery(q: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const part of q.trim().split(/\s+/)) {
    const t = part.trim()
    if (!t) continue
    const key = t.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(t)
    if (result.length >= 12) break
  }
  return result
}

interface TextRange {
  start: number
  end: number
}

function findMergedMatchRanges(plainText: string, terms: string[]): TextRange[] {
  if (!plainText || terms.length === 0) return []
  const lowerText = plainText.toLowerCase()
  const ranges: TextRange[] = []

  for (const rawTerm of terms) {
    const term = rawTerm.toLowerCase()
    if (!term) continue
    let idx = lowerText.indexOf(term, 0)
    while (idx !== -1) {
      ranges.push({ start: idx, end: idx + term.length })
      idx = lowerText.indexOf(term, idx + term.length)
    }
  }

  if (ranges.length === 0) return []
  ranges.sort((a, b) => (a.start === b.start ? a.end - b.end : a.start - b.start))

  const merged: TextRange[] = [ranges[0]]
  for (let i = 1; i < ranges.length; i++) {
    const prev = merged[merged.length - 1]
    const curr = ranges[i]
    if (curr.start <= prev.end) {
      if (curr.end > prev.end) prev.end = curr.end
    } else {
      merged.push({ ...curr })
    }
  }
  return merged
}

/**
 * 安全 <mark> 高亮：
 * 严格先在纯文本中定位并合并匹配区间，切片后再逐段 HTML 转义并包裹 <mark>。
 * 严禁先转义再正则替换，彻底避免破坏 HTML 实体与 XSS 注入。
 */
export function highlightPlainText(plainText: string, terms: string[]): string {
  if (!plainText) return ''
  if (terms.length === 0) return escapeHtml(plainText)
  const ranges = findMergedMatchRanges(plainText, terms)
  if (ranges.length === 0) return escapeHtml(plainText)

  let html = ''
  let cursor = 0
  for (const r of ranges) {
    if (r.start > cursor) {
      html += escapeHtml(plainText.slice(cursor, r.start))
    }
    html += `<mark>${escapeHtml(plainText.slice(r.start, r.end))}</mark>`
    cursor = r.end
  }
  if (cursor < plainText.length) {
    html += escapeHtml(plainText.slice(cursor))
  }
  return html
}

/**
 * 从长文本中提取围绕首个命中词的上下文窗口，并输出安全的 <mark> 高亮 HTML 片段。
 */
export function buildHighlightedSnippet(
  plainText: string,
  terms: string[],
  maxLen: number = 200
): string {
  const clean = plainText.replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  if (terms.length === 0) {
    const sliced = clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean
    return escapeHtml(sliced)
  }

  const ranges = findMergedMatchRanges(clean, terms)
  let winStart = 0
  let winEnd = Math.min(clean.length, maxLen)

  if (ranges.length > 0) {
    const first = ranges[0]
    if (first.start > 48) {
      winStart = Math.max(0, first.start - 48)
      winEnd = Math.min(clean.length, winStart + maxLen)
      if (winEnd - winStart < maxLen && winStart > 0) {
        winStart = Math.max(0, winEnd - maxLen)
      }
    }
  }

  const clipped: TextRange[] = []
  for (const r of ranges) {
    if (r.end <= winStart || r.start >= winEnd) continue
    clipped.push({
      start: Math.max(r.start, winStart),
      end: Math.min(r.end, winEnd)
    })
  }

  let html = winStart > 0 ? '…' : ''
  let cursor = winStart
  for (const r of clipped) {
    if (r.start > cursor) {
      html += escapeHtml(clean.slice(cursor, r.start))
    }
    html += `<mark>${escapeHtml(clean.slice(r.start, r.end))}</mark>`
    cursor = r.end
  }
  if (cursor < winEnd) {
    html += escapeHtml(clean.slice(cursor, winEnd))
  }
  if (winEnd < clean.length) {
    html += '…'
  }
  return html
}

export function matchesAllTerms(haystack: string, terms: string[]): boolean {
  if (terms.length === 0) return true
  const lower = haystack.toLowerCase()
  return terms.every((t) => lower.includes(t.toLowerCase()))
}

export function scoreCardRelevance(
  card: {
    title: string
    one_liner: string
    domains: string[]
    tags: string[]
    search_text: string
  },
  terms: string[]
): number {
  if (terms.length === 0) return 0
  const titleL = card.title.toLowerCase()
  const oneLinerL = card.one_liner.toLowerCase()
  const metaL = [...card.domains, ...card.tags].join(' ').toLowerCase()
  const bodyL = card.search_text.toLowerCase()

  let score = 0
  for (const raw of terms) {
    const t = raw.toLowerCase()
    if (titleL.includes(t)) score += 10
    if (oneLinerL.includes(t)) score += 6
    if (metaL.includes(t)) score += 4
    if (bodyL.includes(t)) score += 1
  }
  return score
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * 费曼自测 3 档间隔调度：
 * - mastered: +7 天
 * - fuzzy: +2 天
 * - missed: 立即可复习（now）
 */
export function computeNextReviewAt(rating: KrFeynmanRating, nowMs: number = Date.now()): string {
  if (rating === 'mastered') return new Date(nowMs + 7 * DAY_MS).toISOString()
  if (rating === 'fuzzy') return new Date(nowMs + 2 * DAY_MS).toISOString()
  return new Date(nowMs).toISOString()
}

export function isFeynmanDue(
  card: { attempts: number; last_rating: string; next_review_at: string },
  nowMs: number = Date.now()
): boolean {
  if (!card.attempts || !card.last_rating || !card.next_review_at) return true
  const nextMs = parseUtcTimestampMs(card.next_review_at)
  if (nextMs === null) return true
  return nextMs <= nowMs
}

export function safeJsonStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item ?? '').trim()).filter(Boolean)
  }
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.map((item) => String(item ?? '').trim()).filter(Boolean)
  } catch {
    return []
  }
}

export function toJsonStringArray(raw: unknown): string {
  return JSON.stringify(safeJsonStringArray(raw))
}

export function buildCardSearchText(fields: {
  title: string
  one_liner: string
  author: string
  user_note: string
  raw_excerpt: string
  domains: string[]
  tags: string[]
  core_mechanisms: string[]
  key_facts: string[]
  implicit_assumptions: string[]
  boundaries: string[]
}): string {
  return [
    fields.title,
    fields.one_liner,
    fields.author,
    fields.user_note,
    ...fields.domains,
    ...fields.tags,
    ...fields.core_mechanisms,
    ...fields.key_facts,
    ...fields.implicit_assumptions,
    ...fields.boundaries,
    fields.raw_excerpt
  ]
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n')
}
