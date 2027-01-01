import { json } from '../lib/auth.ts'
import {
  MAX_META_HTML_BYTES,
  MAX_META_REDIRECTS,
  extractPageMeta,
  fetchSafePublicHtml,
  isSafePublicUrl
} from '../lib/meta.ts'

const FETCH_TIMEOUT_MS = 3500
const CACHE_TTL_SECONDS = 86400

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
    const fetched = await fetchSafePublicHtml(target, {
      maxRedirects: MAX_META_REDIRECTS,
      maxBytes: MAX_META_HTML_BYTES,
      signal: controller.signal
    })
    if (fetched.ok) {
      meta = extractPageMeta(fetched.html, fetched.finalUrl)
    } else if (fetched.reason === 'blocked_redirect') {
      return json({ error: '网址重定向目标不允许访问' }, 400)
    }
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
