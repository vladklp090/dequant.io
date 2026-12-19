import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { articles as articlesRef, type GuideArticle } from '../../src/data/articles.ts'
import type { AIModel } from '../../src/data/models.ts'
import { listOnlineModels, type OnlineSnapshot } from '../../src/data/onlineModels.ts'
import {
  DEFAULT_SITE_URL,
  articleDescription,
  editorialDescription,
  generatePreviews,
  normalizeSiteUrl,
  onlineDescription,
  resolveSiteUrl,
  type GeneratePreviewsResult,
  type PreviewPageInfo,
} from '../../scripts/preview-template/generate.ts'
import {
  escapeHtml,
  formatDateRu,
  isoDate,
  isoDateFromRu,
  jsStringLiteral,
  truncateAtWord,
} from '../../scripts/preview-template/page.ts'
import { buildModelOgCardHtml, loadOgCardAssets } from '../../scripts/preview-template/og-card.ts'
import {
  PREVIEW_CACHE_CONTROL,
  PREVIEW_CONTENT_TYPE,
  isPreviewPathname,
  resolvePreview,
  resolvePreviewFile,
} from '../previews.ts'

const APP_ROOT = process.cwd()
const SITE = 'https://dequantlabs.ru'
const EXPECTED = { editorial: 15, online: 484, articles: 11, total: 510, sitemapUrls: 511 }
const OG_COVER = `${SITE}/og-cover.png`
const noop = (): void => {}

let tmpRoot = ''
let distDir = ''
let result: GeneratePreviewsResult
let indexBefore = ''
let assetBefore = ''
let dataModelsBefore = ''
let dataOnlineBefore = ''

function writeBaseDist(root: string): void {
  mkdirSync(join(root, 'data'), { recursive: true })
  mkdirSync(join(root, 'assets'), { recursive: true })
  writeFileSync(join(root, 'index.html'), '<!doctype html><html lang="ru"><head><title>dequantLabs — подбор и сравнение нейросетей</title></head><body><div id="root"></div></body></html>', 'utf8')
  writeFileSync(join(root, 'assets', 'app-test.js'), 'console.log("spa")', 'utf8')
  for (const name of ['models.json', 'online-models.json']) {
    copyFileSync(join(APP_ROOT, 'public', 'data', name), join(root, 'data', name))
  }
}

function readModel(id: string): AIModel {
  const payload = JSON.parse(readFileSync(join(APP_ROOT, 'public', 'data', 'models.json'), 'utf8')) as { models: AIModel[] }
  const model = payload.models.find(item => item.id === id)
  assert.ok(model, `модель ${id} найдена в public/data/models.json`)
  return model
}

function readArticle(slug: string): GuideArticle {
  const article = articlesRef.find(item => item.slug === slug)
  assert.ok(article, `статья ${slug} загружена`)
  return article
}

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

function metaContent(html: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = html.match(new RegExp(`<meta (?:name|property)="${escaped}" content="([^"]*)"`))
  return match ? decodeHtml(match[1]) : null
}

function titleOf(html: string): string | null {
  const match = html.match(/<title>([^<]*)<\/title>/)
  return match ? decodeHtml(match[1]) : null
}

function canonicalOf(html: string): string | null {
  const match = html.match(/<link rel="canonical" href="([^"]*)"/)
  return match ? decodeHtml(match[1]) : null
}

function redirectOf(html: string): string | null {
  const match = html.match(/<script>location\.replace\(("(?:[^"\\]|\\.)*")\)<\/script>/)
  if (!match) return null
  try {
    return JSON.parse(match[1]) as string
  } catch {
    return null
  }
}

function countOf(html: string, pattern: RegExp): number {
  return html.match(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`))?.length ?? 0
}

function pageByPath(pages: PreviewPageInfo[], relativePath: string): PreviewPageInfo {
  const page = pages.find(item => item.relativePath === relativePath)
  assert.ok(page, `страница ${relativePath} найдена`)
  return page
}

function assertPng1200x630(filePath: string): void {
  const buffer = readFileSync(filePath)
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${filePath}: PNG-подпись`)
  assert.equal(buffer.readUInt32BE(16), 1200, `${filePath}: ширина`)
  assert.equal(buffer.readUInt32BE(20), 630, `${filePath}: высота`)
}

/** Мини-статический сервер с тем же контрактом, что и интеграция в server/index.ts. */
async function startPreviewServer(root: string): Promise<{ baseUrl: string; port: number; close: () => Promise<void> }> {
  const distRoot = resolve(root)
  const indexFile = join(distRoot, 'index.html')
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    let decoded: string
    try {
      decoded = decodeURIComponent(url.pathname)
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Bad Request')
      return
    }
    const preview = resolvePreview(distRoot, decoded)
    let filePath = preview?.filePath ?? null
    let fallback = false
    if (!filePath) {
      const candidate = resolve(distRoot, decoded.replace(/^\/+/, ''))
      if (candidate === distRoot || candidate.startsWith(distRoot + sep)) {
        try {
          if (statSync(candidate).isFile()) filePath = candidate
        } catch { /* нет файла */ }
      }
    }
    if (!filePath) {
      if (extname(decoded) !== '') {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('404')
        return
      }
      filePath = indexFile
      fallback = true
    }
    const data = readFileSync(filePath)
    const isAsset = filePath.startsWith(join(distRoot, 'assets') + sep)
    const cache = preview
      ? preview.cacheControl
      : fallback || filePath === indexFile
        ? 'no-cache, no-store, must-revalidate'
        : isAsset
          ? 'public, max-age=31536000, immutable'
          : isPreviewPathname(decoded)
            ? PREVIEW_CACHE_CONTROL
            : 'public, max-age=3600'
    res.writeHead(200, {
      'Content-Type': preview?.contentType ?? (extname(filePath).toLowerCase() === '.xml' ? 'application/xml; charset=utf-8' : extname(filePath).toLowerCase() === '.txt' ? 'text/plain; charset=utf-8' : extname(filePath).toLowerCase() === '.js' ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8'),
      'Cache-Control': cache,
      'Content-Length': data.length,
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(data)
  })
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolveListen())
  })
  const address = server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    port: address.port,
    close: () => new Promise<void>(resolveClose => {
      server.close(() => resolveClose())
      server.closeAllConnections?.()
    }),
  }
}

function rawGet(port: number, path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolveRequest, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method: 'GET' }, response => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', chunk => { body += chunk })
      response.on('end', () => resolveRequest({ status: response.statusCode ?? 0, body }))
    })
    req.on('error', reject)
    req.end()
  })
}

function listFiles(root: string, prefix = ''): string[] {
  const files: string[] = []
  for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) files.push(...listFiles(root, relativePath))
    else files.push(relativePath)
  }
  return files
}

before(async () => {
  tmpRoot = mkdtempSync(join(tmpdir(), 'dequant-previews-'))
  distDir = join(tmpRoot, 'dist')
  writeBaseDist(distDir)
  indexBefore = readFileSync(join(distDir, 'index.html'), 'utf8')
  assetBefore = readFileSync(join(distDir, 'assets', 'app-test.js'), 'utf8')
  dataModelsBefore = readFileSync(join(distDir, 'data', 'models.json'), 'utf8')
  dataOnlineBefore = readFileSync(join(distDir, 'data', 'online-models.json'), 'utf8')
  result = await generatePreviews({ distDir, siteUrl: SITE, log: noop })
})

after(() => {
  if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true })
})

// ─────────────────────────────────────────────────────────────────────────────
// 1. Количество, уникальность путей, сохранность index.html и ассетов
// ─────────────────────────────────────────────────────────────────────────────

