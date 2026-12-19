import type {
  AssistantAskRequest,
  AssistantAskResponse,
  AssistantErrorPayload,
  AssistantIntent,
  AssistantLimits,
  AssistantNavigationOption,
  AssistantStatus,
} from './assistantTypes.ts'
import { ASSISTANT_INTENTS } from './assistantTypes.ts'
import { apiUrl } from './apiBase.ts'

/**
 * Клиент помощника dequantLabs. Никаких фиктивных ответов: если сервер
 * недоступен или помощник выключен, возвращаем null/ошибку, а интерфейс
 * продолжает работать в режиме обычного поиска.
 */

// Через PHP-прокси на хостинге один запрос идёт ~1 с (Funnel + TLS): 1.5 с
// не хватало на первый холодный ответ, и помощник ошибочно считался выключенным.
export const ASSISTANT_STATUS_TIMEOUT_MS = 5000
export const ASSISTANT_ASK_TIMEOUT_MS = 35_000

export class AssistantClientError extends Error {
  readonly code: string
  readonly status: number
  readonly retryAfter: number | null
  readonly scope: 'minute' | 'hour' | null

  constructor(code: string, status: number, message: string, retryAfter: number | null = null, scope: 'minute' | 'hour' | null = null) {
    super(message)
    this.name = 'AssistantClientError'
    this.code = code
    this.status = status
    this.retryAfter = retryAfter
    this.scope = scope
  }
}

export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const name = (error as { name?: unknown }).name
  return name === 'AbortError' || name === 'TimeoutError'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function parseLimits(value: unknown): AssistantLimits | null {
  if (!isRecord(value)) return null
  const { maxQuestionChars, rateLimitPerMinute, rateLimitPerHour } = value
  if (typeof maxQuestionChars !== 'number' || typeof rateLimitPerMinute !== 'number' || typeof rateLimitPerHour !== 'number') return null
  return { maxQuestionChars, rateLimitPerMinute, rateLimitPerHour }
}

/** Мягкая проверка ответа /api/assistant/status: при неожиданной форме считаем помощник недоступным. */
export function parseAssistantStatus(value: unknown): AssistantStatus | null {
  if (!isRecord(value)) return null
  const limits = parseLimits(value.limits)
  if (!limits || typeof value.enabled !== 'boolean') return null
  const provider = value.provider === 'stub' || value.provider === 'openai-compatible' ? value.provider : null
  const model = typeof value.model === 'string' ? value.model : null
  const reason = typeof value.reason === 'string' ? value.reason : null
  return {
    enabled: value.enabled,
    reason,
    provider: value.enabled ? provider : null,
    model: value.enabled ? model : null,
    testProvider: value.enabled ? value.testProvider === true && provider === 'stub' : false,
    limits,
  }
}

function parseNavigationOption(value: unknown): AssistantNavigationOption | null {
  if (!isRecord(value)) return null
  const { id, label, href, description } = value
  if (typeof id !== 'string' || !id || typeof label !== 'string' || !label || typeof description !== 'string') return null
  // Ссылки «Куда перейти» — только внутренние пути сайта (защита от редиректов).
  if (typeof href !== 'string' || !href.startsWith('/') || href.startsWith('//')) return null
  return { id, label, href, description }
}

