import {
  calculatePKCECodeChallenge,
  randomNonce,
  randomPKCECodeVerifier,
  randomState,
} from 'openid-client'
import type { ServerConfig } from '../config.ts'
import type {
  HardwareProfileRecord,
  Repositories,
  UserRecord,
} from '../db/repositories.ts'
import { HttpError, redirect, sendJson, sendNoContent, type RequestContext, type Router } from '../lib/router.ts'
import { assertJsonContentType, assertSameOrigin, hasControlChars, requireJsonObject, sanitizeNext } from './csrf.ts'
import type { OidcClient } from './oidc.ts'
import {
  SESSION_COOKIE,
  clearSessionCookie,
  hashSessionToken,
  readSessionToken,
  resolveActiveSession,
  rotateSession,
  setSessionCookie,
  type ActiveSession,
} from './session.ts'

/**
 * Маршруты авторизации и личных данных:
 *
 *  GET    /api/auth/providers               {providers:[{id,label}], enabled}
 *  GET    /api/auth/login/:provider?next=   302 на провайдера (PKCE S256, state, nonce)
 *  GET    /api/auth/callback/:provider      обмен кода, проверки state/nonce/PKCE, 302 на next
 *  GET    /api/auth/me                      200 {user, session} | 401
 *  POST   /api/auth/logout                  204 (удаляет сессию и cookie)
 *  GET    /api/me/favorites                 200 {modelIds, count}
 *  PUT    /api/me/favorites                 {modelIds} — замена списка (≤500, только существующие модели)
 *  POST   /api/me/favorites                 {modelId} — добавить одну модель
 *  DELETE /api/me/favorites/:modelId        удалить одну модель
 *  GET    /api/me/hardware-profiles         200 {profiles}
 *  POST   /api/me/hardware-profiles         {name, data} → 201 {profile}
 *  PUT    /api/me/hardware-profiles/:id     {name?, data?} → 200 {profile} (чужой id → 404)
 *  DELETE /api/me/hardware-profiles/:id     204 (чужой id → 404)
 *
 * Все /api/me/* требуют активную сессию; user_id берётся только из сессии.
 * Мутации проверяют Origin/Sec-Fetch-Site и Content-Type: application/json.
 */

export const AUTH_STATE_TTL_MS = 10 * 60 * 1000
export const MAX_FAVORITES = 500
export const MAX_PROFILES = 20
export const MAX_PROFILE_NAME = 80
export const MAX_PROFILE_DATA_BYTES = 16 * 1024

export interface AuthRouteDeps {
  config: ServerConfig
  repos: Repositories | null
  oidc: OidcClient
  logger?: Pick<Console, 'warn' | 'error'>
}

function publicUser(user: UserRecord) {
  return {
    id: user.id,
    name: user.displayName,
    email: user.email,
    emailVerified: user.emailVerified,
    avatarUrl: user.avatarUrl,
    createdAt: user.createdAt,
  }
}

function publicProfile(profile: HardwareProfileRecord) {
  return {
    id: profile.id,
    name: profile.name,
    data: profile.data,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  }
}

function providerById(config: ServerConfig, rawId: unknown) {
  const id = typeof rawId === 'string' ? rawId.trim().toLowerCase() : ''
  if (!id) return null
  return config.auth.providers.find(provider => provider.id === id) ?? null
}

/** redirect_uri для провайдера: <AUTH_BASE_URL>/api/auth/callback/<provider>. */
function callbackUrl(config: ServerConfig, providerId: string): string {
  return `${config.auth.baseUrl}/api/auth/callback/${encodeURIComponent(providerId)}`
}

function requireRepos(deps: AuthRouteDeps): Repositories {
  if (!deps.repos) throw new HttpError(503, 'auth_unavailable', 'Авторизация недоступна: база данных не инициализирована')
  return deps.repos
}

function requireUser(ctx: RequestContext, deps: AuthRouteDeps): ActiveSession {
  const active = resolveActiveSession(ctx, deps.repos)
  if (!active) {
    if (ctx.cookies[SESSION_COOKIE]) clearSessionCookie(ctx, deps.config)
    throw new HttpError(401, 'unauthenticated', 'Требуется вход')
  }
  return active
}

function parseModelId(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const id = value.trim()
  if (!id || id.length > 300) return null
  if (hasControlChars(id)) return null
  return id
}

