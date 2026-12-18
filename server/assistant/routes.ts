import { sendJson, type Router } from '../lib/router.ts'
import type { ServerConfig } from '../config.ts'
import { createAssistantService, type AssistantServiceOptions } from './service.ts'

/**
 * HTTP-маршруты помощника:
 *  - GET  /api/assistant/status → 200 {enabled, reason, provider, model, testProvider, limits}
 *  - POST /api/assistant/ask    → 200 AssistantAskResponse | 400/429/503 {error}
 *  - GET  /api/assistant/ask    → 405 (Allow: POST)
 *  - POST /api/assistant/status → 405 (Allow: GET)
 *
 * Регистрируется из server/app.ts: registerAssistantRoutes(router, config).
 */
export function registerAssistantRoutes(router: Router, config: ServerConfig, options: AssistantServiceOptions = {}): void {
  const service = createAssistantService(config, options)

  router.get('/api/assistant/status', ctx => {
    sendJson(ctx, 200, service.getStatus())
  })

  router.get('/api/assistant/ask', ctx => {
    sendJson(
      ctx,
      405,
      { error: { code: 'method_not_allowed', message: 'Используйте POST /api/assistant/ask с JSON-телом {query, ignored?}' } },
      { Allow: 'POST' },
    )
  })

  router.post('/api/assistant/status', ctx => {
    sendJson(
      ctx,
      405,
      { error: { code: 'method_not_allowed', message: 'Используйте GET /api/assistant/status' } },
      { Allow: 'GET' },
    )
  })

  router.post('/api/assistant/ask', async ctx => {
    const result = await service.ask(ctx.body, ctx.ip)
    if (result.ok) {
      sendJson(ctx, 200, result.body)
      return
    }
    sendJson(ctx, result.status, { error: { code: result.code, message: result.message, ...result.extra } }, result.headers)
  })
}