/** Мягкая проверка ответа /api/assistant/ask; при неожиданной форме бросаем ошибку. */
export function parseAssistantAskResponse(value: unknown): AssistantAskResponse | null {
  if (!isRecord(value)) return null
  const { route, resolvedSources, search, answer, actions, limits, provider, testProvider, intent, navigation } = value
  if (typeof route !== 'string' || !Array.isArray(resolvedSources) || !isRecord(search) || !Array.isArray(actions)) return null
  const parsedLimits = parseLimits(limits)
  if (!parsedLimits) return null
  if (typeof value.query !== 'string' || typeof value.reason !== 'string' || typeof value.modelCalled !== 'boolean') return null
  if (provider !== 'stub' && provider !== 'openai-compatible') return null
  if (typeof intent !== 'string' || !ASSISTANT_INTENTS.includes(intent as AssistantIntent)) return null
  if (!Array.isArray(search.results) || !Array.isArray(search.notes) || !Array.isArray(search.suggestions) || !Array.isArray(search.activeFilters)) return null
  if (answer !== null && !isRecord(answer)) return null
  if (!Array.isArray(navigation)) return null
  const parsedNavigation: AssistantNavigationOption[] = []
  for (const item of navigation) {
    const option = parseNavigationOption(item)
    if (!option) return null
    parsedNavigation.push(option)
  }
  return {
    query: value.query,
    route: route as AssistantAskResponse['route'],
    intent: intent as AssistantIntent,
    reason: value.reason,
    modelCalled: value.modelCalled,
    provider,
    testProvider: testProvider === true && provider === 'stub',
    answer: answer as AssistantAskResponse['answer'],
    navigation: parsedNavigation,
    resolvedSources: resolvedSources as AssistantAskResponse['resolvedSources'],
    search: search as unknown as AssistantAskResponse['search'],
    actions: actions as AssistantAskResponse['actions'],
    limits: parsedLimits,
    latencyMs: typeof value.latencyMs === 'number' ? value.latencyMs : 0,
    promptChars: typeof value.promptChars === 'number' ? value.promptChars : 0,
    generatedAt: typeof value.generatedAt === 'string' ? value.generatedAt : '',
  }
}

/**
 * Проверяет /api/assistant/status с таймаутом. Никогда не бросает: null означает
 * «сервер недоступен или ответ неожиданный» → обычный поиск без помощника.
 */
export async function fetchAssistantStatus(options: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<AssistantStatus | null> {
  const timeoutMs = options.timeoutMs ?? ASSISTANT_STATUS_TIMEOUT_MS
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onAbort = () => controller.abort()
  options.signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const response = await fetch(apiUrl('/api/assistant/status'), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!response.ok) return null
    const data: unknown = await response.json()
    return parseAssistantStatus(data)
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * Отправляет содержательный вопрос помощнику. Бросает AssistantClientError с
 * кодом/статусом/retryAfter; при отмене вызывающим — AbortError.
 */
export async function askAssistant(request: AssistantAskRequest, options: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<AssistantAskResponse> {
  const timeoutMs = options.timeoutMs ?? ASSISTANT_ASK_TIMEOUT_MS
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onAbort = () => controller.abort()
  options.signal?.addEventListener('abort', onAbort, { once: true })
  try {
    let response: Response
    try {
      response = await fetch(apiUrl('/api/assistant/ask'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(request),
        signal: controller.signal,
      })
    } catch (error) {
      if (options.signal?.aborted) throw error
      if (controller.signal.aborted) {
        throw new AssistantClientError('timeout', 0, 'Помощник не ответил вовремя. Обычный поиск продолжает работать.')
      }
      throw new AssistantClientError('network_error', 0, 'Не удалось связаться с сервером помощника. Обычный поиск продолжает работать.')
    }
    const text = await response.text()
    let data: unknown = null
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = null
      }
    }
    if (!response.ok) {
      const error = (isRecord(data) && isRecord(data.error) ? data.error : {}) as Partial<AssistantErrorPayload['error']>
      throw new AssistantClientError(
        typeof error.code === 'string' ? error.code : 'http_error',
        response.status,
        typeof error.message === 'string' ? error.message : `Сервер помощника вернул ошибку ${response.status}.`,
        typeof error.retryAfter === 'number' ? error.retryAfter : null,
        error.scope === 'minute' || error.scope === 'hour' ? error.scope : null,
      )
    }
    const parsed = parseAssistantAskResponse(data)
    if (!parsed) throw new AssistantClientError('invalid_response', response.status, 'Сервер помощника вернул неожиданный ответ. Обычный поиск продолжает работать.')
    return parsed
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }
}
