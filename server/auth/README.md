# Авторизация и личные данные dequant.io (§7)

OIDC через `openid-client@6.9.1`: Authorization Code + PKCE S256, state и nonce, RS256 ID token.
Вход выключен, пока не настроен хотя бы один провайдер; гостевые сценарии не затрагиваются.

## Интеграция

```ts
import { createAuthModule } from './auth/index.ts'

const auth = createAuthModule(config, { db? }) // db опционален; модуль не закрывает переданную БД
auth.register(router)                          // /api/auth/* и /api/me/*
await auth.close()                             // закрывает БД, только если открыл её сам
```

`server/app.ts` уже вызывает модуль; при ошибке инициализации (например, production с
провайдерами и неприменёнными миграциями) сайт продолжает работать без входа через fallback.

- dev/test: модуль сам открывает/создаёт БД и применяет миграции;
- production без провайдеров: БД не трогается, `providers: []`, `/api/me/*` → 401;
- production с провайдерами: авто-миграции запрещены; нужна готовая схема (`npm run db:migrate`
  вне production-окружения или контролируемое развёртывание).

## Провайдеры

Google:

```dotenv
AUTH_BASE_URL=https://dequant.io
GOOGLE_CLIENT_ID=...apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=...
```

Redirect URI в Google Cloud Console: `<AUTH_BASE_URL>/api/auth/callback/google`.
Issuer — `https://accounts.google.com` (задан в `server/config.ts`).

Другие OIDC-провайдеры (JSON-массив, discovery по issuer, client_secret_post):

```dotenv
OIDC_PROVIDERS=[{"id":"keycloak","label":"Keycloak","issuer":"https://sso.example.org/realms/main","clientId":"dequant","clientSecret":"...","scopes":"openid email profile"}]
```

`id` — `[a-z0-9][a-z0-9-]{0,31}`; `redirect_uri`: `<AUTH_BASE_URL>/api/auth/callback/<id>`.
HTTP-issuer допускается только для loopback (`localhost`, `127.0.0.1`, `::1`) — для локального
fake OIDC; остальные требуют HTTPS. `AUTH_BASE_URL` должен совпадать с origin, по которому
открыт сайт в браузере (иначе cookie не попадёт в SPA). По умолчанию —
`http://localhost:<PORT>`.

## Сессии

- Opaque-токен (32 случайных байта, base64url) в cookie `dequant_session`:
  `HttpOnly; SameSite=Lax; Path=/; Max-Age=<AUTH_SESSION_TTL_HOURS>*3600`; `Secure` при
  `AUTH_SECURE_COOKIES=true` или https `AUTH_BASE_URL`. По умолчанию TTL 720 часов (30 дней).
- В БД (`sessions.token_hash`) хранится только sha256-хэш; сырой токен не сохраняется.
- При входе сессия ротируется: прежняя запись удаляется, выдаётся новый токен.
- Logout удаляет запись сессии и очищает cookie (`Max-Age=0`); идемпотентен.
- Одноразовые `auth_states` (state/nonce/PKCE verifier) живут 10 минут и удаляются при
  использовании; повторный callback с тем же state → 400.

## Эндпоинты

| Метод | Путь | Ответ |
| --- | --- | --- |
| GET | `/api/auth/providers` | `{providers:[{id,label}], enabled}` (без issuer/секретов) |
| GET | `/api/auth/login/:provider?next=/path` | 302 на провайдера; неизвестный/не настроенный — 404; `next` — только локальный путь (иначе `/`) |
| GET | `/api/auth/callback/:provider` | обмен кода; 302 на `next` (или `/`) + cookie; ошибки: 400 (`invalid_state`, `authorization_failed`, `missing_code`), 502 (`token_exchange_failed`, `oidc_unavailable`) без деталей и секретов |
| GET | `/api/auth/me` | 200 `{user:{id,name,email,emailVerified,avatarUrl,createdAt}, session:{expiresAt}}` или 401 |
| POST | `/api/auth/logout` | 204 + очистка cookie (Origin-проверка) |
| GET | `/api/me/favorites` | 200 `{modelIds, count}` |
| PUT | `/api/me/favorites` | `{modelIds}` (≤500, только существующие модели; дубликаты схлопываются, порядок сохраняется) → `{modelIds, count}`; неизвестные → 400 `unknown_model_ids` со списком |
| POST | `/api/me/favorites` | `{modelId}` → `{modelIds, count}`; лимит 500 → 409 `favorites_limit` |
| DELETE | `/api/me/favorites/:modelId` | `{modelIds, count}`; uid с `/` передаётся URL-кодированным; неизвестная модель → 400 `unknown_model_ids` |
| GET | `/api/me/hardware-profiles` | 200 `{profiles:[{id,name,data,createdAt,updatedAt}]}` |
| POST | `/api/me/hardware-profiles` | `{name, data}` → 201 `{profile}`; имя 1–80 символов, `data` — JSON-объект ≤16 КБ; лимит 20 → 409 `profile_limit` |
| PUT | `/api/me/hardware-profiles/:id` | `{name?, data?}` → 200 `{profile}`; чужой/несуществующий id → 404 `not_found` |
| DELETE | `/api/me/hardware-profiles/:id` | 204; чужой/несуществующий id → 404 `not_found` |

