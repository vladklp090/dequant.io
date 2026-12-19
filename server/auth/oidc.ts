import * as client from 'openid-client'
import type { AuthProviderConfig } from '../config.ts'
import type { IdentityClaims } from '../db/repositories.ts'

/**
 * OIDC-клиент dequantLabs на openid-client@6 (OpenID Connect, Authorization Code + PKCE S256).
 *
 * Провайдеры задаются в config.auth.providers (Google через GOOGLE_CLIENT_ID/SECRET
 * или произвольные OIDC-провайдеры через OIDC_PROVIDERS). Discovery выполняется
 * по issuer и кэшируется; при ошибке discovery/обмена кода наружу отдаётся
 * обезличенная ошибка без секретов и параметров.
 */

export type OidcErrorKind = 'discovery' | 'authorization' | 'token_exchange' | 'invalid_response'

export class OidcError extends Error {
  kind: OidcErrorKind

  constructor(kind: OidcErrorKind, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'OidcError'
    this.kind = kind
  }
}

export interface OidcClientOptions {
  /** Таймаут HTTP-запросов к провайдеру (секунды). */
  timeoutSeconds?: number
  /** Время жизни кэша discovery (мс). */
  discoveryTtlMs?: number
}

export interface AuthorizationParams {
  redirectUri: string
  state: string
  nonce: string
  codeChallenge: string
  scopes: string
}

export interface ExchangeParams {
  currentUrl: URL
  pkceCodeVerifier: string
  expectedState: string
  expectedNonce: string
}

export interface OidcClient {
  buildAuthorizationUrl(provider: AuthProviderConfig, params: AuthorizationParams): Promise<URL>
  exchangeCode(provider: AuthProviderConfig, params: ExchangeParams): Promise<IdentityClaims>
  clearCache(providerId?: string): void
}

const HTTP_PROTOCOLS = new Set(['http:', 'https:'])
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/** HTTP-issuer допустим только для локального loopback (fake OIDC, локальная разработка). */
export function isLoopbackIssuer(issuer: string): boolean {
  try {
    const url = new URL(issuer)
    return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)
  } catch {
    return false
  }
}

export function isValidIssuer(issuer: string): boolean {
  try {
    const url = new URL(issuer)
    if (!HTTP_PROTOCOLS.has(url.protocol)) return false
    if (url.protocol === 'http:' && !LOOPBACK_HOSTS.has(url.hostname)) return false
    return true
  } catch {
    return false
  }
}

