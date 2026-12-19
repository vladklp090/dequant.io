# Индивидуальные превью dequantLabs

Статические страницы для мессенджеров и поисковиков: у каждой модели и статьи есть
реальный URL с собственными `title`/`description`/Open Graph/Twitter Card и картинкой
1200×630. Человек при открытии мгновенно перенаправляется на существующий hash-маршрут
приложения (`/#/models?model=...`, `/#/learn/articles/<slug>`), поэтому старые
hash-ссылки продолжают работать без изменений.

## Запуск

```powershell
# после vite build (из app/):
node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/generate-previews.mjs

# только общая og-cover.png (без индивидуальных карточек):
node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/generate-previews.mjs --no-images

# перегенерировать 26 индивидуальных OG-карточек (после правки шаблона):
node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/generate-previews.mjs --force-images
```

Флаги: `--dist-dir <path>`, `--site-url <url>`, `--chrome-path <exe>`, `--quiet`.
Публичный URL берётся из `VITE_SITE_URL` → `SITE_URL` (env или `.env`/`.env.local`),
по умолчанию `https://dequantlabs.ru`. Путь в URL (например `https://example.org/dequant/`)
учитывается в canonical, редиректе (`/dequant/#/...`), `og:image` и sitemap.

Для dequantlabs.ru сборка должна идти с `VITE_SITE_URL=https://dequantlabs.ru`, чтобы canonical
в `dist/index.html` (Vite, дефолт `https://dequantlabs.ru`) и в preview-страницах совпадал.

Что пишется в `dist/`:

- `models/<id>/index.html` — 15 редакционных моделей;
- `models/online/<owner>/<repo>/index.html` — 484 онлайн-модели (путь в нижнем регистре);
- `learn/articles/<slug>/index.html` — 11 статей;
- `sitemap.xml` — главная + 510 preview-URL (hash-разделы не включаются: это дубли главной,
  их закрывает `canonical`);
- `robots.txt` — `Allow: /`, `Disallow: /api/`, `Sitemap: <siteUrl>/sitemap.xml`;
- при наличии карточек — `og/**.png` (копируются из `public/og/` или генерируются).

`dist/index.html`, `dist/assets/**` и `dist/data/**` не изменяются.

## Файлы

| Файл | Назначение |
| --- | --- |
| `scripts/generate-previews.mjs` | CLI: флаги, `.env`, siteUrl, запуск генератора |
| `scripts/preview-template/generate.ts` | Ядро: данные → страницы, sitemap, robots, OG-картинки |
| `scripts/preview-template/page.ts` | HTML preview-страницы (мета-теги, `location.replace`, noscript), sitemap, robots |
| `scripts/preview-template/og-card.ts` | HTML OG-карточек 1200×630 (модели и статьи) |
| `scripts/preview-template/og-render.mjs` | Headless Chrome через `scripts/e2e/lib/cdp.mjs` |
| `public/og/models/*.png`, `public/og/articles/*.png` | 26 готовых карточек (Vite копирует в `dist/og/`) |
| `server/previews.ts` | Резолвер preview-файлов для статического сервера |
| `server/tests/previews.test.ts` | 24 теста: генерация, мета-теги, sitemap/robots, безопасность, резолвер, мини-сервер |
| `scripts/e2e/previews-check.mjs` | HTTP + headless Chrome: редиректы, старые hash-ссылки, no-JS |

## Данные

- `dist/data/models.json` (fallback `public/data/models.json`) — редакционные модели;
- `dist/data/online-models.json` (fallback `public/data/online-models.json`) + `listOnlineModels`;
- `src/data/articles.ts` — статьи.

Онлайн-модели без `createdAt` (сейчас 2) получают честное `Дата появления: Нет данных.`
Имена с недопустимыми символами, `..`, лишними `/` или верхним регистром в редакционных
id/slug пропускаются и попадают в `skipped` (в лог и результат), а не в файлы.

## OG-карточки

26 индивидуальных карточек (15 моделей + 11 статей) лежат в `public/og/` и копируются
Vite в `dist/og/`. Генератор переиспользует их без Chrome; если файла нет — пробует
сгенерировать через headless Chrome (`CHROME_PATH` или стандартный путь). Если Chrome
недоступен или передан `--no-images`, страницы используют общую `dist/og-cover.png`,
сборка не падает. Онлайн-модели всегда используют `og-cover.png`.

После изменения шаблона карточек запустите `--force-images` и закоммитьте обновлённые
`public/og/**`. Карточки не precache'ятся service worker'ом (в PWA precache только
js/css/html); если `globPatterns` в `vite.config.ts` снова начнёт включать `png`,
добавьте `og/**` в `globIgnores`.

## Интеграция в server/index.ts

```ts
import { PREVIEW_CACHE_CONTROL, isPreviewPathname, resolvePreview } from './previews.ts'

function cacheControl(pathname: string): string {
  if (isPreviewPathname(pathname)) return PREVIEW_CACHE_CONTROL // 'no-cache'
  // ... существующие правила
}

// в createDequantServer после проверки выхода candidate за distRoot, до statFile(candidate):
const preview = resolvePreview(distRoot, decoded)
if (preview) {
  const previewInfo = statFile(preview.filePath)
  if (previewInfo) {
    await sendFile(preview.filePath, url.pathname, req, res, previewInfo, req.method === 'HEAD')
    return
  }
}
```

`resolvePreviewFile(distRoot, pathname)` — упрощённый вариант (только путь или `null`).
Резолвер принимает путь со слэшем и без, `index.html`, URL-encoded pathname и
регистронезависимые id; отклоняет `..`, `\`, NUL, `%2e%2e` и выход за `distRoot`.
Старые hash-ссылки и SPA-fallback не затрагиваются.

Важно: `resolvePreview` должен вызываться **до** проверки `looksLikeAsset`/`extname`:
у онлайн-моделей в имени репозитория есть точки (`kimi-k3.1-pro`), и
`path.extname('models/online/moonshotai/kimi-k3.1-pro/')` возвращает `.1-pro` —
иначе путь без preview считался бы ассетом и получал 404.

При Node-сервере с `warmCompression` (server/lib/compress.ts) 510 preview-файлов
попадают в предсжатие; т.к. `MAX_CACHE_ENTRIES = 256`, их стоит исключить из
прогрева (`models/**`, `learn/articles/**`), чтобы не вытеснять из кэша
`index.html`, JS/CSS, data и шрифты. На отдачу это не влияет — сжатие на лету работает.

При размещении в подпапке (`VITE_SITE_URL=https://example.org/dequant/`) `robots.txt`
нужно дополнительно положить в корень домена (`https://example.org/robots.txt`):
краулеры читают его только оттуда. `sitemap.xml` и preview-страницы работают в подпапке.

## Проверки

```powershell
node --disable-warning=ExperimentalWarning --experimental-strip-types --test "server/tests/previews.test.ts"
node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/e2e/previews-check.mjs
# подпапка/GitHub Pages-подобное размещение:
node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/e2e/previews-check.mjs --site-url https://example.org/dequant/
```

`previews-check.mjs` работает на временной копии `dist/` в `.tmp/previews-e2e`, поднимает
свой мини-сервер на случайном порту и не трогает основной `dist/` и порт 3030.