function parseProfileName(value: unknown): string {
  if (typeof value !== 'string') throw new HttpError(400, 'invalid_profile_name', 'Название профиля должно быть строкой')
  const name = value.replace(/\p{Cc}/gu, ' ').trim()
  if (!name) throw new HttpError(400, 'invalid_profile_name', 'Название профиля не может быть пустым')
  if (name.length > MAX_PROFILE_NAME) {
    throw new HttpError(400, 'invalid_profile_name', `Название профиля длиннее ${MAX_PROFILE_NAME} символов`)
  }
  return name
}

function parseProfileData(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'invalid_profile_data', 'Поле data должно быть JSON-объектом параметров оборудования')
  }
  let serialized: string
  try {
    serialized = JSON.stringify(value)
  } catch {
    throw new HttpError(400, 'invalid_profile_data', 'Поле data не сериализуется в JSON')
  }
  if (typeof serialized !== 'string') {
    throw new HttpError(400, 'invalid_profile_data', 'Поле data должно быть JSON-объектом')
  }
  if (Buffer.byteLength(serialized, 'utf8') > MAX_PROFILE_DATA_BYTES) {
    throw new HttpError(413, 'profile_data_too_large', `Параметры профиля больше ${MAX_PROFILE_DATA_BYTES} байт`)
  }
  return value as Record<string, unknown>
}

function validateFavoriteIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    throw new HttpError(400, 'invalid_model_ids', 'Поле modelIds должно быть массивом строк')
  }
  if (raw.length > MAX_FAVORITES) {
    throw new HttpError(400, 'too_many_favorites', `Можно сохранить не более ${MAX_FAVORITES} моделей`)
  }
  const ids: string[] = []
  for (const item of raw) {
    const id = parseModelId(item)
    if (!id) throw new HttpError(400, 'invalid_model_ids', 'Каждый элемент modelIds должен быть непустой строкой')
    if (!ids.includes(id)) ids.push(id)
  }
  return ids
}

function assertModelsExist(repos: Repositories, ids: string[]): void {
  if (!ids.length) return
  const existing = new Set(repos.catalog.listExistingModelIds(ids))
  const unknown = ids.filter(id => !existing.has(id))
  if (unknown.length) {
    throw new HttpError(400, 'unknown_model_ids', 'Некоторые модели отсутствуют в каталоге', {
      // Список передаётся целиком (≤500 id), чтобы клиент мог вычистить устаревшие
      // локальные uid и повторить сохранение без потери остальных моделей.
      unknownModelIds: unknown,
      unknownCount: unknown.length,
    })
  }
}

function favoritesPayload(repos: Repositories, userId: string) {
  const modelIds = repos.favorites.listFavoriteIds(userId)
  return { modelIds, count: modelIds.length }
}

