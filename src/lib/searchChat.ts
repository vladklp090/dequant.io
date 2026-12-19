import type { AssistantClientError } from './assistantClient.ts'
import { normalize, stem, tokenize } from './search.ts'
import {
  ASSISTANT_HISTORY_MAX_CONTENT_CHARS,
  ASSISTANT_HISTORY_MAX_MESSAGES,
  ASSISTANT_HISTORY_MAX_TOTAL_CHARS,
  hasDomainSignal,
  isGreetingOrSmallTalk,
  isSubstantiveQuestion,
  type AssistantAskResponse,
  type AssistantHistoryMessage,
  type ResolvedSource,
} from './assistantTypes.ts'

/**
 * Клиентская логика чат-поиска dequantLabs:
 *  - курируемые вопросы-подсказки и их ранжирование по вводу;
 *  - критерий автозапуска ИИ после паузы (приветствия, вопросы, обычные фразы);
 *  - текст ответа ассистента (всегда AI-summary; детерминированных заглушек нет);
 *  - карточки вариантов моделей и follow-up подсказки из ответа сервера;
 *  - история чата для многоходовых запросов (последние 2 пары реплик).
 *
 * Никаких фиктивных ответов: все варианты, цены и ссылки берутся из ответа
 * сервера (resolvedSources/search), а не придумываются на клиенте.
 */

/** Пауза после ввода, по истечении которой ИИ запускается сам (1.2–1.6 с). */
export const AUTO_START_DELAY_MS = 1500

export interface PromptSuggestion {
  id: string
  /** Готовый вопрос для ИИ. */
  text: string
  /** Короткая подпись-категория (tooltip/подсказка). */
  hint: string
  /** Стемы/слова, по которым подсказка подбирается к вводу. */
  keywords: string[]
}

export const curatedPrompts: PromptSuggestion[] = [
  {
    id: 'pick-code',
    text: 'Какая модель лучше для кода и агентов?',
    hint: 'Подбор модели',
    keywords: ['код', 'агент', 'программ', 'разработ', 'code', 'python', 'javascript'],
  },
  {
    id: 'transcribe',
    text: 'Какая модель лучше для расшифровки встреч и интервью?',
    hint: 'Речь в текст',
    keywords: ['расшифр', 'встреч', 'интервью', 'транскриб', 'субтитр', 'речь', 'аудио', 'запис', 'звонк'],
  },
  {
    id: 'free-russian',
    text: 'Какие бесплатные модели поддерживают русский язык?',
    hint: 'Цена и язык',
    keywords: ['бесплат', 'русск', 'free', 'язык', 'russian'],
  },
  {
    id: 'diarization',
    text: 'Как разделить говорящих в записи интервью?',
    hint: 'Диаризация',
    keywords: ['говор', 'диариз', 'участник', 'различ', 'speaker'],
  },
  {
    id: 'video',
    text: 'Как сгенерировать видео локально?',
    hint: 'Видео',
    keywords: ['видео', 'ролик', 'клип', 'video'],
  },
  {
    id: 'image',
    text: 'Какая модель лучше для генерации изображений?',
    hint: 'Изображения',
    keywords: ['изображен', 'картин', 'фото', 'рисов', 'иллюстр', 'image', 'diffusion'],
  },
  {
    id: 'ocr',
    text: 'Какая модель распознает текст с фото?',
    hint: 'OCR',
    keywords: ['ocr', 'распоз', 'текст', 'скан', 'фото'],
  },
  {
    id: 'local',
    text: 'Что нужно, чтобы запустить модель локально?',
    hint: 'Локальный запуск',
    keywords: ['локальн', 'офлайн', 'запуст', 'скачат', 'ollama', 'local', 'gguf'],
  },
  {
    id: 'vram',
    text: 'Сколько VRAM нужно для запуска модели?',
    hint: 'Память и VRAM',
    keywords: ['vram', 'видеопамят', 'памят', 'гигабайт', 'gb', 'gpu'],
  },
  {
    id: 'docs',
    text: 'Какая модель подойдёт для работы с документами и RAG?',
    hint: 'Документы и RAG',
    keywords: ['документ', 'rag', 'эмбед', 'вектор', 'поиск', 'стать', 'письм', 'резюме'],
  },
  {
    id: 'voice',
    text: 'Как озвучить текст голосом локально?',
    hint: 'Синтез речи',
    keywords: ['озвуч', 'голос', 'tts', 'синтез', 'voice'],
  },
  {
    id: 'compare',
    text: 'Чем отличаются Qwen и DeepSeek?',
    hint: 'Сравнение',
    keywords: ['qwen', 'deepseek', 'отлич', 'сравн', 'разниц', 'vs'],
  },
  {
    id: 'agents',
    text: 'Как собрать ИИ-агента для работы с кодом?',
    hint: 'Агенты',
    keywords: ['агент', 'код', 'собрат', 'автомат', 'mcp', 'инструмент'],
  },
]

