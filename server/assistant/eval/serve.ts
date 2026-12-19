import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig } from '../../config.ts'
import { createDequantServer } from '../../index.ts'

/**
 * Локальное демо помощника со stub-провайдером (без настоящей модели и без сети).
 *
 * Запуск (нужна собранная статика dist/):
 *   npm run assistant:serve
 *   node --disable-warning=ExperimentalWarning --experimental-strip-types server/assistant/eval/serve.ts
 *
 * Поднимает обычный сервер dequantLabs (API + dist) с ASSISTANT_ENABLED=1 и
 * ASSISTANT_PROVIDER=stub. Порт по умолчанию 3031 (переопределяется PORT).
 * Stub запрещён в production: при NODE_ENV=production скрипт откажется стартовать.
 * Ответы помечаются provider:'stub' / «Тестовый провайдер» в интерфейсе.
 */

async function main(): Promise<void> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    // Демо всегда со stub по умолчанию; реальный провайдер можно задать явно.
    ASSISTANT_ENABLED: '1',
    ASSISTANT_PROVIDER: process.env.ASSISTANT_PROVIDER || 'stub',
    PORT: process.env.PORT || '3031',
    HOST: process.env.HOST || '127.0.0.1',
  }
  if ((process.env.NODE_ENV ?? '') === 'production') {
    console.error('[assistant-serve] NODE_ENV=production: stub-провайдер запрещён. Используйте обычный npm run server с настроенным ASSISTANT_BASE_URL.')
    process.exit(1)
  }
  env.NODE_ENV = process.env.NODE_ENV || 'development'

  const config = loadConfig(env, { cwd: process.cwd() })
  const instance = createDequantServer(config)
  const { server } = instance
  await new Promise<void>((resolvePromise, reject) => {
    server.once('error', reject)
    server.listen(config.port, config.host, () => resolvePromise())
  })

  const address = `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`
  const indexFile = join(config.distDir, 'index.html')
  console.log(`dequantLabs assistant demo: ${address}`)
  console.log(`  помощник: ${config.assistant.enabled ? `${config.assistant.provider}${config.assistant.provider === 'stub' ? ' (тестовый провайдер, без настоящей модели)' : ''}` : 'выключен'} / ${config.assistant.model}`)
  console.log(`  статика: ${config.distDir}${existsSync(indexFile) ? '' : ' (ВНИМАНИЕ: dist/index.html не найден — выполните npm run build)'}`)
  console.log(`  пример: ${address}/#/?q=${encodeURIComponent('Какая модель лучше для кода и агентов?')}`)
  console.log(`  пример: ${address}/#/?q=${encodeURIComponent('Какая модель запустится на 12 ГБ VRAM?')}`)
  console.log('  остановка: Ctrl+C')

  const shutdown = () => {
    void instance.close().finally(() => process.exit(0))
    setTimeout(() => process.exit(0), 3500).unref()
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

void main().catch(error => {
  console.error(`[assistant-serve] не удалось запуститься: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
