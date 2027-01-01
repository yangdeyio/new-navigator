import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  extractPageMeta,
  fetchSafePublicHtml,
  isSafePublicUrl
} from '../functions/lib/meta.ts'
import { onRequestGet as metaOnRequestGet } from '../functions/api/meta.ts'

function makeTrackedResponse(
  bodyText: string,
  init: ResponseInit
): { response: Response; wasCancelled: () => boolean } {
  let cancelled = false
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(bodyText))
      controller.close()
    },
    cancel() {
      cancelled = true
    }
  })
  return {
    response: new Response(stream, init),
    wasCancelled: () => cancelled
  }
}

test('isSafePublicUrl accepts public http/https URLs', () => {
  assert.ok(isSafePublicUrl('https://cn.vuejs.org/guide/'))
  assert.ok(isSafePublicUrl('http://example.com'))
})

test('isSafePublicUrl blocks SSRF targets (loopback, private IPv4, metadata, IPv6, trailing dot, non-http)', () => {
  const blocked = [
    'http://127.0.0.1:8788/api/auth/me',
    'http://localhost:3000/',
    'http://localhost./',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.1/admin',
    'http://172.16.0.1/',
    'http://192.168.1.1/',
    'http://100.64.0.1/',
    'http://[::1]/',
    'http://2130706433/',
    'http://metadata.google.internal/',
    'http://metadata.google.internal./',
    'http://service.local/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://user:pass@example.com/'
  ]
  for (const url of blocked) {
    assert.equal(isSafePublicUrl(url), null, `should block ${url}`)
  }
})

test('extractPageMeta extracts decoded title and prefers svg/png icons', () => {
  const html = `
    <html><head>
      <title>  Vue.js &amp; Vite &quot;Guide&quot;  </title>
      <link rel="shortcut icon" href="/favicon.ico">
      <link rel="icon" type="image/svg+xml" href="/assets/logo.svg">
    </head></html>
  `
  const meta = extractPageMeta(html, 'https://cn.vuejs.org/guide/')
  assert.equal(meta.title, 'Vue.js & Vite "Guide"')
  assert.equal(meta.icon, 'https://cn.vuejs.org/assets/logo.svg')
})

test('extractPageMeta falls back to /favicon.ico and ignores unsafe icon links', () => {
  const html = `
    <html><head>
      <title>Safe Site</title>
      <link rel="icon" href="http://127.0.0.1/secret.svg">
    </head></html>
  `
  const meta = extractPageMeta(html, 'https://example.org/docs/page')
  assert.equal(meta.title, 'Safe Site')
  assert.equal(meta.icon, 'https://example.org/favicon.ico')
})

test('fetchSafePublicHtml uses redirect:manual and blocks SSRF redirect before fetching private target', async () => {
  const requested: { url: string; redirect?: RequestRedirect }[] = []
  const trackedRedirect = makeTrackedResponse('redirecting', {
    status: 302,
    headers: { Location: 'http://169.254.169.254/latest/meta-data/' }
  })

  const res = await fetchSafePublicHtml(new URL('https://public.example.com/jump'), {
    fetchImpl: async (input, init) => {
      requested.push({ url: input, redirect: init?.redirect })
      return trackedRedirect.response
    }
  })

  assert.equal(res.ok, false)
  if (!res.ok) assert.equal(res.reason, 'blocked_redirect')
  assert.equal(requested.length, 1)
  assert.equal(requested[0].url, 'https://public.example.com/jump')
  assert.equal(requested[0].redirect, 'manual')
  assert.equal(trackedRedirect.wasCancelled(), true, '3xx response body must be cancelled')
})

