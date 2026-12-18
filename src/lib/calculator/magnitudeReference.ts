/**
 * Справочная оценка `dequant-reference` для выбранной видеокарты, когда
 * Magnitude считать не может (он считает только для ЭТОГО ПК).
 *
 * Что здесь честно:
 *  - потребность в памяти (веса / контекст / накладные расходы) берётся из
 *    реальной оценки Magnitude для этого ПК (`magnitude models show --json`);
 *  - проверка ёмкости выбранной видеокарты, RAM и диска — прозрачная
 *    справочная эвристика dequant-reference (ниже перечислены все правила);
 *  - скорость для другой видеокарты не оценивается;
 *  - результат помечается `engine: 'dequant-reference'` и НЕ выдаётся за
 *    Magnitude.
 *
 * Модуль чистый (без DOM/Node API) — используется сервером и UI.
 */

import { GIB } from './assumptions.ts'
import { calculatorCatalog, getQuantization, getVariant } from './catalog.ts'
import { formatBytes, formatGiBNumber } from './format.ts'
import type { NormalizedCalculatorInput, OperatingSystem } from './types.ts'
import type {
  MagnitudeGpuOption,
  MagnitudeReferenceDomain,
  MagnitudeReferenceEstimate,
  MagnitudeVersion,
  MagnitudeVersionAssessment,
} from './magnitudeTypes.ts'

/** Правила справочного пересчёта — попадают в ответ API и показываются на странице. */
export const MAGNITUDE_REFERENCE_RULES: string[] = [
  'Magnitude считает только для этого ПК; для выбранной (другой) видеокарты это справочная оценка dequant-reference, а не расчёт Magnitude.',
  'Потребность в памяти (веса, контекст, накладные расходы) — из реальной оценки Magnitude для этого ПК (`magnitude models show --json`). Для другой видеокарты она не пересчитывается движком Magnitude.',
  'Ёмкость выбранной видеокарты сравнивается с потребностью модели: если всей памяти хватает в VRAM — «помещается в VRAM».',
  'Если Magnitude на этом ПК считает, что модель помещается, а выбранная видеокарта не меньше установленной, считаем, что она помещается не хуже: Resident → в VRAM, Streamed → с выгрузкой в RAM.',
  'Если выбранная видеокарта меньше установленной, допускается частичная выгрузка в RAM этого ПК: свободно RAM минус системная потребность модели.',
  'Если Magnitude на этом ПК считает, что версия не помещается, справочная оценка консервативна: «помещается» только когда всей потребности хватает в VRAM выбранной видеокарты.',
  'Режим «Без видеокарты (CPU)»: справочно проверяется размещение в RAM этого ПК; Magnitude 0.3.28 такой режим не оценивает.',
  'Файл модели должен поместиться на накопителе этого ПК; свободное место проверяется отдельно и не складывается с VRAM/RAM.',
  'Скорость (токены в секунду) для другой видеокарты не оценивается: это не замер и не расчёт Magnitude.',
]

export const MAGNITUDE_REFERENCE_DISCLAIMER =
  'Это справочная оценка dequant-reference для выбранной видеокарты, а не результат Magnitude. Magnitude считает только для этого ПК.'

const DEFAULT_SYSTEM_REQUIRED_BYTES = 1 * GIB
const FALLBACK_OVERHEAD_BYTES = 1.5 * GIB

/* ── Сопоставление с справочным каталогом dequant-reference ──────────────── */

/** Суффиксы, которые не меняют архитектуру/параметры модели (GGUF-репозитории). */
const SAFE_SUFFIX_TOKENS = new Set([
  'gguf',
  'ggml',
  'mtp',
  'it',
  'instruct',
  'chat',
  'qat',
  'v0.1',
  'v0.2',
  'v0.3',
  'v0.4',
  'v1',
  'v1.1',
])

function repoBaseName(repo: string): string {
  const base = (repo.split('/').pop() ?? repo).toLowerCase()
  return base.replace(/-(gguf|ggml)$/, '').replace(/-mtp$/, '')
}

