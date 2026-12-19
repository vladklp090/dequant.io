#!/usr/bin/env node
// Проверка индивидуальных preview-страниц dequantLabs без интеграции в server/index.ts:
//   1) собирает временный dist (копия dist/ + generate-previews.mjs), не трогая основной dist;
//   2) поднимает мини-статический сервер с тем же контрактом resolvePreview/isPreviewPathname;
//   3) проверяет HTTP без JavaScript: мета-теги, 200, Content-Type, Cache-Control: no-cache,
//      SPA-fallback для разделов, 404 для ассетов, sitemap/robots, защиту от traversal;
//   4) в headless Chrome проверяет, что preview-страницы редиректят на рабочие hash-маршруты
//      (#/models?model=..., #/learn/articles/...), что старые hash-ссылки работают и что
//      без JavaScript видна подсказка со ссылкой.
//
// Запуск:
//   node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/e2e/previews-check.mjs
// Флаги: --dist-dir <path> (по умолчанию dist), --site-url <url> (https://dequantlabs.ru),
//        --work-dir <path> (по умолчанию .tmp/previews-e2e), --chrome-path <exe>, --keep.
import { createServer, request as httpRequest } from 'node:http'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generatePreviews, normalizeSiteUrl } from '../preview-template/generate.ts'
import { PREVIEW_CACHE_CONTROL, isPreviewPathname, resolvePreview } from '../../server/previews.ts'
import { launchChrome, killChrome, Cdp, getFreePort, sleep } from './lib/cdp.mjs'

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

function parseArgs(argv) {
  const options = {
    distDir: resolve(APP_ROOT, 'dist'),
    workDir: resolve(APP_ROOT, '.tmp', 'previews-e2e'),
    siteUrl: process.env.VITE_SITE_URL || process.env.SITE_URL || 'https://dequantlabs.ru',
    chromePath: process.env.CHROME_PATH,
    keep: false,
  }
  const take = (index, flag) => {
    const value = argv[index + 1]
    if (!value || value.startsWith('--')) throw new Error(`Флаг ${flag} требует значение`)
    return value
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--dist-dir') { options.distDir = resolve(process.cwd(), take(index, arg)); index += 1 }
    else if (arg.startsWith('--dist-dir=')) options.distDir = resolve(process.cwd(), arg.slice('--dist-dir='.length))
    else if (arg === '--site-url') { options.siteUrl = take(index, arg); index += 1 }
    else if (arg.startsWith('--site-url=')) options.siteUrl = arg.slice('--site-url='.length)
    else if (arg === '--work-dir') { options.workDir = resolve(process.cwd(), take(index, arg)); index += 1 }
    else if (arg.startsWith('--work-dir=')) options.workDir = resolve(process.cwd(), arg.slice('--work-dir='.length))
    else if (arg === '--chrome-path') { options.chromePath = take(index, arg); index += 1 }
    else if (arg.startsWith('--chrome-path=')) options.chromePath = arg.slice('--chrome-path='.length)
    else if (arg === '--keep') options.keep = true
    else if (arg === '--help' || arg === '-h') { console.log('См. комментарий в начале scripts/e2e/previews-check.mjs'); process.exit(0) }
    else throw new Error(`Неизвестный аргумент: ${arg}`)
  }
  return options
}

const options = parseArgs(process.argv.slice(2))
const artifactsDir = resolve(APP_ROOT, 'scripts', 'e2e', 'artifacts', 'previews')
mkdirSync(artifactsDir, { recursive: true })

const checks = []
function check(name, ok, detail = '') {
  const passed = Boolean(ok)
  checks.push({ name, ok: passed, detail })
  console.log(`${passed ? '  ✓' : '  ✗'} ${name}${passed || !detail ? '' : ` — ${detail}`}`)
}
function section(title) {
  console.log(`\n${title}`)
}

// ── Мини-статический сервер (контракт для интеграции в server/index.ts) ──────
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
}

