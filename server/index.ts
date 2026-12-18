import { createServer, type Server } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { loadConfig, type ServerConfig } from './config.ts'
import { createApp, type App } from './app.ts'

/**
 * Локальный сервер dequant.io: API + статика собранного SPA (dist/).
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
  if (pathname.startsWith('/assets/')) return 'public, max-age=31536000, immutable'
  if (pathname === '/' || pathname === '/index.html' || pathname === '/sw.js' || pathname === '/registerSW.js' || pathname === '/manifest.webmanifest') {
    return 'no-cache, no-store, must-revalidate'
  }
  if (pathname.startsWith('/data/')) return 'public, max-age=0, must-revalidate'
  return 'public, max-age=3600'
}

function sendFile(filePath: string, pathname: string, res: import('node:http').ServerResponse, headOnly = false): void {
  let data: Buffer
  try {
    data = readFileSync(filePath)
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('404')
    return
  }
  res.writeHead(200, {
    'Content-Type': MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': data.length,
    'Cache-Control': cacheControl(pathname),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  })
  res.end(headOnly ? undefined : data)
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
      const isFile = existsSync(candidate) && statSync(candidate).isFile()
      if (isFile) {
        sendFile(candidate, url.pathname, res, req.method === 'HEAD')
        return
      }
      const looksLikeAsset = extname(relative) !== ''
      if (looksLikeAsset || !existsSync(indexFile)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('404')
        return
      }
      // SPA fallback: hash-маршруты и «красивые» пути получают index.html.
      sendFile(indexFile, '/index.html', res, req.method === 'HEAD')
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
  console.log(`dequant.io server: ${address}`)
  console.log(`  static: ${config.distDir}`)
  console.log(`  auth providers: ${config.auth.providers.length ? config.auth.providers.map(provider => provider.id).join(', ') : 'не настроены (вход скрыт)'}`)
  if (config.auth.warnings.length) config.auth.warnings.forEach(warning => console.warn(`  [auth] ${warning}`))
  console.log(`  assistant: ${config.assistant.enabled ? `${config.assistant.provider} / ${config.assistant.model}` : 'выключен'}`)
  console.log(`  calculator: dequant-reference + Magnitude ${config.calculator.magnitudeCommit.slice(0, 7)} (${config.calculator.magnitudeBin ? 'bin задан' : 'бинарник не собран'})`)
  if (!existsSync(indexFile)) console.warn('  ВНИМАНИЕ: dist/index.html не найден — выполните npm run build')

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
