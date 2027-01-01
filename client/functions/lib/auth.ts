export const PBKDF2_ITERATIONS = 100000
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60

function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function constantTimeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder()
  const bytesA = encoder.encode(a)
  const bytesB = encoder.encode(b)
  const maxLen = Math.max(bytesA.length, bytesB.length)
  let diff = bytesA.length ^ bytesB.length
  for (let i = 0; i < maxLen; i++) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0)
  }
  return diff === 0
}

function timingSafeEqual(a: string, b: string): boolean {
  return constantTimeEqual(a, b)
}

async function pbkdf2(password: string, saltHex: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  )
  const salt = new Uint8Array(saltHex.match(/.{2}/g)!.map((h) => parseInt(h, 16)))
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS },
    key,
    256
  )
  return toHex(bits)
}

export interface HashedPassword {
  hash: string
  salt: string
}

export async function hashPassword(password: string): Promise<HashedPassword> {
  const salt = toHex(crypto.getRandomValues(new Uint8Array(16)).buffer)
  const hash = await pbkdf2(password, salt)
  return { hash, salt }
}

export async function verifyPassword(password: string, hashHex: string, saltHex: string): Promise<boolean> {
  const computed = await pbkdf2(password, saltHex)
  return timingSafeEqual(computed, hashHex)
}

function b64urlEncode(data: string | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(data)
  let binary = ''
  bytes.forEach((b) => (binary += String.fromCharCode(b)))
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function b64urlDecode(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(str.length / 4) * 4, '=')
  const binary = atob(padded)
  return Uint8Array.from(binary, (c) => c.charCodeAt(0))
}

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)))
}

export async function signJwt(
  payload: { sub: number | string; username?: string; tv?: number },
  secret: string,
  ttlSeconds: number = SESSION_TTL_SECONDS
): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  const fullPayload = { ...payload, iat: now, exp: now + ttlSeconds }
  const header = b64urlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = b64urlEncode(JSON.stringify(fullPayload))
  const sig = b64urlEncode(await hmac(secret, `${header}.${body}`))
  return `${header}.${body}.${sig}`
}

export interface JwtPayload {
  sub: number | string
  username?: string
  tv?: number
  iat: number
  exp: number
}

export async function verifyJwt(token: string | null, secret: string): Promise<JwtPayload | null> {
  if (!token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [header, body, sig] = parts
  const expected = b64urlEncode(await hmac(secret, `${header}.${body}`))
  if (!timingSafeEqual(sig, expected)) return null
  try {
    const parsedHeader = JSON.parse(new TextDecoder().decode(b64urlDecode(header))) as { alg?: string }
    if (parsedHeader.alg !== 'HS256') return null
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(body))) as JwtPayload
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null
    return payload
  } catch {
    return null
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function parseCookies(request: Request): Record<string, string> {
  const header = request.headers.get('Cookie') || ''
  if (!header) return {}
  const result: Record<string, string> = Object.create(null)
  for (const rawPair of header.split(';')) {
    const trimmed = rawPair.trim()
    if (!trimmed) continue
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx === -1) {
      result[safeDecode(trimmed)] = ''
    } else {
      const key = safeDecode(trimmed.slice(0, eqIdx).trim())
      const val = safeDecode(trimmed.slice(eqIdx + 1).trim())
      if (key) result[key] = val
    }
  }
  return result
}

export function parsePositiveIntId(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null
  const n = Number(raw)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

export function getClientIp(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP')?.trim()
  if (cfIp) return cfIp
  const xff = request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim()
  if (xff) return xff
  return 'unknown'
}

export function sessionCookie(token: string): string {
  return `session=${token}; HttpOnly; Secure; Path=/; Max-Age=${SESSION_TTL_SECONDS}; SameSite=Lax`
}

export function clearSessionCookie(): string {
  return 'session=; HttpOnly; Secure; Path=/; Max-Age=0; SameSite=Lax'
}

export function getSessionToken(request: Request): string | null {
  return parseCookies(request).session || null
}

export function json(data: unknown, status: number = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers }
  })
}

/**
 * 安全解析请求体 JSON，仅接受普通 JSON 对象（拒绝 null、数组及原始值，防止下游属性访问抛 500）。
 */
export async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await request.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}
