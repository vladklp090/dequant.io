import path from 'node:path'

/**
 * Конфигурация локального сервера dequantLabs.
 * Секреты читаются только из окружения / .env; в репозитории их нет.
 * Генерация помощника по умолчанию выключена.
 */

export type ServerEnv = 'development' | 'test' | 'production'

export interface AuthProviderConfig {
  id: string
  label: string
  issuer: string
  clientId: string
  clientSecret: string
  scopes: string
}

export interface AssistantConfig {
  /** Явный выключатель: без ASSISTANT_ENABLED=1 генерация не вызывается. */
  enabled: boolean
  /** Провайдер: openai-compatible (реальный) или stub (только вне production). */
  provider: 'openai-compatible' | 'stub'
  model: string
  baseUrl: string
  apiKey: string
  timeoutMs: number
  maxQuestionChars: number
  rateLimitPerMinute: number
  rateLimitPerHour: number
  maxOutputTokens: number
  /** Необязательный reasoning_effort для провайдера (например, none для Qwen3.5). */
  reasoningEffort: string
  stubAllowed: boolean
}

export interface AuthConfig {
  baseUrl: string
  sessionTtlHours: number
  secureCookies: boolean
  providers: AuthProviderConfig[]
  /** Настройки предупреждений о некорректной конфигурации провайдеров. */
  warnings: string[]
}

export interface CalculatorConfig {
  magnitudeCommit: string
  magnitudeBin: string
  magnitudeLicense: 'Apache-2.0'
}

export interface ServerConfig {
  env: ServerEnv
  host: string
  port: number
  siteUrl: string
  /** Origin'ы, которым разрешены кросс-доменные запросы к публичному API. */
  corsOrigins: string[]
  distDir: string
  dbPath: string
  auth: AuthConfig
  assistant: AssistantConfig
  calculator: CalculatorConfig
}

export const MAGNITUDE_COMMIT = '7132818c0645d32422e8725c2b9d71d71d10bbe3'
export const ASSISTANT_DEFAULT_MODEL = 'Qwen/Qwen3-4B-Instruct-2507'
export const DEFAULT_SITE_URL = 'https://dequantlabs.ru'
export const DEFAULT_DB_PATH = '.data/dequant.sqlite'
export const DEFAULT_CORS_ORIGINS = 'https://dequantlabs.ru,https://www.dequantlabs.ru,https://vladklp090.github.io'

const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/

