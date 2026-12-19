/**
 * Контракт API помощника dequantLabs и общие эвристики для сервера и клиента.
 *
 * Файл намеренно не зависит от React/DOM/Node: его импортируют и серверный
 * адаптер (server/assistant/**), и клиент (SmartSearch/AssistantPanel).
 *
 * Важно: генерация по умолчанию выключена. Сервер — единственный источник
 * истины о том, что происходит с запросом. При включённом помощнике любой
 * непустой запрос («привет», бессмыслица, название модели, вопрос о памяти,
 * follow-up) уходит в LLM; клиент использует эвристики только для автозапуска
 * чата после паузы.
 */

export type AssistantProviderKind = 'openai-compatible' | 'stub'

/**
 * Маршрут обработки запроса. Ранних выходов без модели больше нет: любой
 * непустой запрос при включённом помощнике уходит в LLM.
 *  - generated — модель вызвана и вернула валидный ответ (в т.ч. приветствие,
 *                бессмыслица, off-topic, память, конфликт данных, пустая выдача);
 *  - fallback  — модель вызывалась, но ответ невалиден/неподтверждён/недоступен;
 *                показана дружелюбная заглушка «Не получилось получить ответ ИИ…»
 *                и варианты перехода (навигация).
 */
export type AssistantRoute = 'generated' | 'fallback'

/**
 * Тип запроса, определённый сервером (подсказка для модели и контекстные
 * варианты перехода по умолчанию). Не влияет на то, вызывается ли модель:
 * она вызывается всегда.
 */
export type AssistantIntent = 'greeting' | 'small_talk' | 'nonsense' | 'off_topic' | 'memory' | 'model' | 'general'

export const ASSISTANT_INTENTS: AssistantIntent[] = ['greeting', 'small_talk', 'nonsense', 'off_topic', 'memory', 'model', 'general']

export type AssistantAnswerStatus = 'ok' | 'insufficient_data' | 'clarification' | 'out_of_scope' | 'fallback'

export type AssistantFallbackReason =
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
 * Вариант перехода из ответа помощника. Модель возвращает только ID из
 * переданного справочника, а сервер сам резолвит их в безопасные внутренние
 * ссылки (href всегда начинается с «/»). Переход выполняется только по клику
 * пользователя: никаких автопереходов/редиректов из ответа ассистента нет.
 */
export interface AssistantNavigationOption {
  id: string
  label: string
  href: string
  description: string
}

/** Статусы ответа. UI показывает их нейтрально (без «ошибок» и «вне тематики»). */
/** Максимум вариантов перехода в ответе (2–4; ИИ может предложить до 5 — лишние отбрасываются). */
export const ASSISTANT_NAVIGATION_MAX = 4
/** Сколько navigationIds принимаем от модели (0–5). */
export const ASSISTANT_NAVIGATION_MAX_PICKS = 5
/** Минимум вариантов перехода, который сервер гарантирует в ответе. */
export const ASSISTANT_NAVIGATION_MIN = 2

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
  /** Тип запроса (приветствие, бессмыслица, модель, память, …). */
  intent: AssistantIntent
  /** Человекочитаемое объяснение маршрута (что произошло). */
  reason: string
  modelCalled: boolean
  provider: AssistantProviderKind
  testProvider: boolean
  answer: AssistantAnswer | null
  /**
   * «Куда перейти»: 2–5 безопасных внутренних ссылок, выбранных ИИ из
   * справочника разделов/карточек (или подставленных сервером по умолчанию).
   * Всегда непустой массив; переход — только по клику.
   */
  navigation: AssistantNavigationOption[]
  /** Записи сайта для фрагментов/выдачи; до 5 штук, не из текста модели. */
  resolvedSources: ResolvedSource[]
  search: AssistantSearchBlock
  /** Явные CTA (например, калькулятор для вопросов о памяти); навигация — основной способ. */
  actions: AssistantAction[]
  limits: AssistantLimits
  latencyMs: number
  /** Размер пользовательского промпта в символах. */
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

/**
 * Приветствия и короткий small talk. На них ИИ тоже отвечает (здоровается и
 * предлагает задать вопрос по сайту), а клиент разрешает автозапуск чата.
 * Список намеренно узкий: фраза с содержательным вопросом («привет, какая
 * модель лучше для кода?») сюда не попадает и обрабатывается как обычный запрос.
 */
const GREETING_EXACT = new RegExp(
  '^(?:' +
    [
      'привет(?:ик)?', 'здравствуй(?:те)?', 'приветствую', 'здрасьте', 'салют', 'хай',
      'hello', 'hi', 'hey',
      'добр(?:ый|ое) (?:день|утро|вечер)', 'доброго (?:времени суток|дня)',
    ].join('|') +
    ')(?:[!,.\\s]+(?:как дела|как настроение|как вы|как ты|друзья|всем))?[!?.,\\s]*$',
)

const SMALL_TALK_EXACT = new RegExp(
  '^(?:' +
    [
      'спасибо(?: большое| огромное)?', 'благодарю', 'благодарствую', 'пасиб(?:о)?', 'thanks', 'thank you', 'thx',
      'как дела', 'как настроение', 'как ты', 'как вы', 'кто ты', 'ты кто', 'что ты умеешь', 'что умеешь',
      'чем (?:ты )?можешь помочь', 'чем помочь', 'помоги(?:те)?', 'пока', 'до свидания', 'до встречи', 'прощай',
      'хорошего дня', 'ок', 'окей', 'понятно', 'ясно',
    ].join('|') +
    ')[!?.,\\s]*$',
)

export function isGreeting(value: string): boolean {
  const query = normalize(value)
  if (!query || query.length > 80) return false
  return GREETING_EXACT.test(query)
}

/** Приветствие, благодарность, прощание или короткая реплика о помощнике. */
export function isSmallTalk(value: string): boolean {
  const query = normalize(value)
  if (!query || query.length > 80) return false
  return isGreeting(query) || SMALL_TALK_EXACT.test(query)
}

export function isGreetingOrSmallTalk(value: string): boolean {
  return isSmallTalk(value)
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