test('генератор: 15 редакционных + 484 онлайн + 11 статей = 510 preview-страниц', () => {
  assert.equal(result.siteUrl, SITE)
  assert.equal(result.basePath, '')
  assert.equal(result.counts.editorial, EXPECTED.editorial)
  assert.equal(result.counts.online, EXPECTED.online)
  assert.equal(result.counts.articles, EXPECTED.articles)
  assert.equal(result.counts.total, EXPECTED.total)
  assert.equal(result.pages.length, EXPECTED.total)
  assert.equal(result.skipped.length, 0, JSON.stringify(result.skipped.slice(0, 5)))
  for (const page of result.pages) {
    assert.ok(existsSync(page.outputFile), `файл есть: ${page.relativePath}`)
    assert.ok(statSync(page.outputFile).isFile(), `это файл: ${page.relativePath}`)
  }
  assert.equal(result.pages.filter(page => page.kind === 'editorial').length, 15)
  assert.equal(result.pages.filter(page => page.kind === 'online').length, 484)
  assert.equal(result.pages.filter(page => page.kind === 'article').length, 11)
})

test('уникальность путей: 510 уникальных canonical и файлов, только models/ и learn/articles/', () => {
  const canonicals = new Set(result.pages.map(page => page.canonicalUrl))
  const relatives = new Set(result.pages.map(page => page.relativePath))
  const titles = new Set(result.pages.map(page => page.title))
  assert.equal(canonicals.size, EXPECTED.total)
  assert.equal(relatives.size, EXPECTED.total)
  assert.equal(titles.size, EXPECTED.total, 'title уникальны для всех страниц')
  for (const page of result.pages) {
    assert.ok(page.relativePath.endsWith('/index.html'), page.relativePath)
    assert.ok(/^(?:models\/[a-z0-9][a-z0-9._-]*|models\/online\/[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*|learn\/articles\/[a-z0-9][a-z0-9-]*)\/index\.html$/.test(page.relativePath), page.relativePath)
    assert.equal(page.relativePath.includes('..'), false, page.relativePath)
    assert.equal(page.urlPath.startsWith('/'), true, page.urlPath)
    assert.equal(page.urlPath.endsWith('/'), true, page.urlPath)
    assert.equal(page.canonicalUrl, `${SITE}${page.urlPath}`)
    assert.equal(page.canonicalUrl.includes('#'), false)
    assert.equal(page.relativePath.includes('?'), false)
  }
})

test('файлы не перезаписывают index.html, ассеты и данные; лишних файлов вне зоны нет', () => {
  assert.equal(readFileSync(join(distDir, 'index.html'), 'utf8'), indexBefore)
  assert.equal(readFileSync(join(distDir, 'assets', 'app-test.js'), 'utf8'), assetBefore)
  assert.equal(readFileSync(join(distDir, 'data', 'models.json'), 'utf8'), dataModelsBefore)
  assert.equal(readFileSync(join(distDir, 'data', 'online-models.json'), 'utf8'), dataOnlineBefore)
  assert.equal(existsSync(join(distDir, 'models', 'index.html')), false)
  assert.equal(existsSync(join(distDir, 'learn', 'articles', 'index.html')), false)
  // Все новые файлы — только preview HTML, sitemap.xml, robots.txt и og/**.png.
  const original = new Set(['index.html', 'assets/app-test.js', 'data/models.json', 'data/online-models.json'])
  for (const file of listFiles(distDir)) {
    if (original.has(file)) continue
    assert.ok(
      file === 'sitemap.xml' || file === 'robots.txt' || file.startsWith('og/') || /^(?:models\/|learn\/articles\/).+\/index\.html$/.test(file),
      `неожиданный файл в dist: ${file}`,
    )
    assert.equal(file.includes('..'), false, file)
  }
  assert.equal(result.generatedFiles.includes('index.html'), false)
  assert.equal(result.generatedFiles.some(file => file.startsWith('assets/')), false)
  assert.equal(result.generatedFiles.some(file => file.includes('..')), false)
})

// ─────────────────────────────────────────────────────────────────────────────
// 2. Мета-теги, canonical, OG/Twitter и редиректы
// ─────────────────────────────────────────────────────────────────────────────

test('редакционная модель /models/openai-astra/: title, description, canonical, OG/Twitter, редирект', () => {
  const page = pageByPath(result.pages, 'models/openai-astra/index.html')
  const html = readFileSync(page.outputFile, 'utf8')
  assert.equal(page.kind, 'editorial')
  assert.equal(page.canonicalUrl, 'https://dequantlabs.ru/models/openai-astra/')
  assert.equal(titleOf(html), 'GPT-6.2 Astra — dequantLabs')
  assert.equal(metaContent(html, 'og:title'), 'GPT-6.2 Astra — dequantLabs')
  assert.equal(metaContent(html, 'twitter:title'), 'GPT-6.2 Astra — dequantLabs')
  assert.equal(metaContent(html, 'og:type'), 'website')
  assert.equal(metaContent(html, 'og:locale'), 'ru_RU')
  assert.equal(metaContent(html, 'og:site_name'), 'dequantLabs')
  assert.equal(metaContent(html, 'twitter:card'), 'summary_large_image')
  assert.equal(canonicalOf(html), 'https://dequantlabs.ru/models/openai-astra/')
  assert.equal(metaContent(html, 'og:url'), 'https://dequantlabs.ru/models/openai-astra/')
  assert.equal(metaContent(html, 'og:image:width'), '1200')
  assert.equal(metaContent(html, 'og:image:height'), '630')
  if (page.imageVariant === 'individual') {
    assert.equal(metaContent(html, 'og:image'), 'https://dequantlabs.ru/og/models/openai-astra.png')
    assert.ok((metaContent(html, 'og:image:alt') ?? '').includes('GPT-6.2 Astra'))
  } else {
    assert.equal(metaContent(html, 'og:image'), OG_COVER)
  }
  assert.equal(metaContent(html, 'twitter:image:alt'), metaContent(html, 'og:image:alt'))
  assert.equal(metaContent(html, 'twitter:image'), metaContent(html, 'og:image'))
  assert.equal(metaContent(html, 'twitter:description'), metaContent(html, 'og:description'))
  assert.equal(metaContent(html, 'og:description'), metaContent(html, 'description'))

  const description = page.description
  assert.match(description, /^Универсальный агент и Codex\. Международная подписка\. От \$20\/мес\.$/)
  assert.equal(metaContent(html, 'description'), description)
  assert.ok([...description].length <= 180)

  assert.equal(redirectOf(html), '/#/models?model=openai-astra')
  assert.ok(html.includes('<noscript>'), 'есть noscript')
  assert.match(html, /<noscript>[\s\S]*<a href="\/#\/models\?model=openai-astra">/)
  assert.match(html, /<noscript>[\s\S]*Автоматическое перенаправление требует JavaScript/)
  assert.equal(html.includes('<div id="root">'), false)
  assert.equal(/<script[^>]+src=/.test(html), false, 'preview-страница самодостаточна, без внешних скриптов')
  assert.equal(countOf(html, /<title>/g), 1)
  assert.equal(countOf(html, /property="og:title"/g), 1)
  assert.equal(countOf(html, /name="twitter:title"/g), 1)
  assert.equal(countOf(html, /rel="canonical"/g), 1)
})

test('онлайн-модель: путь в нижнем регистре, задачи, дата, честное «Нет данных», og-cover', () => {
  const page = pageByPath(result.pages, 'models/online/moonshotai/kimi-k3.1-pro/index.html')
  const html = readFileSync(page.outputFile, 'utf8')
  assert.equal(page.kind, 'online')
  assert.equal(page.id, 'moonshotai/Kimi-K3.1-Pro')
  assert.equal(page.canonicalUrl, 'https://dequantlabs.ru/models/online/moonshotai/kimi-k3.1-pro/')
  assert.equal(titleOf(html), 'moonshotai/Kimi-K3.1-Pro — dequantLabs')
  assert.equal(
    metaContent(html, 'description'),
    'Онлайн-каталог Hugging Face: Языковые модели. Дата появления: 02.11.2026. Лицензия, требования к памяти и стоимость — Нет данных.',
  )
  assert.equal(metaContent(html, 'og:description'), metaContent(html, 'description'))
  assert.equal(metaContent(html, 'og:url'), page.canonicalUrl)
  assert.equal(metaContent(html, 'og:type'), 'website')
  assert.equal(metaContent(html, 'og:image'), OG_COVER, 'для онлайн-моделей используется общая og-cover.png')
  assert.equal(metaContent(html, 'twitter:image'), OG_COVER)
  assert.equal(metaContent(html, 'og:image:alt'), 'dequantLabs — подбор и сравнение нейросетей: каталог моделей, рейтинг, локальный запуск и база знаний')
  assert.equal(redirectOf(html), '/#/models?model=online:moonshotai/kimi-k3.1-pro')
  assert.match(html, /<noscript>[\s\S]*<a href="\/#\/models\?model=online:moonshotai\/kimi-k3\.1-pro">/)

  // Несколько задач: порядок как в modelTasks (llm → code).
  const multi = pageByPath(result.pages, 'models/online/ornith-ai/ornith-1.5-397b/index.html')
  const multiHtml = readFileSync(multi.outputFile, 'utf8')
  assert.match(metaContent(multiHtml, 'description') ?? '', /^Онлайн-каталог Hugging Face: Языковые модели, Код и агенты\. Дата появления: 18\.08\.2026\./)
  assert.equal(redirectOf(multiHtml), '/#/models?model=online:ornith-ai/ornith-1.5-397b')

  // Две модели в снимке без createdAt: честно «Нет данных», без выдуманной даты.
  const noDate = pageByPath(result.pages, 'models/online/nanico/kelly-bundy/index.html')
  const noDateHtml = readFileSync(noDate.outputFile, 'utf8')
  assert.match(metaContent(noDateHtml, 'description') ?? '', /Дата появления: Нет данных\. Лицензия, требования к памяти и стоимость — Нет данных\.$/)
})

test('статья /learn/articles/local-model-formats/: title, description, canonical, редирект на hash-маршрут', () => {
  const page = pageByPath(result.pages, 'learn/articles/local-model-formats/index.html')
  const html = readFileSync(page.outputFile, 'utf8')
  const article = readArticle('local-model-formats')
  assert.equal(page.kind, 'article')
  assert.equal(page.canonicalUrl, 'https://dequantlabs.ru/learn/articles/local-model-formats/')
  assert.equal(titleOf(html), `${article.shortTitle} — dequantLabs`)
  assert.equal(metaContent(html, 'og:type'), 'article')
  assert.equal(metaContent(html, 'description'), article.description)
  assert.equal(metaContent(html, 'og:description'), article.description)
  assert.equal(canonicalOf(html), 'https://dequantlabs.ru/learn/articles/local-model-formats/')
  assert.equal(redirectOf(html), '/#/learn/articles/local-model-formats')
  assert.match(html, /<noscript>[\s\S]*<a href="\/#\/learn\/articles\/local-model-formats">/)
  if (page.imageVariant === 'individual') {
    assert.equal(metaContent(html, 'og:image'), 'https://dequantlabs.ru/og/articles/local-model-formats.png')
    assert.ok((metaContent(html, 'og:image:alt') ?? '').includes(article.shortTitle))
  } else {
    assert.equal(metaContent(html, 'og:image'), OG_COVER)
  }
})

test('все 510 страниц: title/description/canonical/OG/Twitter/редирект согласованы, абсолютные URL от siteUrl', () => {
  for (const page of result.pages) {
    const html = readFileSync(page.outputFile, 'utf8')
    const where = page.relativePath

    assert.equal(titleOf(html), page.title, where)
    assert.equal(page.title, `${page.displayName} — dequantLabs`, where)
    assert.equal(metaContent(html, 'og:title'), page.title, where)
    assert.equal(metaContent(html, 'twitter:title'), page.title, where)
    assert.equal(metaContent(html, 'description'), page.description, where)
    assert.equal(metaContent(html, 'og:description'), page.description, where)
    assert.equal(metaContent(html, 'twitter:description'), page.description, where)
    assert.ok([...page.description].length >= 20 && [...page.description].length <= 181, `${where}: длина description`)
    assert.equal(canonicalOf(html), page.canonicalUrl, where)
    assert.equal(metaContent(html, 'og:url'), page.canonicalUrl, where)
    assert.equal(metaContent(html, 'og:type'), page.kind === 'article' ? 'article' : 'website', where)
    assert.equal(metaContent(html, 'og:locale'), 'ru_RU', where)
    assert.equal(metaContent(html, 'og:site_name'), 'dequantLabs', where)
    assert.equal(metaContent(html, 'twitter:card'), 'summary_large_image', where)
    assert.equal(metaContent(html, 'og:image:width'), '1200', where)
    assert.equal(metaContent(html, 'og:image:height'), '630', where)
    const image = metaContent(html, 'og:image')
    assert.ok(image && image.startsWith(`${SITE}/`), `${where}: og:image абсолютный от siteUrl`)
    assert.equal(image, page.imageUrl, where)
    assert.equal(metaContent(html, 'twitter:image'), image, where)
    assert.ok((metaContent(html, 'og:image:alt') ?? '').length > 5, where)
    assert.equal(metaContent(html, 'twitter:image:alt'), metaContent(html, 'og:image:alt'), where)
    assert.equal(redirectOf(html), page.redirectTarget, where)
    assert.ok(page.redirectTarget.startsWith('/#/'), `${where}: редирект на hash-маршрут`)
    assert.equal(html.includes('<div id="root">'), false, where)
    assert.equal(html.includes('/assets/'), false, where)
    assert.ok(html.includes('<noscript>'), where)
    assert.ok(html.includes('<html lang="ru">'), where)
    assert.equal(html.includes('__SITE_URL__'), false, where)
    assert.equal(/localhost|127\.0\.0\.1|trycloudflare|ngrok/i.test(html), false, where)

    if (page.kind === 'editorial') {
      assert.equal(page.redirectTarget, `/#/models?model=${page.id}`, where)
  assert.match(page.title, /^.+ — dequantLabs$/)
    } else if (page.kind === 'online') {
      assert.equal(page.redirectTarget, `/#/models?model=online:${page.id.toLowerCase()}`, where)
      assert.equal(page.urlPath, `/models/online/${page.id.toLowerCase()}/`, where)
      assert.equal(page.description.startsWith('Онлайн-каталог Hugging Face: '), true, where)
      assert.equal(page.description.endsWith('Лицензия, требования к памяти и стоимость — Нет данных.'), true, where)
      assert.equal(page.imageUrl, OG_COVER, where)
    } else {
      assert.equal(page.redirectTarget, `/#/learn/articles/${page.slug}`, where)
      assert.equal(page.urlPath, `/learn/articles/${page.slug}/`, where)
      assert.equal(page.description.length <= 181, true, where)
    }
  }
})

// ─────────────────────────────────────────────────────────────────────────────
// 3. Sitemap и robots.txt
// ─────────────────────────────────────────────────────────────────────────────

test('sitemap.xml: главная + 510 preview-URL, без hash-дублей, canonical совпадает с loc', () => {
  const sitemapFile = join(distDir, 'sitemap.xml')
  assert.ok(existsSync(sitemapFile))
  const xml = readFileSync(sitemapFile, 'utf8')
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'))
  assert.ok(xml.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'))
  assert.ok(xml.trimEnd().endsWith('</urlset>'))
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => decodeHtml(match[1]))
  assert.equal(locs.length, EXPECTED.sitemapUrls)
  assert.equal(result.sitemap.urls, EXPECTED.sitemapUrls)
  assert.deepEqual(locs, result.sitemap.locs)
  assert.equal(locs[0], 'https://dequantlabs.ru/')
  assert.equal(new Set(locs).size, locs.length, 'loc уникальны')
  assert.equal(locs.some(loc => loc.includes('#')), false, 'hash-маршруты не попадают в sitemap')
  const previewLocs = locs.slice(1)
  assert.deepEqual(previewLocs, result.pages.map(page => page.canonicalUrl))
  for (const loc of previewLocs) {
    assert.ok(loc.startsWith(`${SITE}/`), loc)
    assert.ok(loc.endsWith('/'), loc)
    assert.equal(/localhost|127\.0\.0\.1|trycloudflare|ngrok/i.test(loc), false, loc)
  }
  assert.equal(xml.includes('__SITE_URL__'), false)
  // lastmod в формате YYYY-MM-DD.
  for (const match of xml.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)) {
    assert.match(match[1], /^\d{4}-\d{2}-\d{2}$/)
  }
})

