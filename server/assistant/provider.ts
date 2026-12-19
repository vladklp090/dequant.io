import type { AssistantConfig } from '../config.ts'
import type { PromptFragment } from './prompt.ts'
import type { PromptNavigationItem } from './navigation.ts'
import { StubProvider } from './stub.ts'
import type { AssistantHistoryMessage, AssistantIntent, AssistantProviderKind } from '../../src/lib/assistantTypes.ts'

/**
 * Провайдер генерации. Реальный провайдер — HTTP-клиент к OpenAI-совместимому
 * /chat/completions (fetch, без SDK), с таймаутом и без доступа к сети/БД/секретам
 * из промпта. Stub — детерминированный локальный провайдер для тестов и
 * локального e2e; в production запрещён (config.assistant.stubAllowed).
 */

export interface ProviderRequest {
  system: string
  user: string
  question: string
  fragments: PromptFragment[]
  notes: string[]
  terms: string[]
  /** Тип запроса, определённый сервером (нужен stub и для подсказки модели). */
  intent: AssistantIntent
  /** Справочник «Куда перейти» (id/label/description, без href). */
  navigation: PromptNavigationItem[]
  /** История диалога (только контекст). */
  history: AssistantHistoryMessage[]
  /** Расхождение в данных для честного ответа (модель/stub не выбирают за пользователя). */
  conflict: {
    field: string
    entity: string
    values: { sourceId: string; value: string }[]
  } | null
}

export type ProviderFailureReason = 'provider_timeout' | 'provider_unavailable' | 'provider_http_error' | 'provider_bad_response'

export type ProviderOutcome =
  | { ok: true; content: string }
  | { ok: false; reason: ProviderFailureReason; detail: string }

export type ProviderResult = ProviderOutcome & { latencyMs: number }

export interface AssistantProvider {
  kind: AssistantProviderKind
  model: string
  complete(request: ProviderRequest): Promise<ProviderResult>
}

function contentToText(content: unknown): string | null {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    const parts = content
      .map(part => (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : ''))
      .filter(Boolean)
    return parts.length ? parts.join('') : null
  }
  return null
}

interface OpenAiProviderOptions {
  baseUrl: string
  apiKey: string
  model: string
  timeoutMs: number
  maxOutputTokens: number
  reasoningEffort?: string
}

/** Клиент OpenAI-совместимого /chat/completions. */
export class OpenAiCompatibleProvider implements AssistantProvider {
  readonly kind = 'openai-compatible' as const
  readonly model: string
  private readonly baseUrl: string
  private readonly apiKey: string
  private readonly timeoutMs: number
  private readonly maxOutputTokens: number
  private readonly reasoningEffort: string

  constructor(options: OpenAiProviderOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '')
    this.apiKey = options.apiKey
    this.model = options.model
    this.timeoutMs = options.timeoutMs
    this.maxOutputTokens = options.maxOutputTokens
    this.reasoningEffort = options.reasoningEffort ?? ''
  }

  private async requestOnce(request: ProviderRequest, useResponseFormat: boolean): Promise<{ status: number; body: string; aborted: boolean }> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), Math.max(1, this.timeoutMs))
    try {
      const payload = {
        model: this.model,
        messages: [
          { role: 'system', content: request.system },
          { role: 'user', content: request.user },
        ],
        temperature: 0.2,
        max_tokens: this.maxOutputTokens,
        ...(this.reasoningEffort ? { reasoning_effort: this.reasoningEffort } : {}),
        ...(useResponseFormat ? { response_format: { type: 'json_object' } } : {}),
      }
      const response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
      const body = await response.text()
      return { status: response.status, body, aborted: false }
    } catch {
      return { status: 0, body: '', aborted: controller.signal.aborted }
    } finally {
      clearTimeout(timer)
    }
  }

  async complete(request: ProviderRequest): Promise<ProviderResult> {
    const started = Date.now()
    const finish = (result: ProviderOutcome): ProviderResult => ({ ...result, latencyMs: Date.now() - started })

    let attempt = await this.requestOnce(request, true)
    // Некоторые OpenAI-совместимые серверы не понимают response_format: один
    // повтор без него, только если ошибка явно об этом.
    if (attempt.status === 400 || attempt.status === 422) {
      if (/response_format|json_object|json schema/i.test(attempt.body)) {
        attempt = await this.requestOnce(request, false)
      }
    }
    if (attempt.aborted) return finish({ ok: false, reason: 'provider_timeout', detail: `таймаут ${this.timeoutMs} мс` })
    if (attempt.status === 0) return finish({ ok: false, reason: 'provider_unavailable', detail: 'сервис модели недоступен' })
    if (attempt.status < 200 || attempt.status >= 300) {
      return finish({ ok: false, reason: 'provider_http_error', detail: `HTTP ${attempt.status}` })
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(attempt.body)
    } catch {
      return finish({ ok: false, reason: 'provider_bad_response', detail: 'ответ сервера модели не является JSON' })
    }
    const choice = (parsed as { choices?: unknown })?.choices
    if (!Array.isArray(choice) || !choice.length) {
      return finish({ ok: false, reason: 'provider_bad_response', detail: 'в ответе сервера модели нет choices' })
    }
    const message = (choice[0] as { message?: { content?: unknown } })?.message
    const content = contentToText(message?.content)
    if (!content || !content.trim()) {
      return finish({ ok: false, reason: 'provider_bad_response', detail: 'пустой content от сервера модели' })
    }
    return finish({ ok: true, content })
  }
}

/** Создаёт провайдера по конфигурации. Stub допустим только когда это разрешено. */
export function createProvider(config: AssistantConfig): AssistantProvider {
  if (config.provider === 'stub') {
    if (!config.stubAllowed) throw new Error('Тестовый провайдер запрещён в production')
    return new StubProvider()
  }
  return new OpenAiCompatibleProvider({
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    model: config.model,
    timeoutMs: config.timeoutMs,
    maxOutputTokens: config.maxOutputTokens,
    reasoningEffort: config.reasoningEffort,
  })
}
