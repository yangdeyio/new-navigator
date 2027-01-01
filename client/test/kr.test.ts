import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { JSDOM } from 'jsdom'
import * as Vue from 'vue'
import { parse as parseSfc, compileTemplate } from '@vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'
import { constantTimeEqual } from '../functions/lib/auth.ts'
import { authenticateKrSync } from '../functions/lib/krAuth.ts'
import {
  buildHighlightedSnippet,
  computeNextReviewAt,
  detectSourceType,
  highlightPlainText,
  isFeynmanDue,
  isTimestampGreaterThanSince,
  isTimestampNewer,
  normalizeUrl,
  parseUtcTimestampMs,
  readJsonObject,
  sanitizeHttpUrl,
  tokenizeSearchQuery,
  type KrDb,
  type KrDbBatchResult,
  type KrDbStatement
} from '../functions/lib/kr.ts'
import {
  KR_PREFETCH_IN_LIMIT,
  KR_SYNC_BATCH_SIZE,
  KR_SYNC_MAX_ITEMS,
  KrSyncLimitError,
  enqueueKrUrl,
  getKrCardDetail,
  getKrOverview,
  listKrCards,
  listKrConflictsAndRelations,
  listKrReviewCards,
  pullKrSync,
  pushKrSync,
  rateKrFeynmanCard,
  retryKrQueueItem,
  updateRelationVerdict
} from '../functions/lib/krService.ts'
import { onRequestPost as krSyncPushPost } from '../functions/api/kr/sync/push.ts'
import {
  KR_QUEUE_STALE_MS,
  canRetryQueueItem,
  isStaleProcessingQueueItem,
  parseHighlightSegments,
  safeHttpHref
} from '../src/utils/krClient.ts'

interface SqliteD1Stats {
  prepareCalls: number
  firstCalls: number
  allCalls: number
  runCalls: number
  batchCalls: number
  batchSizes: number[]
  totalRoundTrips: number
  preparedSqls: string[]
  reset(): void
}

// 轻量 KrDb 适配器，基于 Node 24 原生 node:sqlite 执行真实迁移与 SQL
function createSqliteD1(options: { enableBatch?: boolean } = {}): {
  db: KrDb
  raw: DatabaseSync
  stats: SqliteD1Stats
} {
  const { enableBatch = true } = options
  const raw = new DatabaseSync(':memory:')
  raw.exec('PRAGMA foreign_keys = ON;')

  const migrationsDir = resolve(import.meta.dirname, '../migrations')
  for (const file of [
    '0001_init.sql',
    '0003_features.sql',
    '0004_security.sql',
    '0005_v03_upgrade.sql',
    '0006_knowledge_ruminator.sql',
    '0007_p1_indexes.sql'
  ]) {
    raw.exec(readFileSync(resolve(migrationsDir, file), 'utf8'))
  }

  const stats: SqliteD1Stats = {
    prepareCalls: 0,
    firstCalls: 0,
    allCalls: 0,
    runCalls: 0,
    batchCalls: 0,
    batchSizes: [],
    totalRoundTrips: 0,
    preparedSqls: [],
    reset() {
      this.prepareCalls = 0
      this.firstCalls = 0
      this.allCalls = 0
      this.runCalls = 0
      this.batchCalls = 0
      this.batchSizes = []
      this.totalRoundTrips = 0
      this.preparedSqls = []
    }
  }

  const statementMeta = new WeakMap<KrDbStatement, { sql: string; bound: unknown[] }>()

  function makePrepared(sql: string, bound: unknown[] = []) {
    const stmtObj = {
      bind(...values: unknown[]) {
        // 模拟 Cloudflare D1 单条 SQL 最多 100 个绑定参数的硬上限
        if (values.length > 100) {
          throw new Error(`D1_ERROR: too many SQL variables (${values.length} > 100)`)
        }
        return makePrepared(sql, values)
      },
      async first<T = Record<string, unknown>>(): Promise<T | null> {
        stats.firstCalls++
        stats.totalRoundTrips++
        const stmt = raw.prepare(sql)
        const row = stmt.get(...(bound as never[]))
        return (row as T | undefined) ?? null
      },
      async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
        stats.allCalls++
        stats.totalRoundTrips++
        const stmt = raw.prepare(sql)
        const rows = stmt.all(...(bound as never[]))
        return { results: rows as T[] }
      },
      async run(): Promise<{ meta: { changes: number } }> {
        stats.runCalls++
        stats.totalRoundTrips++
        const stmt = raw.prepare(sql)
        const info = stmt.run(...(bound as never[]))
        return { meta: { changes: Number(info.changes ?? 0) } }
      }
    }
    statementMeta.set(stmtObj, { sql, bound })
    return stmtObj
  }

  const db: KrDb = {
    prepare(sql: string) {
      stats.prepareCalls++
      stats.preparedSqls.push(sql)
      return makePrepared(sql)
    }
  }

  if (enableBatch) {
    db.batch = async <T = unknown>(statements: KrDbStatement[]): Promise<KrDbBatchResult<T>[]> => {
      stats.batchCalls++
      stats.batchSizes.push(statements.length)
      stats.totalRoundTrips++
      const results: KrDbBatchResult<T>[] = []
      raw.exec('BEGIN')
      try {
        for (const stmt of statements) {
          const meta = statementMeta.get(stmt)
          if (!meta) {
            throw new Error('Unknown statement passed to sqlite batch adapter')
          }
          const compiled = raw.prepare(meta.sql)
          const info = compiled.run(...(meta.bound as never[]))
          results.push({ results: [], meta: { changes: Number(info.changes ?? 0) } })
        }
        raw.exec('COMMIT')
      } catch (err) {
        raw.exec('ROLLBACK')
        throw err
      }
      return results
    }
  }

  return { db, raw, stats }
}

function seedUsers(raw: DatabaseSync) {
  raw.exec(`
    INSERT INTO users (id, username, password_hash, salt) VALUES (1, 'blake', 'h1', 's1');
    INSERT INTO users (id, username, password_hash, salt) VALUES (2, 'alice', 'h2', 's2');
  `)
}

function makeAuthReq(authHeader?: string): Request {
  return {
    headers: {
      get: (name: string) => (name.toLowerCase() === 'authorization' ? (authHeader ?? null) : null)
    }
  } as unknown as Request
}

// ============================================================
// 1. D1 0006 迁移 Schema 与约束校验
// ============================================================

test('0006_knowledge_ruminator.sql creates 5 tables, indexes, FKs, and zero FTS5 virtual tables', () => {
  const { raw } = createSqliteD1()
  const migrationSql = readFileSync(
    resolve(import.meta.dirname, '../migrations/0006_knowledge_ruminator.sql'),
    'utf8'
  )
  const sqlWithoutComments = migrationSql.replace(/--.*$/gm, '')
  assert.doesNotMatch(
    sqlWithoutComments,
    /create\s+virtual\s+table|fts5/i,
    'must not create FTS5 virtual tables'
  )
  const virtualTables = raw
    .prepare("SELECT name, sql FROM sqlite_master WHERE sql LIKE '%VIRTUAL TABLE%'")
    .all()
  assert.equal(virtualTables.length, 0)

  const tables = raw
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'kr_%' ORDER BY name")
    .all() as { name: string }[]
  assert.deepEqual(
    tables.map((t) => t.name),
    ['kr_cards', 'kr_feynman_cards', 'kr_queue', 'kr_relations', 'kr_sync_state']
  )

  const indexes = raw
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_kr_%' ORDER BY name")
    .all() as { name: string }[]
  assert.deepEqual(indexes.map((i) => i.name), [
    'idx_kr_cards_digested',
    'idx_kr_cards_source_digested',
    'idx_kr_cards_user_norm_url',
    'idx_kr_feynman_card',
    'idx_kr_queue_user_status',
    'idx_kr_relations_type'
  ])

  // 验证 ON DELETE SET NULL（删除 collection 后 kr_queue.collection_id 置空，行保留）
  seedUsers(raw)
  raw.exec(
    "INSERT INTO collections (id, user_id, href, title) VALUES (10, 1, 'https://example.com/a', 'A');"
  )
  raw.exec(
    `INSERT INTO kr_queue (user_id, url, normalized_url, collection_id, created_at, updated_at)
     VALUES (1, 'https://example.com/a', 'https://example.com/a', 10, '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z');`
  )
  raw.exec('DELETE FROM collections WHERE id = 10;')
  const row = raw.prepare('SELECT collection_id FROM kr_queue WHERE user_id = 1').get() as {
    collection_id: number | null
  }
  assert.equal(row.collection_id, null)
})

// ============================================================
// 2. Bearer 恒定时间鉴权与 503 / 401
// ============================================================

test('constantTimeEqual compares UTF-8 bytes safely across equal and different lengths', () => {
  assert.equal(constantTimeEqual('a'.repeat(32), 'a'.repeat(32)), true)
  assert.equal(constantTimeEqual('a'.repeat(32), 'a'.repeat(31) + 'b'), false)
  assert.equal(constantTimeEqual('short', 'much-longer-secret-token'), false)
  assert.equal(constantTimeEqual('中文密钥测试', '中文密钥测试'), true)
  assert.equal(constantTimeEqual('中文密钥测试', '中文密钥测A'), false)
})

test('authenticateKrSync enforces 503 for missing/short token and 401 for bad token', async () => {
  const { db, raw } = createSqliteD1()
  seedUsers(raw)
  const validToken = 'k'.repeat(32)

  // 未配置 token -> 503
  const r1 = await authenticateKrSync(makeAuthReq(`Bearer ${validToken}`), { DB: db })
  assert.equal(r1.ok, false)
  if (!r1.ok) assert.equal(r1.response.status, 503)

  // token 长度不足 32 -> 503
  const r2 = await authenticateKrSync(makeAuthReq('Bearer short-token'), {
    DB: db,
    KR_SYNC_TOKEN: 'short-token',
    KR_SYNC_USER_ID: '1'
  })
  assert.equal(r2.ok, false)
  if (!r2.ok) assert.equal(r2.response.status, 503)

  // 缺失 Authorization -> 401
  const r3 = await authenticateKrSync(makeAuthReq(), {
    DB: db,
    KR_SYNC_TOKEN: validToken,
    KR_SYNC_USER_ID: '1'
  })
  assert.equal(r3.ok, false)
  if (!r3.ok) assert.equal(r3.response.status, 401)

  // 错误 token -> 401
  const r4 = await authenticateKrSync(makeAuthReq(`Bearer ${'x'.repeat(32)}`), {
    DB: db,
    KR_SYNC_TOKEN: validToken,
    KR_SYNC_USER_ID: '1'
  })
  assert.equal(r4.ok, false)
  if (!r4.ok) assert.equal(r4.response.status, 401)

  // 用户配置缺失 -> 503
  const r5 = await authenticateKrSync(makeAuthReq(`Bearer ${validToken}`), {
    DB: db,
    KR_SYNC_TOKEN: validToken
  })
  assert.equal(r5.ok, false)
  if (!r5.ok) assert.equal(r5.response.status, 503)

  // 配置的用户不存在 -> 401
  const r6 = await authenticateKrSync(makeAuthReq(`Bearer ${validToken}`), {
    DB: db,
    KR_SYNC_TOKEN: validToken,
    KR_SYNC_USER_ID: '999'
  })
  assert.equal(r6.ok, false)
  if (!r6.ok) assert.equal(r6.response.status, 401)

  // 通过 KR_SYNC_USER_ID 鉴权成功
  const okById = await authenticateKrSync(makeAuthReq(`Bearer ${validToken}`), {
    DB: db,
    KR_SYNC_TOKEN: validToken,
    KR_SYNC_USER_ID: '1'
  })
  assert.equal(okById.ok, true)
  if (okById.ok) {
    assert.equal(okById.user.sub, 1)
    assert.equal(okById.user.username, 'blake')
  }

  // 通过 KR_SYNC_USERNAME 鉴权成功
  const okByName = await authenticateKrSync(makeAuthReq(`Bearer ${validToken}`), {
    DB: db,
    KR_SYNC_TOKEN: validToken,
    KR_SYNC_USERNAME: 'alice'
  })
  assert.equal(okByName.ok, true)
  if (okByName.ok) {
    assert.equal(okByName.user.sub, 2)
    assert.equal(okByName.user.username, 'alice')
  }
})

// ============================================================
// 3. URL 协议安全防 XSS、规范化与平台识别
// ============================================================

