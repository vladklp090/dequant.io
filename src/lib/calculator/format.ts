/**
 * Форматирование чисел для калькулятора. Детерминированное (без Intl),
 * чтобы серверные тексты и тесты не зависели от локали окружения.
 */

import { GIB } from './assumptions.ts'

function decimal(value: number, fractionDigits: number): string {
  return value.toFixed(fractionDigits).replace('.', ',').replace(/,0+$/, '').replace(/(,\d*?)0+$/, '$1')
}

export function formatGiBNumber(gib: number, fractionDigits = 2): string {
  return decimal(gib, fractionDigits)
}

/** Байты → «6,98 ГБ» (1 ГБ = 1024 МБ). */
export function formatBytes(bytes: number, fractionDigits = 2): string {
  return `${formatGiBNumber(bytes / GIB, fractionDigits)} ГБ`
}

export function formatPercent(percent: number, fractionDigits = 0): string {
  return `${decimal(percent, fractionDigits)}%`
}

export function formatParams(count: number): string {
  if (count >= 1_000_000_000) return `${decimal(count / 1_000_000_000, 2)} млрд`
  if (count >= 1_000_000) return `${decimal(count / 1_000_000, 1)} млн`
  return String(count)
}

export function formatInteger(value: number): string {
  return Math.round(value).toLocaleString('ru-RU').replace(/\u00a0/g, ' ')
}

export function formatContext(tokens: number): string {
  return `${formatInteger(tokens)} токенов`
}