const BLOCKED_QUERY_STEMS = new Set([
  'как', 'какая', 'какой', 'какие', 'какое', 'что', 'чем', 'для', 'мне', 'нужно', 'нужен', 'нужна',
  'можно', 'хочу', 'лучше', 'лучший', 'модель', 'модели', 'нейросеть', 'нейросети', 'ии', 'помоги',
  'подбери', 'подобрать', 'посоветуй', 'расскажи', 'объясни', 'покажи', 'найди', 'сделать', 'создать',
])

function queryStems(query: string): string[] {
  return [...new Set(tokenize(query).map(stem))]
}

function stemsMatch(queryStem: string, keyword: string): boolean {
  if (!queryStem || !keyword) return false
  const key = stem(keyword)
  if (!key) return false
  if (queryStem === key) return true
  // Стеммер грубый: «русско» против «русск», «запуск» против «запуст» —
  // сравниваем по префиксу в обе стороны, но не короче 3 символов.
  if (Math.min(queryStem.length, key.length) < 3) return false
  return queryStem.startsWith(key) || key.startsWith(queryStem)
}

function promptScore(prompt: PromptSuggestion, stems: string[]): number {
  const keys = prompt.keywords.map(stem).filter(Boolean)
  let score = 0
  for (const queryStem of stems) {
    if (BLOCKED_QUERY_STEMS.has(queryStem)) continue
    if (keys.some(key => stemsMatch(queryStem, key))) score += 1
  }
  return score
}

/**
 * Подсказки-вопросы для текущего ввода: сначала совпавшие по смыслу, затем
 * добираем общие, чтобы панель не оставалась пустой. Пустой ввод → [].
 */
export function promptSuggestions(query: string, limit = 3, excludeText?: string): PromptSuggestion[] {
  const trimmed = query.trim()
  if (!trimmed) return []
  const stems = queryStems(trimmed)
  const excluded = excludeText ? normalize(excludeText) : ''
  const scored = curatedPrompts.map((prompt, index) => ({
    prompt,
    index,
    score: prompt.text === excludeText || normalize(prompt.text) === excluded ? -1 : promptScore(prompt, stems),
  }))
  const matched = scored.filter(item => item.score > 0).sort((a, b) => b.score - a.score || a.index - b.index)
  const rest = scored.filter(item => item.score === 0).sort((a, b) => a.index - b.index)
  return [...matched, ...rest].slice(0, Math.max(0, limit)).map(item => item.prompt)
}

/**
 * Автозапуск ИИ после паузы. Новое поведение: ИИ отвечает на любой запрос,
 * поэтому автозапуск срабатывает для приветствий/small talk («привет»,
 * «здравствуйте», «hello», «спасибо»), вопросов и обычных фраз из нескольких
 * слов («openai astra», «расшифровать встречу на русском бесплатно», даже
 * «фывфыв абракадабра»). Короткий технический токен вроде «vram», «whisper» или
 * «qwen4» автозапуск НЕ запускает — он остаётся в быстром поиске до Enter или
 * клика по подсказке (тогда ИИ отвечает сразу).
 */
export function shouldAutoStart(query: string): boolean {
  const trimmed = query.trim()
  if (!trimmed) return false
  const words = trimmed.split(/\s+/).filter(Boolean)
  if (isGreetingOrSmallTalk(trimmed)) return true
  if (isSubstantiveQuestion(trimmed)) return true
  // Обычная фраза из нескольких слов (в т.ч. «openai astra» и бессмыслица).
  if (words.length >= 2 && trimmed.length >= 8) return true
  // Одиночное «длинное» слово без тематики («абракадабра») — тоже запрос к ИИ;
  // короткие технические токены (vram, whisper, qwen4) сюда не попадают.
  if (words.length === 1 && trimmed.length >= 8 && !hasDomainSignal(trimmed) && !isSubstantiveQuestion(trimmed)) return true
  return false
}

