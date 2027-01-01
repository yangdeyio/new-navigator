// 全站 HTTP 安全响应头定义与附加工具（同时供 Pages Functions _middleware 与 Node 单测复用）

export const SPA_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https: http:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"

export const API_CSP = "default-src 'none'; frame-ancestors 'none'"

export const BASE_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
}

/**
 * 为任意 Response 克隆可写 Headers 并统一补充安全响应头（兼容 Workers 不可变响应头）
 */
export function withSecurityHeaders(response: Response, isApi: boolean): Response {
  const headers = new Headers(response.headers)
  for (const [key, value] of Object.entries(BASE_SECURITY_HEADERS)) {
    headers.set(key, value)
  }
  headers.set('Content-Security-Policy', isApi ? API_CSP : SPA_CSP)
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  })
}
