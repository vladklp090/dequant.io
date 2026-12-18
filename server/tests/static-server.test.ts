import test from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadConfig } from '../config.ts'
import { createDequantServer } from '../index.ts'
import { api } from './helpers.ts'

function makeDist(): string {
  const root = mkdtempSync(join(tmpdir(), 'dequant-dist-'))
  mkdirSync(join(root, 'assets'), { recursive: true })
  mkdirSync(join(root, 'data'), { recursive: true })
  writeFileSync(join(root, 'index.html'), '<!doctype html><html lang="ru"><head><title>dequant.io — подбор и сравнение нейросетей</title></head><body><div id="root"></div></body></html>')
  writeFileSync(join(root, 'assets', 'app-abc.js'), 'console.log("app")')
  writeFileSync(join(root, 'data', 'online-models.json'), '{"ok":true}')
  return root
}

async function startStaticServer(distDir: string) {
  const config = loadConfig({ NODE_ENV: 'test', DEQUANT_DB_PATH: join(distDir, 'test.sqlite'), DIST_DIR: distDir }, { cwd: process.cwd() })
  const instance = createDequantServer(config)
  await new Promise<void>((resolve, reject) => {
    instance.server.once('error', reject)
    instance.server.listen(0, '127.0.0.1', () => resolve())
  })
  const address = instance.server.address()
  assert.ok(address && typeof address === 'object')
  return { baseUrl: `http://127.0.0.1:${address.port}`, close: instance.close }
}

function rawRequest(port: number, path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET' }, response => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', chunk => { body += chunk })
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body }))
    })
    req.on('error', reject)
    req.end()
  })
}

test('статический сервер: SPA-fallback, кэш, 404 для ассетов, API', async () => {
  const distDir = makeDist()
  const { baseUrl, close } = await startStaticServer(distDir)
  try {
    const index = await api<string>(baseUrl, '/', { redirect: 'follow' })
    assert.equal(index.status, 200)
    assert.match(String(index.headers.get('content-type')), /text\/html/)
    assert.match(index.headers.get('cache-control') ?? '', /no-cache/)
    assert.match(index.text, /<title>dequant\.io — подбор и сравнение нейросетей<\/title>/)

    const asset = await api<string>(baseUrl, '/assets/app-abc.js')
    assert.equal(asset.status, 200)
    assert.match(asset.headers.get('cache-control') ?? '', /immutable/)

    const data = await api<unknown>(baseUrl, '/data/online-models.json')
    assert.equal(data.status, 200)
    assert.match(data.headers.get('cache-control') ?? '', /must-revalidate/)

    // «Красивые» пути и hash-маршруты получают index.html (SPA fallback).
    for (const path of ['/models', '/learn/local', '/learn/articles/local-model-formats', '/news']) {
      const page = await api<string>(baseUrl, path)
      assert.equal(page.status, 200, path)
      assert.match(page.text, /<div id="root"><\/div>/, path)
    }

    // Отсутствующий ассет — честный 404, а не index.html.
    const missing = await api<string>(baseUrl, '/assets/missing.js')
    assert.equal(missing.status, 404)

    // API: health и JSON-404 для неизвестного метода.
    const health = await api<{ ok: boolean; service: string }>(baseUrl, '/api/health')
    assert.equal(health.status, 200)
    assert.equal(health.body.ok, true)
    assert.equal(health.body.service, 'dequant-server')
    assert.match(health.headers.get('cache-control') ?? '', /no-store/)
    const unknown = await api<{ error: { code: string } }>(baseUrl, '/api/unknown')
    assert.equal(unknown.status, 404)
    assert.equal(unknown.body.error.code, 'not_found')

    // HEAD отдаёт заголовки без тела.
    const head = await fetch(`${baseUrl}/`, { method: 'HEAD' })
    assert.equal(head.status, 200)
    assert.equal(await head.text(), '')

    // Выход за пределы dist (encoded traversal) запрещён.
    const port = Number(new URL(baseUrl).port)
    const traversal = await rawRequest(port, '/..%2f..%2fpackage.json')
    assert.ok([403, 404].includes(traversal.status), `traversal status ${traversal.status}`)
    assert.equal(traversal.body.includes('"dequant-io"'), false)
  } finally {
    await close()
    rmSync(distDir, { recursive: true, force: true })
  }
})

test('статический сервер: без dist index.html честно сообщает 404', async () => {
  const distDir = mkdtempSync(join(tmpdir(), 'dequant-empty-'))
  const { baseUrl, close } = await startStaticServer(distDir)
  try {
    const page = await api<string>(baseUrl, '/')
    assert.equal(page.status, 404)
    const health = await api<{ ok: boolean }>(baseUrl, '/api/health')
    assert.equal(health.status, 200)
  } finally {
    await close()
    rmSync(distDir, { recursive: true, force: true })
  }
})
