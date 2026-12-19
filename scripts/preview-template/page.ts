/**
 * HTML-шаблоны индивидуальных preview-страниц dequantLabs.
 *
 * Страница самодостаточна: мета-теги для Telegram/WhatsApp/поисковиков лежат
 * в исходном HTML (без JavaScript), а человек мгновенно перенаправляется на
 * существующий hash-маршрут приложения (`/#/models?model=...` и т.п.).
 * Старые hash-ссылки при этом не меняются: они по-прежнему открывают SPA.
 */

export type PreviewKind = 'editorial' | 'online' | 'article'

export interface PreviewPageInput {
  kind: PreviewKind
  /** Название для <h1> без суффикса «— dequantLabs». */
  displayName: string
  /** Полный <title> и og:title/twitter:title. */
  title: string
  /** meta description, og:description, twitter:description. */
  description: string
  /** Надзаголовок над h1: «Модель · OpenAI», «Статья · Основы · 6 мин». */
  kicker: string
  /** Текст ссылки-фолбэка. */
  linkLabel: string
  /** Абсолютный canonical URL реального пути (с завершающим слэшем). */
  canonicalUrl: string
  /** Абсолютный URL изображения 1200×630. */
  imageUrl: string
  /** Альтернативный текст изображения. */
  imageAlt: string
  /** Куда перенаправляет inline-скрипт: `<base>/#/models?model=...`. */
  redirectTarget: string
  ogType: 'website' | 'article'
}

export interface SitemapEntry {
  loc: string
  lastmod?: string
  changefreq?: 'daily' | 'weekly' | 'monthly'
  priority?: string
}

export const SITE_NAME = 'dequantLabs'
export const SITE_TAGLINE = 'dequantLabs — подбор и сравнение нейросетей'
export const DEFAULT_OG_IMAGE_ALT = 'dequantLabs — подбор и сравнение нейросетей: каталог моделей, рейтинг, локальный запуск и база знаний'

export function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function escapeXml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/**
 * Безопасный JS-литерал для inline-скрипта: JSON-строка с экранированием
 * `<`, `>`, `&` и разделителей строк, чтобы содержимое не могло закрыть <script>.
 */