test('robots.txt: Allow, Disallow /api/, абсолютный Sitemap и пояснение про hash-дубли', () => {
  const robotsFile = join(distDir, 'robots.txt')
  assert.ok(existsSync(robotsFile))
  const robots = readFileSync(robotsFile, 'utf8')
  assert.match(robots, /^User-agent: \*$/m)
  assert.match(robots, /^Allow: \/$/m)
  assert.match(robots, /^Disallow: \/api\/$/m)
  assert.match(robots, /^Sitemap: https:\/\/dequantlabs\.ru\/sitemap\.xml$/m)
  assert.equal(robots.includes('__SITE_URL__'), false)
  assert.equal(/Disallow:.*#/m.test(robots), false, 'hash-дубли не блокируются через robots (их закрывает canonical)')
})

// ─────────────────────────────────────────────────────────────────────────────
// 4. Формат описаний и вспомогательные функции
// ─────────────────────────────────────────────────────────────────────────────

test('описания: редакционные — bestFor + доступ/цена; онлайн — по ТЗ; статьи — ≤ 180 символов', () => {
  const payload = JSON.parse(readFileSync(join(APP_ROOT, 'public', 'data', 'models.json'), 'utf8')) as { models: AIModel[] }
  for (const model of payload.models) {
    const description = editorialDescription(model)
    assert.equal(description.includes(model.bestFor), true, model.id)
    assert.equal(description.includes(model.accessLabel), true, model.id)
    const price = model.price.replace(/[.\s]+$/u, '')
    assert.equal(description.includes(price.charAt(0).toUpperCase() + price.slice(1)), true, `${model.id}: ${description}`)
    assert.ok([...description].length <= 180, model.id)
    assert.ok(description.endsWith('.'), model.id)
  }

  const snapshot = JSON.parse(readFileSync(join(APP_ROOT, 'public', 'data', 'online-models.json'), 'utf8')) as OnlineSnapshot
  const onlineModels = listOnlineModels(snapshot)
  assert.equal(onlineModels.length, 484)
  const pattern = /^Онлайн-каталог Hugging Face: .+\. Дата появления: (?:\d{2}\.\d{2}\.\d{4}|Нет данных)\. Лицензия, требования к памяти и стоимость — Нет данных\.$/
  for (const model of onlineModels) {
    const description = onlineDescription(model)
    assert.match(description, pattern, model.id)
    assert.ok([...description].length <= 160, `${model.id}: ${[...description].length}`)
  }

  for (const article of articlesRef) {
    const description = articleDescription(article)
    assert.ok([...description].length <= 181, article.slug)
    assert.ok(description.startsWith(article.description.slice(0, 40)), article.slug)
  }
})

test('truncateAtWord: граница слова, многоточие, короткий текст без изменений', () => {
  assert.equal(truncateAtWord('короткий текст', 180), 'короткий текст')
  const long = 'Очень длинное описание статьи про локальные модели, форматы GGUF и safetensors, квантование, память и скорость. '.repeat(4)
  const truncated = truncateAtWord(long, 180)
  assert.ok([...truncated].length <= 181, `длина ${[...truncated].length}`)
  assert.ok(truncated.endsWith('…'))
  assert.equal(truncated.includes(' …'), false)
  assert.equal(/\s$/.test(truncated.slice(0, -1)), false, 'перед многоточием нет пробела')
  assert.equal(truncated.slice(0, -1).endsWith(','), false)
  // Обрезка не посреди слова: последний фрагмент — целое слово из исходника.
  const lastWord = truncated.slice(0, -1).split(' ').at(-1) ?? ''
  assert.ok(long.split(' ').some(word => word.replace(/[.,]$/, '') === lastWord.replace(/[.,]$/, '')), `слово «${lastWord}» не обрезано`)
  assert.equal(truncateAtWord('  много   пробелов  ', 180), 'много пробелов')
})

test('formatDateRu / isoDate / isoDateFromRu / escapeHtml / jsStringLiteral', () => {
  assert.equal(formatDateRu('2026-11-02T04:13:51.000Z'), '02.11.2026')
  assert.equal(formatDateRu('2026-12-17T23:37:57.878Z'), '17.12.2026')
  assert.equal(formatDateRu(undefined), 'Нет данных')
  assert.equal(formatDateRu(''), 'Нет данных')
  assert.equal(formatDateRu('не дата'), 'Нет данных')
  assert.equal(isoDate('2026-12-12T12:00:00.000Z'), '2026-12-12')
  assert.equal(isoDate('мусор'), undefined)
  assert.equal(isoDateFromRu('14.12.2026'), '2026-12-14')
  assert.equal(isoDateFromRu('2026-12-14'), undefined)
  assert.equal(escapeHtml('<a href="x">& \'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp; &#39;&lt;/a&gt;')
  const literal = jsStringLiteral('/#/models?model=</script><script>alert(1)</script>')
  assert.equal(literal.includes('</script>'), false)
  assert.equal(literal.includes('<'), false)
  assert.equal(JSON.parse(literal), '/#/models?model=</script><script>alert(1)</script>')
})

// ─────────────────────────────────────────────────────────────────────────────
// 5. normalizeSiteUrl / подпапка (base path)
// ─────────────────────────────────────────────────────────────────────────────

test('normalizeSiteUrl и resolveSiteUrl: дефолт dequantlabs.ru, слэши, подпапка, ошибки', () => {
  assert.equal(DEFAULT_SITE_URL, 'https://dequantlabs.ru')
  assert.deepEqual(normalizeSiteUrl(undefined), { siteUrl: 'https://dequantlabs.ru', origin: 'https://dequantlabs.ru', basePath: '' })
  assert.deepEqual(normalizeSiteUrl('https://dequantlabs.ru/'), { siteUrl: 'https://dequantlabs.ru', origin: 'https://dequantlabs.ru', basePath: '' })
  assert.deepEqual(normalizeSiteUrl('https://dequantlabs.ru//'), { siteUrl: 'https://dequantlabs.ru', origin: 'https://dequantlabs.ru', basePath: '' })
  assert.deepEqual(normalizeSiteUrl('https://example.org/dequant/'), { siteUrl: 'https://example.org/dequant', origin: 'https://example.org', basePath: '/dequant' })
  assert.equal(resolveSiteUrl({}), 'https://dequantlabs.ru')
  assert.equal(resolveSiteUrl({ VITE_SITE_URL: 'https://dequantlabs.ru/' }), 'https://dequantlabs.ru/')
  assert.equal(resolveSiteUrl({ SITE_URL: 'https://site.example' }), 'https://site.example')
  assert.equal(resolveSiteUrl({ VITE_SITE_URL: 'https://a.example', SITE_URL: 'https://b.example' }), 'https://a.example')
  assert.throws(() => normalizeSiteUrl('dequantlabs.ru'), /Некорректный siteUrl/)
  assert.throws(() => normalizeSiteUrl('ftp://dequantlabs.ru'), /http/)
  assert.throws(() => normalizeSiteUrl('https://dequantlabs.ru/?x=1'), /query/)
  assert.throws(() => normalizeSiteUrl('https://dequantlabs.ru/#/models'), /hash/)
})

test('подпапка сайта: canonical, og:image, редирект, sitemap и robots учитывают base path', async () => {
  const subRoot = join(tmpRoot, 'subpath')
  const subDist = join(subRoot, 'dist')
  writeBaseDist(subDist)
  const sub = await generatePreviews({ distDir: subDist, siteUrl: 'https://example.org/dequant/', images: false, log: noop })
  assert.equal(sub.siteUrl, 'https://example.org/dequant')
  assert.equal(sub.basePath, '/dequant')

  const editorial = pageByPath(sub.pages, 'models/openai-astra/index.html')
  const editorialHtml = readFileSync(editorial.outputFile, 'utf8')
  assert.equal(editorial.canonicalUrl, 'https://example.org/dequant/models/openai-astra/')
  assert.equal(canonicalOf(editorialHtml), 'https://example.org/dequant/models/openai-astra/')
  assert.equal(metaContent(editorialHtml, 'og:image'), 'https://example.org/dequant/og-cover.png')
  assert.equal(metaContent(editorialHtml, 'og:image:alt'), 'dequantLabs — подбор и сравнение нейросетей: каталог моделей, рейтинг, локальный запуск и база знаний')
  assert.equal(redirectOf(editorialHtml), '/dequant/#/models?model=openai-astra')
  assert.match(editorialHtml, /<noscript>[\s\S]*<a href="\/dequant\/#\/models\?model=openai-astra">/)

  const online = pageByPath(sub.pages, 'models/online/moonshotai/kimi-k3.1-pro/index.html')
  const onlineHtml = readFileSync(online.outputFile, 'utf8')
  assert.equal(online.canonicalUrl, 'https://example.org/dequant/models/online/moonshotai/kimi-k3.1-pro/')
  assert.equal(metaContent(onlineHtml, 'og:image'), 'https://example.org/dequant/og-cover.png')
  assert.equal(redirectOf(onlineHtml), '/dequant/#/models?model=online:moonshotai/kimi-k3.1-pro')

  const article = pageByPath(sub.pages, 'learn/articles/local-model-formats/index.html')
  const articleHtml = readFileSync(article.outputFile, 'utf8')
  assert.equal(article.canonicalUrl, 'https://example.org/dequant/learn/articles/local-model-formats/')
  assert.equal(redirectOf(articleHtml), '/dequant/#/learn/articles/local-model-formats')

  const sitemap = readFileSync(join(subDist, 'sitemap.xml'), 'utf8')
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1])
  assert.equal(locs[0], 'https://example.org/dequant/')
  assert.equal(locs.length, EXPECTED.sitemapUrls)
  assert.equal(locs.every(loc => loc.startsWith('https://example.org/dequant/')), true)
  const robots = readFileSync(join(subDist, 'robots.txt'), 'utf8')
  assert.match(robots, /^Sitemap: https:\/\/example\.org\/dequant\/sitemap\.xml$/m)
  assert.equal(existsSync(join(subDist, 'og')), false, '--no-images не создаёт og/')
})

