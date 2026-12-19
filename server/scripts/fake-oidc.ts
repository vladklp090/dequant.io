import { startFakeOidc, type FakeOidcIdentity } from '../auth/testing/fake-oidc.ts'
import { resolveEnv } from './cli.ts'

/**
 * Локальный fake OIDC-провайдер для браузерной проверки входа dequantLabs.
 * Только для локальной разработки/проверки: при NODE_ENV=production отказывается работать.
 *
 * Запуск:
 *   node --disable-warning=ExperimentalWarning --experimental-strip-types server/scripts/fake-oidc.ts
 *   (или npm run fake:oidc, если lead добавит скрипт)
 *
 * Переменные окружения (все необязательны):
 *   FAKE_OIDC_PORT=4010, FAKE_OIDC_HOST=127.0.0.1,
 *   FAKE_OIDC_ISSUER=http://127.0.0.1:4010,
 *   FAKE_OIDC_CLIENT_ID=dequant-local, FAKE_OIDC_CLIENT_SECRET=dequant-local-secret,
 *   FAKE_OIDC_SUB=local-user-1, FAKE_OIDC_EMAIL=test@example.com, FAKE_OIDC_NAME="Тестовый Пользователь"
 *
 * Второго пользователя можно получить вторым экземпляром на другом порту
 * (FAKE_OIDC_PORT=4011 FAKE_OIDC_SUB=local-user-2 FAKE_OIDC_EMAIL=second@example.com)
 * и вторым провайдером в OIDC_PROVIDERS (id: fake2).
 */

function envValue(name: string, fallback: string): string {
  const value = process.env[name]
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

async function main(): Promise<void> {
  const env = resolveEnv()
  if (env === 'production') {
    console.error('[fake-oidc] отказ: NODE_ENV=production — тестовый провайдер входа запрещён')
    process.exitCode = 1
    return
  }
  const port = Number.parseInt(envValue('FAKE_OIDC_PORT', '4010'), 10)
  const host = envValue('FAKE_OIDC_HOST', '127.0.0.1')
  const issuer = envValue('FAKE_OIDC_ISSUER', `http://${host}:${Number.isFinite(port) ? port : 4010}`)
  const clientId = envValue('FAKE_OIDC_CLIENT_ID', 'dequant-local')
  const clientSecret = envValue('FAKE_OIDC_CLIENT_SECRET', 'dequant-local-secret')
  const identity: FakeOidcIdentity = {
    sub: envValue('FAKE_OIDC_SUB', 'local-user-1'),
    email: envValue('FAKE_OIDC_EMAIL', 'test@example.com'),
    emailVerified: true,
    name: envValue('FAKE_OIDC_NAME', 'Тестовый Пользователь'),
    preferredUsername: 'local-user',
    picture: null,
  }

  const fake = await startFakeOidc({ issuer, port: Number.isFinite(port) ? port : undefined, host, clientId, clientSecret, identity })
  const providerConfig = [{ id: 'fake', label: 'Тестовый вход', issuer: fake.issuer, clientId: fake.clientId, clientSecret: fake.clientSecret }]
  console.log('Fake OIDC запущен (только локально, не для production).')
  console.log(`  issuer:        ${fake.issuer}`)
  console.log(`  client_id:     ${fake.clientId}`)
  console.log(`  client_secret: ${fake.clientSecret}`)
  console.log(`  пользователь:  ${identity.name} <${identity.email}> (sub=${identity.sub})`)
  console.log(`  redirect_uri:  <AUTH_BASE_URL>/api/auth/callback/fake`)
  console.log('')
  console.log('Задайте серверу dequantLabs (пример для http://localhost:3030):')
  console.log('  AUTH_BASE_URL=http://localhost:3030')
  console.log(`  OIDC_PROVIDERS=${JSON.stringify(providerConfig)}`)
  console.log('Важно: AUTH_BASE_URL должен совпадать с origin, по которому открыт сайт в браузере')
  console.log('(localhost или 127.0.0.1 — одинаково, но без расхождения), иначе cookie не попадёт в SPA.')
  console.log('Остановка: Ctrl+C.')

  const shutdown = () => {
    void fake.close().finally(() => process.exit(0))
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}

void main().catch(error => {
  console.error(`[fake-oidc] ошибка: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