test('URL sanitizer blocks javascript:/data:/vbscript: XSS and normalizes tracking params', () => {
  assert.equal(sanitizeHttpUrl('javascript:alert(1)'), '')
  assert.equal(sanitizeHttpUrl('JAVASCRIPT:alert(1)'), '')
  assert.equal(sanitizeHttpUrl('data:text/html,<script>alert(1)</script>'), '')
  assert.equal(sanitizeHttpUrl('vbscript:msgbox(1)'), '')
  assert.equal(sanitizeHttpUrl('file:///etc/passwd'), '')
  assert.equal(safeHttpHref('javascript:alert(1)'), undefined)
  assert.equal(safeHttpHref('https://x.com/user/status/123'), 'https://x.com/user/status/123')

  const n1 = normalizeUrl('HTTPS://WWW.Bilibili.com/video/BV1xx/?spm=1&b=2&utm_source=x&a=1#frag')
  const n2 = normalizeUrl('https://www.bilibili.com/video/BV1xx?a=1&b=2')
  assert.equal(n1, n2)

  assert.equal(detectSourceType('https://x.com/foo/status/1'), 'x')
  assert.equal(detectSourceType('https://zhuanlan.zhihu.com/p/123'), 'zhihu')
  assert.equal(detectSourceType('https://www.bilibili.com/video/BV1xx'), 'bilibili')
  assert.equal(detectSourceType('https://youtu.be/abc123'), 'youtube')
  assert.equal(detectSourceType('https://www.douyin.com/video/123'), 'douyin')
  assert.equal(detectSourceType('https://example.org/post'), 'web')
})

// ============================================================
// 4. 安全 <mark> 高亮不破坏 HTML 实体与防 XSS
// ============================================================

test('highlightPlainText & buildHighlightedSnippet never break HTML entities and neutralize XSS', () => {
  const malicious = 'A & B <script>alert("xss")</script> &amp; quot \'test\''

  // 搜索 "amp" 绝不能破坏由 "&" 转义出的 "&amp;"
  const hlAmp = highlightPlainText(malicious, ['amp'])
  assert.ok(!hlAmp.includes('<script>'), 'raw script tag must be escaped')
  assert.ok(hlAmp.includes('&amp; B'), 'first literal & must stay valid &amp;')
  assert.ok(hlAmp.includes('&amp;<mark>amp</mark>;'), 'literal &amp; text highlights amp cleanly')

  // 搜索 "script" 时标签仍保持转义
  const hlScript = highlightPlainText(malicious, ['script'])
  assert.ok(hlScript.includes('&lt;<mark>script</mark>&gt;'))
  assert.ok(!hlScript.includes('<script>'))

  // 中文多词高亮与客户端无 v-html 分段还原一致
  const cnText = '分布式共识算法在网络分区下必须在一致性和可用性之间权衡，这是 CAP 定理核心边界。'
  const terms = tokenizeSearchQuery('共识 CAP')
  const snippet = buildHighlightedSnippet(cnText, terms, 120)
  assert.ok(snippet.includes('<mark>共识</mark>'))
  assert.ok(snippet.includes('<mark>CAP</mark>'))

  const segments = parseHighlightSegments(hlAmp)
  assert.equal(segments.map((s) => s.text).join(''), malicious)
  assert.equal(segments.some((s) => s.marked && s.text === 'amp'), true)
})

// ============================================================
// 5. UTC 时间戳解析与 LWW 同步合并 + collection_id 回标 is_read=1
// ============================================================

test('UTC timestamp comparison handles different timezone offsets and fractional seconds', () => {
  // 2026-12-24T08:00:00+08:00 === 2026-12-24T00:00:00Z
  const tUtc = '2026-12-24T00:00:00.000Z'
  const tPlus8 = '2026-12-24T08:00:00+08:00'
  const tPlus8Later = '2026-12-24T08:00:01+08:00'
  assert.equal(parseUtcTimestampMs(tUtc), parseUtcTimestampMs(tPlus8))
  assert.equal(isTimestampNewer(tPlus8Later, tUtc), true)
  assert.equal(isTimestampNewer(tUtc, tPlus8Later), false)
  // 字符串字典序 '2026-12-24T08:00:00+08:00' > '2026-12-24T01:00:00Z'，但真实 UTC 上后者晚 1 小时！
  assert.equal(isTimestampNewer('2026-12-24T01:00:00Z', '2026-12-24T08:00:00+08:00'), true)
  assert.equal(
    isTimestampGreaterThanSince('2026-12-24T08:00:00+08:00', '2026-12-24T01:00:00Z'),
    false
  )
})

test('pushKrSync enforces LWW for verdicts & feynman ratings, sanitizes source_url, and marks collection is_read=1', async () => {
  const { db, raw } = createSqliteD1()
  seedUsers(raw)

  // 为用户 1 和用户 2 各建一条未读收藏
  raw.exec(`
    INSERT INTO collections (id, user_id, href, title, is_read)
      VALUES (101, 1, 'https://example.com/article?utm_source=tw', 'Article 1', 0);
    INSERT INTO collections (id, user_id, href, title, is_read)
      VALUES (202, 2, 'https://example.com/other', 'Alice Article', 0);
  `)

  // 用户 1 从稍后读送去反刍
  const enq = await enqueueKrUrl(
    db,
    1,
    {
      url: 'https://example.com/article?utm_source=tw',
      title: 'Article 1',
      note: '精读机制',
      collection_id: 101
    },
    '2026-12-24T00:00:00.000Z'
  )
  assert.equal(enq.ok, true)
  if (!enq.ok) return

  // 重复投喂（即便去掉了 utm 参数）应返回 409
  const dup = await enqueueKrUrl(db, 1, { url: 'https://example.com/article' })
  assert.equal(dup.ok, false)
  if (!dup.ok) {
    assert.equal(dup.status, 409)
    assert.equal(dup.queue_id, enq.item.id)
  }

  // Mac 首次 pull 拿到 queued_items
  const pull1 = await pullKrSync(db, 1, null, '2026-12-24T00:01:00.000Z')
  assert.equal(pull1.queued_items.length, 1)
  assert.equal(pull1.queued_items[0].collection_id, 101)

  // Mac 首次 push 卡片（含一条非法 javascript: source_url）、关系、费曼题与 queue_update=done
  const push1 = await pushKrSync(
    db,
    1,
    {
      heartbeat_at: '2026-12-24T00:05:00.000Z',
      mac_version: '0.2.0',
      cards: [
        {
          id: 'card-old',
          title: '旧卡：CAP 定理',
          source_url: 'https://example.com/old',
          source_type: 'web',
          digested_at: '2026-12-20T00:00:00.000Z',
          domains: ['分布式'],
          one_liner: '网络分区时 C 与 A 不可兼得',
          implicit_assumptions: ['异步网络模型'],
          boundaries: ['不适用于单机系统']
        },
        {
          id: 'card-new',
          title: '新卡：PACELC 定理',
          source_url: 'javascript:alert(1)',
          source_type: 'web',
          digested_at: '2026-12-24T00:04:00.000Z',
          domains: ['分布式'],
          one_liner: '无分区时需在延迟与一致性间权衡'
        }
      ],
      relations: [
        {
          relation_key: 'card-old|card-new|conflict',
          source_card_id: 'card-old',
          target_card_id: 'card-new',
          relation_type: 'conflict',
          conflict_type: 'boundary_diff',
          summary: '新卡扩展了无分区场景',
          verdict: 'pending',
          verdict_updated_at: '2026-12-24T00:04:00.000Z'
        }
      ],
      feynman_cards: [
        {
          quiz_id: 'quiz-1',
          card_id: 'card-new',
          question: '为什么 PACELC 比 CAP 更贴近生产系统？',
          reference_answer: '因为大多数时间没有网络分区，延迟和一致性的权衡持续存在。',
          rubric: ['指出无分区常态', '说明延迟与一致性权衡'],
          attempts: 0,
          last_rating: '',
          next_review_at: '',
          rating_updated_at: ''
        }
      ],
      queue_updates: [
        {
          cloud_queue_id: enq.item.id,
          status: 'done',
          card_id: 'card-new',
          title: '新卡：PACELC 定理',
          updated_at: '2026-12-24T00:05:00.000Z'
        }
      ]
    },
    '2026-12-24T00:05:00.000Z'
  )

  assert.equal(push1.ok, true)
  assert.equal(push1.upserted_cards, 2)
  assert.equal(push1.upserted_relations, 1)
  assert.equal(push1.upserted_feynman, 1)
  assert.equal(push1.updated_queue, 1)

  // 非法 source_url 已被置空
  const cardNewDetail = await getKrCardDetail(db, 1, 'card-new')
  assert.ok(cardNewDetail)
  assert.equal(cardNewDetail.card.source_url, '')

  // collection_id=101 已自动回标 is_read=1，而其他用户的 202 不受影响
  const col1 = raw.prepare('SELECT is_read FROM collections WHERE id = 101').get() as { is_read: number }
  const col2 = raw.prepare('SELECT is_read FROM collections WHERE id = 202').get() as { is_read: number }
  assert.equal(col1.is_read, 1)
  assert.equal(col2.is_read, 0)

  // 云端浏览器修改冲突裁决 & 费曼自评（时间 01:00:00Z）
  const vRes = await updateRelationVerdict(
    db,
    1,
    'card-old|card-new|conflict',
    'coexist',
    '2026-12-24T01:00:00.000Z'
  )
  assert.equal(vRes.ok, true)

  const rateRes = await rateKrFeynmanCard(
    db,
    1,
    'quiz-1',
    'mastered',
    Date.parse('2026-12-24T01:00:00.000Z')
  )
  assert.equal(rateRes.ok, true)

  // Mac 用更旧的时间戳（注意 +08:00 写法的 08:30 = 00:30Z < 01:00Z）再次 push，云端更新必须保留！
  await pushKrSync(
    db,
    1,
    {
      relations: [
        {
          relation_key: 'card-old|card-new|conflict',
          source_card_id: 'card-old',
          target_card_id: 'card-new',
          relation_type: 'conflict',
          verdict: 'pending',
          verdict_updated_at: '2026-12-24T08:30:00+08:00'
        }
      ],
      feynman_cards: [
        {
          quiz_id: 'quiz-1',
          card_id: 'card-new',
          question: '为什么 PACELC 比 CAP 更贴近生产系统？',
          reference_answer: '参考答案',
          attempts: 0,
          last_rating: '',
          next_review_at: '',
          rating_updated_at: '2026-12-24T08:30:00+08:00'
        }
      ]
    },
    '2026-12-24T01:05:00.000Z'
  )

  const relRow = raw
    .prepare("SELECT verdict, verdict_updated_at FROM kr_relations WHERE user_id = 1 AND relation_key = 'card-old|card-new|conflict'")
    .get() as { verdict: string; verdict_updated_at: string }
  assert.equal(relRow.verdict, 'coexist')
  assert.equal(relRow.verdict_updated_at, '2026-12-24T01:00:00.000Z')

  const qRow = raw
    .prepare("SELECT attempts, last_rating FROM kr_feynman_cards WHERE user_id = 1 AND quiz_id = 'quiz-1'")
    .get() as { attempts: number; last_rating: string }
  assert.equal(qRow.attempts, 1)
  assert.equal(qRow.last_rating, 'mastered')

  // Mac 用 since=08:30+08:00 (00:30Z) pull 应拿到 01:00Z 的 verdict_updates 和 feynman_updates
  const pull2 = await pullKrSync(db, 1, '2026-12-24T08:30:00+08:00', '2026-12-24T01:06:00.000Z')
  assert.equal(pull2.verdict_updates.length, 1)
  assert.equal(pull2.verdict_updates[0].verdict, 'coexist')
  assert.equal(pull2.feynman_updates.length, 1)
  assert.equal(pull2.feynman_updates[0].last_rating, 'mastered')

  // Mac 用 since=09:00+08:00 (01:00Z) pull 不再重复返回旧变更
  const pull3 = await pullKrSync(db, 1, '2026-12-24T09:00:00+08:00', '2026-12-24T01:07:00.000Z')
  assert.equal(pull3.verdict_updates.length, 0)
  assert.equal(pull3.feynman_updates.length, 0)
})

// ============================================================
// 6. 活跃冲突双端存在校验与多用户隔离
// ============================================================

test('overview active_conflicts only counts pending conflicts where both endpoint cards exist', async () => {
  const { db, raw } = createSqliteD1()
  seedUsers(raw)

  await pushKrSync(db, 1, {
    cards: [
      { id: 'c1', title: '卡 1', digested_at: '2026-12-23T00:00:00Z' },
      { id: 'c2', title: '卡 2', digested_at: '2026-12-23T01:00:00Z' }
    ],
    relations: [
      // 有效 pending 冲突（双端 c1 & c2 都存在）-> 计入
      {
        relation_key: 'c1|c2|conflict',
        source_card_id: 'c1',
        target_card_id: 'c2',
        relation_type: 'conflict',
        verdict: 'pending'
      },
      // 孤立冲突（target_card_id 不存在）-> 不计入！
      {
        relation_key: 'c1|missing|conflict',
        source_card_id: 'c1',
        target_card_id: 'missing',
        relation_type: 'conflict',
        verdict: 'pending'
      },
      // 已裁决冲突 -> 不计入活跃冲突
      {
        relation_key: 'c2|c1|conflict',
        source_card_id: 'c2',
        target_card_id: 'c1',
        relation_type: 'conflict',
        verdict: 'supersede'
      }
    ]
  })

  const overview1 = await getKrOverview(db, 1, Date.parse('2026-12-24T00:00:00Z'))
  assert.equal(overview1.total_cards, 2)
  assert.equal(overview1.active_conflicts, 1)

  const conflictsData = await listKrConflictsAndRelations(db, 1)
  // 只返回两端卡片都存在的冲突（2 条，其中 1 条 pending、1 条 supersede）
  assert.equal(conflictsData.conflicts.length, 2)
  assert.equal(conflictsData.stats.pending, 1)

  // 用户 2 完全隔离，看不到用户 1 的数据
  const overview2 = await getKrOverview(db, 2, Date.parse('2026-12-24T00:00:00Z'))
  assert.equal(overview2.total_cards, 0)
  assert.equal(overview2.active_conflicts, 0)
})