export function jsStringLiteral(value: string): string {
  return JSON.stringify(String(value))
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/** Обрезает текст по границе слова до `limit` символов (по code points), добавляя многоточие. */
export function truncateAtWord(text: string, limit = 180): string {
  const normalized = String(text).replace(/\s+/g, ' ').trim()
  const chars = Array.from(normalized)
  if (chars.length <= limit) return normalized
  const slice = chars.slice(0, limit).join('')
  const lastSpace = slice.lastIndexOf(' ')
  const cut = lastSpace > Math.floor(limit * 0.6) ? slice.slice(0, lastSpace) : slice
  const head = cut.replace(/[\s,;:.\u2014\u2013-]+$/u, '')
  return `${head || slice.trimEnd()}\u2026`
}

/**
 * Дата в формате ДД.ММ.ГГГГ по UTC — так же, как `formatDateRu` в интерфейсе.
 * Для отсутствующей/некорректной даты возвращает «Нет данных» (честный фолбэк).
 */
export function formatDateRu(value: string | null | undefined): string {
  if (!value) return 'Нет данных'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return 'Нет данных'
  const day = String(date.getUTCDate()).padStart(2, '0')
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  return `${day}.${month}.${date.getUTCFullYear()}`
}

/** Превращает `DD.MM.YYYY` (article.updated) в `YYYY-MM-DD` для sitemap; иначе undefined. */
export function isoDateFromRu(value: string | undefined): string | undefined {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec((value ?? '').trim())
  if (!match) return undefined
  return `${match[3]}-${match[2]}-${match[1]}`
}

/** Превращает ISO-дату/дату-время в `YYYY-MM-DD` для sitemap; иначе undefined. */
export function isoDate(value: string | null | undefined): string | undefined {
  if (!value) return undefined
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return undefined
  return date.toISOString().slice(0, 10)
}

/**
 * Страница превью: мета-теги + мгновенный редирект на hash-маршрут приложения.
 * Без JavaScript остаётся видимая подсказка и ссылка (в `<noscript>` и в основном блоке).
 */
export function renderPreviewPage(input: PreviewPageInput): string {
  const title = escapeHtml(input.title)
  const description = escapeHtml(input.description)
  const pageUrl = escapeHtml(input.canonicalUrl)
  const imageUrl = escapeHtml(input.imageUrl)
  const imageAlt = escapeHtml(input.imageAlt)
  const displayName = escapeHtml(input.displayName)
  const kicker = escapeHtml(input.kicker)
  const linkLabel = escapeHtml(input.linkLabel)
  const redirectHref = escapeHtml(input.redirectTarget)
  const scriptTarget = jsStringLiteral(input.redirectTarget)

  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="theme-color" content="#0c241f" />
  <title>${title}</title>
  <meta name="description" content="${description}" />
  <link rel="canonical" href="${pageUrl}" />
  <meta property="og:type" content="${input.ogType}" />
  <meta property="og:locale" content="ru_RU" />
  <meta property="og:site_name" content="${SITE_NAME}" />
  <meta property="og:title" content="${title}" />
  <meta property="og:description" content="${description}" />
  <meta property="og:url" content="${pageUrl}" />
  <meta property="og:image" content="${imageUrl}" />
  <meta property="og:image:type" content="image/png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="${imageAlt}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${title}" />
  <meta name="twitter:description" content="${description}" />
  <meta name="twitter:image" content="${imageUrl}" />
  <meta name="twitter:image:alt" content="${imageAlt}" />
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    html, body { margin: 0; min-height: 100%; }
    body {
      background:
        radial-gradient(900px 520px at 86% -10%, rgba(44, 140, 92, 0.45), transparent 70%),
        radial-gradient(620px 420px at 4% 108%, rgba(255, 138, 122, 0.12), transparent 65%),
        #0b241d;
      color: #f4f7f2;
      font-family: 'Manrope', 'Segoe UI', system-ui, -apple-system, Arial, sans-serif;
      line-height: 1.55;
      -webkit-font-smoothing: antialiased;
    }
    .preview-fallback { max-width: 780px; margin: 0 auto; padding: 64px 28px 48px; }
    .brand { margin: 0 0 36px; font-size: 28px; font-weight: 800; letter-spacing: -0.02em; }
    .brand span { color: #ff8a7a; }
    .panel {
      border: 1px solid rgba(168, 223, 161, 0.24);
      background: linear-gradient(160deg, rgba(12, 37, 30, 0.92), rgba(7, 24, 18, 0.92));
      border-radius: 22px;
      padding: 34px 32px 30px;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
    }
    .kicker {
      margin: 0 0 14px;
      font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: #a8dfa1;
    }
    h1 { margin: 0 0 16px; font-size: clamp(32px, 6vw, 52px); line-height: 1.06; letter-spacing: -0.03em; }
    .description { margin: 0 0 26px; max-width: 62ch; font-size: 18px; color: #cfe4d8; }
    .action { margin: 0; }
    a { color: #ff8a7a; font-weight: 700; text-underline-offset: 3px; }
    a:hover { color: #ffb3a8; }
    a:focus-visible { outline: 3px solid #a8dfa1; outline-offset: 3px; border-radius: 4px; }
    .hint { margin: 22px 0 0; padding-top: 18px; border-top: 1px solid rgba(168, 223, 161, 0.16); font-size: 14px; color: #9bb3a9; }
    .note { margin: 26px 0 0; font-size: 13px; color: #7f9a8f; }
  </style>
</head>
<body>
  <main class="preview-fallback">
    <p class="brand">dequant<span>.io</span></p>
    <section class="panel" aria-labelledby="preview-title">
      <p class="kicker">${kicker}</p>
      <h1 id="preview-title">${displayName}</h1>
      <p class="description">${description}</p>
      <p class="action"><a href="${redirectHref}">${linkLabel} <span aria-hidden="true">→</span></a></p>
      <noscript>
        <p class="hint">Автоматическое перенаправление требует JavaScript. Если страница не открылась сама, перейдите по ссылке: <a href="${redirectHref}">${linkLabel}</a>.</p>
      </noscript>
    </section>
    <p class="note">${SITE_TAGLINE}</p>
  </main>
  <script>location.replace(${scriptTarget})</script>
</body>
</html>
`
}

/** sitemap.xml: только реальные канонические URL (без hash-маршрутов и дублей). */
export function renderSitemap(entries: readonly SitemapEntry[]): string {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ]
  for (const entry of entries) {
    const parts = [`    <loc>${escapeXml(entry.loc)}</loc>`]
    if (entry.lastmod) parts.push(`    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`)
    if (entry.changefreq) parts.push(`    <changefreq>${entry.changefreq}</changefreq>`)
    if (entry.priority) parts.push(`    <priority>${entry.priority}</priority>`)
    lines.push('  <url>', ...parts, '  </url>')
  }
  lines.push('</urlset>', '')
  return lines.join('\n')
}

/**
 * robots.txt: разрешаем обход, закрываем API и указываем sitemap.
 * Hash-маршруты (`#/models`, `#/learn`, ...) не являются отдельными URL для
 * краулеров; дубли главной не индексируются благодаря canonical в preview-страницах.
 */
export function renderRobots(siteUrl: string): string {
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    '',
    '# Разделы приложения используют hash-роутинг (#/models, #/learn, ...): это дубли',
    '# главной. Индексируйте реальные preview-URL — их canonical указан в каждой странице.',
    `Sitemap: ${siteUrl}/sitemap.xml`,
    '',
  ].join('\n')
}
