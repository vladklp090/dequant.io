import type { ServerConfig } from '../config.ts'
import { runSearch } from '../../src/lib/search.ts'
import {
  ASSISTANT_HISTORY_MAX_CONTENT_CHARS,
  ASSISTANT_HISTORY_MAX_MESSAGES,
  ASSISTANT_HISTORY_MAX_TOTAL_CHARS,
  SEARCH_FILTER_KEYS,
  hasDomainSignal,
  isMemoryQuestion,
  isSubstantiveQuestion,
  type AssistantAction,
  type AssistantAnswer,
  type AssistantAskResponse,
  type AssistantFallbackReason,
  type AssistantFilterChip,
  type AssistantHistoryMessage,
  type AssistantLimits,
  type AssistantRoute,
  type AssistantSearchBlock,
  type AssistantStatus,
  type ResolvedSource,
  type SearchFilterKey,
} from '../../src/lib/assistantTypes.ts'
import { getKnowledgeIndex, resolveSearchResult, toResolvedSource, type IndexedSource, type KnowledgeIndex } from './knowledgeIndex.ts'
import { allowedDomainSources, allowedNumberSources, buildPrompt } from './prompt.ts'
import { createProvider, type AssistantProvider } from './provider.ts'
import { MAX_FRAGMENTS, MAX_SEARCH_RESULTS, detectConflicts, effectiveFilters, relevantSearchNote, retrieveSources, wantsModelPicks } from './retrieval.ts'
import { collectAllowedDomains, collectAllowedNumbers, extractJson, validateAssistantAnswer } from './validation.ts'
import { limitWords, lowerFirst } from './text.ts'

/**
 * Сервис помощника: программные решения (обычный поиск, пустая выдача, память,
 * противоречия, строгие условия), вызов провайдера, строгая проверка ответа и
 * fallback на исходную выдачу поиска.
 */

export interface AssistantServiceOptions {
  /** Готовый индекс (тесты/eval); по умолчанию строится из публичных данных сайта. */
  index?: KnowledgeIndex
  /** Путь к онлайн-снимку (тесты). */
  snapshotPath?: string
  /** Готовый провайдер (тесты); по умолчанию создаётся по config.assistant. */
  provider?: AssistantProvider
  now?: () => number
}

export type AssistantServiceResult =
  | { ok: true; status: 200; body: AssistantAskResponse }
  | { ok: false; status: number; code: string; message: string; extra: Record<string, unknown>; headers: Record<string, string> }

export interface AssistantLimitsConfig {
  maxQuestionChars: number
  rateLimitPerMinute: number
  rateLimitPerHour: number
}

function validBaseUrl(value: string): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.toString()
  } catch {
    return null
  }
}

function limitsOf(config: ServerConfig['assistant']): AssistantLimits {
  return {
    maxQuestionChars: config.maxQuestionChars,
    rateLimitPerMinute: config.rateLimitPerMinute,
    rateLimitPerHour: config.rateLimitPerHour,
  }
}

/** Статус помощника по конфигурации. Никаких сетевых вызовов и утечки секретов. */
export function assistantStatus(config: ServerConfig['assistant']): AssistantStatus {
  const limits = limitsOf(config)
  if (!config.enabled) {
    return {
      enabled: false,
      reason: 'Генерация выключена: задайте ASSISTANT_ENABLED=1 после настройки провайдера (ASSISTANT_BASE_URL и модель).',
      provider: null,
      model: null,
      testProvider: false,
      limits,
    }
  }
  if (config.provider === 'stub') {
    if (!config.stubAllowed) {
      return {
        enabled: false,
        reason: 'Тестовый провайдер запрещён в production: настройте ASSISTANT_PROVIDER=openai-compatible и ASSISTANT_BASE_URL.',
        provider: null,
        model: null,
        testProvider: false,
        limits,
      }
    }
    return { enabled: true, reason: null, provider: 'stub', model: config.model, testProvider: true, limits }
  }
  if (!validBaseUrl(config.baseUrl)) {
    return {
      enabled: false,
      reason: 'Не задан или некорректен ASSISTANT_BASE_URL: укажите http(s)-адрес OpenAI-совместимого сервера.',
      provider: null,
      model: null,
      testProvider: false,
      limits,
    }
  }
  return { enabled: true, reason: null, provider: 'openai-compatible', model: config.model, testProvider: false, limits }
}

export class RateLimiter {
  private readonly hits = new Map<string, number[]>()
  private readonly perMinute: number
  private readonly perHour: number

