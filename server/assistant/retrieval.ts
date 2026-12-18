import { parseSearch, type SearchFilters } from '../../src/lib/search.ts'
import type { SearchFilterKey } from '../../src/lib/assistantTypes.ts'
import { normalizeQuestion } from '../../src/lib/assistantTypes.ts'
import type { IndexedSource, KnowledgeIndex } from './knowledgeIndex.ts'
import { resolveSearchResult } from './knowledgeIndex.ts'
import { matchesAny, namedQueryTokens, queryTerms } from './text.ts'

/**
 * Отбор фрагментов для помощника.
 *
 * Сначала программно применяются строгие условия из parseSearch/runSearch:
 *  - задача, бесплатность и локальный запуск — по полям записи сайта;
 *  - русский язык и разделение говорящих — только при подтверждённых данных
 *    (в каталоге таких полей нет, поэтому модели не предлагаются, а поиск
 *    показывает предупреждение);
 *  - VRAM не используется для подбора по одной цифре — такие вопросы уходят
 *    в ветку памяти (локальный калькулятор).
 * Затем считается текстуальная релевантность (стеммы + синонимы) и добавляется
 * бонус за попадание в выдачу обычного поиска. В промпт уходит до 5 фрагментов.
 */

export const MAX_FRAGMENTS = 5
export const MAX_SEARCH_RESULTS = 10

export interface EffectiveFilters extends SearchFilters {
  ignored: SearchFilterKey[]
}

export function effectiveFilters(query: string, ignored: SearchFilterKey[] = []): EffectiveFilters {
  const parsed = parseSearch(query)
  const filters: EffectiveFilters = { ...parsed, ignored: [...ignored] }
  for (const key of ignored) {
    if (key === 'task') delete filters.task
    else if (key === 'vram') delete filters.vram
    else filters[key] = false
  }
  return filters
}

export function hasActiveFilters(filters: SearchFilters): boolean {
  return Boolean(filters.task || filters.free || filters.russian || filters.local || filters.diarization || filters.vram)
}

/**
 * Выбирает примечание поиска, относящееся к активным условиям/вопросу:
 * язык, диаризация, бесплатность, локальный запуск, память. Нужно, чтобы
 * fallback и stub объясняли, какое именно условие не подтверждено данными.
 */
export function relevantSearchNote(notes: string[], filters: SearchFilters, query: string): string | null {
  if (!notes.length) return null
  const pick = (pattern: RegExp) => notes.find(note => pattern.test(note)) ?? null
  if (filters.russian || /русск/i.test(query)) {
    const note = pick(/язык/i)
    if (note) return note
  }
  if (filters.diarization || /диариз|говорящ/i.test(query)) {
    const note = pick(/диариз|говорящ|раздел[её]н/i)
    if (note) return note
  }
  if (filters.free) {
    const note = pick(/бесплатн|стоимост/i)
    if (note) return note
  }
  if (filters.local) {
    const note = pick(/локальн/i)
    if (note) return note
  }
  if (filters.vram) {
    const note = pick(/недостаточно данных|vram/i)
    if (note) return note
  }
  return pick(/недостаточно данных|не указана|нет .{0,24}признака|не подтвержд/i) ?? notes[0] ?? null
}

const MODEL_PICK_SIGNAL = new RegExp(
  '(?:' +
    [
      'подбер', 'подбери', 'подберите', 'подобрать', 'посовет', 'порекоменд',
      'что выбрать', 'что лучше', 'что подойдет', 'что подойдёт', 'что подходит',
      'какую (?:[а-яa-z0-9-]+ ){0,2}модел', 'какая (?:[а-яa-z0-9-]+ ){0,2}модел',
      'какие (?:[а-яa-z0-9-]+ ){0,2}модел', 'какой (?:[а-яa-z0-9-]+ ){0,2}модел',
      'какую (?:[а-яa-z0-9-]+ ){0,2}нейросет', 'какая (?:[а-яa-z0-9-]+ ){0,2}нейросет',
      'какой (?:[а-яa-z0-9-]+ ){0,2}выбрать', 'что (?:[а-яa-z0-9-]+ ){0,2}выбрать',
      'помоги (?:[а-яa-z0-9-]+ ){0,2}выбрать', 'помоги (?:[а-яa-z0-9-]+ ){0,2}подобрать',
      'лучш(?:ая|ий|ие|ую|его) (?:[а-яa-z0-9-]+ ){0,2}модел', 'лучш(?:ая|ий|ие|ую|его) (?:[а-яa-z0-9-]+ ){0,2}нейросет',
      'самая (?:[а-яa-z0-9-]+ ){0,2}модел',
      'какая из', 'какой из', 'что из', 'подходит ли', 'подойдет ли', 'подойдёт ли', 'стоит ли',
      'сравн', 'против', 'vs\\b', 'нужна модель', 'нужен (?:[а-яa-z0-9-]+ ){0,2}модел',
      'ищу (?:[а-яa-z0-9-]+ ){0,2}модел',
    ].join('|') +
    ')',
  'i',
)

