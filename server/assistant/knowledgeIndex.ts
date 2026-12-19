import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { articles } from '../../src/data/articles.ts'
import { getArticleKnowledge, getKnowledgeSection, glossaryTerms } from '../../src/data/knowledge.ts'
import { localTools } from '../../src/data/tools.ts'
import { models, type AIModel } from '../../src/data/models.ts'
import { editorialTasksFor, editorialVerifiedAt } from '../../src/lib/catalog.ts'
import { listOnlineModels, modelTasks, readSnapshot, type OnlineSnapshot } from '../../src/data/onlineModels.ts'
import type { AssistantSearchResult, ResolvedSource, ResolvedSourceKind } from '../../src/lib/assistantTypes.ts'
import { formatDateRu, stemmedTokens } from './text.ts'

/**
 * Индекс только публичных материалов dequantLabs.
 *
 * Источники (и только они):
 *  - статьи базы знаний — src/data/articles.ts + связи src/data/knowledge.ts;
 *  - словарь — glossaryTerms из src/data/knowledge.ts;
 *  - инструменты — src/data/tools.ts;
 *  - редакционные модели — src/data/models.ts (дата проверки editorialVerifiedAt);
 *  - онлайн-модели — public/data/online-models.json (createdAt записи и updatedAt среза).
 *
 * ID:
 *  - doc:article:<slug>
 *  - doc:term:<id>
 *  - doc:tool:<id>
 *  - model:editorial:<id>
 *  - model:online:<lower-id>
 *
 * Обновление/удаление: индекс пересобирается, когда меняется сигнатура —
 * SHA-1 от содержимого импортированных данных и текста онлайн-снимка. Онлайн-снимок
 * читается с диска на каждый запрос, поэтому его правки и удаление записи
 * подхватываются без перезапуска. Правки .ts-файлов данных подхватываются после
 * перезапуска процесса (в dev — `npm run server:watch`), т. к. ES-модули
 * кэшируются Node; сигнатура при этом тоже изменится.
 */

export const DEFAULT_ONLINE_SNAPSHOT_PATH = fileURLToPath(new URL('../../public/data/online-models.json', import.meta.url))

export interface IndexedSource {
  id: string
  kind: ResolvedSourceKind
  /** Задачи модели (для онлайн — из снимка, для редакционных — editorialTasksFor). */
  tasks: string[]
  /** Тип доступа редакционной модели; для остальных — null. */
  access: AIModel['access'] | null
  /** Уровень локального запуска редакционной модели (0–3); для остальных — null. */
  localTier: number | null
  title: string
  subtitle: string
  href: string
  meta: string
  dateLabel: string | null
  fields: Record<string, string>
  /** Смысловые абзацы для поиска и выдержек в промпте. */
  chunks: string[]
  /** Дополнительные слова для поиска: id, короткое имя, задачи. */
  keywords: string[]
  /** Предвычисленные стеммы заголовка и полного текста. */
  titleStems: string[]
  bodyStems: string[]
}

export interface KnowledgeIndex {
  sources: IndexedSource[]
  byId: Map<string, IndexedSource>
  snapshot: OnlineSnapshot
  /** Суммарная дата обновления онлайн-среза (последний updatedAt). */
  snapshotUpdatedAt: string | null
  builtAt: string
  signature: string
  counts: Record<ResolvedSourceKind, number>
  warnings: string[]
}

export function toResolvedSource(source: IndexedSource): ResolvedSource {
  return {
    id: source.id,
    kind: source.kind,
    title: source.title,
    subtitle: source.subtitle,
    href: source.href,
    meta: source.meta,
    dateLabel: source.dateLabel,
    fields: { ...source.fields },
  }
}

/** Собирает запись индекса из полей (используется тестами для контролируемых наборов). */
export function buildIndexedSource(input: Omit<IndexedSource, 'titleStems' | 'bodyStems'>): IndexedSource {
  return makeSource(input)
}

/**
 * Индекс из готовых записей (тесты противоречий/инъекций). Боевой индекс
 * строится только функцией getKnowledgeIndex из публичных данных сайта.
 */
