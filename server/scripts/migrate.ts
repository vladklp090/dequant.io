import { closeDatabase, getSchemaStatus, MIGRATIONS_DIR, migrateDatabase, openDatabase } from '../db/index.ts'
import {
  assertNotProduction,
  describeDbTarget,
  loadDotEnv,
  parseDbCliArgs,
  resolveEnv,
} from './cli.ts'

/**
 * npm run db:migrate — применяет версионированные миграции к локальной БД.
 *
 *  - отказывается работать при NODE_ENV=production;
 *  - путь к БД: --db <path> | DEQUANT_DB_PATH | .data/dequant.sqlite (печатается абсолютный);
 *  - повторный запуск идемпотентен.
 */

const USAGE = `Использование: npm run db:migrate -- [--db <путь>]
  --db <путь>   файл SQLite (по умолчанию DEQUANT_DB_PATH или .data/dequant.sqlite)
  -h, --help    эта справка
Отказ при NODE_ENV=production.`

function main(): number {
  loadDotEnv()
  const env = resolveEnv()
  let args
  try {
    args = parseDbCliArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`[db:migrate] ${error instanceof Error ? error.message : String(error)}`)
    return 2
  }
  if (args.help) {
    console.log(USAGE)
    return 0
  }
  assertNotProduction(env, 'db:migrate')
  console.log(`[db:migrate] ${describeDbTarget(args.dbPath, args.dbPathSource, env)}`)
  console.log(`[db:migrate] каталог миграций: ${MIGRATIONS_DIR}`)
  const db = openDatabase(args.dbPath, { env, autoMigrate: false })
  try {
    const result = migrateDatabase(db, { env })
    if (result.applied.length) {
      for (const migration of result.applied) {
        console.log(`[db:migrate] применена ${migration.filename} (v${migration.version}, ${migration.checksum.slice(0, 12)}…)`)
      }
    } else {
      console.log('[db:migrate] новых миграций нет')
    }
    console.log(`[db:migrate] пропущено уже применённых: ${result.skipped}; версия схемы: ${result.version}`)
    const status = getSchemaStatus(db)
    console.log(`[db:migrate] состояние: ${status.upToDate ? 'актуально' : 'требуются миграции'}`)
    return 0
  } finally {
    closeDatabase(db)
  }
}

try {
  process.exitCode = main()
} catch (error) {
  console.error(`[db:migrate] ошибка: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
