import { Router, sendError, sendJson, sendNoContent } from './lib/router.ts'
import type { ServerConfig } from './config.ts'
import { registerCalculatorRoutes } from './calculator/routes.ts'
import { assistantStatus, registerAssistantRoutes } from './assistant/index.ts'
import { createAuthModule, type AuthModule } from './auth/index.ts'
import { seedDatabase } from './db/seed.ts'

export interface App {
  config: ServerConfig
  router: Router
  auth: AuthModule | null
  /** Обрабатывает API-запросы. Возвращает false для не-API путей (их отдаёт статика). */
  handle: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<boolean>
  close: () => Promise<void>
}

export interface CreateAppOptions {
  config: ServerConfig
  /** Готовая авторизация (тесты). undefined — создать по конфигурации; null — отключить. */
  auth?: AuthModule | null
}

export const APP_VERSION = '0.5.0'

/**
 * Минимальные ответы, если модуль авторизации не удалось инициализировать
 * (например, production с настроенными провайдерами, но без применённых
 * миграций). Сайт продолжает работать, вход скрыт, гостевые сценарии целы.
 */
function registerAuthFallback(router: Router): void {
  const unavailable = (ctx: import('./lib/router.ts').RequestContext) =>
    sendError(ctx, 503, 'auth_unavailable', 'Вход временно недоступен: база данных не инициализирована')
  router.get('/api/auth/providers', ctx => sendJson(ctx, 200, { providers: [], enabled: false }))
  router.get('/api/auth/login/:provider', unavailable)
  router.get('/api/auth/callback/:provider', unavailable)
  router.get('/api/auth/me', ctx => sendError(ctx, 401, 'unauthenticated', 'Требуется вход'))
  router.post('/api/auth/logout', ctx => sendNoContent(ctx, 204))
  for (const [method, pattern] of [
    ['GET', '/api/me/favorites'],
    ['PUT', '/api/me/favorites'],
    ['POST', '/api/me/favorites'],
    ['DELETE', '/api/me/favorites/:modelId'],
    ['GET', '/api/me/hardware-profiles'],
    ['POST', '/api/me/hardware-profiles'],
    ['PUT', '/api/me/hardware-profiles/:id'],
    ['DELETE', '/api/me/hardware-profiles/:id'],
  ] as const) {
    router.add(method, pattern, ctx => sendError(ctx, 401, 'unauthenticated', 'Требуется вход'))
  }
}

export function createApp(options: CreateAppOptions): App {
  const { config } = options
  const router = new Router()

  let auth: AuthModule | null = null
  let authInitError: string | null = null
  if (options.auth !== null) {
    if (options.auth !== undefined) {
      auth = options.auth
    } else {
      try {
        auth = createAuthModule(config)
      } catch (error) {
        authInitError = error instanceof Error ? error.message : String(error)
        console.warn(`[auth] модуль авторизации не инициализирован: ${authInitError}. Сайт работает без входа.`)
      }
    }
  }

  // Локальный каталог нужен для проверки избранного (models.id в БД) и
  // демонстрации слоя данных. Вне production пустую БД заполняем текущими
  // источниками автоматически; в production seed выполняется только явно
  // (`npm run db:seed`), чтобы не менять рабочую БД при старте сервера.
  const localRepos = auth?.repositories ?? null
  const localDb = auth?.db ?? null
  if (localRepos && localDb && config.env !== 'production') {
    try {
      if (localRepos.catalog.countModels() === 0) {
        const seeded = seedDatabase(localDb)
        console.log(`[db] локальный каталог заполнен из источников: ${seeded.models} моделей, ${seeded.articles} статей (${seeded.durationMs} мс)`)
      }
    } catch (error) {
      console.warn(`[db] не удалось заполнить локальный каталог: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  router.get('/api/health', ctx => {
    sendJson(ctx, 200, {
      ok: true,
      service: 'dequant-server',
      version: APP_VERSION,
      env: config.env,
      time: new Date().toISOString(),
    })
  })

  router.get('/api/status', ctx => {
    const assistant = assistantStatus(config.assistant)
    sendJson(ctx, 200, {
      ok: true,
      service: 'dequant-server',
      version: APP_VERSION,
      env: config.env,
      siteUrl: config.siteUrl,
      calculator: {
        engine: 'dequant-reference',
        label: 'dequant-reference — справочная оценка dequantLabs (не Magnitude)',
        magnitude: {
          commit: config.calculator.magnitudeCommit,
          license: config.calculator.magnitudeLicense,
          binConfigured: Boolean(config.calculator.magnitudeBin),
        },
      },
      assistant: {
        enabled: assistant.enabled,
        reason: assistant.reason,
        provider: assistant.provider,
        model: assistant.model,
        testProvider: assistant.testProvider,
      },
      auth: {
        enabled: auth?.enabled ?? false,
        providers: auth ? auth.providers : [],
        error: authInitError,
      },
    })
  })

  registerCalculatorRoutes(router, config)
  registerAssistantRoutes(router, config)

  if (auth) auth.register(router)
  else registerAuthFallback(router)

  async function handle(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse): Promise<boolean> {
    if (await router.handle(req, res)) return true
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (!url.pathname.startsWith('/api/')) return false
    const payload = JSON.stringify({ error: { code: 'not_found', message: 'Метод API не найден' } })
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(payload), 'Cache-Control': 'no-store' })
    res.end(payload)
    return true
  }

  return {
    config,
    router,
    auth,
    handle,
    close: async () => {
      if (auth) await auth.close()
    },
  }
}
