import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import type { ServerEnv } from '../config.ts'

/**
 * Слой SQLite для dequantLabs (§7): открытие БД, версионированные миграции,
 * защита от автоматических миграций в production.
 *
 * Используется встроенный `node:sqlite` (Node 22.14+ / 26), без внешних зависимостей.
 * В БД хранятся только данные приложения; секреты (clientSecret, токены сессий)
 * сюда не пишутся — для сессий хранится sha256-хэш opaque-токена.
 */

export const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/', import.meta.url))
export const MIGRATIONS_TABLE = 'schema_migrations'

export class DatabaseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DatabaseError'
  }
}

/** Автоматические миграции в production запрещены. */
export class MigrationGuardError extends DatabaseError {
  constructor(message: string) {
    super(message)
    this.name = 'MigrationGuardError'
  }
}

/** Файл миграции изменён после применения к БД. */
export class MigrationChecksumError extends DatabaseError {
  constructor(message: string) {
    super(message)
    this.name = 'MigrationChecksumError'
  }
}

/** Production-БД не инициализирована или схема устарела. */
export class DatabaseNotInitializedError extends DatabaseError {
  constructor(message: string) {
    super(message)
    this.name = 'DatabaseNotInitializedError'
  }
}

export interface Migration {
  version: number
  name: string
  filename: string
  sql: string
  checksum: string
}

export interface AppliedMigration {
  version: number
  name: string
  checksum: string
  appliedAt: string
}

export interface MigrationResult {
  applied: Migration[]
  skipped: number
  version: number
}

export interface SchemaStatus {
  currentVersion: number
  latestVersion: number
  applied: AppliedMigration[]
  pending: Migration[]
  checksumMismatches: { version: number; name: string; expected: string; actual: string }[]
  upToDate: boolean
}

export interface OpenDatabaseOptions {
  /** Окружение; в production автоматические миграции не запускаются. */
  env?: ServerEnv
  /** Явно включить/выключить авто-миграции. В production всегда запрещены. */
  autoMigrate?: boolean
  migrationsDir?: string
}

export interface EnsureDatabaseTarget {
  dbPath: string
  env: ServerEnv
}

const MIGRATION_FILE_PATTERN = /^(\d+)[_-]([a-z0-9][a-z0-9_-]*)\.sql$/i

function resolveEnv(env?: ServerEnv): ServerEnv {
  if (env) return env
  if (process.env.NODE_ENV === 'production') return 'production'
  if (process.env.NODE_ENV === 'test') return 'test'
  return 'development'
}

/** Проверка production-guard: явная ошибка вместо тихой миграции боевой БД. */
export function assertMigrationsAllowed(env: ServerEnv): void {
  if (env === 'production') {
    throw new MigrationGuardError(
      'Автоматические миграции отключены в production: примените миграции к БД осознанно (например, через отдельный контролируемый запуск с NODE_ENV≠production и явным путём к БД).',
    )
  }
}