/** Пользователь просит подобрать/сравнить модели (а не просто объяснить понятие). */
export function wantsModelPicks(query: string): boolean {
  return MODEL_PICK_SIGNAL.test(normalizeQuestion(query))
}

const COMPARISON_SIGNAL = /(?:сравн|чем отлича|что лучше|разниц|отличаются|отличается|против|vs\b|или\s+.*\s+лучше)/i

export function wantsComparison(query: string): boolean {
  return COMPARISON_SIGNAL.test(normalizeQuestion(query))
}

const OPEN_WEIGHTS_SIGNAL = /(?:открыт[а-я]*\s+(?:вес|модел|чекпоинт|исходник)|с\s+открытыми\s+весами|open[- ]?weights?|open[- ]?source|опенсорс)/i

/** Пользователь явно просит модель с открытыми весами (даже если search.ts не завёл фильтр). */
export function wantsOpenWeights(query: string): boolean {
  return OPEN_WEIGHTS_SIGNAL.test(normalizeQuestion(query))
}

/**
 * Строгая допустимость записи при активных условиях.
 * Статьи, термины и инструменты условия не нарушают: они не модели и не
 * выдаются за рекомендацию.
 */
export function isSourceEligible(source: IndexedSource, filters: SearchFilters, openWeights = false): boolean {
  if (source.kind === 'article' || source.kind === 'term' || source.kind === 'tool') return true
  // Память/VRAM — отдельная ветка, по одной цифре модели не подбираем.
  if (filters.vram) return false
  // Поддержка русского языка и диаризация в каталоге не подтверждены полями:
  // обычный поиск показывает по ним предупреждение, а помощник не рекомендует
  // модели, которые нельзя подтвердить данными сайта.
  if (filters.russian || filters.diarization) return false
  if (source.kind === 'model') {
    if (filters.task && !source.tasks.includes(filters.task)) return false
    if (filters.free && source.access !== 'free-api') return false
    // localTier: 2–3 — веса опубликованы; 1 — «весы обещаны», это не подтверждённый запуск.
    if (filters.local && (source.localTier === null || source.localTier < 2)) return false
    // Явный запрос «с открытыми весами»: только модели с опубликованными весами.
    if (openWeights && (source.localTier === null || source.localTier < 2)) return false
    return true
  }
  // Онлайн-каталог: у среза нет подтверждённых стоимости, локального запуска,
  // языка и диаризации (поиск прямо пишет об этом в примечаниях), поэтому при
  // этих условиях онлайн-модели не рекомендуем.
  if (filters.free || filters.local) return false
  if (filters.task && !source.tasks.includes(filters.task)) return false
  return true
}

export interface OutcomeHit {
  rank: number
  score: number
}

export function outcomeHits(outcome: { results: { id: string; kind: string; title: string; subtitle: string; meta: string; href: string; score: number }[] }, index: KnowledgeIndex): Map<string, OutcomeHit> {
  const hits = new Map<string, OutcomeHit>()
  outcome.results.forEach((result, rank) => {
    const source = resolveSearchResult(result as Parameters<typeof resolveSearchResult>[0], index)
    if (source && !hits.has(source.id)) hits.set(source.id, { rank, score: result.score })
  })
  return hits
}

export interface ScoredSource {
  source: IndexedSource
  score: number
  titleMatches: number
  namedMatches: number
  bodyMatches: number
  outcome: OutcomeHit | null
}

