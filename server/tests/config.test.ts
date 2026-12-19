import test from 'node:test'
import assert from 'node:assert/strict'
import { ASSISTANT_DEFAULT_MODEL, DEFAULT_SITE_URL, loadConfig, MAGNITUDE_COMMIT, parseAuthProviders } from '../config.ts'

test('конфигурация по умолчанию: помощник выключен, вход не настроен, Magnitude зафиксирован', () => {
  const config = loadConfig({}, { cwd: 'C:/dequant-app' })
  assert.equal(config.env, 'development')
  assert.equal(config.host, '127.0.0.1')
  assert.equal(config.port, 3030)
  assert.equal(config.siteUrl, DEFAULT_SITE_URL)
  assert.equal(config.siteUrl, 'https://dequantlabs.ru')
  assert.equal(config.distDir.replace(/\\/g, '/'), 'C:/dequant-app/dist')
  assert.equal(config.dbPath.replace(/\\/g, '/'), 'C:/dequant-app/.data/dequant.sqlite')

  assert.equal(config.assistant.enabled, false, 'генерация по умолчанию выключена')
  assert.equal(config.assistant.provider, 'openai-compatible')
  assert.equal(config.assistant.model, ASSISTANT_DEFAULT_MODEL)
  assert.equal(config.assistant.model, 'Qwen/Qwen3-4B-Instruct-2507')
  assert.equal(config.assistant.baseUrl, '')
  assert.equal(config.assistant.timeoutMs, 20_000)
  assert.equal(config.assistant.maxQuestionChars, 500)
  assert.equal(config.assistant.rateLimitPerMinute, 6)
  assert.equal(config.assistant.rateLimitPerHour, 40)
  assert.equal(config.assistant.stubAllowed, true)

  assert.deepEqual(config.auth.providers, [], 'без переменных провайдеры не включаются')
  assert.equal(config.auth.baseUrl, 'http://localhost:3030')
  assert.equal(config.auth.secureCookies, false)
  assert.equal(config.auth.sessionTtlHours, 720)

  assert.equal(config.calculator.magnitudeCommit, MAGNITUDE_COMMIT)
  assert.equal(config.calculator.magnitudeCommit, '7132818c0645d32422e8725c2b9d71d71d10bbe3')
  assert.equal(config.calculator.magnitudeLicense, 'Apache-2.0')
  assert.equal(config.calculator.magnitudeBin, '')
})

test('провайдеры OIDC: Google и дополнительные из OIDC_PROVIDERS, без секретов в коде', () => {
  const config = loadConfig({
    GOOGLE_CLIENT_ID: 'google-id',
    GOOGLE_CLIENT_SECRET: 'google-secret',
    OIDC_PROVIDERS: JSON.stringify([
      { id: 'keycloak', label: 'Keycloak', issuer: 'https://sso.example.org/realms/main/', clientId: 'dequant', clientSecret: 's3cret' },
      { id: 'broken', label: 'Broken', issuer: 'not-a-url', clientId: 'x', clientSecret: 'y' },
      { id: 'google', label: 'Дубль', issuer: 'https://accounts.google.com', clientId: 'x', clientSecret: 'y' },
      { id: 'no-secret', issuer: 'https://id.example.org', clientId: 'x' },
    ]),
  }, { cwd: 'C:/dequant-app' })
  assert.deepEqual(config.auth.providers.map(provider => provider.id), ['google', 'keycloak'])
  assert.equal(config.auth.providers[0].issuer, 'https://accounts.google.com')
  assert.equal(config.auth.providers[1].issuer, 'https://sso.example.org/realms/main', 'завершающий слэш issuer убирается')
  assert.equal(config.auth.providers[1].scopes, 'openid email profile')
  assert.equal(config.auth.warnings.length, 3, 'некорректные/дублирующиеся записи отражаются в предупреждениях')
})

test('провайдеры OIDC: битый JSON и пустые поля не включают вход', () => {
  const warnings: string[] = []
  assert.deepEqual(parseAuthProviders({ OIDC_PROVIDERS: '{not json' }, warnings), [])
  assert.ok(warnings.some(warning => warning.includes('OIDC_PROVIDERS')))
  const config = loadConfig({ GOOGLE_CLIENT_ID: 'only-id' }, { cwd: 'C:/dequant-app' })
  assert.deepEqual(config.auth.providers, [])
  assert.ok(config.auth.warnings.some(warning => warning.includes('google')))
})

test('production: stub-провайдер запрещён, авто-миграции не подразумеваются, cookie Secure по https', () => {
  const config = loadConfig({
    NODE_ENV: 'production',
    ASSISTANT_ENABLED: '1',
    ASSISTANT_PROVIDER: 'stub',
    ASSISTANT_BASE_URL: 'http://127.0.0.1:8000/v1',
    AUTH_BASE_URL: 'https://dequantlabs.ru',
    AUTH_SESSION_TTL_HOURS: '48',
  }, { cwd: 'C:/dequant-app' })
  assert.equal(config.env, 'production')
  assert.equal(config.assistant.stubAllowed, false)
  assert.equal(config.assistant.provider, 'openai-compatible', 'stub подменяется на реальный адаптер в production')
  assert.equal(config.assistant.enabled, true)
  assert.equal(config.auth.baseUrl, 'https://dequantlabs.ru')
  assert.equal(config.auth.secureCookies, true, 'https → Secure cookie по умолчанию')
  assert.equal(config.auth.sessionTtlHours, 48)
})

test('переменные помощника и сайта читаются из окружения и валидируются', () => {
  const config = loadConfig({
    VITE_SITE_URL: 'https://example.org/',
    ASSISTANT_ENABLED: 'true',
    ASSISTANT_PROVIDER: 'stub',
    ASSISTANT_MODEL: 'Qwen/Qwen3-1.7B',
    ASSISTANT_BASE_URL: 'http://127.0.0.1:9999/v1/',
    ASSISTANT_API_KEY: 'local-key',
    ASSISTANT_TIMEOUT_MS: '500',
    ASSISTANT_MAX_QUESTION_CHARS: '5',
    ASSISTANT_RATE_LIMIT_PER_MINUTE: '0',
    ASSISTANT_MAX_OUTPUT_TOKENS: '10',
    PORT: '0',
    HOST: '0.0.0.0',
  }, { cwd: 'C:/dequant-app' })
  assert.equal(config.siteUrl, 'https://example.org')
  assert.equal(config.port, 3030, '0 не подходит для PORT — остаётся значение по умолчанию')
  assert.equal(config.host, '0.0.0.0')
  assert.equal(config.assistant.enabled, true)
  assert.equal(config.assistant.provider, 'stub')
  assert.equal(config.assistant.model, 'Qwen/Qwen3-1.7B')
  assert.equal(config.assistant.baseUrl, 'http://127.0.0.1:9999/v1')
  assert.equal(config.assistant.apiKey, 'local-key')
  assert.equal(config.assistant.timeoutMs, 1000, 'таймаут не меньше 1 с')
  assert.equal(config.assistant.maxQuestionChars, 20, 'минимальная длина вопроса')
  assert.equal(config.assistant.rateLimitPerMinute, 1, 'лимит не меньше 1')
  assert.equal(config.assistant.maxOutputTokens, 64)
})
