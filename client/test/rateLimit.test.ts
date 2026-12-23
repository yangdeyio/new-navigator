import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkAttempt, recordFailure, resetAttempts, type RateLimitDb } from '../functions/lib/rateLimit.ts'

// 轻量内存 D1 替身，验证 auth_attempts 限流窗口读写与过期归零
function createMockDb() {
  const rows = new Map<string, { attempts: number; window_started_at: number }>()
  return {
    rows,
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async first<T>() {
              if (sql.includes('SELECT attempts, window_started_at')) {
                return (rows.get(String(args[0])) ?? null) as T | null
              }
              return null
            },
            async run() {
              if (sql.includes('INSERT INTO auth_attempts')) {
                rows.set(String(args[0]), {
                  attempts: Number(args[1]),
                  window_started_at: Number(args[2])
                })
              } else if (sql.includes('DELETE FROM auth_attempts WHERE key = ?')) {
                rows.delete(String(args[0]))
              } else if (sql.includes('DELETE FROM auth_attempts WHERE window_started_at < ?')) {
                const cutoff = Number(args[0])
                for (const [k, v] of rows.entries()) {
                  if (v.window_started_at < cutoff) rows.delete(k)
                }
              }
              return { meta: { changes: 1 } }
            }
          }
        }
      }
    }
  } as RateLimitDb & { rows: Map<string, { attempts: number; window_started_at: number }> }
}

test('rateLimit blocks after maxAttempts and resets after resetAttempts', async () => {
  const db = createMockDb()
  const cfg = { windowSeconds: 60, maxAttempts: 2 }

  assert.equal((await checkAttempt(db, 'login:1.2.3.4:blake', cfg)).allowed, true)
  await recordFailure(db, 'login:1.2.3.4:blake', cfg)
  assert.equal((await checkAttempt(db, 'login:1.2.3.4:blake', cfg)).allowed, true)
  await recordFailure(db, 'login:1.2.3.4:blake', cfg)

  const blocked = await checkAttempt(db, 'login:1.2.3.4:blake', cfg)
  assert.equal(blocked.allowed, false)
  assert.ok(blocked.retryAfterSeconds > 0)

  await resetAttempts(db, 'login:1.2.3.4:blake')
  assert.equal((await checkAttempt(db, 'login:1.2.3.4:blake', cfg)).allowed, true)
})

test('recordFailure resets attempts to 1 when existing window has expired', async () => {
  const db = createMockDb()
  const cfg = { windowSeconds: 60, maxAttempts: 5 }
  const oldStart = Math.floor(Date.now() / 1000) - 120
  db.rows.set('login:1.2.3.4:blake', { attempts: 5, window_started_at: oldStart })

  // 未先调用 checkAttempt 删除旧记录时，recordFailure 也应把计数重置为 1 而非累加为 6
  await recordFailure(db, 'login:1.2.3.4:blake', cfg)
  const row = db.rows.get('login:1.2.3.4:blake')
  assert.ok(row)
  assert.equal(row.attempts, 1)
  assert.ok(row.window_started_at > oldStart)
})
