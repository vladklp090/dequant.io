import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Router } from '../lib/router.ts'
import { loadConfig, type ServerConfig } from '../config.ts'

export interface TestServer {
  url: string
  port: number
  router: Router
  config: ServerConfig
  close: () => Promise<void>
}

/** Поднимает тестовый HTTP-сервер с указанными маршрутами на случайном порту. */
export async function startRouterServer(
  register: (router: Router, config: ServerConfig) => void,
  env: Record<string, string> = {},
): Promise<TestServer> {
  const config = loadConfig({ NODE_ENV: 'test', ...env }, { cwd: process.cwd() })
  const router = new Router()
  register(router, config)
  const server = createServer((req, res) => {
    void router.handle(req, res).then(handled => {
      if (handled) return
      const payload = JSON.stringify({ error: { code: 'not_found', message: 'Не найдено' } })
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(payload) })
      res.end(payload)
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    router,
    config,
    close: () => new Promise<void>(resolve => {
      server.close(() => resolve())
      server.closeAllConnections?.()
    }),
  }
}

export interface ApiResult<T = unknown> {
  status: number
  headers: Headers
  body: T
  text: string
}

export interface ApiInit {
  method?: string
  body?: unknown
  headers?: Record<string, string>
  cookie?: string
  redirect?: RequestRedirect
}

/** Запрос к тестовому API с JSON-сериализацией и разбором ответа. */
export async function api<T = unknown>(baseUrl: string, path: string, init: ApiInit = {}): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { ...(init.headers ?? {}) }
  let body: string | undefined
  if (init.body !== undefined) {
    body = typeof init.body === 'string' ? init.body : JSON.stringify(init.body)
    if (!headers['Content-Type'] && !headers['content-type']) headers['Content-Type'] = 'application/json'
  }
  if (init.cookie) headers.Cookie = init.cookie
  const response = await fetch(`${baseUrl}${path}`, {
    method: init.method ?? (body !== undefined ? 'POST' : 'GET'),
    headers,
    body,
    redirect: init.redirect ?? 'manual',
  })
  const text = await response.text()
  let parsed: unknown = text
  if (text) {
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = text
    }
  } else {
    parsed = null
  }
  return { status: response.status, headers: response.headers, body: parsed as T, text }
}

/** Достаёт значение cookie из заголовка Set-Cookie. */
export function cookieValue(headers: Headers, name: string): string | null {
  const values = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [headers.get('set-cookie') ?? '']
  for (const value of values) {
    const match = value.match(new RegExp(`(?:^|,\\s*)${name}=([^;]*)`))
    if (match) return decodeURIComponent(match[1])
  }
  return null
}

/** Собирает строку Cookie для следующего запроса. */
export function cookieHeader(name: string, value: string): string {
  return `${name}=${encodeURIComponent(value)}`
}
