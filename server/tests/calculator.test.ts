/**
 * Тесты локального калькулятора dequantLabs (§5).
 *
 * Проверяют:
 *  - справочный каталог из реальных данных Hugging Face (dense и MoE);
 *  - успешный расчёт, нехватку памяти, нехватку места на диске;
 *  - «Недостаточно данных» и перечень недостающих параметров;
 *  - различие dense/MoE и отказ считать активные параметры MoE резидентными;
 *  - проверку потоковой загрузки конкретной конфигурацией (mmap / RAM-offload / disk);
 *  - честную маркировку: engine='dequant-reference', не Magnitude, скорость не выводится;
 *  - адаптер Magnitude (unavailable, причина, версия/лицензия, таймаут, безопасный разбор);
 *  - API через registerCalculatorRoutes и startRouterServer.
 *
 * Запуск:
 *   node --disable-warning=ExperimentalWarning --experimental-strip-types --test "server/tests/calculator.test.ts"
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { calculatorCatalog, getVariant } from '../../src/lib/calculator/catalog.ts'
import { assess, CalculatorInputError, kvCacheBytes, validateCalculatorInput, weightsBytesFor, workspaceBytes } from '../../src/lib/calculator/estimate.ts'
import { clientMagnitudeStatus } from '../../src/lib/calculator/client.ts'
import { GIB } from '../../src/lib/calculator/assumptions.ts'
import { getQuantization } from '../../src/lib/calculator/catalog.ts'
import type { CalculatorInput, CalculatorResult, MagnitudeStatus } from '../../src/lib/calculator/types.ts'
import {
  buildMagnitudeArgs,
  createMagnitudeAdapter,
  isMagnitudeHelp,
  parseMagnitudeAssessOutput,
  runMagnitudeCommand,
  type MagnitudeCommandResult,
  type MagnitudeCommandRunner,
} from '../calculator/magnitude.ts'
import { registerCalculatorRoutes } from '../calculator/routes.ts'
import { MAGNITUDE_COMMIT, loadConfig } from '../config.ts'
import { api, startRouterServer } from './helpers.ts'

/* ── Общие данные для тестов ─────────────────────────────────────────────── */

const MAGNITUDE_STUB: MagnitudeStatus = clientMagnitudeStatus('Тестовый статус: сервер не подключён.')
const NOW = '2026-12-18T12:00:00.000Z'

const BASE_INPUT: CalculatorInput = {
  variantId: 'qwen3-8b',
  quantizationId: 'q4_k_m',
  contextTokens: 8192,
  hardware: {
    os: 'windows',
    vramGB: 12,
    ramGB: 32,
    cpuCores: 8,
    storageType: 'nvme',
    freeDiskGB: 200,
  },
  runtime: { backend: 'llama.cpp', streaming: 'auto' },
}

function input(overrides: Partial<CalculatorInput> = {}): CalculatorInput {
  return {
    ...BASE_INPUT,
    ...overrides,
    hardware: { ...BASE_INPUT.hardware, ...(overrides.hardware ?? {}) },
    runtime: { ...BASE_INPUT.runtime, ...(overrides.runtime ?? {}) },
  }
}

function run(overrides: Partial<CalculatorInput> = {}): CalculatorResult {
  return assess(input(overrides), { magnitude: MAGNITUDE_STUB, now: NOW })
}

function assertNotMagnitude(result: CalculatorResult): void {
  assert.equal(result.engine, 'dequant-reference')
  assert.equal(result.isMagnitude, false)
  assert.equal(result.magnitudeUsed, false)
  assert.match(result.engineLabel, /dequant-reference/)
  assert.equal(result.magnitude.engine, 'magnitude')
  assert.equal(result.magnitude.commit, MAGNITUDE_COMMIT)
  assert.equal(result.magnitude.license, 'Apache-2.0')
  assert.match(result.source.disclaimer, /не результат Magnitude/i)
  const serialized = JSON.stringify(result)
  assert.equal(JSON.parse(serialized).engine, 'dequant-reference')
  assert.equal(serialized.includes('tokensPerSecond'), false)
}

function assertNoSpeed(result: CalculatorResult): void {
  assert.equal(result.speed.available, false)
  assert.equal(result.speed.reason, 'Скорость не выводится: нет измерений.')
  assert.equal('tokensPerSecond' in result.speed, false)
  assert.equal(JSON.stringify(result).includes('tokensPerSecond'), false)
}

/* ── 1. Каталог ──────────────────────────────────────────────────────────── */

