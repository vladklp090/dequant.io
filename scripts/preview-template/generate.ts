/**
 * Ядро генератора индивидуальных preview-страниц dequantLabs.
 *
 * Читает собранный `dist/` (index.html + data/models.json + data/online-models.json)
 * и актуальные статьи из `src/data/articles.ts`, после чего пишет:
 *   - `models/<id>/index.html`                  — 15 редакционных моделей;
 *   - `models/online/<owner>/<repo>/index.html` — 484 онлайн-модели (путь в нижнем регистре);
 *   - `learn/articles/<slug>/index.html`        — 11 статей;
 *   - `sitemap.xml` и `robots.txt`;
 *   - при необходимости — индивидуальные OG-карточки 1200×630 в `public/og/` и `dist/og/`.
 *
 * Старые hash-ссылки (`/#/models?model=...`, `/#/learn/articles/<slug>`) не меняются:
 * preview-страницы лишь перенаправляют на них, а `dist/index.html` и ассеты не трогаются.
 *
 * Запуск из CLI: `scripts/generate-previews.mjs`.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { articles as sourceArticles, type GuideArticle } from '../../src/data/articles.ts'
import { listOnlineModels, modelTasks, type ModelTask, type OnlineModel, type OnlineSnapshot } from '../../src/data/onlineModels.ts'
import type { AIModel } from '../../src/data/models.ts'
import {
  DEFAULT_OG_IMAGE_ALT,
  formatDateRu,
  isoDate,
  isoDateFromRu,
  renderPreviewPage,
  renderRobots,
  renderSitemap,
  truncateAtWord,
  type PreviewKind,
  type SitemapEntry,
} from './page.ts'
import { buildArticleOgCardHtml, buildModelOgCardHtml, loadOgCardAssets, type OgArticle, type OgModel } from './og-card.ts'

export const DEFAULT_SITE_URL = 'https://dequantlabs.ru'

const DEFAULT_APP_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const OG_WIDTH = 1200
const OG_HEIGHT = 630

const SAFE_EDITORIAL_ID = /^[a-z0-9][a-z0-9._-]*$/
const SAFE_ONLINE_SEGMENT = /^[a-z0-9][a-z0-9._-]*$/
const SAFE_ARTICLE_SLUG = /^[a-z0-9][a-z0-9-]*$/
const TASK_ORDER = Object.keys(modelTasks) as ModelTask[]

export interface GeneratePreviewsOptions {
  /** Каталог собранного dist (обязателен). */
  distDir: string
  /** Корень приложения (по умолчанию — каталог app/ рядом со скриптом). */
  appRoot?: string
  /** Публичный базовый URL; по умолчанию env VITE_SITE_URL / SITE_URL или https://dequantlabs.ru. */
  siteUrl?: string
  /** false = --no-images: не использовать индивидуальные картинки, только общую og-cover.png. */
  images?: boolean
  /** Перегенерировать OG-карточки через Chrome, даже если файлы уже есть. */
  forceImages?: boolean
  /** Подмена статей (для тестов безопасности); по умолчанию — src/data/articles.ts. */
  articles?: readonly GuideArticle[]
  /** Каталог исходных OG-карточек (по умолчанию public/og). */
  ogSourceDir?: string
  /** Каталог OG-карточек в dist (по умолчанию dist/og). */
  ogDistDir?: string
  chromePath?: string
  log?: (message: string) => void
}

export interface PreviewPageInfo {
  kind: PreviewKind
  /** Редакционная модель — id; онлайн — исходный id `owner/repo`; статья — slug. */
  id: string
  slug: string
  displayName: string
  title: string
  description: string
  /** Путь на сайте, всегда с завершающим слэшем: `/models/openai-astra/`. */
  urlPath: string
  /** Путь файла относительно dist: `models/openai-astra/index.html`. */
  relativePath: string
  outputFile: string
  canonicalUrl: string
  redirectTarget: string
  ogType: 'website' | 'article'
  imageUrl: string
  imageVariant: 'individual' | 'cover'
  imageAlt: string
  lastmod?: string
}

export interface SkippedEntry {
  kind: PreviewKind
  id: string
  reason: string
}

export interface ImageFailure {
  kind: 'models' | 'articles'
  slug: string
  reason: string
}