async function startServer(distRoot, basePath) {
  const indexFile = join(distRoot, 'index.html')
  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers })
    res.end(body)
  }
  const api = (pathname, res) => {
    const json = (status, body) => {
      const data = JSON.stringify(body)
      send(res, status, data, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(data) })
    }
    if (pathname === '/api/health') return json(200, { ok: true, service: 'previews-check' })
    if (pathname === '/api/status') return json(200, { ok: true })
    if (pathname === '/api/assistant/status') return json(200, { enabled: false, reason: 'previews-check' })
    if (pathname === '/api/auth/providers') return json(200, { providers: [], enabled: false })
    if (pathname === '/api/auth/me') return json(401, { error: { code: 'unauthenticated', message: 'Не выполнен вход' } })
    if (pathname === '/api/calculator/variants') return json(200, { variants: [], status: { available: false } })
    return json(404, { error: { code: 'not_found', message: 'Не найдено' } })
  }
  const server = createServer((req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      let pathname
      try {
        pathname = decodeURIComponent(url.pathname)
      } catch {
        send(res, 400, 'Bad Request')
        return
      }
      // API-заглушки (как в scripts/e2e/lib/server.mjs), чтобы SPA не шумел ошибками.
      if (pathname.startsWith('/api/')) return api(pathname, res)
      if (basePath && pathname.startsWith(`${basePath}/api/`)) return api(pathname.slice(basePath.length), res)

      // Монтируем dist в basePath (для dequantlabs.ru basePath === '').
      let distPath = pathname
      if (basePath) {
        if (pathname === basePath || pathname === `${basePath}/`) distPath = '/'
        else if (pathname.startsWith(`${basePath}/`)) distPath = pathname.slice(basePath.length)
        else return send(res, 404, '404')
      }
      // Service worker в проверке отключён — чтобы не перехватывал навигацию.
      if (distPath === '/sw.js' || distPath === '/registerSW.js') {
        return send(res, 200, '/* previews-check: service worker disabled */', { 'Content-Type': 'text/javascript; charset=utf-8' })
      }

      const preview = resolvePreview(distRoot, distPath)
      let filePath = preview?.filePath ?? null
      if (!filePath) {
        const candidate = resolve(distRoot, distPath.replace(/^\/+/, ''))
        if (candidate === distRoot || candidate.startsWith(distRoot + sep)) {
          try {
            if (statSync(candidate).isFile()) filePath = candidate
          } catch { /* нет файла */ }
        }
      }
      let fallback = false
      if (!filePath) {
        if (extname(distPath) !== '') return send(res, 404, '404')
        filePath = indexFile
        fallback = true
      }
      const data = readFileSync(filePath)
      const isAsset = filePath.startsWith(join(distRoot, 'assets') + sep)
      const isIndex = filePath === indexFile
      const cache = preview
        ? preview.cacheControl
        : fallback || isIndex
          ? 'no-cache, no-store, must-revalidate'
          : isPreviewPathname(distPath)
            ? PREVIEW_CACHE_CONTROL
            : isAsset
              ? 'public, max-age=31536000, immutable'
              : 'public, max-age=3600'
      res.writeHead(200, {
        'Content-Type': preview?.contentType ?? MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
        'Cache-Control': cache,
        'Content-Length': data.length,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
      })
      res.end(data)
    } catch (error) {
      send(res, 500, `previews-check server error: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
  await new Promise((resolveListen, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolveListen())
  })
  const address = server.address()
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    port: address.port,
    close: () => new Promise(resolveClose => {
      server.close(() => resolveClose())
      server.closeAllConnections?.()
    }),
  }
}

function rawGet(port, path) {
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

function pngSize(buffer) {
  if (buffer.length < 24 || buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

function metaContent(html, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = html.match(new RegExp(`<meta (?:name|property)="${escaped}" content="([^"]*)"`))
  return match ? match[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>') : null
}

function findChrome(explicit) {
  const candidates = [
    explicit,
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean)
  return candidates.find(candidate => existsSync(candidate)) ?? null
}

let server = null
let launched = null
let cdp = null
let tempDist = ''
let exitCode = 0

try {
  const normalized = normalizeSiteUrl(options.siteUrl)
  const { siteUrl, basePath } = normalized
  console.log(`previews-check · dist: ${options.distDir}`)
  console.log(`               siteUrl: ${siteUrl}${basePath ? ` (basePath ${basePath})` : ''} · временный dist: ${options.workDir}`)
  if (!existsSync(join(options.distDir, 'index.html'))) throw new Error(`dist/index.html не найден: ${options.distDir}. Нужна сборка (vite build).`)

  // ── 1. Временный dist: копия основного + свежая генерация preview ─────────
  section('1. Генерация preview-страниц во временный dist (основной dist не трогаем)')
  rmSync(options.workDir, { recursive: true, force: true })
  mkdirSync(options.workDir, { recursive: true })
  tempDist = join(options.workDir, 'dist')
  cpSync(options.distDir, tempDist, { recursive: true })
  for (const relative of ['models', 'learn/articles', 'og', 'sitemap.xml', 'robots.txt']) {
    rmSync(join(tempDist, relative), { recursive: true, force: true })
  }
  const indexBefore = readFileSync(join(tempDist, 'index.html'), 'utf8')
  const generated = await generatePreviews({ distDir: tempDist, appRoot: APP_ROOT, siteUrl, images: true, log: message => console.log(`  ${message}`) })
  check('страниц 510 (15 + 484 + 11)', generated.counts.total === 510 && generated.counts.editorial === 15 && generated.counts.online === 484 && generated.counts.articles === 11, JSON.stringify(generated.counts))
  check('index.html не изменён генератором', readFileSync(join(tempDist, 'index.html'), 'utf8') === indexBefore)
  check('sitemap.xml: 511 URL (главная + 510 preview)', generated.sitemap.urls === 511)
  check('robots.txt указывает на sitemap', readFileSync(join(tempDist, 'robots.txt'), 'utf8').includes(`Sitemap: ${siteUrl}/sitemap.xml`))
  check('OG-карточки: 26 индивидуальных, остальные — og-cover', generated.images.individual + generated.images.cover === 510, `individual=${generated.images.individual}, cover=${generated.images.cover}, failed=${generated.images.failed.length}`)

  // ── 2. HTTP без JavaScript ─────────────────────────────────────────────────
  section('2. HTTP без JavaScript: мета-теги, заголовки, SPA-fallback')
  server = await startServer(tempDist, basePath)
  const mount = `${server.baseUrl}${basePath}`
  const sitePrefix = `${siteUrl}/`

  async function checkPreview(path, expected) {
    const url = `${mount}${path}`
    try {
      const response = await fetch(url)
      const html = await response.text()
      const title = html.match(/<title>([^<]+)<\/title>/)?.[1] ?? ''
      const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1] ?? ''
      const redirect = html.match(/<script>location\.replace\("([^"]+)"\)<\/script>/)?.[1] ?? ''
      const ogImage = metaContent(html, 'og:image') ?? ''
      const ok = response.status === 200
        && response.headers.get('content-type') === 'text/html; charset=utf-8'
        && response.headers.get('cache-control') === 'no-cache'
        && title === expected.title
        && canonical === expected.canonical
        && redirect === expected.redirect
        && html.includes('property="og:title"')
        && html.includes('name="twitter:card" content="summary_large_image"')
        && html.includes('<noscript>')
        && !html.includes('<div id="root">')
        && !/<script[^>]+src=/.test(html)
      check(`GET ${basePath}${path} → preview HTML без JS`, ok, `status=${response.status} title=${title} redirect=${redirect}`)

      // Картинка превью реально отдаётся этим же сервером и имеет размер 1200×630.
      if (ogImage.startsWith(sitePrefix)) {
        const localImage = `${server.baseUrl}${basePath}${ogImage.slice(siteUrl.length)}`
        const imageResponse = await fetch(localImage)
        const imageBuffer = Buffer.from(await imageResponse.arrayBuffer())
        const size = pngSize(imageBuffer)
        check(`GET ${basePath}${ogImage.slice(siteUrl.length)} → PNG 1200×630`, imageResponse.status === 200 && imageResponse.headers.get('content-type') === 'image/png' && size?.width === 1200 && size?.height === 630, `status=${imageResponse.status} size=${size ? `${size.width}×${size.height}` : 'n/a'}`)
      } else {
        check(`og:image абсолютный от siteUrl (${path})`, false, ogImage)
      }
    } catch (error) {
      check(`GET ${basePath}${path} → preview HTML без JS`, false, error instanceof Error ? error.message : String(error))
    }
  }

  await checkPreview('/models/openai-astra/', {
    title: 'GPT-6.2 Astra — dequantLabs',
    canonical: `${siteUrl}/models/openai-astra/`,
    redirect: `${basePath}/#/models?model=openai-astra`,
  })
  await checkPreview('/models/openai-astra', {
    title: 'GPT-6.2 Astra — dequantLabs',
    canonical: `${siteUrl}/models/openai-astra/`,
    redirect: `${basePath}/#/models?model=openai-astra`,
  })
  await checkPreview('/models/online/moonshotai/kimi-k3.1-pro/', {
    title: 'moonshotai/Kimi-K3.1-Pro — dequantLabs',
    canonical: `${siteUrl}/models/online/moonshotai/kimi-k3.1-pro/`,
    redirect: `${basePath}/#/models?model=online:moonshotai/kimi-k3.1-pro`,
  })
  await checkPreview('/models/online/MoonshotAI/Kimi-K3.1-Pro/', {
    title: 'moonshotai/Kimi-K3.1-Pro — dequantLabs',
    canonical: `${siteUrl}/models/online/moonshotai/kimi-k3.1-pro/`,
    redirect: `${basePath}/#/models?model=online:moonshotai/kimi-k3.1-pro`,
  })
  await checkPreview('/learn/articles/local-model-formats/', {
    title: 'Форматы локальных моделей (GGUF, safetensors) — dequantLabs',
    canonical: `${siteUrl}/learn/articles/local-model-formats/`,
    redirect: `${basePath}/#/learn/articles/local-model-formats`,
  })
  await checkPreview('/learn/articles/local-model-formats', {
    title: 'Форматы локальных моделей (GGUF, safetensors) — dequantLabs',
    canonical: `${siteUrl}/learn/articles/local-model-formats/`,
    redirect: `${basePath}/#/learn/articles/local-model-formats`,
  })

  // SPA-fallback для разделов и старых hash-ссылок.
  for (const route of ['/', '/models', '/learn/articles', '/learn/local', '/news', '/calculator']) {
    const response = await fetch(`${mount}${route}`)
    const html = await response.text()
    check(`GET ${basePath}${route} → SPA index.html (fallback)`, response.status === 200 && html.includes('<div id="root"></div>') && !html.includes('location.replace('))
  }
  {
    const response = await fetch(`${mount}/#/models?model=openai-astra`)
    const html = await response.text()
    check('старая hash-ссылка /#/models?model=openai-astra → index.html SPA', response.status === 200 && html.includes('<div id="root"></div>'))
  }
  {
    // В sitemap только реальные URL, без hash-дублей.
    const sitemap = await (await fetch(`${mount}/sitemap.xml`)).text()
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1])
    check('sitemap.xml: 511 loc, без hash-дублей', locs.length === 511 && locs[0] === `${siteUrl}/` && !locs.some(loc => loc.includes('#')))
    check('первые loc sitemap — главная, редакционная модель, статья, онлайн', locs[1] === `${siteUrl}/models/openai-astra/` && locs.some(loc => loc === `${siteUrl}/learn/articles/local-model-formats/`) && locs.some(loc => loc === `${siteUrl}/models/online/moonshotai/kimi-k3.1-pro/`), `[1]=${locs[1]}`)
    const robots = await (await fetch(`${mount}/robots.txt`)).text()
    check('robots.txt: User-agent, Disallow /api/, Sitemap', robots.includes('User-agent: *') && robots.includes('Disallow: /api/') && robots.includes(`Sitemap: ${siteUrl}/sitemap.xml`))
  }
  {
    // Ассеты и 404.
    const assetName = readdirSync(join(tempDist, 'assets')).find(name => name.endsWith('.js')) ?? 'app.js'
    const asset = await fetch(`${mount}/assets/${assetName}`)
    check('ассет отдаётся с immutable-кэшем', asset.status === 200 && /immutable/.test(asset.headers.get('cache-control') ?? ''))
    const missing = await fetch(`${mount}/assets/does-not-exist.js`)
    check('отсутствующий ассет → 404', missing.status === 404)
    const missingPreview = await fetch(`${mount}/models/no-such-model/`)
    const missingHtml = await missingPreview.text()
    check('несуществующая preview-страница → SPA-fallback, без ложного preview', missingPreview.status === 200 && missingHtml.includes('<div id="root"></div>') && /no-cache/.test(missingPreview.headers.get('cache-control') ?? ''))
    const traversal = await rawGet(server.port, `${basePath}/models/..%2f..%2fpackage.json`)
    check('traversal /models/..%2f..%2fpackage.json отклонён', [400, 403, 404].includes(traversal.status) && !traversal.body.includes('"dequant-io"'), `status=${traversal.status}`)
    const traversal2 = await rawGet(server.port, `${basePath}/learn/articles/..%2f..%2f..%2fpackage.json`)
    check('traversal /learn/articles/..%2f..%2f..%2fpackage.json отклонён', [400, 403, 404].includes(traversal2.status) && !traversal2.body.includes('"dequant-io"'), `status=${traversal2.status}`)
  }

  // ── 3. Браузер: редирект preview → hash-маршрут ───────────────────────────
  section('3. Headless Chrome: preview-редирект, карточка/статья, старые hash-ссылки, no-JS')
  const chromePath = findChrome(options.chromePath)
  if (!chromePath) {
    check('Chrome доступен для браузерной проверки', false, 'Chrome не найден; задайте CHROME_PATH')
    throw new Error('Chrome не найден')
  }
  const profileDir = join(options.workDir, 'chrome-profile')
  const cdpPort = await getFreePort()
  launched = await launchChrome({ port: cdpPort, profileDir, chromePath, width: 1440, height: 900 })
  cdp = await Cdp.connect({ port: cdpPort, artifactsDir, baseUrl: server.baseUrl, label: 'previews' })
  await cdp.init({ blockedUrls: ['https://*'] })
  await cdp.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 })
  await cdp.setMedia({ reducedMotion: false })

  const pageErrors = []
  async function navigateFresh(url) {
    await cdp.send('Page.navigate', { url: 'about:blank' })
    await sleep(120)
    cdp.clearDiagnostics()
    await cdp.send('Page.navigate', { url })
    await cdp.waitFor("document.readyState === 'complete'", { timeout: 20_000, label: `load ${url}` })
  }
  function hashState() {
    return cdp.evaluate("({ hash: location.hash, pathname: location.pathname, title: document.title })")
  }
  async function scenario(name, run) {
    try {
      await run()
    } catch (error) {
      check(name, false, error instanceof Error ? error.message : String(error))
    }
  }

  // 3.1 Редакционная модель → #/models?model=openai-astra
  await scenario('редакционная модель: preview → hash-маршрут → карточка', async () => {
    await navigateFresh(`${mount}/models/openai-astra/`)
    await cdp.waitFor(`location.pathname === ${JSON.stringify(`${basePath}/`)} && decodeURIComponent(location.hash) === '#/models?model=openai-astra'`, { timeout: 20_000, label: 'редирект на #/models?model=openai-astra' })
    await cdp.waitFor("document.querySelector('#model-detail-title')?.textContent?.includes('GPT-6.2 Astra')", { timeout: 15_000, label: 'карточка GPT-6.2 Astra' })
    await cdp.waitFor("document.querySelector('.model-standalone')", { timeout: 5000, label: 'standalone-карточка' })
    const state = await hashState()
    const heading = await cdp.text('#model-detail-title')
    check('редирект /models/openai-astra/ → /#/models?model=openai-astra', state.pathname === `${basePath}/` && decodeURIComponent(state.hash) === '#/models?model=openai-astra', JSON.stringify(state))
    check('карточка модели открылась (h1 = GPT-6.2 Astra)', heading.includes('GPT-6.2 Astra'), heading)
    check('title карточки — GPT-6.2 Astra — dequantLabs', state.title === 'GPT-6.2 Astra — dequantLabs', state.title)
    pageErrors.push(...cdp.pageErrors())
    await cdp.screenshot('01-editorial-redirect')
  })

  // 3.2 Онлайн-модель → #/models?model=online:<lower-id>
  await scenario('онлайн-модель: preview → hash-маршрут → карточка из онлайн-каталога', async () => {
    await navigateFresh(`${mount}/models/online/moonshotai/kimi-k3.1-pro/`)
    await cdp.waitFor(`location.pathname === ${JSON.stringify(`${basePath}/`)} && decodeURIComponent(location.hash) === '#/models?model=online:moonshotai/kimi-k3.1-pro'`, { timeout: 20_000, label: 'редирект на #/models?model=online:...' })
    await cdp.waitFor("document.querySelector('.model-standalone-footnote')?.textContent?.includes('moonshotai/Kimi-K3.1-Pro')", { timeout: 15_000, label: 'онлайн-карточка Kimi-K3.1-Pro' })
    const state = await hashState()
    const note = await cdp.text('.model-standalone-footnote')
    const body = await cdp.text('main')
    check('редирект /models/online/moonshotai/kimi-k3.1-pro/ → /#/models?model=online:moonshotai/kimi-k3.1-pro', state.pathname === `${basePath}/` && decodeURIComponent(state.hash) === '#/models?model=online:moonshotai/kimi-k3.1-pro', JSON.stringify(state))
    check('онлайн-карточка загрузилась (moonshotai/Kimi-K3.1-Pro)', note.includes('moonshotai/Kimi-K3.1-Pro') && !body.includes('Такой модели нет в каталоге'), note)
    check('title онлайн-карточки — moonshotai/Kimi-K3.1-Pro — dequantLabs', state.title === 'moonshotai/Kimi-K3.1-Pro — dequantLabs', state.title)
    pageErrors.push(...cdp.pageErrors())
    await cdp.screenshot('02-online-redirect')
  })

  // 3.3 Статья → #/learn/articles/local-model-formats
  await scenario('статья: preview → hash-маршрут → статья', async () => {
    await navigateFresh(`${mount}/learn/articles/local-model-formats/`)
    await cdp.waitFor(`location.pathname === ${JSON.stringify(`${basePath}/`)} && decodeURIComponent(location.hash) === '#/learn/articles/local-model-formats'`, { timeout: 20_000, label: 'редирект на #/learn/articles/...' })
    await cdp.waitFor("document.querySelector('h1')?.textContent?.includes('Форматы локальных моделей')", { timeout: 15_000, label: 'статья «Форматы локальных моделей»' })
    const state = await hashState()
    const heading = await cdp.text('h1')
    check('редирект /learn/articles/local-model-formats/ → /#/learn/articles/local-model-formats', state.pathname === `${basePath}/` && decodeURIComponent(state.hash) === '#/learn/articles/local-model-formats', JSON.stringify(state))
    check('статья открылась (h1 = Форматы локальных моделей…)', heading.includes('Форматы локальных моделей (GGUF, safetensors)'), heading)
    check('title статьи — Форматы локальных моделей (GGUF, safetensors) — dequantLabs', state.title === 'Форматы локальных моделей (GGUF, safetensors) — dequantLabs', state.title)
    pageErrors.push(...cdp.pageErrors())
    await cdp.screenshot('03-article-redirect')
  })

  // 3.4 Старые hash-ссылки не сломаны (через SPA, без preview-редиректа).
  await scenario('старые hash-ссылки: #/models?model=..., #/learn/articles/..., #/models', async () => {
    // Свежая загрузка SPA по старой hash-ссылке (как если бы её открыли из закладки/чата).
    await navigateFresh(`${mount}/?e2e=hash-editorial#/models?model=openai-astra`)
    await cdp.waitFor(`location.pathname === ${JSON.stringify(`${basePath}/`)} && location.hash === '#/models?model=openai-astra' && document.querySelector('#model-detail-title')?.textContent?.includes('GPT-6.2 Astra')`, { timeout: 20_000, label: 'hash-ссылка открывает карточку' })
    check('hash-ссылка #/models?model=openai-astra открывает карточку', (await cdp.text('#model-detail-title')).includes('GPT-6.2 Astra'))

    await navigateFresh(`${mount}/?e2e=hash-article#/learn/articles/local-model-formats`)
    await cdp.waitFor(`location.pathname === ${JSON.stringify(`${basePath}/`)} && location.hash === '#/learn/articles/local-model-formats' && document.querySelector('h1')?.textContent?.includes('Форматы локальных моделей')`, { timeout: 20_000, label: 'hash-ссылка открывает статью' })
    check('hash-ссылка #/learn/articles/local-model-formats открывает статью', (await cdp.text('h1')).includes('Форматы локальных моделей'))

    await navigateFresh(`${mount}/?e2e=hash-models#/models`)
    await cdp.waitFor(`location.pathname === ${JSON.stringify(`${basePath}/`)} && location.hash === '#/models' && document.querySelectorAll('.model-card').length > 0`, { timeout: 20_000, label: 'hash-маршрут каталога' })
    const cards = await cdp.count('.model-card')
    check('hash-маршрут #/models открывает каталог', cards > 0, `карточек: ${cards}`)
    pageErrors.push(...cdp.pageErrors())
    await cdp.screenshot('04-old-hash-link')
  })

  // 3.5 Без JavaScript: видна подсказка и ссылка, редиректа нет.
  await scenario('без JavaScript: title/description/ссылка/подсказка видны, редиректа нет', async () => {
    await cdp.send('Emulation.setScriptExecutionDisabled', { value: true })
    try {
      await navigateFresh(`${mount}/models/openai-astra/`)
      await cdp.waitFor("document.readyState === 'complete'", { timeout: 15_000, label: 'no-JS загрузка' })
      const state = await hashState()
      const text = await cdp.evaluate('document.body.innerText')
      const linkHref = await cdp.attr('a', 'href')
      const title = await cdp.evaluate('document.title')
      check('без JS: страница осталась на preview-URL (редиректа нет)', state.pathname === `${basePath}/models/openai-astra/` && state.hash === '', JSON.stringify(state))
      check('без JS: видны название и описание', text.includes('GPT-6.2 Astra') && text.includes('Универсальный агент и Codex'), text.slice(0, 120))
      check('без JS: видна подсказка про JavaScript', text.includes('Автоматическое перенаправление требует JavaScript'))
      check('без JS: ссылка ведёт на hash-маршрут', linkHref === `${basePath}/#/models?model=openai-astra`, String(linkHref))
      check('без JS: title в документе — GPT-6.2 Astra — dequantLabs', title === 'GPT-6.2 Astra — dequantLabs', title)
      await cdp.screenshot('05-nojs-fallback')
    } finally {
      await cdp.send('Emulation.setScriptExecutionDisabled', { value: false })
    }
  })

  const uniqueErrors = [...new Set(pageErrors.filter(Boolean))]
  check('в браузере нет исключений/console.error на проверенных сценариях', uniqueErrors.length === 0, uniqueErrors.join(' | ').slice(0, 400))
} catch (error) {
  check('проверка выполнена без фатальных ошибок', false, error instanceof Error ? error.message : String(error))
} finally {
  try { if (cdp) await cdp.close() } catch { /* ignore */ }
  try { killChrome(launched) } catch { /* ignore */ }
  try { if (server) await server.close() } catch { /* ignore */ }
  if (!options.keep) {
    try { rmSync(options.workDir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

const failed = checks.filter(item => !item.ok)
console.log(`\nИтого: ${checks.length - failed.length}/${checks.length} проверок пройдено${failed.length ? `, ${failed.length} провалено` : ''}.`)
if (failed.length) {
  console.log('Проваленные проверки:')
  for (const item of failed) console.log(`  ✗ ${item.name}${item.detail ? ` — ${item.detail}` : ''}`)
  exitCode = 1
}
console.log(`Скриншоты: ${artifactsDir}`)
process.exit(exitCode)