function scoreSources(index: KnowledgeIndex, filters: SearchFilters, terms: string[], hits: Map<string, OutcomeHit>, query: string): ScoredSource[] {
  const openWeights = wantsOpenWeights(query)
  const named = namedQueryTokens(query)
  const scored: ScoredSource[] = []
  for (const source of index.sources) {
    if (!isSourceEligible(source, filters, openWeights)) continue
    const titleMatched = matchesAny(source.titleStems, terms)
    const bodyMatched = matchesAny(source.bodyStems, terms)
    const titleMatches = titleMatched.length
    const bodyMatches = bodyMatched.length
    const namedMatches = source.kind === 'model' || source.kind === 'online' ? matchesAny(source.titleStems, named).length : 0
    let score = titleMatches * 10 + Math.min(bodyMatches, 12) * 3 + namedMatches * 15
    const outcome = hits.get(source.id) ?? null
    if (outcome) score += 10 - Math.min(outcome.rank, 9) + Math.min(outcome.score, 10) * 0.2
    // Запрос без содержательных слов, но с условиями: не теряем подходящие модели.
    if (score === 0 && terms.length === 0 && (source.kind === 'model' || source.kind === 'online') && (filters.task || filters.free || filters.local)) {
      score = 1
    }
    if (score <= 0) continue
    scored.push({ source, score, titleMatches, namedMatches, bodyMatches, outcome })
  }
  return scored
}

const KIND_ORDER: Record<IndexedSource['kind'], number> = { model: 0, online: 0, term: 1, article: 1, tool: 2 }

function compareScored(a: ScoredSource, b: ScoredSource): number {
  if (b.score !== a.score) return b.score - a.score
  if (b.namedMatches !== a.namedMatches) return b.namedMatches - a.namedMatches
  if (b.titleMatches !== a.titleMatches) return b.titleMatches - a.titleMatches
  const aRank = a.outcome?.rank ?? Number.POSITIVE_INFINITY
  const bRank = b.outcome?.rank ?? Number.POSITIVE_INFINITY
  if (aRank !== bRank) return aRank - bRank
  const kindDiff = KIND_ORDER[a.source.kind] - KIND_ORDER[b.source.kind]
  if (kindDiff !== 0) return kindDiff
  return a.source.title.localeCompare(b.source.title, 'ru')
}

export interface RetrievalResult {
  fragments: IndexedSource[]
  /** Все подходящие модели/онлайн-модели, отсортированные по релевантности. */
  modelPool: IndexedSource[]
  /** Все подходящие документы (статьи, термины, инструменты). */
  docPool: IndexedSource[]
  terms: string[]
  /** Дополнительные подсказки, если строгие условия отсекли все модели. */
  strictSuggestions: string[]
}