test('каталог: 10 вариантов из реальных данных Hugging Face, dense и MoE, с источниками', () => {
  const variants = calculatorCatalog.variants
  assert.equal(variants.length, 10)
  assert.equal(new Set(variants.map(variant => variant.id)).size, variants.length)
  assert.equal(variants.some(variant => variant.architecture === 'dense'), true)
  assert.equal(variants.some(variant => variant.architecture === 'moe'), true)

  for (const variant of variants) {
    assert.match(variant.repo, /^[\w.-]+\/[\w.-]+$/)
    assert.equal(variant.source.checkedAt, '2026-12-18')
    assert.match(variant.source.configUrl, /^https:\/\/huggingface\.co\/.+\/raw\/main\/config\.json$/)
    assert.match(variant.source.apiUrl, /^https:\/\/huggingface\.co\/api\/models\/.+/)
    assert.equal(variant.source.repoRevision.length, 40)
    assert.equal(variant.source.configRepoRevision.length, 40)
    assert.ok(variant.params.total > 0)
    assert.ok(variant.params.active > 0)
    assert.ok(variant.params.active <= variant.params.total)
    assert.ok(variant.sourceWeights.totalFileSizeBytes > 0)
    assert.ok(variant.layers > 0 && variant.hiddenSize > 0 && variant.keyValueHeads > 0 && variant.headDim > 0)
    assert.ok(variant.context.maxTokens > 0)
    assert.ok(variant.license.name.length > 0)
    assert.match(variant.license.url, /^https:\/\//)
    // Размер файлов не меньше числа параметров хотя бы в 1 байт на параметр.
    assert.ok(variant.sourceWeights.totalFileSizeBytes >= variant.params.total)
  }

  const moe = getVariant('qwen3-30b-a3b')!
  assert.equal(moe.architecture, 'moe')
  assert.deepEqual(moe.experts, { count: 128, topK: 8, moeIntermediateSize: 768 })
  assert.ok(moe.params.active < moe.params.total)
  assert.equal(moe.params.activeEstimated, true)

  const dense = getVariant('qwen3-8b')!
  assert.equal(dense.architecture, 'dense')
  assert.equal(dense.experts, undefined)
  assert.equal(dense.params.active, dense.params.total)
  assert.equal(dense.params.activeEstimated, false)

  // Gated-модели: архитектура из публичного зеркала, параметры — из официального API.
  const llama = getVariant('llama-3.1-8b')!
  assert.equal(llama.repo, 'meta-llama/Llama-3.1-8B')
  assert.equal(llama.source.configRepo, 'unsloth/Llama-3.1-8B')
  assert.equal(llama.source.configAccess, 'mirror-public')
  assert.equal(llama.params.total, 8_030_261_248)
  const gemma = getVariant('gemma-2-9b')!
  assert.equal(gemma.source.configRepo, 'unsloth/gemma-2-9b')
  assert.equal(gemma.source.configAccess, 'mirror-public')
  assert.equal(gemma.params.total, 9_241_705_984)
  assert.equal(gemma.layerTypes?.length, 42)
  assert.equal(gemma.layerTypes?.filter(type => type === 'sliding_attention').length, 21)
  assert.equal(gemma.slidingWindow, 4096)
})

test('формулы памяти: KV-кэш, веса, рабочий буфер', () => {
  const qwen8 = getVariant('qwen3-8b')!
  const qwen30 = getVariant('qwen3-30b-a3b')!
  const gemma = getVariant('gemma-2-9b')!
  const q4 = getQuantization('q4_k_m')!
  const fp16 = getQuantization('fp16')!

  // Llama/Qwen: полное внимание всех слоёв, 2 × 8 KV-головок × 128 × 2 байта × токены.
  assert.equal(kvCacheBytes(qwen8, 8192), 36 * 8192 * 2 * 8 * 128 * 2)
  assert.equal(kvCacheBytes(qwen8, 8192), 1_207_959_552)
  assert.equal(kvCacheBytes(qwen8, 0), 0)
  assert.equal(kvCacheBytes(qwen8, 8192, 1), kvCacheBytes(qwen8, 8192) / 2)

  // MoE: KV зависит от архитектуры (48 слоёв, 4 KV-головки), а не от числа экспертов.
  assert.equal(kvCacheBytes(qwen30, 8192), 48 * 8192 * 2 * 4 * 128 * 2)

  // Gemma 2: 21 sliding-слой ограничен окном 4096, 21 full-слой — контекстом.
  const layerTokens = 21 * 4096 + 21 * 8192
  assert.equal(kvCacheBytes(gemma, 8192), layerTokens * 2 * 8 * 256 * 2)
  assert.equal(kvCacheBytes(gemma, 8192), 2_113_929_216)
  assert.equal(kvCacheBytes(gemma, 4096), 42 * 4096 * 2 * 8 * 256 * 2)
  assert.equal(kvCacheBytes(gemma, 8192), kvCacheBytes(gemma, 4096) + 21 * 4096 * 2 * 8 * 256 * 2)

  // Веса: параметры × биты / 8 (оценка).
  assert.equal(weightsBytesFor(qwen8, q4), Math.round((8_190_735_360 * 4.85) / 8))
  assert.equal(weightsBytesFor(qwen8, fp16), Math.round((8_190_735_360 * 16) / 8))
  // Рабочий буфер: min(контекст, 8192) × hidden × 8.
  assert.equal(workspaceBytes(qwen8, 8192), 8192 * 4096 * 8)
  assert.equal(workspaceBytes(qwen8, 100_000), 8192 * 4096 * 8)
  assert.equal(workspaceBytes(qwen8, 1024), 1024 * 4096 * 8)
})

/* ── 2. Успешный расчёт ──────────────────────────────────────────────────── */

test('успешный расчёт: Qwen3 8B Q4_K_M помещается в 12 ГБ VRAM', () => {
  const result = run()
  assert.equal(result.verdict, 'fits')
  assert.equal(result.verdictLabel, 'Помещается')
  assert.equal(result.missing.length, 0)
  assert.equal(result.blockers.length, 0)
  assertNotMagnitude(result)
  assertNoSpeed(result)

  assert.equal(result.model?.variantId, 'qwen3-8b')
  assert.equal(result.model?.architecture, 'dense')
  assert.equal(result.model?.weightsSource, 'estimate')
  assert.equal(result.model?.quantization.id, 'q4_k_m')
  assert.equal(result.model?.quantization.format, 'gguf')
  assert.equal(result.model?.weightsBytes, Math.round((8_190_735_360 * 4.85) / 8))
  assert.equal(result.model?.kvCacheBytes, 1_207_959_552)
  assert.equal(result.model?.stateBytes, 0)
  assert.equal(result.model?.repo, 'Qwen/Qwen3-8B')
  assert.equal(result.model?.source.checkedAt, '2026-12-18')

  assert.equal(result.placement?.mode, 'gpu')
  assert.equal(result.placement?.kvDomain, 'vram')
  assert.equal(result.placement?.vramWeightBytes, result.model?.weightsBytes)
  assert.equal(result.placement?.ramWeightBytes, 0)

  const domains = new Map(result.memory!.domains.map(domain => [domain.id, domain]))
  assert.deepEqual([...domains.keys()], ['vram', 'ram', 'disk'])
  const vram = domains.get('vram')!
  assert.equal(vram.status, 'fits')
  assert.equal(vram.capacityBytes, 12 * GIB)
  assert.equal(vram.requiredBytes, result.model!.weightsBytes + result.model!.kvCacheBytes + result.memory!.breakdown.overheadBytes - result.memory!.breakdown.overheadParts.hostReserveBytes)
  assert.ok(vram.remainingBytes! > 5 * GIB)
  assert.equal(domains.get('ram')!.requiredBytes, result.memory!.breakdown.overheadParts.hostReserveBytes)
  assert.equal(domains.get('ram')!.status, 'fits')
  assert.equal(domains.get('disk')!.requiredBytes, result.model!.weightsBytes)
  assert.equal(domains.get('disk')!.capacityBytes, 200 * GIB)
  assert.equal(domains.get('disk')!.status, 'fits')

  assert.ok(result.memory!.breakdown.overheadBytes > 0)
  assert.equal(result.memory!.breakdown.weightsBytes + result.memory!.breakdown.kvCacheBytes + result.memory!.breakdown.stateBytes + result.memory!.breakdown.overheadBytes, result.memory!.breakdown.totalRequiredBytes)
  assert.ok(result.memory!.loadPeak)
  assert.equal(result.memory!.loadPeak!.diskReadBytes, result.model!.weightsBytes)
  assert.ok(result.memory!.loadPeak!.vramPeakBytes <= 12 * GIB)
  assert.ok(result.memory!.loadPeak!.ramPeakBytes < 2 * GIB)

  assert.equal(result.bottleneck?.resource, 'vram')
  assert.match(result.bottleneck?.title ?? '', /Запас видеопамяти/)
  assert.match(result.summary, /помещается целиком в VRAM/)
  assert.match(result.summary, /Скорость не выводится: нет измерений/)
  assert.ok(result.improvements.some(item => item.kind === 'measurement'))
  assert.ok(result.assumptions.length >= 8)
  assert.ok(result.warnings.some(warning => warning.includes('не измерение и не гарантия')))
})

/* ── 3. Dense vs MoE ─────────────────────────────────────────────────────── */

test('dense vs MoE: Qwen3 14B (dense) помещается в 12 ГБ VRAM, Qwen3 30B-A3B (MoE) — нет', () => {
  const dense = run({ variantId: 'qwen3-14b' })
  const moe = run({ variantId: 'qwen3-30b-a3b' })

  assert.equal(dense.verdict, 'fits')
  assert.equal(dense.placement?.mode, 'gpu')
  assert.equal(dense.model?.architecture, 'dense')
  assert.equal(dense.model?.moe, undefined)
  assert.ok(dense.model!.weightsBytes <= 12 * GIB)

  // Активная часть MoE (≈3,35 млрд параметров) меньше, чем у dense 14B,
  // но резидентность требует все эксперты — в 12 ГБ VRAM модель не помещается.
  assert.equal(moe.model?.architecture, 'moe')
  assert.ok(moe.model!.moe)
  assert.equal(moe.model!.moe!.experts, 128)
  assert.equal(moe.model!.moe!.topK, 8)
  assert.ok(moe.model!.moe!.activeParams < moe.model!.moe!.totalParams)
  assert.ok(moe.model!.activeWeightBytes < dense.model!.weightsBytes)
  assert.ok(moe.model!.weightsBytes > 17 * GIB)
  assert.ok(moe.model!.weightsBytes > 12 * GIB)

  assert.equal(moe.verdict, 'fits')
  assert.notEqual(moe.placement?.mode, 'gpu')
  assert.equal(moe.placement?.mode, 'cpu')
  assert.equal(moe.bottleneck?.resource, 'vram')
  assert.match(moe.bottleneck?.title ?? '', /не помещается в VRAM/)
  assert.match(moe.summary, /помещается в RAM/)
  assert.match(moe.summary, /запуск на CPU/)
  assert.ok(moe.warnings.some(warning => warning.includes('все эксперты')))
  assert.ok(moe.improvements.some(item => item.kind === 'memory' && /выгрузк/i.test(item.title)))
  assertNotMagnitude(moe)
})

/* ── 4. Нехватка памяти и диска ──────────────────────────────────────────── */

test('нехватка памяти: Qwen3 235B-A22B Q4_K_M не помещается на 12 ГБ VRAM / 32 ГБ RAM', () => {
  const result = run({ variantId: 'qwen3-235b-a22b' })
  assert.equal(result.verdict, 'does_not_fit')
  assert.equal(result.verdictLabel, 'Не помещается')
  assert.equal(result.placement, undefined)
  assert.ok(result.bottleneck)
  assert.ok(['vram', 'ram'].includes(result.bottleneck!.resource))
  assert.notEqual(result.bottleneck!.resource, 'disk')
  assert.match(result.bottleneck!.detail, /Ни один вариант размещения не помещается/)
  assert.match(result.bottleneck!.detail, /Скорость не выводится: нет измерений/)

  const domains = new Map(result.memory!.domains.map(domain => [domain.id, domain]))
  assert.equal(domains.get('vram')!.status, 'short')
  assert.equal(domains.get('ram')!.status, 'short')
  assert.equal(domains.get('disk')!.status, 'fits')
  assert.ok(domains.get('vram')!.requiredBytes > 100 * GIB)
  assert.ok(domains.get('ram')!.requiredBytes > 100 * GIB)
  assert.match(domains.get('vram')!.note, /Полное размещение в VRAM/)
  assert.equal(result.memory!.loadPeak, undefined)

  assert.ok(result.improvements.length > 0)
  assert.ok(result.improvements.some(item => item.kind === 'model' && item.recommended))
  assert.ok(result.improvements.some(item => /Qwen3 32B|Mixtral/.test(item.title)))
  assert.match(result.summary, /не помещается/)
  assert.ok(result.warnings.some(warning => warning.includes('MoE')))
  assertNoSpeed(result)
  assertNotMagnitude(result)
})

test('нехватка памяти: предлагается меньшее квантование и меньшая модель', () => {
  const result = run({ variantId: 'qwen3-14b', quantizationId: 'fp16', hardware: { vramGB: 8, ramGB: 16 } })
  assert.equal(result.verdict, 'does_not_fit')
  const quant = result.improvements.find(item => item.kind === 'quantization')
  assert.ok(quant, 'ожидается рекомендация по квантованию')
  assert.equal(quant!.recommended, true)
  assert.match(quant!.title, /Q8_0/)
  assert.match(quant!.detail, /уменьшится/)
  assert.ok(result.improvements.some(item => item.kind === 'model' && item.recommended))
  assert.ok(result.bottleneck!.detail.includes('полное размещение в RAM'))
})

test('уменьшение контекста и квантование KV-кэша предлагаются, когда они меняют исход', () => {
  // 14B FP16: 8 ГБ VRAM + 22 ГБ RAM — при 8192 токенах не помещается, при 4096 помещается.
  const before = run({ variantId: 'qwen3-14b', quantizationId: 'fp16', hardware: { vramGB: 8, ramGB: 22 } })
  assert.equal(before.verdict, 'does_not_fit')

  const contextFix = before.improvements.find(item => item.kind === 'context')
  assert.ok(contextFix, 'ожидается рекомендация уменьшить контекст')
  assert.equal(contextFix!.recommended, true)
  assert.match(contextFix!.title, /Уменьшите контекст до/)
  assert.match(contextFix!.detail, /KV-кэш/)

  const kvFix = before.improvements.find(item => item.kind === 'kv-cache')
  assert.ok(kvFix, 'ожидается рекомендация квантовать KV-кэш')
  assert.equal(kvFix!.recommended, true)
  assert.match(kvFix!.detail, /вдвое/)

  // После уменьшения контекста до 4096 токенов модель действительно помещается (с выгрузкой).
  const after = run({ variantId: 'qwen3-14b', quantizationId: 'fp16', contextTokens: 4096, hardware: { vramGB: 8, ramGB: 22 } })
  assert.equal(after.verdict, 'fits_with_offload')
  assert.equal(after.placement?.mode, 'gpu+ram')
})

test('нехватка места на накопителе: памяти достаточно, но файл не помещается', () => {
  const result = run({ hardware: { freeDiskGB: 3 } })
  assert.equal(result.verdict, 'does_not_fit')
  assert.equal(result.placement?.mode, 'gpu')
  assert.equal(result.bottleneck?.resource, 'disk')
  assert.match(result.bottleneck?.title ?? '', /накопител/)
  assert.match(result.summary, /помещается в памяти, но не помещается на накопитель/)
  const disk = result.memory!.domains.find(domain => domain.id === 'disk')!
  assert.equal(disk.status, 'short')
  assert.equal(disk.remainingBytes, 3 * GIB - result.model!.weightsBytes)
  assert.ok(result.improvements.some(item => item.kind === 'storage' && item.recommended))
  assert.ok(result.improvements.some(item => item.kind === 'quantization' && /Q2_K/.test(item.title)))
  assert.ok(result.improvements.some(item => item.kind === 'model' && /Qwen3 4B/.test(item.title)))
  // Контекст и KV-кэш не должны предлагаться, когда проблема только в диске.
  assert.equal(result.improvements.some(item => item.kind === 'context'), false)
  assert.equal(result.improvements.some(item => item.kind === 'kv-cache'), false)
  assert.ok(result.warnings.some(warning => warning.includes('Памяти достаточно')))
})

/* ── 5. Недостаточно данных и валидация ─────────────────────────────────── */

test('«Недостаточно данных»: неизвестное оборудование и перечень недостающих параметров', () => {
  const result = assess(
    { variantId: 'qwen3-8b', quantizationId: 'q4_k_m', contextTokens: 8192 },
    { magnitude: MAGNITUDE_STUB, now: NOW },
  )
  assert.equal(result.verdict, 'insufficient_data')
  assert.equal(result.verdictLabel, 'Недостаточно данных')
  assert.equal(result.placement, undefined)
  assert.equal(result.memory, undefined)
  assert.equal(result.bottleneck, undefined)
  assert.equal(result.streaming, undefined)
  assert.equal(result.improvements.length, 0)
  assert.deepEqual(
    result.missing.map(item => item.field),
    ['hardware.os', 'hardware.vramGB', 'hardware.ramGB', 'hardware.cpuCores', 'hardware.storageType', 'hardware.freeDiskGB', 'runtime.backend'],
  )
  for (const item of result.missing) {
    assert.ok(item.label.length > 0)
    assert.ok(item.hint.length > 0)
  }
  assert.match(result.summary, /Недостаточно данных: заполните поля/)
  assert.ok(result.warnings.some(warning => warning.includes('Расчёт не выполнен')))
  // Веса можно показать как частичную информацию, но без KV и без вердикта о запуске.
  assert.equal(result.model?.variantId, 'qwen3-8b')
  assert.equal(result.model?.weightsBytes, Math.round((8_190_735_360 * 4.85) / 8))
  assert.equal(result.model?.kvCacheBytes, 1_207_959_552)
  assertNoSpeed(result)
  assertNotMagnitude(result)
})

test('«Недостаточно данных»: отсутствующий контекст не даёт KV-кэш; macOS не требует VRAM', () => {
  const noContext = assess(input({ contextTokens: null, hardware: { os: 'windows', vramGB: 12, ramGB: 32, cpuCores: 8, storageType: 'nvme', freeDiskGB: 200 } }), {
    magnitude: MAGNITUDE_STUB,
    now: NOW,
  })
  assert.equal(noContext.verdict, 'insufficient_data')
  assert.deepEqual(noContext.missing.map(item => item.field), ['contextTokens'])
  assert.equal(noContext.model?.contextTokens, 0)
  assert.equal(noContext.model?.kvCacheBytes, 0)
  assert.ok(noContext.warnings.some(warning => warning.includes('KV-кэш не рассчитан')))

  const macNoVram = assess(
    {
      variantId: 'llama-3.1-8b',
      quantizationId: 'q4_k_m',
      contextTokens: 8192,
      hardware: { os: 'macos', vramGB: null, ramGB: 16, cpuCores: 8, storageType: 'ssd', freeDiskGB: 100 },
      runtime: { backend: 'llama.cpp', streaming: 'auto' },
    },
    { magnitude: MAGNITUDE_STUB, now: NOW },
  )
  assert.equal(macNoVram.verdict, 'fits')
  assert.equal(macNoVram.missing.some(item => item.field === 'hardware.vramGB'), false)
  assert.equal(macNoVram.placement?.mode, 'unified')
  assert.deepEqual(macNoVram.memory!.domains.map(domain => domain.id), ['ram', 'disk'])

  // Если не указана ОС, VRAM числится среди недостающих (может понадобиться на Windows/Linux).
  const noOs = assess({ variantId: 'qwen3-8b', quantizationId: 'q4_k_m', contextTokens: 8192, hardware: { ramGB: 32 }, runtime: { backend: 'llama.cpp' } }, { magnitude: MAGNITUDE_STUB, now: NOW })
  assert.equal(noOs.verdict, 'insufficient_data')
  assert.ok(noOs.missing.some(item => item.field === 'hardware.vramGB'))
})

test('валидация: неизвестные идентификаторы и неверные типы — ошибка 400, а не выдуманный результат', () => {
  const cases: Array<{ raw: unknown; code: string; field?: string }> = [
    { raw: { variantId: 'no-such-model' }, code: 'unknown_variant', field: 'variantId' },
    { raw: { variantId: 'qwen3-8b', quantizationId: 'q9_9' }, code: 'unknown_quantization', field: 'quantizationId' },
    { raw: { variantId: 'qwen3-8b', runtime: { backend: 'tensorrt' } }, code: 'unknown_backend', field: 'runtime.backend' },
    { raw: { variantId: 'qwen3-8b', hardware: { os: 'solaris' } }, code: 'invalid_input', field: 'hardware.os' },
    { raw: { variantId: 'qwen3-8b', hardware: { vramGB: -1 } }, code: 'invalid_input', field: 'hardware.vramGB' },
    { raw: { variantId: 'qwen3-8b', hardware: { ramGB: 0 } }, code: 'invalid_input', field: 'hardware.ramGB' },
    { raw: { variantId: 'qwen3-8b', hardware: { cpuCores: 1.5 } }, code: 'invalid_input', field: 'hardware.cpuCores' },
    { raw: { variantId: 'qwen3-8b', contextTokens: '8192' }, code: 'invalid_input', field: 'contextTokens' },
    { raw: { variantId: 'qwen3-8b', contextTokens: 0 }, code: 'invalid_input', field: 'contextTokens' },
    { raw: { variantId: 'qwen3-8b', hardware: [] }, code: 'invalid_input', field: 'hardware' },
    { raw: { variantId: 'qwen3-8b', hardware: { freeDiskGB: -5 } }, code: 'invalid_input', field: 'hardware.freeDiskGB' },
    { raw: { variantId: 'qwen3-8b', runtime: { streaming: 'magic' } }, code: 'invalid_input', field: 'runtime.streaming' },
  ]
  for (const item of cases) {
    const validation = validateCalculatorInput(item.raw)
    assert.equal(validation.ok, false, `ожидалась ошибка для ${JSON.stringify(item.raw)}`)
    if (validation.ok) continue
    assert.equal(validation.status, 400)
    assert.equal(validation.code, item.code)
    if (item.field) assert.equal(validation.details?.field, item.field)
    assert.throws(
      () => assess(item.raw, { magnitude: MAGNITUDE_STUB }),
      (error: unknown) => {
        assert.ok(error instanceof CalculatorInputError)
        assert.equal(error.status, 400)
        assert.equal(error.code, item.code)
        return true
      },
    )
  }
  assert.equal(validateCalculatorInput(null).ok, false)
  assert.equal(validateCalculatorInput([]).ok, false)
})

test('несовместимые комбинации: ОС/формат/контекст/режим — честный вердикт unsupported', () => {
  const vllmOnWindows = run({ runtime: { backend: 'vllm', streaming: 'auto' } })
  assert.equal(vllmOnWindows.verdict, 'unsupported')
  assert.ok(vllmOnWindows.blockers.some(blocker => blocker.code === 'backend_os'))
  assert.ok(vllmOnWindows.blockers.some(blocker => blocker.code === 'quant_format'))
  assert.equal(vllmOnWindows.memory, undefined)
  assert.ok(vllmOnWindows.improvements.some(item => item.kind === 'backend' && item.recommended))
  assert.ok(vllmOnWindows.improvements.some(item => item.kind === 'quantization' && item.recommended))
  assert.ok(vllmOnWindows.warnings.some(warning => warning.includes('Память не оценивалась')))

  const vllmWithGguf = run({ hardware: { os: 'linux' }, runtime: { backend: 'vllm', streaming: 'auto' } })
  assert.equal(vllmWithGguf.verdict, 'unsupported')
  assert.deepEqual(vllmWithGguf.blockers.map(blocker => blocker.code), ['quant_format'])

  const vllmOnCpu = run({ hardware: { os: 'linux', vramGB: 0 }, runtime: { backend: 'vllm', streaming: 'auto' } })
  assert.equal(vllmOnCpu.verdict, 'unsupported')
  assert.ok(vllmOnCpu.blockers.some(blocker => blocker.code === 'vram_required'))

  const contextTooLong = run({ variantId: 'gemma-2-9b', contextTokens: 16_384 })
  assert.equal(contextTooLong.verdict, 'unsupported')
  assert.deepEqual(contextTooLong.blockers.map(blocker => blocker.code), ['context_limit'])
  assert.ok(contextTooLong.improvements.some(item => item.title.includes('8 192')))

  // MLX — только macOS и только MLX/safetensors-квантования.
  const mlxOnLinux = run({ hardware: { os: 'linux' }, runtime: { backend: 'mlx', streaming: 'auto' } })
  assert.equal(mlxOnLinux.verdict, 'unsupported')
  assert.ok(mlxOnLinux.blockers.some(blocker => blocker.code === 'backend_os'))

  const mlxMac = run({ variantId: 'qwen3-8b', quantizationId: 'fp16', hardware: { os: 'macos', vramGB: null, ramGB: 32, cpuCores: 8, storageType: 'ssd', freeDiskGB: 100 }, runtime: { backend: 'mlx', streaming: 'auto' } })
  assert.equal(mlxMac.verdict, 'fits')
  assert.equal(mlxMac.placement?.mode, 'unified')

  // vLLM + safetensors: FP16 на Linux.
  const vllm = run({ quantizationId: 'fp16', hardware: { os: 'linux', vramGB: 24, ramGB: 32, cpuCores: 16, storageType: 'nvme', freeDiskGB: 200 }, runtime: { backend: 'vllm', streaming: 'auto' } })
  assert.equal(vllm.verdict, 'fits')
  assert.equal(vllm.placement?.mode, 'gpu')
  assert.equal(vllm.streaming?.mmap.supported, false)
  assert.equal(vllm.streaming?.partialOffload.supported, true)
  assert.equal(vllm.streaming?.expertOffloadToRam.supported, false)
})

/* ── 6. Потоковая загрузка ──────────────────────────────────────────────── */

test('потоковая загрузка: возможности backend, mmap и выгрузка в RAM проверяются по конфигурации', () => {
  const base = run()
  assert.equal(base.streaming?.requested, 'auto')
  assert.equal(base.streaming?.mmap.supported, true)
  assert.equal(base.streaming?.partialOffload.supported, true)
  assert.equal(base.streaming?.expertOffloadToRam.supported, true)
  assert.equal(base.streaming?.expertStreamFromDisk.supported, false)
  assert.match(base.streaming!.expertStreamFromDisk.reason, /Magnitude/)
  assert.equal(base.streaming?.used, 'mmap')

  // Сетевое хранилище: mmap недоступен, но полное размещение в VRAM всё равно возможно.
  const networkAuto = run({ hardware: { storageType: 'network' } })
  assert.equal(networkAuto.streaming?.mmap.supported, false)
  assert.equal(networkAuto.streaming?.used, 'none')
  assert.equal(networkAuto.verdict, 'fits')
  assert.ok(networkAuto.streaming?.notes.some(note => note.includes('Сетевое хранилище')))

  // Явный запрос mmap на сетевом накопителе — отказ, а не тихая подмена.
  const networkMmap = run({ hardware: { storageType: 'network' }, runtime: { streaming: 'mmap' } })
  assert.equal(networkMmap.verdict, 'unsupported')
  assert.deepEqual(networkMmap.blockers.map(blocker => blocker.code), ['streaming_unsupported'])
  assert.equal(networkMmap.streaming?.mmap.supported, false)
  assert.equal(networkMmap.streaming?.used, 'unavailable')
  assert.ok(networkMmap.improvements.some(item => item.kind === 'streaming' && item.recommended))

  // vLLM: mmap весов нет; MLX: единая память, отдельной выгрузки в RAM нет.
  const vllm = run({ quantizationId: 'fp16', hardware: { os: 'linux', vramGB: 24, ramGB: 32, cpuCores: 16, storageType: 'nvme', freeDiskGB: 200 }, runtime: { backend: 'vllm', streaming: 'auto' } })
  assert.equal(vllm.streaming?.mmap.supported, false)
  assert.equal(vllm.streaming?.used, 'none')
  const mlx = run({ variantId: 'qwen3-8b', quantizationId: 'fp16', hardware: { os: 'macos', vramGB: null, ramGB: 32, cpuCores: 8, storageType: 'ssd', freeDiskGB: 100 }, runtime: { backend: 'mlx', streaming: 'auto' } })
  assert.equal(mlx.streaming?.partialOffload.supported, false)
  assert.match(mlx.streaming!.partialOffload.reason, /Единая память/)

  // HDD: mmap поддерживается, но с предупреждением о медленном накопителе.
  const hdd = run({ hardware: { storageType: 'hdd' }, runtime: { streaming: 'mmap' } })
  assert.equal(hdd.verdict, 'fits')
  assert.equal(hdd.streaming?.mmap.supported, true)
  assert.match(hdd.streaming!.mmap.reason, /HDD медленный/)
  assert.ok(hdd.streaming?.notes.some(note => note.includes('медленными')))

  // Ollama / LM Studio: выгрузка слоёв есть, отдельной выгрузки экспертов MoE — нет.
  const ollama = run({ runtime: { backend: 'ollama', streaming: 'auto' } })
  assert.equal(ollama.streaming?.expertOffloadToRam.supported, false)
  assert.equal(ollama.streaming?.partialOffload.supported, true)
  const lmStudio = run({ runtime: { backend: 'lm-studio', streaming: 'auto' } })
  assert.equal(lmStudio.streaming?.expertOffloadToRam.supported, false)
  assert.equal(lmStudio.streaming?.partialOffload.supported, true)
})

test('потоковая загрузка: 30B-A3B на 8 ГБ VRAM / 16 ГБ RAM — auto включает выгрузку, off — не помещается', () => {
  const auto = run({ variantId: 'qwen3-30b-a3b', hardware: { vramGB: 8, ramGB: 16 } })
  assert.equal(auto.verdict, 'fits_with_offload')
  assert.equal(auto.placement?.mode, 'gpu+ram')
  assert.equal(auto.streaming?.used, 'partial-offload')
  assert.equal(auto.placement?.kvDomain, 'vram')
  assert.ok(auto.placement!.vramWeightBytes > 0)
  assert.ok(auto.placement!.ramWeightBytes > 0)
  assert.equal(auto.placement!.vramWeightBytes + auto.placement!.ramWeightBytes, auto.model!.weightsBytes)
  const vram = auto.memory!.domains.find(domain => domain.id === 'vram')!
  const ram = auto.memory!.domains.find(domain => domain.id === 'ram')!
  assert.equal(vram.status, 'fits')
  assert.equal(ram.status, 'fits')
  assert.ok(vram.remainingBytes! >= 0)
  assert.ok(ram.remainingBytes! >= 0)
  assert.ok(auto.streaming?.notes.some(note => note.includes('частичной выгрузкой')))
  assert.ok(auto.improvements.some(item => item.kind === 'memory' && /VRAM/.test(item.title)))

  const off = run({ variantId: 'qwen3-30b-a3b', hardware: { vramGB: 8, ramGB: 16 }, runtime: { streaming: 'off' } })
  assert.equal(off.verdict, 'does_not_fit')
  assert.equal(off.placement, undefined)
  assert.equal(off.streaming?.used, 'none')
  assert.ok(off.bottleneck!.detail.includes('Только резидентно'))
  const enable = off.improvements.find(item => item.id === 'enable-streaming')
  assert.ok(enable, 'ожидается рекомендация разрешить выгрузку в RAM')
  assert.equal(enable!.recommended, true)
  assert.match(enable!.detail, /помещается с частичной выгрузкой/)

  // streamed expert bank Magnitude недоступен: запрос expert-stream не делает модель помещающейся.
  const expertStream = run({ variantId: 'qwen3-30b-a3b', hardware: { vramGB: 8, ramGB: 16 }, runtime: { streaming: 'expert-stream' } })
  assert.equal(expertStream.verdict, 'fits_with_offload')
  assert.equal(expertStream.streaming?.expertStreamFromDisk.supported, false)
  assert.ok(expertStream.warnings.some(warning => warning.includes('Потоковая загрузка экспертов с диска недоступна')))
  assert.ok(expertStream.improvements.some(item => item.id === 'expert-stream-unavailable'))
  assert.match(expertStream.improvements.find(item => item.id === 'expert-stream-unavailable')!.detail, /ExecutorCosts/)

  // Если памяти не хватает даже с выгрузкой, expert-stream даёт does_not_fit и used='unavailable'.
  const expertStreamFail = run({ variantId: 'qwen3-30b-a3b', hardware: { vramGB: 8, ramGB: 8 }, runtime: { streaming: 'expert-stream' } })
  assert.equal(expertStreamFail.verdict, 'does_not_fit')
  assert.equal(expertStreamFail.streaming?.used, 'unavailable')
  assert.ok(expertStreamFail.streaming?.notes.some(note => note.includes('Диск не считается памятью')))
})

test('mmap не превращается в фиктивное «помещается»: при нехватке памяти вердикт остаётся does_not_fit', () => {
  const tight = run({ variantId: 'qwen3-14b', quantizationId: 'fp16', hardware: { vramGB: 8, ramGB: 16 }, runtime: { streaming: 'mmap' } })
  assert.equal(tight.verdict, 'does_not_fit')
  assert.equal(tight.placement, undefined)
  assert.equal(tight.streaming?.mmap.supported, true)
  assert.equal(tight.streaming?.used, 'none')
  assert.ok(tight.bottleneck!.detail.includes('Ни один вариант размещения не помещается'))
  assertNoSpeed(tight)
})

/* ── 7. Скорость не выдумывается ────────────────────────────────────────── */

test('скорость не выводится ни в одном исходе (fits / offload / does_not_fit / insufficient / unsupported)', () => {
  const results = [
    run(),
    run({ variantId: 'qwen3-30b-a3b', hardware: { vramGB: 8, ramGB: 16 } }),
    run({ variantId: 'qwen3-235b-a22b' }),
    assess({ variantId: 'qwen3-8b' }, { magnitude: MAGNITUDE_STUB, now: NOW }),
    run({ runtime: { backend: 'vllm', streaming: 'auto' } }),
  ]
  for (const result of results) {
    assert.equal(result.speed.available, false)
    assert.equal(result.speed.reason, 'Скорость не выводится: нет измерений.')
    const serialized = JSON.stringify(result)
    assert.equal(/tokensPerSecond|tokens_per_second|tokens\/s|"speed":\{[^}]*"value"/.test(serialized), false)
  }
})

/* ── 8. Адаптер Magnitude ────────────────────────────────────────────────── */

const MAGNITUDE_HELP = `magnitude-assess --device auto|metal|cuda|vulkan|cpu --kernels DIR [--storage DIR] [--seconds 10] [--depths 25000,50000,75000] TARGET.gguf\n`

const FITS_RECORD = JSON.stringify({
  _tag: 'Fits',
  model: 'C:/models/qwen3-8b-q4_k_m.gguf',
  servedContextTokens: 8192,
  memory: [{ memoryDomainId: 'system', capacityBytes: 32 * GIB, requiredBytes: 6 * GIB, remainingBytes: 26 * GIB }],
  memoryBreakdown: { weightsBytes: 4_965_633_312, contextBytes: 1_207_959_552, overheadBytes: 1_342_177_280 },
  placement: { deviceBytes: 6_515_770_144, hostBytes: 536_870_912, diskBytes: 0 },
  residency: { _tag: 'Resident', performance: { _tag: 'Unavailable', reason: 'pending' } },
  contextLimit: 40960,
})

const DOES_NOT_FIT_RECORD = JSON.stringify({
  _tag: 'DoesNotFit',
  model: 'C:/models/qwen3-235b-a22b-q4_k_m.gguf',
  shortfallContextTokens: 8192,
  memory: [],
  limitingResource: 'system',
  deficitBytes: 123456,
})

const UNSUPPORTED_RECORD = JSON.stringify({
  _tag: 'Unsupported',
  model: 'C:/models/unknown.gguf',
  reasons: ['Architecture'],
  detail: 'unsupported family',
})

function okResult(stdout: string, code = 0, stderr = ''): MagnitudeCommandResult {
  return { code, stdout, stderr, timedOut: false, durationMs: 1 }
}

test('Magnitude: без бинарника и Rust-тулчейна статус unavailable с точной причиной', async () => {
  let runnerCalls = 0
  const adapter = createMagnitudeAdapter({
    binPath: '',
    env: {},
    findTool: () => false,
    exists: () => false,
    isFile: () => false,
    runner: async () => {
      runnerCalls += 1
      return okResult('')
    },
    now: () => new Date(NOW),
  })
  assert.equal(adapter.commit, MAGNITUDE_COMMIT)
  assert.equal(adapter.license, 'Apache-2.0')
  assert.equal(adapter.repository, 'https://github.com/magnitudedev/magnitude')

  const status = await adapter.probe()
  assert.equal(status.engine, 'magnitude')
  assert.equal(status.available, false)
  assert.equal(status.status, 'unavailable')
  assert.equal(status.commit, MAGNITUDE_COMMIT)
  assert.equal(status.license, 'Apache-2.0')
  assert.match(status.repository, /github\.com\/magnitudedev\/magnitude/)
  assert.equal(status.binary.configured, false)
  assert.equal(status.binary.probeAttempted, false)
  assert.equal(status.binary.probed, false)
  assert.equal(runnerCalls, 0, 'без MAGNITUDE_ASSESS_BIN вызов не выполняется')

  assert.match(status.reason, /cargo/)
  assert.match(status.reason, /rustc/)
  assert.match(status.reason, /1\.91\.1/)
  assert.match(status.reason, /MAGNITUDE_ASSESS_BIN/)
  assert.match(status.reason, /dequant-reference, не Magnitude/)
  assert.equal(status.readyForAssess, false)
  assert.ok(status.missingForAssess.includes('MAGNITUDE_ASSESS_BIN (рабочий бинарник magnitude-assess)'))
  assert.ok(status.missingForAssess.includes('MAGNITUDE_ASSESS_GGUF'))
  assert.ok(status.missingForAssess.includes('MAGNITUDE_ASSESS_KERNELS'))
  assert.equal(status.build.cargoFound, false)
  assert.equal(status.build.rustcFound, false)
  assert.match(status.build.note, /1\.91\.1/)
  assert.match(status.build.note, /ExecutorCosts/)
  assert.match(status.invocation.usage, /magnitude-assess --device/)
  assert.match(status.invocation.usage, /--kernels DIR/)
  assert.ok(status.checks.some(check => check.id === 'build-toolchain' && check.ok === false))
  assert.ok(status.checks.some(check => check.id === 'binary-configured' && check.ok === false))
  assert.ok(status.checks.some(check => check.id === 'probe' && check.ok === false))
  assert.equal(status.checkedAt, NOW)
})

test('Magnitude: заданный, но отсутствующий/неверный бинарник — unavailable без выдуманных результатов', async () => {
  let runnerCalls = 0
  const runner: MagnitudeCommandRunner = async () => {
    runnerCalls += 1
    return okResult('')
  }

  const missing = await createMagnitudeAdapter({
    binPath: 'C:/definitely/missing/magnitude-assess.exe',
    env: {},
    findTool: () => true,
    exists: () => false,
    isFile: () => false,
    runner,
  }).probe()
  assert.equal(missing.available, false)
  assert.equal(missing.binary.configured, true)
  assert.equal(missing.binary.exists, false)
  assert.equal(missing.binary.probeAttempted, false)
  assert.match(missing.reason, /не найден/)
  assert.equal(runnerCalls, 0)

  const notAFile = await createMagnitudeAdapter({
    binPath: 'C:/some/dir',
    env: {},
    findTool: () => true,
    exists: () => true,
    isFile: () => false,
    runner,
  }).probe()
  assert.equal(notAFile.available, false)
  assert.equal(notAFile.binary.exists, false)
  assert.equal(notAFile.binary.probeAttempted, false)
  assert.match(notAFile.reason, /не является файлом/)
  assert.equal(runnerCalls, 0)
})

test('Magnitude: бинарник отвечает на --help — available, но готовность к оценке требует GGUF и измерений', async () => {
  const calls: Array<{ bin: string; args: string[]; timeoutMs: number }> = []
  const runner: MagnitudeCommandRunner = async (bin, args, options) => {
    calls.push({ bin, args, timeoutMs: options.timeoutMs })
    return okResult(MAGNITUDE_HELP)
  }
  const adapter = createMagnitudeAdapter({
    binPath: 'C:/magnitude/magnitude-assess.exe',
    env: {},
    findTool: tool => tool === 'cargo',
    exists: () => true,
    isFile: () => true,
    runner,
    probeTimeoutMs: 1234,
  })
  const status = await adapter.probe()
  assert.equal(status.available, true)
  assert.equal(status.status, 'available')
  assert.equal(status.binary.configured, true)
  assert.equal(status.binary.probeAttempted, true)
  assert.equal(status.binary.probed, true)
  assert.deepEqual(calls, [{ bin: 'C:/magnitude/magnitude-assess.exe', args: ['--help'], timeoutMs: 1234 }])
  assert.ok(status.checks.some(check => check.id === 'probe' && check.ok === true))
  assert.ok(status.checks.some(check => check.id === 'build-toolchain' && check.ok === false))
  assert.equal(status.build.cargoFound, true)
  assert.equal(status.build.rustcFound, false)
  assert.equal(status.readyForAssess, false)
  assert.equal(status.available, true)
  assert.match(status.reason, /найден/)
  assert.match(status.reason, /не хватает/)
  assert.match(status.reason, /MAGNITUDE_ASSESS_GGUF/)
  assert.match(status.reason, /dequant-reference, не Magnitude/)
})

test('Magnitude: --help с мусором, ненулевым кодом и таймаутом не подтверждает бинарник', async () => {
  const base = {
    binPath: 'C:/magnitude/magnitude-assess.exe',
    env: {},
    findTool: () => true,
    exists: () => true,
    isFile: () => true,
  }
  const junk = await createMagnitudeAdapter({ ...base, runner: async () => okResult('usage: something else --device\n') }).probe()
  assert.equal(junk.available, false)
  assert.match(junk.reason, /не подтвердил/)
  assert.match(junk.reason, /не похож на magnitude-assess/)
  assert.ok(junk.checks.some(check => check.id === 'probe' && check.ok === false))

  const nonzero = await createMagnitudeAdapter({ ...base, runner: async () => okResult('', 2, 'boom\n') }).probe()
  assert.equal(nonzero.available, false)
  assert.match(nonzero.reason, /код выхода 2/)
  assert.match(nonzero.reason, /boom/)

  const timedOut = await createMagnitudeAdapter({ ...base, runner: async () => ({ code: null, stdout: '', stderr: '', timedOut: true, durationMs: 5 }) }).probe()
  assert.equal(timedOut.available, false)
  assert.match(timedOut.reason, /таймаут/)

  const spawnError = await createMagnitudeAdapter({ ...base, runner: async () => ({ code: null, stdout: '', stderr: '', timedOut: false, error: 'ENOENT', durationMs: 1 }) }).probe()
  assert.equal(spawnError.available, false)
  assert.match(spawnError.reason, /ENOENT/)
})

test('Magnitude: зависший runner ограничен таймаутом адаптера', async () => {
  const started = Date.now()
  const adapter = createMagnitudeAdapter({
    binPath: 'C:/magnitude/magnitude-assess.exe',
    env: {},
    findTool: () => true,
    exists: () => true,
    isFile: () => true,
    probeTimeoutMs: 30,
    runner: () => new Promise<MagnitudeCommandResult>(() => {}),
  })
  const status = await adapter.probe()
  assert.equal(status.available, false)
  assert.equal(status.binary.probeAttempted, true)
  assert.match(status.reason, /таймаут/)
  assert.ok(Date.now() - started < 3000, 'probe должен завершиться по таймауту, а не висеть')
})

test('Magnitude: runMagnitudeCommand реально ограничивает процесс по времени и возвращает вывод', async () => {
  const quick = await runMagnitudeCommand(process.execPath, ['-e', 'console.log("magnitude-ok")'], { timeoutMs: 5000 })
  assert.equal(quick.timedOut, false)
  assert.equal(quick.code, 0)
  assert.match(quick.stdout, /magnitude-ok/)

  const started = Date.now()
  const slow = await runMagnitudeCommand(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], { timeoutMs: 120 })
  assert.equal(slow.timedOut, true)
  assert.ok(Date.now() - started < 3000, 'дочерний процесс должен быть убит по таймауту')
})