  constructor(perMinute: number, perHour: number) {
    this.perMinute = Math.max(1, perMinute)
    this.perHour = Math.max(1, perHour)
  }

  private prune(hourAgo: number): void {
    for (const [ip, list] of this.hits) {
      if (!list.some(timestamp => timestamp > hourAgo)) this.hits.delete(ip)
    }
  }

  /**
   * Проверяет и сразу учитывает попытку генерации. Возвращает отказ с
   * retryAfter (секунды) и scope, если превышен лимит минуты или часа.
   */
  consume(ip: string, now = Date.now()): { allowed: true } | { allowed: false; retryAfter: number; scope: 'minute' | 'hour' } {
    const hourAgo = now - 3_600_000
    if (this.hits.size > 2000) this.prune(hourAgo)
    const list = (this.hits.get(ip) ?? []).filter(timestamp => timestamp > hourAgo)
    const lastMinute = list.filter(timestamp => timestamp > now - 60_000)
    if (lastMinute.length >= this.perMinute) {
      const retryAfter = Math.max(1, Math.ceil((lastMinute[0] + 60_000 - now) / 1000))
      return { allowed: false, retryAfter, scope: 'minute' }
    }
    if (list.length >= this.perHour) {
      const retryAfter = Math.max(1, Math.ceil((list[0] + 3_600_000 - now) / 1000))
      return { allowed: false, retryAfter, scope: 'hour' }
    }
    list.push(now)
    this.hits.set(ip, list)
    return { allowed: true }
  }

  reset(): void {
    this.hits.clear()
  }
}

const FAILURE_MESSAGES: Record<AssistantFallbackReason, string> = {
  no_results: 'по запросу и условиям ничего не найдено',
  no_strict_model_candidates: 'среди подтверждённых материалов нет подходящих моделей',
  memory_calculation: 'расчёт памяти выполняет локальный калькулятор',
  conflicting_data: 'материалы сайта расходятся в одном и том же факте',
  provider_timeout: 'модель не ответила вовремя',
  provider_unavailable: 'сервис модели недоступен',
  provider_http_error: 'сервис модели вернул ошибку',
  provider_bad_response: 'сервис модели вернул некорректный ответ',
  invalid_json: 'ответ модели не является корректным JSON',
  invalid_response: 'ответ модели не прошёл проверку схемы и источников',
  unverified_claim: 'в ответе модели есть неподтверждённые числа или ссылки',
}

const CALCULATOR_ACTION: AssistantAction = { label: 'Открыть локальный калькулятор', href: '/calculator' }

function dedupe(items: string[]): string[] {
  return [...new Set(items.map(item => item.trim()).filter(Boolean))]
}

/**
 * Строгая проверка истории чата. Принимаем только массив объектов
 * {role: 'user' | 'assistant', content: string} в пределах лимитов; любое
 * отклонение — 400 invalid_history (история не должна влиять на выбор маршрута
 * или попадать в промпт частично).
 */
function parseHistory(raw: unknown): { ok: true; history: AssistantHistoryMessage[] } | { ok: false; message: string } {
  if (raw === undefined || raw === null) return { ok: true, history: [] }
  if (!Array.isArray(raw)) return { ok: false, message: 'Поле history должно быть массивом сообщений {role, content}' }
  if (raw.length > ASSISTANT_HISTORY_MAX_MESSAGES) {
    return { ok: false, message: `В истории не больше ${ASSISTANT_HISTORY_MAX_MESSAGES} сообщений (сейчас ${raw.length})` }
  }
  const history: AssistantHistoryMessage[] = []
  let total = 0
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index]
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, message: `Сообщение истории №${index + 1} должно быть объектом {role, content}` }
    }
    const record = item as Record<string, unknown>
    const extraKeys = Object.keys(record).filter(key => key !== 'role' && key !== 'content')
    if (extraKeys.length) return { ok: false, message: `В сообщении истории №${index + 1} лишние поля: ${extraKeys.join(', ')}` }
    if (record.role !== 'user' && record.role !== 'assistant') {
      return { ok: false, message: `Поле role в сообщении истории №${index + 1} должно быть 'user' или 'assistant'` }
    }
    if (typeof record.content !== 'string') return { ok: false, message: `Поле content в сообщении истории №${index + 1} должно быть строкой` }
    const content = record.content.trim()
    if (!content) return { ok: false, message: `Пустое сообщение истории №${index + 1}` }
    if (content.length > ASSISTANT_HISTORY_MAX_CONTENT_CHARS) {
      return { ok: false, message: `Сообщение истории №${index + 1} длиннее ${ASSISTANT_HISTORY_MAX_CONTENT_CHARS} символов` }
    }
    total += content.length
    if (total > ASSISTANT_HISTORY_MAX_TOTAL_CHARS) {
      return { ok: false, message: `История длиннее ${ASSISTANT_HISTORY_MAX_TOTAL_CHARS} символов` }
    }
    history.push({ role: record.role, content })
  }
  return { ok: true, history }
}