function normalizeSql(sql: string): string {
  return sql.replace(/\r\n?/g, '\n')
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** Читает и проверяет SQL-миграции из каталога (по возрастанию версии). */
export function loadMigrations(migrationsDir: string = MIGRATIONS_DIR): Migration[] {
  let filenames: string[]
  try {
    filenames = readdirSync(migrationsDir).filter(name => MIGRATION_FILE_PATTERN.test(name))
  } catch (error) {
    throw new DatabaseError(
      `Не удалось прочитать каталог миграций ${migrationsDir}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const migrations: Migration[] = []
  const seenVersions = new Map<number, string>()
  for (const filename of filenames.sort()) {
    const match = MIGRATION_FILE_PATTERN.exec(filename)
    if (!match) continue
    const version = Number.parseInt(match[1], 10)
    if (!Number.isSafeInteger(version) || version < 1) {
      throw new DatabaseError(`Некорректная версия миграции в файле ${filename}`)
    }
    const duplicate = seenVersions.get(version)
    if (duplicate) {
      throw new DatabaseError(`Версия миграции ${version} встречается дважды: ${duplicate} и ${filename}`)
    }
    seenVersions.set(version, filename)
    const sql = normalizeSql(readFileSync(join(migrationsDir, filename), 'utf8'))
    if (!sql.trim()) throw new DatabaseError(`Файл миграции ${filename} пуст`)
    migrations.push({ version, name: match[2], filename, sql, checksum: sha256(sql) })
  }
  if (!migrations.length) throw new DatabaseError(`В каталоге миграций ${migrationsDir} нет SQL-файлов`)
  migrations.sort((a, b) => a.version - b.version)
  for (let index = 0; index < migrations.length; index += 1) {
    if (migrations[index].version !== index + 1) {
      throw new DatabaseError(
        `Миграции должны идти без пропусков: ожидалась версия ${index + 1}, найдена ${migrations[index].version} (${migrations[index].filename})`,
      )
    }
  }
  return migrations
}

function ensureMigrationsTable(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `)
}

export function listAppliedMigrations(db: DatabaseSync): AppliedMigration[] {
  try {
    const rows = db.prepare(`SELECT version, name, checksum, applied_at FROM ${MIGRATIONS_TABLE} ORDER BY version`).all() as Record<string, unknown>[]
    return rows.map(row => ({
      version: Number(row.version),
      name: String(row.name),
      checksum: String(row.checksum),
      appliedAt: String(row.applied_at),
    }))
  } catch {
    return []
  }
}

/** Текущее состояние схемы: применённые и ожидающие миграции, расхождения checksum. */
export function getSchemaStatus(db: DatabaseSync, migrationsDir: string = MIGRATIONS_DIR): SchemaStatus {
  const migrations = loadMigrations(migrationsDir)
  const applied = listAppliedMigrations(db)
  const appliedByVersion = new Map(applied.map(item => [item.version, item]))
  const checksumMismatches: SchemaStatus['checksumMismatches'] = []
  for (const migration of migrations) {
    const record = appliedByVersion.get(migration.version)
    if (record && record.checksum !== migration.checksum) {
      checksumMismatches.push({
        version: migration.version,
        name: migration.name,
        expected: migration.checksum,
        actual: record.checksum,
      })
    }
  }
  const pending = migrations.filter(migration => !appliedByVersion.has(migration.version))
  const latestVersion = migrations[migrations.length - 1].version
  const currentVersion = applied.reduce((max, item) => Math.max(max, item.version), 0)
  return {
    currentVersion,
    latestVersion,
    applied,
    pending,
    checksumMismatches,
    upToDate: pending.length === 0 && checksumMismatches.length === 0,
  }
}

/**
 * Применяет ожидающие миграции по порядку, каждую — в отдельной транзакции.
 * В production отказывает (MigrationGuardError). Повторный запуск идемпотентен.
 */
export function migrateDatabase(
  db: DatabaseSync,
  options: { env?: ServerEnv; migrationsDir?: string } = {},
): MigrationResult {
  const env = resolveEnv(options.env)
  assertMigrationsAllowed(env)
  const migrationsDir = options.migrationsDir ?? MIGRATIONS_DIR
  const migrations = loadMigrations(migrationsDir)
  ensureMigrationsTable(db)
  const applied = listAppliedMigrations(db)
  const appliedByVersion = new Map(applied.map(item => [item.version, item]))

  for (const migration of migrations) {
    const record = appliedByVersion.get(migration.version)
    if (!record) continue
    if (record.checksum !== migration.checksum) {
      throw new MigrationChecksumError(
        `Миграция ${migration.filename} изменена после применения: checksum в БД ${record.checksum.slice(0, 12)}…, у файла ${migration.checksum.slice(0, 12)}…. Откатите файл или создайте новую миграцию.`,
      )
    }
  }

  const pending = migrations.filter(migration => !appliedByVersion.has(migration.version))
  const result: MigrationResult = { applied: [], skipped: applied.length, version: 0 }
  const insert = db.prepare(
    `INSERT INTO ${MIGRATIONS_TABLE} (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)`,
  )
  for (const migration of pending) {
    const appliedAt = new Date().toISOString()
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(migration.sql)
      insert.run(migration.version, migration.name, migration.checksum, appliedAt)
      db.exec('COMMIT')
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // транзакция могла быть уже отменена SQLite
      }
      throw new DatabaseError(
        `Миграция ${migration.filename} не применена: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    result.applied.push(migration)
  }
  const status = getSchemaStatus(db, migrationsDir)
  result.version = status.currentVersion
  return result
}

/**
 * Проверяет, что схема готова к работе (все миграции применены, checksum совпадают).
 * Используется в production вместо автоматических миграций.
 */
export function assertSchemaReady(db: DatabaseSync, migrationsDir: string = MIGRATIONS_DIR): SchemaStatus {
  const status = getSchemaStatus(db, migrationsDir)
  if (status.checksumMismatches.length) {
    const mismatch = status.checksumMismatches[0]
    throw new MigrationChecksumError(
      `Схема БД не совпадает с файлами миграций: ${mismatch.name} (v${mismatch.version}) изменена после применения.`,
    )
  }
  if (status.pending.length) {
    const pendingNames = status.pending.map(item => item.filename).join(', ')
    throw new DatabaseNotInitializedError(
      `Схема БД не готова: не применены миграции ${pendingNames} (текущая версия ${status.currentVersion}, ожидается ${status.latestVersion}). В production автоматические миграции отключены — примените миграции явно.`,
    )
  }
  return status
}

/**
 * Открывает SQLite-соединение и включает внешние ключи.
 * Вне production по умолчанию применяет ожидающие миграции; в production — никогда.
 */
export function openDatabase(dbPath: string, options: OpenDatabaseOptions = {}): DatabaseSync {
  const env = resolveEnv(options.env)
  const autoMigrate = options.autoMigrate ?? env !== 'production'
  // Guard до открытия файла: в production автоматические миграции не должны даже создавать БД.
  if (autoMigrate && env === 'production') {
    throw new MigrationGuardError('Автоматические миграции запрещены в production')
  }
  const isMemory = dbPath === ':memory:'
  if (!isMemory) mkdirSync(dirname(dbPath), { recursive: true })
  let db: DatabaseSync
  try {
    db = new DatabaseSync(dbPath)
  } catch (error) {
    throw new DatabaseError(
      `Не удалось открыть БД ${isMemory ? ':memory:' : dbPath}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  try {
    db.exec('PRAGMA foreign_keys = ON')
    db.exec('PRAGMA busy_timeout = 5000')
    if (!isMemory) {
      try {
        db.exec('PRAGMA journal_mode = WAL')
      } catch {
        // WAL может быть недоступен на некоторых ФС — работаем в обычном режиме.
      }
    }
    if (autoMigrate) {
      migrateDatabase(db, { env, migrationsDir: options.migrationsDir })
    }
    return db
  } catch (error) {
    try {
      db.close()
    } catch {
      // соединение могло не открыться
    }
    throw error
  }
}

/**
 * Открывает БД по конфигурации сервера:
 *  - вне production: создаёт файл при необходимости и применяет миграции;
 *  - в production: не создаёт БД и не мигрирует, требует готовую схему.
 */
export function ensureDatabase(target: EnsureDatabaseTarget, options: { migrationsDir?: string } = {}): DatabaseSync {
  const env = target.env
  if (env === 'production') {
    if (target.dbPath !== ':memory:' && !existsSync(target.dbPath)) {
      throw new DatabaseNotInitializedError(
        `База данных ${target.dbPath} не найдена. В production миграции не запускаются автоматически: инициализируйте БД явно.`,
      )
    }
    // Пустой файл — ещё не БД: не открываем его, чтобы SQLite не создавал заголовок
    // в production-файле, который никто не инициализировал.
    if (target.dbPath !== ':memory:' && statSync(target.dbPath).size === 0) {
      throw new DatabaseNotInitializedError(
        `База данных ${target.dbPath} пуста и не инициализирована. В production миграции не запускаются автоматически.`,
      )
    }
    const db = openDatabase(target.dbPath, { env, autoMigrate: false, migrationsDir: options.migrationsDir })
    try {
      assertSchemaReady(db, options.migrationsDir)
    } catch (error) {
      try {
        db.close()
      } catch {
        // ignore
      }
      throw error
    }
    return db
  }
  return openDatabase(target.dbPath, { env, autoMigrate: true, migrationsDir: options.migrationsDir })
}

/** Выполняет функцию в транзакции BEGIN IMMEDIATE; откатывает при ошибке. */
export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // ignore
    }
    throw error
  }
}

export function closeDatabase(db: DatabaseSync): void {
  try {
    db.close()
  } catch {
    // соединение уже закрыто
  }
}

export { DatabaseSync }
