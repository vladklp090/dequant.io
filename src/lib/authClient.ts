/**
 * Клиент API авторизации и личных данных dequantLabs (§7).
 *
 * Все запросы идут на тот же origin с таймаутом; при недоступном сервере
 * функции бросают ошибку, а вызывающие хуки безопасно откатываются к гостевому
 * режиму. Секреты и токены в JS не хранятся: сессия живёт в HttpOnly-cookie.
 */

export interface AuthUser {
  id: string
  name: string
  email: string | null
  emailVerified: boolean
  avatarUrl: string | null
  createdAt: string
}

export interface AuthProvider {
  id: string
  label: string
}

export interface AuthProvidersState {
  providers: AuthProvider[]
  enabled: boolean
}

export interface AuthFavoritesState {
  modelIds: string[]
  count: number
}

export const AUTH_CHANGED_EVENT = 'dequant:auth-changed'
export const AUTH_TIMEOUT_MS = 3500
export const AUTH_SAVE_TIMEOUT_MS = 5000

/** Ошибка API авторизации/личных данных с кодом и статусом. */
export class AuthRequestError extends Error {
  status: number
  code: string
  unknownModelIds?: string[]

  constructor(status: number, code: string, message: string, unknownModelIds?: string[]) {
    super(message)
    this.name = 'AuthRequestError'
    this.status = status
    this.code = code
    this.unknownModelIds = unknownModelIds
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

async function request(input: string, init: RequestInit = {}, timeoutMs = AUTH_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(input, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...init,
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timer)
  }
}

async function readJson<T>(response: Response): Promise<T | null> {
  try {
    const text = await response.text()
    if (!text) return null
    return JSON.parse(text) as T
  } catch {
    return null
  }
}

async function toAuthError(response: Response, fallback: string): Promise<AuthRequestError> {
  const data = await readJson<{ error?: unknown }>(response)
  const error = isRecord(data?.error) ? data.error : {}
  const code = typeof error.code === 'string' ? error.code : fallback
  const message = typeof error.message === 'string' ? error.message : 'Ошибка сервера авторизации'
  const unknownModelIds = Array.isArray(error.unknownModelIds)
    ? error.unknownModelIds.filter((id): id is string => typeof id === 'string')
    : undefined
  return new AuthRequestError(response.status, code, message, unknownModelIds)
}

function normalizeUser(value: unknown): AuthUser | null {
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id) return null
  const name = typeof value.name === 'string' && value.name.trim() ? value.name.trim() : 'Пользователь'
  return {
    id: value.id,
    name,
    email: typeof value.email === 'string' ? value.email : null,
    emailVerified: value.emailVerified === true,
    avatarUrl: typeof value.avatarUrl === 'string' ? value.avatarUrl : null,
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
  }
}

/** Провайдеры входа. 404 (маршрут не смонтирован) трактуется как «вход выключен». */
export async function getAuthProviders(timeoutMs = AUTH_TIMEOUT_MS): Promise<AuthProvidersState> {
  const response = await request('/api/auth/providers', { method: 'GET' }, timeoutMs)
  if (response.status === 404) return { providers: [], enabled: false }
  if (!response.ok) throw await toAuthError(response, 'providers_failed')
  const data = await readJson<{ providers?: unknown; enabled?: unknown }>(response)
  const rawProviders = Array.isArray(data?.providers) ? data.providers : []
  const providers: AuthProvider[] = []
  for (const item of rawProviders) {
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id) continue
    providers.push({ id: item.id, label: typeof item.label === 'string' && item.label.trim() ? item.label.trim() : item.id })
  }
  return { providers, enabled: data?.enabled === true && providers.length > 0 }
}

/** Текущий пользователь или null (401/404 — гость). Сетевые ошибки пробрасываются. */
export async function getCurrentUser(timeoutMs = AUTH_TIMEOUT_MS): Promise<AuthUser | null> {
  const response = await request('/api/auth/me', { method: 'GET' }, timeoutMs)
  if (response.status === 401 || response.status === 404) return null
  if (!response.ok) throw await toAuthError(response, 'me_failed')
  const data = await readJson<{ user?: unknown }>(response)
  const user = normalizeUser(data?.user)
  if (!user) throw new AuthRequestError(response.status, 'invalid_me_response', 'Сервер вернул некорректные данные пользователя')
  return user
}

/**
 * Завершает сессию. 204/200/401 считаются успехом (сессии уже нет);
 * 403 (Origin) и сетевые ошибки пробрасываются — тогда UI перечитывает /me.
 */
export async function logout(timeoutMs = AUTH_TIMEOUT_MS): Promise<void> {
  const response = await request('/api/auth/logout', { method: 'POST' }, timeoutMs)
  if (response.ok || response.status === 401) return
  throw await toAuthError(response, 'logout_failed')
}

function normalizeModelIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const ids: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' || !item) continue
    if (!ids.includes(item)) ids.push(item)
  }
  return ids
}

/** Серверное избранное; null — сессия недействительна/вход выключен, ошибки сети пробрасываются. */
export async function getFavorites(timeoutMs = AUTH_TIMEOUT_MS): Promise<string[] | null> {
  const response = await request('/api/me/favorites', { method: 'GET' }, timeoutMs)
  if (response.status === 401 || response.status === 404) return null
  if (!response.ok) throw await toAuthError(response, 'favorites_failed')
  const data = await readJson<{ modelIds?: unknown }>(response)
  return normalizeModelIds(data?.modelIds) ?? []
}

/** Сохраняет серверный список (PUT); null — сессия недействительна. */
export async function putFavorites(modelIds: string[], timeoutMs = AUTH_SAVE_TIMEOUT_MS): Promise<string[] | null> {
  const response = await request('/api/me/favorites', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ modelIds }),
  }, timeoutMs)
  if (response.status === 401 || response.status === 404) return null
  if (!response.ok) throw await toAuthError(response, 'favorites_save_failed')
  const data = await readJson<{ modelIds?: unknown }>(response)
  return normalizeModelIds(data?.modelIds) ?? []
}

/** Текущий локальный путь (с hash-маршрутом SPA) для возврата после входа. */
export function currentLocalPath(): string {
  if (typeof window === 'undefined') return '/'
  const { pathname, search, hash } = window.location
  const value = `${pathname}${search}${hash}`
  return value.startsWith('/') && !value.startsWith('//') ? value : '/'
}

/** Ссылка на начало входа через провайдера; next — только локальный путь. */
export function loginUrl(providerId: string, next: string = currentLocalPath()): string {
  const target = next.startsWith('/') && !next.startsWith('//') && !next.includes('\\') ? next : '/'
  return `/api/auth/login/${encodeURIComponent(providerId)}?next=${encodeURIComponent(target)}`
}

/** Уведомляет хуки (useAuth/useFavorites) о смене состояния входа в этом окне. */
export function notifyAuthChanged(): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT))
}

/** Подписка на смену состояния входа; возвращает функцию отписки. */
export function onAuthChanged(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener(AUTH_CHANGED_EVENT, listener)
  return () => window.removeEventListener(AUTH_CHANGED_EVENT, listener)
}