// ============================================================
// 7. 费曼 3 档间隔调度与队列失败重试
// ============================================================

test('Feynman spaced repetition scheduling computes +7d / +2d / immediate and filters due_only & only_missed', async () => {
  const baseMs = Date.parse('2026-12-24T00:00:00.000Z')
  assert.equal(computeNextReviewAt('mastered', baseMs), '2026-12-31T00:00:00.000Z')
  assert.equal(computeNextReviewAt('fuzzy', baseMs), '2026-12-26T00:00:00.000Z')
  assert.equal(computeNextReviewAt('missed', baseMs), '2026-12-24T00:00:00.000Z')

  assert.equal(isFeynmanDue({ attempts: 0, last_rating: '', next_review_at: '' }, baseMs), true)
  assert.equal(
    isFeynmanDue({ attempts: 1, last_rating: 'mastered', next_review_at: '2026-12-31T00:00:00.000Z' }, baseMs),
    false
  )
  assert.equal(
    isFeynmanDue(
      { attempts: 1, last_rating: 'mastered', next_review_at: '2026-12-31T00:00:00.000Z' },
      Date.parse('2026-12-31T00:00:00.000Z')
    ),
    true
  )

  const { db, raw } = createSqliteD1()
  seedUsers(raw)
  await pushKrSync(db, 1, {
    cards: [{ id: 'c1', title: '测试卡' }],
    feynman_cards: [
      { quiz_id: 'q1', card_id: 'c1', question: 'Q1', reference_answer: 'A1' },
      { quiz_id: 'q2', card_id: 'c1', question: 'Q2', reference_answer: 'A2' },
      { quiz_id: 'q3', card_id: 'c1', question: 'Q3', reference_answer: 'A3' }
    ]
  })

  await rateKrFeynmanCard(db, 1, 'q1', 'mastered', baseMs)
  await rateKrFeynmanCard(db, 1, 'q2', 'missed', baseMs)

  // q1(+7d) 不到期，q2(missed) 与 q3(未答) 到期
  const due = await listKrReviewCards(db, 1, { dueOnly: true }, baseMs + 1000)
  assert.deepEqual(
    due.items.map((i) => i.quiz_id).sort(),
    ['q2', 'q3']
  )

  const missed = await listKrReviewCards(db, 1, { onlyMissed: true }, baseMs + 1000)
  assert.deepEqual(
    missed.items.map((i) => i.quiz_id),
    ['q2']
  )
})

test('listKrCards filters by query, domains, platforms and retryKrQueueItem requeues failed items', async () => {
  const { db, raw } = createSqliteD1()
  seedUsers(raw)

  await pushKrSync(db, 1, {
    cards: [
      {
        id: 'c-rust',
        title: 'Rust 所有权 & 生命周期',
        source_type: 'zhihu',
        domains: ['编程语言'],
        one_liner: '编译期通过借用检查器消除数据竞争',
        digested_at: '2026-12-23T00:00:00Z'
      },
      {
        id: 'c-econ',
        title: '边际效用递减',
        source_type: 'x',
        domains: ['经济学'],
        one_liner: '每增加一单位消费带来的新增满足感逐步下降',
        digested_at: '2026-12-10T00:00:00Z'
      }
    ]
  })

  const res = await listKrCards(
    db,
    1,
    { q: '所有权 借用', domains: ['编程语言'], platforms: ['zhihu'] },
    Date.parse('2026-12-24T00:00:00Z')
  )
  assert.equal(res.total, 1)
  assert.equal(res.cards[0].id, 'c-rust')
  assert.ok(res.cards[0].title_highlight?.includes('<mark>所有权</mark>'))
  assert.ok(res.cards[0].title_highlight?.includes('&amp;'))

  // 队列失败与重试
  const enq = await enqueueKrUrl(db, 1, { url: 'https://www.zhihu.com/question/12345' })
  assert.equal(enq.ok, true)
  if (!enq.ok) return

  await pushKrSync(db, 1, {
    queue_updates: [
      {
        cloud_queue_id: enq.item.id,
        status: 'failed',
        error_message: 'fetch timeout'
      }
    ]
  })

  const retried = await retryKrQueueItem(db, 1, enq.item.id)
  assert.equal(retried.ok, true)
  if (retried.ok) {
    assert.equal(retried.item.status, 'queued')
    assert.equal(retried.item.retries, 1)
    assert.equal(retried.item.error_message, '')
  }
})

// ============================================================
// 8. P1/P2 专项回归用例（6 类核心回归 + P2 边界防护）
// ============================================================

test('transfer relation with empty target_card_id and 4-segment relation_key round-trips end-to-end', async () => {
  const { db, raw } = createSqliteD1()
  seedUsers(raw)

  const pushRes = await pushKrSync(db, 1, {
    cards: [
      {
        id: 'card-bio',
        title: '免疫系统负反馈机制',
        one_liner: '通过调节性 T 细胞抑制过度免疫应答',
        digested_at: '2026-12-24T00:00:00Z'
      }
    ],
    relations: [
      {
        // 不传 relation_key，校验 4 段式 fallback `${source}|${target}|${type}|0`
        source_card_id: 'card-bio',
        target_card_id: '',
        relation_type: 'transfer',
        summary: '可将负反馈熔断思想迁移到微服务限流系统',
        transfer_domain: '分布式系统架构',
        transfer_action: '在网关层引入自适应背压与熔断阈值'
      }
    ]
  })
  assert.equal(pushRes.upserted_relations, 1)

  const savedRel = raw
    .prepare('SELECT relation_key, target_card_id FROM kr_relations WHERE user_id = 1')
    .get() as { relation_key: string; target_card_id: string }
  assert.equal(savedRel.relation_key, 'card-bio||transfer|0')
  assert.equal(savedRel.target_card_id, '')

  const detail = await getKrCardDetail(db, 1, 'card-bio')
  assert.ok(detail)
  assert.equal(detail.relations.length, 1)
  assert.equal(detail.relations[0].relation_type, 'transfer')
  assert.equal(detail.relations[0].peer_card, null)
  assert.equal(detail.relations[0].transfer_domain, '分布式系统架构')
  assert.equal(detail.relations[0].transfer_action, '在网关层引入自适应背压与熔断阈值')

  const list = await listKrConflictsAndRelations(db, 1)
  assert.equal(list.conflicts.length, 0)
  assert.equal(list.relations.length, 1)
  assert.equal(list.relations[0].source_card.id, 'card-bio')
  assert.equal(list.relations[0].target_card, null)
  assert.equal(list.relations[0].transfer_domain, '分布式系统架构')
})

test('LWW preserves cloud verdict/rating on equal UTC timestamps (Z vs +08:00) and empty timestamps, and protects fresh queue retry', async () => {
  const { db, raw } = createSqliteD1()
  seedUsers(raw)

  await pushKrSync(db, 1, {
    cards: [
      { id: 'c1', title: 'C1' },
      { id: 'c2', title: 'C2' }
    ],
    relations: [
      {
        relation_key: 'c1|c2|conflict|0',
        source_card_id: 'c1',
        target_card_id: 'c2',
        relation_type: 'conflict',
        verdict: 'pending',
        verdict_updated_at: '2026-12-23T00:00:00.000Z'
      }
    ],
    feynman_cards: [
      {
        quiz_id: 'q-lww',
        card_id: 'c1',
        question: 'Q',
        reference_answer: 'A'
      }
    ]
  })

  // 云端写入裁决与评分：2026-12-24T00:00:00.000Z
  await updateRelationVerdict(db, 1, 'c1|c2|conflict|0', 'coexist', '2026-12-24T00:00:00.000Z')
  await rateKrFeynmanCard(db, 1, 'q-lww', 'mastered', Date.parse('2026-12-24T00:00:00.000Z'))

  // 1) 相等时间戳（+08:00 等价于 00:00:00.000Z）尝试覆写 -> 必须保留云端值
  await pushKrSync(db, 1, {
    relations: [
      {
        relation_key: 'c1|c2|conflict|0',
        source_card_id: 'c1',
        target_card_id: 'c2',
        relation_type: 'conflict',
        verdict: 'pending',
        verdict_updated_at: '2026-12-24T08:00:00+08:00'
      }
    ],
    feynman_cards: [
      {
        quiz_id: 'q-lww',
        card_id: 'c1',
        question: 'Q',
        reference_answer: 'A',
        attempts: 0,
        last_rating: 'missed',
        rating_updated_at: '2026-12-24T08:00:00+08:00'
      }
    ]
  })

  // 2) 空时间戳尝试覆写 -> 必须保留云端值
  await pushKrSync(db, 1, {
    relations: [
      {
        relation_key: 'c1|c2|conflict|0',
        source_card_id: 'c1',
        target_card_id: 'c2',
        relation_type: 'conflict',
        verdict: 'supersede',
        verdict_updated_at: ''
      }
    ],
    feynman_cards: [
      {
        quiz_id: 'q-lww',
        card_id: 'c1',
        question: 'Q',
        reference_answer: 'A',
        attempts: 0,
        last_rating: '',
        rating_updated_at: ''
      }
    ]
  })

  const rel = raw
    .prepare("SELECT verdict, verdict_updated_at FROM kr_relations WHERE relation_key = 'c1|c2|conflict|0'")
    .get() as { verdict: string; verdict_updated_at: string }
  assert.equal(rel.verdict, 'coexist')
  assert.equal(rel.verdict_updated_at, '2026-12-24T00:00:00.000Z')

  const fc = raw
    .prepare("SELECT attempts, last_rating, rating_updated_at FROM kr_feynman_cards WHERE quiz_id = 'q-lww'")
    .get() as { attempts: number; last_rating: string; rating_updated_at: string }
  assert.equal(fc.attempts, 1)
  assert.equal(fc.last_rating, 'mastered')

  // 3) 严格更新的时间戳（+1s）允许覆写
  await pushKrSync(db, 1, {
    relations: [
      {
        relation_key: 'c1|c2|conflict|0',
        source_card_id: 'c1',
        target_card_id: 'c2',
        relation_type: 'conflict',
        verdict: 'supersede',
        verdict_updated_at: '2026-12-24T08:00:01+08:00'
      }
    ]
  })
  const relUpdated = raw
    .prepare("SELECT verdict FROM kr_relations WHERE relation_key = 'c1|c2|conflict|0'")
    .get() as { verdict: string }
  assert.equal(relUpdated.verdict, 'supersede')

  // 4) 队列旧 failed 不得覆盖 Web 刚重试的较新 queued
  const enq = await enqueueKrUrl(
    db,
    1,
    { url: 'https://example.com/retry-race' },
    '2026-12-24T00:00:00.000Z'
  )
  assert.equal(enq.ok, true)
  if (!enq.ok) return
  await pushKrSync(db, 1, {
    queue_updates: [
      {
        cloud_queue_id: enq.item.id,
        status: 'failed',
        error_message: 'timeout',
        updated_at: '2026-12-24T00:01:00.000Z'
      }
    ]
  })
  await retryKrQueueItem(db, 1, enq.item.id, '2026-12-24T00:02:00.000Z')
  // 旧的 failed 更新（00:01:00Z <= 00:02:00Z）被忽略
  await pushKrSync(db, 1, {
    queue_updates: [
      {
        cloud_queue_id: enq.item.id,
        status: 'failed',
        error_message: 'stale timeout',
        updated_at: '2026-12-24T00:01:00.000Z'
      }
    ]
  })
  const qAfter = raw
    .prepare('SELECT status, error_message FROM kr_queue WHERE id = ?')
    .get(enq.item.id) as { status: string; error_message: string }
  assert.equal(qAfter.status, 'queued')
  assert.equal(qAfter.error_message, '')
})

