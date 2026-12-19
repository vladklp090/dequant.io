import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http'

/**
 * Минимальный HTTP-роутер без внешних зависимостей.
 * Используется API-слоем dequantLabs (калькулятор, помощник, БД/авторизация).
 */

export interface CookieOptions {
  maxAge?: number
  httpOnly?: boolean
  sameSite?: 'Lax' | 'Strict' | 'None'
  secure?: boolean
  path?: string
}

export interface RequestContext {
  req: IncomingMessage
  res: ServerResponse
  method: string
  path: string
  params: Record<string, string>
  query: URLSearchParams
  cookies: Record<string, string>
  body: unknown
  ip: string
  headers: IncomingHttpHeaders
  setCookie: (name: string, value: string, options?: CookieOptions) => void
  clearCookie: (name: string, options?: CookieOptions) => void
}

export type RouteHandler = (ctx: RequestContext) => Promise<void> | void

interface RouteEntry {
  method: string
  pattern: string
  segments: string[]
  handler: RouteHandler
}

export class HttpError extends Error {
  status: number
  code: string
  details?: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export const DEFAULT_BODY_LIMIT = 64 * 1024

export function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {}
  if (!header) return result
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index === -1) continue
    const name = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    if (!name) continue
    try {
      result[name] = decodeURIComponent(value)
    } catch {
      result[name] = value
    }
  }
  return result
}

