import { constantTimeEqual, json, parsePositiveIntId } from './auth.ts'
import type { KrDb } from './kr.ts'

export const MIN_KR_SYNC_TOKEN_LENGTH = 32

export interface KrSyncAuthEnv {
  DB?: KrDb
  KR_SYNC_TOKEN?: string
  KR_SYNC_USER_ID?: string
  KR_SYNC_USERNAME?: string
}

export interface KrSyncAuthResult {
  ok: true
  user: {
    sub: number
    username: string
    iat: number
    exp: number
  }
}

export interface KrSyncAuthFailure {
  ok: false
  response: Response
}

function extractBearerToken(request: Request): string | null {
  const header = request.headers.get('Authorization')
  if (!header) return null
  const match = /^Bearer\s+(.+)$/i.exec(header.trim())
  if (!match) return null
  const token = match[1].trim()
  return token.length > 0 ? token : null
}

/**
 * 校验 /api/kr/sync/* 的 Bearer Token（恒定时间字节比对）并解析目标同步用户。
 * - env.KR_SYNC_TOKEN 未配置或长度 < 32：返回 503
 * - Authorization 缺失或校验失败：返回 401
 * - KR_SYNC_USER_ID / KR_SYNC_USERNAME 配置缺失或格式非法：返回 503
 * - 目标用户在 users 表中不存在：返回 401
 */
export async function authenticateKrSync(
  request: Request,
  env: KrSyncAuthEnv
): Promise<KrSyncAuthResult | KrSyncAuthFailure> {
  const configuredToken = typeof env.KR_SYNC_TOKEN === 'string' ? env.KR_SYNC_TOKEN.trim() : ''
  if (configuredToken.length < MIN_KR_SYNC_TOKEN_LENGTH) {
    return {
      ok: false,
      response: json(
        { error: 'kr sync not configured: KR_SYNC_TOKEN missing or shorter than 32 chars' },
        503
      )
    }
  }

  const provided = extractBearerToken(request)
  if (!provided || !constantTimeEqual(provided, configuredToken)) {
    return {
      ok: false,
      response: json({ error: 'unauthorized' }, 401)
    }
  }

  if (!env.DB) {
    return {
      ok: false,
      response: json({ error: 'server misconfigured: D1 binding missing' }, 500)
    }
  }

  const rawUserId = typeof env.KR_SYNC_USER_ID === 'string' ? env.KR_SYNC_USER_ID.trim() : ''
  const rawUsername = typeof env.KR_SYNC_USERNAME === 'string' ? env.KR_SYNC_USERNAME.trim() : ''

  let user: { id: number; username: string } | null = null

  if (rawUserId) {
    const uid = parsePositiveIntId(rawUserId)
    if (!uid) {
      return {
        ok: false,
        response: json({ error: 'kr sync misconfigured: KR_SYNC_USER_ID must be a positive integer' }, 503)
      }
    }
    user = await env.DB
      .prepare('SELECT id, username FROM users WHERE id = ?')
      .bind(uid)
      .first<{ id: number; username: string }>()
  } else if (rawUsername) {
    user = await env.DB
      .prepare('SELECT id, username FROM users WHERE username = ?')
      .bind(rawUsername)
      .first<{ id: number; username: string }>()
  } else {
    return {
      ok: false,
      response: json(
        { error: 'kr sync not configured: KR_SYNC_USER_ID or KR_SYNC_USERNAME missing' },
        503
      )
    }
  }

  if (!user) {
    return {
      ok: false,
      response: json({ error: 'unauthorized: configured kr sync user not found' }, 401)
    }
  }

  return {
    ok: true,
    user: {
      sub: user.id,
      username: user.username,
      iat: 0,
      exp: 0
    }
  }
}