function errorSummary(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message.slice(0, 240)}`
  return String(error).slice(0, 240)
}

function cleanText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.replace(/\p{Cc}/gu, ' ').trim()
  if (!trimmed) return null
  return trimmed.slice(0, maxLength)
}

function cleanAvatar(value: unknown): string | null {
  const candidate = cleanText(value, 600)
  if (!candidate) return null
  try {
    const url = new URL(candidate)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    return url.toString()
  } catch {
    return null
  }
}

function cleanEmail(value: unknown): string | null {
  const candidate = cleanText(value, 254)
  if (!candidate || !/^[^\s@]+@[^\s@]+$/.test(candidate)) return null
  return candidate
}

/**
 * Преобразует claims ID token в нормализованные данные идентичности.
 * Email не используется как ключ: ключ — (provider, subject).
 */
export function identityFromClaims(provider: AuthProviderConfig, rawClaims: Record<string, unknown>): IdentityClaims {
  const subject = cleanText(rawClaims.sub, 255)
  if (!subject) throw new OidcError('invalid_response', 'В ID token отсутствует subject')
  const email = cleanEmail(rawClaims.email)
  const emailVerified = email !== null && rawClaims.email_verified === true
  const fullName = cleanText(rawClaims.name, 100)
  const preferred = cleanText(rawClaims.preferred_username, 100)
  const givenName = cleanText(rawClaims.given_name, 100)
  const displayName = fullName ?? preferred ?? givenName ?? (email ? email.split('@')[0] : null)
  const issuer = cleanText(rawClaims.iss, 500) ?? provider.issuer
  return {
    provider: provider.id,
    subject,
    issuer,
    email,
    emailVerified,
    displayName,
    avatarUrl: cleanAvatar(rawClaims.picture),
  }
}

export function createOidcClient(options: OidcClientOptions = {}): OidcClient {
  const timeoutSeconds = Math.max(2, Math.floor(options.timeoutSeconds ?? 15))
  const discoveryTtlMs = Math.max(1000, Math.floor(options.discoveryTtlMs ?? 30 * 60 * 1000))
  const cache = new Map<string, { configuration: client.Configuration; fetchedAt: number }>()
  const inFlight = new Map<string, Promise<client.Configuration>>()

  async function discover(provider: AuthProviderConfig): Promise<client.Configuration> {
    const loopback = isLoopbackIssuer(provider.issuer)
    try {
      const configuration = await client.discovery(
        new URL(provider.issuer),
        provider.clientId,
        undefined,
        client.ClientSecretPost(provider.clientSecret),
        {
          timeout: timeoutSeconds,
          ...(loopback ? { execute: [client.allowInsecureRequests] } : {}),
        },
      )
      // openid-client уже проверяет соответствие issuer; это дополнительная страховка
      // (сравнение через URL, чтобы не зависеть от завершающего «/»).
      let metadataIssuer = ''
      try {
        metadataIssuer = new URL(configuration.serverMetadata().issuer).href
      } catch {
        metadataIssuer = ''
      }
      if (metadataIssuer !== new URL(provider.issuer).href) {
        throw new Error('issuer в discovery не совпадает с настроенным')
      }
      return configuration
    } catch (error) {
      throw new OidcError('discovery', `Не удалось получить OIDC-конфигурацию провайдера ${provider.id}: ${errorSummary(error)}`, { cause: error })
    }
  }

  async function getConfiguration(provider: AuthProviderConfig): Promise<client.Configuration> {
    const cached = cache.get(provider.id)
    if (cached && Date.now() - cached.fetchedAt < discoveryTtlMs) return cached.configuration
    const pending = inFlight.get(provider.id)
    if (pending) return await pending
    const promise = discover(provider)
      .then(configuration => {
        cache.set(provider.id, { configuration, fetchedAt: Date.now() })
        return configuration
      })
      .finally(() => {
        inFlight.delete(provider.id)
      })
    inFlight.set(provider.id, promise)
    return await promise
  }

  return {
    async buildAuthorizationUrl(provider, params) {
      const configuration = await getConfiguration(provider)
      try {
        return client.buildAuthorizationUrl(configuration, {
          redirect_uri: params.redirectUri,
          scope: params.scopes,
          state: params.state,
          nonce: params.nonce,
          code_challenge: params.codeChallenge,
          code_challenge_method: 'S256',
          response_type: 'code',
        })
      } catch (error) {
        throw new OidcError('authorization', `Не удалось сформировать URL авторизации ${provider.id}: ${errorSummary(error)}`, { cause: error })
      }
    },

    async exchangeCode(provider, params) {
      const configuration = await getConfiguration(provider)
      let response: Awaited<ReturnType<typeof client.authorizationCodeGrant>>
      try {
        response = await client.authorizationCodeGrant(configuration, params.currentUrl, {
          pkceCodeVerifier: params.pkceCodeVerifier,
          expectedState: params.expectedState,
          expectedNonce: params.expectedNonce,
        })
      } catch (error) {
        throw new OidcError('token_exchange', `Обмен кода авторизации не удался (${provider.id}): ${errorSummary(error)}`, { cause: error })
      }
      const claims = response.claims()
      if (!claims || typeof claims !== 'object') {
        throw new OidcError('invalid_response', `Провайдер ${provider.id} не вернул ID token`)
      }
      return identityFromClaims(provider, claims as unknown as Record<string, unknown>)
    },

    clearCache(providerId) {
      if (providerId) {
        cache.delete(providerId)
        inFlight.delete(providerId)
      } else {
        cache.clear()
        inFlight.clear()
      }
    },
  }
}
