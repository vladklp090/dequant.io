import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { DEFAULT_DB_PATH } from '../config.ts'
import type { ServerEnv } from '../config.ts'

/**
 * Общие helpers для CLI-скриптов БД (migrate/seed).
 * Скрипты отказываются работать при NODE_ENV=production и всегда печатают
 * абсолютный путь к БД, чтобы нельзя было случайно мигрировать «не ту» базу.
 */

export interface DbCliArgs {
  dbPath: string
  dbPathSource: '--db' | 'DEQUANT_DB_PATH' | 'по умолчанию'
  help: boolean
}

export function loadDotEnv(): void {
  for (const name of ['.env', '.env.local']) {
    const file = resolve(process.cwd(), name)
    if (!existsSync(file)) continue
    try {
      process.loadEnvFile(file)
    } catch (error) {
      console.warn(`[env] не удалось загрузить ${name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

export function resolveEnv(): ServerEnv {
  if (process.env.NODE_ENV === 'production') return 'production'
  if (process.env.NODE_ENV === 'test') return 'test'
  return 'development'
}

export function parseDbCliArgs(argv: string[]): DbCliArgs {
  let dbArg: string | undefined
  let help = false
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      help = true
    } else if (arg === '--db') {
      const value = argv[index + 1]
      if (!value || value.startsWith('--')) throw new Error('Флаг --db требует путь к файлу БД')
      dbArg = value
      index += 1
    } else if (arg.startsWith('--db=')) {
      dbArg = arg.slice('--db='.length)
      if (!dbArg) throw new Error('Флаг --db= требует путь к файлу БД')
    } else if (arg.startsWith('-')) {
      throw new Error(`Неизвестный флаг ${arg}`)
    } else {
      throw new Error(`Лишний аргумент «${arg}» (путь к БД задаётся через --db)`)
    }
  }
  const envPath = process.env.DEQUANT_DB_PATH?.trim()
  if (dbArg !== undefined) {
    return { dbPath: resolve(process.cwd(), dbArg), dbPathSource: '--db', help }
  }
  if (envPath) {
    return { dbPath: resolve(process.cwd(), envPath), dbPathSource: 'DEQUANT_DB_PATH', help }
  }
  return { dbPath: resolve(process.cwd(), DEFAULT_DB_PATH), dbPathSource: 'по умолчанию', help }
}

/** Production-guard: явный отказ до любого обращения к БД. */
export function assertNotProduction(env: ServerEnv, action: string): void {
  if (env === 'production') {
    throw new Error(
      `${action} запрещён при NODE_ENV=production: рабочая БД не изменяется скриптами. ` +
      'Запустите с NODE_ENV=development|test и явным путём --db, либо примените миграции контролируемо при развёртывании.',
    )
  }
}

export function describeDbTarget(dbPath: string, source: string, env: ServerEnv): string {
  return `БД: ${dbPath} (источник: ${source}); NODE_ENV=${env}`
}
