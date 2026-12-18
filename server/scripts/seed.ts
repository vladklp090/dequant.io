import { closeDatabase, migrateDatabase, openDatabase } from '../db/index.ts'
import { seedDatabase } from '../db/seed.ts'
import {
  assertNotProduction,
  describeDbTarget,
  loadDotEnv,
  parseDbCliArgs,
  resolveEnv,
} from './cli.ts'

/**
 * npm run db:seed — применяет миграции (вне production) и импортирует текущие
 * источники каталога: 15 редакционных моделей, онлайн-снимок Hugging Face,
 * 11 статей, теги, источники, сервисы и тарифы.
 *
 * Отказывается работать при NODE_ENV=production; рабочая БД не затрагивается.
 */

const USAGE = `Использование: npm run db:seed -- [--db <путь>]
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
    console.error(`[db:seed] ${error instanceof Error ? error.message : String(error)}`)
    return 2
  }
  if (args.help) {
    console.log(USAGE)
    return 0
  }
  assertNotProduction(env, 'db:seed')
  console.log(`[db:seed] ${describeDbTarget(args.dbPath, args.dbPathSource, env)}`)
  const db = openDatabase(args.dbPath, { env, autoMigrate: false })
  try {
    const migrated = migrateDatabase(db, { env })
    console.log(`[db:seed] миграции: применено ${migrated.applied.length}, пропущено ${migrated.skipped}, версия ${migrated.version}`)
    const result = seedDatabase(db)
    console.log('[db:seed] импорт завершён:')
    console.log(`  моделей: ${result.models} (редакционных ${result.editorialModels}, онлайн ${result.onlineModels})`)
    console.log(`  статей: ${result.articles}; тегов: ${result.tags}; связей model_tags: ${result.modelTags}`)
    console.log(`  источников: ${result.sources}; связей model_sources: ${result.modelSources}; article_sources: ${result.articleSources}`)
    console.log(`  сервисов: ${result.services}; тарифов: ${result.plans}; вариантов весов: ${result.variants}`)
    console.log(`  целостность: ${result.audit.integrityOk ? 'ok' : 'НАРУШЕНА'}; FK-нарушений: ${result.audit.foreignKeyViolations}; за ${result.durationMs} мс`)
    return result.audit.integrityOk ? 0 : 1
  } finally {
    closeDatabase(db)
  }
}

try {
  process.exitCode = main()
} catch (error) {
  console.error(`[db:seed] ошибка: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
