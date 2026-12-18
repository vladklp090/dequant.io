import { brotliCompress, constants as zlibConstants, gzip, type BrotliOptions, type ZlibOptions } from 'node:zlib'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join, relative, sep } from 'node:path'

/**
 * Сжатие статики для локального сервера (gzip/brotli).
 *
 * Сжатые байты кэшируются в памяти по пути + mtime + размеру + кодировке:
 * 1.3 МБ JS не пережимается на каждый запрос, а после пересборки dist
 * (меняются mtime/размер) кэш автоматически обновляется.
 */

export type ContentEncoding = 'br' | 'gzip' | 'identity'
export type CompressedEncoding = Exclude<ContentEncoding, 'identity'>

/** Ниже порога сжатие не окупает заголовки и CPU. */
export const COMPRESSION_THRESHOLD = 1024

const COMPRESSIBLE_EXTENSIONS = new Set([
  '.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.xml', '.txt', '.map', '.ttf',
])

const MAX_CACHE_ENTRIES = 256

export interface FileStamp {
  mtimeMs: number
  size: number
}

interface CacheEntry extends FileStamp {
  variants: Partial<Record<CompressedEncoding, Buffer | null>>
}

const cache = new Map<string, CacheEntry>()
const pending = new Map<string, Promise<Buffer | null>>()

/** Можно ли сжимать файл с таким расширением (изображения и woff/woff2 — нет). */
export function isCompressibleExtension(extension: string): boolean {
  return COMPRESSIBLE_EXTENSIONS.has(extension.toLowerCase())
}

export function isCompressiblePath(filePath: string): boolean {
  return isCompressibleExtension(extname(filePath))
}

/**
 * Выбирает кодировку по Accept-Encoding с учётом q-значений.
 * Предпочтение при равном q — brotli, затем gzip; иначе identity.
 */
export function negotiateEncoding(acceptEncoding: string | string[] | undefined): ContentEncoding {
  const header = Array.isArray(acceptEncoding) ? acceptEncoding.join(',') : acceptEncoding
  if (!header || !header.trim()) return 'identity'
  let wildcard: number | undefined
  const qualities = new Map<string, number>()
  for (const part of header.split(',')) {
    const segments = part.trim().split(';')
    const token = (segments.shift() ?? '').trim().toLowerCase()
    if (!token) continue
    let quality = 1
    for (const segment of segments) {
      const [key, value] = segment.split('=')
      if (key?.trim().toLowerCase() !== 'q') continue
      const parsed = Number(value)
      quality = Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 0
    }
    if (token === '*') wildcard = quality
    else qualities.set(token, quality)
  }
  const qualityOf = (name: string) => {
    if (qualities.has(name)) return qualities.get(name) ?? 0
    return wildcard ?? 0
  }
  const brQuality = qualityOf('br')
  const gzipQuality = qualities.has('gzip')
    ? qualities.get('gzip') ?? 0
    : qualities.has('x-gzip')
      ? qualities.get('x-gzip') ?? 0
      : wildcard ?? 0
  if (brQuality <= 0 && gzipQuality <= 0) return 'identity'
  if (brQuality > 0 && brQuality >= gzipQuality) return 'br'
  return gzipQuality > 0 ? 'gzip' : 'identity'
}

