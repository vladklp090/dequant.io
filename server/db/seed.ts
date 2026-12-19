import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DatabaseSync } from 'node:sqlite'
import { articles as sourceArticles } from '../../src/data/articles.ts'
import { articleKnowledge } from '../../src/data/knowledge.ts'
import { models as sourceEditorialModels, type AIModel } from '../../src/data/models.ts'
import {
  listOnlineModels,
  modelTasks,
  readSnapshot,
  sources as onlineSources,
  type OnlineModel,
  type OnlineSnapshot,
  type Source as OnlineSource,
} from '../../src/data/onlineModels.ts'
import {
  editorialTasksFor,
  editorialVerifiedAt,
  hasLongContext,
  optionLabel,
  supportsRussian,
  taskTagLabels,
} from '../../src/lib/catalog.ts'
import { withTransaction } from './index.ts'
import { createRepositories, type CatalogAudit } from './repositories.ts'

/**
 * Seed каталога dequantLabs из текущих источников:
 *  - src/data/models.ts — 15 редакционных карточек;
 *  - public/data/online-models.json — снимок Hugging Face (484 уникальные онлайн-модели);
 *  - src/data/articles.ts — 11 статей базы знаний.
 *
 * Ничего не выдумывается: сервисы и тарифы строятся только из plan/price/monthlyPrice/api,
 * теги — из задач, возможностей и фильтров каталога, источники — из model.sources,
 * article.sources и описания онлайн-снимка (onlineModels.ts → sources).
 *
 * Seed идемпотентен: каталог пересобирается в одной транзакции; пользовательские
 * таблицы (users, external_identities, sessions, favorites, hardware_profiles)
 * не затрагиваются, кроме каскадного удаления избранного для исчезнувших моделей.
 */

export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))
export const ONLINE_SNAPSHOT_PATH = join(REPO_ROOT, 'public', 'data', 'online-models.json')
export const ONLINE_MODEL_PAGE_BASE = 'https://huggingface.co/'

export class SeedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SeedError'
  }
}

export interface SeedOptions {
  /** Момент seed (ISO); по умолчанию — текущее время. */
  now?: string
  /** Корень репозитория для поиска public/data/online-models.json. */
  repoRoot?: string
}

export interface SeedResult {
  models: number
  editorialModels: number
  onlineModels: number
  onlineSnapshotModels: number
  articles: number
  tags: number
  modelTags: number
  sources: number
  modelSources: number
  articleSources: number
  services: number
  plans: number
  variants: number
  durationMs: number
  audit: CatalogAudit
}

interface TagDef {
  id: string
  label: string
  kind: string
}

interface EditorialSeedRow {
  id: string
  kind: 'editorial'
  slug: string
  name: string
  company: string
  data: AIModel
  verifiedAt: string
  updatedAt: string
}

interface OnlineSeedRow {
  id: string
  kind: 'online'
  slug: string
  name: string
  company: string
  data: {
    id: string
    owner: string
    name: string
    tasks: OnlineModel['tasks']
    results: OnlineModel['results']
    createdAt: string | null
    sourceKeys: string[]
    sourceUrls: string[]
  }
  verifiedAt: string
  updatedAt: string
  sourceKeys: string[]
}

interface SourceDef {
  url: string
  label: string
  kind: string
  updatedAt: string
}

function assertHttpUrl(value: unknown, context: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new SeedError(`${context}: пустой URL источника`)
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new SeedError(`${context}: некорректный URL источника «${value}»`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SeedError(`${context}: источник должен быть http(s)-URL, получено «${value}»`)
  }
  return value.trim()
}

function articleDateToIso(updated: string, fallback: string): string {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(updated.trim())
  if (!match) return fallback
  const day = Number(match[1])
  const month = Number(match[2])
  const year = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return fallback
  return date.toISOString()
}

function snapshotSourceLabel(source: OnlineSource): string {
  if (source.benchmark) return `${source.benchmark} — лидерборд Hugging Face`
  const sort = source.key.split('/').pop()
  const sortLabel = sort === 'createdAt' ? 'новые модели' : 'популярные модели'
  return `Hugging Face: ${modelTasks[source.task]} — ${sortLabel}`
}

function onlineModelFromRow(model: OnlineModel): { owner: string; name: string } {
  const [owner, ...rest] = model.id.split('/')
  return { owner, name: rest.join('/') || model.id }
}

