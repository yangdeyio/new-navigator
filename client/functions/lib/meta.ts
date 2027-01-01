// 网页元信息（标题 + Favicon）安全解析与防 SSRF 抓取工具：纯逻辑模块，供 Pages Functions 与 Node 单测共享。

const PRIVATE_IPV4_RE =
  /^(127\.|10\.|0\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/

const BLOCKED_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  '0.0.0.0',
  '::1',
  '[::1]'
])

export const MAX_META_REDIRECTS = 3
export const MAX_META_HTML_BYTES = 65536

// 严格公网 HTTP(S) URL 校验，阻止内网 / 回环 / 云元数据 / 非公网主机 SSRF
export function isSafePublicUrl(raw: string): URL | null {
  if (!raw || raw.length > 2048 || /\s/.test(raw)) return null
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  if (parsed.username || parsed.password) return null

  // 去掉末尾冗余点（防止 localhost. / metadata.google.internal. 等 FQDN 绕过）
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '')
  if (!host || BLOCKED_HOSTS.has(host)) return null
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) return null
  if (PRIVATE_IPV4_RE.test(host)) return null
  // 屏蔽纯 IPv6 字面量（含 ::1 / fc00:: / fe80:: 等私有段）与纯十进制整数 IP 绕过
  if (host.startsWith('[') || host.includes(':')) return null
  if (/^\d+$/.test(host)) return null
  // 必须至少包含一个点（公网域名或公网 IPv4）
  if (!host.includes('.')) return null

  return parsed
}

export async function readHeadText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return (await response.text()).slice(0, maxBytes)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let received = 0
  try {
    while (received < maxBytes) {
      const { done, value } = await reader.read()
      if (done || !value) break
      const remain = maxBytes - received
      chunks.push(value.byteLength > remain ? value.subarray(0, remain) : value)
      received += Math.min(value.byteLength, remain)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  const merged = new Uint8Array(received)
  let offset = 0
  for (const c of chunks) {
    merged.set(c, offset)
    offset += c.byteLength
  }
  return new TextDecoder('utf-8').decode(merged)
}

export type SafeHtmlFetchResult =
  | { ok: true; html: string; finalUrl: string }
  | {
      ok: false
      reason: 'blocked_redirect' | 'too_many_redirects' | 'http_error' | 'non_html' | 'network_error'
    }

export interface FetchSafeHtmlOptions {
  maxRedirects?: number
  maxBytes?: number
  signal?: AbortSignal
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>
}

/**
 * 手动跟随重定向（redirect: 'manual'），逐跳复核 Location 的公网安全性（最多 maxRedirects 跳），
 * 杜绝 fetch(..., { redirect: 'follow' }) 先访问内网/元数据再检查最终 URL 的盲 SSRF，
 * 并在所有非 HTML / 错误 / 重定向分支显式 cancel 响应体释放连接。
 */
export async function fetchSafePublicHtml(
  initialTarget: URL,
  options: FetchSafeHtmlOptions = {}
): Promise<SafeHtmlFetchResult> {
  const maxRedirects = options.maxRedirects ?? MAX_META_REDIRECTS
  const maxBytes = options.maxBytes ?? MAX_META_HTML_BYTES
  const fetchFn = options.fetchImpl ?? ((input: string, init?: RequestInit) => fetch(input, init))

  let currentUrl = initialTarget

  try {
    for (let hops = 0; hops <= maxRedirects; hops++) {
      const res = await fetchFn(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: options.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; NavigatorMetaBot/1.0)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1'
        }
      })

      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => undefined)
        const location = res.headers.get('Location')?.trim() || ''
        if (!location) {
          return { ok: false, reason: 'http_error' }
        }
        if (hops >= maxRedirects) {
          return { ok: false, reason: 'too_many_redirects' }
        }
        let resolved: URL
        try {
          resolved = new URL(location, currentUrl)
        } catch {
          return { ok: false, reason: 'blocked_redirect' }
        }
        const safeNext = isSafePublicUrl(resolved.toString())
        if (!safeNext) {
          return { ok: false, reason: 'blocked_redirect' }
        }
        currentUrl = safeNext
        continue
      }

      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined)
        return { ok: false, reason: 'http_error' }
      }

      const contentType = (res.headers.get('Content-Type') || '').toLowerCase()
      if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
        await res.body?.cancel().catch(() => undefined)
        return { ok: false, reason: 'non_html' }
      }

      const html = await readHeadText(res, maxBytes)
      return { ok: true, html, finalUrl: currentUrl.toString() }
    }
  } catch {
    return { ok: false, reason: 'network_error' }
  }

  return { ok: false, reason: 'too_many_redirects' }
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
}

export interface ParsedPageMeta {
  title: string
  icon: string
}

// 从 HTML 前部文本中提取 <title> 与最佳 <link rel="icon">（优先 svg/png/apple-touch-icon）
export function extractPageMeta(html: string, baseUrl: string): ParsedPageMeta {
  let title = ''
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  if (titleMatch) {
    title = decodeHtmlEntities(titleMatch[1]).replace(/\s+/g, ' ').trim().slice(0, 120)
  }

  let bestIcon = ''
  let bestScore = -1
  const linkRe = /<link\b[^>]*>/gi
  let match: RegExpExecArray | null
  while ((match = linkRe.exec(html)) !== null) {
    const tag = match[0]
    const relMatch = tag.match(/\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)
    const rel = (relMatch?.[1] || relMatch?.[2] || relMatch?.[3] || '').toLowerCase()
    if (!rel.includes('icon')) continue

    const hrefMatch = tag.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)
    const rawHref = (hrefMatch?.[1] || hrefMatch?.[2] || hrefMatch?.[3] || '').trim()
    if (!rawHref || rawHref.startsWith('data:')) continue

    let resolved: string
    try {
      const u = new URL(rawHref, baseUrl)
      if (!isSafePublicUrl(u.toString())) continue
      resolved = u.toString()
    } catch {
      continue
    }

    let score = 1
    if (resolved.endsWith('.svg')) score = 5
    else if (rel.includes('apple-touch-icon')) score = 4
    else if (resolved.endsWith('.png')) score = 3
    else if (rel.includes('shortcut')) score = 2

    if (score > bestScore) {
      bestScore = score
      bestIcon = resolved
    }
  }

  if (!bestIcon) {
    try {
      bestIcon = new URL('/favicon.ico', baseUrl).toString()
    } catch {
      bestIcon = ''
    }
  }

  return { title, icon: bestIcon }
}