test('Magnitude: безопасный разбор JSON-записей оценки', () => {
  const parsed = parseMagnitudeAssessOutput([`[log] measuring`, FITS_RECORD, 'not json', DOES_NOT_FIT_RECORD, UNSUPPORTED_RECORD, ''].join('\n'))
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  assert.equal(parsed.models.length, 3)
  assert.deepEqual(parsed.models.map(model => model._tag), ['Fits', 'DoesNotFit', 'Unsupported'])
  assert.equal(parsed.models[0].servedContextTokens, 8192)

  // Посторонние строки игнорируются, но без валидных записей — ошибка.
  const empty = parseMagnitudeAssessOutput('magnitude-assess: measuring this machine\nno json here\n')
  assert.equal(empty.ok, false)
  if (!empty.ok) assert.match(empty.error, /нет JSON-записей/)

  const badTag = parseMagnitudeAssessOutput('{"_tag":"Unknown"}\n')
  assert.equal(badTag.ok, false)
  if (!badTag.ok) assert.match(badTag.error, /неизвестный _tag/)

  const badFits = parseMagnitudeAssessOutput('{"_tag":"Fits","model":"x.gguf"}\n')
  assert.equal(badFits.ok, false)
  if (!badFits.ok) assert.match(badFits.error, /memoryBreakdown/)

  const badJson = parseMagnitudeAssessOutput('{oops}\n')
  assert.equal(badJson.ok, false)
  if (!badJson.ok) assert.match(badJson.error, /не является JSON/)
})