/**
 * Репозиторий Magnitude → вариант справочного каталога (Qwen3, Mixtral, Llama,
 * Mistral, Gemma 2). Возвращает null для моделей вне справочного каталога
 * (Qwen3.5/4, Gemma 4, LFM, Inkling, Nemotron и т.д.).
 */
export function matchReferenceVariant(repo: string): string | null {
  const base = repoBaseName(repo)
  if (!base) return null
  for (const variant of calculatorCatalog.variants) {
    const keys = [repoBaseName(variant.repo), variant.name.toLowerCase().replace(/\s+/g, '-')]
    for (const key of keys) {
      if (base === key) return variant.id
      if (base.startsWith(`${key}-`)) {
        const rest = base.slice(key.length + 1).split('-').filter(Boolean)
        if (rest.length > 0 && rest.every(token => SAFE_SUFFIX_TOKENS.has(token) || /^\d{4}$/.test(token))) {
          return variant.id
        }
      }
    }
  }
  return null
}

const EXACT_QUANTIZATION_LABELS: Record<string, string> = {
  FP16: 'fp16',
  BF16: 'fp16',
  FP8: 'fp8',
  Q8_0: 'q8_0',
  Q6_K: 'q6_k',
  Q5_K_M: 'q5_k_m',
  Q4_K_M: 'q4_k_m',
  Q4_0: 'q4_0',
  IQ4_XS: 'iq4_xs',
  Q3_K_M: 'q3_k_m',
  Q2_K: 'q2_k',
}

/**
 * Подпись квантования Magnitude → квантование справочного каталога.
 * Точные совпадения помечаются `approximate: false`; остальные — ближайшее
 * по битам (`approximate: true`), о чём сообщается в ответе и на странице.
 */
export function matchReferenceQuantization(label: string): { id: string; approximate: boolean } | null {
  const raw = label.trim().toUpperCase().replace(/^UD-/, '')
  if (!raw) return null
  if (EXACT_QUANTIZATION_LABELS[raw]) return { id: EXACT_QUANTIZATION_LABELS[raw], approximate: false }
  if (raw === 'Q5_0') return { id: 'q5_k_m', approximate: true }
  if (/^Q8/.test(raw)) return { id: 'q8_0', approximate: true }
  if (/^Q6/.test(raw)) return { id: 'q6_k', approximate: true }
  if (/^Q5/.test(raw)) return { id: 'q5_k_m', approximate: true }
  if (/^IQ4|^Q4_1|^Q4_K|^Q4_/.test(raw)) return { id: 'q4_k_m', approximate: true }
  if (/^IQ3|^Q3/.test(raw)) return { id: 'q3_k_m', approximate: true }
  if (/^IQ2|^Q2|^IQ1|^Q1/.test(raw)) return { id: 'q2_k', approximate: true }
  return null
}

/** Нормализованный вход существующего движка dequant-reference для чужой видеокарты. */
export function buildCatalogReferenceInput(params: {
  variantId: string
  quantizationId: string
  contextTokens: number
  gpu: MagnitudeGpuOption
  ramGB: number
  cpuCores: number | null
  diskFreeGB: number
  os: OperatingSystem
}): NormalizedCalculatorInput | null {
  const variant = getVariant(params.variantId)
  const quantization = getQuantization(params.quantizationId)
  if (!variant || !quantization) return null
  const contextTokens = Math.min(variant.context.maxTokens, Math.max(512, Math.round(params.contextTokens || variant.context.maxTokens)))
  return {
    variantId: variant.id,
    quantizationId: quantization.id,
    contextTokens,
    hardware: {
      os: params.os,
      vramGB: params.os === 'macos' ? null : params.gpu.vramGB,
      ramGB: params.ramGB,
      cpuCores: params.cpuCores,
      storageType: 'ssd',
      freeDiskGB: params.diskFreeGB,
    },
    runtime: { backend: 'llama.cpp', streaming: 'auto' },
  }
}

/* ── Справочная оценка для модели Magnitude ──────────────────────────────── */

