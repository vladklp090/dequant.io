import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { ServerConfig } from '../config.ts'
import type { SessionWithUser } from '../db/repositories.ts'
import type { Repositories } from '../db/repositories.ts'
import type { RequestContext } from '../lib/router.ts'

/**
 * Сессии dequantLabs: случайный opaque-токен в HttpOnly/SameSite=Lax cookie,
 * в БД — только sha256-хэш. Ротация при входе: старый токен удаляется,
 * выдаётся новый. TTL берётся из config.auth.sessionTtlHours.
 */

export const SESSION_COOKIE = 'dequant_session'
const TOKEN_BYTES = 32
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,128}$/

export interface SessionCookieOptions {
  httpOnly: true
  sameSite: 'Lax'
  path: '/'
  secure: boolean
  maxAge: number
}

export function sessionTtlSeconds(config: ServerConfig): number {
  return Math.max(1, Math.floor(config.auth.sessionTtlHours)) * 3600
}

export function sessionCookieOptions(config: ServerConfig): SessionCookieOptions {
  return {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    secure: config.auth.secureCookies,
    maxAge: sessionTtlSeconds(config),
  }
}

/** Новый opaque-токен сессии (base64url, 256 бит энтропии). */
export function createSessionToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url')
}

/** sha256-хэш токена в hex — только он хранится в sessions.token_hash. */
export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

export function isValidSessionToken(token: string | null | undefined): token is string {
  return typeof token === 'string' && TOKEN_PATTERN.test(token)
}

export function readSessionToken(ctx: RequestContext): string | null {
  const token = ctx.cookies[SESSION_COOKIE]
  return isValidSessionToken(token) ? token : null
}

export function setSessionCookie(ctx: RequestContext, config: ServerConfig, token: string): void {
  ctx.setCookie(SESSION_COOKIE, token, sessionCookieOptions(config))
}

export function clearSessionCookie(ctx: RequestContext, config: ServerConfig): void {
  ctx.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    secure: config.auth.secureCookies,
  })
}

export interface ActiveSession {
  user: SessionWithUser['user']
  session: SessionWithUser['session']
  tokenHash: string
}

/**
 * Разрешает cookie в активную сессию. Неизвестный/истёкший токен → null;
 * просроченная запись сессии удаляется из БД.
 */
export function resolveActiveSession(ctx: RequestContext, repos: Repositories | null, now = new Date().toISOString()): ActiveSession | null {
  if (!repos) return null
  const token = readSessionToken(ctx)
  if (!token) return null
  const tokenHash = hashSessionToken(token)
  const found = repos.sessions.getSessionWithUser(tokenHash, now)
  if (!found) return null
  return { user: found.user, session: found.session, tokenHash }
}

export interface CreatedSession {
  token: string
  tokenHash: string
  expiresAt: string
}

/**
 * Создаёт новую сессию и ротирует прежнюю (если в запросе была cookie):
 * старая запись удаляется, новая выдаётся с новым токеном.
 */
export function rotateSession(
  repos: Repositories,
  config: ServerConfig,
  ctx: RequestContext,
  userId: string,
  now = new Date().toISOString(),
): CreatedSession {
  const previousToken = readSessionToken(ctx)
  if (previousToken) repos.sessions.deleteSession(hashSessionToken(previousToken))
  const token = createSessionToken()
  const tokenHash = hashSessionToken(token)
  const expiresAt = new Date(Date.parse(now) + sessionTtlSeconds(config) * 1000).toISOString()
  const userAgent = typeof ctx.headers['user-agent'] === 'string' ? ctx.headers['user-agent'].slice(0, 200) : null
  repos.sessions.createSession({ tokenHash, userId, expiresAt, createdAt: now, userAgent })
  return { token, tokenHash, expiresAt }
}

/** Сравнение хэшей без утечки по времени (для внутренних проверок/тестов). */
export function safeHashEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8')
  const right = Buffer.from(b, 'utf8')
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}
