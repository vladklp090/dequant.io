import { articles, type GuideArticle } from '../data/articles.ts'
import { editorialTasksFor } from '../data/editorialTasks.ts'
import type { AIModel } from '../data/models.ts'
import { listOnlineModels, modelTasks, type ModelTask, type OnlineModel, type OnlineSnapshot } from '../data/onlineModels.ts'
import { stem, tokenize } from './search.ts'

export const editorialVerifiedAt = '2026-12-11T12:00:00.000Z'

export { editorialTasksFor }

export const taskTagLabels: Record<ModelTask, string> = {
  llm: 'Текст и чат',
  code: 'Код и агенты',
  '3d': '3D',
  speech: 'Расшифровка речи',
  ocr: 'OCR',
  image: 'Изображения',
  video: 'Видео',
  voice: 'Синтез речи',
  embeddings: 'Эмбеддинги',
}

export type FilterGroupId = 'task' | 'access' | 'local' | 'feature' | 'context' | 'input' | 'output' | 'bench' | 'year'

export type CatalogFilters = Record<FilterGroupId, string[]>

export type CatalogScope = 'all' | 'editorial' | 'online'

export const filterGroupOrder: FilterGroupId[] = ['task', 'access', 'local', 'bench', 'year', 'feature', 'context', 'input', 'output']

export const filterGroupMeta: Record<FilterGroupId, { label: string; appliesTo: 'both' | 'editorial' | 'online'; primary: boolean }> = {
  task: { label: 'Задача', appliesTo: 'both', primary: true },
  access: { label: 'Доступ и тариф', appliesTo: 'editorial', primary: true },
  local: { label: 'Веса и локальный запуск', appliesTo: 'editorial', primary: true },
  bench: { label: 'Бенчмарки', appliesTo: 'online', primary: true },
  year: { label: 'Год появления', appliesTo: 'online', primary: true },
  feature: { label: 'Возможности', appliesTo: 'editorial', primary: false },
  context: { label: 'Контекст', appliesTo: 'editorial', primary: false },
  input: { label: 'Входные форматы', appliesTo: 'editorial', primary: false },
  output: { label: 'Выходные форматы', appliesTo: 'editorial', primary: false },
}

const staticOptionLabels: Record<FilterGroupId, Record<string, string>> = {
  task: { ...modelTasks },
  access: { subscription: 'Подписка', 'free-api': 'Бесплатно / API', regional: 'Региональный доступ' },
  local: { '2': 'Открытые веса', '3': 'Только открытая альтернатива', '1': 'Веса обещаны', '0': 'Закрытые веса' },
  bench: { verified: 'Подтверждённый результат', unverified: 'Без подтверждения Hub' },
  year: {},
  feature: { api: 'Есть API с ценой за токены', russian: 'Русскоязычная поддержка', free: 'Есть бесплатный вход' },
  context: { '1m': 'Заявлен контекст 1M' },
  input: { image: 'Вход: изображения', video: 'Вход: видео', audio: 'Вход: аудио' },
  output: { image: 'Выход: изображения', video: 'Выход: видео', world: 'Выход: 3D / окружение' },
}

const staticOptionOrder: Record<FilterGroupId, string[]> = {
  task: Object.keys(modelTasks),
  access: ['subscription', 'free-api', 'regional'],
  local: ['2', '3', '1', '0'],
  bench: ['verified', 'unverified'],
  year: [],
  feature: ['api', 'russian', 'free'],
  context: ['1m'],
  input: ['image', 'video', 'audio'],
  output: ['image', 'video', 'world'],
}

const editorialOnlyGroups: FilterGroupId[] = ['access', 'local', 'feature', 'context', 'input', 'output']
const onlineOnlyGroups: FilterGroupId[] = ['bench', 'year']

export const editorialOnlyFilterGroups = editorialOnlyGroups
export const onlineOnlyFilterGroups = onlineOnlyGroups

