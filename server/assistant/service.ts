import type { ServerConfig } from '../config.ts'
import { runSearch } from '../../src/lib/search.ts'
import {
  ASSISTANT_HISTORY_MAX_CONTENT_CHARS,
  ASSISTANT_HISTORY_MAX_MESSAGES,
  ASSISTANT_HISTORY_MAX_TOTAL_CHARS,
  SEARCH_FILTER_KEYS,
  hasDomainSignal,
  isGreeting,
  isMemoryQuestion,
  isSmallTalk,
  isSubstantiveQuestion,
  type AssistantAction,
  type AssistantAnswer,
  type AssistantAskResponse,
  type AssistantFallbackReason,
  type AssistantFilterChip,
  type AssistantHistoryMessage,
  type AssistantIntent,
  type AssistantLimits,
  type AssistantRoute,
  type AssistantSearchBlock,
  type AssistantStatus,
  type ResolvedSource,
  type SearchFilterKey,
} from '../../src/lib/assistantTypes.ts'
import { getKnowledgeIndex, resolveSearchResult, toResolvedSource, type IndexedSource, type KnowledgeIndex } from './knowledgeIndex.ts'
import { buildNavigationCatalog, resolveNavigation, toPromptNavigation, type NavigationCandidate } from './navigation.ts'
import { allowedDomainSources, allowedNumberSources, buildPrompt } from './prompt.ts'
import { createProvider, type AssistantProvider } from './provider.ts'
import { MAX_FRAGMENTS, MAX_SEARCH_RESULTS, detectConflicts, effectiveFilters, retrieveSources, wantsModelPicks, type RetrievalResult, type SourceConflict } from './retrieval.ts'
import { collectAllowedDomains, collectAllowedNumbers, extractJson, validateAssistantAnswer } from './validation.ts'
import { limitWords, matchesAny, namedQueryTokens } from './text.ts'

/**
 * Сервис помощника.
 *
 * При включённом помощнике ЛЮБОЙ непустой запрос уходит в LLM: приветствие,
 * бессмыслица, посторонний запрос, название модели, вопрос о памяти,
 * противоречивые данные, пустая выдача, follow-up. Сервер лишь:
 *  - собирает лучшие доступные фрагменты (или пустой набор) и справочник
 *    «Куда перейти» (разделы сайта + подходящие карточки);
 *  - определяет тип запроса (intent) как подсказку модели и для вариантов по
 *    умолчанию;
 *  - вызывает провайдера, строго проверяет ответ и резолвит navigationIds в
 *    безопасные внутренние ссылки;
 *  - при сбое провайдера/проверки отдаёт дружелюбный fallback («Не получилось
 *    получить ответ ИИ…») с вариантами перехода, а не «ошибку».
 * Без модели остаются только инфраструктурные отказы: 400 (пустой/невалидный
 * запрос), 429 (лимит), 503 (помощник выключен).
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
  provider_timeout: 'сервис ИИ не ответил вовремя',
  provider_unavailable: 'сервис ИИ сейчас недоступен',
  provider_http_error: 'сервис ИИ временно не смог ответить',
  provider_bad_response: 'сервис ИИ вернул неожиданный ответ',
  invalid_json: 'не удалось собрать ответ по материалам сайта',
  invalid_response: 'не удалось собрать ответ по материалам сайта',
  unverified_claim: 'в ответе нашлись неподтверждённые данные',
}

const CALCULATOR_ACTION: AssistantAction = { label: 'Открыть локальный калькулятор', href: '/calculator' }

/** Типы, для которых материалы сайта не передаются модели (ответ без фактов). */
function isTalkIntent(intent: AssistantIntent): boolean {
  return intent === 'greeting' || intent === 'small_talk' || intent === 'nonsense' || intent === 'off_topic'
}

/**
 * Тип запроса. Определяется по текущему вопросу и контексту истории:
 * приветствие/small talk → память/VRAM → модель (подбор, сравнение, названная
 * модель, follow-up по моделям) → посторонний/непонятный → обычный вопрос.
 */
function detectIntent(input: {
  query: string
  intentQuery: string
  filters: ReturnType<typeof effectiveFilters>
  history: AssistantHistoryMessage[]
  retrieval: RetrievalResult
}): AssistantIntent {
  const { query, intentQuery, filters, history, retrieval } = input
  if (isGreeting(query)) return 'greeting'
  if (isSmallTalk(query)) return 'small_talk'
  if (isMemoryQuestion(query, filters)) return 'memory'
  const named = namedQueryTokens(query)
  const namedModels = named.length ? retrieval.modelPool.filter(source => matchesAny(source.titleStems, named).length > 0) : []
  if (wantsModelPicks(intentQuery) || namedModels.length > 0) return 'model'
  if (history.length > 0 && retrieval.modelPool.length > 0) return 'model'
  if (!hasDomainSignal(query)) {
    if (isSubstantiveQuestion(query)) return 'off_topic'
    if (history.length > 0) return 'general'
    return 'nonsense'
  }
  return 'general'
}

