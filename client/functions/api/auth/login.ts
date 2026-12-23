import { verifyPassword, signJwt, sessionCookie, getClientIp, json } from '../../lib/auth.ts'
import {
  checkAttempt,
  recordFailure,
  resetAttempts,
  LOGIN_RATE_LIMIT,
  LOGIN_IP_RATE_LIMIT
} from '../../lib/rateLimit.ts'

export async function onRequestPost(context: HandlerContext): Promise<Response> {
  const { request, env } = context

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return json({ error: 'invalid json body' }, 400)
  }

  const username = String(body.username || '').trim()
  const password = String(body.password || '')
  if (!username || !password) return json({ error: '用户名和密码不能为空' }, 400)

  // 限流在 PBKDF2 验证之前：IP+用户名复合限流（避免攻击者异地锁死目标账号）+ 单 IP 上限（防撞库）
  const ip = getClientIp(request)
  const userKey = `login:${ip}:${username}`
  const ipKey = `login-ip:${ip}`

  const [userRate, ipRate] = await Promise.all([
    checkAttempt(env.DB, userKey, LOGIN_RATE_LIMIT),
    checkAttempt(env.DB, ipKey, LOGIN_IP_RATE_LIMIT)
  ])
  if (!userRate.allowed || !ipRate.allowed) {
    const retryAfter = Math.max(userRate.retryAfterSeconds, ipRate.retryAfterSeconds)
    return json({ error: '尝试次数过多，请稍后再试' }, 429, { 'Retry-After': String(retryAfter) })
  }

  let user: { id: number; username: string; password_hash: string; salt: string; token_version?: number } | null
  try {
    user = await env.DB
      .prepare('SELECT id, username, password_hash, salt, token_version FROM users WHERE username = ?')
      .bind(username)
      .first<{ id: number; username: string; password_hash: string; salt: string; token_version: number }>()
  } catch {
    user = await env.DB
      .prepare('SELECT id, username, password_hash, salt FROM users WHERE username = ?')
      .bind(username)
      .first<{ id: number; username: string; password_hash: string; salt: string }>()
  }

  if (!user || !(await verifyPassword(password, user.password_hash, user.salt))) {
    await Promise.all([
      recordFailure(env.DB, userKey, LOGIN_RATE_LIMIT),
      recordFailure(env.DB, ipKey, LOGIN_IP_RATE_LIMIT)
    ])
    return json({ error: '用户名或密码错误' }, 401)
  }

  await resetAttempts(env.DB, userKey)
  const token = await signJwt(
    { sub: user.id, username: user.username, tv: user.token_version ?? 1 },
    env.JWT_SECRET
  )
  return json(
    { user: { id: user.id, username: user.username } },
    200,
    { 'Set-Cookie': sessionCookie(token) }
  )
}
