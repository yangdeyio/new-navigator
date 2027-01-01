import { getSessionToken, verifyJwt, json } from './lib/auth.ts'
import { authenticateKrSync } from './lib/krAuth.ts'
import { withSecurityHeaders } from './lib/securityHeaders.ts'

const PUBLIC_PATHS = new Set(['/api/auth/login', '/api/auth/register', '/api/auth/config'])

async function handleApiRequest(context: MiddlewareContext, pathname: string): Promise<Response> {
  const { request, env } = context

  if (!env.DB) return json({ error: 'server misconfigured: D1 binding missing' }, 500)

  // /api/kr/sync/* 走独立 Bearer Token 鉴权，不依赖浏览器 session Cookie
  if (pathname.startsWith('/api/kr/sync/')) {
    const auth = await authenticateKrSync(request, env)
    if (!auth.ok) return auth.response
    context.data.user = auth.user
    return context.next()
  }

  if (!env.JWT_SECRET) return json({ error: 'server misconfigured: JWT_SECRET missing' }, 500)

  if (PUBLIC_PATHS.has(pathname)) return context.next()

  const payload = await verifyJwt(getSessionToken(request), env.JWT_SECRET)
  if (!payload) return json({ error: 'unauthorized' }, 401)

  // 校验用户存在且 token_version 未变更（改密后旧会话立即失效）；兼容未跑 0005 迁移的旧库
  try {
    const user = await env.DB
      .prepare('SELECT token_version FROM users WHERE id = ?')
      .bind(payload.sub)
      .first<{ token_version: number }>()
    if (!user) return json({ error: 'unauthorized' }, 401)
    if ((user.token_version ?? 1) !== (payload.tv ?? 1)) {
      return json({ error: 'unauthorized' }, 401)
    }
  } catch (err) {
    // 若生产库尚未执行 0005_v03_upgrade.sql（缺少 token_version 列），降级为仅检查用户存在
    const msg = err instanceof Error ? err.message : ''
    if (msg.includes('token_version')) {
      const exists = await env.DB
        .prepare('SELECT id FROM users WHERE id = ?')
        .bind(payload.sub)
        .first<{ id: number }>()
      if (!exists) return json({ error: 'unauthorized' }, 401)
    } else {
      throw err
    }
  }

  context.data.user = payload
  return context.next()
}

export const onRequest = async (context: MiddlewareContext): Promise<Response> => {
  const { pathname } = new URL(context.request.url)
  const isApi = pathname.startsWith('/api/')

  if (!isApi) {
    const res = await context.next()
    return withSecurityHeaders(res, false)
  }

  try {
    const res = await handleApiRequest(context, pathname)
    return withSecurityHeaders(res, true)
  } catch (err) {
    console.error('[api] unhandled error:', err)
    return withSecurityHeaders(json({ error: '服务器内部错误，请稍后再试' }, 500), true)
  }
}