// ─────────────────────────────────────────────────────────────────────────────
// 6. OG-картинки: индивидуальные, --no-images, недоступный Chrome
// ─────────────────────────────────────────────────────────────────────────────

const sourceCardsReady = existsSync(join(APP_ROOT, 'public', 'og', 'models', 'openai-astra.png'))
  && existsSync(join(APP_ROOT, 'public', 'og', 'articles', 'local-model-formats.png'))

test('индивидуальные OG-карточки: 26 штук 1200×630, онлайн — og-cover', (t) => {
  if (!sourceCardsReady) {
    t.skip('в public/og нет индивидуальных карточек — проверьте генерацию с --force-images')
    return
  }
  assert.equal(result.images.mode, 'individual')
  assert.equal(result.images.individual, 26)
  assert.equal(result.images.cover, 484)
  assert.equal(result.images.generated + result.images.reused, 26)
  assert.equal(result.images.failed.length, 0)

  for (const page of result.pages.filter(item => item.kind === 'editorial' || item.kind === 'article')) {
    const html = readFileSync(page.outputFile, 'utf8')
    const expected = page.kind === 'editorial'
      ? `${SITE}/og/models/${page.slug}.png`
      : `${SITE}/og/articles/${page.slug}.png`
    assert.equal(page.imageVariant, 'individual', page.relativePath)
    assert.equal(page.imageUrl, expected, page.relativePath)
    assert.equal(metaContent(html, 'og:image'), expected, page.relativePath)
    assert.equal(metaContent(html, 'twitter:image'), expected, page.relativePath)
    const distImage = join(distDir, 'og', page.kind === 'editorial' ? 'models' : 'articles', `${page.slug}.png`)
    assert.ok(existsSync(distImage), `картинка скопирована в dist: ${distImage}`)
    assertPng1200x630(distImage)
    assert.ok((metaContent(html, 'og:image:alt') ?? '').includes(page.displayName), page.relativePath)
  }
  for (const page of result.pages.filter(item => item.kind === 'online')) {
    const html = readFileSync(page.outputFile, 'utf8')
    assert.equal(page.imageVariant, 'cover')
    assert.equal(metaContent(html, 'og:image'), OG_COVER)
  }
  // В dist/og ровно 26 карточек, ничего лишнего.
  const ogFiles = listFiles(join(distDir, 'og'))
  assert.equal(ogFiles.length, 26)
  assert.equal(ogFiles.filter(file => file.startsWith('models/')).length, 15)
  assert.equal(ogFiles.filter(file => file.startsWith('articles/')).length, 11)
})