export function emptyCatalogFilters(): CatalogFilters {
  return { task: [], access: [], local: [], feature: [], context: [], input: [], output: [], bench: [], year: [] }
}

export function parseCatalogFilters(params: URLSearchParams): CatalogFilters {
  const filters = emptyCatalogFilters()
  for (const group of filterGroupOrder) {
    const raw = params.get(group)
    if (!raw) continue
    const values = [...new Set(raw.split(',').map(value => value.trim()).filter(Boolean))]
    if (group === 'year') {
      filters.year = values.filter(value => value === 'none' || /^\d{4}$/.test(value)).slice(0, 12)
      continue
    }
    if (group === 'bench') {
      filters.bench = values
        .map(value => value === 'has' ? 'verified' : value)
        .filter(value => value === 'verified' || value === 'unverified')
      continue
    }
    const allowed = new Set(staticOptionOrder[group])
    filters[group] = values.filter(value => allowed.has(value))
  }
  return filters
}

export function hasActiveCatalogFilters(filters: CatalogFilters) {
  return filterGroupOrder.some(group => filters[group].length > 0)
}

export function parseCatalogScope(value: string | null): CatalogScope {
  return value === 'editorial' || value === 'online' ? value : 'all'
}

export function optionLabel(group: FilterGroupId, value: string): string {
  if (group === 'year') return value === 'none' ? 'Дата не указана' : value
  return staticOptionLabels[group][value] ?? value
}

export function hasLongContext(model: AIModel) {
  return /(^|[^0-9])1\s*[mм]\b/i.test(model.context)
}

export function supportsRussian(model: AIModel) {
  const text = [model.bestFor, model.verdict, ...model.strengths, ...model.limitations].join(' ')
  return /русск/i.test(text)
}

export interface CatalogTag {
  label: string
  href: string
}

export interface EditorialCatalogItem {
  uid: string
  source: 'editorial'
  id: string
  name: string
  company: string
  model: AIModel
  tasks: ModelTask[]
  tags: CatalogTag[]
  search: string
  haystack: string
}

export interface OnlineCatalogItem {
  uid: string
  source: 'online'
  id: string
  owner: string
  name: string
  model: OnlineModel
  tasks: ModelTask[]
  tags: CatalogTag[]
  search: string
  haystack: string
  benchHaystack: string
}

export type CatalogItem = EditorialCatalogItem | OnlineCatalogItem

function makeHaystack(text: string) {
  return tokenize(text).map(stem).join(' ')
}

function catalogHref(params: Record<string, string>) {
  return `/models?${new URLSearchParams(params).toString()}`
}

export function canonicalModelUid(source: 'editorial' | 'online', id: string) {
  return source === 'online' ? `online:${id.toLowerCase()}` : `editorial:${id}`
}

export function findCatalogItem(items: CatalogItem[], raw: string | null | undefined) {
  if (!raw) return null
  let source: 'editorial' | 'online' = 'editorial'
  let id = raw
  if (raw.startsWith('editorial:')) id = raw.slice('editorial:'.length)
  else if (raw.startsWith('online:')) {
    source = 'online'
    id = raw.slice('online:'.length)
  }
  const uid = canonicalModelUid(source, id)
  return items.find(item => item.uid === uid) ?? null
}

function editorialTags(model: AIModel, tasks: ModelTask[]): CatalogTag[] {
  const tags: CatalogTag[] = []
  const push = (label: string, params: Record<string, string>) => {
    if (!tags.some(tag => tag.label === label)) tags.push({ label, href: catalogHref(params) })
  }
  for (const task of tasks.slice(0, 2)) push(taskTagLabels[task], { task })
  if (hasLongContext(model)) push('Контекст 1M', { context: '1m' })
  push(optionLabel('local', String(model.localTier)), { local: String(model.localTier) })
  if (model.api) push('API за токены', { feature: 'api' })
  if (model.monthlyPrice === 0) push('Бесплатный вход', { feature: 'free' })
  if (supportsRussian(model)) push('Русский язык', { feature: 'russian' })
  if (model.modalities.videoIn > 0) push('Видео на входе', { input: 'video' })
  if (model.modalities.audioIn > 0) push('Аудио на входе', { input: 'audio' })
  if (model.modalities.imageIn > 0) push('Изображения на входе', { input: 'image' })
  push(model.accessLabel, { access: model.access })
  return tags.slice(0, 5)
}

