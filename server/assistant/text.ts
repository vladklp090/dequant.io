import { normalize, stem, tokenize } from '../../src/lib/search.ts'

/**
 * Текстовые утилиты помощника: стемминг, синонимы, числа, даты, URL.
 * Используют те же normalize/tokenize/stem из src/lib/search.ts, что и
 * обычный поиск, чтобы помощник и поиск понимали запросы одинаково.
 */

const QUERY_STOP_WORDS = new Set([
  'а', 'без', 'бы', 'в', 'вам', 'вас', 'весь', 'во', 'вот', 'все', 'всё', 'вы', 'где', 'да', 'для', 'до', 'его', 'ее', 'её',
  'если', 'есть', 'еще', 'ещё', 'же', 'за', 'и', 'из', 'или', 'им', 'их', 'к', 'как', 'какая', 'какие', 'какой', 'какое',
  'какую', 'каком', 'каков', 'какова', 'ко', 'когда', 'кто', 'ли', 'мне', 'может', 'можно', 'мой', 'моя', 'на', 'над', 'надо',
  'наш', 'не', 'него', 'нее', 'неё', 'нет', 'ни', 'но', 'ну', 'нужен', 'нужна', 'нужно', 'нужны', 'о', 'об', 'одна', 'он',
  'она', 'они', 'оно', 'от', 'по', 'под', 'при', 'про', 'с', 'сам', 'свой', 'себе', 'со', 'так', 'там', 'те', 'то', 'тоже',
  'только', 'тут', 'у', 'уже', 'хочу', 'хотите', 'чего', 'чей', 'чем', 'что', 'чтобы', 'эта', 'эти', 'это', 'я',
  'ии', 'нейросеть', 'нейросети', 'нейросетей', 'модель', 'модели', 'моделей', 'моделям', 'моделями', 'моделях', 'моделью',
  'подбери', 'подберите', 'подобрать', 'посоветуй', 'посоветуйте', 'порекомендуй', 'порекомендуйте', 'помоги', 'помогите',
  'расскажи', 'расскажите', 'объясни', 'объясните', 'опиши', 'опишите', 'покажи', 'покажите', 'подскажи', 'подскажите',
  'сравни', 'сравните', 'сравнить', 'сравнение', 'выбрать', 'выбери', 'выберите', 'выбор', 'лучше', 'лучший', 'лучшая', 'лучшие',
  'подходит', 'подойдёт', 'подойдет', 'подойдут', 'подходят', 'стоит', 'сколько', 'отличается', 'отличаются', 'отличие',
  'отличия', 'разница', 'различия', 'разницу', 'такое', 'такой', 'такая', 'такие', 'пожалуйста', 'дай', 'дайте', 'совет',
  'нужна', 'нужны', 'информация', 'информацию', 'объяснение', 'можете', 'скажи', 'скажите', 'назови', 'назовите',
])

/** Синонимы и словоформы: по префиксу исходного токена добавляем связанные слова. */
const SYNONYM_RULES: { prefix: RegExp; add: string[] }[] = [
  { prefix: /^(расшифр|транскриб|субтитр|asr)/, add: ['расшифровка', 'транскрибация', 'речь', 'речи', 'аудио', 'субтитры', 'asr'] },
  { prefix: /^(распозна|speech)/, add: ['распознавание', 'речь', 'речи', 'аудио', 'расшифровка', 'транскрибация', 'asr'] },
  { prefix: /^(встреч|интервью|аудиозапис|лекц|запис)/, add: ['встреча', 'интервью', 'речь', 'речи', 'аудио', 'расшифровка', 'транскрибация'] },
  { prefix: /^(диариз|различа|разделен|говорящ|участник|speaker)/, add: ['диаризация', 'говорящие', 'участники', 'speaker', 'различать'] },
  { prefix: /^(картин|изображен|фото|иллюстрац|image|midjourney|diffusion)/, add: ['изображение', 'картинка', 'фото', 'image', 'генерация', 'text-to-image'] },
  { prefix: /^(видео|ролик|клип|video)/, add: ['видео', 'видеоролик', 'video', 'text-to-video'] },
  { prefix: /^(код|программ|разработ|агент|code|python|javascript|typescript)/, add: ['код', 'программирование', 'разработка', 'code', 'агент', 'агентский'] },
  { prefix: /^(документ|pdf|rag|стать|пересказ)/, add: ['документ', 'pdf', 'rag', 'текст', 'retrieval', 'embeddings'] },
  { prefix: /^(голос|озвуч|синтез|tts)/, add: ['голос', 'озвучка', 'tts', 'речь', 'речи'] },
  { prefix: /^(памят|vram|видеопамят|gpu|видеокарт)/, add: ['память', 'памяти', 'vram', 'видеопамять', 'kv-cache', 'квантование'] },
  { prefix: /^(квантован|квантизац|gguf)/, add: ['квантование', 'квантизация', 'gguf', 'quantization', 'формат', 'форматы'] },
  { prefix: /^(бенчмарк|benchmark|hle|swe)/, add: ['бенчмарк', 'benchmark', 'hle', 'swe-bench'] },
  { prefix: /^(контекст|context)/, add: ['контекст', 'context', 'токен', 'токены'] },
  { prefix: /^(токен|token)/, add: ['токен', 'токены', 'token', 'контекст'] },
  { prefix: /^(локальн|офлайн|local|onprem)/, add: ['локальный', 'локальные', 'офлайн', 'gguf', 'ollama', 'llama', 'lm studio', 'local'] },
  { prefix: /^(инструмент|tool|утилит|runtime)/, add: ['инструмент', 'инструменты', 'tool', 'runtime', 'gguf', 'ollama'] },
  { prefix: /^(открыт|open.?weights|лиценз|вес)/, add: ['открытые', 'веса', 'лицензия', 'safetensors'] },
  { prefix: /^(оркестратор|mcp|tool.?call)/, add: ['оркестратор', 'mcp', 'tool-calling', 'агент', 'code'] },
  { prefix: /^(оборудован|желез|компьютер|пк|ноутбук)/, add: ['оборудование', 'железо', 'компьютер', 'vram', 'память', 'локальный'] },
  { prefix: /^(стоимост|цен|тариф|подписк|платн|деньг|бюджет)/, add: ['стоимость', 'цена', 'тариф', 'подписка', 'платный', 'api'] },
]

