# Слой данных dequant.io (§7)

SQLite через встроенный `node:sqlite` (`DatabaseSync`, Node 22.14+/26), без внешних зависимостей.
Рабочая БД по умолчанию — `.data/dequant.sqlite` (каталог в `.gitignore`).

## Миграции

- `server/db/migrations/001_init.sql` — базовая схема (16 таблиц приложения; `schema_migrations`
  создаёт runner).
- `server/db/migrations/NNN_name.sql` — следующие миграции; номера идут без пропусков (1, 2, 3…).
- `server/db/index.ts` — `loadMigrations`, `migrateDatabase`, `getSchemaStatus`, `assertSchemaReady`,
  `openDatabase`, `ensureDatabase`, `withTransaction`.
- Учёт применённых миграций — таблица `schema_migrations (version, name, checksum, applied_at)`.
  `checksum` — sha256 нормализованного SQL (CRLF→LF). Изменённый после применения файл отклоняется
  (`MigrationChecksumError`) — нужна новая миграция. Каждая миграция выполняется в своей транзакции.

### Production-guard

- В `production` **автоматические миграции запрещены**: `migrateDatabase(..., { env: 'production' })`
  и `openDatabase(..., { env: 'production', autoMigrate: true })` бросают `MigrationGuardError` до
  открытия/создания файла.
- `ensureDatabase({ dbPath, env: 'production' })` не создаёт БД и не мигрирует: требует существующий
  непустой файл с применёнными миграциями и совпадающими checksum, иначе `DatabaseNotInitializedError`.
- CLI `npm run db:migrate` / `npm run db:seed` отказываются работать при `NODE_ENV=production`
  (код выхода ≠ 0, БД не создаётся) и всегда печатают абсолютный путь к БД.

### Команды

```bash
# локально (по умолчанию .data/dequant.sqlite; путь можно задать --db или DEQUANT_DB_PATH)
npm run db:migrate
npm run db:seed

# явный путь и отдельная тестовая БД
npm run db:migrate -- --db .tmp/dequant-test.sqlite
npm run db:seed -- --db .tmp/dequant-test.sqlite

# production: только осознанная инициализация вне скриптов, скрипты откажут
NODE_ENV=production npm run db:migrate   # отказ
```

`db:seed` сам применяет миграции (вне production). Сервер в dev/test при старте модуля авторизации
также применяет миграции, но **не** выполняет seed: для синхронизации избранного с каталогом
нужен `npm run db:seed` (иначе `PUT /api/me/favorites` вернёт `400 unknown_model_ids`).

## Схема

Каталог:

| Таблица | Назначение |
| --- | --- |
| `models` | `id` = `editorial:<id>` или `online:<lower-id>`, `kind`, `slug`, `name`, `company`, `data` JSON (исходная запись), `verified_at`, `updated_at` |
| `model_variants` | варианты весов/квантования (таблица готова; текущие источники вариантов не содержат — 0 строк) |
| `tags`, `model_tags` | теги (`task:*`, `access:*`, `local:*`, `feature:*`, `context:*`, `input:*`, `output:*`, `bench:*`, `year:*`) и связи many-to-many |
| `services`, `plans` | сервис доступа и тарифы: только из `accessLabel`/`plan`/`price`/`monthlyPrice`/`api`/`quota` редакционных моделей; у онлайн-моделей цен нет — сервисы/тарифы не выдумываются |
| `sources`, `model_sources`, `article_sources` | нормализованные источники: `model.sources`, `article.sources`, URL снимка HF (`kind='online_snapshot'`), страница модели HF (`kind='online_model'`) |
| `articles` | 11 статей: `slug`, `title`, `short_title`, `description`, `category`, `section` (основной раздел из `knowledge.ts`), `updated` (как в источнике, ДД.ММ.ГГГГ), `reading_time`, `data` JSON (полная статья + рубрикация) |

Пользователи:

