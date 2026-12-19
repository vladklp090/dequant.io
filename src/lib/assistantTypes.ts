/**
 * Контракт API помощника dequantLabs и общие эвристики для сервера и клиента.
 *
 * Файл намеренно не зависит от React/DOM/Node: его импортируют и серверный
 * адаптер (server/assistant/**), и клиент (SmartSearch/AssistantPanel).
 *
 * Важно: генерация по умолчанию выключена. Сервер — единственный источник
 * истины о том, вызывать ли модель; клиент использует isSubstantiveQuestion
 * только чтобы не отправлять на /api/assistant/ask заведомо обычные
 * поисковые запросы (название модели, простые фильтры).
 */

export type AssistantProviderKind = 'openai-compatible' | 'stub'

/**
 * Маршрут обработки запроса:
 *  - ordinary  — обычный поиск без модели (название, статья, простые фильтры);
 *  - empty     — нет подходящих фрагментов/подтверждённых моделей, модель не вызывалась;
 *  - memory    — вопрос про расчёт памяти/запуска: направляем в локальный калькулятор;
 *  - conflict  — найденные фрагменты противоречат друг другу: показываем расхождение;
 *  - generated — модель вызвана и вернула валидный ответ;
 *  - fallback  — модель вызывалась, но ответ невалиден/неподтверждён/недоступен; показана исходная выдача.
 */
export type AssistantRoute = 'ordinary' | 'empty' | 'memory' | 'conflict' | 'generated' | 'fallback'

export type AssistantAnswerStatus = 'ok' | 'insufficient_data' | 'clarification' | 'out_of_scope' | 'fallback'

export type AssistantFallbackReason =
  | 'no_results'
  | 'no_strict_model_candidates'
  | 'memory_calculation'
  | 'conflicting_data'
  | 'provider_timeout'
  | 'provider_unavailable'
  | 'provider_http_error'
  | 'provider_bad_response'
  | 'invalid_json'
  | 'invalid_response'
  | 'unverified_claim'

export const SEARCH_FILTER_KEYS = ['task', 'free', 'russian', 'local', 'diarization', 'vram'] as const
export type SearchFilterKey = (typeof SEARCH_FILTER_KEYS)[number]

export interface AssistantLimits {
  maxQuestionChars: number
  rateLimitPerMinute: number
  rateLimitPerHour: number
}

/** GET /api/assistant/status → 200. */
export interface AssistantStatus {
  enabled: boolean
  /** Причина, по которой генерация выключена; null, когда enabled=true. */
  reason: string | null
  provider: AssistantProviderKind | null
  model: string | null
  /** true, когда provider === 'stub' (для пометки «Тестовый провайдер» в UI). */
  testProvider: boolean
  limits: AssistantLimits
}

export interface AssistantFilterChip {
  id: SearchFilterKey
  label: string
}

/** Результат обычного поиска (тот же контракт, что у src/lib/search.ts). */
export interface AssistantSearchResult {
  id: string
  kind: 'model' | 'online' | 'article' | 'tool'
  title: string
  subtitle: string
  meta: string
  href: string
  score: number
}

export interface AssistantSearchBlock {
  activeFilters: AssistantFilterChip[]
  /** Верхние результаты обычного поиска (до 10); полное число — в total. */
  results: AssistantSearchResult[]
  total: number
  notes: string[]
  suggestions: string[]
}

export type ResolvedSourceKind = 'article' | 'term' | 'tool' | 'model' | 'online'

/**
 * Запись сайта, восстановленная из индекса по ID. Все ссылки, названия, цены и
 * характеристики для UI берутся отсюда, а не из текста модели.
 */
export interface ResolvedSource {
  id: string
  kind: ResolvedSourceKind
  title: string
  subtitle: string
  href: string
  meta: string
  /** Дата из источника (обновление статьи, проверка редакции, createdAt/updatedAt онлайн-среза). */
  dateLabel: string | null
  /** Готовые к показу факты из записи сайта (цена, доступ, контекст, проверка и т. п.). */
  fields: Record<string, string>
}

export interface AssistantRecommendation {
  sourceId: string
  reason: string
  limitation: string
}

export interface AssistantAnswer {
  status: AssistantAnswerStatus
  summary: string
  recommendations: AssistantRecommendation[]
  /** ID из resolvedSources, на которые опирается ответ. */
  sourceIds: string[]
  clarification: string | null
  /** true — ответ не сгенерирован моделью, а собран как fallback/пояснение. */
  fallback: boolean
  fallbackReason: AssistantFallbackReason | null
}

export interface AssistantAction {
  label: string
  href: string
}

/**
 * Реплика истории чата для многоходового диалога. Клиент присылает последние
 * 2–4 сообщения; сервер проверяет их так же строго, как и вопрос, и передаёт
 * модели только как контекст (факты и ID по-прежнему берутся из фрагментов).
 */
export interface AssistantHistoryMessage {
  role: 'user' | 'assistant'
  content: string
}

/** Максимум сообщений истории в одном запросе (2 пары «вопрос — ответ»). */
export const ASSISTANT_HISTORY_MAX_MESSAGES = 4
/** Максимум символов в одной реплике истории. */
export const ASSISTANT_HISTORY_MAX_CONTENT_CHARS = 600
/** Максимум символов во всей истории запроса. */
export const ASSISTANT_HISTORY_MAX_TOTAL_CHARS = 2000

export interface AssistantAskRequest {
  query: string
  ignored?: SearchFilterKey[]
  /** Последние реплики диалога (необязательно). */
  history?: AssistantHistoryMessage[]
}

