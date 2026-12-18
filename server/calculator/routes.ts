/**
 * API локального калькулятора dequant.io.
 *
 *   GET  /api/calculator/variants — справочный каталог (реальные данные HF)
 *                                   + статус адаптера Magnitude.
 *   POST /api/calculator/assess   — оценка dequant-reference по вводу
 *                                   (engine всегда 'dequant-reference').
 *
 * Регистрируется через registerCalculatorRoutes(router, config). Подключение
 * к server/app.ts и маршрут страницы /calculator делает lead.
 *
 * Ответы никогда не маркируются как Magnitude: движок оценки —
 * dequant-reference, статус Magnitude передаётся отдельным блоком `magnitude`.
 */

import { HttpError, sendJson, type Router } from '../lib/router.ts'
import type { ServerConfig } from '../config.ts'
import { calculatorCatalog } from '../../src/lib/calculator/catalog.ts'
import { assessNormalized, validateCalculatorInput } from '../../src/lib/calculator/estimate.ts'
import {
  MAGNITUDE_BUILD_NOTE,
  MAGNITUDE_COMMIT,
  MAGNITUDE_LICENSE,
  MAGNITUDE_REPOSITORY,
  MAGNITUDE_SOURCE_NOTES,
  MAGNITUDE_TOOLCHAIN,
  MAGNITUDE_USAGE,
} from '../../src/lib/calculator/magnitudeInfo.ts'
import { DEQUANT_REFERENCE_LABEL } from '../../src/lib/calculator/types.ts'
import type { CalculatorVariantsResponse, MagnitudeStatus } from '../../src/lib/calculator/types.ts'
import { createConfiguredMagnitudeAdapter } from './magnitude.ts'

const MAGNITUDE_STATUS_TTL_MS = 15_000

const VARIANT_RESPONSE_NOTES: string[] = [
  'Каталог собран из реальных config.json и API Hugging Face; дата проверки — 2026-12-18, источники и ревизии указаны у каждого варианта.',
  'Данные Magnitude в каталоге не используются: это справочник архитектур для оценки dequant-reference.',
  'Размеры квантованных весов — оценка; скорость не выводится без измерений.',
]

function unexpectedMagnitudeStatus(config: ServerConfig, error: unknown): MagnitudeStatus {
  const message = error instanceof Error ? error.message : String(error)
  return {
    engine: 'magnitude',
    available: false,
    status: 'unavailable',
    commit: config.calculator.magnitudeCommit || MAGNITUDE_COMMIT,
    license: config.calculator.magnitudeLicense || MAGNITUDE_LICENSE,
    repository: MAGNITUDE_REPOSITORY,
    binary: { configured: Boolean(config.calculator.magnitudeBin), path: config.calculator.magnitudeBin || null, exists: false, probeAttempted: false, probed: false },
    build: { toolchain: MAGNITUDE_TOOLCHAIN, cargoFound: false, rustcFound: false, note: MAGNITUDE_BUILD_NOTE },
    reason: `Magnitude недоступен: проверка адаптера завершилась ошибкой (${message}). Показанная оценка — dequant-reference, не Magnitude.`,
    checks: [{ id: 'probe', ok: false, detail: `ошибка проверки: ${message}` }],
    invocation: { usage: MAGNITUDE_USAGE, note: 'Проверка бинарника не выполнялась из-за ошибки адаптера.' },
    readyForAssess: false,
    missingForAssess: ['MAGNITUDE_ASSESS_BIN (рабочий бинарник magnitude-assess)'],
    checkedAt: new Date().toISOString(),
    notes: MAGNITUDE_SOURCE_NOTES,
  }
}

export function registerCalculatorRoutes(router: Router, config: ServerConfig): void {
  const adapter = createConfiguredMagnitudeAdapter(config)
  let cachedStatus: { at: number; value: MagnitudeStatus } | null = null
  let inflight: Promise<MagnitudeStatus> | null = null

  async function magnitudeStatus(): Promise<MagnitudeStatus> {
    const now = Date.now()
    if (cachedStatus && now - cachedStatus.at < MAGNITUDE_STATUS_TTL_MS) return cachedStatus.value
    if (!inflight) {
      inflight = adapter
        .probe()
        .catch(error => unexpectedMagnitudeStatus(config, error))
        .then(value => {
          cachedStatus = { at: Date.now(), value }
          return value
        })
        .finally(() => {
          inflight = null
        })
    }
    return inflight
  }

  router.get('/api/calculator/variants', async ctx => {
    const magnitude = await magnitudeStatus()
    const body: CalculatorVariantsResponse = {
      engine: 'dequant-reference',
      engineLabel: DEQUANT_REFERENCE_LABEL,
      catalog: calculatorCatalog,
      magnitude,
      notes: VARIANT_RESPONSE_NOTES,
    }
    sendJson(ctx, 200, body)
  })

  router.post('/api/calculator/assess', async ctx => {
    const validation = validateCalculatorInput(ctx.body)
    if (!validation.ok) {
      throw new HttpError(validation.status, validation.code, validation.message, validation.details)
    }
    const magnitude = await magnitudeStatus()
    const result = assessNormalized(validation.value, { magnitude })
    sendJson(ctx, 200, result)
  })
}