| Таблица | Назначение |
| --- | --- |
| `users` | `id` UUID, `display_name`, `email` (НЕ уникален — аккаунты не объединяются по email), `email_verified`, `avatar_url`, даты входа |
| `external_identities` | `UNIQUE(provider, subject)`; `user_id`; ключ входа — только пара (провайдер, subject) |
| `sessions` | `token_hash` = sha256(opaque-токена из cookie); сырой токен не хранится; `expires_at` |
| `favorites` | PK `(user_id, model_id)` — уникальность; `position` для порядка; FK на `models` |
| `hardware_profiles` | `user_id`, `name`, `data` JSON, даты; все выборки/изменения с `WHERE id = ? AND user_id = ?` |
| `auth_states` | одноразовые OIDC-состояния: `state`, `nonce`, `pkce_verifier`, `provider`, `redirect_to`, TTL 10 минут |

Внешние ключи включены (`PRAGMA foreign_keys = ON`), WAL для файловых БД, индексы по
`kind/slug/company`, связям, пользователю, срокам.

## Seed (текущие источники)

`server/db/seed.ts` → `seedDatabase(db)`; CLI `server/scripts/seed.ts`.
Импортируются:

- `src/data/models.ts` — 15 редакционных карточек;
- `public/data/online-models.json` + `src/data/onlineModels.ts` — 484 уникальные онлайн-модели
  (22 источника снимка, 525 записей);
- `src/data/articles.ts` + `src/data/knowledge.ts` — 11 статей и их рубрикация.

Фактические цифры seed (проверяются тестом `server/tests/db-auth.test.ts`):
499 моделей (15 + 484), 11 статей, 31 тег, 1208 связей `model_tags`, 586 источников,
1040 связей `model_sources`, 40 `article_sources`, 15 сервисов, 26 тарифов (15 подписок + 11 API),
0 вариантов весов.

Seed идемпотентен: каталог пересобирается в одной транзакции; пользовательские таблицы
(`users`, `external_identities`, `sessions`, `favorites`, `hardware_profiles`) сохраняются.
Избранное на исчезнувшие из каталога модели удаляется каскадом. `created_at` существующих
моделей не меняется; `verified_at`/`updated_at` — даты источника (редакционная проверка
`editorialVerifiedAt` = 2026-12-11T12:00:00Z; онлайн — `updatedAt` снимка HF).

## DAL

`server/db/repositories.ts` → `createRepositories(db)`:

- `catalog`: модели, варианты, теги, сервисы, тарифы, источники, статьи, `listExistingModelIds`
  (валидация избранного), `audit()` (счётчики, дубли slug, модели без тегов/источников,
  `PRAGMA foreign_key_check`).
- `users`: `findIdentity`, `findOrCreateUserFromIdentity` (только по `(provider, subject)`;
  email не объединяет аккаунты), `getUser`, `getUserByEmail`, `listIdentitiesForUser`.
- `sessions`: `createSession`, `getSessionWithUser` (истёкшую удаляет), `deleteSession`,
  `deleteSessionsForUser`, `deleteExpiredSessions`.
- `favorites`: `listFavoriteIds`, `replaceFavorites`, `addFavorite`, `removeFavorite`.
- `hardwareProfiles`: `listProfiles`, `getProfile(userId, id)`, `createProfile`,
  `updateProfile(userId, id, patch)`, `deleteProfile(userId, id)` — владелец всегда в `WHERE`.
- `authStates`: `createAuthState`, `consumeAuthState` (атомарно читает и удаляет), очистка TTL.

## Тесты

```bash
node --disable-warning=ExperimentalWarning --experimental-strip-types --test "server/tests/db-auth.test.ts"
```

27 тестов: миграции с нуля/идемпотентность/checksum/production-guard, CLI migrate/seed,
seed и целостность 499/11, уникальность `(provider, subject)` и favorites, отсутствие
объединения по email, сессии/TTL/хэш, OIDC-поток с fake-провайдером, изоляция двух
пользователей, CSRF/Origin, лимиты и валидация.

## Ограничения

- `model_variants` пуста: в текущих источниках каталога нет структурированных вариантов весов;
  калькулятор использует собственный каталог вариантов (`src/data/localModels.ts`).
- Онлайн-снимок не содержит цен/тарифов, поэтому сервисы и тарифы есть только у 15 редакционных
  моделей; для онлайн-моделей «Нет данных» — это честное отсутствие данных, а не пропуск seed.
- Реальный Google OIDC в этой среде не проверялся (нужны боевые client_id/secret и redirect URI);
  проверен полный поток через локальный fake OIDC и `openid-client@6.9.1` (discovery, PKCE S256,
  state, nonce, RS256 ID token, client_secret_post).