test('--no-images: все 510 страниц используют общую og-cover.png, og/ не создаётся', async () => {
  const coverDist = join(tmpRoot, 'no-images', 'dist')
  writeBaseDist(coverDist)
  const cover = await generatePreviews({ distDir: coverDist, siteUrl: SITE, images: false, log: noop })
  assert.equal(cover.counts.total, EXPECTED.total)
  assert.equal(cover.images.mode, 'cover')
  assert.equal(cover.images.individual, 0)
  assert.equal(cover.images.cover, EXPECTED.total)
  assert.equal(cover.images.generated, 0)
  assert.equal(cover.images.failed.length, 0)
  assert.equal(existsSync(join(coverDist, 'og')), false)
  for (const page of cover.pages) {
    const html = readFileSync(page.outputFile, 'utf8')
    assert.equal(page.imageVariant, 'cover')
    assert.equal(page.imageUrl, OG_COVER)
    assert.equal(metaContent(html, 'og:image'), OG_COVER)
    assert.equal(metaContent(html, 'twitter:image'), OG_COVER)
    assert.equal(metaContent(html, 'og:image:alt'), 'dequantLabs — подбор и сравнение нейросетей: каталог моделей, рейтинг, локальный запуск и база знаний')
  }
  // Даже с --no-images sitemap/robots/index.html на месте.
  assert.equal(existsSync(join(coverDist, 'sitemap.xml')), true)
  assert.equal(existsSync(join(coverDist, 'robots.txt')), true)
  assert.equal(readFileSync(join(coverDist, 'index.html'), 'utf8').includes('<div id="root"></div>'), true)
})

