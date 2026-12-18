/**
 * Клиентский fallback: расчёт в браузере, когда API недоступен (статическая
 * сборка или сервер не запущен). Использует тот же движок dequant-reference,
 * что и сервер. Статус Magnitude на клиенте честно помечается как непроверенный.
 */

import { MAGNITUDE_BUILD_NOTE, MAGNITUDE_COMMIT, MAGNITUDE_LICENSE, MAGNITUDE_REPOSITORY, MAGNITUDE_SOURCE_NOTES, MAGNITUDE_TOOLCHAIN, MAGNITUDE_USAGE } from './magnitudeInfo.ts'
import { assessNormalized, CalculatorInputError, validateCalculatorInput } from './estimate.ts'
import type { CalculatorInput, CalculatorResult, MagnitudeStatus } from './types.ts'

export const CLIENT_MAGNITUDE_REASON =
  'Сервер не подключён: наличие и запуск бинарника Magnitude не проверялись. Расчёт выполнен локально в браузере (dequant-reference), а не Magnitude.'

/** Статус Magnitude, когда сервер недоступен: ничего не проверялось, ничего не выдумываем. */
export function clientMagnitudeStatus(reason: string = CLIENT_MAGNITUDE_REASON): MagnitudeStatus {
  return {
    engine: 'magnitude',
    available: false,
    status: 'unavailable',
    commit: MAGNITUDE_COMMIT,
    license: MAGNITUDE_LICENSE,
    repository: MAGNITUDE_REPOSITORY,
    binary: { configured: false, path: null, exists: false, probeAttempted: false, probed: false },
    build: { toolchain: MAGNITUDE_TOOLCHAIN, cargoFound: false, rustcFound: false, note: MAGNITUDE_BUILD_NOTE },
    reason,
    checks: [{ id: 'server', ok: false, detail: 'Сервер не подключён: статус Magnitude не проверялся.' }],
    invocation: { usage: MAGNITUDE_USAGE, note: 'Реальный вызов выполняет только серверный адаптер при заданном MAGNITUDE_ASSESS_BIN.' },
    readyForAssess: false,
    missingForAssess: ['MAGNITUDE_ASSESS_BIN', 'MAGNITUDE_ASSESS_GGUF', 'MAGNITUDE_ASSESS_KERNELS'],
    checkedAt: new Date().toISOString(),
    notes: MAGNITUDE_SOURCE_NOTES,
  }
}

export interface LocalAssessOptions {
  magnitude?: MagnitudeStatus
  now?: Date | string
}

/**
 * Локальный расчёт. Бросает CalculatorInputError при некорректном вводе
 * (неизвестные id, неверные типы) — страница показывает сообщение.
 */
export function assessLocally(input: CalculatorInput, options: LocalAssessOptions = {}): CalculatorResult {
  const validation = validateCalculatorInput(input)
  if (!validation.ok) throw new CalculatorInputError(validation)
  return assessNormalized(validation.value, {
    magnitude: options.magnitude ?? clientMagnitudeStatus(),
    ...(options.now !== undefined ? { now: options.now } : {}),
  })
}
