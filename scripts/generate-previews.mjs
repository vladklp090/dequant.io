#!/usr/bin/env node
// Генератор индивидуальных preview-страниц dequantLabs.
//
// Запуск (после vite build):
//   node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/generate-previews.mjs
//
// Что делает: читает собранный dist/ (index.html + data/*.json) и src/data/articles.ts,
// пишет models/<id>/index.html, models/online/<owner>/<repo>/index.html,
// learn/articles/<slug>/index.html, sitemap.xml, robots.txt, а при необходимости —
// индивидуальные OG-карточки 1200×630 через headless Chrome (public/og + dist/og).
//
// Флаги:
//   --dist-dir <path>   каталог сборки (по умолчанию dist рядом со скриптом);
//   --site-url <url>    публичный URL (иначе VITE_SITE_URL / SITE_URL из env/.env;
//                       по умолчанию https://dequantlabs.ru);
//   --no-images         не использовать индивидуальные OG-картинки (только og-cover.png);
//   --force-images      перегенерировать 26 OG-карточек через Chrome, даже если файлы есть;
//   --chrome-path <exe> путь к Chrome (иначе CHROME_PATH / стандартные пути);
//   --quiet             не печатать прогресс;
//   --help, -h          справка.
//
// Chrome не обязателен: при его отсутствии/ошибке рендера сборка не падает,
// а страницы получают общую og-cover.png (см. --no-images для принудительного фолбэка).
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generatePreviews, normalizeSiteUrl, resolveSiteUrl } from './preview-template/generate.ts'

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const HELP = `Генератор preview-страниц dequantLabs

Использование:
  node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/generate-previews.mjs [флаги]

Флаги:
  --dist-dir <path>   каталог собранного dist (по умолчанию ${resolve(APP_ROOT, 'dist')})
  --site-url <url>    публичный URL сайта (иначе VITE_SITE_URL/SITE_URL из env/.env; по умолчанию https://dequantlabs.ru)
  --no-images         только общая og-cover.png (без индивидуальных OG-карточек)
  --force-images      перегенерировать 26 индивидуальных OG-карточек (15 моделей + 11 статей) через headless Chrome
  --chrome-path <exe> путь к Chrome (иначе CHROME_PATH или стандартные пути)
  --quiet             не печатать прогресс
  --help, -h          эта справка

Результат в dist/: models/<id>/index.html, models/online/<owner>/<repo>/index.html,
learn/articles/<slug>/index.html, sitemap.xml, robots.txt; при наличии картинок — og/**.png.
`

function fail(message) {
  console.error(`[previews] ${message}`)
  process.exit(1)
}

function parseArgs(argv) {
  const options = {
    distDir: resolve(APP_ROOT, 'dist'),
    siteUrl: undefined,
    images: true,
    forceImages: false,
    chromePath: undefined,
    quiet: false,
  }
  const takeValue = (index, flag) => {
    const value = argv[index + 1]
    if (!value || value.startsWith('--')) fail(`Флаг ${flag} требует значение`)
    return value
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      console.log(HELP)
      process.exit(0)
    } else if (arg === '--no-images') {
      options.images = false
    } else if (arg === '--force-images') {
      options.forceImages = true
    } else if (arg === '--quiet') {
      options.quiet = true
    } else if (arg === '--dist-dir' || arg === '--dist') {
      options.distDir = resolve(process.cwd(), takeValue(index, arg))
      index += 1
    } else if (arg.startsWith('--dist-dir=')) {
      options.distDir = resolve(process.cwd(), arg.slice('--dist-dir='.length))
    } else if (arg.startsWith('--dist=')) {
      options.distDir = resolve(process.cwd(), arg.slice('--dist='.length))
    } else if (arg === '--site-url') {
      options.siteUrl = takeValue(index, arg)
      index += 1
    } else if (arg.startsWith('--site-url=')) {
      options.siteUrl = arg.slice('--site-url='.length)
    } else if (arg === '--chrome-path') {
      options.chromePath = takeValue(index, arg)
      index += 1
    } else if (arg.startsWith('--chrome-path=')) {
      options.chromePath = arg.slice('--chrome-path='.length)
    } else {
      fail(`Неизвестный аргумент: ${arg}. Справка: --help`)
    }
  }
  if (options.forceImages && !options.images) {
    console.warn('[previews] --force-images игнорируется вместе с --no-images')
    options.forceImages = false
  }
  return options
}

// .env.local имеет приоритет над .env; переменные окружения процесса — выше обоих
// (process.loadEnvFile не перезаписывает уже заданные переменные).
function loadDotEnv() {
  for (const name of ['.env.local', '.env']) {
    const file = resolve(APP_ROOT, name)
    if (!existsSync(file)) continue
    try {
      process.loadEnvFile(file)
    } catch (error) {
      console.warn(`[previews] не удалось загрузить ${name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  loadDotEnv()
  if (options.siteUrl === undefined) options.siteUrl = resolveSiteUrl(process.env)
  const { siteUrl, basePath } = normalizeSiteUrl(options.siteUrl)
  const log = options.quiet ? undefined : message => console.log(message)

  if (log) {
    log(`[previews] siteUrl: ${siteUrl}${basePath ? ` (базовый путь: ${basePath})` : ''}`)
    log(`[previews] dist: ${options.distDir}`)
    log(`[previews] изображения: ${options.images ? (options.forceImages ? 'перегенерировать индивидуальные OG-карточки' : 'индивидуальные, если есть; иначе og-cover.png') : 'только og-cover.png (--no-images)'}`)
  }

  const result = await generatePreviews({
    distDir: options.distDir,
    appRoot: APP_ROOT,
    siteUrl,
    images: options.images,
    forceImages: options.forceImages,
    chromePath: options.chromePath,
    log,
  })

  if (log) {
    log(`[previews] страниц: ${result.counts.total} (редакционных ${result.counts.editorial}, онлайн ${result.counts.online}, статей ${result.counts.articles})`)
    log(`[previews] sitemap.xml: ${result.sitemap.urls} URL; robots.txt: ${result.robots.sitemapUrl}`)
    log(`[previews] OG-картинки: индивидуальных ${result.images.individual}, og-cover ${result.images.cover}; сгенерировано ${result.images.generated}, переиспользовано ${result.images.reused}`)
    if (result.skipped.length) {
      log(`[previews] пропущено записей с недопустимыми именами: ${result.skipped.length}`)
      for (const entry of result.skipped.slice(0, 10)) log(`  - ${entry.kind}: ${JSON.stringify(entry.id)} — ${entry.reason}`)
      if (result.skipped.length > 10) log(`  … и ещё ${result.skipped.length - 10}`)
    }
    if (result.images.failed.length) {
      const reason = result.images.failed[0]?.reason ?? 'причина не указана'
      log(`[previews] внимание: ${result.images.failed.length} индивидуальных OG-карточек не готовы (${reason}); для них используется og-cover.png`)
    }
    log(`[previews] готово: ${result.generatedFiles.length} файлов`)
  }
}

main().catch(error => {
  console.error(`[previews] ошибка: ${error instanceof Error ? error.message : String(error)}`)
  if (error instanceof Error && error.stack && process.env.DEBUG) console.error(error.stack)
  process.exit(1)
})