export function createKnowledgeIndexFromSources(sources: IndexedSource[], snapshot: OnlineSnapshot = {}): KnowledgeIndex {
  const byId = new Map<string, IndexedSource>()
  for (const source of sources) {
    if (byId.has(source.id)) throw new Error(`Дублирующийся ID в индексе помощника: ${source.id}`)
    byId.set(source.id, source)
  }
  const counts: Record<ResolvedSourceKind, number> = { article: 0, term: 0, tool: 0, model: 0, online: 0 }
  for (const source of sources) counts[source.kind] += 1
  let snapshotUpdatedAt: string | null = null
  for (const source of Object.values(snapshot)) {
    if (!snapshotUpdatedAt || Date.parse(source.updatedAt) > Date.parse(snapshotUpdatedAt)) snapshotUpdatedAt = source.updatedAt
  }
  return {
    sources,
    byId,
    snapshot,
    snapshotUpdatedAt,
    builtAt: new Date().toISOString(),
    signature: 'custom-index',
    counts,
    warnings: [],
  }
}

function formatNumber(value: number): string {
  return String(value).replace('.', ',')
}

function apiLabel(api: AIModel['api']): string | null {
  if (!api) return null
  const base = `вход $${formatNumber(api.input)} / выход $${formatNumber(api.output)} за 1M токенов`
  return api.note ? `${base} (${api.note})` : base
}

function makeSource(input: Omit<IndexedSource, 'titleStems' | 'bodyStems'>): IndexedSource {
  const searchable = [input.title, input.subtitle, input.meta, ...input.keywords, ...input.chunks, ...Object.values(input.fields)].join(' ')
  return {
    ...input,
    // Заголовок для релевантности: имя/название + ключевые слова, но не подпись:
    // у онлайн-моделей подпись — название задачи, и она не должна давать
    // «заголовочный» вес всем моделям задачи одинаково.
    titleStems: [...new Set(stemmedTokens(`${input.title} ${input.keywords.join(' ')}`))],
    bodyStems: [...new Set(stemmedTokens(searchable))],
  }
}

function articleSources(): IndexedSource[] {
  return articles.map(article => {
    const knowledge = getArticleKnowledge(article.slug)
    const section = getKnowledgeSection(knowledge?.primary)
    const dateLabel = formatDateRu(article.updated) ?? article.updated
    const chunks: string[] = [article.description, article.intro]
    for (const part of article.sections) {
      const text = [part.heading, ...part.paragraphs, ...(part.bullets ?? []), part.note ?? ''].filter(Boolean).join(' ')
      if (text.trim()) chunks.push(text)
    }
    if (knowledge?.topics.length) chunks.push(`Темы: ${knowledge.topics.join(', ')}`)
    return makeSource({
      id: `doc:article:${article.slug}`,
      kind: 'article',
      tasks: [],
      access: null,
      localTier: null,
      title: article.title,
      subtitle: section?.shortTitle ?? article.category,
      href: `/learn/articles/${article.slug}`,
      meta: `Статья · обновлено ${dateLabel} · ${article.readingTime} мин`,
      dateLabel,
      fields: {
        'Раздел': section?.title ?? article.category,
        'Категория': article.category,
        'Уровень': article.level,
        'Обновлено': dateLabel,
        'Чтение': `${article.readingTime} мин`,
      },
      chunks,
      keywords: [article.slug, article.shortTitle, article.category, article.level, ...(knowledge?.topics ?? [])],
    })
  })
}

function termSources(): IndexedSource[] {
  return glossaryTerms.map(term => {
    const sections = term.sections
      .map(id => getKnowledgeSection(id)?.title)
      .filter((title): title is string => Boolean(title))
    return makeSource({
      id: `doc:term:${term.id}`,
      kind: 'term',
      tasks: [],
      access: null,
      localTier: null,
      title: term.term,
      subtitle: 'Словарь терминов',
      href: `/learn/glossary#term-${term.id}`,
      meta: 'Словарь терминов · дата не указана',
      dateLabel: null,
      fields: sections.length ? { 'Разделы': sections.join(', ') } : {},
      chunks: [term.definition, `Пример: ${term.example}`],
      keywords: [term.id, ...term.sections, ...term.links.map(link => link.label)],
    })
  })
}

function toolSources(): IndexedSource[] {
  return localTools.map(tool => makeSource({
    id: `doc:tool:${tool.id}`,
    kind: 'tool',
    tasks: [],
    access: null,
    localTier: null,
    title: tool.name,
    subtitle: tool.type,
    href: `/learn/local#tool-${tool.id}`,
    meta: 'Инструмент · локальный запуск · дата не указана',
    dateLabel: null,
    fields: {
      'Тип': tool.type,
      'Локальный запуск': 'Да',
      'Команда': tool.command ?? 'Нет данных',
    },
    chunks: [`${tool.name} — ${tool.type}. ${tool.description}`, ...(tool.command ? [`Команда запуска: ${tool.command}`] : [])],
    keywords: [tool.id, tool.name, tool.type, 'инструмент', 'локальный запуск'],
  }))
}

