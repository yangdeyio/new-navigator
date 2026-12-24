import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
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
  sanitizeHttpUrl,
  tokenizeSearchQuery,
  type KrDb
} from '../functions/lib/kr.ts'
import {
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
import { parseHighlightSegments, safeHttpHref } from '../src/utils/krClient.ts'

// 轻量 KrDb 适配器，基于 Node 24 原生 node:sqlite 执行真实迁移与 SQL
function createSqliteD1(): { db: KrDb; raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:')
  raw.exec('PRAGMA foreign_keys = ON;')

  const migrationsDir = resolve(import.meta.dirname, '../migrations')
  for (const file of [
    '0001_init.sql',
    '0003_features.sql',
    '0004_security.sql',
    '0005_v03_upgrade.sql',
    '0006_knowledge_ruminator.sql'
  ]) {
    raw.exec(readFileSync(resolve(migrationsDir, file), 'utf8'))
  }

  function makePrepared(sql: string, bound: unknown[] = []) {
    return {
      bind(...values: unknown[]) {
        return makePrepared(sql, values)
      },
      async first<T = Record<string, unknown>>(): Promise<T | null> {
        const stmt = raw.prepare(sql)
        const row = stmt.get(...(bound as never[]))
        return (row as T | undefined) ?? null
      },
      async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
        const stmt = raw.prepare(sql)
        const rows = stmt.all(...(bound as never[]))
        return { results: rows as T[] }
      },
      async run(): Promise<{ meta: { changes: number } }> {
        const stmt = raw.prepare(sql)
        const info = stmt.run(...(bound as never[]))
        return { meta: { changes: Number(info.changes ?? 0) } }
      }
    }
  }

  const db: KrDb = {
    prepare(sql: string) {
      return makePrepared(sql)
    }
  }

  return { db, raw }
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