function loadSnapshot(repoRoot: string): OnlineSnapshot {
  const snapshotPath = join(repoRoot, 'public', 'data', 'online-models.json')
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(snapshotPath, 'utf8')) as unknown
  } catch (error) {
    throw new SeedError(
      `Не удалось прочитать онлайн-снимок ${snapshotPath}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const snapshot = readSnapshot(raw)
  if (!snapshot || typeof snapshot !== 'object' || !Object.keys(snapshot).length) {
    throw new SeedError(`Онлайн-снимок ${snapshotPath} пуст или имеет неверный формат`)
  }
  return snapshot
}

/**
 * Пересобирает каталог в БД. Требует применённых миграций и включённых внешних ключей.
 */
export function seedDatabase(db: DatabaseSync, options: SeedOptions = {}): SeedResult {
  const startedAt = Date.now()
  const now = options.now ?? new Date().toISOString()
  const repoRoot = options.repoRoot ?? REPO_ROOT
  const snapshot = loadSnapshot(repoRoot)
  const onlineModels = readOnlineModels(snapshot)

  const editorialModels = sourceEditorialModels
  const articles = sourceArticles
  if (!editorialModels.length) throw new SeedError('Нет редакционных моделей для импорта')
  if (!articles.length) throw new SeedError('Нет статей для импорта')

  // ── Проверка источников до записи ─────────────────────────────────────────
  const editorialUids = new Set<string>()
  for (const model of editorialModels) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(model.id)) throw new SeedError(`Некорректный id редакционной модели: ${model.id}`)
    const uid = `editorial:${model.id}`
    if (editorialUids.has(uid)) throw new SeedError(`Дублирующийся id редакционной модели: ${model.id}`)
    editorialUids.add(uid)
    if (!model.name || !model.company) throw new SeedError(`Редакционная модель ${model.id} без названия или компании`)
    if (!Array.isArray(model.sources) || !model.sources.length) throw new SeedError(`Редакционная модель ${model.id} без источников`)
    for (const source of model.sources) {
      assertHttpUrl(source.url, `Модель ${model.id}`)
      if (!source.label || !source.label.trim()) throw new SeedError(`Модель ${model.id}: источник без подписи`)
    }
  }
  const articleSlugs = new Set<string>()
  for (const article of articles) {
    if (articleSlugs.has(article.slug)) throw new SeedError(`Дублирующийся slug статьи: ${article.slug}`)
    articleSlugs.add(article.slug)
    if (!Array.isArray(article.sources)) throw new SeedError(`Статья ${article.slug} без списка источников`)
    for (const source of article.sources) {
      assertHttpUrl(source.url, `Статья ${article.slug}`)
      if (!source.label || !source.label.trim()) throw new SeedError(`Статья ${article.slug}: источник без подписи`)
    }
  }
  for (const source of onlineSources) {
    assertHttpUrl(source.url, `Онлайн-источник ${source.key}`)
    if (!snapshot[source.key]) throw new SeedError(`Онлайн-снимок не содержит источник ${source.key}`)
  }
  for (const model of onlineModels) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(model.id)) throw new SeedError(`Некорректный id онлайн-модели: ${model.id}`)
  }

  // ── Источники онлайн-снимка: ключ → { source, updatedAt } ─────────────────
  const onlineSourceByKey = new Map<string, OnlineSource>()
  for (const source of onlineSources) onlineSourceByKey.set(source.key, source)
  const onlineSourceKeysByModel = new Map<string, Set<string>>()
  for (const source of onlineSources) {
    const snapshotSource = snapshot[source.key]
    if (!snapshotSource) continue
    for (const entry of snapshotSource.entries) {
      const key = entry.id.toLowerCase()
      const set = onlineSourceKeysByModel.get(key) ?? new Set<string>()
      set.add(source.key)
      onlineSourceKeysByModel.set(key, set)
    }
  }

  // ── Модели ────────────────────────────────────────────────────────────────
  const editorialRows: EditorialSeedRow[] = editorialModels.map(model => ({
    id: `editorial:${model.id}`,
    kind: 'editorial',
    slug: `editorial/${model.id}`,
    name: model.name,
    company: model.company,
    data: model,
    verifiedAt: editorialVerifiedAt,
    updatedAt: editorialVerifiedAt,
  }))
  const onlineRows: OnlineSeedRow[] = onlineModels.map(model => {
    const { owner, name } = onlineModelFromRow(model)
    const sourceKeys = [...(onlineSourceKeysByModel.get(model.id.toLowerCase()) ?? new Set<string>())]
    sourceKeys.sort((a, b) => onlineSources.findIndex(item => item.key === a) - onlineSources.findIndex(item => item.key === b))
    const sourceUrls = sourceKeys.map(key => onlineSourceByKey.get(key)?.url ?? '')
    let verifiedAt = ''
    for (const key of sourceKeys) {
      const updatedAt = snapshot[key]?.updatedAt
      if (updatedAt && (!verifiedAt || Date.parse(updatedAt) > Date.parse(verifiedAt))) verifiedAt = updatedAt
    }
    return {
      id: `online:${model.id.toLowerCase()}`,
      kind: 'online',
      slug: `online/${model.id.toLowerCase()}`,
      name: model.id,
      company: owner,
      data: {
        id: model.id,
        owner,
        name,
        tasks: model.tasks,
        results: model.results,
        createdAt: model.createdAt ?? null,
        sourceKeys,
        sourceUrls,
      },
      verifiedAt: verifiedAt || now,
      updatedAt: verifiedAt || now,
      sourceKeys,
    }
  })

  const allModelIds = new Set<string>([...editorialRows.map(row => row.id), ...onlineRows.map(row => row.id)])
  const allSlugs = new Set<string>()
  for (const row of [...editorialRows, ...onlineRows]) {
    if (allSlugs.has(row.slug)) throw new SeedError(`Дублирующийся slug модели: ${row.slug}`)
    allSlugs.add(row.slug)
  }

  // ── Теги ──────────────────────────────────────────────────────────────────
  const tags = new Map<string, TagDef>()
  const tag = (id: string, label: string, kind: string): string => {
    if (!tags.has(id)) tags.set(id, { id, label, kind })
    return id
  }
  const editorialTagIds = new Map<string, string[]>()
  for (const row of editorialRows) {
    const model = row.data
    const ids: string[] = []
    const add = (id: string, label: string, kind: string) => {
      const tagId = tag(id, label, kind)
      if (!ids.includes(tagId)) ids.push(tagId)
    }
    for (const task of editorialTasksFor(model)) add(`task:${task}`, taskTagLabels[task] ?? modelTasks[task], 'task')
    if (hasLongContext(model)) add('context:1m', optionLabel('context', '1m'), 'context')
    add(`local:${model.localTier}`, optionLabel('local', String(model.localTier)), 'local')
    if (model.api) add('feature:api', optionLabel('feature', 'api'), 'feature')
    if (model.monthlyPrice === 0) add('feature:free', optionLabel('feature', 'free'), 'feature')
    if (supportsRussian(model)) add('feature:russian', optionLabel('feature', 'russian'), 'feature')
    if (model.modalities.videoIn > 0) add('input:video', optionLabel('input', 'video'), 'input')
    if (model.modalities.audioIn > 0) add('input:audio', optionLabel('input', 'audio'), 'input')
    if (model.modalities.imageIn > 0) add('input:image', optionLabel('input', 'image'), 'input')
    if (model.modalities.imageOut > 0) add('output:image', optionLabel('output', 'image'), 'output')
    if (model.modalities.videoOut > 0) add('output:video', optionLabel('output', 'video'), 'output')
    if (model.modalities.worldOut > 0) add('output:world', optionLabel('output', 'world'), 'output')
    add(`access:${model.access}`, optionLabel('access', model.access), 'access')
    editorialTagIds.set(row.id, ids)
  }
  const onlineTagIds = new Map<string, string[]>()
  for (const row of onlineRows) {
    const model = row.data
    const ids: string[] = []
    const add = (id: string, label: string, kind: string) => {
      const tagId = tag(id, label, kind)
      if (!ids.includes(tagId)) ids.push(tagId)
    }
    for (const task of model.tasks) add(`task:${task}`, taskTagLabels[task] ?? modelTasks[task], 'task')
    if (model.results.some(result => result.verified)) add('bench:verified', optionLabel('bench', 'verified'), 'bench')
    if (model.results.some(result => !result.verified)) add('bench:unverified', optionLabel('bench', 'unverified'), 'bench')
    if (model.createdAt) {
      const year = new Date(model.createdAt).getUTCFullYear()
      if (Number.isFinite(year) && year >= 2000 && year <= 2100) add(`year:${year}`, optionLabel('year', String(year)), 'year')
    }
    onlineTagIds.set(row.id, ids)
  }

  // ── Сервисы и тарифы (только по явным полям plan/price/monthlyPrice/api) ──
  const serviceRows: { id: string; modelId: string; name: string; kind: string; data: unknown; position: number }[] = []
  const planRows: {
    id: string
    serviceId: string
    modelId: string
    name: string
    kind: 'subscription' | 'api'
    priceText: string | null
    monthlyPrice: number | null
    currency: string | null
    apiInput: number | null
    apiOutput: number | null
    apiNote: string | null
    data: unknown
    position: number
  }[] = []
  for (const row of editorialRows) {
    const model = row.data
    const serviceId = `${row.id}:service`
    serviceRows.push({
      id: serviceId,
      modelId: row.id,
      name: model.accessLabel,
      kind: model.access,
      position: 0,
      data: {
        access: model.access,
        accessLabel: model.accessLabel,
        plan: model.plan,
        price: model.price,
        monthlyPrice: model.monthlyPrice,
        quota: model.quota,
        context: model.context,
        fileLimit: model.fileLimit,
      },
    })
    planRows.push({
      id: `${row.id}:plan:subscription`,
      serviceId,
      modelId: row.id,
      name: model.plan,
      kind: 'subscription',
      priceText: model.price,
      monthlyPrice: model.monthlyPrice,
      currency: /\$/.test(model.price) ? 'USD' : null,
      apiInput: null,
      apiOutput: null,
      apiNote: null,
      position: 0,
      data: {
        plan: model.plan,
        price: model.price,
        monthlyPrice: model.monthlyPrice,
        quota: model.quota,
      },
    })
    if (model.api) {
      planRows.push({
        id: `${row.id}:plan:api`,
        serviceId,
        modelId: row.id,
        name: 'API за токены',
        kind: 'api',
        priceText: `$${model.api.input} / $${model.api.output} за 1M токенов`,
        monthlyPrice: null,
        currency: 'USD',
        apiInput: model.api.input,
        apiOutput: model.api.output,
        apiNote: model.api.note ?? null,
        position: 1,
        data: { ...model.api, unit: 'USD за 1M токенов', input: model.api.input, output: model.api.output },
      })
    }
  }

  // ── Запись в БД ───────────────────────────────────────────────────────────
  const upsertModel = db.prepare(`
    INSERT INTO models (id, kind, slug, name, company, data, verified_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      kind = excluded.kind,
      slug = excluded.slug,
      name = excluded.name,
      company = excluded.company,
      data = excluded.data,
      verified_at = excluded.verified_at,
      updated_at = excluded.updated_at
  `)
  const upsertTag = db.prepare(`
    INSERT INTO tags (id, label, kind, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET label = excluded.label, kind = excluded.kind
  `)
  const upsertArticle = db.prepare(`
    INSERT INTO articles (slug, title, short_title, description, category, section, updated, reading_time, data, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(slug) DO UPDATE SET
      title = excluded.title,
      short_title = excluded.short_title,
      description = excluded.description,
      category = excluded.category,
      section = excluded.section,
      updated = excluded.updated,
      reading_time = excluded.reading_time,
      data = excluded.data,
      updated_at = excluded.updated_at
  `)
  // Первый встретившийся URL задаёт подпись и kind; повторное использование обновляет дату.
  const upsertSource = db.prepare(`
    INSERT INTO sources (url, label, kind, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(url) DO UPDATE SET updated_at = excluded.updated_at
  `)
  const selectSourceId = db.prepare('SELECT id FROM sources WHERE url = ?')
  const insertModelSource = db.prepare('INSERT OR IGNORE INTO model_sources (model_id, source_id, relation, position) VALUES (?, ?, ?, ?)')
  const insertArticleSource = db.prepare('INSERT OR IGNORE INTO article_sources (article_slug, source_id, position) VALUES (?, ?, ?)')
  const insertModelTag = db.prepare('INSERT OR IGNORE INTO model_tags (model_id, tag_id, position) VALUES (?, ?, ?)')
  const insertService = db.prepare(`
    INSERT INTO services (id, model_id, name, kind, data, position, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertPlan = db.prepare(`
    INSERT INTO plans (id, service_id, model_id, name, kind, price_text, monthly_price, currency, api_input, api_output, api_note, data, position, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const sourceIdByUrl = new Map<string, number>()
  const ensureSource = (def: SourceDef): number => {
    const existing = sourceIdByUrl.get(def.url)
    if (existing !== undefined) return existing
    upsertSource.run(def.url, def.label, def.kind, now, def.updatedAt)
    const row = selectSourceId.get(def.url) as { id?: unknown } | undefined
    if (!row || row.id === undefined) throw new SeedError(`Не удалось получить id источника ${def.url}`)
    const id = Number(row.id)
    sourceIdByUrl.set(def.url, id)
    return id
  }

  let modelTagsCount = 0
  let modelSourcesCount = 0
  let articleSourcesCount = 0

  withTransaction(db, () => {
    // 1. Модели и статьи (upsert).
    for (const row of editorialRows) {
      upsertModel.run(row.id, row.kind, row.slug, row.name, row.company, JSON.stringify(row.data), row.verifiedAt, now, row.updatedAt)
    }
    for (const row of onlineRows) {
      upsertModel.run(row.id, row.kind, row.slug, row.name, row.company, JSON.stringify(row.data), row.verifiedAt, now, row.updatedAt)
    }
    for (const article of articles) {
      const knowledge = articleKnowledge[article.slug]
      const section = knowledge?.primary ?? null
      const updatedAt = articleDateToIso(article.updated, now)
      const payload = {
        ...article,
        section,
        sections: knowledge?.sections ?? [],
        topics: knowledge?.topics ?? [],
        tools: knowledge?.tools ?? [],
        models: knowledge?.models ?? [],
        terms: knowledge?.terms ?? [],
        related: knowledge?.related ?? [],
      }
      upsertArticle.run(
        article.slug,
        article.title,
        article.shortTitle,
        article.description,
        article.category,
        section,
        article.updated,
        article.readingTime,
        JSON.stringify(payload),
        now,
        updatedAt,
      )
    }

    // 2. Чистим каталог от исчезнувших записей и пересобираем связи.
    //    Пользовательские таблицы не трогаем; избранное на исчезнувшие модели удалится каскадом.
    const ids = [...allModelIds]
    const placeholders = ids.map(() => '?').join(', ')
    db.prepare(`DELETE FROM models WHERE id NOT IN (${placeholders})`).run(...ids)
    db.prepare('DELETE FROM tags WHERE id NOT IN (' + [...tags.keys()].map(() => '?').join(', ') + ')').run(...tags.keys())
    db.prepare('DELETE FROM articles WHERE slug NOT IN (' + [...articleSlugs].map(() => '?').join(', ') + ')').run(...articleSlugs)
    db.prepare('DELETE FROM model_tags').run()
    db.prepare('DELETE FROM model_sources').run()
    db.prepare('DELETE FROM article_sources').run()
    db.prepare('DELETE FROM plans').run()
    db.prepare('DELETE FROM services').run()

    // 3. Теги.
    for (const def of tags.values()) upsertTag.run(def.id, def.label, def.kind, now)

    // 4. Связи модель—тег.
    for (const row of editorialRows) {
      const tids = editorialTagIds.get(row.id) ?? []
      tids.forEach((tagId, position) => {
        insertModelTag.run(row.id, tagId, position)
        modelTagsCount += 1
      })
    }
    for (const row of onlineRows) {
      const tids = onlineTagIds.get(row.id) ?? []
      tids.forEach((tagId, position) => {
        insertModelTag.run(row.id, tagId, position)
        modelTagsCount += 1
      })
    }

    // 5. Источники и связи.
    for (const row of editorialRows) {
      row.data.sources.forEach((source, position) => {
        const sourceId = ensureSource({ url: source.url.trim(), label: source.label.trim(), kind: 'model', updatedAt: now })
        insertModelSource.run(row.id, sourceId, 'editorial', position)
        modelSourcesCount += 1
      })
    }
    for (const article of articles) {
      article.sources.forEach((source, position) => {
        const sourceId = ensureSource({ url: source.url.trim(), label: source.label.trim(), kind: 'article', updatedAt: now })
        insertArticleSource.run(article.slug, sourceId, position)
        articleSourcesCount += 1
      })
    }
    for (const source of onlineSources) {
      const snapshotSource = snapshot[source.key]
      if (!snapshotSource) continue
      const sourceId = ensureSource({
        url: source.url,
        label: snapshotSourceLabel(source),
        kind: 'online_snapshot',
        updatedAt: snapshotSource.updatedAt,
      })
      const seen = new Set<string>()
      for (const entry of snapshotSource.entries) {
        const modelId = `online:${entry.id.toLowerCase()}`
        if (!allModelIds.has(modelId) || seen.has(modelId)) continue
        seen.add(modelId)
        insertModelSource.run(modelId, sourceId, 'online_snapshot', onlineSources.indexOf(source))
        modelSourcesCount += 1
      }
    }
    for (const row of onlineRows) {
      const sourceId = ensureSource({
        url: `${ONLINE_MODEL_PAGE_BASE}${row.data.id}`,
        label: `Hugging Face: ${row.data.id}`,
        kind: 'online_model',
        updatedAt: row.updatedAt,
      })
      insertModelSource.run(row.id, sourceId, 'online_model', 0)
      modelSourcesCount += 1
    }
    // Источники, на которые больше никто не ссылается, удаляем.
    db.prepare(`
      DELETE FROM sources WHERE id NOT IN (
        SELECT source_id FROM model_sources UNION SELECT source_id FROM article_sources
      )
    `).run()

    // 6. Сервисы и тарифы.
    for (const service of serviceRows) {
      insertService.run(service.id, service.modelId, service.name, service.kind, JSON.stringify(service.data), service.position, now, now)
    }
    for (const plan of planRows) {
      insertPlan.run(
        plan.id,
        plan.serviceId,
        plan.modelId,
        plan.name,
        plan.kind,
        plan.priceText,
        plan.monthlyPrice,
        plan.currency,
        plan.apiInput,
        plan.apiOutput,
        plan.apiNote,
        JSON.stringify(plan.data),
        plan.position,
        now,
        now,
      )
    }
  })

  const repositories = createRepositories(db)
  const audit = repositories.catalog.audit()
  if (!audit.integrityOk) {
    throw new SeedError(
      `Нарушена целостность каталога после seed: дубли slug=${audit.duplicateSlugs}, без тегов=${audit.modelsWithoutTags}, без источников=${audit.modelsWithoutSources}, FK-нарушений=${audit.foreignKeyViolations}`,
    )
  }
  if (audit.models !== editorialRows.length + onlineRows.length) {
    throw new SeedError(`Ожидалось ${editorialRows.length + onlineRows.length} моделей, в БД ${audit.models}`)
  }
  if (audit.articles !== articles.length) throw new SeedError(`Ожидалось ${articles.length} статей, в БД ${audit.articles}`)
  if (audit.tags !== tags.size) throw new SeedError(`Ожидалось ${tags.size} тегов, в БД ${audit.tags}`)
  if (audit.modelTags !== modelTagsCount) throw new SeedError(`Связей model_tags: ожидалось ${modelTagsCount}, в БД ${audit.modelTags}`)
  if (audit.modelSources !== modelSourcesCount) throw new SeedError(`Связей model_sources: ожидалось ${modelSourcesCount}, в БД ${audit.modelSources}`)
  if (audit.articleSources !== articleSourcesCount) throw new SeedError(`Связей article_sources: ожидалось ${articleSourcesCount}, в БД ${audit.articleSources}`)

  return {
    models: audit.models,
    editorialModels: audit.editorialModels,
    onlineModels: audit.onlineModels,
    onlineSnapshotModels: onlineModels.length,
    articles: audit.articles,
    tags: audit.tags,
    modelTags: audit.modelTags,
    sources: audit.sources,
    modelSources: audit.modelSources,
    articleSources: audit.articleSources,
    services: audit.services,
    plans: audit.plans,
    variants: audit.variants,
    durationMs: Date.now() - startedAt,
    audit,
  }
}

function readOnlineModels(snapshot: OnlineSnapshot): OnlineModel[] {
  return listOnlineModels(snapshot)
}