export interface VariantFact {
  label: string
  value: string
}

/** Карточка варианта модели в чате: всё содержимое — из записей сайта. */
export interface VariantCard {
  id: string
  title: string
  company: string
  href: string
  kind: 'model' | 'online'
  facts: VariantFact[]
  /** Почему подходит (recommendation.reason или факт из карточки). */
  reason: string
  /** Важное ограничение (recommendation.limitation или поле «Ограничения»). */
  limitation: string | null
  meta: string
}

export interface ChatSourceLink {
  id: string
  title: string
  subtitle: string
  meta: string
  href: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  /** Ответ сервера для сообщения ассистента (ИИ-ответ + навигация/карточки/источники). */
  result?: AssistantAskResponse
}

/**
 * Ошибка чата с моментом, когда можно повторить запрос. `retryUntil` позволяет
 * показать обратный отсчёт для 429 и не долбить сервер раньше Retry-After.
 */
export interface ChatErrorState {
  error: AssistantClientError
  id: number
  retryUntil: number
}

function clip(value: string | undefined, max: number): string {
  const text = (value ?? '').replace(/\s+/g, ' ').trim()
  if (!text || text === 'Нет данных') return ''
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

function isModelKind(kind: ResolvedSource['kind']): kind is 'model' | 'online' {
  return kind === 'model' || kind === 'online'
}

function variantFromSource(source: ResolvedSource, reason?: string, limitation?: string): VariantCard {
  const f = source.fields
  const facts: VariantFact[] = []
  if (source.kind === 'model') {
    const price = clip(f['Цена'], 110)
    const access = clip(f['Доступ'] ?? f['План'], 110)
    if (price) facts.push({ label: 'Цена', value: price })
    if (access) facts.push({ label: 'Доступ', value: access })
  } else {
    const download = clip(f['Скачивание'], 110)
    const apiCost = clip(f['Стоимость использования'], 110)
    if (download) facts.push({ label: 'Скачивание', value: download })
    if (apiCost) facts.push({ label: 'Стоимость API', value: apiCost })
    if (!download && !apiCost) {
      const openWeights = clip(f['Открытые веса'], 110)
      if (openWeights) facts.push({ label: 'Доступ', value: openWeights })
    }
  }
  const fallbackReason = source.kind === 'model'
    ? clip(f['Лучше всего'], 140) || source.subtitle
    : clip(f['Задачи'], 140) || source.subtitle
  const fallbackLimitation = clip(f['Ограничения'], 180) || null
  return {
    id: source.id,
    title: source.title,
    company: source.subtitle,
    href: source.href,
    kind: source.kind === 'model' ? 'model' : 'online',
    facts,
    reason: clip(reason, 220) || fallbackReason,
    limitation: clip(limitation, 200) || fallbackLimitation,
    meta: source.meta,
  }
}

/**
 * Варианты моделей для чата: до 6 карточек.
 * 1) рекомендации ИИ (с причиной и ограничением);
 * 2) остальные модели/онлайн-модели из resolvedSources;
 * 3) модели из выдачи обычного поиска — чтобы даже при «Недостаточно данных»
 *    или fallback пользователь видел подходящие варианты.
 * Для приветствия, small talk, бессмыслицы и постороннего запроса карточки не
 * показываем: там сначала варианты перехода («Куда перейти»), а не модели.
 */
export function variantCards(result: AssistantAskResponse, limit = 6): VariantCard[] {
  if (result.intent === 'greeting' || result.intent === 'small_talk' || result.intent === 'nonsense' || result.intent === 'off_topic') return []
  if (result.answer?.status === 'out_of_scope') return []
  const cards: VariantCard[] = []
  const seen = new Set<string>()
  const push = (card: VariantCard) => {
    if (cards.length >= limit || seen.has(card.id)) return
    seen.add(card.id)
    cards.push(card)
  }
  const sourceById = new Map(result.resolvedSources.map(source => [source.id, source]))
  for (const recommendation of result.answer?.recommendations ?? []) {
    const source = sourceById.get(recommendation.sourceId)
    if (source && isModelKind(source.kind)) {
      push(variantFromSource(source, recommendation.reason, recommendation.limitation))
    }
  }
  for (const source of result.resolvedSources) {
    if (isModelKind(source.kind)) push(variantFromSource(source))
  }
  for (const item of result.search.results) {
    if (item.kind !== 'model' && item.kind !== 'online') continue
    const source = result.resolvedSources.find(candidate => candidate.href === item.href || candidate.title === item.title)
    if (source && isModelKind(source.kind)) {
      push(variantFromSource(source))
      continue
    }
    const isEditorial = item.kind === 'model'
    const bestFor = item.meta.replace(/^Редакционный рейтинг\s*·\s*/i, '')
    push({
      id: `search:${item.href}`,
      title: item.title,
      company: item.subtitle,
      href: item.href,
      kind: item.kind,
      facts: isEditorial
        ? [{ label: 'Цена и доступ', value: 'Уточняйте в карточке модели' }]
        : [{ label: 'Доступ', value: 'Онлайн-каталог Hugging Face' }],
      reason: isEditorial ? clip(bestFor, 140) || item.subtitle : clip(item.subtitle, 140) || item.meta,
      limitation: isEditorial ? null : 'Стоимость, язык и требования к памяти не подтверждены — проверьте карточку модели.',
      meta: item.meta,
    })
  }
  return cards
}

/** Дополнительные материалы/источники, не попавшие в карточки вариантов. */
export function extraSources(result: AssistantAskResponse, cards: VariantCard[]): ChatSourceLink[] {
  const inCards = new Set(cards.map(card => card.id))
  const sourceById = new Map(result.resolvedSources.map(source => [source.id, source]))
  const orderedIds = [...(result.answer?.sourceIds ?? []), ...result.resolvedSources.map(source => source.id)]
  const links: ChatSourceLink[] = []
  for (const id of orderedIds) {
    if (inCards.has(id) || links.some(link => link.id === id)) continue
    const source = sourceById.get(id)
    if (!source) continue
    links.push({ id: source.id, title: source.title, subtitle: source.subtitle, meta: source.meta, href: source.href })
    if (links.length >= 4) break
  }
  return links
}

/** Текст ответа ассистента: всегда AI-summary (в т.ч. для fallback — дружелюбный текст сервера). */
export function assistantReplyText(result: AssistantAskResponse): string {
  return result.answer?.summary ?? 'Не получилось получить ответ ИИ. Попробуйте ещё раз или выберите раздел ниже.'
}

/**
 * Follow-up подсказки под ответом: сравнение/цена для показанных карточек +
 * курируемые вопросы по теме. Клик отправляет текст новым сообщением в чат.
 */
export function followUps(query: string, cards: VariantCard[]): string[] {
  const items: string[] = []
  const add = (text: string) => {
    const trimmed = text.trim()
    if (!trimmed || items.includes(trimmed) || items.length >= 4) return
    items.push(trimmed)
  }
  if (cards.length >= 2) add('Сравни эти модели между собой')
  if (cards.length >= 1) add('Какая из них дешевле?')
  for (const prompt of promptSuggestions(query, 5, query)) {
    if (items.length >= 4) break
    add(prompt.text)
  }
  return items
}

/**
 * История для следующего запроса: последние 2 пары реплик, каждая обрезана
 * так, чтобы суммарно уложиться в серверный лимит (4 × 500 ≤ 2000 символов).
 */
export function historyFromMessages(messages: ChatMessage[]): AssistantHistoryMessage[] {
  const perMessage = Math.min(
    ASSISTANT_HISTORY_MAX_CONTENT_CHARS,
    Math.floor(ASSISTANT_HISTORY_MAX_TOTAL_CHARS / ASSISTANT_HISTORY_MAX_MESSAGES),
  )
  const turns = messages
    .map(message => ({ role: message.role, content: message.text.replace(/\s+/g, ' ').trim() }))
    .filter(turn => turn.content.length > 0)
  return turns.slice(-ASSISTANT_HISTORY_MAX_MESSAGES).map(turn => ({
    role: turn.role,
    content: turn.content.slice(0, perMessage),
  }))
}

/** Нормализованный ключ запроса для защиты от повторного автозапуска. */
export function autoStartKey(query: string): string {
  return normalize(query)
}