function stringValue(value: string | undefined, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function numberValue(value: string | undefined, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

function booleanValue(value: string | undefined, fallback = false): boolean {
  if (value === undefined || value === '') return fallback
  return /^(1|true|yes|on)$/i.test(value)
}

function parseServerEnv(env: NodeJS.ProcessEnv): ServerEnv {
  if (env.NODE_ENV === 'production') return 'production'
  if (env.NODE_ENV === 'test') return 'test'
  return 'development'
}

function normalizeBaseUrl(value: string): string {
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    return url.toString().replace(/\/+$/, '')
  } catch {
    return ''
  }
}

/**
 * Провайдеры OIDC:
 *  - Google: GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET (issuer https://accounts.google.com);
 *  - другие: OIDC_PROVIDERS — JSON-массив { id, label, issuer, clientId, clientSecret, scopes? }.
 * Некорректные записи пропускаются с предупреждением, рабочие кнопки не появляются.
 */
export function parseAuthProviders(env: NodeJS.ProcessEnv, warnings: string[] = []): AuthProviderConfig[] {
  const providers: AuthProviderConfig[] = []
  const seen = new Set<string>()

  const register = (raw: { id?: unknown; label?: unknown; issuer?: unknown; clientId?: unknown; clientSecret?: unknown; scopes?: unknown }) => {
    const id = typeof raw.id === 'string' ? raw.id.trim().toLowerCase() : ''
    const issuer = typeof raw.issuer === 'string' ? normalizeBaseUrl(raw.issuer) : ''
    const clientId = typeof raw.clientId === 'string' ? raw.clientId.trim() : ''
    const clientSecret = typeof raw.clientSecret === 'string' ? raw.clientSecret.trim() : ''
    const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : id
    const scopes = typeof raw.scopes === 'string' && raw.scopes.trim() ? raw.scopes.trim() : 'openid email profile'
    if (!PROVIDER_ID_PATTERN.test(id)) {
      warnings.push(`OIDC: пропущен провайдер с некорректным id «${String(raw.id ?? '')}»`)
      return
    }
    if (seen.has(id)) {
      warnings.push(`OIDC: провайдер «${id}» указан дважды — оставлена первая запись`)
      return
    }
    if (!issuer || !clientId || !clientSecret) {
      warnings.push(`OIDC: провайдер «${id}» пропущен — не заданы issuer, clientId или clientSecret`)
      return
    }
    seen.add(id)
    providers.push({ id, label, issuer, clientId, clientSecret, scopes })
  }

  const googleId = stringValue(env.GOOGLE_CLIENT_ID)
  const googleSecret = stringValue(env.GOOGLE_CLIENT_SECRET)
  if (googleId || googleSecret) {
    register({ id: 'google', label: 'Google', issuer: 'https://accounts.google.com', clientId: googleId, clientSecret: googleSecret })
  }

  const rawProviders = stringValue(env.OIDC_PROVIDERS)
  if (rawProviders) {
    try {
      const parsed: unknown = JSON.parse(rawProviders)
      if (!Array.isArray(parsed)) throw new Error('ожидается массив')
      for (const entry of parsed) {
        if (!entry || typeof entry !== 'object') {
          warnings.push('OIDC: пропущена запись, не являющаяся объектом')
          continue
        }
        register(entry as Record<string, unknown>)
      }
    } catch (error) {
      warnings.push(`OIDC_PROVIDERS: не удалось разобрать JSON (${error instanceof Error ? error.message : 'ошибка'}) — дополнительные провайдеры отключены`)
    }
  }

  return providers
}

export interface LoadConfigOptions {
  cwd?: string
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, options: LoadConfigOptions = {}): ServerConfig {
  const cwd = options.cwd ?? process.cwd()
  const envName = parseServerEnv(env)
  const requestedPort = Math.floor(numberValue(env.PORT, 3030))
  const port = requestedPort > 0 && requestedPort < 65_536 ? requestedPort : 3030
  const host = stringValue(env.HOST, '127.0.0.1')
  const siteUrl = (stringValue(env.VITE_SITE_URL) || stringValue(env.SITE_URL) || DEFAULT_SITE_URL).replace(/\/+$/, '')
  const dbPath = path.resolve(cwd, stringValue(env.DEQUANT_DB_PATH, DEFAULT_DB_PATH))

  const warnings: string[] = []
  const providers = parseAuthProviders(env, warnings)
  const authBaseUrl = (stringValue(env.AUTH_BASE_URL, `http://localhost:${port}`)).replace(/\/+$/, '')
  const secureCookies = booleanValue(env.AUTH_SECURE_COOKIES, authBaseUrl.startsWith('https://'))

  const assistantProviderRaw = stringValue(env.ASSISTANT_PROVIDER, 'openai-compatible').toLowerCase()
  const assistantProvider: AssistantConfig['provider'] = assistantProviderRaw === 'stub' ? 'stub' : 'openai-compatible'
  const stubAllowed = envName !== 'production'
  const assistantBaseUrl = stringValue(env.ASSISTANT_BASE_URL).replace(/\/+$/, '')
  const assistantBase: AssistantConfig = {
    enabled: booleanValue(env.ASSISTANT_ENABLED, false),
    provider: assistantProvider,
    model: stringValue(env.ASSISTANT_MODEL, ASSISTANT_DEFAULT_MODEL),
    baseUrl: assistantBaseUrl,
    apiKey: stringValue(env.ASSISTANT_API_KEY),
    timeoutMs: Math.max(1000, numberValue(env.ASSISTANT_TIMEOUT_MS, 20_000)),
    maxQuestionChars: Math.max(20, Math.floor(numberValue(env.ASSISTANT_MAX_QUESTION_CHARS, 500))),
    rateLimitPerMinute: Math.max(1, Math.floor(numberValue(env.ASSISTANT_RATE_LIMIT_PER_MINUTE, 6))),
    rateLimitPerHour: Math.max(1, Math.floor(numberValue(env.ASSISTANT_RATE_LIMIT_PER_HOUR, 40))),
    maxOutputTokens: Math.max(64, Math.floor(numberValue(env.ASSISTANT_MAX_OUTPUT_TOKENS, 512))),
    reasoningEffort: stringValue(env.ASSISTANT_REASONING_EFFORT).toLowerCase(),
    stubAllowed,
  }

  return {
    env: envName,
    host,
    port,
    siteUrl,
    corsOrigins: stringValue(env.CORS_ALLOWED_ORIGINS, DEFAULT_CORS_ORIGINS)
      .split(',')
      .map(origin => origin.trim().replace(/\/+$/, ''))
      .filter(origin => /^https?:\/\/[^/\s]+$/i.test(origin)),
    distDir: path.resolve(cwd, stringValue(env.DIST_DIR, 'dist')),
    dbPath,
    auth: {
      baseUrl: authBaseUrl,
      sessionTtlHours: Math.max(1, Math.floor(numberValue(env.AUTH_SESSION_TTL_HOURS, 24 * 30))),
      secureCookies,
      providers,
      warnings,
    },
    assistant: {
      ...assistantBase,
      // В production тестовый провайдер запрещён даже при явном флаге.
      provider: assistantProvider === 'stub' && !stubAllowed ? 'openai-compatible' : assistantProvider,
    },
    calculator: {
      magnitudeCommit: MAGNITUDE_COMMIT,
      magnitudeBin: stringValue(env.MAGNITUDE_ASSESS_BIN),
      magnitudeLicense: 'Apache-2.0',
    },
  }
}