function editorialModelSources(): IndexedSource[] {
  const verified = formatDateRu(editorialVerifiedAt)
  return models.map(model => {
    const dateLabel = verified
    const api = apiLabel(model.api)
    const chunks: string[] = [
      `${model.name} — ${model.company}. ${model.verdict}`,
      `Лучше всего: ${model.bestFor}.`,
      `Сильные стороны: ${model.strengths.join('; ')}.`,
      `Ограничения: ${model.limitations.join('; ')}.`,
      `Тариф: ${model.plan}; ${model.price}. Доступ: ${model.accessLabel}.`,
      `Контекст: ${model.context}. Файлы: ${model.fileLimit}.`,
      `Локальный запуск: ${model.localDetail}`,
      `Квоты: ${model.quota}`,
    ]
    if (api) chunks.push(`API: ${api}.`)
    return makeSource({
      id: `model:editorial:${model.id}`,
      kind: 'model',
      tasks: editorialTasksFor(model),
      access: model.access,
      localTier: model.localTier,
      title: model.name,
      subtitle: model.company,
      href: `/models?model=${encodeURIComponent(model.id)}`,
      meta: `Редакционный рейтинг · проверено редакцией ${dateLabel ?? '—'}`,
      dateLabel,
      fields: {
        'Цена': model.price,
        'Доступ': model.accessLabel,
        'План': model.plan,
        'Контекст': model.context,
        'Локальный запуск': model.localLabel,
        'Лучше всего': model.bestFor,
        'Ограничения': model.limitations.join('; '),
        ...(api ? { 'API': api } : {}),
        'Проверено': dateLabel ?? 'Нет данных',
        'Язык': 'Нет данных',
        'Разделение говорящих': 'Нет данных',
      },
      chunks,
      keywords: [model.id, model.shortName, model.company, model.accessLabel, model.bestFor, 'редакционный рейтинг'],
    })
  })
}

function onlineModelSources(snapshot: OnlineSnapshot): IndexedSource[] {
  const updatedAtById = new Map<string, string>()
  let snapshotUpdatedAt: string | null = null
  for (const source of Object.values(snapshot)) {
    if (!snapshotUpdatedAt || Date.parse(source.updatedAt) > Date.parse(snapshotUpdatedAt)) snapshotUpdatedAt = source.updatedAt
    for (const entry of source.entries) {
      const key = entry.id.toLowerCase()
      const previous = updatedAtById.get(key)
      if (!previous || Date.parse(source.updatedAt) > Date.parse(previous)) updatedAtById.set(key, source.updatedAt)
    }
  }

  return listOnlineModels(snapshot).map(model => {
    const key = model.id.toLowerCase()
    const tasks = model.tasks.map(task => modelTasks[task]).join(', ')
    const created = formatDateRu(model.createdAt)
    const updated = formatDateRu(updatedAtById.get(key) ?? snapshotUpdatedAt)
    const benchmarks = model.results.length
      ? model.results.map(result => `${result.name}: место ${result.rank}, значение ${formatNumber(result.value)}${result.verified ? ', подтверждён Hub' : ', без проверки Hub'}`).join('; ')
      : 'Нет данных'
    const dateParts = [created ? `создана ${created}` : null, updated ? `срез от ${updated}` : null].filter(Boolean)
    return makeSource({
      id: `model:online:${key}`,
      kind: 'online',
      tasks: [...model.tasks],
      access: null,
      localTier: null,
      title: model.id,
      subtitle: tasks,
      href: `/models?model=${encodeURIComponent(`online:${key}`)}`,
      meta: `Онлайн-каталог Hugging Face${dateParts.length ? ` · ${dateParts.join(' · ')}` : ''}`,
      dateLabel: created ?? updated ?? null,
      fields: {
        'Задачи': tasks,
        'Создана': created ?? 'Нет данных',
        'Данные среза': updated ?? 'Нет данных',
        'Бенчмарки': benchmarks,
        'Открытые веса': 'Да (репозиторий Hugging Face)',
        'Скачивание': 'Бесплатно (открытые веса на Hugging Face)',
        'Локальный запуск': 'Открытые веса; runtime и требования к памяти не указаны',
        'Лицензия': 'Нет данных',
        'Стоимость использования': 'Нет данных (API, хостинг и условия лицензии не указаны)',
        'Язык': 'Нет данных',
        'Разделение говорящих': 'Нет данных',
        'Требования к памяти': 'Нет данных',
        'Ограничения': 'Нет данных о лицензии, языке, диаризации, стоимости API и требованиях к памяти; проверьте карточку на Hugging Face.',
      },
      chunks: [
        `Модель ${model.id} из онлайн-каталога Hugging Face. Задачи: ${tasks}.`,
        `Бенчмарки: ${benchmarks}.`,
        `Создана: ${created ?? 'Нет данных'}; данные среза: ${updated ?? 'Нет данных'}.`,
        'В онлайн-срезе нет данных о лицензии, стоимости, поддерживаемых языках, диаризации и требованиях к памяти — проверяйте карточку модели на Hugging Face.',
      ],
      keywords: [key, model.id, 'hugging face', 'онлайн-каталог'],
    })
  })
}

