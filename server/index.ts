import { createServer, type Server } from 'node:http'
import { existsSync, readFileSync, statSync, type Stats } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { loadConfig, type ServerConfig } from './config.ts'
import { createApp, type App } from './app.ts'
import { isPreviewPathname, resolvePreview } from './previews.ts'
import {
  getCompressedBuffer, isCompressiblePath, negotiateEncoding, warmCompression,
  type ContentEncoding,
} from './lib/compress.ts'

/**
 * Локальный сервер dequantLabs: API + статика собранного SPA (dist/).
 * Запуск: npm run server (порт 3030). Сборка: npm run build.
 */

function loadDotEnv(): void {
  for (const name of ['.env', '.env.local']) {
    const file = resolve(process.cwd(), name)
    if (!existsSync(file)) continue
    try {
      process.loadEnvFile(file)
    } catch (error) {
      console.warn(`[env] не удалось загрузить ${name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
}

function cacheControl(pathname: string): string {
  if (isPreviewPathname(pathname)) return 'no-cache'
  if (pathname.startsWith('/assets/')) return 'public, max-age=31536000, immutable'
  if (pathname === '/' || pathname === '/index.html' || pathname === '/sw.js' || pathname === '/registerSW.js' || pathname === '/manifest.webmanifest') {
    return 'no-cache, no-store, must-revalidate'
  }
  if (pathname.startsWith('/data/')) return 'public, max-age=0, must-revalidate'
  return 'public, max-age=3600'
}

function statFile(filePath: string): Stats | null {
  try {
    const info = statSync(filePath)
    return info.isFile() ? info : null
  } catch {
    return null
  }
}

/**
 * Отдаёт файл статики с gzip/brotli, если клиент их принимает и тип сжимаемый.
 * Сжатые байты кэшируются в памяти (см. lib/compress.ts), поэтому 1.3 МБ JS
 * не пережимается на каждый запрос. HEAD получает те же заголовки без тела.
 */
async function sendFile(
  filePath: string,
  pathname: string,
  req: import('node:http').IncomingMessage,
  res: import('node:http').ServerResponse,
  info: Stats,
  headOnly = false,
): Promise<void> {
  const extension = extname(filePath).toLowerCase()
  const contentType = MIME[extension] ?? 'application/octet-stream'
  const compressible = isCompressiblePath(filePath)
  let encoding: ContentEncoding = compressible ? negotiateEncoding(req.headers['accept-encoding']) : 'identity'
  let compressed: Buffer | null = null
  if (encoding !== 'identity') {
    try {
      compressed = await getCompressedBuffer(filePath, { mtimeMs: info.mtimeMs, size: info.size }, encoding)
    } catch {
      compressed = null
    }
    if (!compressed) encoding = 'identity'
  }

  let body: Buffer | null = null
  let length: number
  if (compressed) {
    body = compressed
    length = compressed.length
  } else if (headOnly) {
    // Для HEAD исходное тело не читаем: сжатый вариант уже посчитан выше,
    // а для identity достаточно размера файла.
    length = info.size
  } else {
    try {
      body = readFileSync(filePath)
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('404')
      return
    }
    length = body.length
  }

  const headers: Record<string, string | number> = {
    'Content-Type': contentType,
    'Content-Length': length,
    'Cache-Control': cacheControl(pathname),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  }
  // Vary нужен всегда, когда ответ потенциально зависит от Accept-Encoding,
  // даже если конкретный запрос получил identity (файл мал или уже сжат).
  if (compressible) headers.Vary = 'Accept-Encoding'
  if (encoding !== 'identity') headers['Content-Encoding'] = encoding
  res.writeHead(200, headers)
  res.end(headOnly ? undefined : body ?? undefined)
}

export interface DequantServer {
  server: Server
  app: App
  config: ServerConfig
  close: () => Promise<void>
}

/** Создаёт HTTP-сервер (API + статика dist) без запуска прослушивания. Удобно для тестов. */
export function createDequantServer(config: ServerConfig): DequantServer {
  const app = createApp({ config })
  const indexFile = join(config.distDir, 'index.html')
  const distRoot = resolve(config.distDir)

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      // CORS для публичного API (помощник/калькулятор): статика на dequantlabs.ru
      // (GitHub Pages) обращается к серверу на ПК через Tailscale Funnel.
      // Cookies не разрешаем (Allow-Credentials не выставляем): вход и
      // избранное работают только same-origin, поэтому чужой origin не может
      // воспользоваться сессией.
      if (url.pathname.startsWith('/api/')) {
        const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : ''
        const allowed = origin !== '' && config.corsOrigins.includes(origin)
        if (allowed) {
          res.setHeader('Access-Control-Allow-Origin', origin)
          res.setHeader('Vary', 'Origin')
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept')
          // Private Network Access: если публичная страница (dequantlabs.ru) обращается
          // к API на локальном IP (Tailscale 100.x на этом же ПК), Chrome может
          // спросить разрешение на доступ к локальной сети. Заголовок нужен для
          // preflight; сам пользователь при необходимости подтверждает доступ.
          res.setHeader('Access-Control-Allow-Private-Network', 'true')
          res.setHeader('Access-Control-Max-Age', '600')
        }
        if (req.method === 'OPTIONS') {
          res.writeHead(allowed ? 204 : 403, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end()
          return
        }
      }
      if (await app.handle(req, res)) return
      if (url.pathname.startsWith('/api/')) return
      // Статика
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Method Not Allowed')
        return
      }
      let decoded: string
      try {
        decoded = decodeURIComponent(url.pathname)
      } catch {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Bad Request')
        return
      }
      const relative = normalize(decoded).replace(/^([/\\])+/, '')
      const candidate = resolve(distRoot, relative)
      if (candidate !== distRoot && !candidate.startsWith(distRoot + sep)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Forbidden')
        return
      }
      // Индивидуальные превью /models/<id>/, /models/online/<owner>/<repo>/,
      // /learn/articles/<slug>/ лежат в dist как статические index.html с
      // мета-тегами. Проверяем их ДО looksLikeAsset: в именах онлайн-моделей
      // бывают точки (kimi-k3.1-pro), которые extname принял бы за расширение.
      const preview = resolvePreview(distRoot, decoded)
      if (preview) {
        const previewInfo = statFile(preview.filePath)
        if (previewInfo) {
          await sendFile(preview.filePath, url.pathname, req, res, previewInfo, req.method === 'HEAD')
          return
        }
      }
      const candidateInfo = statFile(candidate)
      if (candidateInfo) {
        await sendFile(candidate, url.pathname, req, res, candidateInfo, req.method === 'HEAD')
        return
      }
      const looksLikeAsset = extname(relative) !== ''
      const indexInfo = statFile(indexFile)
      if (looksLikeAsset || !indexInfo) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('404')
        return
      }
      // SPA fallback: hash-маршруты и «красивые» пути получают index.html.
      await sendFile(indexFile, '/index.html', req, res, indexInfo, req.method === 'HEAD')
    })().catch(error => {
      console.error('[server] request failed', error)
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('500')
      } else if (!res.writableEnded) res.end()
    })
  })

  return {
    server,
    app,
    config,
    close: () => new Promise<void>(resolvePromise => {
      server.close(() => {
        void app.close().finally(() => resolvePromise())
      })
      server.closeAllConnections?.()
      setTimeout(resolvePromise, 3000).unref()
    }),
  }
}

async function main(): Promise<void> {
  loadDotEnv()
  const config = loadConfig()
  const instance = createDequantServer(config)
  const { server } = instance
  const indexFile = join(config.distDir, 'index.html')

  await new Promise<void>((resolvePromise, reject) => {
    server.once('error', reject)
    server.listen(config.port, config.host, () => resolvePromise())
  })

  const address = `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`
  console.log(`dequantLabs server: ${address}`)
  console.log(`  static: ${config.distDir}`)
  console.log(`  auth providers: ${config.auth.providers.length ? config.auth.providers.map(provider => provider.id).join(', ') : 'не настроены (вход скрыт)'}`)
  if (config.auth.warnings.length) config.auth.warnings.forEach(warning => console.warn(`  [auth] ${warning}`))
  console.log(`  assistant: ${config.assistant.enabled ? `${config.assistant.provider} / ${config.assistant.model}` : 'выключен'}`)
  console.log(`  calculator: dequant-reference + Magnitude ${config.calculator.magnitudeCommit.slice(0, 7)} (${config.calculator.magnitudeBin ? 'bin задан' : 'бинарник не собран'})`)
  if (!existsSync(indexFile)) console.warn('  ВНИМАНИЕ: dist/index.html не найден — выполните npm run build')
  if (existsSync(indexFile)) {
    // Предсжатие статики в фоне: сервер уже слушает, а первый заход получает
    // готовые gzip/brotli-байты без задержки на сжатие.
    void warmCompression(config.distDir).then(stats => {
      const mib = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(2)} МиБ`
      console.log(`  compress: ${stats.files} файлов, br ${mib(stats.rawBytes)} → ${mib(stats.brBytes)}, gzip ${mib(stats.rawBytes)} → ${mib(stats.gzipBytes)} (${stats.ms} мс)`)
    }).catch(error => {
      console.warn(`  [compress] не удалось предсжать статику: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  const shutdown = () => {
    void instance.close().finally(() => process.exit(0))
    setTimeout(() => process.exit(0), 3500).unref()
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

const invokedPath = process.argv[1]?.replace(/\\/g, '/') ?? ''
const isMain = invokedPath === new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') ||
  invokedPath.endsWith('server/index.ts') || invokedPath.endsWith('server/index.js')
if (isMain) {
  void main().catch(error => {
    console.error('[server] не удалось запуститься:', error)
    process.exit(1)
  })
}
