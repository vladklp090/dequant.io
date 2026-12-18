import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * Локальный fake OIDC-провайдер для тестов и браузерной проверки входа.
 * НЕ для production и не для реальных пользователей.
 *
 * Реализует минимальный OpenID Connect Authorization Code + PKCE S256:
 *   GET  /.well-known/openid-configuration
 *   GET  /jwks                     (RSA-ключ, RS256)
 *   GET  /authorize                (сразу одобряет вход текущей identity и редиректит с code+state+iss)
 *   POST /token                    (проверяет client_secret_post, PKCE и одноразовость кода; отдаёт RS256 ID token)
 *
 * ID token подписывается node:crypto (RS256), без внешних зависимостей.
 */

export interface FakeOidcIdentity {
  sub: string
  email?: string | null
  emailVerified?: boolean
  name?: string | null
  preferredUsername?: string | null
  picture?: string | null
}

export interface FakeOidcOptions {
  /** Issuer; если не задан, вычисляется из фактического адреса (http://127.0.0.1:<port>). */
  issuer?: string
  /** Порт; 0 или не задан — случайный свободный. */
  port?: number
  host?: string
  clientId?: string
  clientSecret?: string
  identity?: FakeOidcIdentity
  /** Разрешить запуск при NODE_ENV=production (по умолчанию запрещено). */
  allowInProduction?: boolean
  /** Дополнительные разрешённые redirect_uri (по умолчанию только loopback http/https). */
  allowedRedirectUris?: string[]
}

export interface FakeOidcRequestLog {
  authorize: Record<string, string>[]
  token: Record<string, string>[]
}

export interface FakeOidcServer {
  /** Issuer (= базовый URL). */
  url: string
  issuer: string
  port: number
  clientId: string
  clientSecret: string
  requests: FakeOidcRequestLog
  setIdentity(identity: FakeOidcIdentity): void
  getIdentity(): FakeOidcIdentity
  /** Ошибка авторизации (error=...), которую провайдер вернёт на /authorize; одноразово. */
  setAuthorizeError(error: string | null): void
  /** Ошибка token endpoint (HTTP 400 error=...); null — выключить. */
  setTokenError(error: string | null): void
  /** Подменить nonce в ID token (проверка защиты от подмены); null — использовать nonce из запроса. */
  setNonceOverride(nonce: string | null): void
  close(): Promise<void>
}

interface PendingCode {
  code: string
  clientId: string
  redirectUri: string
  nonce: string
  codeChallenge: string
  identity: FakeOidcIdentity
  expiresAt: number
}

const DEFAULT_IDENTITY: FakeOidcIdentity = {
  sub: 'fake-user-1',
  email: 'test@example.com',
  emailVerified: true,
  name: 'Тестовый Пользователь',
  preferredUsername: 'test-user',
  picture: null,
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
const CODE_TTL_MS = 5 * 60 * 1000

function base64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url')
}

function sha256Base64url(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('base64url')
}

function readBody(req: IncomingMessage, limit = 32 * 1024): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  })
  res.end(payload)
}

function redirect(res: ServerResponse, location: string): void {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' })
  res.end()
}

function isAllowedRedirect(uri: string, extra: string[]): boolean {
  if (extra.includes(uri)) return true
  try {
    const url = new URL(uri)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    return LOOPBACK_HOSTS.has(url.hostname)
  } catch {
    return false
  }
}