/** Подходящие карточки из выдачи для справочника «Куда перейти». */
function collectNavigationSources(input: {
  intent: AssistantIntent
  fragments: IndexedSource[]
  retrieval: RetrievalResult
  outcome: ReturnType<typeof runSearch>
  index: KnowledgeIndex
}): IndexedSource[] {
  const { intent, fragments, retrieval, outcome, index } = input
  if (isTalkIntent(intent)) return []
  const sources: IndexedSource[] = []
  const add = (source: IndexedSource | null | undefined) => {
    if (!source || sources.some(item => item.id === source.id)) return
    sources.push(source)
  }
  for (const source of fragments) add(source)
  if (intent !== 'memory') for (const source of retrieval.modelPool.slice(0, 4)) add(source)
  for (const source of retrieval.docPool.slice(0, 3)) add(source)
  for (const result of outcome.results.slice(0, 5)) add(resolveSearchResult(result, index))
  return sources.slice(0, 14)
}

/** Примечание о расхождении данных — чтобы модель честно сказала о нём. */
function conflictNote(conflict: SourceConflict | null): string | null {
  if (!conflict) return null
  const values = conflict.values.slice(0, 3).map(value => `«${limitWords(value.value, 12)}»`).join(' и ')
  return `Расхождение в материалах сайта: поле «${conflict.field}» для «${conflict.entity}»: ${values}.`
}

/**
 * Лучшие доступные фрагменты для промпта (до 5).
 *
 * Раньше строгие условия («русский язык», «диаризация», «бесплатно») отсекали
 * все модели, и модель вообще не вызывалась. Теперь ИИ отвечает всегда, а
 * строгие условия превращаются в оговорки: если обычный поиск нашёл подходящие
 * по теме модели (например, ASR-модели для расшифровки встреч или
 * speaker-diarization), они передаются модели как кандидаты вместе с
 * примечаниями «язык/цена/диаризация не подтверждены». Модель не должна
 * выдавать их за подтверждённые — за это отвечают промпт и строгая проверка.
 */