function describeAuthError(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message.slice(0, 240)}`
  return String(error).slice(0, 240)
}

export function registerAuthRoutes(router: Router, deps: AuthRouteDeps): void {
  const { config, oidc } = deps
  const logger = deps.logger ?? console

  // ── OIDC ──────────────────────────────────────────────────────────────────

  router.get('/api/auth/providers', ctx => {
    const providers = config.auth.providers.map(provider => ({ id: provider.id, label: provider.label }))
    sendJson(ctx, 200, { providers, enabled: providers.length > 0 })
  })

  router.get('/api/auth/login/:provider', async ctx => {
    const provider = providerById(config, ctx.params.provider)
    if (!provider) throw new HttpError(404, 'provider_not_found', 'Провайдер входа не найден или не настроен')
    const repos = requireRepos(deps)
    const now = new Date()
    const nowIso = now.toISOString()
    repos.authStates.deleteExpiredAuthStates(nowIso)

    const state = randomState()
    const nonce = randomNonce()
    const pkceVerifier = randomPKCECodeVerifier()
    const codeChallenge = await calculatePKCECodeChallenge(pkceVerifier)
    const redirectTo = sanitizeNext(ctx.query.get('next'))
    repos.authStates.createAuthState({
      state,
      nonce,
      pkceVerifier,
      provider: provider.id,
      redirectTo,
      createdAt: nowIso,
      expiresAt: new Date(now.getTime() + AUTH_STATE_TTL_MS).toISOString(),
    })

    let authorizationUrl: URL
    try {
      authorizationUrl = await oidc.buildAuthorizationUrl(provider, {
        redirectUri: callbackUrl(config, provider.id),
        state,
        nonce,
        codeChallenge,
        scopes: provider.scopes,
      })
    } catch (error) {
      logger.warn(`[auth] не удалось начать вход через ${provider.id}: ${describeAuthError(error)}`)
      throw new HttpError(502, 'oidc_unavailable', 'Не удалось связаться с провайдером входа')
    }
    redirect(ctx, authorizationUrl.toString(), 302)
  })

  router.get('/api/auth/callback/:provider', async ctx => {
    const provider = providerById(config, ctx.params.provider)
    if (!provider) throw new HttpError(404, 'provider_not_found', 'Провайдер входа не найден или не настроен')
    const repos = requireRepos(deps)
    const now = new Date().toISOString()
    const state = ctx.query.get('state')
    if (!state) throw new HttpError(400, 'invalid_state', 'В ответе провайдера нет state')
    // Состояние одноразовое: извлекается и удаляется до обмена кода (защита от replay).
    const stateRecord = repos.authStates.consumeAuthState(state, now)
    if (!stateRecord || stateRecord.provider !== provider.id) {
      throw new HttpError(400, 'invalid_state', 'Некорректный, истёкший или уже использованный state')
    }

    const providerError = ctx.query.get('error')
    if (providerError) {
      logger.warn(`[auth] провайдер ${provider.id} вернул ошибку авторизации: ${providerError.slice(0, 80)}`)
      throw new HttpError(400, 'authorization_failed', 'Провайдер отклонил вход')
    }
    const code = ctx.query.get('code')
    if (!code) throw new HttpError(400, 'missing_code', 'В ответе провайдера нет кода авторизации')

    // redirect_uri для обмена — ровно тот, что был в authorization-запросе.
    const redirectUri = callbackUrl(config, provider.id)
    const currentUrl = new URL(redirectUri)
    for (const name of ['code', 'state', 'iss'] as const) {
      const value = ctx.query.get(name)
      if (value !== null) currentUrl.searchParams.set(name, value)
    }
    let identity
    try {
      identity = await oidc.exchangeCode(provider, {
        currentUrl,
        pkceCodeVerifier: stateRecord.pkceVerifier,
        expectedState: state,
        expectedNonce: stateRecord.nonce,
      })
    } catch (error) {
      logger.warn(`[auth] обмен кода через ${provider.id} не удался: ${describeAuthError(error)}`)
      throw new HttpError(502, 'token_exchange_failed', 'Не удалось завершить вход у провайдера')
    }

    // Привязка только по (provider, subject); email не объединяет аккаунты.
    const login = repos.users.findOrCreateUserFromIdentity({ ...identity, provider: provider.id }, now)
    const session = rotateSession(repos, config, ctx, login.user.id, now)
    setSessionCookie(ctx, config, session.token)
    repos.sessions.deleteExpiredSessions(now)
    repos.authStates.deleteExpiredAuthStates(now)
    redirect(ctx, sanitizeNext(stateRecord.redirectTo), 302)
  })

  router.get('/api/auth/me', ctx => {
    const active = requireUser(ctx, deps)
    sendJson(ctx, 200, {
      user: publicUser(active.user),
      session: { expiresAt: active.session.expiresAt },
    })
  })

  router.post('/api/auth/logout', ctx => {
    assertSameOrigin(ctx, config, 'logout')
    const repos = deps.repos
    if (repos) {
      const token = readSessionToken(ctx)
      if (token) repos.sessions.deleteSession(hashSessionToken(token))
    }
    clearSessionCookie(ctx, config)
    sendNoContent(ctx, 204)
  })

  // ── Избранное ─────────────────────────────────────────────────────────────

  router.get('/api/me/favorites', ctx => {
    const active = requireUser(ctx, deps)
    sendJson(ctx, 200, favoritesPayload(requireRepos(deps), active.user.id))
  })

  router.put('/api/me/favorites', ctx => {
    const active = requireUser(ctx, deps)
    assertSameOrigin(ctx, config, 'PUT /api/me/favorites')
    assertJsonContentType(ctx, 'PUT /api/me/favorites')
    const repos = requireRepos(deps)
    const body = requireJsonObject(ctx, 'PUT /api/me/favorites')
    const modelIds = validateFavoriteIds(body.modelIds)
    assertModelsExist(repos, modelIds)
    const saved = repos.favorites.replaceFavorites(active.user.id, modelIds, new Date().toISOString())
    sendJson(ctx, 200, { modelIds: saved, count: saved.length })
  })

  router.post('/api/me/favorites', ctx => {
    const active = requireUser(ctx, deps)
    assertSameOrigin(ctx, config, 'POST /api/me/favorites')
    assertJsonContentType(ctx, 'POST /api/me/favorites')
    const repos = requireRepos(deps)
    const body = requireJsonObject(ctx, 'POST /api/me/favorites')
    const modelId = parseModelId(body.modelId)
    if (!modelId) throw new HttpError(400, 'invalid_model_id', 'Поле modelId должно быть непустой строкой')
    assertModelsExist(repos, [modelId])
    const current = repos.favorites.listFavoriteIds(active.user.id)
    if (!current.includes(modelId) && current.length >= MAX_FAVORITES) {
      throw new HttpError(409, 'favorites_limit', `Можно сохранить не более ${MAX_FAVORITES} моделей`)
    }
    const saved = repos.favorites.addFavorite(active.user.id, modelId, new Date().toISOString())
    sendJson(ctx, 200, { modelIds: saved, count: saved.length })
  })

  router.delete('/api/me/favorites/:modelId', ctx => {
    const active = requireUser(ctx, deps)
    assertSameOrigin(ctx, config, 'DELETE /api/me/favorites')
    const repos = requireRepos(deps)
    const modelId = parseModelId(ctx.params.modelId)
    if (!modelId) throw new HttpError(400, 'invalid_model_id', 'Некорректный идентификатор модели')
    assertModelsExist(repos, [modelId])
    const saved = repos.favorites.removeFavorite(active.user.id, modelId)
    sendJson(ctx, 200, { modelIds: saved, count: saved.length })
  })

  // ── Профили оборудования ──────────────────────────────────────────────────

  router.get('/api/me/hardware-profiles', ctx => {
    const active = requireUser(ctx, deps)
    const repos = requireRepos(deps)
    const profiles = repos.hardwareProfiles.listProfiles(active.user.id).map(publicProfile)
    sendJson(ctx, 200, { profiles })
  })

  router.post('/api/me/hardware-profiles', ctx => {
    const active = requireUser(ctx, deps)
    assertSameOrigin(ctx, config, 'POST /api/me/hardware-profiles')
    assertJsonContentType(ctx, 'POST /api/me/hardware-profiles')
    const repos = requireRepos(deps)
    const body = requireJsonObject(ctx, 'POST /api/me/hardware-profiles')
    const name = parseProfileName(body.name)
    const data = parseProfileData(body.data)
    if (repos.hardwareProfiles.countProfiles(active.user.id) >= MAX_PROFILES) {
      throw new HttpError(409, 'profile_limit', `Можно сохранить не более ${MAX_PROFILES} профилей оборудования`)
    }
    const profile = repos.hardwareProfiles.createProfile({
      userId: active.user.id,
      name,
      data,
      now: new Date().toISOString(),
    })
    sendJson(ctx, 201, { profile: publicProfile(profile) })
  })

  router.put('/api/me/hardware-profiles/:id', ctx => {
    const active = requireUser(ctx, deps)
    assertSameOrigin(ctx, config, 'PUT /api/me/hardware-profiles')
    assertJsonContentType(ctx, 'PUT /api/me/hardware-profiles')
    const repos = requireRepos(deps)
    const id = ctx.params.id
    if (!id || id.length > 100) throw new HttpError(404, 'not_found', 'Профиль оборудования не найден')
    const body = requireJsonObject(ctx, 'PUT /api/me/hardware-profiles')
    const hasName = Object.prototype.hasOwnProperty.call(body, 'name')
    const hasData = Object.prototype.hasOwnProperty.call(body, 'data')
    if (!hasName && !hasData) {
      throw new HttpError(400, 'empty_update', 'Укажите name и/или data для обновления профиля')
    }
    const patch: { name?: string; data?: Record<string, unknown> } = {}
    if (hasName) patch.name = parseProfileName(body.name)
    if (hasData) patch.data = parseProfileData(body.data)
    // user_id для UPDATE всегда берётся из сессии; чужой профиль неотличим от несуществующего.
    const profile = repos.hardwareProfiles.updateProfile(active.user.id, id, patch, new Date().toISOString())
    if (!profile) throw new HttpError(404, 'not_found', 'Профиль оборудования не найден')
    sendJson(ctx, 200, { profile: publicProfile(profile) })
  })

  router.delete('/api/me/hardware-profiles/:id', ctx => {
    const active = requireUser(ctx, deps)
    assertSameOrigin(ctx, config, 'DELETE /api/me/hardware-profiles')
    const repos = requireRepos(deps)
    const id = ctx.params.id
    if (!id || id.length > 100) throw new HttpError(404, 'not_found', 'Профиль оборудования не найден')
    const removed = repos.hardwareProfiles.deleteProfile(active.user.id, id)
    if (!removed) throw new HttpError(404, 'not_found', 'Профиль оборудования не найден')
    sendNoContent(ctx, 204)
  })
}
