// 为 test/*.test.ts 直接导入 functions/api/** 与 functions/_middleware.ts 提供最小环境类型，
// 避免在根 tsconfig（DOM lib）中引入 @cloudflare/workers-types 引发 Request/Response 类型冲突。
// functions 自身仍通过 functions/tsconfig.json + functions/env.d.ts 接受 @cloudflare/workers-types 严格校验。

interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike
  first<T = unknown>(): Promise<T | null>
  all<T = unknown>(): Promise<{ results: T[] }>
  run(): Promise<{ meta: { changes: number } }>
}

interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike
  batch<T = unknown>(statements: D1PreparedStatementLike[]): Promise<T[]>
}

interface Env {
  DB: D1DatabaseLike
  JWT_SECRET: string
  ALLOW_REGISTER?: string
  TURNSTILE_SECRET_KEY?: string
  KR_SYNC_TOKEN?: string
  KR_SYNC_USER_ID?: string
  KR_SYNC_USERNAME?: string
}

interface SessionPayload {
  sub: number | string
  username?: string
  tv?: number
  iat: number
  exp: number
}

interface HandlerContext {
  request: Request
  env: Env
  params: Record<string, string>
  data: { user: SessionPayload }
  next(): Promise<Response>
  waitUntil(promise: Promise<unknown>): void
}

interface MiddlewareContext extends Omit<HandlerContext, 'data'> {
  data: { user?: SessionPayload }
}
