/**
 * HTML-шаблоны индивидуальных OG-карточек 1200×630 (headless Chrome → PNG).
 * Оформление повторяет фирменный стиль dequant.io: тёмно-зелёный фон, коралловый
 * акцент, мятные подписи, сетка и концентрические окружности, Manrope + JetBrains Mono.
 *
 * Шрифты, логотипы и обложки статей встраиваются в HTML как data URI, чтобы
 * рендер не зависел от сети и file://-CORS.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AIModel } from '../../src/data/models.ts'
import type { GuideArticle } from '../../src/data/articles.ts'
import { escapeHtml, truncateAtWord } from './page.ts'

export type OgModel = Pick<AIModel, 'id' | 'company' | 'name' | 'bestFor' | 'price' | 'accessLabel'>
export type OgArticle = Pick<GuideArticle, 'slug' | 'shortTitle' | 'description' | 'category' | 'level' | 'readingTime' | 'updated' | 'image'>

/** Соответствие id редакционной модели файлу public/logos/<logo>.svg (как в ModelLogo.tsx). */
export const LOGO_BY_MODEL_ID: Record<string, string> = {
  'openai-astra': 'openai',
  'google-neon': 'gemini',
  'anthropic-fable': 'claude',
  'xai-grok': 'grok',
  'kimi-k31': 'kimi',
  'deepseek-v41': 'deepseek',
  'qwen4-max': 'qwen',
  'mistral-large4': 'mistral',
  'glm-54': 'zhipu',
  'perplexity-sonar': 'perplexity',
  'yandex-alice': 'yandex',
  'sber-gigachat4': 'sber',
  'bytedance-seed21': 'doubao',
  'meta-wonder': 'meta',
  'minimax-m4': 'minimax',
}

const ROBOT_FALLBACK_SVG = `<svg width="1em" height="1em" viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M24 8v5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><circle cx="24" cy="6" r="2.4" fill="currentColor"/><rect x="8" y="13" width="32" height="26" rx="9" stroke="currentColor" stroke-width="2.4"/><circle cx="17" cy="23" r="2.9" fill="currentColor"/><circle cx="31" cy="23" r="2.9" fill="currentColor"/><rect x="13" y="29.5" width="22" height="6.5" rx="2.4" stroke="currentColor" stroke-width="2"/><path d="M18.5 29.8v6M24 29.8v6M29.5 29.8v6" stroke="currentColor" stroke-width="1.5"/></svg>`

export interface OgFonts {
  regular?: string
  bold?: string
  extra?: string
  mono?: string
}

export interface OgCardAssets {
  fonts: OgFonts
  iconDataUri?: string
  /** model.id → inline SVG-разметка логотипа. */
  logos: Record<string, string>
  /** article.slug → data URI обложки. */
  articleImages: Record<string, string>
}

function readDataUri(filePath: string, mime: string): string | undefined {
  try {
    return `data:${mime};base64,${readFileSync(filePath).toString('base64')}`
  } catch {
    return undefined
  }
}

function mimeForPath(filePath: string): string {
  const lower = filePath.toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.svg')) return 'image/svg+xml'
  return 'image/jpeg'
}

/**
 * Читает шрифты, логотипы и обложки статей из `public/` (или из `dist/`, если
 * файла нет в `public/`). Ничего не падает: отсутствующий ресурс просто не
 * встраивается, и шаблон использует системный фолбэк.
 */