function searchBlock(outcome: ReturnType<typeof runSearch>): AssistantSearchBlock {
  const activeFilters: AssistantFilterChip[] = outcome.activeFilters.map(chip => ({
    id: chip.id as SearchFilterKey,
    label: chip.label,
  }))
  return {
    activeFilters,
    results: outcome.results.slice(0, MAX_SEARCH_RESULTS).map(result => ({ ...result })),
    total: outcome.results.length,
    notes: [...outcome.notes],
    suggestions: [...outcome.suggestions],
  }
}

function resolveOutcomeSources(outcome: ReturnType<typeof runSearch>, index: KnowledgeIndex, limit = MAX_FRAGMENTS): ResolvedSource[] {
  const sources: IndexedSource[] = []
  for (const result of outcome.results) {
    const source = resolveSearchResult(result, index)
    if (!source) continue
    if (sources.some(item => item.id === source.id)) continue
    sources.push(source)
    if (sources.length >= limit) break
  }
  return sources.map(toResolvedSource)
}

export class AssistantService {
  readonly status: AssistantStatus
  private readonly config: ServerConfig
  private readonly options: AssistantServiceOptions
  private readonly limiter: RateLimiter
  private provider: AssistantProvider | null

  constructor(config: ServerConfig, options: AssistantServiceOptions = {}) {
    this.config = config
    this.options = options
    this.status = assistantStatus(config.assistant)
    this.limiter = new RateLimiter(config.assistant.rateLimitPerMinute, config.assistant.rateLimitPerHour)
    this.provider = options.provider ?? null
  }

  private now(): number {
    return this.options.now ? this.options.now() : Date.now()
  }

  /** Копия статуса для GET /api/assistant/status. */
  getStatus(): AssistantStatus {
    return { ...this.status, limits: { ...this.status.limits } }
  }

  private getIndex(): KnowledgeIndex {
    if (this.options.index) return this.options.index
    return getKnowledgeIndex({ snapshotPath: this.options.snapshotPath })
  }

  private getProvider(): AssistantProvider {
    if (this.provider) return this.provider
    this.provider = createProvider(this.config.assistant)
    return this.provider
  }