test('cross-user IDOR isolation blocks reading/mutating other users records and foreign collection_id', async () => {
  const { db, raw } = createSqliteD1()
  seedUsers(raw)

  raw.exec(`
    INSERT INTO collections (id, user_id, href, title, is_read)
      VALUES (301, 2, 'https://example.com/alice-secret', 'Alice Secret', 0);
  `)

  await pushKrSync(db, 1, {
    cards: [
      { id: 'u1-c1', title: 'Blake Card 1' },
      { id: 'u1-c2', title: 'Blake Card 2' }
    ],
    relations: [
      {
        relation_key: 'u1-c1|u1-c2|conflict|0',
        source_card_id: 'u1-c1',
        target_card_id: 'u1-c2',
        relation_type: 'conflict',
        verdict: 'pending'
      }
    ],
    feynman_cards: [
      { quiz_id: 'u1-q1', card_id: 'u1-c1', question: 'Q', reference_answer: 'A' }
    ]
  })
  const u1Queue = await enqueueKrUrl(db, 1, { url: 'https://example.com/u1-only' })
  assert.equal(u1Queue.ok, true)
  if (!u1Queue.ok) return

  // 用户 2 越权访问/修改用户 1 的卡片、裁决、费曼题、队列项全部失败
  assert.equal(await getKrCardDetail(db, 2, 'u1-c1'), null)
  const badVerdict = await updateRelationVerdict(db, 2, 'u1-c1|u1-c2|conflict|0', 'coexist')
  assert.equal(badVerdict.ok, false)
  if (!badVerdict.ok) assert.equal(badVerdict.status, 404)

  const badRate = await rateKrFeynmanCard(db, 2, 'u1-q1', 'mastered')
  assert.equal(badRate.ok, false)
  if (!badRate.ok) assert.equal(badRate.status, 404)

  const badRetry = await retryKrQueueItem(db, 2, u1Queue.item.id)
  assert.equal(badRetry.ok, false)
  if (!badRetry.ok) assert.equal(badRetry.status, 404)

  // 用户 1 投喂时携带用户 2 的 collection_id=301 -> 404 拒绝
  const foreignColEnq = await enqueueKrUrl(db, 1, {
    url: 'https://example.com/alice-secret',
    collection_id: 301
  })
  assert.equal(foreignColEnq.ok, false)
  if (!foreignColEnq.ok) assert.equal(foreignColEnq.status, 404)

  // 用户 1 pushKrSync 携带用户 2 的 collection_id=301 -> 绝不回标用户 2 的 collections.is_read
  await pushKrSync(db, 1, {
    queue_updates: [
      {
        url: 'https://example.com/alice-secret',
        status: 'done',
        card_id: 'u1-c1',
        collection_id: 301
      }
    ]
  })
  const aliceCol = raw.prepare('SELECT is_read FROM collections WHERE id = 301').get() as {
    is_read: number
  }
  assert.equal(aliceCol.is_read, 0)
})

test('0006 migration is idempotent, enqueueKrUrl rejects XSS schemes with 400, whitespace token returns 503, and normalizeUrl aligns twitter/youtu.be', async () => {
  const { db, raw } = createSqliteD1()
  seedUsers(raw)

  // 重复执行 0006_knowledge_ruminator.sql 必须完全幂等不报错
  const sql0006 = readFileSync(
    resolve(import.meta.dirname, '../migrations/0006_knowledge_ruminator.sql'),
    'utf8'
  )
  assert.doesNotThrow(() => raw.exec(sql0006))

  // enqueueKrUrl 严格拒绝 javascript: / data: 返回 400
  for (const badUrl of [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'not-a-url'
  ]) {
    const res = await enqueueKrUrl(db, 1, { url: badUrl })
    assert.equal(res.ok, false)
    if (!res.ok) assert.equal(res.status, 400)
  }

  // readJsonObject 拒绝 null / 数组，返回 null（路由层统一回 400 而非 500）
  const nullReq = { json: async () => null } as unknown as Request
  const arrReq = { json: async () => ['a'] } as unknown as Request
  assert.equal(await readJsonObject(nullReq), null)
  assert.equal(await readJsonObject(arrReq), null)

  // 32 个纯空格环境变量不得绕过 503
  const wsAuth = await authenticateKrSync(makeAuthReq(`Bearer ${' '.repeat(32)}`), {
    DB: db,
    KR_SYNC_TOKEN: ' '.repeat(32),
    KR_SYNC_USER_ID: '1'
  })
  assert.equal(wsAuth.ok, false)
  if (!wsAuth.ok) assert.equal(wsAuth.response.status, 503)

  // normalizeUrl 对齐 twitter.com <-> x.com 与 youtu.be <-> youtube.com/watch
  assert.equal(
    normalizeUrl('https://twitter.com/OpenAI/status/12345?s=20&utm_source=abc'),
    normalizeUrl('https://mobile.x.com/OpenAI/status/12345?s=20')
  )
  assert.equal(
    normalizeUrl('https://youtu.be/dQw4w9WgXcQ?si=xyz&t=42'),
    normalizeUrl('https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=42')
  )

  // 并发投喂触发 UNIQUE 约束时，捕获并转为 409 而非 500
  const raceDb: KrDb = {
    prepare(sql: string) {
      return {
        bind() {
          return {
            async first<T = unknown>(): Promise<T | null> {
              if (sql.includes('INSERT INTO kr_queue')) {
                throw new Error('UNIQUE constraint failed: kr_queue.user_id, kr_queue.normalized_url')
              }
              return null
            },
            async all<T = unknown>(): Promise<{ results?: T[] }> {
              return { results: [] }
            },
            async run(): Promise<{ meta: { changes?: number } }> {
              return { meta: { changes: 0 } }
            }
          }
        }
      }
    }
  }
  const raceRes = await enqueueKrUrl(raceDb, 1, { url: 'https://example.com/race-dup' })
  assert.equal(raceRes.ok, false)
  if (!raceRes.ok) assert.equal(raceRes.status, 409)
})

test('getKrCardDetail chunks peer card queries when card has >100 linked peer cards (D1 100-param cap)', async () => {
  const { db, raw } = createSqliteD1()
  seedUsers(raw)

  const cards: Record<string, unknown>[] = [{ id: 'hub-card', title: 'Hub Card' }]
  const relations: Record<string, unknown>[] = []
  for (let i = 1; i <= 125; i++) {
    const peerId = `peer-${String(i).padStart(3, '0')}`
    cards.push({ id: peerId, title: `Peer Card ${i}` })
    relations.push({
      relation_key: `hub-card|${peerId}|complement|0`,
      source_card_id: 'hub-card',
      target_card_id: peerId,
      relation_type: 'complement',
      summary: `Complement ${i}`
    })
  }

  await pushKrSync(db, 1, { cards, relations })

  // createSqliteD1 内部已对 bind(>100) 抛错；若未分片此处必报错
  const detail = await getKrCardDetail(db, 1, 'hub-card')
  assert.ok(detail)
  assert.equal(detail.relations.length, 125)
  assert.equal(detail.relations.every((r) => r.peer_card !== null), true)
})

test('KrReviewView.vue strictly omits reference_answer and rubric from DOM before reveal and disables rating buttons', async () => {
  const sfcPath = resolve(import.meta.dirname, '../src/components/kr/KrReviewView.vue')
  const source = readFileSync(sfcPath, 'utf8')
  const { descriptor } = parseSfc(source, { filename: 'KrReviewView.vue' })
  assert.ok(descriptor.template, 'KrReviewView.vue must have a <template>')

  // 确认模板中不使用 CSS blur 遮罩参考答案
  assert.doesNotMatch(source, /filter\s*:\s*blur/i)

  const compiled = compileTemplate({
    source: descriptor.template.content,
    filename: 'KrReviewView.vue',
    id: 'kr-review-test',
    ssr: false,
    compilerOptions: { mode: 'function' }
  })
  assert.equal(compiled.errors.length, 0)

  const renderFn = new Function('Vue', compiled.code)(Vue) as Vue.RenderFunction

  const sampleCard = {
    quiz_id: 'quiz-mask-test',
    card_id: 'card-1',
    question: '为什么需要严格 DOM 遮罩？',
    reference_answer: 'SECRET_REFERENCE_ANSWER_TEXT_9981',
    rubric: ['SECRET_RUBRIC_POINT_ALPHA', 'SECRET_RUBRIC_POINT_BETA'],
    attempts: 1,
    last_rating: 'fuzzy',
    next_review_at: '',
    rating_updated_at: '',
    created_at: '2026-12-24T00:00:00Z',
    card_title: '测试知识卡',
    card_one_liner: '一句话',
    card_domains: ['安全'],
    card_source_type: 'web',
    is_due: true
  }

  async function renderWithState(revealed: boolean): Promise<Document> {
    const app = Vue.createSSRApp({
      render: renderFn,
      components: {
        'a-spin': { template: '<div />' },
        'a-button': { template: '<button><slot /></button>' }
      },
      data() {
        return {
          filterMode: 'due',
          items: [sampleCard],
          stats: { total: 1, due: 1, missed: 0, fuzzy: 1, mastered: 0 },
          currentIndex: 0,
          revealed,
          draftOpen: false,
          draftText: '',
          checkedRubric: {} as Record<number, boolean>,
          loading: false,
          loadError: false,
          rating: false
        }
      },
      computed: {
        currentCard() {
          return sampleCard
        },
        checkedRubricCount() {
          return 0
        }
      },
      methods: {
        feynmanRatingLabel: () => '模糊',
        setFilterMode: () => {},
        fetchCards: () => {},
        persistDraft: () => {},
        revealAnswer: () => {},
        toggleRubric: () => {},
        submitRating: () => {},
        stepCard: () => {}
      }
    })
    const html = await renderToString(app)
    return new JSDOM(html).window.document
  }

  // 展开前：DOM 中严禁出现参考答案与判分要点，且 3 个自评按钮全部 disabled
  const hiddenDoc = await renderWithState(false)
  const hiddenHtml = hiddenDoc.documentElement.outerHTML
  assert.ok(!hiddenHtml.includes('SECRET_REFERENCE_ANSWER_TEXT_9981'))
  assert.ok(!hiddenHtml.includes('SECRET_RUBRIC_POINT_ALPHA'))
  assert.ok(!hiddenHtml.includes('SECRET_RUBRIC_POINT_BETA'))
  const hiddenRateBtns = [...hiddenDoc.querySelectorAll('button.rate-btn')]
  assert.equal(hiddenRateBtns.length, 3)
  assert.equal(hiddenRateBtns.every((b) => b.hasAttribute('disabled')), true)

  // 展开后：参考答案与判分要点复选框完整渲染，自评按钮启用
  const revealedDoc = await renderWithState(true)
  const revealedHtml = revealedDoc.documentElement.outerHTML
  assert.ok(revealedHtml.includes('SECRET_REFERENCE_ANSWER_TEXT_9981'))
  assert.ok(revealedHtml.includes('SECRET_RUBRIC_POINT_ALPHA'))
  assert.ok(revealedHtml.includes('SECRET_RUBRIC_POINT_BETA'))
  const revealedRateBtns = [...revealedDoc.querySelectorAll('button.rate-btn')]
  assert.equal(revealedRateBtns.length, 3)
  assert.equal(revealedRateBtns.every((b) => !b.hasAttribute('disabled')), true)
})

// ============================================================
// 9. 二轮质检精准回归：队列状态机（去重历史 done / 同秒 failed / 防旧重试 / 防 done 回退）
//    + 同对卡片 |0/|1 多关系共存与亚秒幂等
// ============================================================

test('queue state machine allows dedup done with historical digested_at and marks collection is_read=1, and blocks done downgrade', async () => {
  const { db, raw } = createSqliteD1()
  seedUsers(raw)

  raw.exec(`
    INSERT INTO collections (id, user_id, href, title, is_read)
      VALUES (401, 1, 'https://example.com/historical-dedup', 'Historical Article', 0);
  `)

  const enq = await enqueueKrUrl(
    db,
    1,
    {
      url: 'https://example.com/historical-dedup',
      title: 'Historical Article',
      collection_id: 401
    },
    '2026-12-24T04:00:00.789Z'
  )
  assert.equal(enq.ok, true)
  if (!enq.ok) return

  // (a) Track A 命中本地去重卡，携历史 digested_at（2026-12-01）回报 done -> 必须转 done 并回标 is_read=1
  const serverTime = '2026-12-24T04:01:00.000Z'
  const pushRes = await pushKrSync(
    db,
    1,
    {
      queue_updates: [
        {
          cloud_queue_id: enq.item.id,
          status: 'done',
          card_id: 'card-hist-1',
          updated_at: '2026-12-01T10:00:00+08:00'
        }
      ]
    },
    serverTime
  )
  assert.equal(pushRes.updated_queue, 1)

  const qRow = raw
    .prepare('SELECT status, card_id, updated_at FROM kr_queue WHERE id = ?')
    .get(enq.item.id) as { status: string; card_id: string; updated_at: string }
  assert.equal(qRow.status, 'done')
  assert.equal(qRow.card_id, 'card-hist-1')
  assert.equal(qRow.updated_at, serverTime)

  const col = raw.prepare('SELECT is_read FROM collections WHERE id = 401').get() as { is_read: number }
  assert.equal(col.is_read, 1)

  // 防 done 回退：较旧或相等时间戳的 failed 不得将 done 降级
  await pushKrSync(
    db,
    1,
    {
      queue_updates: [
        {
          cloud_queue_id: enq.item.id,
          status: 'failed',
          error_message: 'stale failure',
          updated_at: '2026-12-24T04:01:00.000Z'
        }
      ]
    },
    '2026-12-24T04:02:00.000Z'
  )
  const qAfter = raw.prepare('SELECT status FROM kr_queue WHERE id = ?').get(enq.item.id) as {
    status: string
  }
  assert.equal(qAfter.status, 'done')
})