export function loadOgCardAssets(
  appRoot: string,
  options: { modelIds?: readonly string[]; articles?: readonly { slug: string; image?: string }[] } = {},
): OgCardAssets {
  const publicDir = join(appRoot, 'public')
  const fonts: OgFonts = {
    regular: readDataUri(join(publicDir, 'fonts', 'manrope-400.ttf'), 'font/ttf'),
    bold: readDataUri(join(publicDir, 'fonts', 'manrope-700.ttf'), 'font/ttf'),
    extra: readDataUri(join(publicDir, 'fonts', 'manrope-800.ttf'), 'font/ttf'),
    mono: readDataUri(join(publicDir, 'fonts', 'jetbrainsmono-500.ttf'), 'font/ttf'),
  }
  const iconDataUri = readDataUri(join(publicDir, 'icon-192.png'), 'image/png')

  const logos: Record<string, string> = {}
  for (const modelId of options.modelIds ?? Object.keys(LOGO_BY_MODEL_ID)) {
    const logo = LOGO_BY_MODEL_ID[modelId]
    if (!logo) continue
    try {
      logos[modelId] = readFileSync(join(publicDir, 'logos', `${logo}.svg`), 'utf8')
    } catch {
      // логотип необязателен — будет робот-фолбэк
    }
  }

  const articleImages: Record<string, string> = {}
  for (const article of options.articles ?? []) {
    const image = article.image?.trim()
    if (!image) continue
    if (/^https?:\/\//i.test(image)) {
      articleImages[article.slug] = image
      continue
    }
    const relative = image.replace(/^\/+/, '')
    const candidates = [join(appRoot, 'dist', relative), join(publicDir, relative)]
    const found = candidates.find(candidate => existsSync(candidate))
    if (!found) continue
    const dataUri = readDataUri(found, mimeForPath(found))
    if (dataUri) articleImages[article.slug] = dataUri
  }

  return { fonts, iconDataUri, logos, articleImages }
}

function fontFaces(fonts: OgFonts): string {
  const faces: string[] = []
  if (fonts.regular) faces.push(`@font-face { font-family: 'Manrope'; src: url(${fonts.regular}) format('truetype'); font-weight: 400; font-style: normal; font-display: block; }`)
  if (fonts.bold) faces.push(`@font-face { font-family: 'Manrope'; src: url(${fonts.bold}) format('truetype'); font-weight: 700; font-style: normal; font-display: block; }`)
  if (fonts.extra) faces.push(`@font-face { font-family: 'Manrope'; src: url(${fonts.extra}) format('truetype'); font-weight: 800; font-style: normal; font-display: block; }`)
  if (fonts.mono) faces.push(`@font-face { font-family: 'JetBrains Mono'; src: url(${fonts.mono}) format('truetype'); font-weight: 500; font-style: normal; font-display: block; }`)
  return faces.join('\n')
}

