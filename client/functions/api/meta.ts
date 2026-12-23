import { json } from '../lib/auth.ts'
import { isSafePublicUrl, extractPageMeta } from '../lib/meta.ts'

const FETCH_TIMEOUT_MS = 3500
const MAX_HTML_BYTES = 65536
const CACHE_TTL_SECONDS = 86400

async function readHeadText(response: Response, maxBytes: number): Promise<string> {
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

export async function onRequestGet(context: HandlerContext): Promise<Response> {
  const { request } = context
  const { searchParams } = new URL(request.url)
  const rawUrl = (searchParams.get('url') || '').trim()
  const target = isSafePublicUrl(rawUrl)
  if (!target) return json({ error: '网址无效或不允许访问' }, 400)

  const cacheKey = new Request(`https://meta-cache.navigator.local/?url=${encodeURIComponent(target.toString())}`)
  const cache = typeof caches !== 'undefined' ? (caches as unknown as { default?: Cache }).default : undefined
  if (cache) {
    const cached = await cache.match(cacheKey)
    if (cached) return cached
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)

  let meta = { title: '', icon: `${target.origin}/favicon.ico` }
  try {
    const res = await fetch(target.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; NavigatorMetaBot/1.0)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1'
      }
    })
    // 防止重定向跳转到内网地址
    const finalUrl = isSafePublicUrl(res.url || target.toString())
    if (res.ok && finalUrl) {
      const contentType = res.headers.get('Content-Type') || ''
      if (contentType.includes('text/html') || contentType.includes('application/xhtml')) {
        const html = await readHeadText(res, MAX_HTML_BYTES)
        meta = extractPageMeta(html, finalUrl.toString())
      }
    }
  } catch {
    // 目标站点超时/拒绝时降级返回默认 favicon 路径，不报错打断添加流程
  } finally {
    clearTimeout(timer)
  }

  const response = json(meta, 200, {
    'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`
  })
  if (cache) {
    context.waitUntil(cache.put(cacheKey, response.clone()))
  }
  return response
}