export function serializeCookie(name: string, value: string, options: CookieOptions = {}): string {
  const parts = [`${name}=${encodeURIComponent(value)}`]
  parts.push(`Path=${options.path ?? '/'}`)
  if (typeof options.maxAge === 'number') parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAge))}`)
  if (options.httpOnly !== false) parts.push('HttpOnly')
  parts.push(`SameSite=${options.sameSite ?? 'Lax'}`)
  if (options.secure) parts.push('Secure')
  return parts.join('; ')
}

export async function readRawBody(req: IncomingMessage, limit = DEFAULT_BODY_LIMIT): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(new HttpError(413, 'payload_too_large', 'Слишком большой запрос'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export async function readJsonBody<T = unknown>(req: IncomingMessage, limit = DEFAULT_BODY_LIMIT): Promise<T> {
  const raw = await readRawBody(req, limit)
  if (!raw.trim()) return {} as T
  try {
    return JSON.parse(raw) as T
  } catch {
    throw new HttpError(400, 'invalid_json', 'Тело запроса должно быть корректным JSON')
  }
}

export function sendJson(ctx: RequestContext, status: number, body: unknown, headers: Record<string, string> = {}): void {
  if (ctx.res.headersSent) return
  const payload = JSON.stringify(body)
  ctx.res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  })
  ctx.res.end(payload)
}

export function sendNoContent(ctx: RequestContext, status = 204, headers: Record<string, string> = {}): void {
  if (ctx.res.headersSent) return
  const merged = { ...headers }
  if (!merged['Set-Cookie']) delete merged['Set-Cookie']
  ctx.res.writeHead(status, { 'Cache-Control': 'no-store', ...merged })
  ctx.res.end()
}

export function sendError(ctx: RequestContext, status: number, code: string, message: string, extra: Record<string, unknown> = {}): void {
  sendJson(ctx, status, { error: { code, message, ...extra } })
}

export function redirect(ctx: RequestContext, location: string, status = 302, headers: Record<string, string> = {}): void {
  if (ctx.res.headersSent) return
  ctx.res.writeHead(status, { Location: location, 'Cache-Control': 'no-store', ...headers })
  ctx.res.end()
}

export function clientIp(req: IncomingMessage): string {
  // За PHP-прокси на хостинге (dequantlabs.ru → Tailscale Funnel) все запросы
  // приходят с одного IP хостинга. Доверяем X-Forwarded-For только если прокси
  // предъявил общий секрет API_PROXY_SECRET; прямой запрос к Funnel без секрета
  // получает обычный socket-адрес (секрет не утекает в клиентский код).
  const proxySecret = (process.env.API_PROXY_SECRET ?? '').trim()
  if (proxySecret) {
    const header = req.headers['x-dequant-proxy-secret']
    const provided = Array.isArray(header) ? header[0] : header
    if (provided === proxySecret) {
      const forwarded = req.headers['x-forwarded-for']
      const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded
      const first = raw?.split(',')[0]?.trim()
      if (first && /^[0-9a-fA-F:.]{2,64}$/.test(first)) return first
    }
  }
  const address = req.socket?.remoteAddress ?? ''
  return address.startsWith('::ffff:') ? address.slice(7) : address || 'unknown'
}

export class Router {
  private routes: RouteEntry[] = []

  add(method: string, pattern: string, handler: RouteHandler): this {
    const normalizedMethod = method.toUpperCase()
    const segments = pattern.split('/').filter(Boolean)
    this.routes.push({ method: normalizedMethod, pattern, segments, handler })
    return this
  }

  get(pattern: string, handler: RouteHandler): this {
    return this.add('GET', pattern, handler)
  }

  post(pattern: string, handler: RouteHandler): this {
    return this.add('POST', pattern, handler)
  }

  put(pattern: string, handler: RouteHandler): this {
    return this.add('PUT', pattern, handler)
  }

  patch(pattern: string, handler: RouteHandler): this {
    return this.add('PATCH', pattern, handler)
  }

  delete(pattern: string, handler: RouteHandler): this {
    return this.add('DELETE', pattern, handler)
  }

  match(method: string, path: string): { route: RouteEntry; params: Record<string, string> } | null {
    const normalizedMethod = method.toUpperCase()
    const pathSegments = path.split('/').filter(Boolean).map(segment => {
      try {
        return decodeURIComponent(segment)
      } catch {
        return segment
      }
    })
    for (const route of this.routes) {
      if (route.method !== normalizedMethod) continue
      if (route.segments.length !== pathSegments.length) continue
      const params: Record<string, string> = {}
      let matched = true
      for (let index = 0; index < route.segments.length; index += 1) {
        const expected = route.segments[index]
        const actual = pathSegments[index]
        if (expected.startsWith(':')) params[expected.slice(1)] = actual
        else if (expected !== actual) {
          matched = false
          break
        }
      }
      if (matched) return { route, params }
    }
    return null
  }

  hasRoute(method: string, path: string): boolean {
    return this.match(method, path) !== null
  }

  /**
   * Обрабатывает запрос, если путь совпал с одним из маршрутов.
   * Возвращает false, если маршрут не найден (тогда вызывающий код отдаёт статику или 404).
   */
  async handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const method = (req.method ?? 'GET').toUpperCase()
    const matched = this.match(method, url.pathname)
    if (!matched) return false

    const cookies = parseCookies(req.headers.cookie)
    const ctx: RequestContext = {
      req,
      res,
      method,
      path: url.pathname,
      params: matched.params,
      query: url.searchParams,
      cookies,
      body: undefined,
      ip: clientIp(req),
      headers: req.headers,
      setCookie: (name, value, options) => {
        const existing = res.getHeader('Set-Cookie')
        const cookie = serializeCookie(name, value, options)
        const next = existing ? (Array.isArray(existing) ? [...existing.map(String), cookie] : [String(existing), cookie]) : cookie
        res.setHeader('Set-Cookie', next)
      },
      clearCookie: (name, options) => {
        const existing = res.getHeader('Set-Cookie')
        const cookie = serializeCookie(name, '', { ...options, maxAge: 0 })
        const next = existing ? (Array.isArray(existing) ? [...existing.map(String), cookie] : [String(existing), cookie]) : cookie
        res.setHeader('Set-Cookie', next)
      },
    }

    try {
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
        const contentType = String(req.headers['content-type'] ?? '').toLowerCase()
        const hasBody = Number(req.headers['content-length'] ?? 0) > 0 || Boolean(req.headers['transfer-encoding'])
        if (contentType.includes('application/json')) ctx.body = await readJsonBody(req)
        else if (contentType.includes('application/x-www-form-urlencoded')) {
          const raw = await readRawBody(req)
          ctx.body = Object.fromEntries(new URLSearchParams(raw))
        } else if (hasBody) ctx.body = await readRawBody(req)
        else ctx.body = {}
      }
      await matched.route.handler(ctx)
    } catch (error) {
      if (error instanceof HttpError) {
        sendError(ctx, error.status, error.code, error.message, error.details && typeof error.details === 'object' ? error.details as Record<string, unknown> : {})
      } else {
        console.error('[api] unhandled error', req.method, url.pathname, error)
        sendError(ctx, 500, 'internal_error', 'Внутренняя ошибка сервера')
      }
    } finally {
      if (!res.writableEnded && !res.headersSent) {
        // Обработчик ничего не отправил — не оставляем соединение висеть.
        sendError(ctx, 500, 'empty_response', 'Обработчик не сформировал ответ')
      } else if (!res.writableEnded) {
        res.end()
      }
    }
    return true
  }
}