test('fetchSafePublicHtml follows up to 3 safe public hops (including relative Location) and caps at 3 hops', async () => {
  const requested: string[] = []
  const hopMap: Record<string, Response> = {
    'https://a.example.com/start': new Response('r1', {
      status: 301,
      headers: { Location: '/step-2' }
    }),
    'https://a.example.com/step-2': new Response('r2', {
      status: 302,
      headers: { Location: 'https://b.example.com/step-3' }
    }),
    'https://b.example.com/step-3': new Response('r3', {
      status: 307,
      headers: { Location: 'https://c.example.com/final' }
    }),
    'https://c.example.com/final': new Response('<html><title>Final Page</title></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    })
  }

  const okRes = await fetchSafePublicHtml(new URL('https://a.example.com/start'), {
    fetchImpl: async (input) => {
      requested.push(input)
      return hopMap[input]
    }
  })
  assert.equal(okRes.ok, true)
  if (okRes.ok) {
    assert.equal(okRes.finalUrl, 'https://c.example.com/final')
    assert.equal(extractPageMeta(okRes.html, okRes.finalUrl).title, 'Final Page')
  }
  assert.equal(requested.length, 4)

  // 第 4 次重定向应被拒绝（上限 3 跳）
  let hopCount = 0
  let fourthCancelled = false
  const tooMany = await fetchSafePublicHtml(new URL('https://loop.example.com/0'), {
    fetchImpl: async () => {
      hopCount++
      const tracked = makeTrackedResponse('loop', {
        status: 302,
        headers: { Location: `https://loop.example.com/${hopCount}` }
      })
      if (hopCount === 4) {
        const origCancel = tracked.response.body!.cancel.bind(tracked.response.body)
        tracked.response.body!.cancel = () => {
          fourthCancelled = true
          return origCancel()
        }
      }
      return tracked.response
    }
  })
  assert.equal(tooMany.ok, false)
  if (!tooMany.ok) assert.equal(tooMany.reason, 'too_many_redirects')
  assert.equal(hopCount, 4)
  assert.equal(fourthCancelled, true)
})

test('fetchSafePublicHtml explicitly cancels response body on non-HTML and non-200 responses', async () => {
  const nonHtml = makeTrackedResponse('%PDF-1.7 binary', {
    status: 200,
    headers: { 'Content-Type': 'application/pdf' }
  })
  const r1 = await fetchSafePublicHtml(new URL('https://docs.example.com/file.pdf'), {
    fetchImpl: async () => nonHtml.response
  })
  assert.equal(r1.ok, false)
  if (!r1.ok) assert.equal(r1.reason, 'non_html')
  assert.equal(nonHtml.wasCancelled(), true)

  const errRes = makeTrackedResponse('Not Found', {
    status: 404,
    headers: { 'Content-Type': 'text/html' }
  })
  const r2 = await fetchSafePublicHtml(new URL('https://docs.example.com/missing'), {
    fetchImpl: async () => errRes.response
  })
  assert.equal(r2.ok, false)
  if (!r2.ok) assert.equal(r2.reason, 'http_error')
  assert.equal(errRes.wasCancelled(), true)
})

test('/api/meta handler returns 400 when target redirects to a private IP', async () => {
  const origFetch = globalThis.fetch
  const called: string[] = []
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    called.push(url)
    assert.equal(init?.redirect, 'manual')
    return new Response(null, {
      status: 302,
      headers: { Location: 'http://127.0.0.1:8788/api/auth/me' }
    })
  }) as typeof fetch

  try {
    const ctx = {
      request: new Request('https://nav.example.com/api/meta?url=https%3A%2F%2Fevil.example.com%2Fjump'),
      env: {},
      params: {},
      data: { user: { sub: 1, iat: 0, exp: 9999999999 } },
      next: async () => new Response('ok'),
      waitUntil: () => {}
    } as unknown as Parameters<typeof metaOnRequestGet>[0]

    const res = await metaOnRequestGet(ctx)
    assert.equal(res.status, 400)
    assert.deepEqual(called, ['https://evil.example.com/jump'])
  } finally {
    globalThis.fetch = origFetch
  }
})