const MIN_TERM_LENGTH = 2

function isUsefulToken(token: string): boolean {
  if (QUERY_STOP_WORDS.has(token)) return false
  if (token.length < MIN_TERM_LENGTH) return false
  // Одиночные числа не ищем в тексте: числа проверяются валидатором отдельно.
  if (/^\d+$/.test(token)) return false
  return true
}

export function stemmedTokens(text: string): string[] {
  return tokenize(text).map(stem).filter(Boolean)
}

/** Стеммы и синонимы содержательных слов запроса. */
export function queryTerms(query: string): string[] {
  const tokens = tokenize(normalize(query)).filter(isUsefulToken)
  const result: string[] = []
  for (const token of tokens) {
    result.push(stem(token))
    for (const rule of SYNONYM_RULES) {
      if (!rule.prefix.test(token)) continue
      for (const word of rule.add) {
        for (const part of tokenize(word)) result.push(stem(part))
      }
    }
  }
  return [...new Set(result.filter(term => term.length >= 2))]
}

/** Служебные латинские слова, которые не считаем названием модели. */
const GENERIC_LATIN = new Set([
  'llm', 'ai', 'api', 'tts', 'asr', 'ocr', 'rag', 'code', 'python', 'javascript', 'typescript', 'vram', 'gpu', 'cpu',
  'ram', 'gguf', 'lora', 'mcp', 'vs', 'pro', 'max', 'mini', 'full', 'plus', 'flash', 'ultra', 'chat', 'bot', 'app',
  'hub', 'hf', 'web', 'top', 'free', 'open', 'local', 'text', 'image', 'video', 'audio', 'prompt', 'token', 'context',
  'bench', 'benchmark', 'fine', 'tuning', 'openai', 'cli', 'ui', 'ml', 'json', 'http', 'https', 'url', 'dev', 'docs',
  'tool', 'tools', 'model', 'models', 'studio', 'lm', 'ggml', 'onnx', 'fp8', 'fp4', 'int4', 'int8', 'bf16', 'weights',
  'weight', 'source',
])

/**
 * Латинские «имена» в вопросе (gpt, astra, qwen4, deepseek, v4…), без служебных
 * слов. По ним помощник понимает, какие именно модели упомянуты в вопросе.
 */
export function namedQueryTokens(query: string): string[] {
  const tokens = tokenize(normalize(query)).filter(token => /^[a-z][a-z0-9]*$/.test(token) && token.length >= 2 && !GENERIC_LATIN.has(token))
  return [...new Set(tokens.map(stem))]
}

/**
 * Совпадение стемма запроса со стеммом текста. Стеммер в src/lib/search.ts
 * грубый (иногда «генера» против «генер»), поэтому сравниваем по префиксу в
 * обе стороны, а не только на равенство.
 */