export interface MagnitudeReferenceEstimateInput {
  repo: string
  displayName: string
  version: MagnitudeVersion
  assessment: MagnitudeVersionAssessment
  gpu: MagnitudeGpuOption
  localGpuName: string | null
  localVramBytes: number | null
  ramBytes: number
  diskFreeBytes: number
  now?: string
}

interface DomainDraft {
  id: MagnitudeReferenceDomain['id']
  label: string
  capacityBytes: number
  requiredBytes: number
  note: string
  unused?: boolean
}

function makeDomain(draft: DomainDraft): MagnitudeReferenceDomain {
  const capacity = Math.max(0, draft.capacityBytes)
  const required = Math.max(0, draft.requiredBytes)
  const unused = draft.unused === true || required === 0
  const remainingBytes = capacity - required
  const status: MagnitudeReferenceDomain['status'] = unused ? 'unused' : remainingBytes >= 0 ? 'fits' : 'short'
  return {
    id: draft.id,
    label: draft.label,
    capacityBytes: capacity,
    requiredBytes: required,
    remainingBytes,
    sharePercent: capacity > 0 ? (required / capacity) * 100 : null,
    status,
    note: draft.note,
  }
}

function breakdownText(weights: number | null, context: number | null, overhead: number | null, total: number): string {
  const parts: string[] = []
  if (weights !== null) parts.push(`веса ${formatBytes(weights)}`)
  if (context !== null) parts.push(`контекст ${formatBytes(context)}`)
  if (overhead !== null) parts.push(`накладные ${formatBytes(overhead)}`)
  parts.push(`итого ${formatBytes(total)}`)
  return parts.join(' + ').replace(' + итого', ' = итого')
}

function lowerFirst(text: string): string {
  return text ? `${text.charAt(0).toLowerCase()}${text.slice(1)}` : text
}

/**
 * Справочная оценка памяти/размещения для выбранной (не локальной) видеокарты.
 * Никогда не возвращает `engine: 'magnitude'`: это dequant-reference.
 */