test('Magnitude: buildMagnitudeArgs собирает аргументы реального CLI', () => {
  const args = buildMagnitudeArgs({ ggufPath: 'C:/models/qwen.gguf', kernelsDir: 'C:/cache/kernels', device: 'cuda', depths: [4096, 8192], contextTokens: 8192, sequences: 1, seconds: 10 })
  assert.deepEqual(args, ['--device', 'cuda', '--kernels', 'C:/cache/kernels', '--seconds', '10', '--depths', '4096,8192', '--sequences', '1', '--context', '8192', 'C:/models/qwen.gguf'])
  const minimal = buildMagnitudeArgs({ ggufPath: 'model.gguf', kernelsDir: 'kernels' })
  assert.deepEqual(minimal, ['--device', 'auto', '--kernels', 'kernels', 'model.gguf'])
  assert.equal(isMagnitudeHelp(MAGNITUDE_HELP), true)
  assert.equal(isMagnitudeHelp('node --help'), false)
})

test('Magnitude assess: без GGUF/измерений и без бинарника — честный отказ, runner не вызывается', async () => {
  let runnerCalls = 0
  const runner: MagnitudeCommandRunner = async () => {
    runnerCalls += 1
    return okResult(FITS_RECORD)
  }
  const adapter = createMagnitudeAdapter({ binPath: '', env: {}, findTool: () => false, exists: () => false, isFile: () => false, runner })
  const noBin = await adapter.assess({ ggufPath: 'C:/models/qwen.gguf', kernelsDir: 'C:/cache/kernels' })
  assert.equal(noBin.ok, false)
  assert.equal(noBin.status, 'unavailable')
  assert.match(noBin.reason, /MAGNITUDE_ASSESS_BIN/)
  assert.equal(noBin.models.length, 0)
  assert.equal(noBin.invocation, null)
  assert.equal(runnerCalls, 0)

  const invalid = await adapter.assess({ ggufPath: '', kernelsDir: 'C:/cache/kernels' })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.status, 'unavailable')
  assert.match(invalid.reason, /ggufPath/)

  const withBin = createMagnitudeAdapter({
    binPath: 'C:/magnitude/magnitude-assess.exe',
    env: {},
    exists: p => p === 'C:/magnitude/magnitude-assess.exe' || p === 'C:/models/qwen.gguf',
    isFile: () => true,
    runner,
  })
  const noGguf = await withBin.assess({ ggufPath: 'C:/missing/model.gguf', kernelsDir: 'C:/cache/kernels' })
  assert.equal(noGguf.ok, false)
  assert.equal(noGguf.status, 'unavailable')
  assert.match(noGguf.reason, /GGUF-файл не найден/)
  assert.equal(runnerCalls, 0)
  const noKernels = await withBin.assess({ ggufPath: 'C:/models/qwen.gguf', kernelsDir: 'C:/missing/kernels' })
  assert.equal(noKernels.ok, false)
  assert.match(noKernels.reason, /каталог измерений не найден/)
  assert.equal(runnerCalls, 0)
})