test('queue state machine accepts same-second .000+08:00 failed for .789Z queued item and blocks older failed (-60s) over Web retry', async () => {
  const { db, raw } = createSqliteD1()
  seedUsers(raw)

  // (b) 云端在 00:00:00.789Z 入队；Track A 同秒秒级 now_iso() 08:00:00+08:00 (00:00:00.000Z) 回报快速失败 -> 必须落库 failed
  const enq = await enqueueKrUrl(
    db,
    1,
    { url: 'https://example.com/same-second-fail' },
    '2026-12-24T00:00:00.789Z'
  )
  assert.equal(enq.ok, true)
  if (!enq.ok) return

  await pushKrSync(
    db,
    1,
    {
      queue_updates: [
        {
          cloud_queue_id: enq.item.id,
          status: 'failed',
          error_message: '403 forbidden',
          updated_at: '2026-12-24T08:00:00+08:00'
        }
      ]
    },
    '2026-12-24T00:00:00.900Z'
  )
  const qFailed = raw
    .prepare('SELECT status, error_message FROM kr_queue WHERE id = ?')
    .get(enq.item.id) as { status: string; error_message: string }
  assert.equal(qFailed.status, 'failed')
  assert.equal(qFailed.error_message, '403 forbidden')

  // (c) Web 在 00:05:00.500Z 点击重试（status=queued, retries=1）；
  // 更早的旧 failed（-60s = 00:04:00Z）及同秒 <= floorSec（00:05:00Z）都不得覆盖重试后的 queued
  await retryKrQueueItem(db, 1, enq.item.id, '2026-12-24T00:05:00.500Z')
  await pushKrSync(
    db,
    1,
    {
      queue_updates: [
        {
          cloud_queue_id: enq.item.id,
          status: 'failed',
          error_message: 'older -60s error',
          updated_at: '2026-12-24T08:04:00+08:00'
        }
      ]
    },
    '2026-12-24T00:05:01.000Z'
  )
  const qStillQueued = raw
    .prepare('SELECT status, error_message, retries FROM kr_queue WHERE id = ?')
    .get(enq.item.id) as { status: string; error_message: string; retries: number }
  assert.equal(qStillQueued.status, 'queued')
  assert.equal(qStillQueued.error_message, '')
  assert.equal(qStillQueued.retries, 1)

  // 同秒 <= floorSec 的旧 failed 也不得覆盖 retries > 0 的 queued
  await pushKrSync(
    db,
    1,
    {
      queue_updates: [
        {
          cloud_queue_id: enq.item.id,
          status: 'failed',
          error_message: 'same-sec stale error',
          updated_at: '2026-12-24T08:05:00+08:00'
        }
      ]
    },
    '2026-12-24T00:05:01.000Z'
  )
  const qStillQueued2 = raw
    .prepare('SELECT status FROM kr_queue WHERE id = ?')
    .get(enq.item.id) as { status: string }
  assert.equal(qStillQueued2.status, 'queued')

  // 新一秒（00:05:01Z > floorSec）的新一轮失败应正常落库
  await pushKrSync(
    db,
    1,
    {
      queue_updates: [
        {
          cloud_queue_id: enq.item.id,
          status: 'failed',
          error_message: 'second attempt failed',
          updated_at: '2026-12-24T08:05:01+08:00'
        }
      ]
    },
    '2026-12-24T00:05:02.000Z'
  )
  const qFailedAgain = raw
    .prepare('SELECT status, error_message FROM kr_queue WHERE id = ?')
    .get(enq.item.id) as { status: string; error_message: string }
  assert.equal(qFailedAgain.status, 'failed')
  assert.equal(qFailedAgain.error_message, 'second attempt failed')
})

test('same card pair supports |0 and |1 multi-relations and sub-second UTC timestamps (.789Z / .200Z / .789000+08:00) behave idempotently', async () => {
  const { db, raw } = createSqliteD1()
  seedUsers(raw)

  // 亚秒时间戳解析与比较：.789Z > .200Z，且 .789Z === 08:00:00.789000+08:00
  assert.equal(isTimestampNewer('2026-12-24T00:00:00.789Z', '2026-12-24T00:00:00.200Z'), true)
  assert.equal(isTimestampNewer('2026-12-24T00:00:00.200Z', '2026-12-24T00:00:00.789Z'), false)
  assert.equal(
    parseUtcTimestampMs('2026-12-24T00:00:00.789Z'),
    parseUtcTimestampMs('2026-12-24T08:00:00.789000+08:00')
  )
  assert.equal(
    isTimestampNewer('2026-12-24T08:00:00.789000+08:00', '2026-12-24T00:00:00.789Z'),
    false
  )

  await pushKrSync(db, 1, {
    cards: [
      { id: 'pair-a', title: 'Pair A' },
      { id: 'pair-b', title: 'Pair B' }
    ],
    relations: [
      {
        relation_key: 'pair-a|pair-b|conflict|0',
        source_card_id: 'pair-a',
        target_card_id: 'pair-b',
        relation_type: 'conflict',
        conflict_type: 'premise_diff',
        summary: '前提维度冲突 #0',
        verdict: 'pending',
        verdict_updated_at: '2026-12-24T00:00:00.200Z'
      },
      {
        relation_key: 'pair-a|pair-b|conflict|1',
        source_card_id: 'pair-a',
        target_card_id: 'pair-b',
        relation_type: 'conflict',
        conflict_type: 'boundary_diff',
        summary: '边界维度冲突 #1',
        verdict: 'pending',
        verdict_updated_at: '2026-12-24T00:00:00.200Z'
      }
    ]
  })

  // 独立裁决 |0 为 coexist（.789Z），不影响 |1
  await updateRelationVerdict(db, 1, 'pair-a|pair-b|conflict|0', 'coexist', '2026-12-24T00:00:00.789Z')

  // 用等价亚秒 .789000+08:00 与更旧 .200Z 重推 |0 -> 幂等保留云端 coexist
  await pushKrSync(db, 1, {
    relations: [
      {
        relation_key: 'pair-a|pair-b|conflict|0',
        source_card_id: 'pair-a',
        target_card_id: 'pair-b',
        relation_type: 'conflict',
        verdict: 'pending',
        verdict_updated_at: '2026-12-24T08:00:00.789000+08:00'
      }
    ]
  })

  const list = await listKrConflictsAndRelations(db, 1)
  assert.equal(list.conflicts.length, 2)
  const r0 = list.conflicts.find((c) => c.relation_key === 'pair-a|pair-b|conflict|0')
  const r1 = list.conflicts.find((c) => c.relation_key === 'pair-a|pair-b|conflict|1')
  assert.equal(r0?.verdict, 'coexist')
  assert.equal(r1?.verdict, 'pending')
})

// ============================================================
// 10. pushKrSync D1 批量化（消除 N+1、分块提交、LWW 一致性与无 batch 回退）
// ============================================================

test('pushKrSync uses bulk prefetch and db.batch() to keep 9 cards + 45 relations + 18 feynman_cards within <= 6 D1 round-trips', async () => {
  const { db, raw, stats } = createSqliteD1({ enableBatch: true })
  seedUsers(raw)

  const cards: Record<string, unknown>[] = []
  for (let i = 1; i <= 9; i++) {
    cards.push({
      id: `prod-card-${i}`,
      title: `生产压测卡 #${i}`,
      source_url: `https://example.com/card/${i}`,
      source_type: 'web',
      digested_at: '2026-12-24T00:00:00.000Z',
      domains: ['系统设计'],
      one_liner: `核心机制摘要 #${i}`,
      raw_excerpt: 'A'.repeat(1500)
    })
  }

  const relations: Record<string, unknown>[] = []
  for (let i = 0; i < 45; i++) {
    const src = `prod-card-${(i % 9) + 1}`
    const tgt = `prod-card-${((i + 1) % 9) + 1}`
    relations.push({
      relation_key: `${src}|${tgt}|complement|${i}`,
      source_card_id: src,
      target_card_id: tgt,
      relation_type: 'complement',
      summary: `关系 #${i}`,
      verdict: 'pending',
      verdict_updated_at: '2026-12-24T00:00:00.000Z'
    })
  }

  const feynmanCards: Record<string, unknown>[] = []
  for (let i = 1; i <= 18; i++) {
    feynmanCards.push({
      quiz_id: `prod-quiz-${i}`,
      card_id: `prod-card-${((i - 1) % 9) + 1}`,
      question: `费曼问题 #${i}`,
      reference_answer: `参考答案 #${i}`,
      rubric: ['要点 A', '要点 B']
    })
  }

  stats.reset()
  const serverTime = '2026-12-24T12:00:00.000Z'
  const res = await pushKrSync(
    db,
    1,
    {
      heartbeat_at: serverTime,
      mac_version: '0.3.0',
      cards,
      relations,
      feynman_cards: feynmanCards
    },
    serverTime
  )

  assert.equal(res.ok, true)
  assert.equal(res.upserted_cards, 9)
  assert.equal(res.upserted_relations, 45)
  assert.equal(res.upserted_feynman, 18)
  assert.equal(res.updated_queue, 0)
  assert.equal(res.server_time, serverTime)

  // 9 + 45 + 18 + 1(kr_sync_state) = 73 条写语句 -> 2 次 batch([50, 23]) + 2 次预取 SELECT = 4 次往返（原实现为 136+ 次）
  assert.equal(stats.firstCalls, 0)
  assert.equal(stats.runCalls, 0)
  assert.equal(stats.allCalls, 2)
  assert.equal(stats.batchCalls, 2)
  assert.deepEqual(stats.batchSizes, [KR_SYNC_BATCH_SIZE, 23])
  assert.equal(stats.totalRoundTrips, 4)
  assert.ok(stats.totalRoundTrips <= 6)

  // 验证落库完整
  assert.equal((raw.prepare('SELECT COUNT(*) AS c FROM kr_cards WHERE user_id = 1').get() as { c: number }).c, 9)
  assert.equal(
    (raw.prepare('SELECT COUNT(*) AS c FROM kr_relations WHERE user_id = 1').get() as { c: number }).c,
    45
  )
  assert.equal(
    (raw.prepare('SELECT COUNT(*) AS c FROM kr_feynman_cards WHERE user_id = 1').get() as { c: number }).c,
    18
  )

  // 空 relations/feynman_cards/queue_updates 时不发任何多余预取 SELECT
  stats.reset()
  await pushKrSync(
    db,
    1,
    {
      cards: [{ id: 'prod-card-1', title: '仅更新单卡' }]
    },
    '2026-12-24T12:05:00.000Z'
  )
  assert.equal(stats.allCalls, 0)
  assert.equal(stats.firstCalls, 0)
  assert.equal(stats.batchCalls, 1)
  assert.deepEqual(stats.batchSizes, [2]) // 1 card + 1 kr_sync_state
  assert.equal(stats.totalRoundTrips, 1)
})

