// Рендер индивидуальных OG-карточек 1200×630 через headless Chrome (CDP-харнесс
// scripts/e2e/lib/cdp.mjs). Используется генератором превью только для
// отсутствующих картинок; при недоступном Chrome генератор продолжает работу
// с общей og-cover.png.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launchChrome, killChrome, Cdp, getFreePort, sleep } from '../e2e/lib/cdp.mjs'

const CARD_WIDTH = 1200
const CARD_HEIGHT = 630

function chromeCandidates(explicit) {
  // Явно заданный путь (флаг --chrome-path / переменная CHROME_PATH) считаем
  // авторитетным: если он неверный, честно сообщаем о недоступности Chrome,
  // а не подменяем его другим браузером. Иначе ищем стандартные пути.
  if (explicit) return [explicit]
  if (process.env.CHROME_PATH) return [process.env.CHROME_PATH]
  return [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ]
}

export function findChrome(explicit) {
  for (const candidate of chromeCandidates(explicit)) {
    try {
      if (existsSync(candidate)) return candidate
    } catch { /* ignore */ }
  }
  return null
}

function pngSize(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24) return null
  if (buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

/**
 * Рендерит jobs = [{ kind, slug, html, outputFile }] в PNG 1200×630.
 * Возвращает { available, reason?, rendered: string[], failed: [{kind,slug,reason}] }.
 * Никогда не бросает исключение наружу: при недоступном Chrome/ошибке рендера
 * возвращает available:false / список failed, чтобы сборка могла откатиться на og-cover.png.
 */
export async function renderOgCards(jobs, options = {}) {
  const log = options.log ?? (() => {})
  const chromePath = findChrome(options.chromePath)
  if (!chromePath) {
    return { available: false, reason: 'Chrome не найден (задайте CHROME_PATH)', rendered: [], failed: [] }
  }
  if (!jobs.length) return { available: true, rendered: [], failed: [] }

  const workDir = mkdtempSync(join(tmpdir(), 'dequant-og-'))
  const profileDir = join(workDir, 'chrome-profile')
  let launched = null
  let cdp = null
  const rendered = []
  const failed = []
  try {
    const port = await getFreePort()
    launched = await launchChrome({ port, profileDir, chromePath, width: CARD_WIDTH, height: CARD_HEIGHT })
    cdp = await Cdp.connect({ port, artifactsDir: workDir, label: 'og' })
    await cdp.init({ blockedUrls: [] })
    await cdp.setViewport({ width: CARD_WIDTH, height: CARD_HEIGHT, deviceScaleFactor: 1 })

    for (const [index, job] of jobs.entries()) {
      try {
        const htmlFile = join(workDir, `card-${String(index).padStart(3, '0')}.html`)
        writeFileSync(htmlFile, job.html, 'utf8')
        const url = pathToFileURL(htmlFile).href
        await cdp.send('Page.navigate', { url })
        await cdp.waitFor(
          "document.readyState === 'complete' && document.fonts.status === 'loaded' && Array.from(document.images).every(img => img.complete && img.naturalWidth > 0)",
          { timeout: 20_000, interval: 80, label: `OG ${job.kind}/${job.slug}` },
        )
        // Даём кадру дорисоваться после загрузки шрифтов/картинок.
        await sleep(120)
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false })
        const buffer = Buffer.from(data, 'base64')
        const size = pngSize(buffer)
        if (!size || size.width !== CARD_WIDTH || size.height !== CARD_HEIGHT) {
          throw new Error(`неожиданный размер PNG: ${size ? `${size.width}×${size.height}` : 'не PNG'}`)
        }
        mkdirSync(dirname(job.outputFile), { recursive: true })
        writeFileSync(job.outputFile, buffer)
        rendered.push(job.outputFile)
        log(`  OG ${job.kind}/${job.slug}: ${Math.round(buffer.length / 1024)} КБ`)
      } catch (error) {
        failed.push({ kind: job.kind, slug: job.slug, reason: error instanceof Error ? error.message : String(error) })
        log(`  OG ${job.kind}/${job.slug}: не удалось — ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return { available: true, rendered, failed }
  } catch (error) {
    return {
      available: false,
      reason: error instanceof Error ? error.message : String(error),
      rendered,
      failed: jobs.slice(rendered.length).map(job => ({ kind: job.kind, slug: job.slug, reason: 'Chrome/CDP недоступен' })),
    }
  } finally {
    try { await cdp?.close() } catch { /* ignore */ }
    try { killChrome(launched) } catch { /* ignore */ }
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try { rmSync(workDir, { recursive: true, force: true }); break } catch { await sleep(150) }
    }
  }
}