export function buildEditorialItems(models: AIModel[]): EditorialCatalogItem[] {
  return models.map(model => {
    const tasks = editorialTasksFor(model)
    const tags = editorialTags(model, tasks)
    const search = [
      model.company, model.name, model.shortName, model.bestFor, model.verdict, model.plan,
      model.accessLabel, model.price, model.context, model.localLabel, model.localDetail,
      model.quota, model.fileLimit, ...model.strengths, ...model.limitations,
      ...model.sources.map(source => source.label), ...tasks.map(task => modelTasks[task]),
      ...tags.map(tag => tag.label),
    ].join(' ')
    return {
      uid: canonicalModelUid('editorial', model.id),
      source: 'editorial' as const,
      id: model.id,
      name: model.name,
      company: model.company,
      model,
      tasks,
      tags,
      search,
      haystack: makeHaystack(search),
    }
  })
}

export function buildOnlineItems(snapshot: OnlineSnapshot): OnlineCatalogItem[] {
  return listOnlineModels(snapshot).map(model => {
    const [owner, ...nameParts] = model.id.split('/')
    const name = nameParts.join('/') || model.id
    const tags: CatalogTag[] = model.tasks.slice(0, 4).map(task => ({
      label: modelTasks[task],
      href: catalogHref({ task, source: 'online' }),
    }))
    // Неподтверждённые результаты не смешиваем с подтверждёнными метками:
    // отдельная метка ведёт в каталог с явно включённым opt-in.
    if (model.results.some(result => result.verified) && tags.length < 5) {
      tags.push({ label: 'Подтверждённый бенчмарк', href: catalogHref({ bench: 'verified', source: 'online' }) })
    }
    if (model.results.some(result => !result.verified) && tags.length < 5) {
      tags.push({ label: 'Бенчмарк без проверки Hub', href: catalogHref({ bench: 'unverified', unverified: '1', source: 'online' }) })
    }
    tags.splice(5)
    const search = [
      model.id, owner, name, ...model.tasks.map(task => modelTasks[task]),
    ].join(' ')
    const benchSearch = model.results.map(result => `${result.name} ${result.dataset}`).join(' ')
    return {
      uid: canonicalModelUid('online', model.id),
      source: 'online' as const,
      id: model.id,
      owner,
      name,
      model,
      tasks: model.tasks,
      tags,
      search,
      haystack: makeHaystack(search),
      benchHaystack: makeHaystack(benchSearch),
    }
  })
}

function queryStems(query: string) {
  return [...new Set(tokenize(query).map(stem).filter(Boolean))]
}

export function matchesCatalogQuery(item: CatalogItem, query: string, includeUnverified = false) {
  const stems = queryStems(query)
  if (!stems.length) return true
  const benchmarkPart = includeUnverified && item.source === 'online' ? ` ${item.benchHaystack}` : ''
  const haystack = `${item.haystack}${benchmarkPart}`
  return stems.every(token => haystack.includes(token))
}