function selectPromptFragments(input: {
  index: KnowledgeIndex
  outcome: ReturnType<typeof runSearch>
  retrieval: RetrievalResult
  filters: ReturnType<typeof effectiveFilters>
  intent: AssistantIntent
  intentQuery: string
}): IndexedSource[] {
  const { index, outcome, retrieval, filters, intent, intentQuery } = input
  const selected: IndexedSource[] = []
  const add = (source: IndexedSource | null | undefined) => {
    if (!source || selected.length >= MAX_FRAGMENTS || selected.some(item => item.id === source.id)) return
    selected.push(source)
  }
  const isModelSource = (source: IndexedSource) => source.kind === 'model' || source.kind === 'online'
  const modelsInSelected = () => selected.filter(isModelSource).length

  if (intent === 'memory') {
    for (const source of retrieval.fragments) add(source)
    return selected
  }

  // Модели из обычной выдачи: при строгих условиях они не попали в строгий
  // отбор, но по теме это лучшие кандидаты (с оговорками в примечаниях).
  const outcomeModels: IndexedSource[] = []
  for (const result of outcome.results) {
    const source = resolveSearchResult(result, index)
    if (!source || !isModelSource(source)) continue
    if (outcomeModels.some(item => item.id === source.id)) continue
    outcomeModels.push(source)
    if (outcomeModels.length >= 4) break
  }

  if (intent === 'model') {
    let relaxedModels: IndexedSource[] = []
    if (retrieval.modelPool.length === 0 && outcomeModels.length === 0) {
      // Снимаем только неподтверждаемые условия (язык/диаризацию), чтобы
      // подобрать кандидатов по задаче/бесплатности/локальности/весам.
      const relaxedFilters = { ...filters, russian: false, diarization: false }
      if (relaxedFilters.free || relaxedFilters.task || relaxedFilters.local) {
        relaxedModels = retrieveSources({ index, query: intentQuery, filters: relaxedFilters, outcome }).modelPool.slice(0, 3)
      }
    }
    const models = [...retrieval.modelPool, ...outcomeModels, ...relaxedModels]
    for (const source of models) {
      if (modelsInSelected() >= 3) break
      add(source)
    }
    for (const source of retrieval.fragments) add(source)
    for (const source of models) add(source)
    for (const source of retrieval.docPool.slice(0, 3)) add(source)
    return selected
  }

  // Обычный вопрос/условия. Если строгие условия (язык/диаризация) отсеяли
  // модели, сначала отдаём найденные по теме модели из выдачи (до 3), затем
  // материалы: иначе документы займут все 5 слотов и ИИ не увидит кандидатов.
  if (filters.russian || filters.diarization) {
    for (const source of outcomeModels) {
      if (modelsInSelected() >= 3) break
      add(source)
    }
    for (const source of retrieval.fragments) add(source)
  } else {
    for (const source of retrieval.fragments) add(source)
    for (const source of outcomeModels.slice(0, 2)) {
      if (modelsInSelected() >= 2) break
      add(source)
    }
  }
  return selected
}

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
    // только из текущего вопроса; история на них не влияет. Для контекста
    // (какие модели обсуждали, follow-up «а дешевле?») используем последние
    // реплики пользователя — только для текстового поиска фрагментов.
    const priorUserText = history.filter(message => message.role === 'user').map(message => message.content).join(' ').trim()
    const intentQuery = priorUserText ? `${priorUserText} ${query}`.trim() : query
    const filters = effectiveFilters(query, ignored)
    const retrieval = retrieveSources({ index, query: intentQuery, filters, outcome })
    const intent = detectIntent({ query, intentQuery, filters, history, retrieval })
    // Приветствие/small talk/бессмыслица/посторонний запрос: материалы сайта не
    // передаём — иначе модель начинает отвечать о случайных статьях. Модель всё
    // равно вызывается: текст ответа генерирует ИИ.
    const fragments = isTalkIntent(intent) ? [] : selectPromptFragments({ index, outcome, retrieval, filters, intent, intentQuery })
    const conflict = detectConflicts(fragments)[0] ?? null
    const search = searchBlock(outcome)

    // Подсказки поиска (необязательный блок «Что можно сделать»).
    if (intent === 'memory') {
      search.suggestions = dedupe([...search.suggestions, 'Для расчёта памяти откройте локальный калькулятор: он покажет распределение памяти или «Недостаточно данных».'])
    } else if (intent === 'model' && retrieval.modelPool.length === 0 && fragments.length > 0) {
      const suggestions = dedupe([...search.suggestions, ...retrieval.strictSuggestions])
      search.suggestions = suggestions.length ? suggestions : ['Снимите часть условий или уточните задачу.']
    } else if (fragments.length === 0 && (intent === 'model' || intent === 'general')) {
      const suggestions = dedupe([...search.suggestions, ...retrieval.strictSuggestions])
      search.suggestions = suggestions.length ? suggestions : ['Уточните задачу или выберите раздел ниже.']
    } else if ((intent === 'nonsense' || intent === 'off_topic') && search.suggestions.length === 0) {
      search.suggestions = ['Спросите о подборе модели, сравнении, локальном запуске ИИ или калькуляторе.']
    }
    // Приветствию/small talk не нужны подсказки «Назовите задачу проще…»:
    // ИИ уже предлагает варианты перехода и вопросы-подсказки.
    if (intent === 'greeting' || intent === 'small_talk') search.suggestions = []

    // Справочник «Куда перейти»: разделы сайта + подходящие карточки из выдачи.
    const navigationSources = collectNavigationSources({ intent, fragments, retrieval, outcome, index })
    const catalog: NavigationCandidate[] = buildNavigationCatalog(navigationSources)
    const promptNavigation = toPromptNavigation(catalog)

    // Примечания к промпту: оговорки поиска, что снять при строгих условиях,
    // расхождение данных. Для приветствия/бессмыслицы/off-topic они не нужны.
    const conflictText = conflictNote(conflict)
    const promptNotes = isTalkIntent(intent)
      ? []
      : [
          ...outcome.notes,
          ...(intent === 'model' || intent === 'general' ? retrieval.strictSuggestions : []),
          ...(conflictText ? [conflictText] : []),
        ]

    const limits = this.status.limits
    const providerKind = this.status.provider ?? 'openai-compatible'
    const testProvider = this.status.testProvider

    const finish = (input: {
      route: AssistantRoute
      reason: string
      answer: AssistantAnswer
      navigation: AssistantAskResponse['navigation']
      resolvedSources: ResolvedSource[]
      actions?: AssistantAction[]
      promptChars: number
    }): AssistantServiceResult => ({
      ok: true,
      status: 200,
      body: {
        query,
        route: input.route,
        intent,
        reason: input.reason,
        modelCalled: true,
        provider: providerKind,
        testProvider,
        answer: input.answer,
        navigation: input.navigation,
        resolvedSources: input.resolvedSources,
        search,
        actions: input.actions ?? [],
        limits,
        latencyMs: Math.max(0, this.now() - started),
        promptChars: input.promptChars,
        generatedAt: new Date(this.now()).toISOString(),
      },
    })

    // Единственный ранний выход после валидации запроса — лимит частоты (429).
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

    const prompt = buildPrompt({
      question: query,
      sources: fragments,
      terms: retrieval.terms,
      notes: promptNotes,
      history,
      intent,
      navigation: promptNavigation,
    })

    // Дружелюбный fallback: без слова «ошибка» и без красного; всегда с вариантами перехода.
    const fallback = (fallbackReason: AssistantFallbackReason): AssistantServiceResult => {
      const outcomeSources = resolveOutcomeSources(outcome, index)
      const resolvedSources = outcomeSources.length ? outcomeSources : fragments.map(toResolvedSource)
      const message = FAILURE_MESSAGES[fallbackReason]
      const summary = `Не получилось получить ответ ИИ: ${message}. Попробуйте ещё раз или выберите, куда перейти.`
      return finish({
        route: 'fallback',
        reason: `Модель вызывалась, но ответ не получен (${fallbackReason}); предложены варианты перехода.`,
        answer: {
          status: 'fallback',
          summary,
          recommendations: [],
          sourceIds: resolvedSources.map(source => source.id),
          clarification: null,
          fallback: true,
          fallbackReason,
        },
        navigation: resolveNavigation({ pickedIds: [], catalog, intent }),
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

    const context = {
      fragmentIds: new Set(prompt.fragments.map(fragment => fragment.id)),
      fragmentKinds: new Map(prompt.fragments.map(fragment => [fragment.id, fragment.kind] as const)),
      allowedNumbers: collectAllowedNumbers([allowedNumberSources(prompt, query, promptNotes)]),
      allowedDomains: collectAllowedDomains([allowedDomainSources(prompt)]),
      navigationIds: new Set(promptNavigation.map(item => item.id)),
    }

    // Модель 4B иногда выдаёт структурно невалидный ответ (лишнее поле,
    // несовпавший sourceId, переполненный список). Один повтор обычно
    // исправляет это; при невалидном JSON тоже пробуем ещё раз. Семантические
    // претензии (unverified_claim) не повторяем — там важна строгость.
    let lastFailure: { reason: AssistantFallbackReason; detail: string } | null = null
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      let providerResult
      try {
        providerResult = await provider.complete({
          system: prompt.system,
          user: prompt.user,
          question: query,
          fragments: prompt.fragments,
          notes: promptNotes,
          terms: retrieval.terms,
          intent,
          navigation: promptNavigation,
          history,
          conflict,
        })
      } catch {
        return fallback('provider_unavailable')
      }
      if (!providerResult.ok) return fallback(providerResult.reason)

      const extracted = extractJson(providerResult.content)
      let validated: ReturnType<typeof validateAssistantAnswer> | null = null
      if (!extracted.ok) {
        lastFailure = { reason: 'invalid_json', detail: extracted.detail }
      } else {
        validated = validateAssistantAnswer(extracted.value, context)
        if (!validated.ok) lastFailure = { reason: validated.reason, detail: validated.detail }
      }

      if (validated?.ok) {
        return finish({
          route: 'generated',
          reason: `Ответ сгенерирован ИИ (тип запроса: ${intent}) и прошёл проверку: схема, источники, числа, ссылки и navigationIds.`,
          answer: {
            status: validated.answer.status,
            summary: validated.answer.summary,
            recommendations: validated.answer.recommendations,
            sourceIds: validated.answer.sourceIds,
            clarification: validated.answer.clarification,
            fallback: false,
            fallbackReason: null,
          },
          navigation: resolveNavigation({ pickedIds: validated.answer.navigationIds, catalog, intent }),
          resolvedSources: fragments.map(toResolvedSource),
          actions: intent === 'memory' ? [CALCULATOR_ACTION] : [],
          promptChars: prompt.promptChars,
        })
      }

      const retryable = lastFailure?.reason === 'invalid_response' || lastFailure?.reason === 'invalid_json'
      if (attempt === 1 && retryable) {
        if (process.env.NODE_ENV !== 'test') {
          console.warn(`[assistant] ответ модели отклонён (${lastFailure?.reason}: ${lastFailure?.detail}); повторяем запрос (${intent})`)
        }
        continue
      }
      return fallback(lastFailure?.reason ?? 'invalid_response')
    }
    return fallback('invalid_response')
  }
}

export function createAssistantService(config: ServerConfig, options: AssistantServiceOptions = {}): AssistantService {
  return new AssistantService(config, options)
}
