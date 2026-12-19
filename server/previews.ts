import { isAbsolute, relative, resolve } from 'node:path'
import { statSync } from 'node:fs'

/**
 * Серверная поддержка индивидуальных preview-страниц dequantLabs.
 *
 * Генератор `scripts/generate-previews.mjs` пишет статические страницы в `dist/`:
 *   - `models/<id>/index.html`                  — редакционная модель;
 *   - `models/online/<owner>/<repo>/index.html` — модель онлайн-каталога Hugging Face;
 *   - `learn/articles/<slug>/index.html`        — статья базы знаний.
 *
 * Этот модуль не читает и не меняет HTML: он только находит нужный preview-файл
 * по пути запроса, чтобы статический обработчик отдал его вместо SPA-fallback.
 * Никаких новых зависимостей и обращений к сети.
 *
 * Контракт для интеграции в `server/index.ts` (после проверки обычного файла):
 *
 *   const preview = resolvePreview(distRoot, decoded)
 *   if (preview) {
 *     sendFile(preview.filePath, url.pathname, res, req.method === 'HEAD')
 *     return
 *   }
 *
 * и в `cacheControl(pathname)`:
 *
 *   if (isPreviewPathname(pathname)) return PREVIEW_CACHE_CONTROL // 'no-cache'
 *
 * Либо, если sendFile умеет принимать готовый Cache-Control:
 *   sendFile(preview.filePath, url.pathname, res, req.method === 'HEAD', preview.cacheControl)
 */

export const PREVIEW_CACHE_CONTROL = 'no-cache'
export const PREVIEW_CONTENT_TYPE = 'text/html; charset=utf-8'

export interface ResolvedPreview {
  /** Абсолютный путь к существующему `index.html` внутри `distRoot`. */
  filePath: string
  /** Для preview-страниц всегда HTML в UTF-8. */
  contentType: typeof PREVIEW_CONTENT_TYPE
  /**
   * Preview-страницы меняются вместе со сборкой и данными, поэтому кэшировать
   * их надолго нельзя: `no-cache` заставляет перепроверять документ.
   */
  cacheControl: typeof PREVIEW_CACHE_CONTROL
}

/** Безопасный сегмент имени: owner/repo Hugging Face, id модели, slug статьи. */
const SAFE_SEGMENT = /^[a-z0-9][a-z0-9._-]*$/
const SAFE_SLUG = /^[a-z0-9][a-z0-9-]*$/

/** NUL, управляющие символы и обратные слэши недопустимы в URL-пути preview. */
function hasUnsafeControl(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f || code === 0x5c) return true
  }
  return false
}

/** Декодирует pathname (URL-encoded или уже декодированный) и отсекает опасные символы. */
function decodePathname(pathname: string): string | null {
  if (typeof pathname !== 'string' || pathname.length === 0 || pathname.length > 2048) return null
  let decoded = pathname
  if (decoded.includes('%')) {
    try {
      decoded = decodeURIComponent(decoded)
    } catch {
      return null
    }
  }
  // Двойное декодирование не выполняется: `%252e%252e` останется с `%` и не пройдёт проверку сегмента.
  if (hasUnsafeControl(decoded)) return null
  return decoded
}

function pathSegments(decodedPath: string): string[] | null {
  const normalized = decodedPath.startsWith('/') ? decodedPath : `/${decodedPath}`
  const parts = normalized.split('/')
  if (parts.shift() !== '') return null
  // Один завершающий слэш допустим (`/models/<id>/`); двойные слэши — нет.
  if (parts.length > 0 && parts[parts.length - 1] === '') parts.pop()
  if (parts.length === 0) return null
  for (const part of parts) {
    if (part === '' || part === '.' || part === '..') return null
  }
  return parts
}

/**
 * Разбирает путь запроса в относительные сегменты preview-файла (без `index.html`).
 * Возвращает `null` для всего, что не является preview-маршрутом или выглядит опасно.
 */