export interface PreviewImageSummary {
  mode: 'individual' | 'cover'
  individual: number
  cover: number
  generated: number
  reused: number
  failed: ImageFailure[]
}

export interface GeneratePreviewsResult {
  siteUrl: string
  basePath: string
  distDir: string
  counts: { editorial: number; online: number; articles: number; total: number }
  pages: PreviewPageInfo[]
  skipped: SkippedEntry[]
  sitemap: { file: string; urls: number; locs: string[] }
  robots: { file: string; sitemapUrl: string }
  images: PreviewImageSummary
  generatedFiles: string[]
}

export interface NormalizedSiteUrl {
  /** Без завершающего слэша: `https://dequantlabs.ru` или `https://example.org/dequant`. */
  siteUrl: string
  origin: string
  /** '' для корня домена или '/dequant' для подпапки. */
  basePath: string
}

/** Нормализует публичный URL сайта (без завершающего слэша; путь подпапки сохраняется). */
export function normalizeSiteUrl(input: string | null | undefined): NormalizedSiteUrl {
  const raw = String(input ?? '').trim() || DEFAULT_SITE_URL
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error(`Некорректный siteUrl: ${raw}. Ожидается абсолютный URL, например https://dequantlabs.ru`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`siteUrl должен начинаться с http:// или https://: ${raw}`)
  }
  if (parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw new Error(`siteUrl не должен содержать query, hash или учётные данные: ${raw}`)
  }
  const pathname = parsed.pathname.replace(/\/+$/, '')
  const basePath = pathname === '/' || pathname === '' ? '' : pathname
  return { siteUrl: `${parsed.origin}${basePath}`, origin: parsed.origin, basePath }
}

/** Значение siteUrl из окружения (VITE_SITE_URL → SITE_URL → https://dequantlabs.ru). */
export function resolveSiteUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.VITE_SITE_URL || env.SITE_URL || '').trim() || DEFAULT_SITE_URL
}