/** POST /api/assistant/ask → 200. */
export interface AssistantAskResponse {
  query: string
  route: AssistantRoute
  /** Человекочитаемое объяснение маршрута (почему модель не вызывалась / что произошло). */
  reason: string
  modelCalled: boolean
  provider: AssistantProviderKind
  testProvider: boolean
  answer: AssistantAnswer | null
  /** Записи сайта для фрагментов/выдачи; до 5 штук, не из текста модели. */
  resolvedSources: ResolvedSource[]
  search: AssistantSearchBlock
  actions: AssistantAction[]
  limits: AssistantLimits
  latencyMs: number
  /** Размер пользовательского промпта в символах (0, если модель не вызывалась). */
  promptChars: number
  generatedAt: string
}

export interface AssistantErrorPayload {
  error: {
    code: string
    message: string
    retryAfter?: number
    scope?: 'minute' | 'hour'
    maxQuestionChars?: number
    length?: number
  }
}

const normalize = (value: string) => value.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim()

/**
 * «Содержательный вопрос» — запрос, для которого имеет смысл генерация.
 * Названия моделей/статей, простые фильтры и списки условий сюда не попадают:
 * их обрабатывает обычный поиск.
 */
const QUESTION_SIGNAL = new RegExp(
  '(?:\\?|(?:^|[^а-яa-z])(?:' +
    [
      'как', 'какая', 'какой', 'какие', 'какое', 'какую', 'каком', 'каков', 'какова',
      'что', 'чем', 'чего', 'чему', 'почему', 'зачем', 'где', 'куда', 'откуда', 'сколько', 'кто', 'когда',
      'можно ли', 'стоит ли', 'подходит ли', 'подойдет ли', 'подойдёт ли', 'хватит ли',
      'чем отличается', 'в чем разница', 'что лучше', 'что выбрать', 'какую модель', 'какая модель',
      'какие модели', 'какой выбрать', 'как выбрать',
      'сравни', 'сравните', 'сравнить', 'подбери', 'подберите', 'подобрать',
      'посоветуй', 'посоветуйте', 'порекомендуй', 'порекомендуйте', 'помоги', 'помогите',
      'расскажи', 'расскажите', 'объясни', 'объясните', 'опиши', 'опишите', 'покажи', 'покажите',
    ].join('|') +
    ')(?:[^а-яa-z]|$))',
)

export function normalizeQuestion(value: string): string {
  return normalize(value)
}

export function isSubstantiveQuestion(value: string): boolean {
  const question = normalize(value)
  if (question.length < 4) return false
  return QUESTION_SIGNAL.test(question)
}

const MEMORY_NOUN = /(?:vram|видеопамят[а-я]*|памят[а-я]*|озу|ram|гб|gb|гигабайт[а-я]*|видеокарт[а-я]*|gpu)/i
const MEMORY_ASK = /(?:сколько|хватит|хватает|помест[а-я]*|влез[а-я]*|запуст[а-я]*|запустить|потян[а-я]*|нужн[а-я]*|нужен|нужно|требует[а-я]*|требования|достаточно|объ[её]м|совмест[а-я]*)/i

/**
 * Вопрос про расчёт памяти/запуска по оборудованию. Такие запросы не отдаём
 * модели: ответ зависит от варианта весов, квантования, контекста и runtime,
 * а не от одной цифры VRAM; направляем в локальный калькулятор.
 */
export function isMemoryQuestion(value: string, filters?: { vram?: number }): boolean {
  const question = normalize(value)
  // Явное условие «N ГБ VRAM» в вопросе — всегда повод не подбирать модель по
  // одной цифре, а направить в калькулятор (обычный поиск обрабатывается до этого).
  if (filters?.vram) return true
  if (!MEMORY_ASK.test(question)) return false
  return MEMORY_NOUN.test(question)
}

const DOMAIN_SIGNAL = /(?:модел[а-я]*|нейросет[а-я]*|нейронн[а-я]*|искусственн[а-я]*\s+интеллект|(?<![а-яa-z])ии(?![а-яa-z])|llm|gpt|qwen|deepseek|claude|gemini|llama|mistral|giga|kimi|grok|minimax|kandinsky|agent|агент[а-я]*|код[а-я]*|программ[а-я]*|разработ[а-я]*|изображен[а-я]*|картин[а-я]*|фото|видео|ролик[а-я]*|речь|речи|аудио|транскриб[а-я]*|расшифр[а-я]*|диариз[а-я]*|голос[а-я]*|озвуч[а-я]*|tts|asr|ocr|текст[а-я]*|документ[а-я]*|rag|эмбедд[а-я]*|векторн[а-я]*|локальн[а-я]*|офлайн|vram|видеопамят[а-я]*|памят[а-я]*|квант[а-я]*|токен[а-я]*|контекст[а-я]*|бенчмарк[а-я]*|датасет[а-я]*|инструмент[а-я]*|запуск[а-я]*|оборудован[а-я]*|видеокарт[а-я]*|gpu|cpu|ram|3d|comfyui|ollama|lm studio|llama cpp|fine.?tun|дообуч[а-я]*|lora|mcp|api|промпт[а-я]*|инференс|checkpoint|safetensors|gguf|хостинг|подписк[а-я]*|тариф[а-я]*|open[- ]?weights?|open[- ]?source|опенсорс|вес(?:а|ов|ам|ами|ах|у)?(?![а-я])|weights?|kv|кэш[а-я]*)/i

/** Есть ли в запросе признаки тематики dequantLabs (ИИ, модели, запуск, задачи). */
export function hasDomainSignal(value: string): boolean {
  return DOMAIN_SIGNAL.test(normalize(value))
}