test('pushKrSync batch prefetch preserves LWW semantics (local newer, cloud newer, equal sub-second, and in-batch duplicate keys)', async () => {
  const { db, raw, stats } = createSqliteD1({ enableBatch: true })
  seedUsers(raw)

  await pushKrSync(db, 1, {
    cards: [
      { id: 'c1', title: 'C1' },
      { id: 'c2', title: 'C2' }
    ],
    relations: [
      {
        relation_key: 'rel-cloud-newer',
        source_card_id: 'c1',
        target_card_id: 'c2',
        relation_type: 'conflict',
        verdict: 'coexist',
        verdict_updated_at: '2026-12-24T10:00:00.789Z'
      },
      {
        relation_key: 'rel-local-newer',
        source_card_id: 'c1',
        target_card_id: 'c2',
        relation_type: 'conflict',
        verdict: 'coexist',
        verdict_updated_at: '2026-12-24T10:00:00.200Z'
      },
      {
        relation_key: 'rel-equal-ts',
        source_card_id: 'c1',
        target_card_id: 'c2',
        relation_type: 'conflict',
        verdict: 'coexist',
        verdict_updated_at: '2026-12-24T10:00:00.789Z'
      }
    ],
    feynman_cards: [
      {
        quiz_id: 'q-cloud-newer',
        card_id: 'c1',
        question: 'Q1',
        reference_answer: 'A1',
        attempts: 3,
        last_rating: 'mastered',
        next_review_at: '2026-12-31T10:00:00.789Z',
        rating_updated_at: '2026-12-24T10:00:00.789Z'
      },
      {
        quiz_id: 'q-local-newer',
        card_id: 'c1',
        question: 'Q2',
        reference_answer: 'A2',
        attempts: 1,
        last_rating: 'fuzzy',
        next_review_at: '2026-12-26T10:00:00.200Z',
        rating_updated_at: '2026-12-24T10:00:00.200Z'
      },
      {
        quiz_id: 'q-equal-ts',
        card_id: 'c1',
        question: 'Q3',
        reference_answer: 'A3',
        attempts: 2,
        last_rating: 'mastered',
        next_review_at: '2026-12-31T10:00:00.789Z',
        rating_updated_at: '2026-12-24T10:00:00.789Z'
      }
    ]
  })

  stats.reset()
  await pushKrSync(db, 1, {
    relations: [
      // 云端更新（.789Z > .788Z）-> 保留云端 coexist
      {
        relation_key: 'rel-cloud-newer',
        source_card_id: 'c1',
        target_card_id: 'c2',
        relation_type: 'conflict',
        verdict: 'supersede',
        verdict_updated_at: '2026-12-24T10:00:00.788Z'
      },
      // 本地严格更新（.790Z > .200Z）-> 覆写为 supersede
      {
        relation_key: 'rel-local-newer',
        source_card_id: 'c1',
        target_card_id: 'c2',
        relation_type: 'conflict',
        verdict: 'supersede',
        verdict_updated_at: '2026-12-24T10:00:00.790Z'
      },
      // 同时间戳（+08:00 等价于 .789Z）-> 保留云端 coexist
      {
        relation_key: 'rel-equal-ts',
        source_card_id: 'c1',
        target_card_id: 'c2',
        relation_type: 'conflict',
        verdict: 'pending',
        verdict_updated_at: '2026-12-24T18:00:00.789000+08:00'
      },
      // 同批次重复 key：先新后旧 -> 必须保留较新的 supersede
      {
        relation_key: 'rel-dup-in-batch',
        source_card_id: 'c1',
        target_card_id: 'c2',
        relation_type: 'conflict',
        verdict: 'supersede',
        verdict_updated_at: '2026-12-24T11:00:00.000Z'
      },
      {
        relation_key: 'rel-dup-in-batch',
        source_card_id: 'c1',
        target_card_id: 'c2',
        relation_type: 'conflict',
        verdict: 'pending',
        verdict_updated_at: '2026-12-24T10:59:59.999Z'
      }
    ],
    feynman_cards: [
      // 云端更新 -> 保留云端 mastered / attempts=3
      {
        quiz_id: 'q-cloud-newer',
        card_id: 'c1',
        question: 'Q1',
        reference_answer: 'A1',
        attempts: 1,
        last_rating: 'missed',
        next_review_at: '2026-12-24T10:00:00.500Z',
        rating_updated_at: '2026-12-24T10:00:00.500Z'
      },
      // 本地严格更新（.790Z > .200Z）-> 覆写为 mastered / attempts=2
      {
        quiz_id: 'q-local-newer',
        card_id: 'c1',
        question: 'Q2',
        reference_answer: 'A2',
        attempts: 2,
        last_rating: 'mastered',
        next_review_at: '2026-12-31T10:00:00.790Z',
        rating_updated_at: '2026-12-24T10:00:00.790Z'
      },
      // 同时间戳 -> 保留云端 mastered / attempts=2
      {
        quiz_id: 'q-equal-ts',
        card_id: 'c1',
        question: 'Q3',
        reference_answer: 'A3',
        attempts: 0,
        last_rating: 'missed',
        next_review_at: '2026-12-24T10:00:00.789Z',
        rating_updated_at: '2026-12-24T18:00:00.789000+08:00'
      },
      // 同批次重复 quiz_id：先新后旧 -> 必须保留较新的 mastered / attempts=4
      {
        quiz_id: 'q-dup-in-batch',
        card_id: 'c1',
        question: 'Q4',
        reference_answer: 'A4',
        attempts: 4,
        last_rating: 'mastered',
        next_review_at: '2026-12-31T11:00:00.000Z',
        rating_updated_at: '2026-12-24T11:00:00.000Z'
      },
      {
        quiz_id: 'q-dup-in-batch',
        card_id: 'c1',
        question: 'Q4',
        reference_answer: 'A4',
        attempts: 1,
        last_rating: 'missed',
        next_review_at: '2026-12-24T10:00:00.000Z',
        rating_updated_at: '2026-12-24T10:00:00.000Z'
      }
    ]
  })

  // 2 次预取 + 1 次 batch（11 条写语句）
  assert.equal(stats.allCalls, 2)
  assert.equal(stats.batchCalls, 1)
  assert.equal(stats.totalRoundTrips, 3)

  const getRel = (key: string) => ({
    ...(raw
      .prepare('SELECT verdict, verdict_updated_at FROM kr_relations WHERE user_id = 1 AND relation_key = ?')
      .get(key) as { verdict: string; verdict_updated_at: string })
  })

  assert.deepEqual(getRel('rel-cloud-newer'), {
    verdict: 'coexist',
    verdict_updated_at: '2026-12-24T10:00:00.789Z'
  })
  assert.deepEqual(getRel('rel-local-newer'), {
    verdict: 'supersede',
    verdict_updated_at: '2026-12-24T10:00:00.790Z'
  })
  assert.deepEqual(getRel('rel-equal-ts'), {
    verdict: 'coexist',
    verdict_updated_at: '2026-12-24T10:00:00.789Z'
  })
  assert.deepEqual(getRel('rel-dup-in-batch'), {
    verdict: 'supersede',
    verdict_updated_at: '2026-12-24T11:00:00.000Z'
  })

  const getQuiz = (id: string) => ({
    ...(raw
      .prepare(
        'SELECT attempts, last_rating, rating_updated_at FROM kr_feynman_cards WHERE user_id = 1 AND quiz_id = ?'
      )
      .get(id) as { attempts: number; last_rating: string; rating_updated_at: string })
  })

  assert.deepEqual(getQuiz('q-cloud-newer'), {
    attempts: 3,
    last_rating: 'mastered',
    rating_updated_at: '2026-12-24T10:00:00.789Z'
  })
  assert.deepEqual(getQuiz('q-local-newer'), {
    attempts: 2,
    last_rating: 'mastered',
    rating_updated_at: '2026-12-24T10:00:00.790Z'
  })
  assert.deepEqual(getQuiz('q-equal-ts'), {
    attempts: 2,
    last_rating: 'mastered',
    rating_updated_at: '2026-12-24T10:00:00.789Z'
  })
  assert.deepEqual(getQuiz('q-dup-in-batch'), {
    attempts: 4,
    last_rating: 'mastered',
    rating_updated_at: '2026-12-24T11:00:00.000Z'
  })
})

test('pushKrSync chunks writes beyond KR_SYNC_BATCH_SIZE and falls back to sequential stmt.run() when db.batch is absent', async () => {
  // 1) 超阈值分块提交：60 cards + 45 relations + 19 feynman_cards + 1 sync_state = 125 条写语句 -> [50, 50, 25]
  const batched = createSqliteD1({ enableBatch: true })
  seedUsers(batched.raw)

  const cards: Record<string, unknown>[] = []
  for (let i = 1; i <= 60; i++) {
    cards.push({ id: `chunk-card-${i}`, title: `Chunk Card ${i}` })
  }
  const relations: Record<string, unknown>[] = []
  for (let i = 1; i <= 45; i++) {
    relations.push({
      relation_key: `chunk-card-1|chunk-card-${i + 1}|complement|0`,
      source_card_id: 'chunk-card-1',
      target_card_id: `chunk-card-${i + 1}`,
      relation_type: 'complement',
      summary: `Chunk Rel ${i}`
    })
  }
  const feynmanCards: Record<string, unknown>[] = []
  for (let i = 1; i <= 19; i++) {
    feynmanCards.push({
      quiz_id: `chunk-quiz-${i}`,
      card_id: `chunk-card-${i}`,
      question: `Q${i}`,
      reference_answer: `A${i}`
    })
  }

  batched.stats.reset()
  const chunkRes = await pushKrSync(batched.db, 1, {
    cards,
    relations,
    feynman_cards: feynmanCards
  })
  assert.equal(chunkRes.upserted_cards, 60)
  assert.equal(chunkRes.upserted_relations, 45)
  assert.equal(chunkRes.upserted_feynman, 19)
  assert.equal(batched.stats.allCalls, 2)
  assert.equal(batched.stats.batchCalls, 3)
  assert.deepEqual(batched.stats.batchSizes, [KR_SYNC_BATCH_SIZE, KR_SYNC_BATCH_SIZE, 25])
  assert.equal(batched.stats.runCalls, 0)
  assert.equal(batched.stats.totalRoundTrips, 5)
  assert.equal(
    (batched.raw.prepare('SELECT COUNT(*) AS c FROM kr_cards WHERE user_id = 1').get() as { c: number }).c,
    60
  )

  // 2) 无 db.batch() 时的逐条回退路径（兼容老的单测替身）
  const fallback = createSqliteD1({ enableBatch: false })
  seedUsers(fallback.raw)
  assert.equal(fallback.db.batch, undefined)

  fallback.raw.exec(`
    INSERT INTO collections (id, user_id, href, title, is_read)
      VALUES (501, 1, 'https://example.com/fallback-item', 'Fallback Article', 0);
  `)

  fallback.stats.reset()
  const fbRes = await pushKrSync(
    fallback.db,
    1,
    {
      cards: [
        { id: 'fb-c1', title: 'Fallback C1' },
        { id: 'fb-c2', title: 'Fallback C2' }
      ],
      relations: [
        {
          relation_key: 'fb-c1|fb-c2|conflict|0',
          source_card_id: 'fb-c1',
          target_card_id: 'fb-c2',
          relation_type: 'conflict',
          verdict: 'coexist',
          verdict_updated_at: '2026-12-24T01:00:00.000Z'
        }
      ],
      feynman_cards: [
        {
          quiz_id: 'fb-q1',
          card_id: 'fb-c1',
          question: 'Fallback Q1',
          reference_answer: 'Fallback A1',
          attempts: 1,
          last_rating: 'fuzzy',
          rating_updated_at: '2026-12-24T01:00:00.000Z'
        }
      ],
      queue_updates: [
        // 同 URL 连续两次更新（先入队再完成），验证内存状态跟踪与 collection is_read 回标
        {
          url: 'https://example.com/fallback-item',
          status: 'queued',
          collection_id: 501,
          updated_at: '2026-12-24T00:50:00.000Z'
        },
        {
          url: 'https://example.com/fallback-item',
          status: 'done',
          card_id: 'fb-c1',
          updated_at: '2026-12-24T01:00:00.000Z'
        }
      ]
    },
    '2026-12-24T01:00:00.000Z'
  )

  assert.equal(fbRes.ok, true)
  assert.equal(fbRes.upserted_cards, 2)
  assert.equal(fbRes.upserted_relations, 1)
  assert.equal(fbRes.upserted_feynman, 1)
  assert.equal(fbRes.updated_queue, 2)
  assert.equal(fallback.stats.batchCalls, 0)
  assert.equal(fallback.stats.firstCalls, 0)
  // 4 次预取（relations + feynman + queue + collections）
  assert.equal(fallback.stats.allCalls, 4)
  // 2 cards + 1 relation + 1 feynman + 2 queue + 1 collection is_read + 1 sync_state = 8 次逐条 run()
  assert.equal(fallback.stats.runCalls, 8)

  const fbQueue = {
    ...(fallback.raw
      .prepare("SELECT status, card_id, collection_id FROM kr_queue WHERE user_id = 1 AND normalized_url = 'https://example.com/fallback-item'")
      .get() as { status: string; card_id: string; collection_id: number })
  }
  assert.deepEqual(fbQueue, { status: 'done', card_id: 'fb-c1', collection_id: 501 })

  const fbCol = fallback.raw
    .prepare('SELECT is_read FROM collections WHERE id = 501')
    .get() as { is_read: number }
  assert.equal(fbCol.is_read, 1)

  // 回退路径下二次推送更旧时间戳依然严格执行 LWW 保护
  await pushKrSync(fallback.db, 1, {
    relations: [
      {
        relation_key: 'fb-c1|fb-c2|conflict|0',
        source_card_id: 'fb-c1',
        target_card_id: 'fb-c2',
        relation_type: 'conflict',
        verdict: 'pending',
        verdict_updated_at: '2026-12-24T00:30:00.000Z'
      }
    ],
    feynman_cards: [
      {
        quiz_id: 'fb-q1',
        card_id: 'fb-c1',
        question: 'Fallback Q1',
        reference_answer: 'Fallback A1',
        attempts: 0,
        last_rating: 'missed',
        rating_updated_at: '2026-12-24T00:30:00.000Z'
      }
    ]
  })

  const fbRel = fallback.raw
    .prepare("SELECT verdict FROM kr_relations WHERE relation_key = 'fb-c1|fb-c2|conflict|0'")
    .get() as { verdict: string }
  assert.equal(fbRel.verdict, 'coexist')
  const fbQuiz = {
    ...(fallback.raw
      .prepare("SELECT attempts, last_rating FROM kr_feynman_cards WHERE quiz_id = 'fb-q1'")
      .get() as { attempts: number; last_rating: string })
  }
  assert.deepEqual(fbQuiz, { attempts: 1, last_rating: 'fuzzy' })
})