function editorialMatchesGroup(model: AIModel, group: FilterGroupId, values: string[]) {
  switch (group) {
    case 'access':
      return values.includes(model.access)
    case 'local':
      return values.includes(String(model.localTier))
    case 'input':
      return values.some(value =>
        value === 'image' ? model.modalities.imageIn > 0
          : value === 'video' ? model.modalities.videoIn > 0
            : value === 'audio' ? model.modalities.audioIn > 0
              : false,
      )
    case 'output':
      return values.some(value =>
        value === 'image' ? model.modalities.imageOut > 0
          : value === 'video' ? model.modalities.videoOut > 0
            : value === 'world' ? model.modalities.worldOut > 0
              : false,
      )
    case 'context':
      return values.includes('1m') && hasLongContext(model)
    case 'feature':
      return values.some(value =>
        value === 'api' ? Boolean(model.api)
          : value === 'russian' ? supportsRussian(model)
            : value === 'free' ? model.monthlyPrice === 0
              : false,
      )
    default:
      return false
  }
}

function onlineYear(model: OnlineModel) {
  if (!model.createdAt) return 'none'
  const date = new Date(model.createdAt)
  return Number.isFinite(date.getTime()) ? String(date.getUTCFullYear()) : 'none'
}

function itemMatchesGroup(item: CatalogItem, group: FilterGroupId, values: string[]) {
  if (!values.length) return true
  if (group === 'task') return values.some(value => item.tasks.includes(value as ModelTask))
  if (item.source === 'editorial') {
    if (group === 'bench' || group === 'year') return false
    return editorialMatchesGroup(item.model, group, values)
  }
  if (group === 'bench') {
    if (values.includes('unverified') && item.model.results.some(result => !result.verified)) return true
    return (values.includes('verified') || values.includes('has')) && item.model.results.some(result => result.verified)
  }
  if (group === 'year') return values.includes(onlineYear(item.model))
  // Строгий фильтр: у онлайн-записи нет подтверждённых данных о тарифе, весах и форматах.
  return false
}

export function matchesActiveCatalogFilters(item: CatalogItem, filters: CatalogFilters) {
  return filterGroupOrder.every(group => itemMatchesGroup(item, group, filters[group]))
}

export interface CatalogFilterOptions {
  scope: CatalogScope
  query: string
  favoritesOnly: boolean
  favorites: string[]
  includeUnverified: boolean
}

export function filterCatalogItems(items: CatalogItem[], filters: CatalogFilters, options: CatalogFilterOptions) {
  return items.filter(item =>
    (options.scope === 'all' || item.source === options.scope) &&
    matchesCatalogQuery(item, options.query, options.includeUnverified) &&
    (!options.favoritesOnly || options.favorites.includes(item.uid)) &&
    matchesActiveCatalogFilters(item, filters),
  )
}

export interface FilterOption {
  value: string
  label: string
  count: number
}

export interface FilterGroupView {
  id: FilterGroupId
  label: string
  hint?: string
  primary: boolean
  options: FilterOption[]
}

export function buildFilterGroups(items: CatalogItem[], filters: CatalogFilters, options: CatalogFilterOptions): FilterGroupView[] {
  const baseItems = items.filter(item =>
    (options.scope === 'all' || item.source === options.scope) &&
    matchesCatalogQuery(item, options.query, options.includeUnverified) &&
    (!options.favoritesOnly || options.favorites.includes(item.uid)),
  )
  const groups: FilterGroupView[] = []
  for (const group of filterGroupOrder) {
    const meta = filterGroupMeta[group]
    if (options.scope === 'editorial' && meta.appliesTo === 'online') continue
    if (options.scope === 'online' && meta.appliesTo === 'editorial') continue
    const possibleValues = group === 'year'
      ? [...new Set([
          ...baseItems.flatMap(item => item.source === 'online' ? [onlineYear(item.model)] : []),
          ...filters.year,
        ])].sort((a, b) => {
          if (a === 'none') return 1
          if (b === 'none') return -1
          return Number(b) - Number(a)
        })
      : group === 'bench' && !options.includeUnverified
        ? staticOptionOrder.bench.filter(value => value !== 'unverified')
        : staticOptionOrder[group]
    const present = possibleValues.filter(value => baseItems.some(item => itemMatchesGroup(item, group, [value])))
    const selected = filters[group]
    const values = [...new Set([...present, ...selected.filter(value => possibleValues.includes(value))])]
    if (!values.length) continue
    const mapped: FilterOption[] = values.map(value => ({
      value,
      label: optionLabel(group, value),
      count: baseItems.filter(item => matchesActiveCatalogFilters(item, { ...filters, [group]: [value] })).length,
    }))
    if (group === 'year') {
      const none = mapped.find(option => option.value === 'none')
      if (none) {
        mapped.splice(mapped.indexOf(none), 1)
        mapped.push(none)
      }
    }
    const hint = options.scope === 'all' && meta.appliesTo === 'editorial'
      ? 'Только редакционный рейтинг: в онлайн-каталоге этих данных нет.'
      : options.scope === 'all' && meta.appliesTo === 'online'
        ? 'Только онлайн-каталог Hugging Face.'
        : undefined
    groups.push({ id: group, label: meta.label, hint, primary: meta.primary, options: mapped })
  }
  return groups
}

