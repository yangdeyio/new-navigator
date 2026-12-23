import { verifyPassword, hashPassword, signJwt, sessionCookie, json } from '../../lib/auth.ts'
import { checkAttempt, recordFailure, resetAttempts, PASSWORD_RATE_LIMIT } from '../../lib/rateLimit.ts'

export async function onRequestPost(context: HandlerContext): Promise<Response> {
  const { request, env } = context
  const userId = context.data.user.sub
  const username = context.data.user.username

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return json({ error: 'invalid json body' }, 400)
  }

  const currentPassword = String(body.currentPassword || '')
  const newPassword = String(body.newPassword || '')
  if (!currentPassword || !newPassword) return json({ error: '密码不能为空' }, 400)
  if (newPassword.length < 8) return json({ error: '新密码至少 8 位' }, 400)
  if (newPassword === currentPassword) return json({ error: '新密码不能与当前密码相同' }, 400)

  const rateKey = `password:${userId}`
  const rate = await checkAttempt(env.DB, rateKey, PASSWORD_RATE_LIMIT)
  if (!rate.allowed) {
    return json({ error: '密码尝试次数过多，请稍后再试' }, 429, { 'Retry-After': String(rate.retryAfterSeconds) })
  }

  const user = await env.DB
    .prepare('SELECT password_hash, salt FROM users WHERE id = ?')
    .bind(userId)
    .first<{ password_hash: string; salt: string }>()
  if (!user || !(await verifyPassword(currentPassword, user.password_hash, user.salt))) {
    await recordFailure(env.DB, rateKey, PASSWORD_RATE_LIMIT)
    // 返回 400 而非 401：避免触发前端全局 401 拦截器把已登录用户强制踢回登录页
    return json({ error: '当前密码错误' }, 400)
  }

  const { hash, salt } = await hashPassword(newPassword)
  let nextVersion = (context.data.user.tv ?? 1) + 1
  try {
    const updated = await env.DB
      .prepare('UPDATE users SET password_hash = ?, salt = ?, token_version = token_version + 1 WHERE id = ? RETURNING token_version')
      .bind(hash, salt, userId)
      .first<{ token_version: number }>()
    if (updated?.token_version) nextVersion = updated.token_version
  } catch {
    await env.DB
      .prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?')
      .bind(hash, salt, userId)
      .run()
  }

  await resetAttempts(env.DB, rateKey)
  // 为当前设备签发新版本会话 Cookie，其他设备的旧 JWT 立即失效
  const token = await signJwt({ sub: userId, username, tv: nextVersion }, env.JWT_SECRET)
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(token) })
}