test('Magnitude assess: реальный запуск через runner с таймаутом и разбором; ошибки не маскируются', async () => {
  // Временный каталог — внутри рабочей папки проекта: в некоторых песочницах
  // системный %TEMP% может быть недоступен для записи (Node 22 mkdtemp EPERM).
  const tempBase = path.join(process.cwd(), '.tmp')
  mkdirSync(tempBase, { recursive: true })
  const dir = mkdtempSync(path.join(tempBase, 'dequant-magnitude-'))
  try {
    const binPath = path.join(dir, 'magnitude-assess.exe')
    const ggufPath = path.join(dir, 'model.gguf')
    const kernelsDir = path.join(dir, 'kernels')
    writeFileSync(binPath, 'not a real binary; runner is injected')
    writeFileSync(ggufPath, 'GGUF')
    mkdirSync(kernelsDir)

    const calls: Array<{ bin: string; args: string[]; timeoutMs: number }> = []
    const runner: MagnitudeCommandRunner = async (bin, args, options) => {
      calls.push({ bin, args, timeoutMs: options.timeoutMs })
      return okResult(`${FITS_RECORD}\n`, 0, 'magnitude-assess: measured\n')
    }
    const adapter = createMagnitudeAdapter({ binPath, env: {}, findTool: () => true, runner, assessTimeoutMs: 4321 })

    const result = await adapter.assess({ ggufPath, kernelsDir, device: 'cuda', depths: [4096, 8192], contextTokens: 8192, seconds: 10 })
    assert.equal(result.ok, true)
    assert.equal(result.status, 'completed')
    assert.equal(result.models.length, 1)
    assert.equal(result.models[0]._tag, 'Fits')
    assert.match(result.reason, /вернул 1 запис/)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].bin, binPath)
    assert.equal(calls[0].timeoutMs, 4321)
    assert.deepEqual(calls[0].args, ['--device', 'cuda', '--kernels', kernelsDir, '--seconds', '10', '--depths', '4096,8192', '--context', '8192', ggufPath])
    assert.deepEqual(result.invocation, [binPath, ...calls[0].args])
    assert.equal(result.raw.code, 0)
    assert.match(result.raw.stderr, /measured/)
    assert.ok(result.durationMs >= 0)

    // Ненулевой код выхода.
    const failing = createMagnitudeAdapter({ binPath, env: {}, findTool: () => true, runner: async () => okResult('', 1, 'no measurements: missing evidence\n') })
    const failed = await failing.assess({ ggufPath, kernelsDir })
    assert.equal(failed.ok, false)
    assert.equal(failed.status, 'failed')
    assert.match(failed.reason, /кодом 1/)
    assert.match(failed.reason, /no measurements/)
    assert.equal(failed.models.length, 0)

    // Таймаут.
    const slow = createMagnitudeAdapter({ binPath, env: {}, findTool: () => true, runner: async () => ({ code: null, stdout: '', stderr: '', timedOut: true, durationMs: 9 }) })
    const timedOut = await slow.assess({ ggufPath, kernelsDir })
    assert.equal(timedOut.ok, false)
    assert.equal(timedOut.status, 'failed')
    assert.match(timedOut.reason, /таймаут/)

    // Неразбираемый вывод.
    const junk = createMagnitudeAdapter({ binPath, env: {}, findTool: () => true, runner: async () => okResult('hello, not json\n') })
    const unparsed = await junk.assess({ ggufPath, kernelsDir })
    assert.equal(unparsed.ok, false)
    assert.equal(unparsed.status, 'failed')
    assert.match(unparsed.reason, /Не удалось разобрать/)
    assert.equal(unparsed.models.length, 0)

    // Некорректный запрос не доходит до runner.
    let callsAfterInvalid = 0
    const strict = createMagnitudeAdapter({ binPath, env: {}, findTool: () => true, runner: async () => { callsAfterInvalid += 1; return okResult(FITS_RECORD) } })
    const badDepths = await strict.assess({ ggufPath, kernelsDir, depths: [0, -1] })
    assert.equal(badDepths.ok, false)
    assert.equal(badDepths.status, 'unavailable')
    assert.match(badDepths.reason, /depths/)
    const badDevice = await strict.assess({ ggufPath, kernelsDir, device: 'tpu' as never })
    assert.equal(badDevice.ok, false)
    assert.match(badDevice.reason, /устройство/)
    assert.equal(callsAfterInvalid, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

/* ── 9. API через registerCalculatorRoutes ───────────────────────────────── */

test('API: GET /api/calculator/variants отдаёт каталог, engine dequant-reference и статус Magnitude', async () => {
  const server = await startRouterServer(registerCalculatorRoutes)
  try {
    const response = await api<Record<string, any>>(server.url, '/api/calculator/variants')
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type') ?? '', /application\/json/)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.body.engine, 'dequant-reference')
    assert.match(response.body.engineLabel, /dequant-reference/)
    assert.equal(response.body.catalog.variants.length, 10)
    assert.equal(response.body.catalog.variants.some((variant: any) => variant.architecture === 'moe'), true)
    assert.equal(response.body.catalog.quantizations.length, 13)
    assert.equal(response.body.catalog.checkedAt, '2026-12-18')
    assert.ok(response.body.catalog.notes.length > 0)

    const magnitude = response.body.magnitude
    assert.equal(magnitude.engine, 'magnitude')
    assert.equal(magnitude.available, false)
    assert.equal(magnitude.status, 'unavailable')
    assert.equal(magnitude.commit, MAGNITUDE_COMMIT)
    assert.equal(magnitude.license, 'Apache-2.0')
    assert.match(magnitude.reason, /dequant-reference, не Magnitude/)
    assert.match(magnitude.reason, /MAGNITUDE_ASSESS_BIN/)
    assert.equal(magnitude.binary.configured, false)
    assert.equal(magnitude.binary.probeAttempted, false)
    assert.equal(magnitude.readyForAssess, false)
    assert.ok(Array.isArray(magnitude.checks))
    assert.ok(magnitude.checks.some((check: any) => check.id === 'probe' && check.ok === false))
    assert.match(magnitude.invocation.usage, /magnitude-assess --device/)

    // В каталоге нет выдуманных данных Magnitude.
    assert.equal(JSON.stringify(response.body.catalog).includes('_tag'), false)
  } finally {
    await server.close()
  }
})

test('API: POST /api/calculator/assess — успешный расчёт, нехватка памяти и «Недостаточно данных»', async () => {
  const server = await startRouterServer(registerCalculatorRoutes)
  try {
    const ok = await api<CalculatorResult>(server.url, '/api/calculator/assess', { body: BASE_INPUT })
    assert.equal(ok.status, 200)
    assert.equal(ok.body.engine, 'dequant-reference')
    assert.equal(ok.body.isMagnitude, false)
    assert.equal(ok.body.magnitudeUsed, false)
    assert.equal(ok.body.verdict, 'fits')
    assert.equal(ok.body.verdictLabel, 'Помещается')
    assert.equal(ok.body.placement?.mode, 'gpu')
    assert.equal(ok.body.magnitude.engine, 'magnitude')
    assert.equal(ok.body.magnitude.status, 'unavailable')
    assert.equal(ok.body.speed.available, false)
    assert.equal(ok.body.speed.reason, 'Скорость не выводится: нет измерений.')
    assert.equal(JSON.stringify(ok.body).includes('tokensPerSecond'), false)
    assert.equal(ok.body.engine, 'dequant-reference')
    assert.equal(ok.body.magnitude.engine, 'magnitude')
    assert.deepEqual(ok.body.missing, [])
    assert.equal('hardware' in ok.body, false, 'профиль сервера не подставляется вместо компьютера пользователя')

    const insufficient = await api<CalculatorResult>(server.url, '/api/calculator/assess', { body: { variantId: 'qwen3-8b', hardware: { os: 'windows' } } })
    assert.equal(insufficient.status, 200)
    assert.equal(insufficient.body.verdict, 'insufficient_data')
    assert.equal(insufficient.body.verdictLabel, 'Недостаточно данных')
    assert.ok(insufficient.body.missing.some(item => item.field === 'hardware.ramGB'))
    assert.ok(insufficient.body.missing.some(item => item.field === 'hardware.vramGB'))
    assert.equal(insufficient.body.memory, undefined)
    assert.equal(insufficient.body.placement, undefined)
    assert.equal(insufficient.body.speed.available, false)

    const tooBig = await api<CalculatorResult>(server.url, '/api/calculator/assess', { body: input({ variantId: 'qwen3-235b-a22b' }) })
    assert.equal(tooBig.status, 200)
    assert.equal(tooBig.body.verdict, 'does_not_fit')
    assert.ok(['vram', 'ram'].includes(tooBig.body.bottleneck!.resource))
    assert.ok(tooBig.body.improvements.length > 0)

    const offload = await api<CalculatorResult>(server.url, '/api/calculator/assess', { body: input({ variantId: 'qwen3-30b-a3b', hardware: { vramGB: 8, ramGB: 16 } }) })
    assert.equal(offload.status, 200)
    assert.equal(offload.body.verdict, 'fits_with_offload')
    assert.equal(offload.body.streaming?.used, 'partial-offload')

    // Ошибка входа: неизвестный вариант — 400, а не «Недостаточно данных».
    const unknown = await api<{ error: { code: string; message: string; field?: string; allowed?: string[] } }>(server.url, '/api/calculator/assess', { body: { ...BASE_INPUT, variantId: 'unknown-model' } })
    assert.equal(unknown.status, 400)
    assert.equal(unknown.body.error.code, 'unknown_variant')
    assert.equal(unknown.body.error.field, 'variantId')
    assert.ok(unknown.body.error.allowed?.includes('qwen3-8b'))

    const badType = await api<{ error: { code: string; field?: string } }>(server.url, '/api/calculator/assess', { body: { ...BASE_INPUT, contextTokens: '8192' } })
    assert.equal(badType.status, 400)
    assert.equal(badType.body.error.code, 'invalid_input')
    assert.equal(badType.body.error.field, 'contextTokens')

    const badJson = await api<{ error: { code: string } }>(server.url, '/api/calculator/assess', { method: 'POST', body: '{bad json', headers: { 'Content-Type': 'application/json' } })
    assert.equal(badJson.status, 400)
    assert.equal(badJson.body.error.code, 'invalid_json')

    const notObject = await api<{ error: { code: string } }>(server.url, '/api/calculator/assess', { body: [] })
    assert.equal(notObject.status, 400)
    assert.equal(notObject.body.error.code, 'invalid_body')

    const wrongMethod = await api(server.url, '/api/calculator/assess')
    assert.equal(wrongMethod.status, 404)
  } finally {
    await server.close()
  }
})

test('API: MAGNITUDE_ASSESS_BIN задан — сервер реально пытается вызвать бинарник и честно сообщает статус', async () => {
  // 1) Несуществующий путь: вызов не выполняется, причина — «не найден».
  const missingBin = path.join(tmpdir(), 'dequant-missing-magnitude-assess-xyz.exe')
  rmSync(missingBin, { force: true })
  const missingServer = await startRouterServer(registerCalculatorRoutes, { MAGNITUDE_ASSESS_BIN: missingBin })
  try {
    const response = await api<Record<string, any>>(missingServer.url, '/api/calculator/variants')
    assert.equal(response.status, 200)
    const magnitude = response.body.magnitude
    assert.equal(magnitude.binary.configured, true)
    assert.equal(magnitude.binary.path, missingBin)
    assert.equal(magnitude.binary.exists, false)
    assert.equal(magnitude.binary.probeAttempted, false)
    assert.equal(magnitude.available, false)
    assert.match(magnitude.reason, /не найден/)
    assert.equal(magnitude.commit, MAGNITUDE_COMMIT)
  } finally {
    await missingServer.close()
  }

  // 2) Реальный process.execPath (node) в роли бинарника: `node --help` отвечает,
  //    но это не magnitude-assess — адаптер обязан это распознать.
  const nodeServer = await startRouterServer(registerCalculatorRoutes, { MAGNITUDE_ASSESS_BIN: process.execPath })
  try {
    const response = await api<Record<string, any>>(nodeServer.url, '/api/calculator/variants')
    assert.equal(response.status, 200)
    const magnitude = response.body.magnitude
    assert.equal(magnitude.binary.configured, true)
    assert.equal(magnitude.binary.exists, true)
    assert.equal(magnitude.binary.probeAttempted, true)
    assert.equal(magnitude.binary.probed, true)
    assert.equal(magnitude.available, false)
    assert.equal(magnitude.status, 'unavailable')
    assert.match(magnitude.reason, /не подтвердил/)
    assert.ok(magnitude.checks.some((check: any) => check.id === 'probe' && check.ok === false))
    // Оценка dequant-reference при этом продолжает работать и не зависит от Magnitude.
    const assessed = await api<CalculatorResult>(nodeServer.url, '/api/calculator/assess', { body: BASE_INPUT })
    assert.equal(assessed.status, 200)
    assert.equal(assessed.body.engine, 'dequant-reference')
    assert.equal(assessed.body.magnitude.available, false)
    assert.equal(assessed.body.verdict, 'fits')
  } finally {
    await nodeServer.close()
  }
})

/* ── 10. Конфигурация ───────────────────────────────────────────────────── */

test('конфигурация: MAGNITUDE_ASSESS_BIN и ревизия Magnitude подхватываются из окружения', () => {
  const config = loadConfig({ NODE_ENV: 'test', MAGNITUDE_ASSESS_BIN: '/opt/magnitude/bin/magnitude-assess' }, { cwd: process.cwd() })
  assert.equal(config.calculator.magnitudeBin, '/opt/magnitude/bin/magnitude-assess')
  assert.equal(config.calculator.magnitudeCommit, MAGNITUDE_COMMIT)
  assert.equal(config.calculator.magnitudeCommit, '7132818c0645d32422e8725c2b9d71d71d10bbe3')
  assert.equal(config.calculator.magnitudeLicense, 'Apache-2.0')
  assert.equal(loadConfig({ NODE_ENV: 'test' }, { cwd: process.cwd() }).calculator.magnitudeBin, '')
})