function getCacheEntry(filePath: string, stamp: FileStamp): CacheEntry {
  const existing = cache.get(filePath)
  if (existing && existing.mtimeMs === stamp.mtimeMs && existing.size === stamp.size) return existing
  const created: CacheEntry = { mtimeMs: stamp.mtimeMs, size: stamp.size, variants: {} }
  // Переставляем в конец Map, чтобы вытеснять самые давние записи.
  cache.delete(filePath)
  cache.set(filePath, created)
  if (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  return created
}

function gzipBuffer(raw: Buffer, options: ZlibOptions): Promise<Buffer> {
  return new Promise((resolvePromise, reject) => {
    gzip(raw, options, (error, result) => { if (error) reject(error); else resolvePromise(result) })
  })
}

function brotliBuffer(raw: Buffer, options: BrotliOptions): Promise<Buffer> {
  return new Promise((resolvePromise, reject) => {
    brotliCompress(raw, options, (error, result) => { if (error) reject(error); else resolvePromise(result) })
  })
}

function compressBuffer(raw: Buffer, encoding: CompressedEncoding): Promise<Buffer> {
  if (encoding === 'br') {
    // Для больших бандлов качество 5 даёт почти тот же размер, что и 6,
    // но заметно быстрее; мелкие файлы жмём сильнее.
    const quality = raw.length > 512 * 1024 ? 5 : 6
    return brotliBuffer(raw, {
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: quality, [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.length },
    })
  }
  return gzipBuffer(raw, { level: raw.length > 512 * 1024 ? 6 : 9 })
}

/**
 * Возвращает сжатые байты файла в выбранной кодировке или null, если сжатие
 * не даёт выигрыша (маленький файл, несжимаемое содержимое). Результат
 * кэшируется по пути + mtime + размеру; одновременные запросы одного файла
 * делят одно сжатие.
 */
export async function getCompressedBuffer(filePath: string, stamp: FileStamp, encoding: CompressedEncoding): Promise<Buffer | null> {
  const key = `${filePath}|${stamp.mtimeMs}|${stamp.size}|${encoding}`
  const inFlight = pending.get(key)
  if (inFlight) return inFlight
  const entry = getCacheEntry(filePath, stamp)
  if (Object.prototype.hasOwnProperty.call(entry.variants, encoding)) return entry.variants[encoding] ?? null

  const task = (async (): Promise<Buffer | null> => {
    if (stamp.size < COMPRESSION_THRESHOLD) {
      entry.variants[encoding] = null
      return null
    }
    let raw: Buffer
    try {
      raw = readFileSync(filePath)
    } catch {
      return null
    }
    if (raw.length < COMPRESSION_THRESHOLD) {
      entry.variants[encoding] = null
      return null
    }
    try {
      const compressed = await compressBuffer(raw, encoding)
      const result = compressed.length < raw.length ? compressed : null
      entry.variants[encoding] = result
      return result
    } catch {
      // Ошибка zlib не должна ломать отдачу статики: отдадим исходные байты.
      return null
    }
  })()
  pending.set(key, task)
  try {
    return await task
  } finally {
    pending.delete(key)
  }
}

export interface WarmupStats {
  files: number
  rawBytes: number
  brBytes: number
  gzipBytes: number
  ms: number
}

function collectCompressibleFiles(rootDir: string): { path: string; stamp: FileStamp }[] {
  const found: { path: string; stamp: FileStamp }[] = []
  const walk = (dir: string): void => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        // 510 preview-страниц (models/**, learn/articles/**) и og-картинки не
        // предсжимаем: они малы и при лимите LRU вытеснили бы ядро сайта.
        const relDir = relative(rootDir, full).split(sep).join('/')
        if (relDir === 'models' || relDir === 'learn' || relDir === 'og') continue
        walk(full)
        continue
      }
      if (!entry.isFile() || !isCompressiblePath(entry.name)) continue
      let stamp: FileStamp
      try {
        const info = statSync(full)
        stamp = { mtimeMs: info.mtimeMs, size: info.size }
      } catch {
        continue
      }
      if (stamp.size < COMPRESSION_THRESHOLD) continue
      found.push({ path: full, stamp })
    }
  }
  walk(rootDir)
  return found
}

/**
 * Предсжатие всей статики при старте сервера (в фоне): первый посетитель
 * получает готовые gzip/brotli-байты без задержки на сжатие. Порядок —
 * сначала критичные для первой отрисовки файлы (html, assets, data), затем
 * шрифты и остальное.
 */
export async function warmCompression(rootDir: string): Promise<WarmupStats> {
  const startedAt = performance.now()
  const files = collectCompressibleFiles(rootDir)
  const priority = (filePath: string) => {
    const rel = relative(rootDir, filePath).split(sep).join('/')
    if (rel === 'index.html') return 0
    if (rel.startsWith('assets/')) return 1
    if (rel.startsWith('data/')) return 2
    if (rel.startsWith('fonts/')) return 3
    return 4
  }
  files.sort((a, b) => priority(a.path) - priority(b.path) || b.stamp.size - a.stamp.size)

  const stats: WarmupStats = { files: 0, rawBytes: 0, brBytes: 0, gzipBytes: 0, ms: 0 }
  const concurrency = 3
  for (let offset = 0; offset < files.length; offset += concurrency) {
    const batch = files.slice(offset, offset + concurrency)
    await Promise.all(batch.map(async file => {
      const [br, gz] = await Promise.all([
        getCompressedBuffer(file.path, file.stamp, 'br'),
        getCompressedBuffer(file.path, file.stamp, 'gzip'),
      ])
      stats.files += 1
      stats.rawBytes += file.stamp.size
      stats.brBytes += br ? br.length : file.stamp.size
      stats.gzipBytes += gz ? gz.length : file.stamp.size
    }))
  }
  stats.ms = Math.round(performance.now() - startedAt)
  return stats
}