export async function startFakeOidc(options: FakeOidcOptions = {}): Promise<FakeOidcServer> {
  if (process.env.NODE_ENV === 'production' && !options.allowInProduction) {
    throw new Error('Fake OIDC запрещён при NODE_ENV=production')
  }
  const clientId = options.clientId ?? 'dequant-local'
  const clientSecret = options.clientSecret ?? 'dequant-local-secret'
  const host = options.host ?? '127.0.0.1'
  const extraRedirects = options.allowedRedirectUris ?? []
  let identity: FakeOidcIdentity = { ...DEFAULT_IDENTITY, ...(options.identity ?? {}) }
  let authorizeError: string | null = null
  let tokenError: string | null = null
  let nonceOverride: string | null = null
  let issuer = options.issuer ?? ''
  const pendingCodes = new Map<string, PendingCode>()
  const requests: FakeOidcRequestLog = { authorize: [], token: [] }

  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const kid = 'fake-oidc-key-1'
  const exported = publicKey.export({ format: 'jwk' }) as { kty?: string; n?: string; e?: string }
  const jwk = { kty: exported.kty ?? 'RSA', n: exported.n, e: exported.e, kid, alg: 'RS256', use: 'sig' }

  function signIdToken(claims: Record<string, unknown>): string {
    const header = { alg: 'RS256', typ: 'JWT', kid }
    const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`
    const signature = sign('sha256', Buffer.from(signingInput, 'utf8'), privateKey).toString('base64url')
    return `${signingInput}.${signature}`
  }

  function issuerUrl(): string {
    return issuer.replace(/\/+$/, '')
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const method = (req.method ?? 'GET').toUpperCase()

    if (method === 'GET' && url.pathname === '/.well-known/openid-configuration') {
      const base = issuerUrl()
      sendJson(res, 200, {
        issuer: base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        jwks_uri: `${base}/jwks`,
        response_types_supported: ['code'],
        response_modes_supported: ['query'],
        grant_types_supported: ['authorization_code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        token_endpoint_auth_methods_supported: ['client_secret_post'],
        scopes_supported: ['openid', 'email', 'profile'],
        code_challenge_methods_supported: ['S256'],
        claims_supported: ['sub', 'iss', 'aud', 'exp', 'iat', 'auth_time', 'nonce', 'email', 'email_verified', 'name', 'preferred_username', 'picture'],
      })
      return
    }

    if (method === 'GET' && url.pathname === '/jwks') {
      sendJson(res, 200, { keys: [jwk] })
      return
    }

    if (method === 'GET' && url.pathname === '/authorize') {
      const params = Object.fromEntries(url.searchParams.entries())
      requests.authorize.push(params)
      const fail = (error: string, description: string): void => sendJson(res, 400, { error, error_description: description })
      if (params.response_type !== 'code') return fail('unsupported_response_type', 'response_type должен быть code')
      if (params.client_id !== clientId) return fail('unauthorized_client', 'неизвестный client_id')
      if (!params.redirect_uri || !isAllowedRedirect(params.redirect_uri, extraRedirects)) return fail('invalid_request', 'redirect_uri не разрешён')
      if (!params.state || !params.nonce) return fail('invalid_request', 'нужны state и nonce')
      if (!params.code_challenge || params.code_challenge_method !== 'S256') return fail('invalid_request', 'нужен PKCE S256')
      if (!String(params.scope ?? '').split(/\s+/).includes('openid')) return fail('invalid_scope', 'нужен scope openid')

      const target = new URL(params.redirect_uri)
      if (authorizeError) {
        const error = authorizeError
        authorizeError = null
        target.searchParams.set('error', error)
        target.searchParams.set('state', params.state)
        target.searchParams.set('iss', issuerUrl())
        redirect(res, target.toString())
        return
      }
      const code = randomBytes(24).toString('base64url')
      pendingCodes.set(code, {
        code,
        clientId,
        redirectUri: params.redirect_uri,
        nonce: params.nonce,
        codeChallenge: params.code_challenge,
        identity: { ...identity },
        expiresAt: Date.now() + CODE_TTL_MS,
      })
      target.searchParams.set('code', code)
      target.searchParams.set('state', params.state)
      target.searchParams.set('iss', issuerUrl())
      redirect(res, target.toString())
      return
    }

    if (method === 'POST' && url.pathname === '/token') {
      let raw = ''
      try {
        raw = await readBody(req)
      } catch {
        sendJson(res, 413, { error: 'invalid_request', error_description: 'слишком большое тело' })
        return
      }
      const params = Object.fromEntries(new URLSearchParams(raw).entries())
      const logged: Record<string, string> = { ...params }
      if (logged.client_secret) logged.client_secret = '[redacted]'
      requests.token.push(logged)
      if (tokenError) {
        sendJson(res, 400, { error: tokenError, error_description: 'fake OIDC: заданная ошибка token endpoint' })
        return
      }
      if (params.client_id !== clientId || params.client_secret !== clientSecret) {
        sendJson(res, 401, { error: 'invalid_client', error_description: 'неверные client_id/client_secret' })
        return
      }
      if (params.grant_type !== 'authorization_code') {
        sendJson(res, 400, { error: 'unsupported_grant_type', error_description: 'ожидается authorization_code' })
        return
      }
      const record = params.code ? pendingCodes.get(params.code) : undefined
      if (params.code) pendingCodes.delete(params.code)
      if (!record || record.expiresAt <= Date.now()) {
        sendJson(res, 400, { error: 'invalid_grant', error_description: 'код неизвестен или истёк' })
        return
      }
      if (params.redirect_uri !== record.redirectUri) {
        sendJson(res, 400, { error: 'invalid_grant', error_description: 'redirect_uri не совпадает с authorization-запросом' })
        return
      }
      if (!params.code_verifier || sha256Base64url(params.code_verifier) !== record.codeChallenge) {
        sendJson(res, 400, { error: 'invalid_grant', error_description: 'PKCE: code_verifier не подходит к code_challenge' })
        return
      }
      const nowSeconds = Math.floor(Date.now() / 1000)
      const claims: Record<string, unknown> = {
        iss: issuerUrl(),
        sub: record.identity.sub,
        aud: clientId,
        iat: nowSeconds,
        exp: nowSeconds + 300,
        auth_time: nowSeconds,
        nonce: nonceOverride ?? record.nonce,
      }
      if (record.identity.email) {
        claims.email = record.identity.email
        claims.email_verified = record.identity.emailVerified === true
      }
      if (record.identity.name) claims.name = record.identity.name
      if (record.identity.preferredUsername) claims.preferred_username = record.identity.preferredUsername
      if (record.identity.picture) claims.picture = record.identity.picture
      const idToken = signIdToken(claims)
      sendJson(res, 200, {
        access_token: randomBytes(24).toString('base64url'),
        token_type: 'Bearer',
        expires_in: 300,
        scope: 'openid email profile',
        id_token: idToken,
      })
      return
    }

    sendJson(res, 404, { error: 'not_found', error_description: 'fake OIDC: неизвестный маршрут' })
  }

  const server = createServer((req, res) => {
    void handle(req, res).catch(error => {
      console.error('[fake-oidc] ошибка обработки запроса', error)
      if (!res.headersSent) sendJson(res, 500, { error: 'server_error' })
      else if (!res.writableEnded) res.end()
    })
  })

  let issuerPort: number | undefined
  if (options.issuer) {
    try {
      const parsed = new URL(options.issuer)
      if (parsed.port) issuerPort = Number(parsed.port)
    } catch {
      throw new Error(`fake OIDC: некорректный issuer «${options.issuer}»`)
    }
  }
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? issuerPort ?? 0, host, () => resolve())
  })
  const address = server.address() as AddressInfo
  if (!issuer) issuer = `http://${host}:${address.port}`

  return {
    url: issuerUrl(),
    issuer: issuerUrl(),
    port: address.port,
    clientId,
    clientSecret,
    requests,
    setIdentity(next) {
      identity = { ...next }
    },
    getIdentity() {
      return { ...identity }
    },
    setAuthorizeError(error) {
      authorizeError = error
    },
    setTokenError(error) {
      tokenError = error
    },
    setNonceOverride(value) {
      nonceOverride = value
    },
    close() {
      return new Promise<void>(resolve => {
        server.close(() => resolve())
        server.closeAllConnections?.()
      })
    },
  }
}