export function estimateMagnitudeReference(input: MagnitudeReferenceEstimateInput): MagnitudeReferenceEstimate {
  const { version, assessment: a, gpu } = input
  const checkedAt = input.now ?? new Date().toISOString()
  const vram = Math.max(0, gpu.vramBytes)
  const ram = Math.max(0, input.ramBytes)
  const disk = Math.max(0, input.diskFreeBytes)
  const localVram = input.localVramBytes !== null && input.localVramBytes > 0 ? input.localVramBytes : 0

  let totalBytes: number
  let basis: MagnitudeReferenceEstimate['required']['basis']
  if (a.breakdown) {
    totalBytes = a.breakdown.weightsBytes + a.breakdown.contextBytes + a.breakdown.overheadBytes
    basis = 'magnitude-breakdown'
  } else if (a.totalRequiredBytes !== null) {
    totalBytes = a.totalRequiredBytes
    basis = 'magnitude-total'
  } else {
    totalBytes = version.sizeBytes + FALLBACK_OVERHEAD_BYTES
    basis = 'file-size'
  }
  const weightsBytes = a.breakdown?.weightsBytes ?? (basis === 'file-size' ? version.sizeBytes : null)
  const contextBytes = a.breakdown?.contextBytes ?? null
  const overheadBytes = a.breakdown?.overheadBytes ?? (basis === 'file-size' ? FALLBACK_OVERHEAD_BYTES : null)
  const systemRequired = a.requiredSystemMemoryBytes ?? DEFAULT_SYSTEM_REQUIRED_BYTES
  const diskRequired = version.downloadBytes > 0 ? version.downloadBytes : version.sizeBytes
  const ramAvailForOffload = Math.max(0, ram - systemRequired)

  const residencyTag = a.residency?.tag ?? null
  const shortfallContext = a.shortfall?.contextLength ?? null

  let verdict: MagnitudeReferenceEstimate['verdict']
  let placementMode: MagnitudeReferenceEstimate['placement']['mode'] = 'none'
  let bottleneck: MagnitudeReferenceEstimate['bottleneck'] = null
  const notes: string[] = []
  const isCpu = gpu.kind === 'cpu' || gpu.vramBytes === 0

  if (a.tag === 'Unsupported' || a.tag === 'Unknown') {
    verdict = 'insufficient_data'
    notes.push('Magnitude 0.3.28 не поддерживает эту модель (архитектура/токенизатор), поэтому памяти и размещения для неё нет даже для этого ПК.')
  } else if (isCpu) {
    // Режим «Без видеокарты (CPU)»: справочно проверяем размещение в RAM этого ПК.
    if (ram - systemRequired >= totalBytes) {
      verdict = 'fits'
      placementMode = 'cpu'
      notes.push('Режим «Без видеокарты (CPU)»: справочно проверено размещение в RAM этого ПК; Magnitude 0.3.28 такой режим не оценивает.')
    } else {
      verdict = 'does_not_fit'
      bottleneck = {
        resource: 'ram',
        title: 'Не хватает оперативной памяти',
        detail: `Для CPU-режима нужно ≈ ${formatBytes(totalBytes)} плюс системная потребность ≈ ${formatBytes(systemRequired)}, доступно RAM ≈ ${formatBytes(ram)}.`,
      }
    }
  } else if (a.tag === 'DoesNotFit') {
    if (vram >= totalBytes) {
      verdict = 'fits'
      placementMode = 'gpu'
      notes.push(
        `На этом ПК Magnitude не помещает версию при профильном контексте (${shortfallContext ? `минимальный контекст для запуска — ${shortfallContext} токенов` : 'не хватает памяти'}), но выбранной видеокарте хватает всей потребности в VRAM.`,
      )
    } else {
      verdict = 'does_not_fit'
      bottleneck = {
        resource: 'vram',
        title: 'Выбранной видеокарте не хватает видеопамяти',
        detail: `Нужно ≈ ${formatBytes(totalBytes)} памяти, у выбранной видеокарты ${formatGiBNumber(gpu.vramGB, 1)} ГБ.${shortfallContext ? ` На этом ПК Magnitude запускает версию с контекстом не больше ${shortfallContext} токенов.` : ''} Справочная оценка консервативна: выгрузка в RAM не считается гарантированной.`,
      }
    }
  } else {
    // Fits на этом ПК
    if (vram >= totalBytes) {
      verdict = 'fits'
      placementMode = 'gpu'
    } else if (localVram > 0 && vram >= localVram) {
      // не хуже установленной видеокарты
      if (residencyTag === 'Resident') {
        verdict = 'fits'
        placementMode = 'gpu'
      } else {
        verdict = 'fits_with_offload'
        placementMode = 'gpu+ram'
      }
      notes.push(
        `Выбранная видеокарта не меньше установленной на этом ПК (${formatGiBNumber(localVram / GIB, 1)} ГБ → ${formatGiBNumber(gpu.vramGB, 1)} ГБ): по справочному правилу модель помещается не хуже, чем на этом ПК${residencyTag === 'Streamed' ? ' (Magnitude использует потоковую выгрузку экспертов в RAM)' : ''}.`,
      )
    } else if (totalBytes <= vram + ramAvailForOffload) {
      verdict = 'fits_with_offload'
      placementMode = 'gpu+ram'
      notes.push(
        `Выбранная видеокарта меньше установленной на этом ПК: часть весов/контекста придётся выгрузить в RAM (свободно под модель ≈ ${formatBytes(ramAvailForOffload)}, нужно вне VRAM ≈ ${formatBytes(Math.max(0, totalBytes - vram))}). Это справочное допущение, а не расчёт Magnitude.`,
      )
    } else {
      verdict = 'does_not_fit'
      bottleneck = {
        resource: 'ram',
        title: 'Не хватает видеопамяти и RAM',
        detail: `Нужно ≈ ${formatBytes(totalBytes)}; выбранная видеокарта даёт ${formatBytes(vram)}, а в RAM этого ПК под модель доступно ≈ ${formatBytes(ramAvailForOffload)} (после системной потребности ≈ ${formatBytes(systemRequired)}).`,
      }
    }
  }

  if (verdict !== 'insufficient_data' && diskRequired > disk) {
    verdict = 'does_not_fit'
    bottleneck = {
      resource: 'disk',
      title: 'Не хватает места на накопителе',
      detail: `Для загрузки версии нужно ≈ ${formatBytes(diskRequired)}, свободно на накопителе этого ПК ≈ ${formatBytes(disk)}.`,
    }
    notes.push('Файл модели не помещается на накопителе: свободное место проверяется отдельно и не складывается с VRAM/RAM.')
  }

  // Домены: VRAM / RAM / диск.
  let vramRequired: number
  let vramUnused = false
  let vramNote: string
  if (gpu.kind === 'cpu' || gpu.vramBytes === 0) {
    vramRequired = 0
    vramUnused = true
    vramNote = 'Режим без видеокарты: VRAM не используется.'
  } else {
    switch (placementMode) {
      case 'gpu':
        vramRequired = totalBytes
        vramNote = `Выбранная видеокарта: ${formatGiBNumber(gpu.vramGB, 1)} ГБ. Вся потребность модели ≈ ${formatBytes(totalBytes)}.`
        break
      case 'gpu+ram':
        vramRequired = Math.min(vram, totalBytes)
        vramNote = `Выбранная видеокарта: ${formatGiBNumber(gpu.vramGB, 1)} ГБ; часть потребности размещается в RAM этого ПК.`
        break
      default:
        vramRequired = totalBytes
        vramNote = `Выбранная видеокарта: ${formatGiBNumber(gpu.vramGB, 1)} ГБ; требуется ≈ ${formatBytes(totalBytes)}.`
    }
  }

  let ramRequired: number
  let ramNote: string
  if (placementMode === 'gpu') {
    ramRequired = systemRequired
    ramNote = `RAM этого ПК: ${formatBytes(ram)}; системная потребность модели ≈ ${formatBytes(systemRequired)}.`
  } else if (placementMode === 'gpu+ram') {
    ramRequired = Math.max(systemRequired, totalBytes - vram)
    ramNote = `RAM этого ПК: ${formatBytes(ram)}; под выгрузку нужно ≈ ${formatBytes(Math.max(0, totalBytes - vram))} плюс системная потребность ≈ ${formatBytes(systemRequired)}.`
  } else if (placementMode === 'cpu' || gpu.kind === 'cpu' || gpu.vramBytes === 0) {
    ramRequired = totalBytes + systemRequired
    ramNote = `RAM этого ПК: ${formatBytes(ram)}; модель ≈ ${formatBytes(totalBytes)} плюс системная потребность ≈ ${formatBytes(systemRequired)}.`
  } else {
    ramRequired = Math.max(systemRequired, Math.max(0, totalBytes - vram))
    ramNote = `RAM этого ПК: ${formatBytes(ram)}; системная потребность ≈ ${formatBytes(systemRequired)}.`
  }

  const domains: MagnitudeReferenceDomain[] = [
    makeDomain({
      id: 'vram',
      label: gpu.kind === 'cpu' ? 'VRAM (без видеокарты)' : `VRAM · ${gpu.name}`,
      capacityBytes: vram,
      requiredBytes: vramRequired,
      note: vramNote,
      unused: vramUnused,
    }),
    makeDomain({
      id: 'ram',
      label: 'RAM (этот ПК)',
      capacityBytes: ram,
      requiredBytes: ramRequired,
      note: ramNote,
    }),
    makeDomain({
      id: 'disk',
      label: 'Накопитель (этот ПК)',
      capacityBytes: disk,
      requiredBytes: diskRequired,
      note: `Свободно на накопителе этого ПК: ${formatBytes(disk)}; загрузка версии ≈ ${formatBytes(diskRequired)}.`,
    }),
  ]

  const verdictLabel =
    verdict === 'fits'
      ? placementMode === 'cpu'
        ? 'Помещается в RAM (CPU-режим)'
        : placementMode === 'gpu+ram'
          ? 'Помещается с выгрузкой в RAM'
          : 'Помещается в VRAM'
      : verdict === 'fits_with_offload'
        ? 'Помещается с выгрузкой в RAM'
        : verdict === 'does_not_fit'
          ? 'Не помещается'
          : 'Недостаточно данных'

  const placementLabel =
    placementMode === 'gpu'
      ? 'Полностью в VRAM выбранной видеокарты'
      : placementMode === 'gpu+ram'
        ? 'Частично в VRAM, частично в RAM'
        : placementMode === 'cpu'
          ? 'Полностью в RAM (CPU-режим)'
          : 'Размещение не определено'

  const placementNote =
    placementMode === 'gpu'
      ? 'Справочное правило: всей потребности модели хватает в VRAM выбранной видеокарты.'
      : placementMode === 'gpu+ram'
        ? 'Справочное правило: часть потребности не помещается в VRAM и относится на RAM этого ПК.'
        : placementMode === 'cpu'
          ? 'Справочное правило: модель оценивается в RAM этого ПК без видеокарты.'
          : verdict === 'does_not_fit'
            ? 'Выбранной конфигурации не хватает памяти или места на диске.'
            : 'Оценка памяти невозможна: Magnitude не поддерживает модель.'

  const summaryParts: string[] = []
  const gpuText = gpu.kind === 'cpu' ? 'без видеокарты (CPU)' : `${gpu.name} · ${formatGiBNumber(gpu.vramGB, 1)} ГБ`
  if (verdict === 'fits' || verdict === 'fits_with_offload') {
    summaryParts.push(`Справочно для «${gpuText}»: ${input.displayName} (${version.label}) — ${lowerFirst(verdictLabel)}.`)
    summaryParts.push(`Потребность модели ≈ ${formatBytes(totalBytes)} (${breakdownText(weightsBytes, contextBytes, overheadBytes, totalBytes)}).`)
  } else if (verdict === 'does_not_fit') {
    summaryParts.push(`Справочно для «${gpuText}»: ${input.displayName} (${version.label}) — не помещается.`)
    summaryParts.push(`Потребность модели ≈ ${formatBytes(totalBytes)}; ${bottleneck?.title?.toLowerCase() ?? 'не хватает ресурсов'}.`)
  } else {
    summaryParts.push(`Справочная оценка для «${gpuText}» недоступна: Magnitude 0.3.28 не поддерживает ${input.displayName} (${version.label}).`)
  }
  summaryParts.push('Это dequant-reference, а не Magnitude: Magnitude считает только для этого ПК; скорость для другой видеокарты не оценивается.')

  const localText =
    input.localGpuName !== null
      ? `Установленная видеокарта этого ПК: ${input.localGpuName}${localVram > 0 ? ` · ${formatGiBNumber(localVram / GIB, 1)} ГБ` : ''}.`
      : 'Видеокарта этого ПК не обнаружена.'

  return {
    engine: 'dequant-reference',
    kind: 'magnitude-model-reference',
    gpu,
    verdict,
    verdictLabel,
    summary: summaryParts.join(' '),
    placement: { mode: placementMode, label: placementLabel, note: placementNote },
    required: {
      totalBytes,
      weightsBytes,
      contextBytes,
      overheadBytes,
      systemMemoryBytes: systemRequired,
      diskBytes: diskRequired,
      basis,
    },
    local: {
      gpuName: input.localGpuName,
      vramGB: localVram > 0 ? localVram / GIB : null,
      ramGB: ram / GIB,
      diskFreeGB: disk / GIB,
    },
    domains,
    bottleneck,
    speed: {
      available: false,
      reason: 'Скорость для другой видеокарты не оценивается',
      note: 'Magnitude измеряет и оценивает скорость только для этого ПК; переносить её на другую видеокарту нельзя. Замер генерации не выполнялся.',
    },
    assumptions: [...MAGNITUDE_REFERENCE_RULES],
    notes: [...notes, localText],
    source: {
      engine: 'dequant-reference',
      description:
        'Справочная оценка dequant-reference: потребность в памяти — из данных Magnitude для этого ПК, проверка ёмкости выбранной видеокарты — по прозрачным правилам dequant-reference.',
      dataFrom: 'magnitude models show --json (файлы, память, размещение) + hardware этого ПК',
    },
    checkedAt,
  }
}