// ============================================================
// 11. P1 深度加固回归：0007 迁移 / 精确预取 / 上限 413 / 乐观锁 / 读链路 / 卡死重试 / 诚实错误态
// ============================================================

test('0007_p1_indexes.sql adds normalized_source_url & auth_attempts index and accelerates enqueueKrUrl dedup with legacy fallback', async () => {
  const { db, raw } = createSqliteD1()
  seedUsers(raw)

  // 验证 0007 列与索引存在
  const cardCols = raw.prepare('PRAGMA table_info(kr_cards)').all() as { name: string }[]
  assert.ok(cardCols.some((c) => c.name === 'normalized_source_url'))

  const authIdx = raw
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_auth_attempts_window'")
    .get() as { name: string } | undefined
  assert.equal(authIdx?.name, 'idx_auth_attempts_window')

  // 验证 EXPLAIN QUERY PLAN 命中索引
  const cardPlan = raw
    .prepare(
      "EXPLAIN QUERY PLAN SELECT id FROM kr_cards WHERE user_id = 1 AND normalized_source_url = 'https://example.com/a' LIMIT 1"
    )
    .all() as { detail: string }[]
  assert.ok(cardPlan.some((p) => p.detail.includes('idx_kr_cards_user_norm_url')))

  const authPlan = raw
    .prepare('EXPLAIN QUERY PLAN DELETE FROM auth_attempts WHERE window_started_at < 1000')
    .all() as { detail: string }[]
  assert.ok(authPlan.some((p) => p.detail.includes('idx_auth_attempts_window')))

  // 1) 通过 pushKrSync 入库的卡片自动写入 normalized_source_url -> O(1) 索引查重命中 409
  await pushKrSync(db, 1, {
    cards: [
      {
        id: 'card-indexed',
        title: 'Indexed Card',
        source_url: 'https://twitter.com/OpenAI/status/999?utm_source=test'
      }
    ]
  })
  const savedNorm = raw
    .prepare("SELECT normalized_source_url FROM kr_cards WHERE user_id = 1 AND id = 'card-indexed'")
    .get() as { normalized_source_url: string }
  assert.equal(savedNorm.normalized_source_url, 'https://x.com/OpenAI/status/999')

  const dupIndexed = await enqueueKrUrl(db, 1, { url: 'https://mobile.x.com/OpenAI/status/999' })
  assert.equal(dupIndexed.ok, false)
  if (!dupIndexed.ok) {
    assert.equal(dupIndexed.status, 409)
    assert.equal(dupIndexed.card_id, 'card-indexed')
  }

  // 2) 兼容 0007 迁移前存量 normalized_source_url='' 的旧行 -> 仍可查重命中 409
  raw.exec(`
    INSERT INTO kr_cards (user_id, id, title, source_url, normalized_source_url, updated_at)
    VALUES (1, 'card-legacy', 'Legacy Card', 'https://youtu.be/abcXYZ123?si=track', '', '2026-12-20T00:00:00Z');
  `)
  const dupLegacy = await enqueueKrUrl(db, 1, { url: 'https://www.youtube.com/watch?v=abcXYZ123' })
  assert.equal(dupLegacy.ok, false)
  if (!dupLegacy.ok) {
    assert.equal(dupLegacy.status, 409)
    assert.equal(dupLegacy.card_id, 'card-legacy')
  }
})

test('pushKrSync uses 90-chunked IN prefetch for <=270 keys, falls back above 270, reuses prepare(), and rejects >KR_SYNC_MAX_ITEMS with 413', async () => {
  const { db, raw, stats } = createSqliteD1({ enableBatch: true })
  seedUsers(raw)

  // 建 95 条收藏用于验证 >90 分片预取（不触发 D1 100 参数异常）
  for (let i = 1; i <= 95; i++) {
    raw
      .prepare('INSERT INTO collections (id, user_id, href, title, is_read) VALUES (?, 1, ?, ?, 0)')
      .run(i, `https://example.com/col/${i}`, `Col ${i}`)
  }

  const cards = Array.from({ length: 20 }, (_, i) => ({
    id: `c-${i + 1}`,
    title: `Card ${i + 1}`,
    domains: ['工程'],
    tags: ['性能']
  }))
  const relations = Array.from({ length: 95 }, (_, i) => ({
    relation_key: `c-1|c-2|complement|${i}`,
    source_card_id: 'c-1',
    target_card_id: 'c-2',
    relation_type: 'complement',
    summary: `Rel ${i}`
  }))
  const feynmanCards = Array.from({ length: 95 }, (_, i) => ({
    quiz_id: `q-${i + 1}`,
    card_id: 'c-1',
    question: `Q ${i + 1}`,
    reference_answer: `A ${i + 1}`
  }))
  const queueUpdates = Array.from({ length: 95 }, (_, i) => ({
    url: `https://example.com/col/${i + 1}`,
    status: 'done',
    card_id: 'c-1',
    collection_id: i + 1
  }))

  stats.reset()
  const res = await pushKrSync(db, 1, {
    cards,
    relations,
    feynman_cards: feynmanCards,
    queue_updates: queueUpdates
  })
  assert.equal(res.upserted_cards, 20)
  assert.equal(res.upserted_relations, 95)
  assert.equal(res.upserted_feynman, 95)
  assert.equal(res.updated_queue, 95)

  // 验证 95 条 key 走 90 分片 IN (...) 精确预取（而非全表扫描），且每类写 SQL 仅 prepare 1 次
  const relPrefetchSqls = stats.preparedSqls.filter((s) => s.includes('FROM kr_relations'))
  assert.equal(relPrefetchSqls.length, 2)
  assert.ok(relPrefetchSqls.every((s) => s.includes('relation_key IN (')))

  const feynmanPrefetchSqls = stats.preparedSqls.filter((s) => s.includes('FROM kr_feynman_cards'))
  assert.equal(feynmanPrefetchSqls.length, 2)
  assert.ok(feynmanPrefetchSqls.every((s) => s.includes('quiz_id IN (')))

  const queuePrefetchSqls = stats.preparedSqls.filter((s) => s.includes('FROM kr_queue'))
  assert.equal(queuePrefetchSqls.length, 2)
  assert.ok(queuePrefetchSqls.every((s) => s.includes('normalized_url IN (')))

  const cardInsertPrepares = stats.preparedSqls.filter((s) => s.includes('INSERT INTO kr_cards'))
  const relInsertPrepares = stats.preparedSqls.filter((s) => s.includes('INSERT INTO kr_relations'))
  const feynmanInsertPrepares = stats.preparedSqls.filter((s) => s.includes('INSERT INTO kr_feynman_cards'))
  const queueInsertPrepares = stats.preparedSqls.filter((s) => s.includes('INSERT INTO kr_queue'))
  const colUpdatePrepares = stats.preparedSqls.filter((s) => s.includes('UPDATE collections SET is_read = 1'))
  assert.equal(cardInsertPrepares.length, 1, 'card upsert SQL should be prepared once outside loop')
  assert.equal(relInsertPrepares.length, 1, 'relation upsert SQL should be prepared once outside loop')
  assert.equal(feynmanInsertPrepares.length, 1, 'feynman upsert SQL should be prepared once outside loop')
  assert.equal(queueInsertPrepares.length, 1, 'queue insert SQL should be prepared once outside loop')
  assert.equal(colUpdatePrepares.length, 1, 'collection read SQL should be prepared once outside loop')

  // >270 key 回退为按 user_id 单次全表预取
  stats.reset()
  const manyRelations = Array.from({ length: KR_PREFETCH_IN_LIMIT + 5 }, (_, i) => ({
    relation_key: `c-1|c-2|complement|many-${i}`,
    source_card_id: 'c-1',
    target_card_id: 'c-2',
    relation_type: 'complement'
  }))
  await pushKrSync(db, 1, { relations: manyRelations })
  const fallbackPrefetchSqls = stats.preparedSqls.filter((s) => s.includes('FROM kr_relations'))
  assert.equal(fallbackPrefetchSqls.length, 1)
  assert.ok(!fallbackPrefetchSqls[0].includes('IN ('))

  // 恰好 1000 条有效数据（KR_SYNC_MAX_ITEMS 边界）不应因末尾追加 kr_sync_state 而误报 413
  const exactLimitCards = Array.from({ length: KR_SYNC_MAX_ITEMS }, (_, i) => ({
    id: `exact-limit-${i}`,
    title: `Exact Limit ${i}`
  }))
  const exactRes = await pushKrSync(db, 1, { cards: exactLimitCards })
  assert.equal(exactRes.ok, true)
  assert.equal(exactRes.upserted_cards, KR_SYNC_MAX_ITEMS)

  // 超单次条目上限返回 KrSyncLimitError / HTTP 413
  const tooManyCards = Array.from({ length: KR_SYNC_MAX_ITEMS + 1 }, (_, i) => ({
    id: `overflow-${i}`,
    title: `Overflow ${i}`
  }))
  await assert.rejects(
    () => pushKrSync(db, 1, { cards: tooManyCards }),
    (err: unknown) => err instanceof KrSyncLimitError && err.status === 413
  )

  const pushResp = await krSyncPushPost({
    request: new Request('https://nav.example.com/api/kr/sync/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cards: tooManyCards })
    }),
    env: { DB: db },
    params: {},
    data: { user: { sub: 1 } }
  } as never)
  assert.equal(pushResp.status, 413)
})

test('pushKrSync ON CONFLICT baseline timestamp lock protects concurrent Web verdict and Feynman rating from stale overwrite', async () => {
  const { db, raw } = createSqliteD1({ enableBatch: true })
  seedUsers(raw)

  await pushKrSync(db, 1, {
    cards: [
      { id: 'race-c1', title: 'C1' },
      { id: 'race-c2', title: 'C2' }
    ],
    relations: [
      {
        relation_key: 'race-c1|race-c2|conflict|0',
        source_card_id: 'race-c1',
        target_card_id: 'race-c2',
        relation_type: 'conflict',
        verdict: 'pending',
        verdict_updated_at: '2026-12-24T00:00:00.000Z'
      }
    ],
    feynman_cards: [
      {
        quiz_id: 'race-q1',
        card_id: 'race-c1',
        question: 'Q',
        reference_answer: 'A',
        attempts: 1,
        last_rating: 'fuzzy',
        next_review_at: '2026-12-26T00:00:00.000Z',
        rating_updated_at: '2026-12-24T00:00:00.000Z'
      }
    ]
  })

  // 包装 db.batch：模拟在预取之后、批量写落库之前，Web 端并发提交了裁决与费曼自评！
  let injectedConcurrentWebEdit = false
  const racingDb: KrDb = {
    prepare: db.prepare.bind(db),
    async batch(statements) {
      if (!injectedConcurrentWebEdit) {
        injectedConcurrentWebEdit = true
        await updateRelationVerdict(
          db,
          1,
          'race-c1|race-c2|conflict|0',
          'coexist',
          '2026-12-24T05:00:00.000Z'
        )
        await rateKrFeynmanCard(db, 1, 'race-q1', 'mastered', Date.parse('2026-12-24T05:00:00.000Z'))
      }
      return db.batch!(statements)
    }
  }

  // Mac 推来较新于 00:00 但早于并发 Web 05:00 的变更（预取时看到的是 00:00）
  await pushKrSync(racingDb, 1, {
    relations: [
      {
        relation_key: 'race-c1|race-c2|conflict|0',
        source_card_id: 'race-c1',
        target_card_id: 'race-c2',
        relation_type: 'conflict',
        summary: 'Mac 更新的摘要文本',
        verdict: 'supersede',
        verdict_updated_at: '2026-12-24T01:00:00.000Z'
      }
    ],
    feynman_cards: [
      {
        quiz_id: 'race-q1',
        card_id: 'race-c1',
        question: 'Mac 更新的题干',
        reference_answer: 'A',
        attempts: 9,
        last_rating: 'missed',
        next_review_at: '2026-12-24T01:00:00.000Z',
        rating_updated_at: '2026-12-24T01:00:00.000Z'
      }
    ]
  })

  // 摘要/题干正常更新，但并发 Web 端裁决与费曼评分完好无损！
  const relAfter = raw
    .prepare("SELECT summary, verdict, verdict_updated_at FROM kr_relations WHERE relation_key = 'race-c1|race-c2|conflict|0'")
    .get() as { summary: string; verdict: string; verdict_updated_at: string }
  assert.equal(relAfter.summary, 'Mac 更新的摘要文本')
  assert.equal(relAfter.verdict, 'coexist')
  assert.equal(relAfter.verdict_updated_at, '2026-12-24T05:00:00.000Z')

  const qAfter = raw
    .prepare("SELECT question, attempts, last_rating, rating_updated_at FROM kr_feynman_cards WHERE quiz_id = 'race-q1'")
    .get() as { question: string; attempts: number; last_rating: string; rating_updated_at: string }
  assert.equal(qAfter.question, 'Mac 更新的题干')
  assert.equal(qAfter.attempts, 2)
  assert.equal(qAfter.last_rating, 'mastered')
  assert.equal(qAfter.rating_updated_at, '2026-12-24T05:00:00.000Z')
})

