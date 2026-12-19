import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { loadConfig } from '../config.ts'
import { createAuthModule, type AuthModule } from '../auth/index.ts'
import { sanitizeNext } from '../auth/csrf.ts'
import { SESSION_COOKIE, hashSessionToken } from '../auth/session.ts'
import { startFakeOidc, type FakeOidcIdentity, type FakeOidcServer } from '../auth/testing/fake-oidc.ts'
import {
  DatabaseNotInitializedError,
  MigrationChecksumError,
  MigrationGuardError,
  MIGRATIONS_DIR,
  assertSchemaReady,
  closeDatabase,
  ensureDatabase,
  getSchemaStatus,
  listAppliedMigrations,
  migrateDatabase,
  openDatabase,
} from '../db/index.ts'
import { createRepositories, type Repositories } from '../db/repositories.ts'
import { seedDatabase } from '../db/seed.ts'
import { api, cookieHeader, cookieValue, startRouterServer, type ApiInit, type ApiResult, type TestServer } from './helpers.ts'
import { articles as sourceArticles } from '../../src/data/articles.ts'
import { articleKnowledge } from '../../src/data/knowledge.ts'
import { models as sourceEditorialModels } from '../../src/data/models.ts'
import { listOnlineModels, readSnapshot, sources as onlineSources } from '../../src/data/onlineModels.ts'

/**
 * Тесты §7: БД/миграции/seed, репозитории, сессии, OIDC-поток с локальным fake OIDC,
 * изоляция двух пользователей, CSRF/Origin, production-guard.
 *
 * Запуск:
 *   node --disable-warning=ExperimentalWarning --experimental-strip-types --test "server/tests/db-auth.test.ts"
 *
 * Временные БД создаются в app/.tmp (не в системном temp: в песочнице он бывает недоступен)
 * и удаляются после прогона. Рабочая БД (.data/dequant.sqlite) не затрагивается.
 */

const APP_ROOT = process.cwd()
const TEST_TMP = join(APP_ROOT, '.tmp')
const MIGRATE_SCRIPT = join(APP_ROOT, 'server', 'scripts', 'migrate.ts')
const SEED_SCRIPT = join(APP_ROOT, 'server', 'scripts', 'seed.ts')
const FAKE_OIDC_SCRIPT = join(APP_ROOT, 'server', 'scripts', 'fake-oidc.ts')

const createdDirs: string[] = []

function tempDir(prefix: string): string {
  mkdirSync(TEST_TMP, { recursive: true })
  const dir = mkdtempSync(join(TEST_TMP, prefix))
  createdDirs.push(dir)
  return dir
}

function removeDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 })
  } catch {
    // на Windows файл может ещё удерживаться ОС — каталог в .tmp игнорируется git
  }
}

after(() => {
  for (const dir of createdDirs) removeDir(dir)
})

interface ScriptResult {
  status: number | null
  stdout: string
  stderr: string
}

function runScript(script: string, args: string[], env: Record<string, string> = {}): ScriptResult {
  const baseEnv: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'test' }
  delete baseEnv.DEQUANT_DB_PATH
  delete baseEnv.OIDC_PROVIDERS
  delete baseEnv.AUTH_BASE_URL
  const result = spawnSync(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', '--experimental-strip-types', script, ...args],
    { cwd: APP_ROOT, encoding: 'utf8', timeout: 60_000, env: { ...baseEnv, ...env } },
  )
  return { status: result.status, stdout: String(result.stdout ?? ''), stderr: String(result.stderr ?? '') }
}

/** Создаёт БД с применёнными миграциями и seed (для HTTP-тестов). */
function prepareSeededDb(dbPath: string): void {
  const db = openDatabase(dbPath, { env: 'test' })
  try {
    seedDatabase(db)
  } finally {
    closeDatabase(db)
  }
}

function sqliteTables(db: DatabaseSync): string[] {
  const rows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]
  return rows.map(row => row.name)
}

const EXPECTED_TABLES = [
  'article_sources',
  'articles',
  'auth_states',
  'external_identities',
  'favorites',
  'hardware_profiles',
  'model_sources',
  'model_tags',
  'model_variants',
  'models',
  'plans',
  'schema_migrations',
  'services',
  'sessions',
  'sources',
  'tags',
  'users',
]

// ─────────────────────────────────────────────────────────────────────────────
// 1. Миграции
// ─────────────────────────────────────────────────────────────────────────────