function dataSignaturePayload(): string {
  return JSON.stringify({
    editorialVerifiedAt,
    articles,
    glossaryTerms,
    models,
    tools: localTools.map(tool => ({
      id: tool.id,
      name: tool.name,
      type: tool.type,
      description: tool.description,
      url: tool.url,
      command: tool.command,
    })),
  })
}

export interface KnowledgeIndexOptions {
  /** Путь к онлайн-снимку; по умолчанию public/data/online-models.json. */
  snapshotPath?: string
  /** Готовый снимок (для тестов/ eval); имеет приоритет над файлом. */
  snapshot?: OnlineSnapshot
}

interface IndexCache {
  signature: string
  index: KnowledgeIndex
}

let cache: IndexCache | null = null

/** Сбрасывает кэш индекса (для тестов). */
export function resetKnowledgeIndexCache(): void {
  cache = null
}

export function getKnowledgeIndex(options: KnowledgeIndexOptions = {}): KnowledgeIndex {
  const dataPayload = dataSignaturePayload()
  let snapshot: OnlineSnapshot = {}
  let snapshotText = ''
  const warnings: string[] = []

  if (options.snapshot) {
    snapshot = options.snapshot
    snapshotText = JSON.stringify(snapshot)
  } else {
    const snapshotPath = options.snapshotPath ?? DEFAULT_ONLINE_SNAPSHOT_PATH
    try {
      snapshotText = readFileSync(snapshotPath, 'utf8')
      snapshot = readSnapshot(JSON.parse(snapshotText))
    } catch (error) {
      warnings.push(`Онлайн-снимок недоступен (${error instanceof Error ? error.message : 'ошибка чтения'}); онлайн-модели не проиндексированы`)
      snapshot = {}
      snapshotText = `__unavailable__:${error instanceof Error ? error.message : 'error'}`
    }
  }

  const signature = createHash('sha1')
    .update(dataPayload)
    .update('\n')
    .update(options.snapshotPath ?? DEFAULT_ONLINE_SNAPSHOT_PATH)
    .update('\n')
    .update(snapshotText)
    .digest('hex')

  if (cache && cache.signature === signature) return cache.index

  const sources = [
    ...articleSources(),
    ...termSources(),
    ...toolSources(),
    ...editorialModelSources(),
    ...onlineModelSources(snapshot),
  ]
  const byId = new Map<string, IndexedSource>()
  for (const source of sources) {
    if (byId.has(source.id)) throw new Error(`Дублирующийся ID в индексе помощника: ${source.id}`)
    byId.set(source.id, source)
  }
  const counts: Record<ResolvedSourceKind, number> = { article: 0, term: 0, tool: 0, model: 0, online: 0 }
  for (const source of sources) counts[source.kind] += 1
  let snapshotUpdatedAt: string | null = null
  for (const source of Object.values(snapshot)) {
    if (!snapshotUpdatedAt || Date.parse(source.updatedAt) > Date.parse(snapshotUpdatedAt)) snapshotUpdatedAt = source.updatedAt
  }

  const index: KnowledgeIndex = {
    sources,
    byId,
    snapshot,
    snapshotUpdatedAt,
    builtAt: new Date().toISOString(),
    signature,
    counts,
    warnings,
  }
  cache = { signature, index }
  return index
}

/** Сопоставляет результат обычного поиска (src/lib/search.ts) с записью индекса. */
export function resolveSearchResult(result: AssistantSearchResult, index: KnowledgeIndex): IndexedSource | undefined {
  if (result.kind === 'model') {
    return index.byId.get(`model:editorial:${result.id.replace(/^model-/, '')}`)
  }
  if (result.kind === 'online') {
    return index.byId.get(`model:online:${result.id.replace(/^online-/, '').toLowerCase()}`)
  }
  if (result.kind === 'article') {
    return index.byId.get(`doc:article:${result.id.replace(/^article-/, '')}`)
  }
  if (result.kind === 'tool') {
    return index.sources.find(source => source.kind === 'tool' && source.title === result.title)
  }
  return undefined
}
