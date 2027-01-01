import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { onRequest as middlewareOnRequest } from '../functions/_middleware.ts'
import { API_CSP, BASE_SECURITY_HEADERS, SPA_CSP } from '../functions/lib/securityHeaders.ts'
import { onRequestPost as loginPost } from '../functions/api/auth/login.ts'
import { onRequestPost as registerPost } from '../functions/api/auth/register.ts'
import { onRequestPost as passwordPost } from '../functions/api/auth/password.ts'
import { onRequestPost as bookmarkCreatePost } from '../functions/api/bookmarks/index.ts'
import { onRequestPut as bookmarkUpdatePut } from '../functions/api/bookmarks/[id].ts'
import { onRequestPost as bookmarkImportPost } from '../functions/api/bookmarks/import.ts'
import { onRequestPost as bookmarkReorderPost } from '../functions/api/bookmarks/reorder.ts'
import { onRequestPost as bookmarkBatchPost } from '../functions/api/bookmarks/batch.ts'
import { onRequestPut as categoryRenamePut } from '../functions/api/bookmarks/categories.ts'
import { onRequestPost as collectionCreatePost } from '../functions/api/collections/index.ts'
import { onRequestPut as collectionUpdatePut } from '../functions/api/collections/[id].ts'
import { onRequestPost as worklogCreatePost } from '../functions/api/worklogs/index.ts'
import { onRequestPut as worklogUpdatePut } from '../functions/api/worklogs/[id].ts'
import { BOOKMARK_BATCH_CHUNK_SIZE, runChunkedBatch } from '../functions/lib/bookmarks.ts'

// ============================================================
// 1. 全站安全响应头（_headers + _middleware + 无内联脚本）
// ============================================================

test('client/public/_headers and index.html enforce security headers without inline scripts', () => {
  const headersPath = resolve(import.meta.dirname, '../public/_headers')
  const themeInitPath = resolve(import.meta.dirname, '../public/theme-init.js')
  const indexHtmlPath = resolve(import.meta.dirname, '../index.html')

  assert.equal(existsSync(headersPath), true, '_headers must exist in client/public')
  assert.equal(existsSync(themeInitPath), true, 'theme-init.js must exist in client/public')

  const headersContent = readFileSync(headersPath, 'utf8')
  for (const [key, value] of Object.entries(BASE_SECURITY_HEADERS)) {
    assert.ok(headersContent.includes(`${key}: ${value}`), `_headers missing ${key}`)
  }
  assert.ok(headersContent.includes(`Content-Security-Policy: ${SPA_CSP}`))
  // 确保 CSP 允许 ant-design-vue 样式、外链壁纸与 Favicon，同时不放宽 script-src unsafe-inline
  assert.ok(SPA_CSP.includes("script-src 'self'"))
  assert.ok(!SPA_CSP.includes("script-src 'self' 'unsafe-inline'"))
  assert.ok(SPA_CSP.includes("style-src 'self' 'unsafe-inline'"))
  assert.ok(SPA_CSP.includes("img-src 'self' data: blob: https: http:"))

  const indexHtml = readFileSync(indexHtmlPath, 'utf8')
  assert.ok(indexHtml.includes('<script src="/theme-init.js"></script>'))
  // 除外链 <script src=...> 外不得包含内联脚本体
  const inlineScripts = [...indexHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/gi)]
  assert.equal(inlineScripts.length, 0, 'index.html should not contain inline <script> blocks')
})