describe('Миграции SQLite', () => {
  test('с нуля: все таблицы, schema_migrations, внешние ключи', () => {
    const dir = tempDir('mig-')
    const dbPath = join(dir, 'fresh.sqlite')
    const db = openDatabase(dbPath, { env: 'test' })
    try {
      assert.deepEqual(sqliteTables(db), EXPECTED_TABLES)
      assert.equal(Number((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys), 1)
      assert.equal((db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode, 'wal')
      const applied = listAppliedMigrations(db)
      assert.equal(applied.length, 1)
      assert.equal(applied[0].version, 1)
      assert.equal(applied[0].name, 'init')
      assert.match(applied[0].checksum, /^[a-f0-9]{64}$/)
      assert.ok(Number.isFinite(Date.parse(applied[0].appliedAt)))
      const status = getSchemaStatus(db)
      assert.equal(status.currentVersion, 1)
      assert.equal(status.latestVersion, 1)
      assert.equal(status.pending.length, 0)
      assert.equal(status.upToDate, true)
      assert.equal((db.prepare('PRAGMA foreign_key_check').all() as unknown[]).length, 0)
    } finally {
      closeDatabase(db)
    }
  })

  test('повторный запуск migrateDatabase идемпотентен', () => {
    const dir = tempDir('mig-idem-')
    const dbPath = join(dir, 'idem.sqlite')
    const migrated = openDatabase(dbPath, { env: 'test' })
    closeDatabase(migrated)
    const db = openDatabase(dbPath, { env: 'test', autoMigrate: false })
    try {
      const appliedAtBefore = listAppliedMigrations(db)[0].appliedAt
      const result = migrateDatabase(db, { env: 'test' })
      assert.equal(result.applied.length, 0)
      assert.equal(result.skipped, 1)
      assert.equal(result.version, 1)
      assert.equal(listAppliedMigrations(db).length, 1)
      assert.equal(listAppliedMigrations(db)[0].appliedAt, appliedAtBefore)
    } finally {
      closeDatabase(db)
    }
  })

  test('изменённый файл миграции отклоняется по checksum', () => {
    const dir = tempDir('mig-checksum-')
    const migrationsCopy = join(dir, 'migrations')
    mkdirSync(migrationsCopy, { recursive: true })
    copyFileSync(join(MIGRATIONS_DIR, '001_init.sql'), join(migrationsCopy, '001_init.sql'))
    const dbPath = join(dir, 'checksum.sqlite')
    const db = openDatabase(dbPath, { env: 'test', migrationsDir: migrationsCopy })
    try {
      appendFileSync(join(migrationsCopy, '001_init.sql'), '\n-- изменённый файл\n')
      assert.throws(() => migrateDatabase(db, { env: 'test', migrationsDir: migrationsCopy }), MigrationChecksumError)
      assert.throws(() => assertSchemaReady(db, migrationsCopy), MigrationChecksumError)
      assert.equal(getSchemaStatus(db, migrationsCopy).checksumMismatches.length, 1)
    } finally {
      closeDatabase(db)
    }
  })

  test('production-guard: авто-миграции и явный migrate отказывают, БД не создаётся', () => {
    const dir = tempDir('mig-prod-')
    const guardedPath = join(dir, 'prod-guarded.sqlite')
    // openDatabase с autoMigrate в production не должен даже создавать файл
    assert.throws(() => openDatabase(guardedPath, { env: 'production', autoMigrate: true }), MigrationGuardError)
    assert.equal(existsSync(guardedPath), false)

    // migrateDatabase с env=production отказывает до создания schema_migrations
    const memory = openDatabase(':memory:', { env: 'test', autoMigrate: false })
    try {
      assert.throws(() => migrateDatabase(memory, { env: 'production' }), MigrationGuardError)
      assert.equal(sqliteTables(memory).includes('schema_migrations'), false)
    } finally {
      closeDatabase(memory)
    }

    // ensureDatabase в production не создаёт отсутствующую БД
    const missingPath = join(dir, 'prod-missing.sqlite')
    assert.throws(() => ensureDatabase({ dbPath: missingPath, env: 'production' }), DatabaseNotInitializedError)
    assert.equal(existsSync(missingPath), false)

    // существующий пустой файл не мигрируется и остаётся пустым
    const emptyPath = join(dir, 'prod-empty.sqlite')
    writeFileSync(emptyPath, '')
    assert.throws(() => ensureDatabase({ dbPath: emptyPath, env: 'production' }), DatabaseNotInitializedError)
    assert.equal(readFileSync(emptyPath, 'utf8'), '')

    // уже мигрированная БД в production проходит проверку схемы
    const readyPath = join(dir, 'prod-ready.sqlite')
    closeDatabase(openDatabase(readyPath, { env: 'test' }))
    const ready = ensureDatabase({ dbPath: readyPath, env: 'production' })
    try {
      assert.equal(getSchemaStatus(ready).upToDate, true)
    } finally {
      closeDatabase(ready)
    }

    // production с провайдером и неприменёнными миграциями: createAuthModule бросает понятную ошибку
    const providers = JSON.stringify([{ id: 'fake', label: 'Fake', issuer: 'http://127.0.0.1:4010', clientId: 'c', clientSecret: 's' }])
    const configMissing = loadConfig(
      { NODE_ENV: 'production', DEQUANT_DB_PATH: missingPath, OIDC_PROVIDERS: providers, AUTH_BASE_URL: 'http://localhost:3030' },
      { cwd: APP_ROOT },
    )
    assert.throws(() => createAuthModule(configMissing), /не найдена|не готова|Схема БД/i)
    assert.equal(existsSync(missingPath), false)

    const unreadyPath = join(dir, 'prod-unready.sqlite')
    writeFileSync(unreadyPath, '')
    const configUnready = loadConfig(
      { NODE_ENV: 'production', DEQUANT_DB_PATH: unreadyPath, OIDC_PROVIDERS: providers, AUTH_BASE_URL: 'http://localhost:3030' },
      { cwd: APP_ROOT },
    )
    assert.throws(() => createAuthModule(configUnready), DatabaseNotInitializedError)
    assert.equal(readFileSync(unreadyPath, 'utf8'), '')
  })

  test('CLI npm run db:migrate: применяет, идемпотентен, отказывает в production и печатает путь', () => {
    const dir = tempDir('cli-migrate-')
    const dbPath = join(dir, 'cli.sqlite')
    const first = runScript(MIGRATE_SCRIPT, ['--db', dbPath])
    assert.equal(first.status, 0, first.stderr)
    assert.match(first.stdout, /применена 001_init\.sql \(v1, [a-f0-9]{12}…\)/)
    assert.match(first.stdout, /версия схемы: 1/)
    assert.ok(first.stdout.includes(dbPath), 'скрипт должен печатать абсолютный путь к БД')
    assert.equal(existsSync(dbPath), true)

    const second = runScript(MIGRATE_SCRIPT, ['--db', dbPath])
    assert.equal(second.status, 0, second.stderr)
    assert.match(second.stdout, /новых миграций нет/)
    assert.match(second.stdout, /пропущено уже применённых: 1/)

    // путь можно задать через DEQUANT_DB_PATH
    const envDbPath = join(dir, 'env.sqlite')
    const viaEnv = runScript(MIGRATE_SCRIPT, [], { DEQUANT_DB_PATH: envDbPath })
    assert.equal(viaEnv.status, 0, viaEnv.stderr)
    assert.match(viaEnv.stdout, /источник: DEQUANT_DB_PATH/)
    assert.equal(existsSync(envDbPath), true)

    // production: отказ, файл не создаётся
    const prodPath = join(dir, 'prod.sqlite')
    const refused = runScript(MIGRATE_SCRIPT, ['--db', prodPath], { NODE_ENV: 'production' })
    assert.notEqual(refused.status, 0)
    assert.match(refused.stderr, /production/)
    assert.match(refused.stderr, /запрещён/)
    assert.equal(existsSync(prodPath), false)

    // справка и ошибки аргументов
    const help = runScript(MIGRATE_SCRIPT, ['--help'])
    assert.equal(help.status, 0)
    assert.match(help.stdout, /db:migrate/)
    const bad = runScript(MIGRATE_SCRIPT, ['--wat'])
    assert.equal(bad.status, 2)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 2. Seed и репозитории каталога
// ─────────────────────────────────────────────────────────────────────────────

describe('Seed каталога и DAL', () => {
  test('импорт текущих источников: 499 моделей (15+484), 11 статей, теги/связи/источники/сервисы/тарифы', () => {
    const dir = tempDir('seed-')
    const dbPath = join(dir, 'catalog.sqlite')
    const db = openDatabase(dbPath, { env: 'test' })
    try {
      const snapshotRaw = JSON.parse(readFileSync(join(APP_ROOT, 'public', 'data', 'online-models.json'), 'utf8')) as unknown
      const snapshot = readSnapshot(snapshotRaw)
      const onlineModels = listOnlineModels(snapshot)
      // Исходные данные: 15 редакционных + 484 онлайн = 499; 11 статей; 22 источника снимка.
      assert.equal(sourceEditorialModels.length, 15)
      assert.equal(onlineModels.length, 484)
      assert.equal(sourceArticles.length, 11)
      assert.equal(onlineSources.length, 22)
      assert.equal(Object.keys(snapshot).length, 22)

      const result = seedDatabase(db, { now: '2026-12-18T00:00:00.000Z' })
      assert.equal(result.models, 499)
      assert.equal(result.editorialModels, 15)
      assert.equal(result.onlineModels, 484)
      assert.equal(result.articles, 11)
      assert.equal(result.services, 15)
      assert.equal(result.plans, 26)
      assert.equal(result.variants, 0)
      assert.equal(result.sources, 586)
      assert.equal(result.modelSources, 1040)
      assert.equal(result.articleSources, 40)
      assert.equal(result.tags, 31)
      assert.equal(result.modelTags, 1208)
      assert.equal(result.audit.integrityOk, true)
      assert.equal(result.audit.duplicateSlugs, 0)
      assert.equal(result.audit.foreignKeyViolations, 0)
      assert.equal(result.audit.modelsWithoutTags, 0)
      assert.equal(result.audit.modelsWithoutSources, 0)

      const repos = createRepositories(db)
      const audit = repos.catalog.audit()
      assert.equal(audit.integrityOk, true)
      assert.equal(audit.models, 499)
      assert.equal(audit.distinctModelIds, 499)
      assert.equal(repos.catalog.countModels('editorial'), 15)
      assert.equal(repos.catalog.countModels('online'), 484)
      assert.equal(repos.catalog.listModels({ kind: 'editorial' }).length, 15)
      assert.equal(repos.catalog.listArticles().length, 11)
      assert.equal(repos.catalog.listTags().length, 31)
      assert.equal(repos.catalog.listSources().length, 586)
      assert.equal((db.prepare('PRAGMA foreign_key_check').all() as unknown[]).length, 0)

      // Формат uid: editorial:<id> и online:<lower-id> — совпадает с uid каталога в UI.
      const allModelIds = (db.prepare('SELECT id FROM models').all() as { id: string }[]).map(row => row.id)
      assert.equal(new Set(allModelIds).size, 499)
      for (const id of allModelIds) {
        assert.match(id, /^(editorial|online):[^\s]+$/)
      }
      for (const model of onlineModels) {
        assert.ok(allModelIds.includes(`online:${model.id.toLowerCase()}`))
      }
      for (const model of sourceEditorialModels) {
        assert.ok(allModelIds.includes(`editorial:${model.id}`))
      }

      // Редакционная модель: поля, data, источники в исходном порядке.
      const astra = repos.catalog.getModel('editorial:openai-astra')
      assert.ok(astra)
      const astraSource = sourceEditorialModels.find(model => model.id === 'openai-astra')
      assert.ok(astraSource)
      assert.equal(astra.kind, 'editorial')
      assert.equal(astra.slug, 'editorial/openai-astra')
      assert.equal(astra.name, 'GPT-6.2 Astra')
      assert.equal(astra.company, 'OpenAI')
      assert.equal(astra.verifiedAt, '2026-12-11T12:00:00.000Z')
      assert.deepEqual(astra.data, astraSource)
      assert.deepEqual(
        repos.catalog.getModelSources(astra.id).map(source => [source.relation, source.url, source.label]),
        astraSource.sources.map(source => ['editorial', source.url, source.label]),
      )
      assert.equal(repos.catalog.getModelBySlug('editorial/openai-astra')?.id, astra.id)

      // Онлайн-модель: id в нижнем регистре, источники снимка и страница HF.
      const kimi = repos.catalog.getModel('online:moonshotai/kimi-k3.1-pro')
      assert.ok(kimi)
      assert.equal(kimi.kind, 'online')
      assert.equal(kimi.slug, 'online/moonshotai/kimi-k3.1-pro')
      assert.equal(kimi.name, 'moonshotai/Kimi-K3.1-Pro')
      assert.equal(kimi.company, 'moonshotai')
      const kimiData = kimi.data as { tasks: string[]; results: unknown[]; sourceKeys: string[] }
      assert.deepEqual(kimiData.tasks, ['llm'])
      assert.equal(kimiData.results.length, 1)
      assert.ok(kimiData.sourceKeys.includes('cais/hle'))
      const expectedVerifiedAt = kimiData.sourceKeys
        .map(key => snapshot[key]?.updatedAt ?? '')
        .sort((a, b) => Date.parse(b) - Date.parse(a))[0]
      assert.equal(kimi.verifiedAt, expectedVerifiedAt)
      const kimiSources = repos.catalog.getModelSources(kimi.id)
      assert.deepEqual(
        kimiSources.map(source => source.relation).sort(),
        ['online_model', 'online_snapshot'],
      )
      assert.ok(kimiSources.some(source => source.url === 'https://huggingface.co/moonshotai/Kimi-K3.1-Pro' && source.relation === 'online_model'))
      assert.ok(kimiSources.some(source => source.url.includes('leaderboard') && source.relation === 'online_snapshot'))

      // Теги: задачи и производные фильтры, связи many-to-many.
      assert.equal(repos.catalog.getTag('task:speech')?.label, 'Расшифровка речи')
      assert.equal(repos.catalog.getTag('task:llm')?.label, 'Текст и чат')
      assert.equal(repos.catalog.getTag('feature:free')?.label, 'Есть бесплатный вход')
      const speechModels = repos.catalog.listModelsByTag('task:speech')
      assert.ok(speechModels.length > 0)
      assert.ok(speechModels.every(model => model.kind === 'online'))
      const speechTagIds = (db.prepare("SELECT DISTINCT model_id FROM model_tags WHERE tag_id = 'task:speech'").all() as { model_id: string }[]).map(row => row.model_id)
      assert.equal(new Set(speechTagIds).size, speechModels.length)
      const deepseek = repos.catalog.getModel('editorial:deepseek-v41')
      assert.ok(deepseek)
      const deepseekTags = repos.catalog.getModelTags(deepseek.id).map(tag => tag.id)
      assert.deepEqual(deepseekTags.slice(0, 3), ['task:llm', 'task:code', 'context:1m'])
      assert.ok(deepseekTags.includes('feature:api'))
      assert.ok(deepseekTags.includes('feature:free'))
      assert.ok(deepseekTags.includes('access:free-api'))
      const kimiTags = repos.catalog.getModelTags(kimi.id).map(tag => tag.id)
      assert.ok(kimiTags.includes('task:llm'))
      assert.ok(kimiTags.includes('bench:unverified'))
      assert.ok(kimiTags.includes('year:2026'))
      assert.equal((db.prepare('SELECT COUNT(*) AS total FROM model_tags').get() as { total: number }).total, 1208)
      assert.equal((db.prepare('SELECT COUNT(*) AS total FROM model_sources').get() as { total: number }).total, 1040)

      // Статьи: 11, рубрика из knowledge.ts, источники в порядке.
      const article = repos.catalog.getArticle('local-model-formats')
      assert.ok(article)
      const articleSource = sourceArticles.find(item => item.slug === 'local-model-formats')
      assert.ok(articleSource)
      assert.equal(article.title, articleSource.title)
      assert.equal(article.shortTitle, articleSource.shortTitle)
      assert.equal(article.description, articleSource.description)
      assert.equal(article.category, 'Основы')
      assert.equal(article.section, 'local')
      assert.equal(article.updated, '14.12.2026')
      assert.equal(article.readingTime, 6)
      assert.equal(article.updatedAt, '2026-12-14T00:00:00.000Z')
      assert.deepEqual(
        repos.catalog.getArticleSources(article.slug).map(source => [source.url, source.label]),
        articleSource.sources.map(source => [source.url, source.label]),
      )
      // section — основной раздел из knowledge.ts (primary), а не все разделы статьи.
      assert.equal(articleKnowledge['local-model-formats']?.primary, 'local')
      assert.deepEqual(repos.catalog.listArticles({ section: 'start' }).map(item => item.slug).sort(), [
        'choose-first-model',
        'thinking-mode',
      ])
      assert.equal(repos.catalog.listArticles({ section: 'development' }).length, 2)
      for (const item of sourceArticles) {
        const stored = repos.catalog.getArticle(item.slug)
        assert.ok(stored, `статья ${item.slug} должна быть в БД`)
        assert.equal(stored.section, articleKnowledge[item.slug]?.primary ?? null, `раздел статьи ${item.slug}`)
        assert.equal(repos.catalog.getArticleSources(item.slug).length, item.sources.length)
      }

      // Сервисы и тарифы: только из plan/price/monthlyPrice/api, только для редакционных моделей.
      assert.equal(repos.catalog.listServices().length, 15)
      assert.equal(repos.catalog.listPlans().length, 26)
      const astraServices = repos.catalog.listServices(astra.id)
      assert.equal(astraServices.length, 1)
      assert.equal(astraServices[0].name, astraSource.accessLabel)
      assert.equal(astraServices[0].kind, astraSource.access)
      const astraPlans = repos.catalog.listPlans(astra.id)
      assert.equal(astraPlans.length, 2)
      const subscription = astraPlans.find(plan => plan.kind === 'subscription')
      const apiPlan = astraPlans.find(plan => plan.kind === 'api')
      assert.ok(subscription)
      assert.ok(apiPlan)
      assert.equal(subscription.name, astraSource.plan)
      assert.equal(subscription.priceText, astraSource.price)
      assert.equal(subscription.monthlyPrice, astraSource.monthlyPrice)
      assert.equal(subscription.currency, 'USD')
      assert.ok(astraSource.api)
      assert.equal(apiPlan.priceText, `$${astraSource.api.input} / $${astraSource.api.output} за 1M токенов`)
      assert.equal(apiPlan.apiInput, astraSource.api.input)
      assert.equal(apiPlan.apiOutput, astraSource.api.output)
      assert.equal(apiPlan.apiNote, astraSource.api.note ?? null)
      // API-тариф есть ровно у моделей с явным api-объектом (11 из 15).
      const modelsWithApi = sourceEditorialModels.filter(model => model.api !== null)
      assert.equal(modelsWithApi.length, 11)
      assert.equal(repos.catalog.listPlans().filter(plan => plan.kind === 'api').length, 11)
      for (const model of sourceEditorialModels) {
        const id = `editorial:${model.id}`
        assert.equal(repos.catalog.listServices(id).length, 1)
        assert.equal(repos.catalog.listPlans(id).filter(plan => plan.kind === 'api').length, model.api ? 1 : 0)
      }
      assert.equal(repos.catalog.listServices(kimi.id).length, 0)
      assert.equal(repos.catalog.listPlans(kimi.id).length, 0)
      // Варианты весов: текущие источники их не содержат — таблица готова, но пуста.
      assert.equal(repos.catalog.listModelVariants(astra.id).length, 0)
      assert.equal(audit.variants, 0)

      // Полнотекстовые/поисковые выборки DAL.
      assert.equal(repos.catalog.getModelsByIds([astra.id, kimi.id, 'editorial:nope']).length, 2)
      assert.deepEqual(repos.catalog.listExistingModelIds([kimi.id, 'online:nope/nope', astra.id]), [kimi.id, astra.id])
      assert.equal(repos.catalog.getModel('editorial:nope'), null)
      assert.equal(repos.catalog.getArticle('nope'), null)
    } finally {
      closeDatabase(db)
    }
  })

  test('seed идемпотентен, сохраняет пользователей/избранное и удаляет исчезнувшие модели', () => {
    const dir = tempDir('seed-idem-')
    const db = openDatabase(join(dir, 'idem.sqlite'), { env: 'test' })
    try {
      seedDatabase(db, { now: '2026-12-18T00:00:00.000Z' })
      const repos = createRepositories(db)
      const login = repos.users.findOrCreateUserFromIdentity({
        provider: 'google',
        subject: 'seed-user',
        issuer: 'https://accounts.google.com',
        email: 'seed@example.com',
        emailVerified: true,
        displayName: 'Пользователь seed',
        avatarUrl: null,
      }, '2026-12-18T00:00:00.000Z')
      repos.favorites.replaceFavorites(login.user.id, ['editorial:openai-astra', 'online:moonshotai/kimi-k3.1-pro'], '2026-12-18T00:00:00.000Z')
      repos.hardwareProfiles.createProfile({ userId: login.user.id, name: 'Мой ПК', data: { vramGb: 12 }, now: '2026-12-18T00:00:00.000Z' })
      // Посторонняя (устаревшая) модель с избранным — после seed должна исчезнуть каскадом.
      db.prepare(
        "INSERT INTO models (id, kind, slug, name, company, data, verified_at, created_at, updated_at) VALUES ('editorial:ghost', 'editorial', 'editorial/ghost', 'Ghost', 'Nobody', '{}', ?, ?, ?)",
      ).run('2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
      repos.favorites.addFavorite(login.user.id, 'editorial:ghost', '2026-12-18T00:00:00.000Z')
      const favoriteBefore = repos.favorites.listFavoriteIds(login.user.id)
      assert.equal(favoriteBefore.length, 3)
      const createdAtBefore = (db.prepare("SELECT created_at FROM models WHERE id = 'editorial:openai-astra'").get() as { created_at: string }).created_at

      // Повторный seed в другое время: каталог пересобирается, пользовательские данные живы.
      const second = seedDatabase(db, { now: '2026-12-19T00:00:00.000Z' })
      assert.equal(second.models, 499)
      assert.equal(second.articles, 11)
      assert.equal(second.tags, 31)
      assert.equal(second.modelTags, 1208)
      assert.equal(second.modelSources, 1040)
      assert.equal(second.sources, 586)
      assert.equal(second.audit.integrityOk, true)
      assert.equal(repos.catalog.getModel('editorial:ghost'), null)
      assert.equal((db.prepare("SELECT COUNT(*) AS total FROM models WHERE id = 'editorial:ghost'").get() as { total: number }).total, 0)
      assert.equal((db.prepare('SELECT created_at FROM models WHERE id = ?').get('editorial:openai-astra') as { created_at: string }).created_at, createdAtBefore)
      assert.equal(repos.users.getUser(login.user.id)?.email, 'seed@example.com')
      assert.deepEqual(repos.favorites.listFavoriteIds(login.user.id), ['editorial:openai-astra', 'online:moonshotai/kimi-k3.1-pro'])
      assert.equal(repos.favorites.countFavorites(login.user.id), 2)
      assert.equal(repos.hardwareProfiles.countProfiles(login.user.id), 1)
      assert.equal(repos.sessions.countSessions(login.user.id), 0)
      // Связи с исчезнувшей моделью не осталось.
      assert.equal((db.prepare("SELECT COUNT(*) AS total FROM model_tags WHERE model_id = 'editorial:ghost'").get() as { total: number }).total, 0)
      assert.equal((db.prepare("SELECT COUNT(*) AS total FROM sources WHERE url = 'https://example.invalid/ghost'").get() as { total: number }).total, 0)
    } finally {
      closeDatabase(db)
    }
  })

  test('CLI npm run db:seed: импортирует 499 моделей и 11 статей, повторный запуск стабилен', () => {
    const dir = tempDir('cli-seed-')
    const dbPath = join(dir, 'seed-cli.sqlite')
    const first = runScript(SEED_SCRIPT, ['--db', dbPath])
    assert.equal(first.status, 0, first.stderr)
    assert.match(first.stdout, /моделей: 499 \(редакционных 15, онлайн 484\)/)
    assert.match(first.stdout, /статей: 11; тегов: 31; связей model_tags: 1208/)
    assert.match(first.stdout, /целостность: ok/)
    const db = openDatabase(dbPath, { env: 'test', autoMigrate: false })
    try {
      assert.equal((db.prepare('SELECT COUNT(*) AS total FROM models').get() as { total: number }).total, 499)
      assert.equal((db.prepare('SELECT COUNT(*) AS total FROM articles').get() as { total: number }).total, 11)
      assert.equal((db.prepare('SELECT COUNT(*) AS total FROM sources').get() as { total: number }).total, 586)
    } finally {
      closeDatabase(db)
    }
    const second = runScript(SEED_SCRIPT, ['--db', dbPath])
    assert.equal(second.status, 0, second.stderr)
    assert.match(second.stdout, /моделей: 499 \(редакционных 15, онлайн 484\)/)
    assert.match(second.stdout, /миграции: применено 0, пропущено 1, версия 1/)

    // В production seed отказывает и не создаёт БД.
    const prodPath = join(dir, 'prod-seed.sqlite')
    const refused = runScript(SEED_SCRIPT, ['--db', prodPath], { NODE_ENV: 'production' })
    assert.notEqual(refused.status, 0)
    assert.match(refused.stderr, /запрещён/)
    assert.equal(existsSync(prodPath), false)
  })

  test('favorites: уникальность (user_id, model_id) на уровне БД', () => {
    const dir = tempDir('fav-unique-')
    const db = openDatabase(join(dir, 'fav.sqlite'), { env: 'test' })
    try {
      seedDatabase(db)
      const repos = createRepositories(db)
      const { user } = repos.users.findOrCreateUserFromIdentity({
        provider: 'google', subject: 'fav-user', issuer: 'https://accounts.google.com',
        email: 'fav@example.com', emailVerified: true, displayName: 'Fav', avatarUrl: null,
      })
      const now = new Date().toISOString()
      db.prepare('INSERT INTO favorites (user_id, model_id, created_at, position) VALUES (?, ?, ?, 0)').run(user.id, 'editorial:openai-astra', now)
      assert.throws(
        () => db.prepare('INSERT INTO favorites (user_id, model_id, created_at, position) VALUES (?, ?, ?, 1)').run(user.id, 'editorial:openai-astra', now),
        /UNIQUE constraint failed: favorites/,
      )
      // FK не даст добавить несуществующую модель в обход репозитория.
      assert.throws(
        () => db.prepare('INSERT INTO favorites (user_id, model_id, created_at, position) VALUES (?, ?, ?, 1)').run(user.id, 'editorial:nope', now),
        /FOREIGN KEY constraint failed/,
      )
      assert.deepEqual(repos.favorites.addFavorite(user.id, 'editorial:openai-astra', now), ['editorial:openai-astra'])
      assert.deepEqual(repos.favorites.replaceFavorites(user.id, ['editorial:deepseek-v41', 'editorial:deepseek-v41', 'editorial:openai-astra']), ['editorial:deepseek-v41', 'editorial:openai-astra'])
      assert.equal(repos.favorites.countFavorites(user.id), 2)
      assert.deepEqual(repos.favorites.removeFavorite(user.id, 'editorial:deepseek-v41'), ['editorial:openai-astra'])
    } finally {
      closeDatabase(db)
    }
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 3. Пользователи, идентичности, сессии (DAL)
// ─────────────────────────────────────────────────────────────────────────────

describe('Пользователи, идентичности и сессии (DAL)', () => {
  test('(provider, subject) уникален; тот же subject у другого провайдера — другой пользователь', () => {
    const dir = tempDir('users-')
    const db = openDatabase(join(dir, 'users.sqlite'), { env: 'test' })
    try {
      const repos = createRepositories(db)
      const claims = {
        provider: 'google', subject: 'sub-1', issuer: 'https://accounts.google.com',
        email: 'one@example.com', emailVerified: true, displayName: 'Первый', avatarUrl: null,
      }
      const first = repos.users.findOrCreateUserFromIdentity(claims, '2026-12-18T00:00:00.000Z')
      assert.equal(first.created, true)
      assert.equal(repos.users.countUsers(), 1)
      // Повторный вход той же внешней учётной записи → тот же пользователь, новая identity не создаётся.
      const again = repos.users.findOrCreateUserFromIdentity({ ...claims, displayName: 'Первый (обновлён)' }, '2026-12-18T01:00:00.000Z')
      assert.equal(again.created, false)
      assert.equal(again.user.id, first.user.id)
      assert.equal(again.user.displayName, 'Первый (обновлён)')
      assert.equal(again.user.lastLoginAt, '2026-12-18T01:00:00.000Z')
      assert.equal(again.identity.id, first.identity.id)
      assert.equal(repos.users.countUsers(), 1)
      assert.equal(repos.users.listIdentitiesForUser(first.user.id).length, 1)

      // Та же пара (provider, subject) не может быть привязана дважды — UNIQUE на уровне БД.
      assert.throws(
        () => db.prepare(
          "INSERT INTO external_identities (user_id, provider, subject, issuer, email, email_verified, created_at, last_login_at) VALUES (?, 'google', 'sub-1', 'https://accounts.google.com', NULL, 0, ?, ?)",
        ).run(first.user.id, '2026-12-18T00:00:00.000Z', '2026-12-18T00:00:00.000Z'),
        /UNIQUE constraint failed: external_identities/,
      )

      // Тот же subject у другого провайдера — отдельная внешняя учётная запись.
      const otherProvider = repos.users.findOrCreateUserFromIdentity({ ...claims, provider: 'keycloak', issuer: 'https://sso.example.org/realms/main' }, '2026-12-18T02:00:00.000Z')
      assert.equal(otherProvider.created, true)
      assert.notEqual(otherProvider.user.id, first.user.id)
      assert.equal(repos.users.countUsers(), 2)

      // Тот же subject у того же провайдера, но в BASE-тесте: identity ищется по (provider, subject), не по email.
      const bySubject = repos.users.findIdentity('google', 'sub-1')
      assert.ok(bySubject)
      assert.equal(bySubject.userId, first.user.id)
      assert.equal(repos.users.findIdentity('google', 'sub-2'), null)
    } finally {
      closeDatabase(db)
    }
  })

  test('аккаунты не объединяются автоматически по email', () => {
    const dir = tempDir('email-')
    const db = openDatabase(join(dir, 'email.sqlite'), { env: 'test' })
    try {
      const repos = createRepositories(db)
      const base = {
        provider: 'google', issuer: 'https://accounts.google.com',
        email: 'same@example.com', emailVerified: true, avatarUrl: null,
      }
      const a = repos.users.findOrCreateUserFromIdentity({ ...base, subject: 'google-sub-a', displayName: 'A' })
      const b = repos.users.findOrCreateUserFromIdentity({ ...base, subject: 'google-sub-b', displayName: 'B' })
      assert.equal(a.created, true)
      assert.equal(b.created, true)
      assert.notEqual(a.user.id, b.user.id)
      assert.equal(repos.users.countUsers(), 2)
      assert.equal(repos.users.getUserByEmail('same@example.com').length, 2)
      assert.equal(repos.users.findIdentity('google', 'google-sub-a')?.userId, a.user.id)
      assert.equal(repos.users.findIdentity('google', 'google-sub-b')?.userId, b.user.id)
      // Повторный вход каждого — только в свой аккаунт.
      assert.equal(repos.users.findOrCreateUserFromIdentity({ ...base, subject: 'google-sub-a', displayName: 'A' }).user.id, a.user.id)
      assert.equal(repos.users.findOrCreateUserFromIdentity({ ...base, subject: 'google-sub-b', displayName: 'B' }).user.id, b.user.id)
      assert.equal(repos.users.countUsers(), 2)

      // Даже при отсутствии email новый subject создаёт нового пользователя.
      const c = repos.users.findOrCreateUserFromIdentity({ ...base, subject: 'google-sub-c', email: null, emailVerified: false, displayName: null })
      assert.equal(c.created, true)
      assert.notEqual(c.user.id, a.user.id)
      assert.equal(c.user.email, null)
      assert.equal(c.user.displayName, 'Пользователь')
    } finally {
      closeDatabase(db)
    }
  })

  test('сессии: создание/поиск/истечение/удаление, в БД только sha256-хэш', () => {
    const dir = tempDir('sessions-')
    const db = openDatabase(join(dir, 'sessions.sqlite'), { env: 'test' })
    try {
      const repos = createRepositories(db)
      const { user } = repos.users.findOrCreateUserFromIdentity({
        provider: 'google', subject: 'sess-user', issuer: 'https://accounts.google.com',
        email: 'sess@example.com', emailVerified: true, displayName: 'Sess', avatarUrl: null,
      })
      const now = '2026-12-18T00:00:00.000Z'
      const token = 'test-token-abcdefghijklmnopqrstuvwxyz0123456789'
      const tokenHash = hashSessionToken(token)
      assert.notEqual(tokenHash, token)
      assert.match(tokenHash, /^[a-f0-9]{64}$/)
      repos.sessions.createSession({ tokenHash, userId: user.id, expiresAt: '2026-12-18T02:00:00.000Z', createdAt: now })

      // В БД нет сырого токена.
      assert.equal((db.prepare('SELECT COUNT(*) AS total FROM sessions WHERE token_hash = ?').get(token) as { total: number }).total, 0)
      assert.equal(repos.sessions.getSession(token), null)
      const found = repos.sessions.getSessionWithUser(tokenHash, '2026-12-18T01:00:00.000Z')
      assert.ok(found)
      assert.equal(found.user.id, user.id)
      assert.equal(found.session.expiresAt, '2026-12-18T02:00:00.000Z')
      assert.equal(repos.sessions.countSessions(user.id), 1)

      // Истёкшая сессия не находится и удаляется.
      assert.equal(repos.sessions.getSessionWithUser(tokenHash, '2026-12-18T02:00:00.000Z'), null)
      assert.equal(repos.sessions.getSession(tokenHash), null)
      assert.equal(repos.sessions.countSessions(user.id), 0)

      // Удаление по хэшу и по пользователю.
      const token2 = 'second-token-abcdefghijklmnopqrstuvwxyz0123456789'
      const token3 = 'third-token-abcdefghijklmnopqrstuvwxyz0123456789'
      repos.sessions.createSession({ tokenHash: hashSessionToken(token2), userId: user.id, expiresAt: '2026-12-18T02:00:00.000Z', createdAt: now })
      repos.sessions.createSession({ tokenHash: hashSessionToken(token3), userId: user.id, expiresAt: '2026-12-18T02:00:00.000Z', createdAt: now })
      assert.equal(repos.sessions.countSessions(user.id), 2)
      assert.equal(repos.sessions.deleteSession(hashSessionToken(token2)), true)
      assert.equal(repos.sessions.deleteSession(hashSessionToken(token2)), false)
      assert.equal(repos.sessions.countSessions(user.id), 1)
      assert.equal(repos.sessions.deleteSessionsForUser(user.id), 1)
      assert.equal(repos.sessions.countSessions(user.id), 0)

      // deleteExpiredSessions удаляет только просроченные.
      repos.sessions.createSession({ tokenHash: hashSessionToken('expired-token-abcdefghijklmnopqrstuvwxyz0123456789'), userId: user.id, expiresAt: '2026-12-18T00:00:00.000Z', createdAt: '2026-12-17T00:00:00.000Z' })
      repos.sessions.createSession({ tokenHash: hashSessionToken('alive-token-abcdefghijklmnopqrstuvwxyz0123456789'), userId: user.id, expiresAt: '2026-12-19T00:00:00.000Z', createdAt: now })
      assert.equal(repos.sessions.deleteExpiredSessions('2026-12-18T00:00:00.000Z'), 1)
      assert.equal(repos.sessions.countSessions(user.id), 1)
      // Каскад при удалении пользователя.
      assert.equal(repos.sessions.deleteSessionsForUser(user.id), 1)
    } finally {
      closeDatabase(db)
    }
  })

  test('auth_states: одноразовое потребление и TTL', () => {
    const dir = tempDir('states-')
    const db = openDatabase(join(dir, 'states.sqlite'), { env: 'test' })
    try {
      const repos = createRepositories(db)
      const state = 'state-1'
      repos.authStates.createAuthState({
        state, nonce: 'nonce-1', pkceVerifier: 'verifier-1', provider: 'fake', redirectTo: '/#/models',
        createdAt: '2026-12-18T00:00:00.000Z', expiresAt: '2026-12-18T00:10:00.000Z',
      })
      assert.equal(repos.authStates.countAuthStates(), 1)
      const consumed = repos.authStates.consumeAuthState(state, '2026-12-18T00:05:00.000Z')
      assert.ok(consumed)
      assert.equal(consumed.provider, 'fake')
      assert.equal(consumed.nonce, 'nonce-1')
      assert.equal(consumed.pkceVerifier, 'verifier-1')
      assert.equal(consumed.redirectTo, '/#/models')
      // Повторное использование того же state невозможно.
      assert.equal(repos.authStates.consumeAuthState(state, '2026-12-18T00:05:00.000Z'), null)
      assert.equal(repos.authStates.countAuthStates(), 0)

      // Просроченный state удаляется и не возвращается.
      repos.authStates.createAuthState({
        state: 'state-expired', nonce: 'n', pkceVerifier: 'v', provider: 'fake', redirectTo: '/',
        createdAt: '2026-12-18T00:00:00.000Z', expiresAt: '2026-12-18T00:10:00.000Z',
      })
      assert.equal(repos.authStates.consumeAuthState('state-expired', '2026-12-18T00:10:00.000Z'), null)
      assert.equal(repos.authStates.countAuthStates(), 0)
      repos.authStates.createAuthState({
        state: 'state-clean', nonce: 'n', pkceVerifier: 'v', provider: 'fake', redirectTo: '/',
        createdAt: '2026-12-18T00:00:00.000Z', expiresAt: '2026-12-18T00:10:00.000Z',
      })
      assert.equal(repos.authStates.deleteExpiredAuthStates('2026-12-18T00:15:00.000Z'), 1)
    } finally {
      closeDatabase(db)
    }
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 4. HTTP-каркас для auth-тестов
// ─────────────────────────────────────────────────────────────────────────────

interface AuthServerHandle {
  server: TestServer
  auth: AuthModule
  fake: FakeOidcServer
  dbPath: string
  dir: string
  db: () => DatabaseSync
  repos: () => Repositories
  close: () => Promise<void>
}

interface StartAuthServerOptions {
  env?: Record<string, string>
  seed?: boolean
  identity?: FakeOidcIdentity
}

async function startAuthServer(options: StartAuthServerOptions = {}): Promise<AuthServerHandle> {
  const dir = tempDir('auth-http-')
  const dbPath = join(dir, 'dequant.sqlite')
  if (options.seed !== false) prepareSeededDb(dbPath)
  const fake = await startFakeOidc({ identity: options.identity })
  const providerJson = JSON.stringify([
    { id: 'fake', label: 'Тестовый вход', issuer: fake.issuer, clientId: fake.clientId, clientSecret: fake.clientSecret },
  ])
  let auth: AuthModule | null = null
  const server = await startRouterServer((router, config) => {
    auth = createAuthModule(config)
    auth.register(router)
  }, {
    DEQUANT_DB_PATH: dbPath,
    OIDC_PROVIDERS: providerJson,
    ...(options.env ?? {}),
  })
  // AUTH_BASE_URL должен совпадать с фактическим адресом тестового сервера
  // (как и в реальном запуске — с origin, по которому открыт сайт).
  server.config.auth.baseUrl = server.url
  const module = auth as AuthModule | null
  if (!module) throw new Error('createAuthModule не был вызван')
  let closed = false
  return {
    server,
    auth: module,
    fake,
    dbPath,
    dir,
    db: () => {
      if (!module.db) throw new Error('БД модуля закрыта')
      return module.db
    },
    repos: () => {
      if (!module.repositories) throw new Error('Репозитории недоступны')
      return module.repositories
    },
    close: async () => {
      if (closed) return
      closed = true
      await server.close()
      await module.close()
      await fake.close()
      removeDir(dir)
    },
  }
}

interface LoginFlowResult {
  login: ApiResult<unknown>
  authorizeLocation: string
  authorizeStatus: number
  callback: ApiResult<unknown>
  callbackLocation: string | null
  cookie: string | null
}

interface BeginLoginResult {
  login: ApiResult<unknown>
  authorizeLocation: string
  authorizeStatus: number
  callbackLocation: string
  callbackPath: string
}

/** Начинает вход: GET /api/auth/login → переход на /authorize fake-провайдера; возвращает URL callback. */
async function beginLogin(
  handle: AuthServerHandle,
  options: { next?: string; provider?: string; cookie?: string } = {},
): Promise<BeginLoginResult> {
  const provider = options.provider ?? 'fake'
  const query = options.next !== undefined ? `?next=${encodeURIComponent(options.next)}` : ''
  const cookie = options.cookie ? cookieHeader(SESSION_COOKIE, options.cookie) : undefined
  const login = await api(handle.server.url, `/api/auth/login/${provider}${query}`, { cookie })
  const authorizeLocation = login.headers.get('location')
  assert.equal(login.status, 302, `login ожидал 302, получил ${login.status}: ${login.text}`)
  assert.ok(authorizeLocation, 'login должен вернуть Location провайдера')
  const authorize = await fetch(authorizeLocation, { redirect: 'manual' })
  const callbackLocation = authorize.headers.get('location')
  assert.ok(callbackLocation, 'fake /authorize должен вернуть redirect на callback')
  assert.equal(authorize.status, 302)
  const callbackPath = callbackLocation.startsWith(handle.server.url)
    ? callbackLocation.slice(handle.server.url.length)
    : callbackLocation
  return { login, authorizeLocation, authorizeStatus: authorize.status, callbackLocation, callbackPath }
}

/** Полный браузерный путь: login (302) → fake /authorize (302) → callback (302/cookie). */
async function completeLogin(
  handle: AuthServerHandle,
  options: { next?: string; cookie?: string; provider?: string } = {},
): Promise<LoginFlowResult> {
  const begin = await beginLogin(handle, options)
  const cookie = options.cookie ? cookieHeader(SESSION_COOKIE, options.cookie) : undefined
  const callback = await api(handle.server.url, begin.callbackPath, { cookie })
  const sessionCookie = cookieValue(callback.headers, SESSION_COOKIE)
  return {
    login: begin.login,
    authorizeLocation: begin.authorizeLocation,
    authorizeStatus: begin.authorizeStatus,
    callback,
    callbackLocation: callback.headers.get('location'),
    cookie: sessionCookie,
  }
}

type MeBody = {
  user: { id: string; name: string; email: string | null; emailVerified: boolean; avatarUrl: string | null; createdAt: string }
  session: { expiresAt: string }
}
type ErrorBody = { error: { code: string; message: string; unknownModelIds?: string[]; unknownCount?: number } }
type FavoritesBody = { modelIds: string[]; count: number }
type ProfileBody = { id: string; name: string; data: Record<string, unknown>; createdAt: string; updatedAt: string }
type ProfilesBody = { profiles: ProfileBody[] }
type ProfileResponse = { profile: ProfileBody }

function authed(handle: AuthServerHandle, cookie: string, method: string, origin: string | null = handle.server.url): { method: string; cookie: string; headers: Record<string, string> } {
  const headers: Record<string, string> = {}
  if (origin !== null) headers.Origin = origin
  return { method, cookie: cookieHeader(SESSION_COOKIE, cookie), headers }
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. Без провайдеров / production-поведение модуля
// ─────────────────────────────────────────────────────────────────────────────

describe('Вход выключен без провайдеров; production-поведение', () => {
  test('без провайдеров: providers=[], login/callback 404, /api/auth/me и /api/me/* → 401, гости не затронуты', async () => {
    const dir = tempDir('no-providers-')
    const dbPath = join(dir, 'no-providers.sqlite')
    let auth: AuthModule | null = null
    const server = await startRouterServer((router, config) => {
      auth = createAuthModule(config)
      auth.register(router)
    }, { DEQUANT_DB_PATH: dbPath })
    try {
      const providers = await api<{ providers: { id: string; label: string }[]; enabled: boolean }>(server.url, '/api/auth/providers')
      assert.equal(providers.status, 200)
      assert.deepEqual(providers.body, { providers: [], enabled: false })
      const login = await api<ErrorBody>(server.url, '/api/auth/login/google')
      assert.equal(login.status, 404)
      assert.equal(login.body.error.code, 'provider_not_found')
      const callback = await api<ErrorBody>(server.url, '/api/auth/callback/google?state=abc&code=def')
      assert.equal(callback.status, 404)
      assert.equal(callback.body.error.code, 'provider_not_found')
      for (const path of ['/api/auth/me', '/api/me/favorites', '/api/me/hardware-profiles']) {
        const response = await api<ErrorBody>(server.url, path)
        assert.equal(response.status, 401, path)
        assert.equal(response.body.error.code, 'unauthenticated')
      }
      const putFavorites = await api<ErrorBody>(server.url, '/api/me/favorites', { method: 'PUT', body: { modelIds: ['editorial:openai-astra'] }, headers: { Origin: server.url } })
      assert.equal(putFavorites.status, 401)
      const postProfile = await api<ErrorBody>(server.url, '/api/me/hardware-profiles', { method: 'POST', body: { name: 'ПК', data: {} }, headers: { Origin: server.url } })
      assert.equal(postProfile.status, 401)
      // Logout без сессии идемпотентен и очищает cookie.
      const logout = await api(server.url, '/api/auth/logout', { method: 'POST', headers: { Origin: server.url } })
      assert.equal(logout.status, 204)
      assert.match(logout.headers.get('set-cookie') ?? '', /dequant_session=;.*Max-Age=0/)
      // В dev/test БД создаётся и мигрирует, но пользователей нет — вход никто не открывал.
      assert.equal(existsSync(dbPath), true)
      assert.equal((server.router.hasRoute('GET', '/api/auth/providers')), true)
    } finally {
      await server.close()
      // Присваивание происходит внутри колбэка startRouterServer, поэтому TS сужает
      // тип переменной до null; приводим явно.
      await (auth as AuthModule | null)?.close()
    }
  })

  test('production без провайдеров не трогает БД; с провайдерами требует готовую схему', async () => {
    const dir = tempDir('prod-module-')
    const dbPath = join(dir, 'not-created.sqlite')
    const server = await startRouterServer((router, config) => {
      const auth = createAuthModule(config)
      auth.register(router)
    }, { NODE_ENV: 'production', DEQUANT_DB_PATH: dbPath })
    try {
      const providers = await api<{ providers: unknown[]; enabled: boolean }>(server.url, '/api/auth/providers')
      assert.equal(providers.status, 200)
      assert.deepEqual(providers.body, { providers: [], enabled: false })
      assert.equal((await api(server.url, '/api/auth/me')).status, 401)
      assert.equal((await api(server.url, '/api/auth/login/google')).status, 404)
      assert.equal(existsSync(dbPath), false, 'production без провайдеров не должен создавать БД')
    } finally {
      await server.close()
    }

    // Production с провайдерами и уже мигрированной БД: модуль стартует, вход включён.
    const readyPath = join(dir, 'ready.sqlite')
    closeDatabase(openDatabase(readyPath, { env: 'test' }))
    const providersJson = JSON.stringify([{ id: 'fake', label: 'Fake', issuer: 'https://issuer.example', clientId: 'c', clientSecret: 's' }])
    const readyConfig = loadConfig(
      { NODE_ENV: 'production', DEQUANT_DB_PATH: readyPath, OIDC_PROVIDERS: providersJson, AUTH_BASE_URL: 'https://dequantlabs.ru' },
      { cwd: APP_ROOT },
    )
    const readyAuth = createAuthModule(readyConfig)
    try {
      assert.equal(readyAuth.enabled, true)
      assert.equal(readyAuth.providers[0].id, 'fake')
      assert.notEqual(readyAuth.db, null)
      assert.equal(readyAuth.repositories?.catalog.countModels(), 0)
    } finally {
      await readyAuth.close()
    }
  })

  test('createAuthModule с переданной db не закрывает её; close() закрывает только свою', async () => {
    const dir = tempDir('provided-db-')
    const dbPath = join(dir, 'provided.sqlite')
    const db = openDatabase(dbPath, { env: 'test' })
    try {
      seedDatabase(db)
      const config = loadConfig({ NODE_ENV: 'test', DEQUANT_DB_PATH: dbPath }, { cwd: APP_ROOT })
      const auth = createAuthModule(config, { db })
      const { Router } = await import('../lib/router.ts')
      const router = new Router()
      auth.register(router)
      assert.equal(auth.db, db)
      assert.equal(auth.repositories?.catalog.countModels(), 499)
      await auth.close()
      // Переданная БД остаётся открытой и рабочей.
      assert.equal((db.prepare('SELECT COUNT(*) AS total FROM models').get() as { total: number }).total, 499)
    } finally {
      closeDatabase(db)
    }
  })
})

async function fetchMe(handle: AuthServerHandle, cookie: string | null): Promise<ApiResult<MeBody>> {
  return await api<MeBody>(
    handle.server.url,
    '/api/auth/me',
    cookie ? { cookie: cookieHeader(SESSION_COOKIE, cookie) } : {},
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. OIDC-поток с подменным провайдером
// ─────────────────────────────────────────────────────────────────────────────

describe('OIDC-поток: login → callback → me → logout', () => {
  let handle: AuthServerHandle

  before(async () => {
    handle = await startAuthServer({ env: { AUTH_SESSION_TTL_HOURS: '2' } })
  })

  after(async () => {
    await handle.close()
  })

  test('полный поток: PKCE S256, state/nonce, cookie-сессия, хэш в БД, logout', async () => {
    handle.fake.setIdentity({ sub: 'flow-user', email: 'flow@example.com', emailVerified: true, name: 'Поток Пользователь' })

    // Провайдеры: только id/label, без issuer и секретов.
    const providers = await api<{ providers: { id: string; label: string }[]; enabled: boolean }>(handle.server.url, '/api/auth/providers')
    assert.equal(providers.status, 200)
    assert.deepEqual(providers.body, { providers: [{ id: 'fake', label: 'Тестовый вход' }], enabled: true })
    assert.equal(providers.text.includes(handle.fake.clientSecret), false)
    assert.equal(providers.text.includes(handle.fake.issuer), false)

    // login: 302 на провайдера с PKCE S256, state, nonce, redirect_uri.
    const flow = await completeLogin(handle, { next: '/#/models?task=code' })
    const loginUrl = new URL(flow.authorizeLocation)
    assert.equal(loginUrl.origin, handle.fake.issuer)
    assert.equal(loginUrl.pathname, '/authorize')
    assert.equal(loginUrl.searchParams.get('response_type'), 'code')
    assert.equal(loginUrl.searchParams.get('client_id'), handle.fake.clientId)
    assert.equal(loginUrl.searchParams.get('code_challenge_method'), 'S256')
    assert.equal((loginUrl.searchParams.get('code_challenge') ?? '').length, 43)
    assert.ok((loginUrl.searchParams.get('state') ?? '').length >= 16)
    assert.ok((loginUrl.searchParams.get('nonce') ?? '').length >= 16)
    assert.equal(loginUrl.searchParams.get('redirect_uri'), `${handle.server.url}/api/auth/callback/fake`)
    assert.match(loginUrl.searchParams.get('scope') ?? '', /openid/)

    // fake-провайдер получил ровно то, что отправил клиент.
    const authorizeRequest = handle.fake.requests.authorize.at(-1)
    assert.ok(authorizeRequest)
    assert.equal(authorizeRequest.code_challenge_method, 'S256')
    assert.equal(authorizeRequest.code_challenge, loginUrl.searchParams.get('code_challenge'))
    assert.equal(authorizeRequest.state, loginUrl.searchParams.get('state'))
    assert.equal(authorizeRequest.nonce, loginUrl.searchParams.get('nonce'))
    assert.equal(authorizeRequest.redirect_uri, `${handle.server.url}/api/auth/callback/fake`)

    // callback: 302 на локальный next, cookie HttpOnly/SameSite=Lax/Max-Age из TTL (2 ч).
    assert.equal(flow.callback.status, 302, flow.callback.text)
    assert.equal(flow.callbackLocation, '/#/models?task=code')
    assert.ok(flow.cookie, 'callback должен выставить dequant_session')
    const setCookie = flow.callback.headers.get('set-cookie') ?? ''
    assert.match(setCookie, /^dequant_session=[A-Za-z0-9_-]{43};/)
    assert.match(setCookie, /Path=\//)
    assert.match(setCookie, /Max-Age=7200/)
    assert.match(setCookie, /HttpOnly/)
    assert.match(setCookie, /SameSite=Lax/)
    assert.equal(/;\s*Secure/.test(setCookie), false, 'по http без AUTH_SECURE_COOKIES флаг Secure не ставится')

    // Обмен кода: client_secret_post (в логе fake секрет скрыт), code_verifier, redirect_uri.
    const tokenRequest = handle.fake.requests.token.at(-1)
    assert.ok(tokenRequest)
    assert.equal(tokenRequest.grant_type, 'authorization_code')
    assert.equal(tokenRequest.client_id, handle.fake.clientId)
    assert.equal(tokenRequest.client_secret, '[redacted]')
    assert.equal(tokenRequest.redirect_uri, `${handle.server.url}/api/auth/callback/fake`)
    assert.ok((tokenRequest.code_verifier ?? '').length >= 43)
    assert.ok((tokenRequest.code ?? '').length >= 16)

    // /api/auth/me: 200 с пользователем; сессия привязана к (fake, sub).
    const me = await fetchMe(handle, flow.cookie)
    assert.equal(me.status, 200, me.text)
    assert.equal(me.body.user.name, 'Поток Пользователь')
    assert.equal(me.body.user.email, 'flow@example.com')
    assert.equal(me.body.user.emailVerified, true)
    assert.equal(me.body.user.avatarUrl, null)
    assert.match(me.body.user.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    const expiresAt = Date.parse(me.body.session.expiresAt)
    assert.ok(Math.abs(expiresAt - (Date.now() + 2 * 3600 * 1000)) < 120_000, 'TTL сессии должен браться из AUTH_SESSION_TTL_HOURS=2')
    assert.equal(me.text.includes(handle.fake.clientSecret), false)

    // В БД: пользователь + внешняя идентичность + только sha256-хэш токена.
    const repos = handle.repos()
    const identity = repos.users.findIdentity('fake', 'flow-user')
    assert.ok(identity)
    assert.equal(identity.userId, me.body.user.id)
    assert.equal(identity.email, 'flow@example.com')
    assert.equal(repos.users.getUser(me.body.user.id)?.displayName, 'Поток Пользователь')
    const tokenHash = hashSessionToken(flow.cookie as string)
    const sessionRow = handle.db().prepare('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash) as { user_id: string; expires_at: string } | undefined
    assert.ok(sessionRow, 'сессия должна храниться по sha256-хэшу токена')
    assert.equal(sessionRow.user_id, me.body.user.id)
    assert.equal(sessionRow.expires_at, me.body.session.expiresAt)
    assert.equal((handle.db().prepare('SELECT COUNT(*) AS total FROM sessions WHERE token_hash = ?').get(flow.cookie) as { total: number }).total, 0, 'сырой токен в БД не хранится')
    assert.equal((handle.db().prepare('SELECT COUNT(*) AS total FROM sessions WHERE token_hash = ?').get(flow.cookie?.slice(0, 20)) as { total: number }).total, 0)

    // logout: 204, сессия удалена, cookie очищена; старый cookie больше не работает.
    const logout = await api(handle.server.url, '/api/auth/logout', {
      method: 'POST',
      cookie: cookieHeader(SESSION_COOKIE, flow.cookie as string),
      headers: { Origin: handle.server.url },
    })
    assert.equal(logout.status, 204)
    const clearCookie = logout.headers.get('set-cookie') ?? ''
    assert.match(clearCookie, /dequant_session=;/)
    assert.match(clearCookie, /Max-Age=0/)
    assert.equal((handle.db().prepare('SELECT COUNT(*) AS total FROM sessions WHERE token_hash = ?').get(tokenHash) as { total: number }).total, 0)
    const afterLogout = await fetchMe(handle, flow.cookie)
    assert.equal(afterLogout.status, 401)
    assert.equal((afterLogout.body as unknown as ErrorBody).error.code, 'unauthenticated')
    // Недействительная cookie очищается ответом 401.
    assert.match(afterLogout.headers.get('set-cookie') ?? '', /Max-Age=0/)
  })

  test('state одноразовый, истекает и проверяется; ошибки провайдера → 400/502 без секретов', async () => {
    handle.fake.setIdentity({ sub: 'state-user', email: 'state@example.com', name: 'State User' })
    const usersBefore = handle.repos().users.countUsers()

    // Неизвестный провайдер.
    const unknownLogin = await api<ErrorBody>(handle.server.url, '/api/auth/login/nope')
    assert.equal(unknownLogin.status, 404)
    assert.equal(unknownLogin.body.error.code, 'provider_not_found')
    const unknownCallback = await api<ErrorBody>(handle.server.url, '/api/auth/callback/nope?state=x&code=y')
    assert.equal(unknownCallback.status, 404)
    assert.equal(unknownCallback.body.error.code, 'provider_not_found')

    // Подменённый state → 400, cookie не выдаётся, пользователь не создаётся.
    const tamperedFlow = await beginLogin(handle)
    const tampered = new URL(tamperedFlow.callbackLocation)
    tampered.searchParams.set('state', 'tampered-state')
    const tamperedCallback = await api<ErrorBody>(handle.server.url, tampered.pathname + tampered.search)
    assert.equal(tamperedCallback.status, 400)
    assert.equal(tamperedCallback.body.error.code, 'invalid_state')
    assert.equal(cookieValue(tamperedCallback.headers, SESSION_COOKIE), null)
    assert.equal(handle.repos().users.countUsers(), usersBefore)

    // Без state → 400.
    const noState = await api<ErrorBody>(handle.server.url, '/api/auth/callback/fake?code=whatever')
    assert.equal(noState.status, 400)
    assert.equal(noState.body.error.code, 'invalid_state')
    assert.equal(cookieValue(noState.headers, SESSION_COOKIE), null)

    // Просроченный state удаляется и отклоняется.
    const expiredFlow = await beginLogin(handle)
    const expiredState = new URL(expiredFlow.callbackLocation).searchParams.get('state') as string
    handle.db().prepare("UPDATE auth_states SET expires_at = '2000-01-01T00:00:00.000Z' WHERE state = ?").run(expiredState)
    const expiredCallback = await api<ErrorBody>(handle.server.url, expiredFlow.callbackPath)
    assert.equal(expiredCallback.status, 400)
    assert.equal(expiredCallback.body.error.code, 'invalid_state')
    assert.equal(cookieValue(expiredCallback.headers, SESSION_COOKIE), null)
    assert.equal((handle.db().prepare('SELECT COUNT(*) AS total FROM auth_states WHERE state = ?').get(expiredState) as { total: number }).total, 0)
    assert.equal(handle.repos().users.countUsers(), usersBefore)

    // Успешный вход; повторное использование того же state/code → 400, новая сессия не создаётся.
    const replayFlow = await beginLogin(handle)
    const firstCallback = await api<{ user?: unknown }>(handle.server.url, replayFlow.callbackPath)
    assert.equal(firstCallback.status, 302)
    const replayCookie = cookieValue(firstCallback.headers, SESSION_COOKIE)
    assert.ok(replayCookie)
    const replay = await api<ErrorBody>(handle.server.url, replayFlow.callbackPath)
    assert.equal(replay.status, 400)
    assert.equal(replay.body.error.code, 'invalid_state')
    assert.equal(cookieValue(replay.headers, SESSION_COOKIE), null)
    assert.equal((await fetchMe(handle, replayCookie)).status, 200, 'исходная сессия остаётся рабочей')
    assert.equal(handle.repos().users.countUsers(), usersBefore + 1)

    // Провайдер вернул error=access_denied → 400 authorization_failed.
    handle.fake.setAuthorizeError('access_denied')
    const deniedFlow = await beginLogin(handle)
    assert.match(deniedFlow.callbackLocation, /error=access_denied/)
    const denied = await api<ErrorBody>(handle.server.url, deniedFlow.callbackPath)
    assert.equal(denied.status, 400)
    assert.equal(denied.body.error.code, 'authorization_failed')
    assert.equal(cookieValue(denied.headers, SESSION_COOKIE), null)
    assert.equal(handle.repos().users.countUsers(), usersBefore + 1)

    // Ошибка token endpoint → 502 token_exchange_failed; секреты/детали не утекают.
    handle.fake.setTokenError('invalid_grant')
    try {
      const tokenErrorFlow = await beginLogin(handle)
      const tokenError = await api<ErrorBody>(handle.server.url, tokenErrorFlow.callbackPath)
      assert.equal(tokenError.status, 502)
      assert.equal(tokenError.body.error.code, 'token_exchange_failed')
      assert.equal(cookieValue(tokenError.headers, SESSION_COOKIE), null)
      assert.equal(tokenError.text.includes(handle.fake.clientSecret), false)
      assert.equal(/invalid_grant|client_secret|code_verifier/.test(tokenError.text), false)
      assert.equal(handle.repos().users.countUsers(), usersBefore + 1)
    } finally {
      handle.fake.setTokenError(null)
    }

    // Подменённый nonce в ID token → 502; сессия и пользователь не создаются.
    handle.fake.setNonceOverride('wrong-nonce')
    try {
      const nonceFlow = await beginLogin(handle)
      const nonceError = await api<ErrorBody>(handle.server.url, nonceFlow.callbackPath)
      assert.equal(nonceError.status, 502)
      assert.equal(nonceError.body.error.code, 'token_exchange_failed')
      assert.equal(cookieValue(nonceError.headers, SESSION_COOKIE), null)
      assert.equal(handle.repos().users.countUsers(), usersBefore + 1)
      assert.equal((await fetchMe(handle, null)).status, 401)
    } finally {
      handle.fake.setNonceOverride(null)
    }
  })

  test('next: только локальный путь; внешние редиректы отбрасываются', async () => {
    handle.fake.setIdentity({ sub: 'next-user', email: 'next@example.com', name: 'Next User' })

    // Юнит-проверки sanitizeNext.
    assert.equal(sanitizeNext('/#/models?task=code'), '/#/models?task=code')
    assert.equal(sanitizeNext('/learn/articles?x=1#top'), '/learn/articles?x=1#top')
    assert.equal(sanitizeNext('/'), '/')
    assert.equal(sanitizeNext(null), '/')
    assert.equal(sanitizeNext(''), '/')
    assert.equal(sanitizeNext('https://evil.example/'), '/')
    assert.equal(sanitizeNext('http://evil.example'), '/')
    assert.equal(sanitizeNext('//evil.example'), '/')
    assert.equal(sanitizeNext('/\\evil.example'), '/')
    assert.equal(sanitizeNext('javascript:alert(1)'), '/')
    assert.equal(sanitizeNext('evil.example/path'), '/')
    assert.equal(sanitizeNext('/ok\\bad'), '/')
    assert.equal(sanitizeNext('/bad\r\nLocation: https://evil.example'), '/')
    assert.equal(sanitizeNext(`/${'a'.repeat(600)}`), '/')

    // HTTP: внешний next и protocol-relative next → редирект на «/».
    for (const malicious of ['https://evil.example/', '//evil.example', 'javascript:alert(1)', '/\\evil.example']) {
      const flow = await completeLogin(handle, { next: malicious })
      assert.equal(flow.callback.status, 302, flow.callback.text)
      assert.equal(flow.callbackLocation, '/', `next=${malicious} должен быть отброшен`)
    }
    // Локальный путь сохраняется (включая hash-маршрут SPA).
    const local = await completeLogin(handle, { next: '/learn/articles/local-model-formats?from=models#top' })
    assert.equal(local.callbackLocation, '/learn/articles/local-model-formats?from=models#top')
    // Без next → «/».
    const fallback = await completeLogin(handle)
    assert.equal(fallback.callbackLocation, '/')
  })

  test('ротация сессии при входе, истечение сессии, Secure-cookie при https-настройке', async () => {
    const repos = handle.repos()

    // Ротация: старый токен удаляется, новый выдаётся; активна ровно одна сессия.
    handle.fake.setIdentity({ sub: 'rotate-user', email: 'rotate@example.com', name: 'Rotate User' })
    const first = await completeLogin(handle)
    assert.ok(first.cookie)
    const firstHash = hashSessionToken(first.cookie)
    const second = await completeLogin(handle, { cookie: first.cookie as string })
    assert.equal(second.callback.status, 302, second.callback.text)
    assert.ok(second.cookie)
    assert.notEqual(second.cookie, first.cookie)
    const secondHash = hashSessionToken(second.cookie)
    const rotateUser = repos.users.findIdentity('fake', 'rotate-user')
    assert.ok(rotateUser)
    assert.equal(repos.sessions.countSessions(rotateUser.userId), 1)
    assert.equal((await fetchMe(handle, first.cookie)).status, 401, 'старая сессия после ротации недействительна')
    assert.equal((await fetchMe(handle, second.cookie)).status, 200)
    assert.equal(repos.sessions.getSession(firstHash), null)
    assert.ok(repos.sessions.getSession(secondHash))
    assert.equal((repos.sessions.getSession(secondHash) as { userId: string }).userId, rotateUser.userId)

    // Истечение: сервер сам удаляет просроченную сессию и очищает cookie.
    handle.fake.setIdentity({ sub: 'expire-user', email: 'expire@example.com', name: 'Expire User' })
    const expiring = await completeLogin(handle)
    assert.ok(expiring.cookie)
    const expiringHash = hashSessionToken(expiring.cookie)
    const expiringUser = repos.users.findIdentity('fake', 'expire-user')
    assert.ok(expiringUser)
    handle.db().prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z' WHERE token_hash = ?").run(expiringHash)
    const expiredMe = await fetchMe(handle, expiring.cookie)
    assert.equal(expiredMe.status, 401)
    assert.equal((expiredMe.body as unknown as ErrorBody).error.code, 'unauthenticated')
    assert.match(expiredMe.headers.get('set-cookie') ?? '', /Max-Age=0/)
    assert.equal(repos.sessions.getSession(expiringHash), null)
    assert.equal(repos.sessions.countSessions(expiringUser.userId), 0)

    // Secure-cookie: при AUTH_SECURE_COOKIES=true (или https AUTH_BASE_URL) cookie получает Secure.
    handle.fake.setIdentity({ sub: 'secure-user', email: 'secure@example.com', name: 'Secure User' })
    handle.server.config.auth.secureCookies = true
    try {
      const secure = await completeLogin(handle)
      const secureCookie = secure.callback.headers.get('set-cookie') ?? ''
      assert.match(secureCookie, /;\s*Secure/)
      assert.match(secureCookie, /HttpOnly/)
      assert.match(secureCookie, /SameSite=Lax/)
      assert.equal((await fetchMe(handle, secure.cookie)).status, 200)
    } finally {
      handle.server.config.auth.secureCookies = false
    }
  })

  test('аккаунты не объединяются по email и в OIDC-потоке; claims нормализуются', async () => {
    const repos = handle.repos()
    const usersBefore = repos.users.countUsers()

    handle.fake.setIdentity({ sub: 'merge-a', email: 'shared@example.com', emailVerified: true, name: 'Мердж A' })
    const flowA = await completeLogin(handle)
    assert.ok(flowA.cookie)
    const meA = await fetchMe(handle, flowA.cookie)
    assert.equal(meA.status, 200)

    handle.fake.setIdentity({ sub: 'merge-b', email: 'shared@example.com', emailVerified: true, name: 'Мердж B' })
    const flowB = await completeLogin(handle)
    assert.ok(flowB.cookie)
    const meB = await fetchMe(handle, flowB.cookie)
    assert.equal(meB.status, 200)

    assert.notEqual(meA.body.user.id, meB.body.user.id, 'один email при разных (provider, subject) — разные пользователи')
    assert.equal(meA.body.user.email, 'shared@example.com')
    assert.equal(meB.body.user.email, 'shared@example.com')
    assert.equal(repos.users.countUsers(), usersBefore + 2)
    assert.equal(repos.users.getUserByEmail('shared@example.com').length, 2)
    assert.equal(repos.users.findIdentity('fake', 'merge-a')?.userId, meA.body.user.id)
    assert.equal(repos.users.findIdentity('fake', 'merge-b')?.userId, meB.body.user.id)

    // Повторный вход — в свой аккаунт, без новых пользователей.
    handle.fake.setIdentity({ sub: 'merge-a', email: 'shared@example.com', emailVerified: true, name: 'Мердж A' })
    const againA = await completeLogin(handle)
    assert.equal((await fetchMe(handle, againA.cookie)).body.user.id, meA.body.user.id)
    handle.fake.setIdentity({ sub: 'merge-b', email: 'shared@example.com', emailVerified: true, name: 'Мердж B' })
    const againB = await completeLogin(handle)
    assert.equal((await fetchMe(handle, againB.cookie)).body.user.id, meB.body.user.id)
    assert.equal(repos.users.countUsers(), usersBefore + 2)

    // Небезопасный avatar URL от провайдера отбрасывается; https — сохраняется.
    handle.fake.setIdentity({ sub: 'avatar-bad', email: 'avatar-bad@example.com', name: 'Bad Avatar', picture: 'javascript:alert(1)' })
    const badAvatar = await completeLogin(handle)
    assert.equal((await fetchMe(handle, badAvatar.cookie)).body.user.avatarUrl, null)
    handle.fake.setIdentity({ sub: 'avatar-good', email: 'avatar-good@example.com', name: 'Good Avatar', picture: 'https://cdn.example.com/avatar.png' })
    const goodAvatar = await completeLogin(handle)
    assert.equal((await fetchMe(handle, goodAvatar.cookie)).body.user.avatarUrl, 'https://cdn.example.com/avatar.png')

    // Отсутствие name → fallback из email; отсутствие email допустимо.
    handle.fake.setIdentity({ sub: 'no-name', email: 'noname@example.com', name: null, preferredUsername: null })
    const noName = await completeLogin(handle)
    assert.equal((await fetchMe(handle, noName.cookie)).body.user.name, 'noname')
    handle.fake.setIdentity({ sub: 'no-email', email: null, name: 'Без Почты', emailVerified: false })
    const noEmail = await completeLogin(handle)
    const noEmailMe = await fetchMe(handle, noEmail.cookie)
    assert.equal(noEmailMe.body.user.email, null)
    assert.equal(noEmailMe.body.user.emailVerified, false)
    assert.equal(noEmailMe.body.user.name, 'Без Почты')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 7. Изоляция двух пользователей, права и CSRF
// ─────────────────────────────────────────────────────────────────────────────

describe('Изоляция двух пользователей и права /api/me/*', () => {
  let handle: AuthServerHandle
  let cookieA: string
  let cookieB: string
  let userIdA: string
  let userIdB: string

  before(async () => {
    handle = await startAuthServer()
    handle.fake.setIdentity({ sub: 'iso-a', email: 'a@example.com', emailVerified: true, name: 'Пользователь A' })
    const flowA = await completeLogin(handle)
    assert.ok(flowA.cookie)
    cookieA = flowA.cookie
    const meA = await fetchMe(handle, cookieA)
    assert.equal(meA.status, 200)
    userIdA = meA.body.user.id
    handle.fake.setIdentity({ sub: 'iso-b', email: 'b@example.com', emailVerified: true, name: 'Пользователь B' })
    const flowB = await completeLogin(handle)
    assert.ok(flowB.cookie)
    cookieB = flowB.cookie
    const meB = await fetchMe(handle, cookieB)
    assert.equal(meB.status, 200)
    userIdB = meB.body.user.id
    assert.notEqual(userIdA, userIdB)
  })

  after(async () => {
    await handle.close()
  })

  test('A и B не видят и не меняют избранное и профили друг друга; чужие id → 404', async () => {
    const base = handle.server.url
    const get = <T>(cookie: string, path: string) => api<T>(base, path, { cookie: cookieHeader(SESSION_COOKIE, cookie) })

    // A сохраняет избранное, пытаясь подсунуть user_id B; B — своё.
    const putA = await api<FavoritesBody>(base, '/api/me/favorites', {
      ...authed(handle, cookieA, 'PUT'),
      body: { modelIds: ['editorial:openai-astra', 'online:moonshotai/kimi-k3.1-pro'], user_id: userIdB, userId: userIdB },
    })
    assert.equal(putA.status, 200, putA.text)
    assert.deepEqual(putA.body, { modelIds: ['editorial:openai-astra', 'online:moonshotai/kimi-k3.1-pro'], count: 2 })
    const putB = await api<FavoritesBody>(base, '/api/me/favorites', {
      ...authed(handle, cookieB, 'PUT'),
      body: { modelIds: ['editorial:google-neon'], user_id: userIdA, userId: userIdA },
    })
    assert.equal(putB.status, 200, putB.text)
    assert.throws(() => assert.deepEqual(putB.body.modelIds, putA.body.modelIds))

    const favA = await get<FavoritesBody>(cookieA, '/api/me/favorites')
    const favB = await get<FavoritesBody>(cookieB, '/api/me/favorites')
    assert.deepEqual(favA.body, { modelIds: ['editorial:openai-astra', 'online:moonshotai/kimi-k3.1-pro'], count: 2 })
    assert.deepEqual(favB.body, { modelIds: ['editorial:google-neon'], count: 1 })
    assert.equal(favA.body.modelIds.includes('editorial:google-neon'), false)
    assert.equal(favB.body.modelIds.includes('editorial:openai-astra'), false)
    // query-параметр user_id игнорируется: возвращается только своё избранное.
    const spoofQuery = await get<FavoritesBody>(cookieA, `/api/me/favorites?user_id=${encodeURIComponent(userIdB)}&userId=${encodeURIComponent(userIdB)}`)
    assert.deepEqual(spoofQuery.body.modelIds, favA.body.modelIds)
    const spoofQueryB = await get<FavoritesBody>(cookieB, `/api/me/favorites?user_id=${encodeURIComponent(userIdA)}`)
    assert.deepEqual(spoofQueryB.body.modelIds, favB.body.modelIds)

    // A создаёт профиль оборудования с подсунутым user_id B — владелец всё равно A.
    const created = await api<ProfileResponse>(base, '/api/me/hardware-profiles', {
      ...authed(handle, cookieA, 'POST'),
      body: { name: 'ПК A', data: { os: 'windows', vramGb: 12, ramGb: 32 }, user_id: userIdB },
    })
    assert.equal(created.status, 201, created.text)
    const profileA = created.body.profile
    assert.equal(profileA.name, 'ПК A')
    assert.deepEqual(profileA.data, { os: 'windows', vramGb: 12, ramGb: 32 })
    assert.equal('userId' in profileA, false)
    const ownerRow = handle.db().prepare('SELECT user_id FROM hardware_profiles WHERE id = ?').get(profileA.id) as { user_id: string } | undefined
    assert.equal(ownerRow?.user_id, userIdA, 'user_id профиля берётся только из сессии')

    const profilesA = await get<ProfilesBody>(cookieA, '/api/me/hardware-profiles')
    const profilesB = await get<ProfilesBody>(cookieB, '/api/me/hardware-profiles')
    assert.deepEqual(profilesA.body.profiles.map(profile => profile.id), [profileA.id])
    assert.deepEqual(profilesB.body.profiles, [])
    // query-параметр user_id не даёт доступа к чужому списку.
    const spoofProfiles = await get<ProfilesBody>(cookieB, `/api/me/hardware-profiles?user_id=${encodeURIComponent(userIdA)}`)
    assert.deepEqual(spoofProfiles.body.profiles, [])

    // B не может изменить/удалить профиль A: 404, данные A не меняются.
    const bPut = await api<ErrorBody>(base, `/api/me/hardware-profiles/${profileA.id}`, {
      ...authed(handle, cookieB, 'PUT'),
      body: { name: 'взлом', data: { hacked: true } },
    })
    assert.equal(bPut.status, 404)
    assert.equal(bPut.body.error.code, 'not_found')
    const bDelete = await api<ErrorBody>(base, `/api/me/hardware-profiles/${profileA.id}`, authed(handle, cookieB, 'DELETE'))
    assert.equal(bDelete.status, 404)
    assert.equal(bDelete.body.error.code, 'not_found')
    const afterAttack = await get<ProfilesBody>(cookieA, '/api/me/hardware-profiles')
    assert.equal(afterAttack.body.profiles.length, 1)
    assert.equal(afterAttack.body.profiles[0].name, 'ПК A')
    assert.deepEqual(afterAttack.body.profiles[0].data, { os: 'windows', vramGb: 12, ramGb: 32 })
    assert.equal((await get<ProfilesBody>(cookieB, '/api/me/hardware-profiles')).body.profiles.length, 0)

    // A обновляет свой профиль, подсунув user_id B: профиль остаётся у A, B его не видит.
    const aPut = await api<ProfileResponse>(base, `/api/me/hardware-profiles/${profileA.id}`, {
      ...authed(handle, cookieA, 'PUT'),
      body: { name: 'ПК A (обновлён)', data: { vramGb: 16 }, user_id: userIdB },
    })
    assert.equal(aPut.status, 200, aPut.text)
    assert.equal(aPut.body.profile.name, 'ПК A (обновлён)')
    assert.deepEqual(aPut.body.profile.data, { vramGb: 16 })
    assert.equal((handle.db().prepare('SELECT user_id FROM hardware_profiles WHERE id = ?').get(profileA.id) as { user_id: string }).user_id, userIdA)
    assert.deepEqual((await get<ProfilesBody>(cookieB, '/api/me/hardware-profiles')).body.profiles, [])

    // A создаёт второй профиль и удаляет его сам; B не может удалить профиль A.
    const second = await api<ProfileResponse>(base, '/api/me/hardware-profiles', {
      ...authed(handle, cookieA, 'POST'),
      body: { name: 'Ноутбук A', data: { vramGb: 8 } },
    })
    assert.equal(second.status, 201)
    const ownDelete = await api(base, `/api/me/hardware-profiles/${second.body.profile.id}`, authed(handle, cookieA, 'DELETE'))
    assert.equal(ownDelete.status, 204)
    assert.deepEqual((await get<ProfilesBody>(cookieA, '/api/me/hardware-profiles')).body.profiles.map(profile => profile.id), [profileA.id])
    assert.equal((await api<ErrorBody>(base, `/api/me/hardware-profiles/${profileA.id}`, authed(handle, cookieB, 'DELETE'))).status, 404)
    assert.equal((await get<ProfilesBody>(cookieA, '/api/me/hardware-profiles')).body.profiles.length, 1)
  })

  test('без сессии — 401; подмена user_id/чужой id игнорируются; query-параметры не дают доступа', async () => {
    const base = handle.server.url
    const anonRequests: { path: string; init: ApiInit }[] = [
      { path: '/api/auth/me', init: {} },
      { path: '/api/me/favorites', init: {} },
      { path: '/api/me/favorites', init: { method: 'PUT', body: { modelIds: ['editorial:openai-astra'] }, headers: { Origin: base } } },
      { path: '/api/me/favorites', init: { method: 'POST', body: { modelId: 'editorial:openai-astra' }, headers: { Origin: base } } },
      { path: `/api/me/favorites/${encodeURIComponent('editorial:openai-astra')}`, init: { method: 'DELETE', headers: { Origin: base } } },
      { path: '/api/me/hardware-profiles', init: {} },
      { path: '/api/me/hardware-profiles', init: { method: 'POST', body: { name: 'Аноним', data: { x: 1 } }, headers: { Origin: base } } },
      { path: '/api/me/hardware-profiles/00000000-0000-4000-8000-000000000000', init: { method: 'PUT', body: { name: 'x' }, headers: { Origin: base } } },
      { path: '/api/me/hardware-profiles/00000000-0000-4000-8000-000000000000', init: { method: 'DELETE', headers: { Origin: base } } },
    ]
    for (const request of anonRequests) {
      const response = await api<ErrorBody>(base, request.path, request.init)
      assert.equal(response.status, 401, `${request.init.method ?? 'GET'} ${request.path}`)
      assert.equal(response.body.error.code, 'unauthenticated')
    }
    // Неизвестный токен (правильный формат, но нет в БД) → 401 и очистка cookie.
    const bogus = 'A'.repeat(43)
    const bogusMe = await fetchMe(handle, bogus)
    assert.equal(bogusMe.status, 401)
    assert.match(bogusMe.headers.get('set-cookie') ?? '', /Max-Age=0/)
    const bogusFav = await api<ErrorBody>(base, '/api/me/favorites', { cookie: cookieHeader(SESSION_COOKIE, bogus) })
    assert.equal(bogusFav.status, 401)
    // Невалидный по формату токен тоже не принимается.
    const shortToken = await api<ErrorBody>(base, '/api/me/favorites', { cookie: `${SESSION_COOKIE}=short` })
    assert.equal(shortToken.status, 401)

    // Подмена user_id в теле при создании профиля/избранного не меняет владельца.
    const spoofProfile = await api<ProfileResponse>(base, '/api/me/hardware-profiles', {
      ...authed(handle, cookieA, 'POST'),
      body: { name: 'Спуф', data: { x: 1 }, user_id: userIdB },
    })
    assert.equal(spoofProfile.status, 201)
    const spoofOwner = handle.db().prepare('SELECT user_id FROM hardware_profiles WHERE id = ?').get(spoofProfile.body.profile.id) as { user_id: string }
    assert.equal(spoofOwner.user_id, userIdA)
    assert.equal((handle.db().prepare("SELECT COUNT(*) AS total FROM hardware_profiles WHERE user_id = ? AND name = 'Спуф'").get(userIdB) as { total: number }).total, 0)
    const bProfilesAfterSpoof = await api<ProfilesBody>(base, '/api/me/hardware-profiles', { cookie: cookieHeader(SESSION_COOKIE, cookieB) })
    assert.equal(bProfilesAfterSpoof.body.profiles.some(profile => profile.name === 'Спуф'), false)
    await api(base, `/api/me/hardware-profiles/${spoofProfile.body.profile.id}`, authed(handle, cookieA, 'DELETE'))

    const spoofFavorite = await api<FavoritesBody>(base, '/api/me/favorites', {
      ...authed(handle, cookieA, 'POST'),
      body: { modelId: 'editorial:deepseek-v41', user_id: userIdB },
    })
    assert.equal(spoofFavorite.status, 200)
    assert.ok(spoofFavorite.body.modelIds.includes('editorial:deepseek-v41'))
    const bFavorites = await api<FavoritesBody>(base, '/api/me/favorites', { cookie: cookieHeader(SESSION_COOKIE, cookieB) })
    assert.equal(bFavorites.body.modelIds.includes('editorial:deepseek-v41'), false)
    // Чужой профиль нельзя получить по id (отдельного GET /:id нет — только список владельца).
    const ownProfiles = await api<ProfilesBody>(base, '/api/me/hardware-profiles', { cookie: cookieHeader(SESSION_COOKIE, cookieA) })
    assert.equal(ownProfiles.body.profiles.some(profile => profile.name === 'ПК A (обновлён)'), true)
    const bTryRead = await api<ProfilesBody>(base, '/api/me/hardware-profiles', { cookie: cookieHeader(SESSION_COOKIE, cookieB) })
    assert.equal(bTryRead.body.profiles.some(profile => profile.name === 'ПК A (обновлён)'), false)
  })

  test('валидация избранного: ≤500, только существующие модели, неизвестные id → 400', async () => {
    const base = handle.server.url
    const reset = await api<FavoritesBody>(base, '/api/me/favorites', {
      ...authed(handle, cookieA, 'PUT'),
      body: { modelIds: ['editorial:openai-astra'] },
    })
    assert.equal(reset.status, 200)

    const notArray = await api<ErrorBody>(base, '/api/me/favorites', { ...authed(handle, cookieA, 'PUT'), body: { modelIds: 'editorial:openai-astra' } })
    assert.equal(notArray.status, 400)
    assert.equal(notArray.body.error.code, 'invalid_model_ids')
    const badItem = await api<ErrorBody>(base, '/api/me/favorites', { ...authed(handle, cookieA, 'PUT'), body: { modelIds: ['editorial:openai-astra', 42] } })
    assert.equal(badItem.status, 400)
    assert.equal(badItem.body.error.code, 'invalid_model_ids')

    const unknown = await api<ErrorBody>(base, '/api/me/favorites', {
      ...authed(handle, cookieA, 'PUT'),
      body: { modelIds: ['editorial:openai-astra', 'online:no-such/model', 'editorial:nope'] },
    })
    assert.equal(unknown.status, 400)
    assert.equal(unknown.body.error.code, 'unknown_model_ids')
    assert.deepEqual(unknown.body.error.unknownModelIds, ['online:no-such/model', 'editorial:nope'])
    assert.equal(unknown.body.error.unknownCount, 2)
    // Список не изменился после отклонённого PUT.
    assert.deepEqual((await api<FavoritesBody>(base, '/api/me/favorites', { cookie: cookieHeader(SESSION_COOKIE, cookieA) })).body.modelIds, ['editorial:openai-astra'])

    const tooMany = await api<ErrorBody>(base, '/api/me/favorites', {
      ...authed(handle, cookieA, 'PUT'),
      body: { modelIds: Array.from({ length: 501 }, (_, index) => `editorial:m${index}`) },
    })
    assert.equal(tooMany.status, 400)
    assert.equal(tooMany.body.error.code, 'too_many_favorites')
    // 500 — допустимая граница (проверяем, что ограничение именно 500, а не меньше; id неизвестны → 400 unknown).
    const boundary = await api<ErrorBody>(base, '/api/me/favorites', {
      ...authed(handle, cookieA, 'PUT'),
      body: { modelIds: Array.from({ length: 500 }, (_, index) => `editorial:m${index}`) },
    })
    assert.equal(boundary.body.error.code, 'unknown_model_ids')

    // Дубликаты схлопываются, порядок сохраняется.
    const dedupe = await api<FavoritesBody>(base, '/api/me/favorites', {
      ...authed(handle, cookieA, 'PUT'),
      body: { modelIds: ['online:moonshotai/kimi-k3.1-pro', 'editorial:openai-astra', 'online:moonshotai/kimi-k3.1-pro'] },
    })
    assert.equal(dedupe.status, 200)
    assert.deepEqual(dedupe.body, { modelIds: ['online:moonshotai/kimi-k3.1-pro', 'editorial:openai-astra'], count: 2 })

    // POST/DELETE одной модели (uid с «/» передаётся URL-кодированным).
    const added = await api<FavoritesBody>(base, '/api/me/favorites', {
      ...authed(handle, cookieA, 'POST'),
      body: { modelId: 'editorial:deepseek-v41' },
    })
    assert.equal(added.status, 200)
    assert.deepEqual(added.body.modelIds, ['online:moonshotai/kimi-k3.1-pro', 'editorial:openai-astra', 'editorial:deepseek-v41'])
    const addedAgain = await api<FavoritesBody>(base, '/api/me/favorites', { ...authed(handle, cookieA, 'POST'), body: { modelId: 'editorial:deepseek-v41' } })
    assert.equal(addedAgain.body.count, 3)
    const postMissing = await api<ErrorBody>(base, '/api/me/favorites', { ...authed(handle, cookieA, 'POST'), body: {} })
    assert.equal(postMissing.status, 400)
    assert.equal(postMissing.body.error.code, 'invalid_model_id')
    const postUnknown = await api<ErrorBody>(base, '/api/me/favorites', { ...authed(handle, cookieA, 'POST'), body: { modelId: 'online:nope/nope' } })
    assert.equal(postUnknown.status, 400)
    assert.equal(postUnknown.body.error.code, 'unknown_model_ids')

    const removed = await api<FavoritesBody>(base, `/api/me/favorites/${encodeURIComponent('online:moonshotai/kimi-k3.1-pro')}`, authed(handle, cookieA, 'DELETE'))
    assert.equal(removed.status, 200)
    assert.deepEqual(removed.body.modelIds, ['editorial:openai-astra', 'editorial:deepseek-v41'])
    const removedAgain = await api<FavoritesBody>(base, `/api/me/favorites/${encodeURIComponent('online:moonshotai/kimi-k3.1-pro')}`, authed(handle, cookieA, 'DELETE'))
    assert.equal(removedAgain.status, 200)
    assert.deepEqual(removedAgain.body.modelIds, ['editorial:openai-astra', 'editorial:deepseek-v41'])
    const removeUnknown = await api<ErrorBody>(base, `/api/me/favorites/${encodeURIComponent('online:nope/nope')}`, authed(handle, cookieA, 'DELETE'))
    assert.equal(removeUnknown.status, 400)
    assert.equal(removeUnknown.body.error.code, 'unknown_model_ids')
    assert.deepEqual(removeUnknown.body.error.unknownModelIds, ['online:nope/nope'])
  })

  test('валидация профилей оборудования: имя, data JSON ≤16 КБ, лимит 20, пустой PUT', async () => {
    const base = handle.server.url
    const get = <T>(path: string) => api<T>(base, path, { cookie: cookieHeader(SESSION_COOKIE, cookieA) })
    // Чистим профили A, чтобы проверять лимит с нуля.
    for (const profile of (await get<ProfilesBody>('/api/me/hardware-profiles')).body.profiles) {
      const removed = await api(base, `/api/me/hardware-profiles/${profile.id}`, authed(handle, cookieA, 'DELETE'))
      assert.equal(removed.status, 204)
    }
    assert.deepEqual((await get<ProfilesBody>('/api/me/hardware-profiles')).body.profiles, [])

    const emptyName = await api<ErrorBody>(base, '/api/me/hardware-profiles', { ...authed(handle, cookieA, 'POST'), body: { name: '   ', data: {} } })
    assert.equal(emptyName.status, 400)
    assert.equal(emptyName.body.error.code, 'invalid_profile_name')
    const longName = await api<ErrorBody>(base, '/api/me/hardware-profiles', { ...authed(handle, cookieA, 'POST'), body: { name: 'x'.repeat(81), data: {} } })
    assert.equal(longName.status, 400)
    assert.equal(longName.body.error.code, 'invalid_profile_name')
    const missingName = await api<ErrorBody>(base, '/api/me/hardware-profiles', { ...authed(handle, cookieA, 'POST'), body: { data: {} } })
    assert.equal(missingName.status, 400)
    assert.equal(missingName.body.error.code, 'invalid_profile_name')
    for (const badData of [undefined, null, 'строка', 42, ['a'], true]) {
      const response = await api<ErrorBody>(base, '/api/me/hardware-profiles', { ...authed(handle, cookieA, 'POST'), body: { name: 'Плохие данные', data: badData } })
      assert.equal(response.status, 400, `data=${JSON.stringify(badData)}`)
      assert.equal(response.body.error.code, 'invalid_profile_data')
    }
    const huge = await api<ErrorBody>(base, '/api/me/hardware-profiles', {
      ...authed(handle, cookieA, 'POST'),
      body: { name: 'Огромный профиль', data: { blob: 'x'.repeat(17_000) } },
    })
    assert.equal(huge.status, 413)
    assert.equal(huge.body.error.code, 'profile_data_too_large')
    // Ни один отклонённый запрос не создал профиль.
    assert.deepEqual((await get<ProfilesBody>('/api/me/hardware-profiles')).body.profiles, [])

    // Валидный профиль, частичные обновления, пустой PUT.
    const created = await api<ProfileResponse>(base, '/api/me/hardware-profiles', {
      ...authed(handle, cookieA, 'POST'),
      body: { name: 'Рабочая станция', data: { os: 'windows', vramGb: 24, ramGb: 64, storage: 'nvme' } },
    })
    assert.equal(created.status, 201)
    const id = created.body.profile.id
    assert.equal(created.body.profile.name, 'Рабочая станция')
    const emptyUpdate = await api<ErrorBody>(base, `/api/me/hardware-profiles/${id}`, { ...authed(handle, cookieA, 'PUT'), body: {} })
    assert.equal(emptyUpdate.status, 400)
    assert.equal(emptyUpdate.body.error.code, 'empty_update')
    const badName = await api<ErrorBody>(base, `/api/me/hardware-profiles/${id}`, { ...authed(handle, cookieA, 'PUT'), body: { name: '' } })
    assert.equal(badName.status, 400)
    assert.equal(badName.body.error.code, 'invalid_profile_name')
    const badData = await api<ErrorBody>(base, `/api/me/hardware-profiles/${id}`, { ...authed(handle, cookieA, 'PUT'), body: { data: [] } })
    assert.equal(badData.status, 400)
    assert.equal(badData.body.error.code, 'invalid_profile_data')
    const partialName = await api<ProfileResponse>(base, `/api/me/hardware-profiles/${id}`, { ...authed(handle, cookieA, 'PUT'), body: { name: 'Рабочая станция 2' } })
    assert.equal(partialName.status, 200)
    assert.equal(partialName.body.profile.name, 'Рабочая станция 2')
    assert.deepEqual(partialName.body.profile.data, { os: 'windows', vramGb: 24, ramGb: 64, storage: 'nvme' }, 'частичный PUT не затирает data')
    const partialData = await api<ProfileResponse>(base, `/api/me/hardware-profiles/${id}`, { ...authed(handle, cookieA, 'PUT'), body: { data: { vramGb: 48 } } })
    assert.equal(partialData.status, 200)
    assert.equal(partialData.body.profile.name, 'Рабочая станция 2', 'частичный PUT не затирает name')
    assert.deepEqual(partialData.body.profile.data, { vramGb: 48 })
    const deleted = await api(base, `/api/me/hardware-profiles/${id}`, authed(handle, cookieA, 'DELETE'))
    assert.equal(deleted.status, 204)
    const deletedAgain = await api<ErrorBody>(base, `/api/me/hardware-profiles/${id}`, authed(handle, cookieA, 'DELETE'))
    assert.equal(deletedAgain.status, 404)
    assert.equal(deletedAgain.body.error.code, 'not_found')

    // Лимит: 20 профилей можно, 21-й → 409.
    const createdIds: string[] = []
    for (let index = 0; index < 20; index += 1) {
      const response = await api<ProfileResponse>(base, '/api/me/hardware-profiles', {
        ...authed(handle, cookieA, 'POST'),
        body: { name: `Профиль ${index + 1}`, data: { vramGb: index } },
      })
      assert.equal(response.status, 201, `профиль ${index + 1}: ${response.text}`)
      createdIds.push(response.body.profile.id)
    }
    const overLimit = await api<ErrorBody>(base, '/api/me/hardware-profiles', {
      ...authed(handle, cookieA, 'POST'),
      body: { name: 'Профиль 21', data: {} },
    })
    assert.equal(overLimit.status, 409)
    assert.equal(overLimit.body.error.code, 'profile_limit')
    assert.equal((await get<ProfilesBody>('/api/me/hardware-profiles')).body.profiles.length, 20)
    // Уборка: удаляем все профили A.
    for (const profileId of createdIds) {
      assert.equal((await api(base, `/api/me/hardware-profiles/${profileId}`, authed(handle, cookieA, 'DELETE'))).status, 204)
    }
    assert.deepEqual((await get<ProfilesBody>('/api/me/hardware-profiles')).body.profiles, [])
  })

  test('CSRF/Origin и Content-Type для мутаций; logout защищён Origin', async () => {
    const base = handle.server.url
    const cookie = cookieHeader(SESSION_COOKIE, cookieA)
    const getFav = async () => (await api<FavoritesBody>(base, '/api/me/favorites', { cookie })).body.modelIds
    await api(base, '/api/me/favorites', { ...authed(handle, cookieA, 'PUT'), body: { modelIds: ['editorial:openai-astra'] } })
    assert.deepEqual(await getFav(), ['editorial:openai-astra'])

    // Чужой Origin → 403, данные не меняются.
    const evil = await api<ErrorBody>(base, '/api/me/favorites', {
      ...authed(handle, cookieA, 'PUT', 'https://evil.example'),
      body: { modelIds: ['editorial:google-neon'] },
    })
    assert.equal(evil.status, 403)
    assert.equal(evil.body.error.code, 'origin_mismatch')
    assert.deepEqual(await getFav(), ['editorial:openai-astra'])
    // Origin: null (sandboxed iframe / file://) → 403.
    const nullOrigin = await api<ErrorBody>(base, '/api/me/favorites', {
      ...authed(handle, cookieA, 'PUT', 'null'),
      body: { modelIds: ['editorial:google-neon'] },
    })
    assert.equal(nullOrigin.status, 403)
    assert.equal(nullOrigin.body.error.code, 'origin_mismatch')

    // Sec-Fetch-Site: cross-site (без Origin) → 403; same-origin → разрешено.
    const crossSite = await api<ErrorBody>(base, '/api/me/favorites', {
      method: 'PUT',
      cookie,
      headers: { 'Sec-Fetch-Site': 'cross-site', 'Content-Type': 'application/json' },
      body: { modelIds: ['editorial:google-neon'] },
    })
    assert.equal(crossSite.status, 403)
    assert.equal(crossSite.body.error.code, 'cross_site_request')
    assert.deepEqual(await getFav(), ['editorial:openai-astra'])
    const sameSite = await api<FavoritesBody>(base, '/api/me/favorites', {
      method: 'PUT',
      cookie,
      headers: { 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' },
      body: { modelIds: ['editorial:openai-astra'] },
    })
    assert.equal(sameSite.status, 200)

    // Origin, совпадающий с AUTH_BASE_URL (а не с Host запроса), разрешён.
    const originalBaseUrl = handle.server.config.auth.baseUrl
    handle.server.config.auth.baseUrl = 'http://localhost:3030'
    try {
      const byBase = await api<FavoritesBody>(base, '/api/me/favorites', {
        ...authed(handle, cookieA, 'PUT', 'http://localhost:3030'),
        body: { modelIds: ['editorial:openai-astra'] },
      })
      assert.equal(byBase.status, 200, byBase.text)
      const wrongPort = await api<ErrorBody>(base, '/api/me/favorites', {
        ...authed(handle, cookieA, 'PUT', 'http://localhost:3031'),
        body: { modelIds: ['editorial:openai-astra'] },
      })
      assert.equal(wrongPort.status, 403)
    } finally {
      handle.server.config.auth.baseUrl = originalBaseUrl
    }

    // За прокси: Origin совпадает с X-Forwarded-Host + X-Forwarded-Proto.
    const proxied = await api<FavoritesBody>(base, '/api/me/favorites', {
      method: 'PUT',
      cookie,
      headers: { Origin: 'https://dequant.example', 'X-Forwarded-Host': 'dequant.example', 'X-Forwarded-Proto': 'https', 'Content-Type': 'application/json' },
      body: { modelIds: ['editorial:openai-astra'] },
    })
    assert.equal(proxied.status, 200, proxied.text)

    // Не-браузерный клиент без Origin и Sec-Fetch-Site (curl/тесты) допускается, но тело только JSON.
    const noOrigin = await api<FavoritesBody>(base, '/api/me/favorites', {
      ...authed(handle, cookieA, 'PUT', null),
      body: { modelIds: ['editorial:deepseek-v41'] },
    })
    assert.equal(noOrigin.status, 200)
    assert.deepEqual(noOrigin.body.modelIds, ['editorial:deepseek-v41'])

    // Форма (application/x-www-form-urlencoded) отклоняется даже с валидным Origin — защита от form-CSRF.
    const form = await api<ErrorBody>(base, '/api/me/favorites', {
      method: 'PUT',
      cookie,
      headers: { Origin: base, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'modelIds=editorial:google-neon',
    })
    assert.equal(form.status, 415)
    assert.equal(form.body.error.code, 'unsupported_media_type')
    assert.deepEqual(await getFav(), ['editorial:deepseek-v41'])

    // Остальные мутации тоже проверяют Origin.
    const badProfilePost = await api<ErrorBody>(base, '/api/me/hardware-profiles', {
      ...authed(handle, cookieA, 'POST', 'https://evil.example'),
      body: { name: 'CSRF', data: {} },
    })
    assert.equal(badProfilePost.status, 403)
    const badFavPost = await api<ErrorBody>(base, '/api/me/favorites', {
      ...authed(handle, cookieA, 'POST', 'https://evil.example'),
      body: { modelId: 'editorial:google-neon' },
    })
    assert.equal(badFavPost.status, 403)
    const badFavDelete = await api<ErrorBody>(base, `/api/me/favorites/${encodeURIComponent('editorial:deepseek-v41')}`, authed(handle, cookieA, 'DELETE', 'https://evil.example'))
    assert.equal(badFavDelete.status, 403)
    assert.deepEqual(await getFav(), ['editorial:deepseek-v41'])
    const badProfilePut = await api<ErrorBody>(base, '/api/me/hardware-profiles/00000000-0000-4000-8000-000000000000', {
      ...authed(handle, cookieA, 'PUT', 'https://evil.example'),
      body: { name: 'CSRF' },
    })
    assert.equal(badProfilePut.status, 403)
    const badProfileDelete = await api<ErrorBody>(base, '/api/me/hardware-profiles/00000000-0000-4000-8000-000000000000', authed(handle, cookieA, 'DELETE', 'https://evil.example'))
    assert.equal(badProfileDelete.status, 403)

    // Logout: cross-origin → 403, сессия жива; корректный Origin → 204, сессия удалена.
    handle.fake.setIdentity({ sub: 'csrf-user', email: 'csrf@example.com', name: 'CSRF User' })
    const victim = await completeLogin(handle)
    assert.ok(victim.cookie)
    const victimCookie = cookieHeader(SESSION_COOKIE, victim.cookie)
    const evilLogout = await api<ErrorBody>(base, '/api/auth/logout', { method: 'POST', cookie: victimCookie, headers: { Origin: 'https://evil.example' } })
    assert.equal(evilLogout.status, 403)
    assert.equal(evilLogout.body.error.code, 'origin_mismatch')
    assert.equal((await fetchMe(handle, victim.cookie)).status, 200, 'CSRF-logout не должен завершать сессию')
    const nullLogout = await api<ErrorBody>(base, '/api/auth/logout', { method: 'POST', cookie: victimCookie, headers: { Origin: 'null' } })
    assert.equal(nullLogout.status, 403)
    const crossLogout = await api<ErrorBody>(base, '/api/auth/logout', { method: 'POST', cookie: victimCookie, headers: { 'Sec-Fetch-Site': 'cross-site' } })
    assert.equal(crossLogout.status, 403)
    assert.equal((await fetchMe(handle, victim.cookie)).status, 200)
    const goodLogout = await api(base, '/api/auth/logout', { method: 'POST', cookie: victimCookie, headers: { Origin: base } })
    assert.equal(goodLogout.status, 204)
    assert.match(goodLogout.headers.get('set-cookie') ?? '', /Max-Age=0/)
    assert.equal((await fetchMe(handle, victim.cookie)).status, 401)
  })
})

test('fake OIDC CLI отказывается запускаться при NODE_ENV=production', () => {
  const result = runScript(FAKE_OIDC_SCRIPT, [], { NODE_ENV: 'production' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /отказ/)
  assert.match(result.stderr, /production/)
})
