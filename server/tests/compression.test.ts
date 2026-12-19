import test from 'node:test'
import assert from 'node:assert/strict'
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { loadConfig } from '../config.ts'
import { createDequantServer } from '../index.ts'
import {
  COMPRESSION_THRESHOLD, getCompressedBuffer, isCompressibleExtension, negotiateEncoding, warmCompression,
} from '../lib/compress.ts'

const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>dequantLabs — подбор и сравнение нейросетей</title></head><body><div id="root"></div><!-- ${'наполнитель '.repeat(160)} --></body></html>`
const js = `console.log("app");\nconst padding = "${'x'.repeat(4096)}";\n`
const smallJs = 'console.log("tiny")'
const onlineSnapshot = JSON.stringify({
  'llm/text-generation/trendingScore': {
    updatedAt: '2026-12-17T23:37:57.697Z',
    entries: Array.from({ length: 20 }, (_, index) => ({ id: `owner/model-${index}`, task: 'llm', createdAt: '2026-12-01T00:00:00.000Z' })),
  },
})

interface RawResponse {
  status: number
  headers: IncomingHttpHeaders
  body: Buffer
}

function rawRequest(port: number, path: string, options: { method?: string; headers?: Record<string, string> } = {}): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      host: '127.0.0.1', port, path, method: options.method ?? 'GET', headers: options.headers ?? {},
    }, response => {
      const chunks: Buffer[] = []
      response.on('data', chunk => { chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)) })
      response.on('end', () => resolve({
        status: response.statusCode ?? 0,
        headers: response.headers,
        body: Buffer.concat(chunks),
      }))
    })
    req.on('error', reject)
    req.end()
  })
}

function makeDist(): { root: string; png: Buffer } {
  const root = mkdtempSync(join(tmpdir(), 'dequant-compress-'))
  mkdirSync(join(root, 'assets'), { recursive: true })
  mkdirSync(join(root, 'data'), { recursive: true })
  mkdirSync(join(root, 'images'), { recursive: true })
  const png = randomBytes(2048)
  writeFileSync(join(root, 'index.html'), html)
  writeFileSync(join(root, 'assets', 'app-abc.js'), js)
  writeFileSync(join(root, 'assets', 'small.js'), smallJs)
  writeFileSync(join(root, 'data', 'online-models.json'), onlineSnapshot)
  writeFileSync(join(root, 'images', 'photo.png'), png)
  return { root, png }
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
  return { port: address.port, close: instance.close }
}

test('compress: выбор кодировки по Accept-Encoding (q-значения, wildcard, fallback)', () => {
  assert.equal(negotiateEncoding(undefined), 'identity')
  assert.equal(negotiateEncoding(''), 'identity')
  assert.equal(negotiateEncoding('identity'), 'identity')
  assert.equal(negotiateEncoding('deflate'), 'identity')
  assert.equal(negotiateEncoding('gzip'), 'gzip')
  assert.equal(negotiateEncoding('x-gzip'), 'gzip')
  assert.equal(negotiateEncoding('br'), 'br')
  assert.equal(negotiateEncoding('gzip, deflate, br'), 'br')
  assert.equal(negotiateEncoding('gzip, deflate, br, zstd'), 'br')
  assert.equal(negotiateEncoding('br;q=0, gzip;q=1'), 'gzip')
  assert.equal(negotiateEncoding('br;q=0, gzip;q=0'), 'identity')
  assert.equal(negotiateEncoding('gzip;q=0.5, br;q=0.9'), 'br')
  assert.equal(negotiateEncoding('gzip;q=0.9, br;q=0.1'), 'gzip')
  assert.equal(negotiateEncoding('*'), 'br')
  assert.equal(negotiateEncoding('*;q=0.5, gzip;q=1'), 'gzip')
  assert.equal(negotiateEncoding('*;q=0'), 'identity')
  assert.equal(negotiateEncoding(['gzip', 'br;q=0']), 'gzip')
  assert.equal(negotiateEncoding('gzip;q=not-a-number'), 'identity')
})

test('compress: сжимаемые расширения (текст и ttf — да, изображения и woff2 — нет)', () => {
  for (const extension of ['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.xml', '.txt', '.map', '.ttf']) {
    assert.equal(isCompressibleExtension(extension), true, extension)
    assert.equal(isCompressibleExtension(extension.toUpperCase()), true, extension)
  }
  for (const extension of ['.png', '.jpg', '.jpeg', '.webp', '.ico', '.woff', '.woff2', '.gz', '.br', '.sqlite']) {
    assert.equal(isCompressibleExtension(extension), false, extension)
  }
})

test('compress: getCompressedBuffer кэширует по mtime+размеру, соблюдает порог и пересжимает изменённый файл', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dequant-compress-cache-'))
  try {
    const file = join(dir, 'asset.js')
    writeFileSync(file, js)
    const stamp = statSync(file)
    const br1 = await getCompressedBuffer(file, { mtimeMs: stamp.mtimeMs, size: stamp.size }, 'br')
    assert.ok(br1, 'br должен сжаться')
    assert.ok(br1.length < stamp.size)
    assert.equal(brotliDecompressSync(br1).toString('utf8'), js)
    // Повторный вызов отдаёт тот же закэшированный буфер (без пересжатия).
    const br2 = await getCompressedBuffer(file, { mtimeMs: stamp.mtimeMs, size: stamp.size }, 'br')
    assert.equal(br2, br1)
    const gz = await getCompressedBuffer(file, { mtimeMs: stamp.mtimeMs, size: stamp.size }, 'gzip')
    assert.ok(gz, 'gzip должен сжаться')
    assert.ok(gz.length < stamp.size)
    assert.equal(gunzipSync(gz).toString('utf8'), js)

    // Ниже порога — не сжимаем.
    const tiny = join(dir, 'tiny.js')
    writeFileSync(tiny, 'x'.repeat(COMPRESSION_THRESHOLD - 1))
    const tinyStamp = statSync(tiny)
    assert.equal(await getCompressedBuffer(tiny, { mtimeMs: tinyStamp.mtimeMs, size: tinyStamp.size }, 'br'), null)

    // Несжимаемое содержимое — null, чтобы сервер отдал исходные байты.
    const random = join(dir, 'random.js')
    writeFileSync(random, randomBytes(4096))
    const randomStamp = statSync(random)
    assert.equal(await getCompressedBuffer(random, { mtimeMs: randomStamp.mtimeMs, size: randomStamp.size }, 'gzip'), null)
    assert.equal(await getCompressedBuffer(random, { mtimeMs: randomStamp.mtimeMs, size: randomStamp.size }, 'br'), null)

    // Файл изменился (другой размер) — кэш пересжимает новую версию.
    const nextJs = `${js}\n// changed ${'y'.repeat(2048)}`
    writeFileSync(file, nextJs)
    const nextStamp = statSync(file)
    assert.notEqual(nextStamp.size, stamp.size)
    const br3 = await getCompressedBuffer(file, { mtimeMs: nextStamp.mtimeMs, size: nextStamp.size }, 'br')
    assert.ok(br3)
    assert.notEqual(br3, br1)
    assert.equal(brotliDecompressSync(br3).toString('utf8'), nextJs)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('compress: warmCompression предсжимает только сжимаемые файлы >= порога', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dequant-compress-warm-'))
  try {
    mkdirSync(join(dir, 'assets'), { recursive: true })
    mkdirSync(join(dir, 'images'), { recursive: true })
    writeFileSync(join(dir, 'index.html'), html)
    writeFileSync(join(dir, 'assets', 'app.js'), js)
    writeFileSync(join(dir, 'assets', 'tiny.js'), 'x')
    writeFileSync(join(dir, 'images', 'photo.png'), randomBytes(2048))
    writeFileSync(join(dir, 'data.txt'), 'z'.repeat(4096))
    const stats = await warmCompression(dir)
    assert.equal(stats.files, 3, 'index.html, assets/app.js, data.txt')
    assert.equal(stats.rawBytes, Buffer.byteLength(html) + Buffer.byteLength(js) + 4096)
    assert.ok(stats.brBytes < stats.rawBytes)
    assert.ok(stats.gzipBytes < stats.rawBytes)
    assert.ok(stats.ms >= 0)
    // После прогрева байты берутся из кэша и декодируются в исходник.
    const stamp = statSync(join(dir, 'assets', 'app.js'))
    const cached = await getCompressedBuffer(join(dir, 'assets', 'app.js'), { mtimeMs: stamp.mtimeMs, size: stamp.size }, 'br')
    assert.ok(cached)
    assert.equal(brotliDecompressSync(cached).toString('utf8'), js)
    // Несуществующий каталог не роняет прогрев.
    const empty = await warmCompression(join(dir, 'missing'))
    assert.equal(empty.files, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('статический сервер: gzip/br + Vary + Content-Length, identity-fallback, HEAD, SPA-fallback, 404 и 405', async () => {
  const { root, png } = makeDist()
  const { port, close } = await startStaticServer(root)
  try {
    const htmlBytes = readFileSync(join(root, 'index.html'))
    const jsBytes = readFileSync(join(root, 'assets', 'app-abc.js'))
    const dataBytes = readFileSync(join(root, 'data', 'online-models.json'))
    assert.ok(htmlBytes.length > COMPRESSION_THRESHOLD)
    assert.ok(jsBytes.length > COMPRESSION_THRESHOLD)

    // gzip для HTML: Content-Encoding, Vary, точный Content-Length, Cache-Control сохранён.
    const gz = await rawRequest(port, '/', { headers: { 'Accept-Encoding': 'gzip' } })
    assert.equal(gz.status, 200)
    assert.equal(gz.headers['content-encoding'], 'gzip')
    assert.equal(gz.headers.vary, 'Accept-Encoding')
    assert.match(String(gz.headers['content-type']), /text\/html/)
    assert.match(String(gz.headers['cache-control']), /no-cache/)
    assert.equal(Number(gz.headers['content-length']), gz.body.length)
    assert.equal(gunzipSync(gz.body).toString('utf8'), html)
    assert.ok(gz.body.length < htmlBytes.length)

    // brotli предпочтительнее gzip при gzip, deflate, br.
    const br = await rawRequest(port, '/', { headers: { 'Accept-Encoding': 'gzip, deflate, br' } })
    assert.equal(br.headers['content-encoding'], 'br')
    assert.equal(br.headers.vary, 'Accept-Encoding')
    assert.equal(Number(br.headers['content-length']), br.body.length)
    assert.equal(brotliDecompressSync(br.body).toString('utf8'), html)
    assert.ok(br.body.length < htmlBytes.length)

    // q-значения соблюдаются: br;q=0 → gzip, br;q=0.9 → br.
    const gzOnly = await rawRequest(port, '/', { headers: { 'Accept-Encoding': 'br;q=0, gzip;q=1' } })
    assert.equal(gzOnly.headers['content-encoding'], 'gzip')
    assert.equal(gunzipSync(gzOnly.body).toString('utf8'), html)
    const brPreferred = await rawRequest(port, '/', { headers: { 'Accept-Encoding': 'gzip;q=0.5, br;q=0.9' } })
    assert.equal(brPreferred.headers['content-encoding'], 'br')

    // Без поддержки gzip/br (или без заголовка) — identity, но Vary остаётся.
    const identityCases: Record<string, string>[] = [{ 'Accept-Encoding': 'deflate' }, { 'Accept-Encoding': 'identity' }, {}]
    for (const headers of identityCases) {
      const plain = await rawRequest(port, '/', { headers })
      assert.equal(plain.status, 200)
      assert.equal(plain.headers['content-encoding'], undefined)
      assert.equal(plain.headers.vary, 'Accept-Encoding')
      assert.equal(Number(plain.headers['content-length']), plain.body.length)
      assert.equal(plain.body.toString('utf8'), html)
      assertEqualsBuffer(plain.body, htmlBytes)
    }

    // JS-ассет: br, immutable-кэш, декодируется в исходник; повторный запрос стабилен.
    const jsBr = await rawRequest(port, '/assets/app-abc.js', { headers: { 'Accept-Encoding': 'br' } })
    assert.equal(jsBr.status, 200)
    assert.equal(jsBr.headers['content-encoding'], 'br')
    assert.equal(jsBr.headers.vary, 'Accept-Encoding')
    assert.match(String(jsBr.headers['cache-control']), /immutable/)
    assert.match(String(jsBr.headers['content-type']), /text\/javascript/)
    assert.equal(brotliDecompressSync(jsBr.body).toString('utf8'), js)
    assert.ok(jsBr.body.length < jsBytes.length)
    const jsBrAgain = await rawRequest(port, '/assets/app-abc.js', { headers: { 'Accept-Encoding': 'br' } })
    assertEqualsBuffer(jsBrAgain.body, jsBr.body)
    const jsGz = await rawRequest(port, '/assets/app-abc.js', { headers: { 'Accept-Encoding': 'gzip' } })
    assert.equal(jsGz.headers['content-encoding'], 'gzip')
    assert.equal(gunzipSync(jsGz.body).toString('utf8'), js)

    // JSON-снимок: br + must-revalidate, декодируется в исходник.
    const dataBr = await rawRequest(port, '/data/online-models.json', { headers: { 'Accept-Encoding': 'br' } })
    assert.equal(dataBr.status, 200)
    assert.equal(dataBr.headers['content-encoding'], 'br')
    assert.match(String(dataBr.headers['cache-control']), /must-revalidate/)
    assert.equal(brotliDecompressSync(dataBr.body).toString('utf8'), onlineSnapshot)
    assertEqualsBuffer(dataBytes, readFileSync(join(root, 'data', 'online-models.json')))

    // Маленький файл не сжимается, но Vary присутствует.
    const small = await rawRequest(port, '/assets/small.js', { headers: { 'Accept-Encoding': 'br' } })
    assert.equal(small.status, 200)
    assert.equal(small.headers['content-encoding'], undefined)
    assert.equal(small.headers.vary, 'Accept-Encoding')
    assert.equal(small.body.toString('utf8'), smallJs)
    assert.equal(Number(small.headers['content-length']), Buffer.byteLength(smallJs))

    // Изображение не сжимается и не получает Vary.
    const image = await rawRequest(port, '/images/photo.png', { headers: { 'Accept-Encoding': 'br, gzip' } })
    assert.equal(image.status, 200)
    assert.equal(image.headers['content-encoding'], undefined)
    assert.equal(image.headers.vary, undefined)
    assert.equal(image.headers['content-type'], 'image/png')
    assertEqualsBuffer(image.body, png)

    // SPA-fallback для «красивого» пути отдаёт сжатый index.html.
    const fallback = await rawRequest(port, '/models', { headers: { 'Accept-Encoding': 'br' } })
    assert.equal(fallback.status, 200)
    assert.match(String(fallback.headers['content-type']), /text\/html/)
    assert.match(String(fallback.headers['cache-control']), /no-cache/)
    assert.equal(fallback.headers['content-encoding'], 'br')
    assert.equal(fallback.headers.vary, 'Accept-Encoding')
    assert.equal(brotliDecompressSync(fallback.body).toString('utf8'), html)

    // 404 для отсутствующего ассета — без сжатия и без подмены на index.html.
    const missing = await rawRequest(port, '/assets/missing.js', { headers: { 'Accept-Encoding': 'br' } })
    assert.equal(missing.status, 404)
    assert.equal(missing.headers['content-encoding'], undefined)
    assert.equal(missing.body.toString('utf8'), '404')

    // 405 для не-GET/HEAD не изменился.
    const post = await rawRequest(port, '/', { method: 'POST', headers: { 'Accept-Encoding': 'br' } })
    assert.equal(post.status, 405)
    assert.equal(post.headers.allow, 'GET, HEAD')

    // HEAD: те же Content-Encoding/Content-Length, что у GET, но без тела.
    const headIndex = await rawRequest(port, '/', { method: 'HEAD', headers: { 'Accept-Encoding': 'br' } })
    assert.equal(headIndex.status, 200)
    assert.equal(headIndex.body.length, 0)
    assert.equal(headIndex.headers['content-encoding'], 'br')
    assert.equal(headIndex.headers.vary, 'Accept-Encoding')
    assert.equal(Number(headIndex.headers['content-length']), br.body.length)
    const headAsset = await rawRequest(port, '/assets/app-abc.js', { method: 'HEAD', headers: { 'Accept-Encoding': 'gzip' } })
    assert.equal(headAsset.status, 200)
    assert.equal(headAsset.body.length, 0)
    assert.equal(headAsset.headers['content-encoding'], 'gzip')
    assert.equal(Number(headAsset.headers['content-length']), jsGz.body.length)
    // HEAD для identity тоже без тела и с точным Content-Length.
    const headIdentity = await rawRequest(port, '/assets/small.js', { method: 'HEAD', headers: { 'Accept-Encoding': 'br' } })
    assert.equal(headIdentity.status, 200)
    assert.equal(headIdentity.body.length, 0)
    assert.equal(headIdentity.headers['content-encoding'], undefined)
    assert.equal(Number(headIdentity.headers['content-length']), Buffer.byteLength(smallJs))

    // Защита от traversal сохраняется и при Accept-Encoding: br.
    const traversal = await rawRequest(port, '/..%2f..%2fpackage.json', { headers: { 'Accept-Encoding': 'br' } })
    assert.ok([403, 404].includes(traversal.status), `traversal status ${traversal.status}`)
    assert.equal(traversal.body.toString('utf8').includes('"dequant-io"'), false)
  } finally {
    await close()
    rmSync(root, { recursive: true, force: true })
  }
})

function assertEqualsBuffer(actual: Buffer, expected: Buffer): void {
  assert.equal(actual.length, expected.length)
  assert.ok(actual.equals(expected), 'буферы должны совпадать')
}