test('недоступный Chrome: генератор не падает, 26 страниц откатываются на og-cover.png', async () => {
  const fallbackDist = join(tmpRoot, 'no-chrome', 'dist')
  const emptyOg = join(tmpRoot, 'no-chrome', 'empty-og')
  writeBaseDist(fallbackDist)
  mkdirSync(emptyOg, { recursive: true })
  const fallback = await generatePreviews({
    distDir: fallbackDist,
    siteUrl: SITE,
    images: true,
    ogSourceDir: emptyOg,
    chromePath: join(tmpRoot, 'no-chrome', 'definitely-not-chrome.exe'),
    log: noop,
  })
  assert.equal(fallback.counts.total, EXPECTED.total)
  assert.equal(fallback.images.mode, 'cover')
  assert.equal(fallback.images.individual, 0)
  assert.equal(fallback.images.cover, EXPECTED.total)
  assert.equal(fallback.images.generated, 0)
  assert.equal(fallback.images.failed.length, 26)
  assert.equal(fallback.images.failed.every(item => item.reason.length > 0), true)
  assert.equal(existsSync(join(fallbackDist, 'og')), false)
  for (const page of fallback.pages.filter(item => item.kind !== 'online')) {
    const html = readFileSync(page.outputFile, 'utf8')
    assert.equal(metaContent(html, 'og:image'), OG_COVER, page.relativePath)
  }
  const editorial = pageByPath(fallback.pages, 'models/openai-astra/index.html')
  assert.equal(readFileSync(editorial.outputFile, 'utf8').includes('<title>GPT-6.2 Astra — dequantLabs</title>'), true)
})

function findChromeForTest(): string | null {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter((value): value is string => Boolean(value))
  return candidates.find(candidate => existsSync(candidate)) ?? null
}

test('headless Chrome: одна OG-карточка рендерится в PNG 1200×630', async (t) => {
  const chromePath = findChromeForTest()
  if (!chromePath) {
    t.skip('Chrome не найден — рендер OG-карточек проверяется вручную (scripts/e2e/previews-check.mjs)')
    return
  }
  const renderer = await import(new URL('../../scripts/preview-template/og-render.mjs', import.meta.url).href) as {
    renderOgCards: (jobs: Array<{ kind: string; slug: string; html: string; outputFile: string }>, options?: { chromePath?: string; log?: (message: string) => void }) => Promise<{ available: boolean; reason?: string; rendered?: string[]; failed?: Array<{ kind: string; slug: string; reason: string }> }>
  }
  const model = readModel('openai-astra')
  const assets = loadOgCardAssets(APP_ROOT, { modelIds: ['openai-astra'] })
  const html = buildModelOgCardHtml(model, assets)
  assert.ok(html.includes('GPT-6.2 Astra'), 'карточка содержит название модели')
    assert.ok(html.includes('dequantlabs.ru/models/openai-astra'), 'карточка содержит URL')
  const outputFile = join(tmpRoot, 'chrome-og', 'openai-astra.png')
  const rendered = await renderer.renderOgCards([{ kind: 'models', slug: 'openai-astra', html, outputFile }], { chromePath, log: noop })
  assert.equal(rendered.available, true, rendered.reason)
  assert.deepEqual(rendered.failed ?? [], [])
  assert.deepEqual(rendered.rendered, [outputFile])
  assertPng1200x630(outputFile)
})

// ─────────────────────────────────────────────────────────────────────────────
// 7. Безопасность имён: вредоносные id/slug не попадают в пути и файлы
// ─────────────────────────────────────────────────────────────────────────────

function makeArticle(slug: string): GuideArticle {
  return {
    slug,
    title: `Статья ${slug}`,
    shortTitle: `Статья ${slug}`,
    description: 'Проверочная статья для теста безопасности имён.',
    category: 'Основы',
    level: 'Начальный',
    readingTime: 3,
    updated: '18.12.2026',
    intro: 'Вступление.',
    sections: [],
    sources: [],
  }
}

test('безопасность имён: id/slug с .., /, \\, % и верхним регистром пропускаются, файлы не выходят за dist', async () => {
  const badRoot = join(tmpRoot, 'malicious')
  const badDist = join(badRoot, 'dist')
  mkdirSync(join(badDist, 'data'), { recursive: true })
  mkdirSync(join(badDist, 'assets'), { recursive: true })
  writeFileSync(join(badDist, 'index.html'), '<!doctype html><html lang="ru"><head><title>dequantLabs</title></head><body><div id="root"></div></body></html>', 'utf8')
  writeFileSync(join(badDist, 'assets', 'app-test.js'), 'console.log("spa")', 'utf8')
  writeFileSync(join(badRoot, 'sentinel.txt'), 'do not touch', 'utf8')
  writeFileSync(join(badRoot, 'package.json'), '{"name":"outside"}', 'utf8')

  const model = (id: string): Partial<AIModel> => ({ id, company: 'Test', name: `Model ${id}`, shortName: id, bestFor: 'Тест', price: '$0', accessLabel: 'Бесплатно' })
  writeFileSync(join(badDist, 'data', 'models.json'), JSON.stringify({
    verifiedAt: '2026-12-12T12:00:00.000Z',
    models: [
      model('ok-model'),
      model('../evil'),
      model('..'),
      model('a/b'),
      model('UPPER'),
      model('online'),
      model('ok..dots'),
      model('%2e%2e'),
      model('ok-model'),
    ],
  }), 'utf8')
  const snapshot = {
    'test/source': {
      updatedAt: '2026-12-18T00:00:00.000Z',
      entries: [
        { id: 'good/Repo', task: 'llm', createdAt: '2026-01-02T00:00:00.000Z' },
        { id: 'UPPER/Repo', task: 'llm', createdAt: '2026-01-03T00:00:00.000Z' },
        { id: 'evil/../../etc', task: 'llm' },
        { id: 'a/b/c', task: 'llm' },
        { id: '..%2f..%2f', task: 'llm' },
        { id: 'good/..', task: 'llm' },
        { id: 'good/re..po', task: 'llm' },
        { id: 'good\\Repo', task: 'llm' },
        { id: 'good/Repo', task: 'code', createdAt: '2026-01-02T00:00:00.000Z' },
      ],
    },
  }
  writeFileSync(join(badDist, 'data', 'online-models.json'), JSON.stringify(snapshot), 'utf8')

  const articles = [
    makeArticle('ok-article'),
    makeArticle('../evil'),
    makeArticle('ok..dots'),
    makeArticle('UPPER'),
    makeArticle('a/b'),
    makeArticle('ok-article'),
  ]
  const bad = await generatePreviews({
    distDir: badDist,
    siteUrl: SITE,
    images: false,
    articles,
    log: noop,
  })

  assert.equal(bad.counts.editorial, 1)
  assert.equal(bad.counts.online, 2)
  assert.equal(bad.counts.articles, 1)
  assert.equal(bad.counts.total, 4)
  assert.equal(bad.pages.map(page => page.relativePath).sort().join('\n'), [
    'learn/articles/ok-article/index.html',
    'models/ok-model/index.html',
    'models/online/good/repo/index.html',
    'models/online/upper/repo/index.html',
  ].join('\n'))

  // Верхний регистр в онлайн-id: путь в нижнем регистре, отображаемый id и редирект — исходные/канонические.
  const upper = pageByPath(bad.pages, 'models/online/upper/repo/index.html')
  assert.equal(upper.id, 'UPPER/Repo')
  assert.equal(upper.title, 'UPPER/Repo — dequantLabs')
  assert.equal(upper.redirectTarget, '/#/models?model=online:upper/repo')
  const good = pageByPath(bad.pages, 'models/online/good/repo/index.html')
  assert.equal(good.description.includes('Языковые модели, Код и агенты'), true)

  // Все небезопасные записи попали в skipped, а не в файлы.
  assert.ok(bad.skipped.length >= 15, `skipped: ${bad.skipped.length}`)
  const skippedIds = bad.skipped.map(entry => entry.id)
  for (const malicious of ['../evil', '..', 'a/b', 'ok..dots', '%2e%2e', 'evil/../../etc', 'a/b/c', 'good/..', 'good/re..po', 'good\\Repo']) {
    assert.ok(skippedIds.includes(malicious), `пропущен опасный id: ${malicious}`)
  }
  assert.equal(bad.skipped.some(entry => entry.kind === 'editorial' && entry.id === 'UPPER'), true)
  assert.equal(bad.skipped.some(entry => entry.kind === 'article' && entry.id === 'UPPER'), true)

  // Ни один файл не выходит за dist и не содержит '..' / 'evil' в пути; sentinel и package.json не тронуты.
  const files = listFiles(badDist)
  for (const file of files) {
    assert.equal(file.includes('..'), false, file)
    assert.equal(/evil|escape|etc|sentinel|package\.json/i.test(file), false, file)
    assert.equal(file.startsWith('/'), false, file)
  }
  assert.deepEqual(files.filter(file => file.startsWith('models/') || file.startsWith('learn/')).sort(), [
    'learn/articles/ok-article/index.html',
    'models/ok-model/index.html',
    'models/online/good/repo/index.html',
    'models/online/upper/repo/index.html',
  ])
  assert.equal(readFileSync(join(badRoot, 'sentinel.txt'), 'utf8'), 'do not touch')
  assert.equal(readFileSync(join(badRoot, 'package.json'), 'utf8'), '{"name":"outside"}')
  assert.equal(existsSync(join(badRoot, 'evil')), false)
  assert.equal(existsSync(join(badRoot, 'models')), false)
  // Sitemap содержит только 4 валидных URL + главную.
  const badSitemap = readFileSync(join(badDist, 'sitemap.xml'), 'utf8')
  assert.equal([...badSitemap.matchAll(/<loc>/g)].length, 5)
  assert.equal(badSitemap.includes('..'), false)
})