  private error(status: number, code: string, message: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}): AssistantServiceResult {
    return { ok: false, status, code, message, extra, headers }
  }

  /**
   * Обрабатывает запрос. Валидация длины/пустоты вопроса выполняется всегда
   * (400), затем проверяется включённость (503), затем маршрут.
   */
  async ask(rawBody: unknown, ip: string): Promise<AssistantServiceResult> {
    const config = this.config.assistant
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return this.error(400, 'invalid_request', 'Тело запроса должно быть JSON-объектом с полем query')
    }
    const body = rawBody as Record<string, unknown>

    if (typeof body.query !== 'string') return this.error(400, 'invalid_query', 'Поле query должно быть строкой')
    const query = body.query.trim()
    if (!query) return this.error(400, 'invalid_query', 'Введите вопрос или запрос')
    if (query.length > config.maxQuestionChars) {
      return this.error(
        400,
        'question_too_long',
        `Вопрос длиннее ${config.maxQuestionChars} символов (сейчас ${query.length})`,
        { maxQuestionChars: config.maxQuestionChars, length: query.length },
      )
    }

    let ignored: SearchFilterKey[] = []
    if (body.ignored !== undefined && body.ignored !== null) {
      if (!Array.isArray(body.ignored) || body.ignored.some(item => typeof item !== 'string' || !SEARCH_FILTER_KEYS.includes(item as SearchFilterKey))) {
        return this.error(400, 'invalid_ignored', 'Поле ignored должно быть массивом допустимых условий поиска')
      }
      ignored = [...new Set(body.ignored as SearchFilterKey[])]
    }

    const parsedHistory = parseHistory(body.history)
    if (!parsedHistory.ok) return this.error(400, 'invalid_history', parsedHistory.message)
    const history = parsedHistory.history

    if (!this.status.enabled) {
      return this.error(503, 'assistant_disabled', this.status.reason ?? 'Помощник выключен', { reason: this.status.reason })
    }

    const started = this.now()
    const index = this.getIndex()
    const outcome = runSearch(query, { snapshot: index.snapshot, ignored })
    // Строгие условия (задача, бесплатность, локальный запуск, VRAM) берём
    // только из текущего вопроса; история на них не влияет. А вот для
    // понимания контекста (какие модели обсуждали, просьба сравнить/уточнить)
    // используем последние реплики пользователя: это расширяет только
    // текстовый поиск фрагментов, не ослабляя фильтры и не добавляя источников.
    const priorUserText = history.filter(message => message.role === 'user').map(message => message.content).join(' ').trim()
    const intentQuery = priorUserText ? `${priorUserText} ${query}`.trim() : query
    // В чате любая осмысленная реплика — продолжение диалога: короткое «а дешевле?»
    // или «сравни их» тоже уходит помощнику, даже если в нём нет вопросительного слова.
    const substantive = isSubstantiveQuestion(query) || (history.length > 0 && query.length >= 2)
    const filters = effectiveFilters(query, ignored)
    const search = searchBlock(outcome)
    const limits = this.status.limits
    const providerKind = this.status.provider ?? 'openai-compatible'
    const testProvider = this.status.testProvider

    const finish = (input: {
      route: AssistantRoute
      reason: string
      modelCalled: boolean
      answer: AssistantAnswer | null
      resolvedSources: ResolvedSource[]
      actions?: AssistantAction[]
      promptChars: number
    }): AssistantServiceResult => ({
      ok: true,
      status: 200,
      body: {
        query,
        route: input.route,
        reason: input.reason,
        modelCalled: input.modelCalled,
        provider: providerKind,
        testProvider,
        answer: input.answer,
        resolvedSources: input.resolvedSources,
        search,
        actions: input.actions ?? [],
        limits,
        latencyMs: Math.max(0, this.now() - started),
        promptChars: input.promptChars,
        generatedAt: new Date(this.now()).toISOString(),
      },
    })

    // 1. Обычный поиск: название модели/статьи, простые фильтры, список условий.
    if (!substantive) {
      return finish({
        route: 'ordinary',
        reason: 'Запрос обработан обычным поиском: название, статья или простые условия — генерация не требуется.',
        modelCalled: false,
        answer: null,
        resolvedSources: resolveOutcomeSources(outcome, index),
        promptChars: 0,
      })
    }

    // 2. Вопрос о памяти/запуске: расчёты — не модели, направляем в калькулятор.
    if (isMemoryQuestion(query, filters)) {
      const resolvedSources = resolveOutcomeSources(outcome, index)
      const rawNote = relevantSearchNote(outcome.notes, filters, query)
      const note = rawNote && /недостаточно данных|памят|vram|видеопамят/i.test(rawNote) ? rawNote : null
      const summary = limitWords(
        `${note ?? 'Недостаточно данных: расчёт памяти и запуска зависит от варианта модели, квантования, контекста и оборудования.'} Расчёт памяти выполняет локальный калькулятор, а не помощник: одного объёма памяти недостаточно.`,
        100,
      )
      const clarification = filters.vram
        ? 'Укажите задачу, точный вариант модели, квантование и контекст: подбор по одному объёму VRAM не выполняется.'
        : 'Укажите точный вариант модели, квантование, контекст и оборудование: без них расчёт памяти невозможен.'
      const suggestions = dedupe([
        ...outcome.suggestions,
        ...(filters.vram ? [] : ['Для расчёта памяти откройте локальный калькулятор: он покажет распределение памяти или «Недостаточно данных».']),
      ])
      search.suggestions = suggestions
      return finish({
        route: 'memory',
        reason: 'Вопрос о памяти и запуске: модель не вызывается; расчёт выполняет локальный калькулятор dequantLabs.',
        modelCalled: false,
        answer: {
          status: 'insufficient_data',
          summary,
          recommendations: [],
          sourceIds: resolvedSources.map(source => source.id),
          clarification,
          fallback: true,
          fallbackReason: 'memory_calculation',
        },
        resolvedSources,
        actions: [CALCULATOR_ACTION],
        promptChars: 0,
      })
    }

    // 3. Строгий отбор фрагментов (до 5) с учётом условий.
    const retrieval = retrieveSources({ index, query: intentQuery, filters, outcome })
    const fragments = retrieval.fragments
    const modelCandidates = retrieval.modelPool

    // 3a. Просят подобрать/сравнить модели, но подтверждённых моделей нет
    // (при этом найденные материалы объясняют, какие условия снять).
    if (wantsModelPicks(intentQuery) && modelCandidates.length === 0 && fragments.length > 0) {
      const resolvedSources = fragments.map(toResolvedSource)
      const labels = outcome.activeFilters.map(chip => `«${chip.label}»`).join(', ')
      const note = relevantSearchNote(outcome.notes, filters, query)
      let summary = `Недостаточно данных: среди подтверждённых материалов сайта нет моделей, удовлетворяющих условиям${labels ? ` (${labels})` : ''}.`
      if (note) summary += ` ${note}`
      summary = limitWords(summary, 100)
      const clarification = filters.russian
        ? 'Снимите условие «Русский язык» или проверьте поддержку языка в документации конкретной модели.'
        : filters.diarization
          ? 'Снимите условие «Разделение говорящих» или проверьте pipeline в карточке модели на Hugging Face.'
          : 'Снимите часть условий или уточните задачу: помощник не подбирает модели без подтверждения в данных сайта.'
      const suggestions = dedupe([...outcome.suggestions, ...retrieval.strictSuggestions])
      search.suggestions = suggestions.length ? suggestions : ['Снимите часть условий или уточните задачу.']
      return finish({
        route: 'empty',
        reason: 'Строгие условия отсекли все подтверждённые модели; модель не вызывалась, показаны найденные материалы и подсказки.',
        modelCalled: false,
        answer: {
          status: 'insufficient_data',
          summary,
          recommendations: [],
          sourceIds: resolvedSources.map(source => source.id),
          clarification,
          fallback: true,
          fallbackReason: 'no_strict_model_candidates',
        },
        resolvedSources,
        promptChars: 0,
      })
    }

    // 3b. Нет ни одного фрагмента: без вызова модели объясняем, что не найдено.
    if (fragments.length === 0) {
      const offTopic = !hasDomainSignal(intentQuery)
      if (offTopic) {
        search.suggestions = ['Спросите о моделях, задачах или локальном запуске ИИ — например, о подборе модели для кода.']
        return finish({
          route: 'empty',
          reason: 'Запрос вне тематики dequantLabs; модель не вызывалась.',
          modelCalled: false,
          answer: {
            status: 'out_of_scope',
            summary: 'Я помогаю только с выбором, сравнением и локальным запуском ИИ на dequantLabs. Запрос не относится к моделям, задачам или запуску ИИ.',
            recommendations: [],
            sourceIds: [],
            clarification: null,
            fallback: true,
            fallbackReason: 'no_results',
          },
          resolvedSources: [],
          promptChars: 0,
        })
      }
      const resolvedSources = resolveOutcomeSources(outcome, index)
      const note = relevantSearchNote(outcome.notes, filters, query)
      const summary = note
        ? limitWords(`Недостаточно данных: ${lowerFirst(note)}`, 100)
        : 'Недостаточно данных: по запросу и условиям ничего не найдено.'
      const suggestions = dedupe([...outcome.suggestions, ...retrieval.strictSuggestions])
      search.suggestions = suggestions.length ? suggestions : ['Уточните задачу или снимите часть условий.']
      const actions = /памят|vram|видеопамят|калькулятор/i.test(`${query} ${outcome.notes.join(' ')}`) ? [CALCULATOR_ACTION] : []
      return finish({
        route: 'empty',
        reason: 'По запросу и строгим условиям не найдено материалов; модель не вызывалась.',
        modelCalled: false,
        answer: {
          status: 'insufficient_data',
          summary,
          recommendations: [],
          sourceIds: resolvedSources.map(source => source.id),
          clarification: search.suggestions[0] ?? 'Уточните задачу или снимите часть условий.',
          fallback: true,
          fallbackReason: 'no_results',
        },
        resolvedSources,
        actions,
        promptChars: 0,
      })
    }

    // 4. Противоречивые данные: не выбираем за пользователя и не зовём модель.
    const conflicts = detectConflicts(fragments)
    if (conflicts.length > 0) {
      const conflictIds = new Set(conflicts.flatMap(conflict => conflict.values.map(value => value.sourceId)))
      const conflictSources = fragments.filter(source => conflictIds.has(source.id)).map(toResolvedSource)
      const first = conflicts[0]
      const values = first.values.slice(0, 3).map(value => `«${limitWords(value.value, 12)}»`).join(' и ')
      const summary = limitWords(
        `Недостаточно данных: материалы сайта расходятся в поле «${first.field}» для «${first.entity}»: ${values}. Проверьте первоисточник в карточке, прежде чем выбирать.`,
        100,
      )
      search.suggestions = ['Проверьте первоисточники в карточках моделей: данные сайта расходятся.']
      return finish({
        route: 'conflict',
        reason: 'В найденных материалах есть противоречия; модель не вызывалась, показаны расходящиеся источники.',
        modelCalled: false,
        answer: {
          status: 'insufficient_data',
          summary,
          recommendations: [],
          sourceIds: conflictSources.map(source => source.id),
          clarification: 'Уточните, какому источнику доверять, или проверьте первоисточник в карточке модели.',
          fallback: true,
          fallbackReason: 'conflicting_data',
        },
        resolvedSources: conflictSources,
        promptChars: 0,
      })
    }

    // 5. Генерация: лимит частоты, промпт, провайдер, строгая проверка, fallback.
    const limit = this.limiter.consume(ip, started)
    if (!limit.allowed) {
      return this.error(
        429,
        'rate_limited',
        `Слишком много запросов к помощнику. Повторите через ${limit.retryAfter} с.`,
        { retryAfter: limit.retryAfter, scope: limit.scope },
        { 'Retry-After': String(limit.retryAfter) },
      )
    }

    const prompt = buildPrompt({ question: query, sources: fragments, terms: retrieval.terms, notes: outcome.notes, history })

    const fallback = (fallbackReason: AssistantFallbackReason): AssistantServiceResult => {
      const outcomeSources = resolveOutcomeSources(outcome, index)
      const resolvedSources = outcomeSources.length ? outcomeSources : fragments.map(toResolvedSource)
      const message = FAILURE_MESSAGES[fallbackReason]
      const summary = `Помощник не смог дать проверенный ответ: ${message}. Ниже — исходная выдача поиска; условия поиска не ослаблены.`
      return finish({
        route: 'fallback',
        reason: `Модель вызывалась, но ответ отклонён (${fallbackReason}); показана исходная выдача поиска.`,
        modelCalled: true,
        answer: {
          status: 'fallback',
          summary,
          recommendations: [],
          sourceIds: resolvedSources.map(source => source.id),
          clarification: null,
          fallback: true,
          fallbackReason,
        },
        resolvedSources,
        promptChars: prompt.promptChars,
      })
    }

    let provider: AssistantProvider
    try {
      provider = this.getProvider()
    } catch {
      return fallback('provider_unavailable')
    }

    let providerResult
    try {
      providerResult = await provider.complete({
        system: prompt.system,
        user: prompt.user,
        question: query,
        fragments: prompt.fragments,
        notes: outcome.notes,
        terms: retrieval.terms,
      })
    } catch {
      return fallback('provider_unavailable')
    }
    if (!providerResult.ok) return fallback(providerResult.reason)

    const extracted = extractJson(providerResult.content)
    if (!extracted.ok) return fallback('invalid_json')

    const context = {
      fragmentIds: new Set(prompt.fragments.map(fragment => fragment.id)),
      fragmentKinds: new Map(prompt.fragments.map(fragment => [fragment.id, fragment.kind] as const)),
      allowedNumbers: collectAllowedNumbers([allowedNumberSources(prompt, query, outcome.notes)]),
      allowedDomains: collectAllowedDomains([allowedDomainSources(prompt)]),
    }
    const validated = validateAssistantAnswer(extracted.value, context)
    if (!validated.ok) return fallback(validated.reason)

    return finish({
      route: 'generated',
      reason: 'Ответ сгенерирован моделью по найденным фрагментам и прошёл проверку (схема, источники, числа, ссылки).',
      modelCalled: true,
      answer: {
        status: validated.answer.status,
        summary: validated.answer.summary,
        recommendations: validated.answer.recommendations,
        sourceIds: validated.answer.sourceIds,
        clarification: validated.answer.clarification,
        fallback: false,
        fallbackReason: null,
      },
      resolvedSources: fragments.map(toResolvedSource),
      promptChars: prompt.promptChars,
    })
  }
}

export function createAssistantService(config: ServerConfig, options: AssistantServiceOptions = {}): AssistantService {
  return new AssistantService(config, options)
}