const BASE_CSS = `
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { width: 1200px; height: 630px; overflow: hidden; background: #071a14; }
  .card {
    position: relative; width: 1200px; height: 630px; overflow: hidden;
    padding: 44px 64px 38px 72px;
    display: flex; flex-direction: column;
    color: #f4f7f2;
    font-family: 'Manrope', 'Segoe UI', Arial, sans-serif;
    background:
      radial-gradient(840px 540px at 88% -16%, rgba(44, 140, 92, 0.55), transparent 68%),
      radial-gradient(660px 460px at -4% 112%, rgba(255, 138, 122, 0.16), transparent 66%),
      linear-gradient(145deg, #0c261f 0%, #0b241d 42%, #071a14 100%);
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }
  .card::before {
    content: ''; position: absolute; inset: 0;
    background-image:
      linear-gradient(rgba(168, 223, 161, 0.06) 1px, transparent 1px),
      linear-gradient(90deg, rgba(168, 223, 161, 0.06) 1px, transparent 1px);
    background-size: 72px 72px;
    -webkit-mask-image: radial-gradient(ellipse 78% 92% at 78% 18%, #000 0%, rgba(0, 0, 0, 0.55) 48%, transparent 82%);
    mask-image: radial-gradient(ellipse 78% 92% at 78% 18%, #000 0%, rgba(0, 0, 0, 0.55) 48%, transparent 82%);
  }
  .rings {
    position: absolute; right: -150px; top: -140px; width: 640px; height: 640px; border-radius: 50%;
    border: 1.5px solid rgba(168, 223, 161, 0.15);
    box-shadow: 0 0 0 62px rgba(168, 223, 161, 0.045), 0 0 0 132px rgba(168, 223, 161, 0.028), 0 0 0 210px rgba(168, 223, 161, 0.018);
    pointer-events: none;
  }
  .edge { position: absolute; left: 0; top: 0; bottom: 0; width: 8px; background: linear-gradient(180deg, #ff8a7a, #e05a4b); }
  .top, .main, .footer { position: relative; z-index: 1; }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 24px; }
  .brand { display: flex; align-items: center; gap: 14px; font-size: 38px; font-weight: 800; letter-spacing: -0.025em; line-height: 1; white-space: nowrap; }
  .brand-icon { width: 40px; height: 40px; border-radius: 10px; display: block; }
  .brand .dot { color: #ff8a7a; }
  .tag { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 19px; font-weight: 500; letter-spacing: 0.17em; text-transform: uppercase; color: #a8dfa1; white-space: nowrap; }
  .tag .dash { color: #ff8a7a; margin-right: 10px; }
  .main { flex: 1; min-height: 0; display: flex; align-items: center; gap: 42px; padding: 16px 0 12px; }
  .logo-tile {
    width: 136px; height: 136px; flex: 0 0 auto; border-radius: 30px; background: #f3f1ea; color: #10261f;
    display: flex; align-items: center; justify-content: center;
    box-shadow: 0 26px 60px rgba(0, 0, 0, 0.42), inset 0 0 0 1px rgba(7, 26, 20, 0.08);
  }
  .logo-tile svg { width: 86px; height: 86px; display: block; }
  .copy { min-width: 0; flex: 1; }
  .kicker { margin: 0 0 10px; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 19px; font-weight: 500; letter-spacing: 0.15em; text-transform: uppercase; color: #a8dfa1; }
  .name { margin: 0; font-weight: 800; letter-spacing: -0.032em; line-height: 1.03; color: #f7faf5; text-wrap: balance; }
  .purpose { margin: 16px 0 0; font-size: 29px; line-height: 1.26; font-weight: 700; color: #d6e8de; text-wrap: balance; }
  .footer { display: flex; flex-direction: column; gap: 15px; }
  .pills { display: flex; flex-wrap: wrap; gap: 12px; }
  .pill {
    display: inline-flex; align-items: baseline; gap: 8px; padding: 10px 20px; border-radius: 999px;
    border: 1.5px solid rgba(168, 223, 161, 0.34); background: rgba(12, 37, 30, 0.72);
    font-size: 23px; font-weight: 700; line-height: 1.1; color: #f2f8f4; white-space: nowrap;
  }
  .pill--price { color: #ff8a7a; border-color: rgba(255, 138, 122, 0.42); background: rgba(255, 138, 122, 0.1); }
  .url { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 17px; font-weight: 500; color: #8fb0a1; letter-spacing: 0.01em; white-space: nowrap; }
`

const ARTICLE_CSS = `
  .article-main { align-items: stretch; gap: 40px; padding: 20px 0 14px; }
  .article-copy { display: flex; flex-direction: column; justify-content: center; min-width: 0; flex: 1; }
  .article-name { line-height: 1.06; }
  .article-desc { margin: 18px 0 0; font-size: 25px; line-height: 1.34; font-weight: 400; color: #c9ded3; text-wrap: pretty; max-width: 660px; }
  .article-pills { margin-top: 22px; }
  .media {
    flex: 0 0 372px; width: 372px; align-self: stretch; position: relative; overflow: hidden;
    border-radius: 28px; border: 1px solid rgba(168, 223, 161, 0.26); background: #0e2b22;
    box-shadow: 0 26px 60px rgba(0, 0, 0, 0.45);
  }
  .media img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .media::after { content: ''; position: absolute; inset: 0; background: linear-gradient(180deg, rgba(7, 24, 18, 0) 52%, rgba(7, 24, 18, 0.42)); }
`

