// 基于 D1 的固定窗口速率限制，用于登录/注册/改密防暴力破解。
// 状态存 auth_attempts 表；窗口期与上限由调用方传入。

// 最小 D1 子集结构接口，兼容 Workers D1Database 与 Node 侧单测替身
export interface RateLimitDb {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      first<T = unknown>(): Promise<T | null>
      run(): Promise<unknown>
    }
  }
}

export interface RateLimitConfig {
  windowSeconds: number
  maxAttempts: number
}

export interface RateLimitResult {
  allowed: boolean
  retryAfterSeconds: number
}

// 读取当前状态：窗口已过期则计数归零。返回是否仍允许尝试，以及需要等待的秒数。
export async function checkAttempt(
  db: RateLimitDb,
  key: string,
  { windowSeconds, maxAttempts }: RateLimitConfig
): Promise<RateLimitResult> {
  const now = Math.floor(Date.now() / 1000)
  const row = await db
    .prepare('SELECT attempts, window_started_at FROM auth_attempts WHERE key = ?')
    .bind(key)
    .first<{ attempts: number; window_started_at: number }>()

  if (!row) return { allowed: true, retryAfterSeconds: 0 }

  if (now - row.window_started_at >= windowSeconds) {
    await db.prepare('DELETE FROM auth_attempts WHERE key = ?').bind(key).run()
    return { allowed: true, retryAfterSeconds: 0 }
  }

  if (row.attempts >= maxAttempts) {
    const waited = now - row.window_started_at
    return { allowed: false, retryAfterSeconds: Math.max(0, windowSeconds - waited) }
  }

  return { allowed: true, retryAfterSeconds: 0 }
}

// 记录一次失败：窗口内计数 +1；窗口已过期则重新开窗且计数归 1。
export async function recordFailure(
  db: RateLimitDb,
  key: string,
  { windowSeconds }: RateLimitConfig
): Promise<void> {
  const now = Math.floor(Date.now() / 1000)
  const row = await db
    .prepare('SELECT attempts, window_started_at FROM auth_attempts WHERE key = ?')
    .bind(key)
    .first<{ attempts: number; window_started_at: number }>()

  const expired = !row || now - row.window_started_at >= windowSeconds
  const windowStartedAt = expired ? now : row.window_started_at
  const attempts = expired ? 1 : row.attempts + 1

  await db
    .prepare(
      `INSERT INTO auth_attempts (key, attempts, window_started_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET attempts = ?, window_started_at = ?`
    )
    .bind(key, attempts, windowStartedAt, attempts, windowStartedAt)
    .run()

  // 顺手清理已过期较久的陈旧记录，避免 auth_attempts 表无限膨胀
  const cutoff = now - windowSeconds * 2
  await db.prepare('DELETE FROM auth_attempts WHERE window_started_at < ?').bind(cutoff).run()
}

// 成功验证后清空该 key 的计数，让已锁定的账号登录后立即恢复正常。
export async function resetAttempts(db: RateLimitDb, key: string): Promise<void> {
  await db.prepare('DELETE FROM auth_attempts WHERE key = ?').bind(key).run()
}

export const LOGIN_RATE_LIMIT: RateLimitConfig = { windowSeconds: 900, maxAttempts: 5 }
export const LOGIN_IP_RATE_LIMIT: RateLimitConfig = { windowSeconds: 900, maxAttempts: 20 }
export const REGISTER_RATE_LIMIT: RateLimitConfig = { windowSeconds: 900, maxAttempts: 5 }
export const REGISTER_IP_RATE_LIMIT: RateLimitConfig = { windowSeconds: 900, maxAttempts: 15 }
export const PASSWORD_RATE_LIMIT: RateLimitConfig = { windowSeconds: 900, maxAttempts: 5 }