// ─────────────────────────────────────────────────────────────────────────────
// 8. server/previews.ts: резолвер, кэш, безопасность
// ─────────────────────────────────────────────────────────────────────────────

test('resolvePreview / resolvePreviewFile: слэш и без, index.html, регистр, заголовки', () => {
  const editorial = resolvePreview(distDir, '/models/openai-astra/')
  assert.ok(editorial)
  assert.equal(editorial.filePath, join(distDir, 'models', 'openai-astra', 'index.html'))
  assert.equal(editorial.contentType, PREVIEW_CONTENT_TYPE)
  assert.equal(editorial.contentType, 'text/html; charset=utf-8')
  assert.equal(editorial.cacheControl, PREVIEW_CACHE_CONTROL)
  assert.equal(editorial.cacheControl, 'no-cache')

  for (const path of [
    '/models/openai-astra',
    '/models/openai-astra/',
    '/models/openai-astra/index.html',
    '/models/OpenAI-Astra/',
    '/models/online/moonshotai/kimi-k3.1-pro',
    '/models/online/moonshotai/kimi-k3.1-pro/',
    '/models/online/moonshotai/kimi-k3.1-pro/index.html',
    '/models/online/MoonshotAI/Kimi-K3.1-Pro/',
    '/learn/articles/local-model-formats',
    '/learn/articles/local-model-formats/',
    '/learn/articles/local-model-formats/index.html',
    '/learn/articles/Local-Model-Formats/',
  ]) {
    assert.ok(resolvePreviewFile(distDir, path), `resolvePreviewFile(${path})`)
    assert.ok(isPreviewPathname(path), `isPreviewPathname(${path})`)
  }
  // encoded pathname тоже принимается (в т.ч. закодированный завершающий слэш)
  assert.ok(resolvePreviewFile(distDir, '/models/online/moonshotai/kimi-k3.1-pro%2F'))
  assert.ok(resolvePreviewFile(distDir, '/models/openai-astra%2F'))

  for (const path of [
    '/',
    '/index.html',
    '/models',
    '/models/',
    '/models/online',
    '/models/online/',
    '/models/online/moonshotai',
    '/models/online/moonshotai/kimi-k3.1-pro/extra',
    '/models/openai-astra/extra',
    '/learn',
    '/learn/articles',
    '/learn/articles/',
    '/learn/articles/local-model-formats/extra',
    '/assets/app-test.js',
    '/data/models.json',
    '/sitemap.xml',
    '/robots.txt',
    '/og-cover.png',
    '/models/unknown-model/',
    '/models/online/unknown/repo/',
    '/learn/articles/unknown-article/',
    '/models/openai-astra/?x=1',
  ]) {
    assert.equal(resolvePreviewFile(distDir, path), null, `resolvePreviewFile(${path}) === null`)
  }

  // Форма маршрута без файла: isPreviewPathname — да, resolvePreview — нет.
  assert.equal(isPreviewPathname('/models/unknown-model/'), true)
  assert.equal(isPreviewPathname('/models/online/unknown/repo/'), true)
  assert.equal(isPreviewPathname('/learn/articles/unknown-article/'), true)
  assert.equal(resolvePreview(distDir, '/models/unknown-model/'), null)
  assert.equal(isPreviewPathname('/models/online/'), false)
  assert.equal(isPreviewPathname('/models/online/moonshotai/'), false)
  assert.equal(isPreviewPathname('/news'), false)

  // Нет dist — не падаем, возвращаем null.
  assert.equal(resolvePreviewFile(join(tmpRoot, 'missing-dist'), '/models/openai-astra/'), null)
})

test('безопасность резолвера: обход каталога, backslash, NUL, битый процент, двойное кодирование', () => {
  const attacks = [
    '/models/../../package.json',
    '/models/..%2f..%2fpackage.json',
    '/models/%2e%2e/%2e%2e/package.json',
    '/models/%252e%252e/%252e%252e/package.json',
    '/models/online/../../package.json',
    '/models/online/..%2f..%2fpackage.json',
    '/models/online/owner/..%2f..%2f..%2fpackage.json',
    '/models/online/owner/repo%2F..%2F..%2Fpackage.json',
    '/models/openai-astra%5c..%5c..%5cpackage.json',
    '/models/openai-astra%00/',
    '/models/%E0%A4%A',
    '/models/openai-astra/..%2findex.html',
    '/models/online/./repo/',
    '/models/online/owner/./',
    '/models/%2e/',
    '/learn/articles/..%2f..%2fpackage.json',
    '/learn/articles/%2e%2e/',
    '/models/online/owner/repo/../',
    '/models//openai-astra/',
    '/models/openai-astra//',
    '/models/openai-astra/%2e%2e%2f%2e%2e%2fpackage.json',
    'models/../../package.json',
    '/..%5c..%5cpackage.json',
  ]
  for (const attack of attacks) {
    assert.equal(resolvePreviewFile(distDir, attack), null, `атака отклонена: ${attack}`)
    assert.equal(resolvePreview(distDir, attack), null, `атака отклонена: ${attack}`)
  }
  // Валидные имена с одиночной точкой/дефисом не ломаются.
  assert.ok(resolvePreviewFile(distDir, '/models/online/moonshotai/kimi-k3.1-pro/'), 'точка в имени repo допустима')
  assert.equal(isPreviewPathname('/models/..%2f..%2fpackage.json'), false)
  assert.equal(isPreviewPathname('/models/online/owner/re..po/'), false, 'двойная точка в сегменте запрещена')
  assert.equal(isPreviewPathname('/models/ok..dots/'), false, 'двойная точка в id запрещена')
})