function cardShell(content: string, fonts: OgFonts, extraCss = ''): string {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<style>
${fontFaces(fonts)}
${BASE_CSS}
${extraCss}
</style>
</head>
<body>
${content}
</body>
</html>
`
}

function modelNameSize(name: string): number {
  const length = Array.from(name).length
  if (length <= 13) return 86
  if (length <= 18) return 76
  if (length <= 24) return 66
  if (length <= 30) return 58
  return 52
}

function articleTitleSize(title: string, withImage: boolean): number {
  const length = Array.from(title).length
  if (withImage) {
    if (length <= 16) return 60
    if (length <= 24) return 54
    if (length <= 34) return 48
    return 44
  }
  if (length <= 16) return 76
  if (length <= 24) return 66
  if (length <= 34) return 58
  return 52
}

function brandHtml(assets: OgCardAssets): string {
  const icon = assets.iconDataUri ? `<img class="brand-icon" src="${assets.iconDataUri}" alt="" />` : ''
  return `<div class="brand">${icon}<span>dequant<span class="dot">.io</span></span></div>`
}

/** OG-карточка редакционной модели: логотип, название, разработчик, назначение, цена и доступ. */
export function buildModelOgCardHtml(model: OgModel, assets: OgCardAssets): string {
  const nameSize = modelNameSize(model.name)
  const logo = assets.logos[model.id] ?? ROBOT_FALLBACK_SVG
  const content = `<div class="card card--model">
  <span class="edge"></span><span class="rings"></span>
  <header class="top">
    ${brandHtml(assets)}
    <div class="tag"><span class="dash">—</span>Редакционный каталог</div>
  </header>
  <div class="main">
    <div class="logo-tile">${logo}</div>
    <div class="copy">
      <p class="kicker">Модель · ${escapeHtml(model.company)}</p>
      <h1 class="name" style="font-size:${nameSize}px">${escapeHtml(model.name)}</h1>
      <p class="purpose">${escapeHtml(model.bestFor)}</p>
    </div>
  </div>
  <footer class="footer">
    <div class="pills">
      <span class="pill pill--price">${escapeHtml(model.price)}</span>
      <span class="pill">${escapeHtml(model.accessLabel)}</span>
    </div>
    <div class="url">dequant.io/models/${escapeHtml(model.id)}</div>
  </footer>
</div>`
  return cardShell(content, assets.fonts)
}

/** OG-карточка статьи: категория, название, описание, обложка (если есть), уровень и дата. */
export function buildArticleOgCardHtml(article: OgArticle, assets: OgCardAssets): string {
  const image = assets.articleImages[article.slug]
  const titleSize = articleTitleSize(article.shortTitle, Boolean(image))
  const description = truncateAtWord(article.description, 160)
  const media = image
    ? `<figure class="media"><img src="${image}" alt="" /></figure>`
    : ''
  const content = `<div class="card card--article">
  <span class="edge"></span><span class="rings"></span>
  <header class="top">
    ${brandHtml(assets)}
    <div class="tag"><span class="dash">—</span>База знаний</div>
  </header>
  <div class="main article-main">
    <div class="copy article-copy">
      <p class="kicker">Статья · ${escapeHtml(article.category)} · ${article.readingTime} мин чтения</p>
      <h1 class="name article-name" style="font-size:${titleSize}px">${escapeHtml(article.shortTitle)}</h1>
      <p class="purpose article-desc">${escapeHtml(description)}</p>
      <div class="pills article-pills">
        <span class="pill">${escapeHtml(article.level)}</span>
        <span class="pill">Обновлено ${escapeHtml(article.updated)}</span>
      </div>
    </div>
    ${media}
  </div>
  <footer class="footer">
    <div class="url">dequant.io/learn/articles/${escapeHtml(article.slug)}</div>
  </footer>
</div>`
  return cardShell(content, assets.fonts, ARTICLE_CSS)
}
