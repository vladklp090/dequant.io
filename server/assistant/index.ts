/**
 * Публичная точка входа модуля помощника (§6).
 * Интеграция в server/app.ts:
 *
 *   import { registerAssistantRoutes } from './assistant/index.ts'
 *   registerAssistantRoutes(router, config)
 *
 * Генерация по умолчанию выключена: без ASSISTANT_ENABLED=1 (и настроенного
 * провайдера) /api/assistant/status вернёт {enabled:false, reason}, а
 * /api/assistant/ask — 503 assistant_disabled, не обращаясь к внешним сервисам.
 */
export { registerAssistantRoutes } from './routes.ts'
export { AssistantService, RateLimiter, assistantStatus, createAssistantService } from './service.ts'
export type { AssistantServiceOptions, AssistantServiceResult } from './service.ts'
export { SYSTEM_INSTRUCTION } from './prompt.ts'
export { DEFAULT_ONLINE_SNAPSHOT_PATH, getKnowledgeIndex, resetKnowledgeIndexCache } from './knowledgeIndex.ts'
export type { IndexedSource, KnowledgeIndex } from './knowledgeIndex.ts'