// ─────────────────────────────────────────────────────────────────────────────
// 9. Экспресс-подобная статика: preview вместо SPA-fallback, старые hash-ссылки живы
// ─────────────────────────────────────────────────────────────────────────────

test('статический сервер: preview HTML вместо SPA-fallback, no-cache, старые hash-маршруты не затронуты', async () => {
  const server = await startPreviewServer(distDir)
  try {
    const editorial = await fetch(`${server.baseUrl}/models/openai-astra/`)
    assert.equal(editorial.status, 200)
    assert.equal(editorial.headers.get('content-type'), 'text/html; charset=utf-8')
    assert.equal(editorial.headers.get('cache-control'), 'no-cache')
    const editorialHtml = await editorial.text()
    assert.equal(editorialHtml.includes('<div id="root">'), false)
    assert.ok(editorialHtml.includes('GPT-6.2 Astra — dequantLabs'))
    assert.ok(editorialHtml.includes('location.replace("/#/models?model=openai-astra")'))
    assert.ok(editorialHtml.includes('og:title'))

    // Без завершающего слэша — тот же preview.
    const noSlash = await fetch(`${server.baseUrl}/models/openai-astra`)
    assert.equal(noSlash.status, 200)
    assert.equal(await noSlash.text(), editorialHtml)
    assert.equal(noSlash.headers.get('cache-control'), 'no-cache')

    // Онлайн и статья.
    const online = await fetch(`${server.baseUrl}/models/online/moonshotai/kimi-k3.1-pro/`)
    assert.equal(online.status, 200)
    assert.equal(online.headers.get('cache-control'), 'no-cache')
    const onlineHtml = await online.text()
    assert.ok(onlineHtml.includes('moonshotai/Kimi-K3.1-Pro — dequantLabs'))
    assert.ok(onlineHtml.includes('location.replace("/#/models?model=online:moonshotai/kimi-k3.1-pro")'))
    assert.equal(onlineHtml.includes('<div id="root">'), false)

    const article = await fetch(`${server.baseUrl}/learn/articles/local-model-formats/`)
    assert.equal(article.status, 200)
    assert.equal(article.headers.get('cache-control'), 'no-cache')
    const articleHtml = await article.text()
    assert.ok(articleHtml.includes('Форматы локальных моделей (GGUF, safetensors) — dequantLabs'))
    assert.ok(articleHtml.includes('location.replace("/#/learn/articles/local-model-formats")'))
    assert.equal(articleHtml.includes('<div id="root">'), false)

    // Sitemap и robots отдаются как статика с корректным Content-Type.
    const sitemap = await fetch(`${server.baseUrl}/sitemap.xml`)
    assert.equal(sitemap.status, 200)
    assert.match(sitemap.headers.get('content-type') ?? '', /application\/xml/)
    assert.ok((await sitemap.text()).includes('<urlset'))
    const robots = await fetch(`${server.baseUrl}/robots.txt`)
    assert.equal(robots.status, 200)
    assert.match(robots.headers.get('content-type') ?? '', /text\/plain/)
    assert.ok((await robots.text()).includes('Sitemap: https://dequantlabs.ru/sitemap.xml'))
  } finally {
    await server.close()
  }
})

test('статический сервер: SPA-fallback для разделов и старых hash-ссылок, 404 для ассетов', async () => {
  const server = await startPreviewServer(distDir)
  try {
    // Разделы по-прежнему получают index.html приложения (hash-роутинг).
    for (const route of ['/', '/models', '/learn/articles', '/learn/local', '/news', '/calculator', '/evidence']) {
      const response = await fetch(`${server.baseUrl}${route}`)
      assert.equal(response.status, 200, route)
      assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8', route)
      const html = await response.text()
      assert.ok(html.includes('<div id="root"></div>'), `${route}: SPA-fallback`)
      assert.equal(html.includes('location.replace('), false, `${route}: не preview-страница`)
    }
    // Старые hash-ссылки: браузер не отправляет фрагмент, сервер отдаёт index.html;
    // сам hash-маршрут обрабатывает SPA — preview-файлы его не перехватывают.
    const hashLink = await fetch(`${server.baseUrl}/#/models?model=openai-astra`)
    assert.equal(hashLink.status, 200)
    assert.ok((await hashLink.text()).includes('<div id="root"></div>'))
    const hashArticle = await fetch(`${server.baseUrl}/#/learn/articles/local-model-formats`)
    assert.equal(hashArticle.status, 200)
    assert.ok((await hashArticle.text()).includes('<div id="root"></div>'))

    // Неизвестный путь-«страница» — SPA-fallback, без ложного preview.
    const unknown = await fetch(`${server.baseUrl}/models/unknown-model/`)
    assert.equal(unknown.status, 200)
    assert.match(unknown.headers.get('cache-control') ?? '', /no-cache/, 'preview-подобный путь не кэшируется надолго')
    assert.ok((await unknown.text()).includes('<div id="root"></div>'))

    // Ассеты: долгий кэш; отсутствующий ассет — 404, а не index.html.
    const asset = await fetch(`${server.baseUrl}/assets/app-test.js`)
    assert.equal(asset.status, 200)
    assert.match(asset.headers.get('cache-control') ?? '', /immutable/)
    assert.match(asset.headers.get('content-type') ?? '', /javascript/)
    const missing = await fetch(`${server.baseUrl}/assets/missing.js`)
    assert.equal(missing.status, 404)
    const missingPageAsset = await fetch(`${server.baseUrl}/models/openai-astra/missing.js`)
    assert.equal(missingPageAsset.status, 404)

    // Выход за dist запрещён и на уровне HTTP (encoded traversal).
    const traversal = await rawGet(server.port, '/models/..%2f..%2fpackage.json')
    assert.ok([400, 403, 404].includes(traversal.status), `traversal status ${traversal.status}`)
    assert.equal(traversal.body.includes('"dequant-io"'), false)
    const traversal2 = await rawGet(server.port, '/learn/articles/..%2f..%2f..%2fpackage.json')
    assert.ok([400, 403, 404].includes(traversal2.status), `traversal status ${traversal2.status}`)
    assert.equal(traversal2.body.includes('"dequant-io"'), false)
    const traversal3 = await rawGet(server.port, '/models/online/a/..%2f..%2f..%2fpackage.json')
    assert.ok([400, 403, 404].includes(traversal3.status), `traversal status ${traversal3.status}`)
    assert.equal(traversal3.body.includes('"dequant-io"'), false)
  } finally {
    await server.close()
  }
})

test('старые hash-ссылки не ломаются: index.html не изменён, preview-пути не пересекаются с hash-маршрутами', () => {
  // index.html — тот же SPA-шелл, что и до генерации; hash-маршруты клиентские.
  assert.equal(readFileSync(join(distDir, 'index.html'), 'utf8'), indexBefore)
  assert.equal(existsSync(join(distDir, 'learn', 'local', 'index.html')), false)
  assert.equal(existsSync(join(distDir, 'news', 'index.html')), false)
  assert.equal(existsSync(join(distDir, 'models', 'online', 'index.html')), false)
  assert.equal(isPreviewPathname('/learn/local'), false)
  assert.equal(isPreviewPathname('/news'), false)
  assert.equal(isPreviewPathname('/models'), false)
  assert.equal(isPreviewPathname('/learn/articles'), false)
  assert.equal(resolvePreviewFile(distDir, '/learn/local'), null)
  assert.equal(resolvePreviewFile(distDir, '/guides/local-model-formats'), null)
  // Redirect-таргеты — именно hash-маршруты приложения.
  for (const page of result.pages) {
    assert.match(page.redirectTarget, /^\/#\/(?:models\?model=|learn\/articles\/)/)
  }
})
