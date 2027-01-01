import type { KrConflictType, KrFeynmanRating, KrQueueStatus, KrSourceType, KrVerdict } from '../types'

const TRACKING_PARAMS = new Set([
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

export function safeHttpHref(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  if (!trimmed || /[\s\u0000-\u001f]/.test(trimmed)) return undefined
  try {
    const parsed = new URL(trimmed)
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname
      ? parsed.href
      : undefined
  } catch {
    return undefined
  }
}

export function normalizeUrlClient(raw: string): string {
  const safe = safeHttpHref(raw)
  if (!safe) return ''
  const parsed = new URL(safe)
  const protocol = parsed.protocol.toLowerCase()
  let hostname = parsed.hostname.toLowerCase()
  const port =
    (protocol === 'http:' && parsed.port === '80') || (protocol === 'https:' && parsed.port === '443')
      ? ''
      : parsed.port
  let pathname = parsed.pathname.replace(/\/+$/, '') || '/'
  const kept: [string, string][] = []
  parsed.searchParams.forEach((v, k) => {
    const lk = k.toLowerCase()
    if (lk.startsWith('utm_') || TRACKING_PARAMS.has(lk)) return
    kept.push([k, v])
  })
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
      if (!kept.some(([k]) => k === 'v')) {
        kept.push(['v', videoId])
      }
    }
  } else if (hostname === 'youtube.com' || hostname === 'm.youtube.com') {
    hostname = 'www.youtube.com'
  }
  kept.sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)))
  const search = kept.length > 0 ? `?${new URLSearchParams(kept).toString()}` : ''
  const hostPart = port ? `${hostname}:${port}` : hostname
  return `${protocol}//${hostPart}${pathname}${search}`
}

export function detectPlatform(raw: string): KrSourceType | null {
  const safe = safeHttpHref(raw)
  if (!safe) return null
  const host = new URL(safe).hostname.toLowerCase()
  if (host === 'x.com' || host.endsWith('.x.com') || host === 'twitter.com' || host.endsWith('.twitter.com')) {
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

const PLATFORM_LABELS: Record<string, string> = {
  x: 'X / Twitter',
  zhihu: '知乎',
  bilibili: 'B站',
  youtube: 'YouTube',
  douyin: '抖音',
  weixin: '微信公众号',
  github: 'GitHub',
  web: '网页'
}

export function platformLabel(sourceType: string): string {
  return PLATFORM_LABELS[(sourceType || 'web').toLowerCase()] || sourceType || '网页'
}

const CONFLICT_TYPE_LABELS: Record<KrConflictType, string> = {
  premise_diff: '前提差异',
  boundary_diff: '边界不同',
  fact_opposite: '事实对立',
  scale_diff: '尺度差异',
  '': '观点冲突'
}

export function conflictTypeLabel(type: KrConflictType | string): string {
  return CONFLICT_TYPE_LABELS[type as KrConflictType] || '观点冲突'
}

const VERDICT_LABELS: Record<KrVerdict, string> = {
  pending: '待裁决',
  coexist: '条件共存',
  supersede: '新卡替代旧卡'
}

export function verdictLabel(verdict: KrVerdict | string): string {
  return VERDICT_LABELS[verdict as KrVerdict] || verdict
}

const QUEUE_STATUS_LABELS: Record<KrQueueStatus, string> = {
  queued: '待 Mac 引擎拉取',
  fetching: '正在抓取原文',
  digesting: '正在反刍提炼',
  done: '已入库',
  failed: '处理失败'
}

export function queueStatusLabel(status: KrQueueStatus | string): string {
  return QUEUE_STATUS_LABELS[status as KrQueueStatus] || status
}

export const KR_QUEUE_STALE_MS = 15 * 60 * 1000

export function parseUtcTimeMs(input: string | null | undefined): number | null {
  if (!input || typeof input !== 'string') return null
  const trimmed = input.trim()
  if (!trimmed) return null
  let normalized = trimmed
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(normalized)) {
    normalized = normalized.replace(' ', 'T')
  }
  normalized = normalized.replace(/(\.\d{3})\d+/, '$1')
  normalized = normalized.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')
  if (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(normalized)) {
    normalized = /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? `${normalized}T00:00:00Z` : `${normalized}Z`
  }
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}

/**
 * 判断队列项是否卡在 fetching / digesting 超过 15 分钟（基于 updated_at），供前端开放「重置并重试」
 */
export function isStaleProcessingQueueItem(
  item: { status: KrQueueStatus | string; updated_at?: string | null; created_at?: string | null },
  nowMs: number = Date.now(),
  staleMs: number = KR_QUEUE_STALE_MS
): boolean {
  if (item.status !== 'fetching' && item.status !== 'digesting') return false
  const ts = parseUtcTimeMs(item.updated_at || item.created_at)
  if (ts === null) return false
  return nowMs - ts >= staleMs
}

export function canRetryQueueItem(
  item: { status: KrQueueStatus | string; updated_at?: string | null; created_at?: string | null },
  nowMs: number = Date.now()
): boolean {
  return item.status === 'failed' || isStaleProcessingQueueItem(item, nowMs)
}

const RATING_LABELS: Record<KrFeynmanRating | '', string> = {
  '': '未自测',
  mastered: '已掌握',
  fuzzy: '模糊',
  missed: '答偏'
}

export function feynmanRatingLabel(rating: KrFeynmanRating | '' | string): string {
  return RATING_LABELS[rating as KrFeynmanRating | ''] || '未自测'
}

export function shortHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

export interface HighlightSegment {
  text: string
  marked: boolean
}

function unescapeBasicEntities(input: string): string {
  return input
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')
}

/**
 * 将后端安全转义后的 <mark> 高亮片段解析为纯文本段，配合 Vue 文本插值渲染，彻底避免 v-html。
 */
export function parseHighlightSegments(html: string | undefined, fallbackText = ''): HighlightSegment[] {
  const source = html && html.length > 0 ? html : ''
  if (!source) return fallbackText ? [{ text: fallbackText, marked: false }] : []
  const segments: HighlightSegment[] = []
  const re = /<mark>([\s\S]*?)<\/mark>/g
  let lastIdx = 0
  let match: RegExpExecArray | null
  while ((match = re.exec(source)) !== null) {
    if (match.index > lastIdx) {
      segments.push({
        text: unescapeBasicEntities(source.slice(lastIdx, match.index)),
        marked: false
      })
    }
    segments.push({
      text: unescapeBasicEntities(match[1]),
      marked: true
    })
    lastIdx = re.lastIndex
  }
  if (lastIdx < source.length) {
    segments.push({
      text: unescapeBasicEntities(source.slice(lastIdx)),
      marked: false
    })
  }
  return segments
}