test('_middleware attaches security headers to SPA/API responses and catches unhandled API errors as JSON 500', async () => {
  // 1) 非 API 静态页响应附加 SPA 安全头
  const spaRes = await middlewareOnRequest({
    request: new Request('https://nav.example.com/'),
    env: {} as never,
    params: {},
    data: {},
    next: async () => new Response('<html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    waitUntil: () => {}
  })
  assert.equal(spaRes.status, 200)
  for (const [key, value] of Object.entries(BASE_SECURITY_HEADERS)) {
    assert.equal(spaRes.headers.get(key), value)
  }
  assert.equal(spaRes.headers.get('Content-Security-Policy'), SPA_CSP)

  // 2) API 响应附加 API 严格 CSP 与安全头
  const apiRes = await middlewareOnRequest({
    request: new Request('https://nav.example.com/api/auth/config'),
    env: { DB: {}, JWT_SECRET: 'secret' } as never,
    params: {},
    data: {},
    next: async () => new Response(JSON.stringify({ allowRegister: false }), { status: 200 }),
    waitUntil: () => {}
  })
  assert.equal(apiRes.status, 200)
  assert.equal(apiRes.headers.get('Content-Security-Policy'), API_CSP)
  assert.equal(apiRes.headers.get('X-Content-Type-Options'), 'nosniff')
  assert.equal(apiRes.headers.get('X-Frame-Options'), 'DENY')

  // 3) 下游抛未捕获异常时兜底返回 JSON 500 且携带安全响应头
  const origConsoleError = console.error
  console.error = () => {}
  try {
    const errRes = await middlewareOnRequest({
      request: new Request('https://nav.example.com/api/auth/config'),
      env: { DB: {}, JWT_SECRET: 'secret' } as never,
      params: {},
      data: {},
      next: async () => {
        throw new Error('simulated D1 crash')
      },
      waitUntil: () => {}
    })
    assert.equal(errRes.status, 500)
    assert.ok((errRes.headers.get('Content-Type') || '').includes('application/json'))
    assert.equal(errRes.headers.get('X-Content-Type-Options'), 'nosniff')
    assert.equal(errRes.headers.get('Content-Security-Policy'), API_CSP)
    const body = (await errRes.json()) as { error?: string }
    assert.ok(body.error && body.error.length > 0)
  } finally {
    console.error = origConsoleError
  }
})

// ============================================================
// 2. 全站非 KR 写接口拒绝非对象 JSON Body（返回 400 而非 500）
// ============================================================

test('all non-KR write API handlers reject null, array, primitive, and malformed JSON bodies with 400', async () => {
  const dummyDb = {
    prepare() {
      throw new Error('DB should never be queried on invalid JSON body')
    }
  }
  const makeContext = (rawBody: string, method = 'POST') =>
    ({
      request: new Request('https://nav.example.com/api/test', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: rawBody
      }),
      env: { DB: dummyDb, JWT_SECRET: 'test-secret', ALLOW_REGISTER: '1' },
      params: { id: '1' },
      data: { user: { sub: 1, username: 'blake', tv: 1, iat: 0, exp: 9999999999 } },
      next: async () => new Response('ok'),
      waitUntil: () => {}
    }) as never

  const handlers: [string, (ctx: never) => Promise<Response>][] = [
    ['auth/login', loginPost],
    ['auth/register', registerPost],
    ['auth/password', passwordPost],
    ['bookmarks/index', bookmarkCreatePost],
    ['bookmarks/[id]', bookmarkUpdatePut],
    ['bookmarks/import', bookmarkImportPost],
    ['bookmarks/reorder', bookmarkReorderPost],
    ['bookmarks/batch', bookmarkBatchPost],
    ['bookmarks/categories', categoryRenamePut],
    ['collections/index', collectionCreatePost],
    ['collections/[id]', collectionUpdatePut],
    ['worklogs/index', worklogCreatePost],
    ['worklogs/[id]', worklogUpdatePut]
  ]

  const invalidBodies = ['null', '[]', '[1,2]', '"hello"', '123', 'true', '{bad-json']

  for (const [name, handler] of handlers) {
    for (const payload of invalidBodies) {
      const res = await handler(makeContext(payload))
      assert.equal(res.status, 400, `${name} should return 400 for body ${payload}`)
      const data = (await res.json()) as { error?: string }
      assert.equal(data.error, 'invalid json body', `${name} error message mismatch for ${payload}`)
    }
  }
})

// ============================================================
// 3. 书签批量写入 100 条分块验证（import / reorder / batch）
// ============================================================

test('runChunkedBatch and bookmark import/reorder/batch chunk writes in batches of 100', async () => {
  assert.equal(BOOKMARK_BATCH_CHUNK_SIZE, 100)

  const seenSizes: number[] = []
  await runChunkedBatch(
    {
      async batch(stmts) {
        seenSizes.push(stmts.length)
        return []
      }
    },
    Array.from({ length: 235 }, (_, i) => i)
  )
  assert.deepEqual(seenSizes, [100, 100, 35])

  function makeChunkTrackingDb() {
    const batchSizes: number[] = []
    const db = {
      prepare() {
        return {
          bind(...vals: unknown[]) {
            return {
              vals,
              async all() {
                return { results: [] }
              },
              async first() {
                return { max_sort: 0 }
              },
              async run() {
                return { meta: { changes: 1 } }
              }
            }
          }
        }
      },
      async batch(stmts: unknown[]) {
        batchSizes.push(stmts.length)
        return []
      }
    }
    return { db, batchSizes }
  }

  // 1) import 250 bookmarks -> [100, 100, 50]
  const imp = makeChunkTrackingDb()
  const importRes = await bookmarkImportPost({
    request: new Request('https://nav.example.com/api/bookmarks/import', {
      method: 'POST',
      body: JSON.stringify({
        bookmarks: Array.from({ length: 250 }, (_, i) => ({
          category: 'dev',
          href: `https://example.com/${i}`,
          value: `Item ${i}`
        }))
      })
    }),
    env: { DB: imp.db },
    params: {},
    data: { user: { sub: 1 } }
  } as never)
  assert.equal(importRes.status, 200)
  assert.deepEqual(imp.batchSizes, [100, 100, 50])

  // 2) reorder 250 ids -> [100, 100, 50]
  const reo = makeChunkTrackingDb()
  const reorderRes = await bookmarkReorderPost({
    request: new Request('https://nav.example.com/api/bookmarks/reorder', {
      method: 'POST',
      body: JSON.stringify({
        category: 'dev',
        ids: Array.from({ length: 250 }, (_, i) => i + 1)
      })
    }),
    env: { DB: reo.db },
    params: {},
    data: { user: { sub: 1 } }
  } as never)
  assert.equal(reorderRes.status, 200)
  assert.deepEqual(reo.batchSizes, [100, 100, 50])

  // 3) batch delete 250 ids -> [100, 100, 50]
  const bat = makeChunkTrackingDb()
  const batchRes = await bookmarkBatchPost({
    request: new Request('https://nav.example.com/api/bookmarks/batch', {
      method: 'POST',
      body: JSON.stringify({
        action: 'delete',
        ids: Array.from({ length: 250 }, (_, i) => i + 1)
      })
    }),
    env: { DB: bat.db },
    params: {},
    data: { user: { sub: 1 } }
  } as never)
  assert.equal(batchRes.status, 200)
  assert.deepEqual(bat.batchSizes, [100, 100, 50])
})