test('listKrCards excludes raw_excerpt, pushes filters/LIKE/pagination to SQL, and stays under D1 100-param cap', async () => {
  const { db, raw, stats } = createSqliteD1()
  seedUsers(raw)

  const cards: Record<string, unknown>[] = []
  for (let i = 1; i <= 55; i++) {
    cards.push({
      id: `pg-${String(i).padStart(2, '0')}`,
      title: i === 1 ? '100%_特例匹配 Rust 所有权' : `知识卡 #${i}`,
      source_type: i % 2 === 0 ? 'zhihu' : 'x',
      domains: [i <= 10 ? '系统架构' : '其他'],
      one_liner: `摘要 #${i}`,
      raw_excerpt: 'HUGE_RAW_EXCERPT_'.repeat(300),
      digested_at: `2026-12-${String((i % 20) + 1).padStart(2, '0')}T12:00:00Z`
    })
  }
  await pushKrSync(db, 1, { cards })

  // 1) 无检索词分页：返回 raw_excerpt=''，且 SQL 不拉取 raw_excerpt / search_text，55 条 >45 分片查冲突不超 100 参数
  stats.reset()
  const page1 = await listKrCards(db, 1, { limit: 55, offset: 0 }, Date.parse('2026-12-25T00:00:00Z'))
  assert.equal(page1.total, 55)
  assert.equal(page1.cards.length, 55)
  assert.equal(page1.cards.every((c) => c.raw_excerpt === ''), true)
  const listSelectSql = stats.preparedSqls.find((s) => s.includes('LIMIT ? OFFSET ?')) || ''
  assert.ok(!listSelectSql.includes('raw_excerpt'))
  assert.ok(!listSelectSql.includes('search_text'))

  // 单卡详情仍完整返回 raw_excerpt
  const detail = await getKrCardDetail(db, 1, 'pg-01')
  assert.ok(detail && detail.card.raw_excerpt.startsWith('HUGE_RAW_EXCERPT_'))

  // 2) LIKE 特殊字符 % / _ 转义 + 日期区间 + 平台 + 领域下推过滤
  const filtered = await listKrCards(
    db,
    1,
    {
      q: '100%_特例',
      platforms: ['x'],
      domains: ['系统架构'],
      date_from: '2026-12-01',
      date_to: '2026-12-05'
    },
    Date.parse('2026-12-25T00:00:00Z')
  )
  assert.equal(filtered.total, 1)
  assert.equal(filtered.cards[0].id, 'pg-01')
  assert.ok(filtered.cards[0].title_highlight?.includes('<mark>100%_特例</mark>'))
})

test('listKrCards uses julianday for +08:00 offset, YYYY-MM-DD plain date, space-separated datetime, and invalid timestamp fallback', async () => {
  const { db, raw } = createSqliteD1()
  seedUsers(raw)

  await pushKrSync(db, 1, {
    cards: [
      // +08:00 凌晨 02:00（等价于 2026-12-23T18:00:00Z），应被 date_to='2026-12-23' 命中且排在 12:30Z 之前
      {
        id: 'ts-plus8',
        title: '东八区凌晨卡',
        digested_at: '2026-12-24T02:00:00+08:00',
        updated_at: '2026-12-24T02:00:00+08:00'
      },
      // 空格分隔时间（等价于 2026-12-23T12:30:00Z）
      {
        id: 'ts-space',
        title: '空格分隔时间卡',
        digested_at: '2026-12-23 12:30:00',
        updated_at: '2026-12-23 12:30:00'
      },
      // 纯日期 YYYY-MM-DD（等价于 2026-12-23T00:00:00Z），不得被 date_from='2026-12-23' 误滤
      {
        id: 'ts-plain-date',
        title: '纯日期卡',
        digested_at: '2026-12-23',
        updated_at: '2026-12-23'
      },
      // digested_at 非法时回退 updated_at（2026-12-22T20:00:00Z），应在 date_from='2026-12-23' 外
      {
        id: 'ts-fallback-updated',
        title: '回退 updated_at 卡',
        digested_at: 'not-a-timestamp',
        updated_at: '2026-12-22T20:00:00Z'
      },
      // 均无效时兜底为 0，排在最末且被 date_from 过滤
      {
        id: 'ts-invalid-both',
        title: '双无效时间卡',
        digested_at: 'invalid-a',
        updated_at: 'invalid-b'
      }
    ]
  })

  // 1) date_from='2026-12-23' & date_to='2026-12-23'：恰好命中 3 张卡且按真实 UTC 降序排列
  const dayRes = await listKrCards(
    db,
    1,
    { date_from: '2026-12-23', date_to: '2026-12-23', sort: 'recent' },
    Date.parse('2026-12-25T00:00:00Z')
  )
  assert.equal(dayRes.total, 3)
  assert.deepEqual(
    dayRes.cards.map((c) => c.id),
    ['ts-plus8', 'ts-space', 'ts-plain-date']
  )

  // 2) 全量无日期筛选时，按真实 UTC 降序且无效时间戳兜底排最后
  const allRes = await listKrCards(db, 1, { sort: 'recent' }, Date.parse('2026-12-25T00:00:00Z'))
  assert.deepEqual(
    allRes.cards.map((c) => c.id),
    ['ts-plus8', 'ts-space', 'ts-plain-date', 'ts-fallback-updated', 'ts-invalid-both']
  )
})

test('listKrConflictsAndRelations fetches only referenced cards without raw_excerpt and getKrOverview aggregates queue via GROUP BY', async () => {
  const { db, raw, stats } = createSqliteD1()
  seedUsers(raw)

  // 建 110 张卡，其中 105 张参与关系（>90 验证分片），5 张未参与任何关系
  const cards = Array.from({ length: 110 }, (_, i) => ({
    id: `rel-c-${i + 1}`,
    title: `Rel Card ${i + 1}`,
    one_liner: `One liner ${i + 1}`,
    raw_excerpt: 'BIG_EXCERPT_CONTENT'.repeat(100)
  }))
  const relations = Array.from({ length: 104 }, (_, i) => ({
    relation_key: `rel-c-1|rel-c-${i + 2}|conflict|0`,
    source_card_id: 'rel-c-1',
    target_card_id: `rel-c-${i + 2}`,
    relation_type: 'conflict',
    verdict: 'pending'
  }))
  await pushKrSync(db, 1, { cards, relations })

  stats.reset()
  const conflictList = await listKrConflictsAndRelations(db, 1)
  assert.equal(conflictList.conflicts.length, 104)
  assert.equal(conflictList.conflicts[0].source_card.raw_excerpt, '')
  assert.equal(conflictList.conflicts[0].target_card?.raw_excerpt, '')
  const cardQueries = stats.preparedSqls.filter((s) => s.includes('FROM kr_cards'))
  assert.equal(cardQueries.length, 2, '105 referenced cards must be chunked into 2 IN queries (90 + 15)')
  assert.ok(cardQueries.every((s) => s.includes('id IN (') && !s.includes('raw_excerpt') && !s.includes('search_text')))

  // getKrOverview 队列状态 SQL GROUP BY 聚合验证
  await pushKrSync(db, 1, {
    queue_updates: [
      { url: 'https://example.com/q1', status: 'queued' },
      { url: 'https://example.com/q2', status: 'fetching' },
      { url: 'https://example.com/q3', status: 'digesting' },
      { url: 'https://example.com/q4', status: 'done' },
      { url: 'https://example.com/q5', status: 'failed' }
    ]
  })
  stats.reset()
  const ov = await getKrOverview(db, 1)
  assert.deepEqual(ov.queue_breakdown, { queued: 1, processing: 2, done: 1, failed: 1 })
  assert.equal(ov.queued_count, 3)
  assert.ok(stats.preparedSqls.some((s) => s.includes('GROUP BY status')))
})

test('stale processing queue items (>15min) allow reset-and-retry in utils, service, and KrQueueView/Ruminate error state', async () => {
  const nowMs = Date.parse('2026-12-24T12:00:00.000Z')
  const freshTs = new Date(nowMs - KR_QUEUE_STALE_MS + 60_000).toISOString() // 14 分钟前
  const staleTs = new Date(nowMs - KR_QUEUE_STALE_MS - 1_000).toISOString() // 15 分 1 秒前

  assert.equal(isStaleProcessingQueueItem({ status: 'fetching', updated_at: freshTs }, nowMs), false)
  assert.equal(isStaleProcessingQueueItem({ status: 'fetching', updated_at: staleTs }, nowMs), true)
  assert.equal(isStaleProcessingQueueItem({ status: 'digesting', updated_at: staleTs }, nowMs), true)
  assert.equal(isStaleProcessingQueueItem({ status: 'queued', updated_at: staleTs }, nowMs), false)
  assert.equal(isStaleProcessingQueueItem({ status: 'done', updated_at: staleTs }, nowMs), false)

  assert.equal(canRetryQueueItem({ status: 'failed', updated_at: freshTs }, nowMs), true)
  assert.equal(canRetryQueueItem({ status: 'fetching', updated_at: freshTs }, nowMs), false)
  assert.equal(canRetryQueueItem({ status: 'fetching', updated_at: staleTs }, nowMs), true)
  assert.equal(canRetryQueueItem({ status: 'digesting', updated_at: staleTs }, nowMs), true)

  // 后端 retryKrQueueItem 支持重置卡在 fetching / digesting 的队列项回 queued
  const { db, raw } = createSqliteD1()
  seedUsers(raw)
  const enq = await enqueueKrUrl(db, 1, { url: 'https://example.com/stuck-fetching' }, staleTs)
  assert.equal(enq.ok, true)
  if (!enq.ok) return
  await pushKrSync(db, 1, {
    queue_updates: [{ cloud_queue_id: enq.item.id, status: 'fetching', updated_at: staleTs }]
  })
  const resetRes = await retryKrQueueItem(db, 1, enq.item.id, new Date(nowMs).toISOString())
  assert.equal(resetRes.ok, true)
  if (resetRes.ok) {
    assert.equal(resetRes.item.status, 'queued')
    assert.equal(resetRes.item.retries, 1)
  }

  // Ruminate.vue 概览加载失败时渲染显式错误态与重试按钮，不再静默展示全 0 metrics-strip
  const ruminatePath = resolve(import.meta.dirname, '../src/components/Ruminate.vue')
  const ruminateSrc = readFileSync(ruminatePath, 'utf8')
  const { descriptor } = parseSfc(ruminateSrc, { filename: 'Ruminate.vue' })
  assert.ok(descriptor.template)
  const compiled = compileTemplate({
    source: descriptor.template.content,
    filename: 'Ruminate.vue',
    id: 'ruminate-err-test',
    ssr: false,
    compilerOptions: { mode: 'function' }
  })
  assert.equal(compiled.errors.length, 0)
  const renderFn = new Function('Vue', compiled.code)(Vue) as Vue.RenderFunction

  const app = Vue.createSSRApp({
    render: renderFn,
    components: {
      'a-button': { template: '<button class="retry-btn"><slot /></button>' },
      KrLibraryView: { template: '<div />' },
      KrConflictsView: { template: '<div />' },
      KrReviewView: { template: '<div />' },
      KrQueueView: { template: '<div />' }
    },
    data() {
      return {
        activeTab: 'library',
        focusedCardId: ''
      }
    },
    computed: {
      overview: () => null,
      overviewError: () => true,
      loadingOverview: () => false,
      heartbeatLabel: () => '',
      syncVersion: () => '',
      tabs: () => [{ key: 'library', label: '知识库', badge: 0 }]
    },
    methods: {
      refreshOverview: () => {},
      switchTab: () => {},
      openCardInLibrary: () => {},
      onSelectCard: () => {}
    }
  })
  const html = await renderToString(app)
  const doc = new JSDOM(html).window.document
  assert.ok(doc.querySelector('.overview-error[role="alert"]'), 'should render explicit overview error alert')
  assert.equal(doc.querySelector('.metrics-strip'), null, 'must not render silent all-zero metrics strip')
  assert.ok(html.includes('重新加载'))
})
