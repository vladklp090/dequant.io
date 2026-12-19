import type { DatabaseSync } from 'node:sqlite'
import type { ServerConfig } from '../config.ts'
import { assertSchemaReady, closeDatabase, ensureDatabase, migrateDatabase } from '../db/index.ts'
import { createRepositories, type Repositories } from '../db/repositories.ts'
import type { Router } from '../lib/router.ts'
import { createOidcClient, type OidcClient, type OidcClientOptions } from './oidc.ts'
import { registerAuthRoutes } from './routes.ts'

/**
 * Модуль авторизации и личных данных dequantLabs (§7).
 *
 * Интеграция в server/app.ts:
 *   const auth = createAuthModule(config)
 *   auth.register(router)
 *   // в close(): await auth.close()
 *
 * Поведение с БД:
 *  - вне production модуль сам открывает/создаёт БД и применяет миграции
 *    (если передан options.db — использует его, промигрирует и НЕ закрывает);
 *  - в production без настроенных провайдеров БД не трогается, вход выключен
 *    (/api/auth/providers → [], /api/auth/me и /api/me/* → 401);
 *  - в production с провайдерами ожидает готовую схему (без авто-миграций)
 *    и бросает понятную ошибку, если миграции не применены — вызывающий код
 *    может поймать её и оставить сайт работать без входа.
 *
 * Без настроенных провайдеров кнопки входа не показываются (UI читает
 * /api/auth/providers), гостевые сценарии (localStorage) не затрагиваются.
 */

export interface CreateAuthModuleOptions {
  /** Готовая БД (например, открытая через server/db/index.ts). Модуль её не закрывает. */
  db?: DatabaseSync
  /** Подменить OIDC-клиент (тесты). */
  oidc?: OidcClient
  oidcOptions?: OidcClientOptions
  logger?: Pick<Console, 'warn' | 'error'>
}

export interface AuthModule {
  /** Регистрирует /api/auth/* и /api/me/* в роутере приложения. */
  register(router: Router): void
  /** Закрывает БД, если модуль открыл её сам; переданную извне БД не закрывает. */
  close(): Promise<void>
  readonly db: DatabaseSync | null
  readonly repositories: Repositories | null
  readonly enabled: boolean
  readonly providers: { id: string; label: string }[]
}

export function createAuthModule(config: ServerConfig, options: CreateAuthModuleOptions = {}): AuthModule {
  const logger = options.logger ?? console
  const providers = config.auth.providers.map(provider => ({ id: provider.id, label: provider.label }))
  const needsDb = config.auth.providers.length > 0 || config.env !== 'production'

  let db: DatabaseSync | null = options.db ?? null
  let ownsDb = false
  let repositories: Repositories | null = null

  if (needsDb) {
    if (db) {
      // Переданную БД не закрываем, но схему приводим в порядок по тем же правилам.
      if (config.env === 'production') assertSchemaReady(db)
      else migrateDatabase(db, { env: config.env })
    } else {
      db = ensureDatabase({ dbPath: config.dbPath, env: config.env })
      ownsDb = true
    }
    repositories = createRepositories(db)
  }

  const oidc = options.oidc ?? createOidcClient(options.oidcOptions)
  let registered = false
  let closed = false

  return {
    get db() {
      return db
    },
    get repositories() {
      return repositories
    },
    get enabled() {
      return providers.length > 0 && repositories !== null
    },
    get providers() {
      return providers
    },
    register(router) {
      if (registered) throw new Error('Модуль авторизации уже зарегистрирован в роутере')
      registered = true
      registerAuthRoutes(router, { config, repos: repositories, oidc, logger })
    },
    async close() {
      if (closed) return
      closed = true
      if (ownsDb && db) {
        closeDatabase(db)
        db = null
        repositories = null
      }
    },
  }
}

export { createOidcClient, isValidIssuer, isLoopbackIssuer } from './oidc.ts'
export type { OidcClient, OidcClientOptions } from './oidc.ts'
export { registerAuthRoutes } from './routes.ts'
export type { AuthRouteDeps } from './routes.ts'
