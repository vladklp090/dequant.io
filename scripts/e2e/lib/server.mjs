// Мини-сервер для E2E: раздаёт собранный dist/ с SPA-fallback и отдаёт
// безопасные заглушки API, чтобы браузерные сценарии §8/§10 не зависели
// от параллельно разрабатываемого server/. Для проверки реального API
// используйте run.mjs --server=app (поднимает server/index.ts).
import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'

const MIME = {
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
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers })
  res.end(body)
}

export async function startStaticServer({ distDir, host = '127.0.0.1', port = 0 }) {
  const root = resolve(distDir)
  const indexFile = join(root, 'index.html')
  if (!existsSync(indexFile)) throw new Error(`dist/index.html не найден: ${indexFile}. Сначала выполните npm run build.`)

  const server = createServer((req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${host}`)
      const pathname = decodeURIComponent(url.pathname)

      // API-заглушки: честно сообщаем, что в статическом E2E-режиме API не смонтирован.
      if (pathname.startsWith('/api/')) {
        if (pathname === '/api/health') return send(res, 200, JSON.stringify({ status: 'ok', e2e: 'static' }), { 'Content-Type': 'application/json; charset=utf-8' })
        if (pathname === '/api/assistant/status') {
          return send(res, 200, JSON.stringify({ enabled: false, reason: 'E2E static server: assistant API is not mounted' }), { 'Content-Type': 'application/json; charset=utf-8' })
        }
        // Гостевой режим §7: провайдеры не настроены, пользователя нет.
        if (pathname === '/api/auth/providers') {
          return send(res, 200, JSON.stringify({ providers: [], enabled: false }), { 'Content-Type': 'application/json; charset=utf-8' })
        }
        if (pathname === '/api/auth/me') return send(res, 401, JSON.stringify({ error: 'unauthorized' }), { 'Content-Type': 'application/json; charset=utf-8' })
        return send(res, 404, JSON.stringify({ error: 'not_found', e2e: 'static' }), { 'Content-Type': 'application/json; charset=utf-8' })
      }

      // Service worker в E2E отключён: пустой SW не перехватывает запросы и не кэширует старые ассеты.
      if (pathname === '/sw.js' || pathname === '/registerSW.js') {
        return send(res, 200, '/* e2e: service worker disabled */', { 'Content-Type': 'text/javascript; charset=utf-8' })
      }

      let filePath = normalize(join(root, pathname))
      if (!filePath.startsWith(root + sep) && filePath !== root) return send(res, 403, '403')

      let isFile = false
      try { isFile = statSync(filePath).isFile() } catch { isFile = false }
      if (!isFile) {
        // SPA-fallback только для «страничных» маршрутов без расширения и не для assets/.
        const looksLikeAsset = pathname.startsWith('/assets/') || pathname.startsWith('/data/') || extname(pathname) !== ''
        if (looksLikeAsset) return send(res, 404, '404')
        filePath = indexFile
      }
      const data = readFileSync(filePath)
      send(res, 200, data, { 'Content-Type': MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream' })
    } catch (error) {
      send(res, 500, `E2E server error: ${error instanceof Error ? error.message : String(error)}`)
    }
  })

  await new Promise((resolveListen, reject) => {
    server.once('error', reject)
    server.listen(port, host, resolveListen)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Не удалось определить порт E2E-сервера')
  return {
    url: `http://${host}:${address.port}`,
    port: address.port,
    close: () => new Promise(resolveClose => server.close(() => resolveClose())),
  }
}