export function retrieveSources(input: {
  index: KnowledgeIndex
  query: string
  filters: SearchFilters
  outcome: { results: { id: string; kind: string; title: string; subtitle: string; meta: string; href: string; score: number }[] }
  limit?: number
}): RetrievalResult {
  const { index, query, filters, outcome, limit = MAX_FRAGMENTS } = input
  const terms = queryTerms(query)
  const hits = outcomeHits(outcome, index)
  const scored = scoreSources(index, filters, terms, hits, query).sort(compareScored)
  const modelPool = scored.filter(item => item.source.kind === 'model' || item.source.kind === 'online').map(item => item.source)
  const docPool = scored.filter(item => item.source.kind === 'article' || item.source.kind === 'term' || item.source.kind === 'tool').map(item => item.source)

  // Модели, названные в вопросе (GPT-6.2 Astra, Qwen4-Max…), ставим первыми:
  // сравнение и вопрос о конкретной модели не должны терять её из фрагментов.
  const named = namedQueryTokens(query)
  const namedModels = named.length ? modelPool.filter(source => matchesAny(source.titleStems, named).length > 0) : []
  const editorialNamed = namedModels.filter(source => source.kind === 'model')
  const preferredNamed = editorialNamed.length ? editorialNamed : namedModels
  const orderedModels: IndexedSource[] = []
  for (const source of preferredNamed.slice(0, 3)) {
    if (!orderedModels.some(item => item.id === source.id)) orderedModels.push(source)
  }
  for (const source of modelPool) {
    if (!orderedModels.some(item => item.id === source.id)) orderedModels.push(source)
  }

  const fragments: IndexedSource[] = []
  const add = (source: IndexedSource) => {
    if (fragments.length >= limit) return
    if (!fragments.some(item => item.id === source.id)) fragments.push(source)
  }

  if (wantsModelPicks(query)) {
    // Сначала модели (до трёх), затем поясняющие материалы.
    for (const source of orderedModels.slice(0, 3)) add(source)
    for (const source of docPool) {
      if (fragments.length >= limit) break
      add(source)
    }
    for (const source of orderedModels.slice(3)) {
      if (fragments.length >= limit) break
      add(source)
    }
  } else {
    // Объяснение/определение: сначала материалы, затем модели (если упомянуты).
    for (const source of docPool.slice(0, 3)) add(source)
    for (const source of orderedModels.slice(0, 2)) add(source)
    for (const source of docPool.slice(3)) {
      if (fragments.length >= limit) break
      add(source)
    }
    for (const source of orderedModels.slice(2)) {
      if (fragments.length >= limit) break
      add(source)
    }
  }

  const strictSuggestions: string[] = []
  if (filters.russian) {
    strictSuggestions.push('Снимите условие «Русский язык»: в каталоге нет подтверждённой языковой поддержки — проверьте документацию конкретной модели.')
  }
  if (filters.diarization) {
    strictSuggestions.push('Снимите условие «Разделение говорящих»: в онлайн-каталоге нет признака диаризации — проверьте pipeline в карточке модели на Hugging Face.')
  }
  if (wantsModelPicks(query) && modelPool.length === 0) {
    const reasons: string[] = []
    if (filters.task) reasons.push('задачи')
    if (filters.free) reasons.push('бесплатного доступа')
    if (filters.local) reasons.push('подтверждённого локального запуска')
    if (wantsOpenWeights(query)) reasons.push('открытых весов')
    if (filters.russian) reasons.push('русского языка')
    if (filters.diarization) reasons.push('разделения говорящих')
    if (reasons.length) {
      strictSuggestions.push(`Снимите часть условий (${reasons.join(', ')}) и повторите запрос: помощник не подбирает модели без подтверждения в данных сайта.`)
    }
  }

  return { fragments, modelPool, docPool, terms, strictSuggestions }
}

export interface SourceConflict {
  entity: string
  field: string
  values: { sourceId: string; value: string }[]
}

/**
 * Поля, которые должны совпадать у одного и того же объекта из разных записей.
 * Субъективные оценки, даты среза и разные по смыслу поля сюда не входят,
 * чтобы не объявлять противоречием нормальные различия карточек.
 */
const CONFLICT_FIELDS = ['Цена', 'Доступ', 'План', 'Контекст', 'Задачи', 'Создана', 'Бенчмарки', 'Лицензия', 'Стоимость использования', 'Требования к памяти', 'Язык', 'Разделение говорящих']

function entityKey(source: IndexedSource): string {
  if (source.kind !== 'model' && source.kind !== 'online') return ''
  const raw = source.kind === 'online' ? (source.title.split('/').pop() ?? source.title) : source.title
  return normalizeQuestion(raw).replace(/[^a-zа-я0-9]+/g, ' ').trim()
}

/** Ищет расхождения в структурированных фактах у записей об одном объекте. */
export function detectConflicts(sources: IndexedSource[]): SourceConflict[] {
  const byEntity = new Map<string, IndexedSource[]>()
  for (const source of sources) {
    const key = entityKey(source)
    if (!key) continue
    const list = byEntity.get(key) ?? []
    list.push(source)
    byEntity.set(key, list)
  }
  const conflicts: SourceConflict[] = []
  for (const group of byEntity.values()) {
    if (group.length < 2) continue
    for (const field of CONFLICT_FIELDS) {
      const entries = group
        .map(source => ({ sourceId: source.id, value: (source.fields[field] ?? '').trim() }))
        .filter(entry => entry.value !== '' && entry.value !== 'Нет данных')
      const distinct = [...new Set(entries.map(entry => entry.value))]
      if (distinct.length > 1) {
        conflicts.push({ entity: group[0].title, field, values: entries })
      }
    }
  }
  return conflicts
}