export interface ActiveFilterChip {
  group: FilterGroupId
  value: string
  label: string
}

export function activeFilterChips(filters: CatalogFilters): ActiveFilterChip[] {
  const chips: ActiveFilterChip[] = []
  for (const group of filterGroupOrder) {
    for (const value of filters[group]) {
      chips.push({ group, value, label: optionLabel(group, value) })
    }
  }
  return chips
}

export function formatDateRu(value?: string) {
  if (!value) return 'Нет данных'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return 'Нет данных'
  const day = String(date.getUTCDate()).padStart(2, '0')
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  return `${day}.${month}.${date.getUTCFullYear()}`
}

export function similarEditorialModels(models: AIModel[], current: AIModel) {
  const currentTasks = editorialTasksFor(current)
  return models
    .filter(model => model.id !== current.id)
    .map(model => {
      const tasks = editorialTasksFor(model)
      const shared = tasks.filter(task => currentTasks.includes(task)).length
      const sameAccess = model.access === current.access ? 1 : 0
      const sameTier = model.localTier === current.localTier ? 1 : 0
      const proximity = 1 - Math.abs(model.scores.intelligence - current.scores.intelligence) / 10
      return { model, score: shared * 3 + sameAccess + sameTier + proximity }
    })
    .sort((a, b) => b.score - a.score || b.model.scores.intelligence - a.model.scores.intelligence)
    .slice(0, 3)
    .map(item => item.model)
}

export function similarOnlineItems(items: OnlineCatalogItem[], current: OnlineCatalogItem) {
  return items
    .filter(item => item.uid !== current.uid)
    .map(item => {
      const shared = item.tasks.filter(task => current.tasks.includes(task)).length
      const benchmark = item.model.results.length ? 0.5 : 0
      return { item, score: shared * 3 + benchmark }
    })
    .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name))
    .slice(0, 4)
    .map(entry => entry.item)
}

export function relatedGuides(source: 'editorial' | 'online', tasks: ModelTask[], localTier?: number): GuideArticle[] {
  const slugs: string[] = []
  if (source === 'editorial' && localTier === 2) slugs.push('local-model-formats', 'open-models-weights-datasets')
  if (source === 'editorial' && localTier === 3) slugs.push('open-models-weights-datasets', 'choose-first-model')
  if (tasks.includes('code')) slugs.push('mcp-explained', 'ai-orchestrators')
  if (tasks.includes('image') || tasks.includes('video')) slugs.push('comfyui-node-workflows')
  if (tasks.includes('llm')) slugs.push('model-anatomy-context-benchmarks', 'documents-token-budget')
  if (source === 'online') slugs.push('open-models-weights-datasets', 'choose-first-model')
  slugs.push('thinking-mode')
  return [...new Set(slugs)]
    .map(slug => articles.find(article => article.slug === slug))
    .filter((article): article is GuideArticle => Boolean(article))
    .slice(0, 3)
}