/** Значение для `?model=`: `:` и `/` оставляем читаемыми, остальное URL-кодируем. */
function encodeQueryValue(value: string): string {
  return encodeURIComponent(value).replace(/%3A/gi, ':').replace(/%2F/gi, '/')
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

function capitalizeFirst(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value
}

/** Описание редакционной модели: bestFor + доступ + цена, кратко (≤ 180 символов). */
export function editorialDescription(model: Pick<AIModel, 'bestFor' | 'price' | 'accessLabel'>): string {
  const parts = [text(model.bestFor), text(model.accessLabel), capitalizeFirst(text(model.price))]
    .filter(Boolean)
    .map(part => part.replace(/[.\s]+$/u, ''))
    .filter(Boolean)
  if (!parts.length) return 'Модель из редакционного каталога dequantLabs.'
  return truncateAtWord(`${parts.join('. ')}.`, 180)
}

/** Описание онлайн-модели по ТЗ: задачи, дата появления и честное «Нет данных» про лицензию/память/цену. */
export function onlineDescription(model: Pick<OnlineModel, 'tasks' | 'createdAt'>): string {
  const tasks = [...model.tasks]
    .sort((a, b) => TASK_ORDER.indexOf(a) - TASK_ORDER.indexOf(b))
    .map(task => modelTasks[task] ?? String(task))
    .join(', ')
  return `Онлайн-каталог Hugging Face: ${tasks || 'задачи не указаны'}. Дата появления: ${formatDateRu(model.createdAt)}. Лицензия, требования к памяти и стоимость — Нет данных.`
}

/** Описание статьи: description, обрезанный по границе слова до ~180 символов. */
export function articleDescription(article: Pick<GuideArticle, 'description'>): string {
  return truncateAtWord(article.description, 180)
}

interface DraftPage {
  kind: PreviewKind
  id: string
  slug: string
  displayName: string
  title: string
  description: string
  kicker: string
  linkLabel: string
  urlPath: string
  relativePath: string
  canonicalUrl: string
  redirectTarget: string
  ogType: 'website' | 'article'
  imageAltIndividual: string
  lastmod?: string
  og?: { dir: 'models' | 'articles'; slug: string; model?: AIModel; article?: GuideArticle }
}

function editorialOgAlt(model: Pick<AIModel, 'name' | 'bestFor'>): string {
  return `dequantLabs — ${model.name}: ${model.bestFor}`
}

function articleOgAlt(article: Pick<GuideArticle, 'shortTitle'>): string {
  return `dequantLabs — ${article.shortTitle}`
}

function onlineOgAlt(id: string): string {
  return `dequantLabs — онлайн-каталог Hugging Face: ${id}`
}

/** Проверяет, что PNG — карточка 1200×630 (защита от битых/чужих файлов). */
function isCardPng(filePath: string): boolean {
  try {
    const stat = statSync(filePath)
    if (!stat.isFile() || stat.size < 24 || stat.size > 12 * 1024 * 1024) return false
    const header = readFileSync(filePath).subarray(0, 24)
    if (header.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return false
    return header.readUInt32BE(16) === OG_WIDTH && header.readUInt32BE(20) === OG_HEIGHT
  } catch {
    return false
  }
}

function copyIfChanged(source: string, target: string): void {
  mkdirSync(dirname(target), { recursive: true })
  copyFileSync(source, target)
}

/** Допустимый путь preview-файла внутри dist (защита от перезаписи index.html/ассетов и выхода за dist). */
function outputFileFor(distRoot: string, relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, '/')
  if (normalized.includes('..')) throw new Error(`Недопустимый путь preview-файла (..): ${relativePath}`)
  const allowed = /^(?:models\/[a-z0-9][a-z0-9._-]*|models\/online\/[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*|learn\/articles\/[a-z0-9][a-z0-9-]*)\/index\.html$/
  if (!allowed.test(normalized)) throw new Error(`Недопустимый путь preview-файла: ${relativePath}`)
  const root = resolve(distRoot)
  const filePath = resolve(root, ...normalized.split('/'))
  if (filePath === root || !filePath.startsWith(root + sep)) throw new Error(`Путь выходит за пределы dist: ${relativePath}`)
  return filePath
}

interface ModelsPayload {
  models: AIModel[]
  verifiedAt?: string
}

function loadModelsPayload(distRoot: string, appRoot: string, log: (message: string) => void): ModelsPayload {
  const candidates = [join(distRoot, 'data', 'models.json'), join(appRoot, 'public', 'data', 'models.json')]
  const file = candidates.find(candidate => existsSync(candidate))
  if (!file) throw new Error(`Не найден models.json (искали: ${candidates.join(', ')}). Сначала выполните vite build.`)
  if (file !== candidates[0]) log(`[previews] dist/data/models.json не найден — использую ${file}`)
  let payload: unknown
  try {
    payload = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`Не удалось разобрать ${file}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const list = Array.isArray(payload) ? payload : (payload as { models?: unknown } | null)?.models
  if (!Array.isArray(list)) throw new Error(`models.json не содержит массива моделей: ${file}`)
  const verifiedAt = !Array.isArray(payload) && payload && typeof (payload as { verifiedAt?: unknown }).verifiedAt === 'string'
    ? (payload as { verifiedAt: string }).verifiedAt
    : undefined
  return { models: list as AIModel[], verifiedAt }
}

function loadOnlineSnapshot(distRoot: string, appRoot: string, log: (message: string) => void): { snapshot: OnlineSnapshot; latestUpdatedAt?: string } {
  const candidates = [join(distRoot, 'data', 'online-models.json'), join(appRoot, 'public', 'data', 'online-models.json')]
  const file = candidates.find(candidate => existsSync(candidate))
  if (!file) throw new Error(`Не найден online-models.json (искали: ${candidates.join(', ')}). Сначала выполните vite build.`)
  if (file !== candidates[0]) log(`[previews] dist/data/online-models.json не найден — использую ${file}`)
  let payload: unknown
  try {
    payload = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`Не удалось разобрать ${file}: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error(`online-models.json должен быть объектом-снимком: ${file}`)
  const snapshot = payload as OnlineSnapshot
  for (const [key, source] of Object.entries(snapshot)) {
    if (!source || typeof source !== 'object' || !Array.isArray(source.entries)) {
      throw new Error(`Некорректный источник онлайн-снимка «${key}» в ${file}: нет массива entries`)
    }
  }
  const latest = Object.values(snapshot)
    .map(source => source.updatedAt)
    .filter((value): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value)))
    .sort()
    .at(-1)
  return { snapshot, latestUpdatedAt: latest }
}

function isSafeEditorialId(id: unknown): id is string {
  return typeof id === 'string' && id !== 'online' && !id.includes('..') && SAFE_EDITORIAL_ID.test(id)
}

function isSafeArticleSlug(slug: unknown): slug is string {
  return typeof slug === 'string' && SAFE_ARTICLE_SLUG.test(slug)
}

function parseOnlineModel(model: OnlineModel): { lowerId: string; owner: string; repo: string } | null {
  if (typeof model.id !== 'string') return null
  const lowerId = model.id.toLowerCase()
  const parts = lowerId.split('/')
  if (parts.length !== 2) return null
  const [owner, repo] = parts
  if (owner.includes('..') || repo.includes('..')) return null
  if (!SAFE_ONLINE_SEGMENT.test(owner) || !SAFE_ONLINE_SEGMENT.test(repo)) return null
  return { lowerId, owner, repo }
}

function buildDrafts(options: {
  models: AIModel[]
  articles: readonly GuideArticle[]
  online: OnlineModel[]
  siteUrl: string
  basePath: string
  verifiedAt?: string
  latestSnapshotAt?: string
  skipped: SkippedEntry[]
  usedPaths: Set<string>
}): DraftPage[] {
  const { models, articles, online, siteUrl, basePath, verifiedAt, latestSnapshotAt, skipped, usedPaths } = options
  const drafts: DraftPage[] = []
  const claimed = (relativePath: string, kind: PreviewKind, id: string): boolean => {
    const key = relativePath.toLowerCase()
    if (usedPaths.has(key)) {
      skipped.push({ kind, id, reason: 'дубликат пути preview' })
      return false
    }
    usedPaths.add(key)
    return true
  }

  // 1. Редакционные модели: /models/<id>/
  for (const model of models) {
    const id = (model as { id?: unknown }).id
    if (!isSafeEditorialId(id)) {
      skipped.push({ kind: 'editorial', id: String(id ?? ''), reason: 'недопустимый id редакционной модели' })
      continue
    }
    const relativePath = `models/${id}/index.html`
    if (!claimed(relativePath, 'editorial', id)) continue
    const urlPath = `/models/${encodeURIComponent(id)}/`
    const redirectTarget = `${basePath}/#/models?model=${encodeQueryValue(id)}`
    const name = text(model.name) || id
    drafts.push({
      kind: 'editorial',
      id,
      slug: id,
      displayName: name,
      title: `${name} — dequantLabs`,
      description: editorialDescription(model),
      kicker: `Модель · ${text(model.company)}`,
      linkLabel: 'Открыть карточку модели',
      urlPath,
      relativePath,
      canonicalUrl: `${siteUrl}${urlPath}`,
      redirectTarget,
      ogType: 'website',
      imageAltIndividual: editorialOgAlt(model),
      lastmod: isoDate(verifiedAt),
      og: { dir: 'models', slug: id, model },
    })
  }

  // 2. Статьи: /learn/articles/<slug>/
  for (const article of articles) {
    const slug = (article as { slug?: unknown }).slug
    if (!isSafeArticleSlug(slug)) {
      skipped.push({ kind: 'article', id: String(slug ?? ''), reason: 'недопустимый slug статьи' })
      continue
    }
    const relativePath = `learn/articles/${slug}/index.html`
    if (!claimed(relativePath, 'article', slug)) continue
    const urlPath = `/learn/articles/${encodeURIComponent(slug)}/`
    const redirectTarget = `${basePath}/#/learn/articles/${encodeURIComponent(slug)}`
    const shortTitle = text(article.shortTitle) || text(article.title) || slug
    drafts.push({
      kind: 'article',
      id: slug,
      slug,
      displayName: shortTitle,
      title: `${shortTitle} — dequantLabs`,
      description: articleDescription(article),
      kicker: `Статья · ${text(article.category)} · ${Number(article.readingTime) || 0} мин`,
      linkLabel: 'Читать статью',
      urlPath,
      relativePath,
      canonicalUrl: `${siteUrl}${urlPath}`,
      redirectTarget,
      ogType: 'article',
      imageAltIndividual: articleOgAlt(article),
      lastmod: isoDateFromRu(article.updated),
      og: { dir: 'articles', slug, article },
    })
  }

  // 3. Онлайн-каталог: /models/online/<owner>/<repo>/ (id в нижнем регистре).
  for (const model of online) {
    const parsed = parseOnlineModel(model)
    if (!parsed) {
      skipped.push({ kind: 'online', id: String(model?.id ?? ''), reason: 'недопустимый id онлайн-модели' })
      continue
    }
    const { lowerId, owner, repo } = parsed
    const relativePath = `models/online/${owner}/${repo}/index.html`
    if (!claimed(relativePath, 'online', model.id)) continue
    const urlPath = `/models/online/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/`
    const redirectTarget = `${basePath}/#/models?model=${encodeQueryValue(`online:${lowerId}`)}`
    drafts.push({
      kind: 'online',
      id: model.id,
      slug: lowerId,
      displayName: model.id,
      title: `${model.id} — dequantLabs`,
      description: onlineDescription(model),
      kicker: `Онлайн-каталог Hugging Face · ${owner}`,
      linkLabel: 'Открыть модель в каталоге',
      urlPath,
      relativePath,
      canonicalUrl: `${siteUrl}${urlPath}`,
      redirectTarget,
      ogType: 'website',
      imageAltIndividual: onlineOgAlt(model.id),
      lastmod: isoDate(latestSnapshotAt),
    })
  }

  return drafts
}

interface OgJob {
  kind: 'models' | 'articles'
  slug: string
  outputFile: string
  distFile: string
  html: string
}

interface OgRenderResult {
  available: boolean
  reason?: string
  rendered?: string[]
  failed?: Array<{ kind: string; slug: string; reason: string }>
}

interface OgRendererModule {
  renderOgCards?: (jobs: OgJob[], opts?: { log?: (message: string) => void; chromePath?: string }) => Promise<OgRenderResult>
}

/**
 * Генерирует preview-страницы, sitemap, robots и (при необходимости) OG-картинки.
 * Не трогает `dist/index.html`, `dist/assets/**` и `dist/data/**`.
 */
export async function generatePreviews(options: GeneratePreviewsOptions): Promise<GeneratePreviewsResult> {
  const log = options.log ?? (() => {})
  const appRoot = resolve(options.appRoot ?? DEFAULT_APP_ROOT)
  const distRoot = resolve(options.distDir)
  const normalized = normalizeSiteUrl(options.siteUrl ?? resolveSiteUrl(process.env))
  const { siteUrl, basePath } = normalized
  const imagesMode = options.images !== false
  const forceImages = Boolean(options.forceImages) && imagesMode
  const ogSourceDir = resolve(options.ogSourceDir ?? join(appRoot, 'public', 'og'))
  const ogDistDir = resolve(options.ogDistDir ?? join(distRoot, 'og'))

  const indexPath = join(distRoot, 'index.html')
  if (!existsSync(indexPath)) {
    throw new Error(`dist/index.html не найден: ${indexPath}. Сначала выполните vite build, затем генератор превью.`)
  }

  const modelsPayload = loadModelsPayload(distRoot, appRoot, log)
  const { snapshot, latestUpdatedAt } = loadOnlineSnapshot(distRoot, appRoot, log)
  const articles = options.articles ?? sourceArticles
  const onlineModels = listOnlineModels(snapshot).sort((a, b) => {
    const left = a.id.toLowerCase()
    const right = b.id.toLowerCase()
    return left < right ? -1 : left > right ? 1 : 0
  })

  const skipped: SkippedEntry[] = []
  const usedPaths = new Set<string>()
  const drafts = buildDrafts({
    models: modelsPayload.models,
    articles,
    online: onlineModels,
    siteUrl,
    basePath,
    verifiedAt: modelsPayload.verifiedAt,
    latestSnapshotAt: latestUpdatedAt,
    skipped,
    usedPaths,
  })
  if (!drafts.length) {
    throw new Error('Не сгенерировано ни одной preview-страницы: проверьте models.json, online-models.json и articles.ts')
  }

  // ── OG-картинки: индивидуальные для редакционных моделей и статей ──────────
  const individualFiles = new Map<string, string>() // `${dir}/${slug}` → dist-файл
  const failedImages: ImageFailure[] = []
  const imageStats = { generated: 0, reused: 0 }
  let mode: PreviewImageSummary['mode'] = 'cover'

  if (imagesMode) {
    const pending: Array<{ kind: 'models' | 'articles'; slug: string; outputFile: string; distFile: string; model?: AIModel; article?: GuideArticle }> = []
    for (const draft of drafts) {
      if (!draft.og) continue
      const { dir, slug } = draft.og
      const key = `${dir}/${slug}`
      const sourceFile = join(ogSourceDir, dir, `${slug}.png`)
      const distFile = join(ogDistDir, dir, `${slug}.png`)
      if (!forceImages) {
        if (isCardPng(distFile)) {
          individualFiles.set(key, distFile)
          imageStats.reused += 1
          continue
        }
        if (isCardPng(sourceFile)) {
          copyIfChanged(sourceFile, distFile)
          individualFiles.set(key, distFile)
          imageStats.reused += 1
          continue
        }
      }
      pending.push({ kind: dir, slug, outputFile: sourceFile, distFile, model: draft.og.model, article: draft.og.article })
    }

    if (pending.length) {
      log(`[previews] OG-карточек нет: ${pending.length} шт. — пробую сгенерировать через headless Chrome`)
      let renderer: OgRendererModule | null = null
      try {
        const rendererUrl = new URL('./og-render.mjs', import.meta.url).href
        renderer = await import(rendererUrl) as OgRendererModule
      } catch (error) {
        const reason = `не удалось загрузить рендерер OG: ${error instanceof Error ? error.message : String(error)}`
        for (const item of pending) failedImages.push({ kind: item.kind, slug: item.slug, reason })
        log(`[previews] ${reason} — использую og-cover.png`)
      }
      if (renderer?.renderOgCards) {
        const modelJobs = pending.filter(item => item.kind === 'models' && item.model)
        const articleJobs = pending.filter(item => item.kind === 'articles' && item.article)
        try {
          const assets = loadOgCardAssets(appRoot, {
            modelIds: modelJobs.map(item => item.model!.id),
            articles: articleJobs.map(item => ({ slug: item.slug, image: item.article!.image })),
          })
          const jobs: OgJob[] = pending.map(item => ({
            kind: item.kind,
            slug: item.slug,
            outputFile: item.outputFile,
            distFile: item.distFile,
            html: item.kind === 'models'
              ? buildModelOgCardHtml(item.model as OgModel, assets)
              : buildArticleOgCardHtml(item.article as OgArticle, assets),
          }))
          const result = await renderer.renderOgCards(jobs, { log, chromePath: options.chromePath })
          const rendered = new Set(result.rendered ?? [])
          const failureByKey = new Map((result.failed ?? []).map(failure => [`${failure.kind}/${failure.slug}`, failure.reason]))
          for (const job of jobs) {
            if (rendered.has(job.outputFile)) {
              copyIfChanged(job.outputFile, job.distFile)
              individualFiles.set(`${job.kind}/${job.slug}`, job.distFile)
              imageStats.generated += 1
            } else if (isCardPng(job.outputFile)) {
              // forceImages: рендер не удался, но старая корректная карточка на месте.
              copyIfChanged(job.outputFile, job.distFile)
              individualFiles.set(`${job.kind}/${job.slug}`, job.distFile)
              imageStats.reused += 1
            } else {
              failedImages.push({
                kind: job.kind,
                slug: job.slug,
                reason: failureByKey.get(`${job.kind}/${job.slug}`) ?? result.reason ?? 'OG-карточка не сгенерирована',
              })
            }
          }
          if (!result.available) {
            log(`[previews] headless Chrome недоступен (${result.reason ?? 'причина не указана'}) — использую существующие карточки, а для недостающих og-cover.png`)
          }
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error)
          for (const item of pending) {
            if (!failedImages.some(failure => failure.kind === item.kind && failure.slug === item.slug)) {
              failedImages.push({ kind: item.kind, slug: item.slug, reason })
            }
          }
          log(`[previews] не удалось сгенерировать OG-карточки: ${reason} — использую og-cover.png`)
        }
      }
    }
  }

  // ── Финализируем страницы: картинка, alt, lastmod ─────────────────────────
  const pages: PreviewPageInfo[] = []
  for (const draft of drafts) {
    const key = draft.og ? `${draft.og.dir}/${draft.og.slug}` : null
    const individual = key ? individualFiles.get(key) : undefined
    const imageVariant: 'individual' | 'cover' = individual ? 'individual' : 'cover'
    const page: PreviewPageInfo = {
      kind: draft.kind,
      id: draft.id,
      slug: draft.slug,
      displayName: draft.displayName,
      title: draft.title,
      description: draft.description,
      urlPath: draft.urlPath,
      relativePath: draft.relativePath,
      outputFile: outputFileFor(distRoot, draft.relativePath),
      canonicalUrl: draft.canonicalUrl,
      redirectTarget: draft.redirectTarget,
      ogType: draft.ogType,
      imageUrl: individual ? `${siteUrl}/og/${key}.png` : `${siteUrl}/og-cover.png`,
      imageVariant,
      imageAlt: imageVariant === 'individual' ? draft.imageAltIndividual : DEFAULT_OG_IMAGE_ALT,
      lastmod: draft.lastmod,
    }
    pages.push(page)
  }

  // ── Пишем HTML-страницы ────────────────────────────────────────────────────
  for (const [index, page] of pages.entries()) {
    const draft = drafts[index]
    const html = renderPreviewPage({
      kind: page.kind,
      displayName: page.displayName,
      title: page.title,
      description: page.description,
      kicker: draft.kicker,
      linkLabel: draft.linkLabel,
      canonicalUrl: page.canonicalUrl,
      imageUrl: page.imageUrl,
      imageAlt: page.imageAlt,
      redirectTarget: page.redirectTarget,
      ogType: page.ogType,
    })
    mkdirSync(dirname(page.outputFile), { recursive: true })
    writeFileSync(page.outputFile, html, 'utf8')
  }

  // ── sitemap.xml: главная + все реальные preview-URL (без hash-дублей) ──────
  const lastmodCandidates = [
    isoDate(modelsPayload.verifiedAt),
    isoDate(latestUpdatedAt),
    ...pages.map(page => page.lastmod),
  ].filter((value): value is string => Boolean(value)).sort()
  const homeLastmod = lastmodCandidates.at(-1)
  const sitemapEntries: SitemapEntry[] = [
    { loc: `${siteUrl}/`, lastmod: homeLastmod, changefreq: 'daily', priority: '1.0' },
    ...pages.map(page => ({
      loc: page.canonicalUrl,
      lastmod: page.lastmod,
      changefreq: 'weekly' as const,
      priority: page.kind === 'online' ? '0.6' : '0.8',
    })),
  ]
  const sitemapFile = join(distRoot, 'sitemap.xml')
  writeFileSync(sitemapFile, renderSitemap(sitemapEntries), 'utf8')

  // ── robots.txt ─────────────────────────────────────────────────────────────
  const robotsFile = join(distRoot, 'robots.txt')
  writeFileSync(robotsFile, renderRobots(siteUrl), 'utf8')

  const editorialCount = pages.filter(page => page.kind === 'editorial').length
  const onlineCount = pages.filter(page => page.kind === 'online').length
  const articleCount = pages.filter(page => page.kind === 'article').length
  const individualCount = pages.filter(page => page.imageVariant === 'individual').length
  if (individualCount > 0) mode = 'individual'

  const images: PreviewImageSummary = {
    mode,
    individual: individualCount,
    cover: pages.length - individualCount,
    generated: imageStats.generated,
    reused: imageStats.reused,
    failed: failedImages,
  }

  const generatedFiles = [
    ...pages.map(page => page.relativePath),
    'sitemap.xml',
    'robots.txt',
    ...pages
      .filter(page => page.imageVariant === 'individual')
      .map(page => {
        const key = page.imageUrl.slice(`${siteUrl}/og/`.length)
        return `og/${key}`
      }),
  ]

  return {
    siteUrl,
    basePath,
    distDir: distRoot,
    counts: { editorial: editorialCount, online: onlineCount, articles: articleCount, total: pages.length },
    pages,
    skipped,
    sitemap: { file: sitemapFile, urls: sitemapEntries.length, locs: sitemapEntries.map(entry => entry.loc) },
    robots: { file: robotsFile, sitemapUrl: `${siteUrl}/sitemap.xml` },
    images,
    generatedFiles,
  }
}
