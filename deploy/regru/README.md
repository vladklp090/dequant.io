# Выкладка dequantlabs.ru на хостинг reg.ru (статика + PHP-прокси к API ПК)

Схема: `dist/` (статика, 510 preview-страниц, sitemap, OG) лежит на хостинге
reg.ru; `/api/*` через `api-proxy.php` уходит на `https://vladi.tail2e855a.ts.net`
(API на домашнем ПК: Magnitude + Qwen3.5 4B). Для браузера всё same-origin:
нет CORS и блокировки доступа к локальной сети, а вход/избранное (если
настроить Google OIDC) работают через обычные cookie.

## Что нужно от хостинга

- PHP 8.x с расширением cURL (на shared-хостинге reg.ru обычно есть).
- Apache с поддержкой `.htaccess` (`AllowOverride`), `mod_rewrite`, `mod_headers`.
- SSL-сертификат для `dequantlabs.ru` (Let's Encrypt в панели хостинга) —
  после включения HTTPS откройте сайт по `https://`.
- FTP/SSH-доступ к каталогу сайта (`www/dequantlabs.ru/` или `public_html`).

## Сборка

```powershell
cd app
$env:TEMP='C:\Users\vladk\Desktop\AIToBeChosen\app\.tmp'; $env:TMP=$env:TEMP
npm run build   # VITE_SITE_URL=https://dequantlabs.ru из .env; VITE_API_BASE пуст
```

`VITE_API_BASE` для этой схемы **не задаётся**: фронтенд вызывает `/api/*` на
своём домене, прокси пересылает на ПК.

## Секрет прокси

`API_PROXY_SECRET` в `.env` на ПК и `secret` в `proxy-config.php` на хостинге
должны совпадать. Секрет передаётся заголовком `X-Dequant-Proxy-Secret`; сервер
доверяет `X-Forwarded-For` только при совпадении, поэтому лимиты помощника
считаются по реальному IP посетителя, а не по IP хостинга.

## Выкладка

1. Соберите `dist/`.
2. Скопируйте в корень сайта на хостинге:
   - всё содержимое `dist/` (включая `assets/`, `models/`, `learn/`, `og/`, `sitemap.xml`, `robots.txt`, `sw.js`);
   - `deploy/regru/api-proxy.php`;
   - `deploy/regru/.htaccess`;
   - `deploy/regru/proxy-config.php` (создаётся из `proxy-config.example.php`/бандла, с реальным `secret` из `.env`);
   - `deploy/regru/cacert.pem` — CA-бандл для проверки HTTPS-сертификата Tailscale Funnel (нужен, если на хостинге нет системных CA; бандл уже включён в `npm run deploy:regru`).
3. Проверьте `https://dequantlabs.ru/` и `https://dequantlabs.ru/api/health`.
4. На ПК должны работать: сервер на `127.0.0.1:3030` (`start-local.cmd`),
   Magnitude (Qwen3.5 4B загружена или загрузится по запросу) и
   `tailscale funnel --bg 3030` (HTTPS `https://vladi.tail2e855a.ts.net`).
5. SSL: в ispmanager → «SSL-сертификаты» → «Добавить сертификат» → «Let's Encrypt»
   выбрать `dequantlabs.ru` (домен + www), дождаться окончания загрузки формы
   (кнопка «Выпустить» станет активной) и выпустить. В `.htaccess` уже есть
   исключение `/.well-known/` для ACME и редирект HTTP→HTTPS по
   `X-Forwarded-Proto` (SSL терминируется на nginx, `%{HTTPS}` в Apache всегда off).

**Статус в этой среде (19.12.2026):** выложено в
`/var/www/u3773497/data/www/dequantlabs.ru` (594 файла, сборка 0.6.0), Let's Encrypt для
`dequantlabs.ru`/`www` выпущен, HTTPS работает, `www` открывается, HTTP→HTTPS 301.

## Проверка после выкладки

- `https://dequantlabs.ru/` — главная; `https://dequantlabs.ru/models` — каталог (не 403);
  `https://dequantlabs.ru/learn/articles` — статьи (не 403);
  `https://dequantlabs.ru/models/openai-astra/` — preview с мета-тегами;
  `https://dequantlabs.ru/calculator` — вкладка Magnitude показывает RTX 3070;
  поиск → помощник отвечает Qwen3.5 4B; `https://dequantlabs.ru/api/health` — JSON.
- Если API недоступен, сайт и справочный калькулятор продолжают работать.

## Ограничения

- ПК должен быть включён, Tailscale Funnel и сервер на 3030 — запущены; иначе
  `/api/*` вернёт 502/504, помощник покажет fallback, справочный калькулятор
  посчитает в браузере.
- PHP-прокси не кэширует ответы API (это динамика); статика кэшируется Apache.
- PHP-прокси добавляет ~0.6–1.1 с к каждому API-вызову (Funnel + TLS). Проверка
  статуса помощника в клиенте ждёт до 5 с и один раз повторяет запрос — иначе
  первый холодный ответ ошибочно считался выключенным; автозапуск чата — через
  1.5 с после ввода, ответ Qwen обычно 3–6 с. Учитывайте это при изменении
  таймаутов в `src/lib/assistantClient.ts` и `SmartSearch.tsx`.
- Если хостинг ограничивает `max_execution_time` (например, 30 с), долгие
  запросы Magnitude (`models show` для некоторых моделей ~65 с) могут
  обрываться; `api-proxy.php` вызывает `set_time_limit`, но лимит хостинга
  может быть жёстким.