Права: `/api/me/*` и `/api/auth/me` требуют активную сессию (иначе 401 `unauthenticated`);
`user_id` берётся только из сессии, значения `user_id`/`userId` в теле и query игнорируются;
чужие идентификаторы профилей неотличимы от несуществующих (404). Изоляция двух пользователей
проверяется тестами.

CSRF/Origin для мутаций (`POST/PUT/DELETE` `/api/me/*`, `POST /api/auth/logout`):

- `Origin` должен совпадать с origin `AUTH_BASE_URL` или фактическим хостом запроса
  (`Host` / `X-Forwarded-Host` + `X-Forwarded-Proto`); иначе 403 `origin_mismatch`;
- без `Origin` допускается `Sec-Fetch-Site: same-origin|none`; `cross-site` → 403 `cross_site_request`;
- запросы без `Origin` и `Sec-Fetch-Site` (curl, серверные клиенты) пропускаются, но тело мутации
  обязано быть `application/json` (иначе 415) — form-CSRF невозможен;
- `Origin: null` отклоняется.

## Локальная проверка входа (fake OIDC)

`server/scripts/fake-oidc.ts` (`npm run fake:oidc`) — только локально, при `NODE_ENV=production`
отказывается запускаться. Реализует discovery, JWKS (RSA/RS256), `/authorize` (авто-одобрение
текущего пользователя) и `/token` (проверка `client_secret_post`, PKCE S256, одноразовый код,
nonce в ID token).

```bash
# 1. Терминал A: fake-провайдер на 127.0.0.1:4010
npm run fake:oidc

# 2. Терминал B: БД + сервер (AUTH_BASE_URL = origin, по которому открыт сайт)
npm run db:seed                      # при необходимости: DEQUANT_DB_PATH=... и --db
AUTH_BASE_URL=http://localhost:3030 \
OIDC_PROVIDERS='[{"id":"fake","label":"Тестовый вход","issuer":"http://127.0.0.1:4010","clientId":"dequant-local","clientSecret":"dequant-local-secret"}]' \
npm run server

# 3. Браузер: http://localhost:3030 → «Войти» (или /#/models)
```

Пользователь fake OIDC по умолчанию: `sub=local-user-1`, `test@example.com`,
«Тестовый Пользователь». Переопределяется `FAKE_OIDC_SUB`, `FAKE_OIDC_EMAIL`,
`FAKE_OIDC_NAME`, `FAKE_OIDC_PORT`, `FAKE_OIDC_HOST`, `FAKE_OIDC_ISSUER`,
`FAKE_OIDC_CLIENT_ID`, `FAKE_OIDC_CLIENT_SECRET`.

Второй пользователь: второй экземпляр fake OIDC на другом порту и второй провайдер в
`OIDC_PROVIDERS`:

```bash
FAKE_OIDC_PORT=4011 FAKE_OIDC_SUB=local-user-2 FAKE_OIDC_EMAIL=second@example.com \
FAKE_OIDC_NAME="Второй Пользователь" npm run fake:oidc
```

```dotenv
OIDC_PROVIDERS=[{"id":"fake","label":"Тестовый вход","issuer":"http://127.0.0.1:4010","clientId":"dequant-local","clientSecret":"dequant-local-secret"},{"id":"fake2","label":"Второй тестовый вход","issuer":"http://127.0.0.1:4011","clientId":"dequant-local","clientSecret":"dequant-local-secret"}]
```

Важно: `db:seed` не запускается автоматически. Без seed каталог пуст, и `PUT /api/me/favorites`
вернёт `400 unknown_model_ids` (гостевые избранные при этом сохраняются локально).

## Ограничения

- Реальный Google не проверялся (нет боевых секретов в среде); проверен полный OIDC-поток через
  локальный fake-провайдер и `openid-client` (discovery, PKCE, state, nonce, RS256, rotation, logout).
- Поддержан только `client_secret_post` (как задано конфигурацией `clientSecret`); провайдеры
  с обязательным `private_key_jwt`/mTLS потребуют расширения `oidc.ts`.
- Профиль пользователя обновляется из claims только при входе (name/preferred_username/email/picture);
  отдельного редактирования профиля и привязки нескольких провайдеров к одному аккаунту нет.
- `data` профиля оборудования не валидируется по схеме калькулятора — только JSON-объект ≤16 КБ;
  это осознанно: калькулятор развивается отдельно, сервер хранит снимок параметров.