function previewRelativeParts(pathname: string): string[] | null {
  const decoded = decodePathname(pathname)
  if (decoded === null) return null
  const segments = pathSegments(decoded)
  if (!segments) return null
  // Явный `/index.html` тоже принимаем: так проще, если интеграция вызывает
  // резолвер до проверки файла на диске.
  if (segments[segments.length - 1] === 'index.html') segments.pop()
  if (segments.length === 0) return null

  // `/models/<id>/` — редакционная модель. Регистр id приводим к нижнему:
  // файлы генерируются в нижнем регистре, а canonical в самой странице укажет
  // точный путь. `/models/online` — не модель, а корень онлайн-раздела.
  if (segments.length === 2 && segments[0] === 'models') {
    const id = segments[1].toLowerCase()
    if (id === 'online' || id.includes('..') || !SAFE_SEGMENT.test(id)) return null
    return ['models', id]
  }

  // `/models/online/<owner>/<repo>/` — модель онлайн-каталога (путь в нижнем регистре).
  if (segments.length === 4 && segments[0] === 'models' && segments[1] === 'online') {
    const owner = segments[2].toLowerCase()
    const repo = segments[3].toLowerCase()
    if (owner.includes('..') || repo.includes('..')) return null
    if (!SAFE_SEGMENT.test(owner) || !SAFE_SEGMENT.test(repo)) return null
    return ['models', 'online', owner, repo]
  }

  // `/learn/articles/<slug>/` — статья.
  if (segments.length === 3 && segments[0] === 'learn' && segments[1] === 'articles') {
    const slug = segments[2].toLowerCase()
    if (!SAFE_SLUG.test(slug)) return null
    return ['learn', 'articles', slug]
  }

  return null
}

function resolveInsideRoot(distRoot: string, parts: readonly string[]): string | null {
  const root = resolve(distRoot)
  const filePath = resolve(root, ...parts, 'index.html')
  const rel = relative(root, filePath)
  // Защита от выхода за пределы distRoot (в т.ч. на Windows с разными дисками).
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null
  try {
    if (!statSync(filePath).isFile()) return null
  } catch {
    return null
  }
  return filePath
}

/**
 * Находит preview-файл для пути запроса.
 *
 * Поддерживаются пути с завершающим слэшем и без, а также явный `index.html`:
 *   `/models/openai-astra`, `/models/openai-astra/`, `/models/openai-astra/index.html`
 *   `/models/online/moonshotai/kimi-k3.1-pro`, `/models/online/moonshotai/kimi-k3.1-pro/`
 *   `/learn/articles/local-model-formats`, `/learn/articles/local-model-formats/`
 *
 * `pathname` может быть как `URL.pathname` (URL-encoded), так и уже декодированным.
 * Возвращает `null`, если путь не preview-маршрут, файла нет или имя небезопасно.
 */
export function resolvePreview(distRoot: string, pathname: string): ResolvedPreview | null {
  const parts = previewRelativeParts(pathname)
  if (!parts) return null
  const filePath = resolveInsideRoot(distRoot, parts)
  if (!filePath) return null
  return { filePath, contentType: PREVIEW_CONTENT_TYPE, cacheControl: PREVIEW_CACHE_CONTROL }
}

/** Упрощённый вариант для статического обработчика: только путь к файлу или `null`. */
export function resolvePreviewFile(distRoot: string, pathname: string): string | null {
  return resolvePreview(distRoot, pathname)?.filePath ?? null
}

/**
 * Является ли путь preview-маршрутом по форме (без проверки наличия файла).
 * Нужен для выбора `Cache-Control: no-cache` в `cacheControl(pathname)`:
 * даже если preview-файла нет и отдаётся SPA-fallback, HTML не должен кэшироваться надолго.
 */
export function isPreviewPathname(pathname: string): boolean {
  return previewRelativeParts(pathname) !== null
}
