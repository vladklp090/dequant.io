import type { ServerConfig } from '../config.ts'
import { HttpError, type RequestContext } from '../lib/router.ts'

/**
 * Проверки для мутаций (/api/me/*, /api/auth/logout):
 *  - Origin/CSRF: Origin должен совпадать с AUTH_BASE_URL или фактическим хостом
 *    запроса (Host / X-Forwarded-Host + X-Forwarded-Proto); если Origin нет,
 *    допускается Sec-Fetch-Site: same-origin|none. Запросы без обоих заголовков
 *    (curl, серверные клиенты) пропускаются — браузерный CSRF они не создают.
 *  - Тело мутации обязано быть application/json: HTML-форма cross-site так не
 *    умеет, поэтому даже запрос без Origin не сможет изменить данные.
 */

function headerValue(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0]?.trim() || undefined
  if (typeof value === 'string') {
    const first = value.split(',')[0]?.trim()
    return first || undefined
  }
  return undefined
}

function originOf(value: string): string | null {
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.origin
  } catch {
    return null
  }
}

/** Управляющие символы Юникода (Cc): запрещены в next и пользовательских строках. */
const CONTROL_CHARS = /\p{Cc}/u

export function hasControlChars(value: string): boolean {
  return CONTROL_CHARS.test(value)
}

/** Допустимые Origin для текущего запроса: AUTH_BASE_URL и фактический хост запроса. */
export function allowedOrigins(ctx: RequestContext, config: ServerConfig): Set<string> {
  const allowed = new Set<string>()
  const baseOrigin = originOf(config.auth.baseUrl)
  if (baseOrigin) allowed.add(baseOrigin)
  const host = headerValue(ctx.headers['x-forwarded-host']) ?? headerValue(ctx.headers.host)
  const forwardedProto = headerValue(ctx.headers['x-forwarded-proto'])
  const socketProto = (ctx.req.socket as { encrypted?: boolean } | undefined)?.encrypted === true ? 'https' : 'http'
  const proto = forwardedProto === 'https' || forwardedProto === 'http' ? forwardedProto : socketProto
  if (host) {
    const ownOrigin = originOf(`${proto}://${host}`)
    if (ownOrigin) allowed.add(ownOrigin)
  }
  return allowed
}

/**
 * Проверяет Origin (или Sec-Fetch-Site) для изменяющих запросов.
 * Бросает HttpError 403 при явном cross-site запросе.
 */
export function assertSameOrigin(ctx: RequestContext, config: ServerConfig, action: string): void {
  const originHeader = headerValue(ctx.headers.origin)
  if (originHeader !== undefined) {
    const normalized = originHeader === 'null' ? null : originOf(originHeader)
    if (!normalized || !allowedOrigins(ctx, config).has(normalized)) {
      throw new HttpError(403, 'origin_mismatch', `Запрос ${action} отклонён: Origin не совпадает с адресом сайта`)
    }
  }
  const fetchSite = headerValue(ctx.headers['sec-fetch-site'])?.toLowerCase()
  if (fetchSite !== undefined) {
    if (fetchSite !== 'same-origin' && fetchSite !== 'none') {
      throw new HttpError(403, 'cross_site_request', `Запрос ${action} отклонён: cross-site запрос запрещён`)
    }
    return
  }
  if (originHeader !== undefined) return
  // Ни Origin, ни Sec-Fetch-Site: не-браузерный клиент (curl, серверные вызовы,
  // тесты). Для запросов с телом дополнительно требуется application/json.
}

/** Тело изменяющего запроса должно быть JSON (защита от form-based CSRF). */
export function assertJsonContentType(ctx: RequestContext, action: string): void {
  const contentType = headerValue(ctx.headers['content-type'])?.toLowerCase() ?? ''
  if (!contentType.includes('application/json')) {
    throw new HttpError(415, 'unsupported_media_type', `Запрос ${action} должен иметь Content-Type: application/json`)
  }
}

export interface JsonObject {
  [key: string]: unknown
}

/** Тело должно быть JSON-объектом (не массивом, не строкой, не null). */
export function requireJsonObject(ctx: RequestContext, action: string): JsonObject {
  const body = ctx.body
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'invalid_body', `Запрос ${action} ожидает JSON-объект`)
  }
  return body as JsonObject
}

/**
 * Безопасный локальный путь для редиректа после входа.
 * Разрешены только пути от «/»: без «//», «\», управляющих символов и схем.
 * Хэш-маршруты SPA (/#/models) допустимы. Иначе возвращается '/'.
 */
export function sanitizeNext(raw: string | null | undefined, fallback = '/'): string {
  if (typeof raw !== 'string') return fallback
  const value = raw.trim()
  if (!value || value.length > 512) return fallback
  if (!value.startsWith('/')) return fallback
  if (value.startsWith('//') || value.startsWith('/\\')) return fallback
  if (value.includes('\\')) return fallback
  if (hasControlChars(value)) return fallback
  // Схема до первого «/» (например, javascript:...) недопустима.
  const firstSegment = value.slice(1).split(/[/?#]/, 1)[0] ?? ''
  if (firstSegment.includes(':')) return fallback
  return value
}