export function termMatches(haystackStem: string, queryStem: string): boolean {
  if (!haystackStem || !queryStem) return false
  if (haystackStem === queryStem) return true
  // Короткие служебные токены («по», «a») не должны совпадать по префиксу:
  // иначе «погода» находит «поиск», а «astra» — модель с буквой «a» в имени.
  if (Math.min(haystackStem.length, queryStem.length) < 3) return false
  return haystackStem.startsWith(queryStem) || queryStem.startsWith(haystackStem)
}

export function matchesAny(haystack: string[], terms: string[]): string[] {
  const matched: string[] = []
  for (const term of terms) {
    if (haystack.some(item => termMatches(item, term))) matched.push(term)
  }
  return matched
}

/** Убирает пробелы/неразрывные пробелы между цифрами: «1 000» → «1000». */
function compactDigits(value: string): string {
  return value.replace(/(\d)[\s\u00a0\u202f]+(?=\d)/g, '$1')
}

/**
 * Числа, встречающиеся в тексте. Нормализуем: «0,80» и «0.8» → 0.8,
 * «1 000» → 1000, ведущие нули отбрасываются.
 */
export function extractNumbers(value: string): Set<string> {
  const result = new Set<string>()
  for (const match of compactDigits(value).matchAll(/\d+(?:[.,]\d+)?/g)) {
    result.add(canonicalNumber(match[0]))
  }
  return result
}

export function canonicalNumber(raw: string): string {
  const parsed = Number(raw.replace(',', '.'))
  if (!Number.isFinite(parsed)) return raw
  return String(parsed)
}

export function countWords(value: string): number {
  return value.trim() ? value.trim().split(/\s+/).length : 0
}

export function lowerFirst(text: string): string {
  return text ? `${text.charAt(0).toLowerCase()}${text.slice(1)}` : text
}

/** Обрезает текст до max слов, не разрывая слова; добавляет многоточие при обрезке. */
export function limitWords(text: string, max: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean)
  if (words.length <= max) return text.trim()
  return `${words.slice(0, max).join(' ').replace(/[,;:—–-]+$/, '')}…`
}

const URL_SCHEME = /(?:https?:\/\/|ftp:\/\/|www\.|javascript:)/i
const MARKDOWN_LINK = /\[[^\]]*\]\([^)]+\)/
const DOMAIN_LIKE = /\b(?:[a-z0-9-]+\.)+(?:ru|com|io|org|net|ai|dev|app|me|info|edu|co|example|xyz|site|online)\b(?:\/[^\s)]*)?/gi
// Домены самого сайта: их можно называть в ответе без риска «выдуманной ссылки».
// dequant.io оставлен для обратной совместимости старых записей/ответов.
const ALLOWED_DOMAINS = new Set(['dequantlabs.ru', 'dequant.io'])

export interface FoundUrl {
  token: string
  /** true — явная ссылка/схема/markdown; false — доменоподобный токен в тексте. */
  hard: boolean
}

/**
 * Ищет URL/ссылки/домены в тексте модели. Явные ссылки (схема, www, markdown)
 * запрещены всегда. Домен без схемы допустим, только если он уже встречается в
 * переданных записях сайта (например, «Cloud.ru» в поле цены) или это домен
 * самого сайта (dequantlabs.ru / dequant.io).
 */
export function findUrls(value: string): FoundUrl[] {
  const found: FoundUrl[] = []
  if (URL_SCHEME.test(value)) found.push({ token: value.match(URL_SCHEME)?.[0] ?? 'url', hard: true })
  if (MARKDOWN_LINK.test(value)) found.push({ token: 'markdown-link', hard: true })
  for (const match of value.matchAll(DOMAIN_LIKE)) {
    const token = match[0].replace(/[.,;:!?)]+$/, '')
    if (ALLOWED_DOMAINS.has(token.toLowerCase())) continue
    found.push({ token, hard: false })
  }
  return found
}

/** Домены, встречающиеся в тексте (для проверки, что модель не придумала ссылку). */
export function domainTokens(value: string): string[] {
  return [...value.matchAll(DOMAIN_LIKE)].map(match => match[0].replace(/[.,;:!?)]+$/, '').toLowerCase())
}

/** «2026-12-11T12:00:00.000Z» → «11.12.2026»; уже готовые даты возвращаем как есть. */
export function formatDateRu(value: string | undefined | null): string | null {
  if (!value || !value.trim()) return null
  const trimmed = value.trim()
  if (/^\d{2}\.\d{2}\.\d{4}$/.test(trimmed)) return trimmed
  const time = Date.parse(trimmed)
  if (!Number.isFinite(time)) return null
  const date = new Date(time)
  return `${String(date.getUTCDate()).padStart(2, '0')}.${String(date.getUTCMonth() + 1).padStart(2, '0')}.${date.getUTCFullYear()}`
}
