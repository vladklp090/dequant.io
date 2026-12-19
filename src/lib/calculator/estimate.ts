/**
 * Справочная оценка dequant-reference (§5): поместится ли модель на компьютер.
 *
 * Это НЕ Magnitude. Magnitude оценивает GGUF-файл по измеренным ExecutorCosts
 * (kernel cache) и требует собранного Rust-бинарника magnitude-assess; здесь —
 * прозрачная арифметика по архитектуре модели (config.json HF) и введённому
 * оборудованию. В ответе всегда engine='dequant-reference', isMagnitude=false,
 * magnitudeUsed=false; скорость не выводится без измерений.
 *
 * Чистый TS без DOM/Node API: используется сервером и клиентским fallback.
 */

import {
  ASSUMPTIONS,
  GIB,
  KV_BYTES_PER_ELEMENT,
  KV_QUANTIZED_BYTES_PER_ELEMENT,
  LOAD_STAGING_CAP_BYTES,
  WORKSPACE_BYTES_PER_TOKEN_HIDDEN,
  WORKSPACE_MAX_TOKENS,
} from './assumptions.ts'
import {
  calculatorCatalog,
  getBackend,
  getOperatingSystem,
  getQuantization,
  getStorageType,
  getStreamingMode,
  getVariant,
} from './catalog.ts'
import { formatBytes, formatContext, formatInteger, formatParams, formatPercent } from './format.ts'
import { DEQUANT_REFERENCE_LABEL } from './types.ts'
import type {
  BackendInfo,
  Blocker,
  BottleneckInfo,
  BottleneckResource,
  CalculatorResult,
  CalculatorSourceInfo,
  DomainId,
  Improvement,
  InputValidationResult,
  LoadPeak,
  MagnitudeStatus,
  MemoryBreakdown,
  MemoryDomain,
  MemoryInfo,
  MissingParam,
  ModelEstimate,
  ModelVariant,
  NormalizedCalculatorInput,
  OperatingSystem,
  OperatingSystemInfo,
  PlacementInfo,
  PlacementMode,
  QuantizationInfo,
  SpeedInfo,
  StorageType,
  StorageTypeInfo,
  StreamingCapability,
  StreamingMode,
  StreamingModeInfo,
  StreamingReport,
  Verdict,
} from './types.ts'

/* ── Константы и общие тексты ────────────────────────────────────────────── */

const MIN_REDUCED_CONTEXT = 512
const TIGHT_HEADROOM_PERCENT = 10

const ENGINE_SOURCE: CalculatorSourceInfo = {
  engine: 'dequant-reference',
  label: DEQUANT_REFERENCE_LABEL,
  description:
    'Справочная оценка dequantLabs по архитектуре модели (config.json Hugging Face) и введённому оборудованию: веса, KV-кэш, накладные расходы, пик загрузки и размещение по доменам памяти.',
  method: [
    'Веса = параметры модели × средние биты на параметр / 8 (для квантований — оценка).',
    'KV-кэш = 2 × KV-головки × head_dim × 2 байта (FP16) × токены; sliding-слои ограничены окном.',
    'Накладные расходы = runtime backend + рабочий буфер активаций + (для GPU) резерв host-процесса.',
    'Размещение: полное в VRAM, полное в RAM/единой памяти или частичная выгрузка в RAM (если backend поддерживает).',
    'Проверка накопителя: файл модели должен помещаться в свободное место.',
    'Скорость не вычисляется: для неё нужны измерения на конкретной машине.',
  ],
  catalogCheckedAt: calculatorCatalog.checkedAt,
  disclaimer:
    'Это не результат Magnitude: Magnitude оценивает GGUF по измеренным ExecutorCosts, его бинарник в этой среде не собран и не запущен. Показанные числа — оценка dequant-reference.',
}

const VERDICT_LABELS: Record<Verdict, string> = {
  fits: 'Помещается',
  fits_with_offload: 'Помещается с выгрузкой в RAM',
  does_not_fit: 'Не помещается',
  insufficient_data: 'Недостаточно данных',
  unsupported: 'Конфигурация не поддерживается',
}

const PLACEMENT_LABELS: Record<PlacementMode, string> = {
  gpu: 'Видеокарта (VRAM)',
  cpu: 'Процессор (RAM)',
  unified: 'Единая память (CPU/GPU)',
  'gpu+ram': 'Видеокарта + RAM (частичная выгрузка)',
}

function createSpeedInfo(): SpeedInfo {
  return {
    available: false,
    label: 'Скорость не выводится',
    reason: 'Скорость не выводится: нет измерений.',
    note: 'Токены в секунду не вычисляются и не угадываются. Для реальной оценки запустите бенчмарк на своей машине (например, llama-bench) после загрузки модели.',
  }
}

function toIso(now: Date | string | undefined): string {
  if (now instanceof Date) return now.toISOString()
  if (typeof now === 'string') {
    const parsed = new Date(now)
    return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString()
  }
  return new Date().toISOString()
}

/* ── Валидация входа ──────────────────────────────────────────────────────── */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fail(status: number, code: string, message: string, field?: string, extra?: Record<string, unknown>): InputValidationResult {
  return { ok: false, status, code, message, details: { ...(field ? { field } : {}), ...(extra ?? {}) } }
}

function readString(record: Record<string, unknown>, key: string, label: string): { present: boolean; value: string | null; error?: string } {
  const raw = record[key]
  if (raw === undefined || raw === null || raw === '') return { present: false, value: null }
  if (typeof raw !== 'string') return { present: true, value: null, error: `${label}: ожидается строка.` }
  const value = raw.trim()
  if (!value) return { present: false, value: null }
  return { present: true, value }
}

function readNumber(record: Record<string, unknown>, key: string, label: string): { present: boolean; value: number | null; error?: string } {
  const raw = record[key]
  if (raw === undefined || raw === null || raw === '') return { present: false, value: null }
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return { present: true, value: null, error: `${label}: ожидается число.` }
  return { present: true, value: raw }
}

/**
 * Проверяет типы и ссылки на каталог. Отсутствующие поля допустимы:
 * они попадут в `missing` и дадут вердикт «Недостаточно данных».
 * Неизвестные идентификаторы и неверные типы — ошибка 400.
 */
export function validateCalculatorInput(raw: unknown): InputValidationResult {
  if (!isRecord(raw)) {
    return fail(400, 'invalid_body', 'Тело запроса должно быть JSON-объектом с полями variantId, quantizationId, contextTokens, hardware, runtime.')
  }
  if (raw.hardware !== undefined && raw.hardware !== null && !isRecord(raw.hardware)) {
    return fail(400, 'invalid_input', 'Поле hardware должно быть объектом.', 'hardware')
  }
  if (raw.runtime !== undefined && raw.runtime !== null && !isRecord(raw.runtime)) {
    return fail(400, 'invalid_input', 'Поле runtime должно быть объектом.', 'runtime')
  }
  const hw: Record<string, unknown> = isRecord(raw.hardware) ? raw.hardware : {}
  const rt: Record<string, unknown> = isRecord(raw.runtime) ? raw.runtime : {}

  const variant = readString(raw, 'variantId', 'Модель')
  if (variant.error) return fail(400, 'invalid_input', variant.error, 'variantId')
  if (variant.present && variant.value && !getVariant(variant.value)) {
    return fail(400, 'unknown_variant', `Вариант модели «${variant.value}» не найден в каталоге калькулятора.`, 'variantId', {
      allowed: calculatorCatalog.variants.map(item => item.id),
    })
  }

  const quantization = readString(raw, 'quantizationId', 'Квантование')
  if (quantization.error) return fail(400, 'invalid_input', quantization.error, 'quantizationId')
  if (quantization.present && quantization.value && !getQuantization(quantization.value)) {
    return fail(400, 'unknown_quantization', `Квантование «${quantization.value}» не найдено.`, 'quantizationId', {
      allowed: calculatorCatalog.quantizations.map(item => item.id),
    })
  }

  const context = readNumber(raw, 'contextTokens', 'Контекст')
  if (context.error) return fail(400, 'invalid_input', context.error, 'contextTokens')
  if (context.present && context.value !== null && (!Number.isInteger(context.value) || context.value < 1)) {
    return fail(400, 'invalid_input', 'Контекст: ожидается целое число токенов больше нуля.', 'contextTokens', { received: context.value })
  }

  const os = readString(hw, 'os', 'Операционная система')
  if (os.error) return fail(400, 'invalid_input', os.error, 'hardware.os')
  if (os.present && os.value && !getOperatingSystem(os.value)) {
    return fail(400, 'invalid_input', `Неизвестная операционная система «${os.value}». Допустимо: windows, linux, macos.`, 'hardware.os')
  }

  const vram = readNumber(hw, 'vramGB', 'Видеопамять (VRAM)')
  if (vram.error) return fail(400, 'invalid_input', vram.error, 'hardware.vramGB')
  if (vram.present && vram.value !== null && vram.value < 0) {
    return fail(400, 'invalid_input', 'Видеопамять (VRAM): значение не может быть отрицательным.', 'hardware.vramGB', { received: vram.value })
  }

  const ram = readNumber(hw, 'ramGB', 'Оперативная память (RAM)')
  if (ram.error) return fail(400, 'invalid_input', ram.error, 'hardware.ramGB')
  if (ram.present && ram.value !== null && ram.value <= 0) {
    return fail(400, 'invalid_input', 'Оперативная память (RAM): значение должно быть больше нуля.', 'hardware.ramGB', { received: ram.value })
  }

  const cpu = readNumber(hw, 'cpuCores', 'Ядра CPU')
  if (cpu.error) return fail(400, 'invalid_input', cpu.error, 'hardware.cpuCores')
  if (cpu.present && cpu.value !== null && (!Number.isInteger(cpu.value) || cpu.value < 1)) {
    return fail(400, 'invalid_input', 'Ядра CPU: ожидается целое число больше нуля.', 'hardware.cpuCores', { received: cpu.value })
  }

  const storage = readString(hw, 'storageType', 'Тип накопителя')
  if (storage.error) return fail(400, 'invalid_input', storage.error, 'hardware.storageType')
  if (storage.present && storage.value && !getStorageType(storage.value)) {
    return fail(400, 'invalid_input', `Неизвестный тип накопителя «${storage.value}». Допустимо: nvme, ssd, hdd, emmc, network.`, 'hardware.storageType')
  }

  const freeDisk = readNumber(hw, 'freeDiskGB', 'Свободное место на накопителе')
  if (freeDisk.error) return fail(400, 'invalid_input', freeDisk.error, 'hardware.freeDiskGB')
  if (freeDisk.present && freeDisk.value !== null && freeDisk.value < 0) {
    return fail(400, 'invalid_input', 'Свободное место: значение не может быть отрицательным.', 'hardware.freeDiskGB', { received: freeDisk.value })
  }

  const backend = readString(rt, 'backend', 'Backend запуска')
  if (backend.error) return fail(400, 'invalid_input', backend.error, 'runtime.backend')
  if (backend.present && backend.value && !getBackend(backend.value)) {
    return fail(400, 'unknown_backend', `Backend «${backend.value}» не найден.`, 'runtime.backend', {
      allowed: calculatorCatalog.backends.map(item => item.id),
    })
  }

  const streaming = readString(rt, 'streaming', 'Режим потоковой загрузки')
  if (streaming.error) return fail(400, 'invalid_input', streaming.error, 'runtime.streaming')
  if (streaming.present && streaming.value && !getStreamingMode(streaming.value)) {
    return fail(400, 'invalid_input', `Неизвестный режим потоковой загрузки «${streaming.value}». Допустимо: auto, off, mmap, expert-stream.`, 'runtime.streaming')
  }

  const value: NormalizedCalculatorInput = {
    variantId: variant.value,
    quantizationId: quantization.value,
    contextTokens: context.value,
    hardware: {
      os: os.value as OperatingSystem | null,
      vramGB: vram.value,
      ramGB: ram.value,
      cpuCores: cpu.value,
      storageType: storage.value as StorageType | null,
      freeDiskGB: freeDisk.value,
    },
    runtime: {
      backend: backend.value as NormalizedCalculatorInput['runtime']['backend'],
      streaming: (streaming.value as StreamingMode | null) ?? 'auto',
    },
  }
  return { ok: true, value }
}

export function collectMissing(value: NormalizedCalculatorInput): MissingParam[] {
  const missing: MissingParam[] = []
  if (!value.variantId) missing.push({ field: 'variantId', label: 'Модель', hint: 'Выберите точный вариант модели из каталога.' })
  if (!value.quantizationId) missing.push({ field: 'quantizationId', label: 'Квантование', hint: 'Выберите формат весов, например Q4_K_M.' })
  if (value.contextTokens === null) missing.push({ field: 'contextTokens', label: 'Контекст', hint: 'Укажите длину контекста в токенах.' })
  const hw = value.hardware
  if (!hw.os) missing.push({ field: 'hardware.os', label: 'Операционная система', hint: 'Windows, Linux или macOS.' })
  if (hw.os !== 'macos' && hw.vramGB === null) {
    missing.push({ field: 'hardware.vramGB', label: 'Видеопамять (VRAM)', hint: 'Сколько ГБ VRAM; укажите 0, если видеокарты нет. На macOS с единой памятью не требуется.' })
  }
  if (hw.ramGB === null) missing.push({ field: 'hardware.ramGB', label: 'Оперативная память (RAM)', hint: 'Сколько ГБ RAM доступно.' })
  if (hw.cpuCores === null) missing.push({ field: 'hardware.cpuCores', label: 'Ядра CPU', hint: 'Число ядер процессора.' })
  if (!hw.storageType) missing.push({ field: 'hardware.storageType', label: 'Тип накопителя', hint: 'NVMe, SSD, HDD, eMMC или сетевое хранилище.' })
  if (hw.freeDiskGB === null) missing.push({ field: 'hardware.freeDiskGB', label: 'Свободное место на накопителе', hint: 'Сколько ГБ свободно под файл модели.' })
  if (!value.runtime.backend) missing.push({ field: 'runtime.backend', label: 'Backend запуска', hint: 'llama.cpp, Ollama, LM Studio, vLLM или MLX.' })
  return missing
}

/* ── Формулы памяти ───────────────────────────────────────────────────────── */

function roundBytes(value: number): number {
  return Math.max(0, Math.round(value))
}

/** KV-кэш: 2 (K и V) × KV-головки × head_dim × байт на элемент × токены. */
export function kvCacheBytes(variant: ModelVariant, contextTokens: number, bytesPerElement = KV_BYTES_PER_ELEMENT): number {
  if (contextTokens <= 0) return 0
  let layerTokens = 0
  for (let layer = 0; layer < variant.layers; layer += 1) {
    let tokens = contextTokens
    if (variant.slidingWindow !== null) {
      const layerType = variant.layerTypes?.[layer]
      const sliding = layerType ? layerType === 'sliding_attention' : true
      if (sliding) tokens = Math.min(contextTokens, variant.slidingWindow)
    }
    layerTokens += tokens
  }
  return roundBytes(2 * variant.keyValueHeads * variant.headDim * bytesPerElement * layerTokens)
}

/** Рабочий буфер активаций: min(контекст, 8192) × hidden × 8 байт. */
export function workspaceBytes(variant: ModelVariant, contextTokens: number): number {
  return roundBytes(Math.min(Math.max(contextTokens, 0), WORKSPACE_MAX_TOKENS) * variant.hiddenSize * WORKSPACE_BYTES_PER_TOKEN_HIDDEN)
}

/** Оценка размера весов: параметры × средние биты на параметр / 8. */
export function weightsBytesFor(variant: ModelVariant, quantization: QuantizationInfo): number {
  return roundBytes((variant.params.total * quantization.bitsPerWeight) / 8)
}

function activeWeightsBytesFor(variant: ModelVariant, quantization: QuantizationInfo): number {
  return roundBytes((variant.params.active * quantization.bitsPerWeight) / 8)
}

/* ── Внутренняя модель оценки ─────────────────────────────────────────────── */

interface Items {
  weightsBytes: number
  kvCacheBytes: number
  stateBytes: number
  overheadBytes: number
}

interface Use {
  capacityBytes: number
  items: Items
  requiredBytes: number
  deficit: number
}

interface Candidate {
  mode: PlacementMode
  label: string
  kvDomain: 'vram' | 'ram' | 'unified' | 'none'
  vram: Use | null
  ram: Use | null
  overheadParts: { runtimeBaseBytes: number; workspaceBytes: number; hostReserveBytes: number }
  overheadBytes: number
  fits: boolean
  deficit: { vram: number; ram: number }
  totalDeficit: number
  headroomPercent: number | null
  order: number
}

interface EvaluateParams {
  variant: ModelVariant
  quantization: QuantizationInfo
  contextTokens: number
  osInfo: OperatingSystemInfo
  storageInfo: StorageTypeInfo
  backend: BackendInfo
  streamingMode: StreamingMode
  streamingInfo: StreamingModeInfo
  vramGB: number | null
  ramGB: number
  cpuCores: number
  freeDiskGB: number
  kvBytesPerElement?: number
  /** Для поиска улучшений: не учитывать нехватку места на диске. */
  ignoreDisk?: boolean
}

interface Evaluation {
  params: EvaluateParams
  weightsBytes: number
  activeWeightBytes: number
  kvCacheBytes: number
  stateBytes: number
  workspaceBytes: number
  runtimeBaseBytes: number
  hostReserveBytes: number
  memory: MemoryInfo
  placement?: PlacementInfo
  bottleneck: BottleneckInfo
  streaming: StreamingReport
  verdict: 'fits' | 'fits_with_offload' | 'does_not_fit'
  memoryFits: boolean
  diskShort: boolean
  disk: { requiredBytes: number; freeBytes: number; enough: boolean }
  headroomPercent: number | null
  limitingResource: BottleneckResource
  bestCandidate: Candidate
  fitCandidate: Candidate | null
}

function sumItems(items: Items): number {
  return items.weightsBytes + items.kvCacheBytes + items.stateBytes + items.overheadBytes
}

function makeUse(capacityBytes: number, items: Items): Use {
  const requiredBytes = sumItems(items)
  return { capacityBytes, items, requiredBytes, deficit: Math.max(0, requiredBytes - capacityBytes) }
}

function makeCandidate(input: {
  mode: PlacementMode
  kvDomain: 'vram' | 'ram' | 'unified' | 'none'
  vram: Use | null
  ram: Use | null
  overheadParts: { runtimeBaseBytes: number; workspaceBytes: number; hostReserveBytes: number }
  order: number
}): Candidate {
  const { vram, ram } = input
  const deficit = { vram: vram?.deficit ?? 0, ram: ram?.deficit ?? 0 }
  const fits = deficit.vram === 0 && deficit.ram === 0
  const pressures: number[] = []
  const pressure = (use: Use | null) => {
    if (!use) return
    if (use.items.weightsBytes + use.items.kvCacheBytes + use.items.stateBytes <= 0) return
    pressures.push(use.capacityBytes > 0 ? (use.capacityBytes - use.requiredBytes) / use.capacityBytes : -1)
  }
  pressure(vram)
  pressure(ram)
  return {
    mode: input.mode,
    label: PLACEMENT_LABELS[input.mode],
    kvDomain: input.kvDomain,
    vram,
    ram,
    overheadParts: input.overheadParts,
    overheadBytes: input.overheadParts.runtimeBaseBytes + input.overheadParts.workspaceBytes + input.overheadParts.hostReserveBytes,
    fits,
    deficit,
    totalDeficit: deficit.vram + deficit.ram,
    headroomPercent: pressures.length ? Math.min(...pressures) * 100 : null,
    order: input.order,
  }
}

function streamingCapabilities(
  backend: BackendInfo,
  osInfo: OperatingSystemInfo,
  storageInfo: StorageTypeInfo,
): { mmap: StreamingCapability; partialOffload: StreamingCapability; expertOffloadToRam: StreamingCapability; expertStreamFromDisk: StreamingCapability } {
  const unified = osInfo.unifiedMemory

  let mmapReason: string
  if (!backend.mmap) mmapReason = `${backend.label} не использует mmap весов: веса загружаются в память целиком.`
  else if (!storageInfo.mmapFriendly) mmapReason = `${storageInfo.label}: mmap ненадёжен. Файл модели лучше скачать на локальный накопитель.`
  else if (storageInfo.id === 'hdd') mmapReason = `mmap поддерживается (${backend.label} + ${storageInfo.label}), но HDD медленный: загрузка и возможная подкачка будут медленными; скорость не оценивается.`
  else if (storageInfo.id === 'emmc') mmapReason = `mmap поддерживается (${backend.label} + ${storageInfo.label}), но eMMC медленный: загрузка и возможная подкачка будут медленными; скорость не оценивается.`
  else mmapReason = `mmap поддерживается: ${backend.label} + ${storageInfo.label} + ${osInfo.label}.`

  let partialReason: string
  if (unified) partialReason = 'Единая память: отдельная выгрузка в RAM не требуется и не моделируется.'
  else if (!backend.partialOffload) partialReason = `${backend.label} не поддерживает частичную выгрузку весов в RAM.`
  else if (backend.id === 'vllm') partialReason = 'Поддерживается: vLLM умеет выгружать часть весов в RAM (--cpu-offload-gb).'
  else if (backend.id === 'llama.cpp') partialReason = 'Поддерживается: llama.cpp выгружает слои в RAM (-ngl / --n-gpu-layers), а эксперты MoE — через --n-cpu-moe или -ot (зависит от сборки).'
  else partialReason = `Поддерживается: ${backend.label} умеет выгружать часть слоёв в RAM.`

  const expertOffload: StreamingCapability = backend.expertOffloadToRam
    ? { supported: true, reason: 'Поддерживается: llama.cpp умеет держать экспертов MoE в RAM (--n-cpu-moe / -ot; зависит от сборки).' }
    : { supported: false, reason: `${backend.label} не документирует отдельную выгрузку экспертов MoE в RAM — считаем недоступной.` }

  const expertStream: StreamingCapability = {
    supported: false,
    reason:
      'Ни один доступный в калькуляторе backend не поддерживает потоковую загрузку экспертов с диска во время генерации. Magnitude поддерживает streamed expert bank, но его сборка/запуск заблокированы (см. статус Magnitude).',
  }

  return {
    mmap: { supported: backend.mmap && storageInfo.mmapFriendly, reason: mmapReason },
    partialOffload: { supported: !unified && backend.partialOffload, reason: partialReason },
    expertOffloadToRam: expertOffload,
    expertStreamFromDisk: expertStream,
  }
}

function evaluateConfiguration(params: EvaluateParams): Evaluation {
  const { variant, quantization, contextTokens, osInfo, storageInfo, backend, streamingMode, streamingInfo } = params
  const unified = osInfo.unifiedMemory
  const weightsBytes = weightsBytesFor(variant, quantization)
  const activeWeightBytes = activeWeightsBytesFor(variant, quantization)
  const kvBytes = kvCacheBytes(variant, contextTokens, params.kvBytesPerElement ?? KV_BYTES_PER_ELEMENT)
  const stateBytes = 0
  const workspace = workspaceBytes(variant, contextTokens)
  const runtimeBase = roundBytes(backend.overhead.computeGib * GIB)
  const hostReserve = roundBytes(backend.overhead.hostReserveGib * GIB)
  const vramCapacity = unified ? null : roundBytes((params.vramGB ?? 0) * GIB)
  const ramCapacity = roundBytes(params.ramGB * GIB)
  const diskBytes = roundBytes(params.freeDiskGB * GIB)
  const vram = unified ? null : vramCapacity
  const candidates: Candidate[] = []
  const offloadCandidates: Candidate[] = []
  let order = 0
  const commonParts = (host: number) => ({ runtimeBaseBytes: runtimeBase, workspaceBytes: workspace, hostReserveBytes: host })

  if (vram !== null && vram > 0) {
    const gpuCandidate = makeCandidate({
      mode: 'gpu',
      kvDomain: 'vram',
      vram: makeUse(vram, { weightsBytes, kvCacheBytes: kvBytes, stateBytes, overheadBytes: runtimeBase + workspace }),
      ram: makeUse(ramCapacity, { weightsBytes: 0, kvCacheBytes: 0, stateBytes: 0, overheadBytes: hostReserve }),
      overheadParts: commonParts(hostReserve),
      order: order++,
    })
    candidates.push(gpuCandidate)

    if (backend.partialOffload && streamingMode !== 'off') {
      // Вариант B: KV-кэш и состояние в VRAM, часть весов — в RAM.
      const fixedVram = runtimeBase + kvBytes + stateBytes
      if (vram > fixedVram) {
        const gpuWeights = Math.min(weightsBytes, vram - fixedVram)
        if (gpuWeights > 0) {
          offloadCandidates.push(
            makeCandidate({
              mode: 'gpu+ram',
              kvDomain: 'vram',
              vram: makeUse(vram, { weightsBytes: gpuWeights, kvCacheBytes: kvBytes, stateBytes, overheadBytes: runtimeBase }),
              ram: makeUse(ramCapacity, { weightsBytes: weightsBytes - gpuWeights, kvCacheBytes: 0, stateBytes: 0, overheadBytes: workspace + hostReserve }),
              overheadParts: commonParts(hostReserve),
              order: order++,
            }),
          )
        }
      }
      // Вариант A: KV-кэш и рабочий буфер в RAM, в VRAM — максимально возможная часть весов.
      const gpuWeights = Math.min(weightsBytes, Math.max(0, vram - runtimeBase))
      if (gpuWeights > 0) {
        offloadCandidates.push(
          makeCandidate({
            mode: 'gpu+ram',
            kvDomain: 'ram',
            vram: makeUse(vram, { weightsBytes: gpuWeights, kvCacheBytes: 0, stateBytes: 0, overheadBytes: runtimeBase }),
            ram: makeUse(ramCapacity, { weightsBytes: weightsBytes - gpuWeights, kvCacheBytes: kvBytes, stateBytes, overheadBytes: workspace + hostReserve }),
            overheadParts: commonParts(hostReserve),
            order: order++,
          }),
        )
      }
    }
  }

  if (unified || backend.supportsCpuOnly) {
    candidates.push(
      makeCandidate({
        mode: unified ? 'unified' : 'cpu',
        kvDomain: unified ? 'unified' : 'ram',
        vram: null,
        ram: makeUse(ramCapacity, { weightsBytes, kvCacheBytes: kvBytes, stateBytes, overheadBytes: runtimeBase + workspace }),
        overheadParts: commonParts(0),
        order: order++,
      }),
    )
  }
  candidates.push(...offloadCandidates)
  candidates.forEach((candidate, index) => {
    candidate.order = index
  })

  // Страховка: если из-за несовместимости список пуст, оцениваем CPU-вариант.
  if (candidates.length === 0) {
    candidates.push(
      makeCandidate({
        mode: unified ? 'unified' : 'cpu',
        kvDomain: unified ? 'unified' : 'ram',
        vram: null,
        ram: makeUse(ramCapacity, { weightsBytes, kvCacheBytes: kvBytes, stateBytes, overheadBytes: runtimeBase + workspace }),
        overheadParts: commonParts(0),
        order: order++,
      }),
    )
  }

  const fitCandidate = candidates.find(candidate => candidate.fits) ?? null
  const bestCandidate = fitCandidate ?? candidates.reduce<Candidate>((best, candidate) => {
    if (candidate.totalDeficit < best.totalDeficit) return candidate
    if (candidate.totalDeficit === best.totalDeficit && candidate.order < best.order) return candidate
    return best
  }, candidates[0])

  const diskShort = params.ignoreDisk ? false : diskBytes < weightsBytes
  const memoryFits = fitCandidate !== null
  const verdict: Evaluation['verdict'] = !memoryFits || diskShort ? 'does_not_fit' : fitCandidate.mode === 'gpu+ram' ? 'fits_with_offload' : 'fits'
  const fullResidentOverhead = runtimeBase + workspace
  const fullGpuRequired = weightsBytes + kvBytes + stateBytes + fullResidentOverhead
  const fullCpuRequired = weightsBytes + kvBytes + stateBytes + fullResidentOverhead

  /* Домены памяти */
  const domains: MemoryDomain[] = []
  const addDomain = (id: DomainId, label: string, capacityBytes: number | null, use: Use | null, status: MemoryDomain['status'], note: string): void => {
    const items = use?.items ?? { weightsBytes: 0, kvCacheBytes: 0, stateBytes: 0, overheadBytes: 0 }
    const requiredBytes = use?.requiredBytes ?? 0
    domains.push({
      id,
      label,
      capacityBytes,
      requiredBytes,
      remainingBytes: capacityBytes === null ? null : capacityBytes - requiredBytes,
      sharePercent: capacityBytes === null || capacityBytes === 0 ? null : (requiredBytes / capacityBytes) * 100,
      status,
      items,
      note,
    })
  }
  const diskUse: Use = makeUse(diskBytes, { weightsBytes, kvCacheBytes: 0, stateBytes: 0, overheadBytes: 0 })
  const diskNote = 'Файл модели (оценка размера весов); метаданные и токенизатор не учитываются.'
  const diskStatus: MemoryDomain['status'] = diskBytes >= weightsBytes ? 'fits' : 'short'

  if (memoryFits || !vram) {
    // Полное размещение или ближайший вариант — домены выбранного кандидата.
    const chosen = memoryFits ? fitCandidate : bestCandidate
    if (vram !== null) {
      if (chosen.vram) {
        addDomain('vram', 'Видеопамять (VRAM)', vram, chosen.vram, chosen.vram.deficit > 0 ? 'short' : 'fits', 'Веса, KV-кэш и рабочий буфер в VRAM.')
      } else {
        addDomain('vram', 'Видеопамять (VRAM)', vram, null, 'unused', 'Видеопамять не используется: модель размещена в RAM / единой памяти.')
      }
    }
    if (chosen.ram) {
      const ramHasData = chosen.ram.items.weightsBytes + chosen.ram.items.kvCacheBytes + chosen.ram.items.stateBytes > 0
      addDomain(
        'ram',
        unified ? 'Единая память (RAM/VRAM)' : 'Оперативная память (RAM)',
        ramCapacity,
        chosen.ram,
        chosen.ram.deficit > 0 ? 'short' : 'fits',
        ramHasData ? (unified ? 'Веса, KV-кэш и рабочий буфер в единой памяти.' : 'Веса, KV-кэш и рабочий буфер в RAM.') : 'Резерв host-процесса при работе с GPU.',
      )
    }
  } else {
    // Памяти не хватает: показываем требования полного размещения в VRAM и RAM.
    addDomain('vram', 'Видеопамять (VRAM)', vram, makeUse(vram, { weightsBytes, kvCacheBytes: kvBytes, stateBytes, overheadBytes: fullResidentOverhead }), fullGpuRequired <= vram ? 'fits' : 'short', 'Полное размещение в VRAM (веса, KV-кэш, рабочий буфер).')
    addDomain(
      'ram',
      'Оперативная память (RAM)',
      ramCapacity,
      makeUse(ramCapacity, { weightsBytes, kvCacheBytes: kvBytes, stateBytes, overheadBytes: fullResidentOverhead }),
      fullCpuRequired <= ramCapacity ? 'fits' : 'short',
      backend.supportsCpuOnly ? 'Полное размещение в RAM (CPU-режим).' : 'Полное размещение в RAM (CPU-режим; этот backend его не поддерживает).',
    )
  }
  addDomain('disk', 'Накопитель', diskBytes, diskUse, diskStatus, diskNote)

  const overheadParts = bestCandidate.overheadParts
  const overheadBytes = bestCandidate.overheadBytes
  const breakdown: MemoryBreakdown = {
    weightsBytes,
    kvCacheBytes: kvBytes,
    stateBytes,
    overheadBytes,
    overheadParts,
    totalRequiredBytes: weightsBytes + kvBytes + stateBytes + overheadBytes,
    note:
      'Суммарные требования к памяти для выбранного/ближайшего варианта (VRAM + RAM); не сравнивайте эту сумму с одним объёмом памяти. В доменах VRAM и RAM при нехватке показаны альтернативные варианты полного размещения.',
  }

  /* Пик загрузки */
  let loadPeak: LoadPeak | undefined
  if (verdict !== 'does_not_fit' || (memoryFits && diskShort)) {
    const chosen = fitCandidate ?? bestCandidate
    const gpuUsed = chosen.mode === 'gpu' || chosen.mode === 'gpu+ram'
    let ramPeak: number
    if (!gpuUsed) {
      ramPeak = chosen.ram?.requiredBytes ?? 0
    } else if (backend.loadStaging === 'full') {
      ramPeak = hostReserve + weightsBytes
    } else {
      ramPeak = hostReserve + Math.min(weightsBytes, LOAD_STAGING_CAP_BYTES)
    }
    const vramPeak = chosen.vram?.requiredBytes ?? 0
    loadPeak = {
      diskReadBytes: weightsBytes,
      ramPeakBytes: roundBytes(ramPeak),
      vramPeakBytes: vramPeak,
      note:
        backend.loadStaging === 'full'
          ? 'Пик загрузки: файл читается с диска целиком и загружается в память (vLLM/MLX) или в VRAM после буферизации в RAM.'
          : 'Пик загрузки: файл читается с диска; RAM — резерв host-процесса и буфер загрузки до 1 ГБ (при mmap/чанках); VRAM — требование размещения. Точный пик зависит от реализации backend.',
    }
  }

  /* Размещение */
  let placement: PlacementInfo | undefined
  if (memoryFits && fitCandidate) {
    const vramWeights = fitCandidate.vram?.items.weightsBytes ?? 0
    const ramWeights = fitCandidate.ram?.items.weightsBytes ?? 0
    const notes: string[] = []
  if (fitCandidate.mode === 'gpu') {
      notes.push('Веса, KV-кэш и рабочий буфер полностью в VRAM.')
      if (variant.architecture === 'moe') notes.push('Все эксперты MoE находятся в VRAM.')
    } else if (fitCandidate.mode === 'cpu') {
      if (vram !== null && vram > 0) {
        notes.push(`VRAM не используется: для полного размещения в VRAM нужно ≈ ${formatBytes(fullGpuRequired)} (есть ${formatBytes(vram)}).`)
      }
      notes.push('Веса, KV-кэш и рабочий буфер в RAM; вычисления на CPU.')
      if (variant.architecture === 'moe') notes.push('Все эксперты MoE находятся в RAM.')
    } else if (fitCandidate.mode === 'unified') {
      notes.push('Единая память: веса, KV-кэш и рабочий буфер учитываются в общем объёме RAM; отдельной VRAM нет.')
      if (variant.architecture === 'moe') notes.push('Все эксперты MoE находятся в единой памяти.')
    } else {
      notes.push(`В VRAM: ${formatBytes(vramWeights)} весов; в RAM: ${formatBytes(ramWeights)} весов; KV-кэш — ${fitCandidate.kvDomain === 'vram' ? 'в VRAM' : 'в RAM'}.`)
      if (variant.architecture === 'moe') notes.push('Для MoE выгрузка агрегатная: все эксперты делятся между VRAM и RAM.')
      notes.push('Частичная выгрузка обычно медленнее полного размещения на GPU; скорость не выводится без измерений.')
    }
    placement = {
      mode: fitCandidate.mode,
      label: fitCandidate.label,
      vramWeightBytes: vramWeights,
      ramWeightBytes: ramWeights,
      kvDomain: fitCandidate.kvDomain,
      notes,
    }
  }

  /* Узкое место */
  let bottleneck: BottleneckInfo
  let limitingResource: BottleneckResource
  if (memoryFits && diskShort) {
    limitingResource = 'disk'
    bottleneck = {
      resource: 'disk',
      title: 'Не хватает места на накопителе',
      detail: `Для файла модели нужно ≈ ${formatBytes(weightsBytes)}, свободно ${formatBytes(diskBytes)}; не хватает ${formatBytes(weightsBytes - diskBytes)}. Освободите место или выберите меньшее квантование/модель. Памяти при этом достаточно.`,
    }
  } else if (memoryFits && fitCandidate) {
    const chosen = fitCandidate
    if (chosen.mode === 'gpu' && chosen.vram) {
      limitingResource = 'vram'
      const remaining = vram! - chosen.vram.requiredBytes
      const percent = vram! > 0 ? (remaining / vram!) * 100 : 0
      const tight = percent < TIGHT_HEADROOM_PERCENT
      bottleneck = {
        resource: 'vram',
        title: `${tight ? 'Видеопамять почти заполнена' : 'Запас видеопамяти'}: ${formatBytes(remaining)} (${formatPercent(percent)})`,
        detail: `Модель целиком помещается в VRAM. Этот запас ограничивает увеличение контекста или размера модели.${tight ? ' Запас меньше 10%: возможны ошибки выделения памяти из-за фрагментации и драйвера.' : ''} Скорость не выводится: нет измерений.`,
      }
    } else if (chosen.mode === 'gpu+ram' && chosen.vram && chosen.ram) {
      limitingResource = 'vram'
      bottleneck = {
        resource: 'vram',
        title: 'Видеопамять: модель не помещается целиком, часть весов выгружена в RAM',
        detail: `В VRAM ${formatBytes(chosen.vram.items.weightsBytes)} весов, в RAM ${formatBytes(chosen.ram.items.weightsBytes)} весов; KV-кэш — ${chosen.kvDomain === 'vram' ? 'в VRAM' : 'в RAM'}. Запас RAM: ${formatBytes(ramCapacity - chosen.ram.requiredBytes)}. Частичная выгрузка обычно медленнее полного размещения на GPU; скорость не выводится: нет измерений.`,
      }
    } else if (chosen.mode === 'cpu' && vram !== null && vram > 0) {
      limitingResource = 'vram'
      bottleneck = {
        resource: 'vram',
        title: 'Модель не помещается в VRAM целиком: запуск на CPU',
        detail: `Для полного размещения в VRAM нужно ≈ ${formatBytes(fullGpuRequired)} (есть ${formatBytes(vram)}). Модель помещается в RAM (${formatBytes(chosen.ram?.requiredBytes ?? 0)} из ${formatBytes(ramCapacity)}); вычисления пойдут на CPU. Скорость не выводится: нет измерений.`,
      }
    } else {
      limitingResource = 'ram'
      const remaining = ramCapacity - (chosen.ram?.requiredBytes ?? 0)
      const percent = ramCapacity > 0 ? (remaining / ramCapacity) * 100 : 0
      const tight = percent < TIGHT_HEADROOM_PERCENT
      bottleneck = {
        resource: 'ram',
        title: `${tight ? 'Оперативная память почти заполнена' : 'Запас оперативной памяти'}: ${formatBytes(remaining)} (${formatPercent(percent)})`,
        detail: unified
          ? `Модель целиком помещается в единой памяти.${tight ? ' Запас меньше 10%: возможны ошибки выделения памяти.' : ''} Скорость не выводится: нет измерений.`
          : `Модель целиком помещается в RAM; вычисления на CPU.${tight ? ' Запас меньше 10%.' : ''} Скорость не выводится: нет измерений.`,
      }
    }
  } else {
    const chosen = bestCandidate
    if (chosen.mode === 'gpu+ram' && chosen.vram && chosen.ram && chosen.ram.deficit >= chosen.vram.deficit) {
      limitingResource = 'ram'
    } else if (vram !== null && chosen.deficit.vram >= chosen.deficit.ram && chosen.deficit.vram > 0) {
      limitingResource = 'vram'
    } else if (chosen.deficit.ram > 0) {
      limitingResource = 'ram'
    } else {
      limitingResource = 'vram'
    }
    const parts: string[] = []
    if (vram !== null) {
      parts.push(`полное размещение в VRAM: нужно ≈ ${formatBytes(fullGpuRequired)}, есть ${formatBytes(vram)}${fullGpuRequired > vram ? ` (не хватает ${formatBytes(fullGpuRequired - vram)})` : ''}`)
    }
    if (chosen.mode === 'gpu+ram' && chosen.vram && chosen.ram) {
      parts.push(`частичная выгрузка: в VRAM ${formatBytes(chosen.vram.items.weightsBytes)} весов, в RAM нужно ≈ ${formatBytes(chosen.ram.requiredBytes)}${chosen.ram.deficit > 0 ? ` (не хватает ${formatBytes(chosen.ram.deficit)})` : ''}`)
    }
    if (unified || backend.supportsCpuOnly) {
      parts.push(`полное размещение в RAM: нужно ≈ ${formatBytes(fullCpuRequired)}, есть ${formatBytes(ramCapacity)}${fullCpuRequired > ramCapacity ? ` (не хватает ${formatBytes(fullCpuRequired - ramCapacity)})` : ''}`)
    }
    const restrictions: string[] = []
    if (streamingMode === 'off') restrictions.push('режим «Только резидентно» запрещает выгрузку в RAM')
    if (streamingMode === 'expert-stream') restrictions.push('потоковая загрузка экспертов с диска недоступна')
    if (!backend.partialOffload && streamingMode !== 'off') restrictions.push(`${backend.label} не поддерживает частичную выгрузку в RAM`)
    const restrictionText = restrictions.length ? ` Ограничения: ${restrictions.join('; ')}.` : ''
    bottleneck = {
      resource: limitingResource,
      title:
        limitingResource === 'vram'
          ? 'Не хватает видеопамяти'
          : limitingResource === 'ram'
            ? 'Не хватает оперативной памяти'
            : 'Не хватает памяти',
      detail: `Ни один вариант размещения не помещается. ${parts.join('; ')}.${restrictionText} Скорость не выводится: нет измерений.`,
    }
  }

  /* Потоковая загрузка */
  const capabilities = streamingCapabilities(backend, osInfo, storageInfo)
  let used: StreamingReport['used']
  if (memoryFits && fitCandidate?.mode === 'gpu+ram') used = 'partial-offload'
  else if (memoryFits) used = streamingMode === 'mmap' || (streamingMode === 'auto' && capabilities.mmap.supported) ? 'mmap' : 'none'
  else if (streamingMode === 'expert-stream' || (streamingMode === 'mmap' && !capabilities.mmap.supported)) used = 'unavailable'
  else used = 'none'

  const streamingNotes: string[] = []
  if (streamingMode === 'expert-stream') {
    streamingNotes.push(
      'Запрошена потоковая загрузка экспертов с диска — она недоступна ни одному из доступных backend. Диск не считается памятью: оценка учитывает только VRAM и RAM; часть весов может быть выгружена только в RAM (если backend это поддерживает).',
    )
  }
  if (streamingMode === 'mmap') {
    streamingNotes.push('mmap используется для чтения файла весов; он не уменьшает рабочий набор весов в VRAM/RAM. Подкачка ОС не считается гарантированным запуском.')
  }
  if (streamingMode === 'off') {
    streamingNotes.push('Потоковая загрузка и mmap отключены: учитывается только полное размещение в VRAM или RAM.')
  }
  if (capabilities.mmap.supported && (storageInfo.id === 'hdd' || storageInfo.id === 'emmc')) {
    streamingNotes.push(`${storageInfo.label}: загрузка и возможная подкачка будут медленными; скорость не оценивается.`)
  }
  if (!capabilities.mmap.supported && storageInfo.id === 'network') {
    streamingNotes.push('Сетевое хранилище: mmap не используется; для запуска файл модели лучше скачать на локальный накопитель.')
  }
  if (fitCandidate?.mode === 'gpu+ram' && variant.architecture === 'moe' && capabilities.expertOffloadToRam.supported) {
    streamingNotes.push('Для MoE с llama.cpp экспертов можно держать в RAM (--n-cpu-moe / -ot); оценка выгрузки агрегатная.')
  }
  if (memoryFits && used === 'partial-offload') streamingNotes.push('Итог достигнут частичной выгрузкой весов в RAM; это учитывается в вердикте «Помещается с выгрузкой в RAM».')

  const streaming: StreamingReport = {
    requested: streamingMode,
    requestedLabel: streamingInfo.label,
    mmap: capabilities.mmap,
    partialOffload: capabilities.partialOffload,
    expertOffloadToRam: capabilities.expertOffloadToRam,
    expertStreamFromDisk: capabilities.expertStreamFromDisk,
    used,
    notes: streamingNotes,
  }

  /* Память */
  const memory: MemoryInfo = {
    breakdown,
    domains,
    ...(loadPeak ? { loadPeak } : {}),
    note:
      verdict === 'does_not_fit'
        ? 'Показаны требования для полного размещения в VRAM и RAM; ближайший вариант может быть частичной выгрузкой — см. «Узкое место».'
        : 'Домены памяти показывают, где окажутся веса, KV-кэш и накладные расходы; сумма по доменам не складывается в один объём.',
  }

  return {
    params,
    weightsBytes,
    activeWeightBytes,
    kvCacheBytes: kvBytes,
    stateBytes,
    workspaceBytes: workspace,
    runtimeBaseBytes: runtimeBase,
    hostReserveBytes: hostReserve,
    memory,
    ...(placement ? { placement } : {}),
    bottleneck,
    streaming,
    verdict,
    memoryFits,
    diskShort,
    disk: { requiredBytes: weightsBytes, freeBytes: diskBytes, enough: !diskShort },
    headroomPercent: fitCandidate?.headroomPercent ?? null,
    limitingResource,
    bestCandidate,
    fitCandidate,
  }
}

/* ── Сборка результата ────────────────────────────────────────────────────── */

function buildModelEstimate(value: NormalizedCalculatorInput): ModelEstimate | undefined {
  const variant = value.variantId ? getVariant(value.variantId) : undefined
  const quantization = value.quantizationId ? getQuantization(value.quantizationId) : undefined
  if (!variant || !quantization) return undefined
  const backend = value.runtime.backend ? getBackend(value.runtime.backend) : undefined
  const contextTokens = value.contextTokens ?? 0
  const format = backend && quantization.formats.includes(backend.nativeFormat) ? backend.nativeFormat : quantization.formats[0]
  const weightsBytes = weightsBytesFor(variant, quantization)
  const activeWeightBytes = activeWeightsBytesFor(variant, quantization)
  const model: ModelEstimate = {
    variantId: variant.id,
    repo: variant.repo,
    name: variant.name,
    architecture: variant.architecture,
    params: { ...variant.params },
    quantization: {
      id: quantization.id,
      label: quantization.label,
      bitsPerWeight: quantization.bitsPerWeight,
      format,
      note: quantization.note,
    },
    contextTokens,
    weightsBytes,
    activeWeightBytes,
    weightsSource: 'estimate',
    kvCacheBytes: kvCacheBytes(variant, contextTokens),
    stateBytes: 0,
    source: variant.source,
  }
  if (variant.architecture === 'moe' && variant.experts) {
    model.moe = {
      experts: variant.experts.count,
      topK: variant.experts.topK,
      moeIntermediateSize: variant.experts.moeIntermediateSize,
      activeParams: variant.params.active,
      totalParams: variant.params.total,
      note: 'Активные параметры — оценка по config.json; без потоковой загрузки в памяти должны находиться все эксперты.',
    }
  }
  return model
}

function baseResult(options: AssessOptions, generatedAt: string): CalculatorResult {
  return {
    engine: 'dequant-reference',
    engineLabel: DEQUANT_REFERENCE_LABEL,
    isMagnitude: false,
    magnitudeUsed: false,
    magnitude: options.magnitude,
    source: ENGINE_SOURCE,
    assumptions: ASSUMPTIONS,
    verdict: 'insufficient_data',
    verdictLabel: VERDICT_LABELS.insufficient_data,
    summary: '',
    improvements: [],
    missing: [],
    blockers: [],
    warnings: [],
    speed: createSpeedInfo(),
    generatedAt,
  }
}

export interface AssessOptions {
  magnitude: MagnitudeStatus
  now?: Date | string
}

export class CalculatorInputError extends Error {
  status: number
  code: string
  details?: Record<string, unknown>

  constructor(validation: Extract<InputValidationResult, { ok: false }>) {
    super(validation.message)
    this.name = 'CalculatorInputError'
    this.status = validation.status
    this.code = validation.code
    this.details = validation.details
  }
}

function missingSummary(missing: MissingParam[]): string {
  const labels = missing.map(item => item.label)
  return `Недостаточно данных: заполните поля — ${labels.join(', ')}. Пока не заполнены все поля, возможность запуска не оценивается.`
}

function buildUnsupportedImprovements(blockers: Blocker[], backend: BackendInfo | undefined, variant: ModelVariant | undefined, quantization: QuantizationInfo | undefined, contextTokens: number | null): Improvement[] {
  const improvements: Improvement[] = []
  for (const blocker of blockers) {
    if (blocker.code === 'backend_os' && backend) {
      const alternative = calculatorCatalog.backends.filter(item => item.id === 'llama.cpp' || item.id === 'ollama' || item.id === 'lm-studio')
      improvements.push({
        id: 'fix-backend-os',
        kind: 'backend',
        title: `Выберите backend, поддерживаемый вашей ОС`,
        detail: `Для этой ОС подойдут: ${alternative.map(item => item.label).join(', ')}. ${backend.label} работает только в: ${backend.os.map(id => getOperatingSystem(id)?.label ?? id).join(', ')}.`,
        recommended: true,
      })
    } else if (blocker.code === 'quant_format' && backend && quantization) {
      const compatible = calculatorCatalog.quantizations.filter(item => item.formats.includes(backend.nativeFormat))
      improvements.push({
        id: 'fix-quant-format',
        kind: 'quantization',
        title: `Выберите квантование формата ${backend.nativeFormatLabel}`,
        detail: `${backend.label} работает с ${backend.nativeFormatLabel}; квантование «${quantization.label}» не подойдёт. Доступные варианты: ${compatible.map(item => item.label).join(', ')}.`,
        recommended: true,
      })
    } else if (blocker.code === 'context_limit' && variant && contextTokens) {
      improvements.push({
        id: 'fix-context-limit',
        kind: 'context',
        title: `Уменьшите контекст до ${formatInteger(variant.context.maxTokens)} токенов`,
        detail: `Максимум модели ${variant.name} — ${formatContext(variant.context.maxTokens)}; запрошено ${formatContext(contextTokens)}.`,
        recommended: true,
      })
    } else if (blocker.code === 'vram_required' && backend) {
      improvements.push({
        id: 'fix-vram-required',
        kind: 'backend',
        title: 'Укажите VRAM или выберите llama.cpp для CPU-режима',
        detail: `${backend.label} требует видеокарту. Если видеокарты нет, выберите llama.cpp (GGUF) или Ollama/LM Studio — они работают на CPU.`,
        recommended: true,
      })
    } else if (blocker.code === 'streaming_unsupported') {
      improvements.push({
        id: 'fix-streaming',
        kind: 'streaming',
        title: 'Выберите режим «Авто» или локальный накопитель',
        detail: 'Режим mmap доступен только для backend с mmap (llama.cpp, Ollama, LM Studio) и локального накопителя (NVMe/SSD/HDD/eMMC).',
        recommended: true,
      })
    }
  }
  return improvements
}

function buildWarnings(evaluation: Evaluation, value: NormalizedCalculatorInput): string[] {
  const warnings: string[] = []
  const { variant, quantization } = evaluation.params
  if (evaluation.verdict === 'does_not_fit' && evaluation.memoryFits && evaluation.diskShort) {
    warnings.push('Памяти достаточно, но файл модели не помещается в указанное свободное место на накопителе.')
  }
  if (evaluation.verdict === 'fits_with_offload') {
    warnings.push('Модель не помещается целиком ни в VRAM, ни в RAM; оценка предполагает частичную выгрузку в RAM. Скорость такой конфигурации не выводится: нет измерений.')
  }
  if (variant.architecture === 'moe') {
    warnings.push('MoE: активные параметры меньше общих, но без потоковой загрузки в памяти должны находиться все эксперты.')
  }
  if (evaluation.fitCandidate?.mode === 'cpu' && value.hardware.vramGB !== null && value.hardware.vramGB > 0 && !evaluation.params.osInfo.unifiedMemory) {
    warnings.push('Модель помещается в RAM, но не в VRAM: расчёт предполагает запуск на CPU. Скорость не оценивается.')
  }
  if (evaluation.params.osInfo.unifiedMemory && value.hardware.vramGB !== null && value.hardware.vramGB > 0) {
    warnings.push('На macOS VRAM не учитывается отдельно: используется единая память (RAM).')
  }
  if (value.runtime.streaming === 'expert-stream') {
    warnings.push('Потоковая загрузка экспертов с диска недоступна: оценка учитывает только VRAM и RAM. Подробности — в блоке «Потоковая загрузка».')
  }
  if (quantization.id === 'fp16' && variant.sourceWeights.dtype === 'F32') {
    warnings.push(`Официальный репозиторий ${variant.repo} хранит F32-веса (${formatBytes(variant.sourceWeights.totalFileSizeBytes, 0)}); оценка FP16 предполагает BF16/FP16-веса (${formatBytes(variant.params.total * 2, 0)}).`)
  }
  if (evaluation.verdict !== 'does_not_fit' && evaluation.headroomPercent !== null && evaluation.headroomPercent < TIGHT_HEADROOM_PERCENT) {
    warnings.push(`Запас памяти меньше ${TIGHT_HEADROOM_PERCENT}%: возможны ошибки выделения из-за фрагментации и драйвера.`)
  }
  if (evaluation.verdict !== 'does_not_fit') {
    warnings.push('Оценка основана на допущениях (веса, KV в FP16, накладные расходы); это не измерение и не гарантия запуска.')
  }
  return warnings
}

interface ImprovementEntry {
  improvement: Improvement
  priority: number
}

function buildImprovements(evaluation: Evaluation): Improvement[] {
  const { variant, quantization, contextTokens, osInfo, backend, streamingMode, streamingInfo } = evaluation.params
  const entries: ImprovementEntry[] = []
  const seen = new Set<string>()
  let priority = 0
  const add = (improvement: Improvement, kindPriority = priority++) => {
    if (seen.has(improvement.id)) return
    seen.add(improvement.id)
    entries.push({ improvement, priority: kindPriority })
  }

  const vram = osInfo.unifiedMemory ? null : evaluation.params.vramGB
  const base: EvaluateParams = { ...evaluation.params, streamingInfo }
  const tryEvaluate = (overrides: Partial<EvaluateParams>): Evaluation => evaluateConfiguration({ ...base, ...overrides })
  const fitsOutcome = (verdict: Evaluation['verdict']): boolean => verdict !== 'does_not_fit'
  const outcomeWord = (candidate: Evaluation): string => {
    if (candidate.verdict === 'fits_with_offload') return 'помещается с частичной выгрузкой в RAM'
    if (candidate.placement?.mode === 'cpu' && vram !== null && vram > 0) return 'помещается в RAM (запуск на CPU)'
    if (candidate.placement?.mode === 'unified') return 'помещается в единую память'
    if (candidate.placement?.mode === 'gpu') return 'помещается в VRAM'
    return 'помещается'
  }

  const memoryFits = evaluation.memoryFits
  const needsSmaller = !memoryFits || evaluation.diskShort

  if (evaluation.diskShort) {
    const deficit = evaluation.disk.requiredBytes - evaluation.disk.freeBytes
    add({
      id: 'storage-free',
      kind: 'storage',
      title: 'Освободите место на накопителе',
      detail: `Для файла модели нужно ≈ ${formatBytes(evaluation.disk.requiredBytes)}, свободно ${formatBytes(evaluation.disk.freeBytes)}. Не хватает ${formatBytes(deficit)}. Освободите место или выберите меньшее квантование/модель.`,
      recommended: true,
    })
  }

  if (needsSmaller) {
    // 1. Меньшее квантование (с тем же backend, моделью и контекстом).
    const compatible = calculatorCatalog.quantizations.filter(item => item.formats.includes(backend.nativeFormat))
    const smaller = compatible
      .filter(item => item.bitsPerWeight < quantization.bitsPerWeight - 0.001)
      .sort((a, b) => b.bitsPerWeight - a.bitsPerWeight)
    for (const candidateQuant of smaller) {
      const alt = tryEvaluate({ quantization: candidateQuant })
      if (fitsOutcome(alt.verdict)) {
        add({
          id: `quant-${candidateQuant.id}`,
          kind: 'quantization',
          title: `Смените квантование на ${candidateQuant.label}`,
          detail: `Вес модели уменьшится с ${formatBytes(evaluation.weightsBytes)} до ${formatBytes(alt.weightsBytes)}. По оценке модель ${outcomeWord(alt)}. Качество может снизиться: проверьте на своих задачах.`,
          recommended: true,
        })
        break
      }
    }

    // 2. Уменьшение контекста (если модель не помещается по памяти).
    if (!memoryFits && contextTokens > MIN_REDUCED_CONTEXT) {
      let low = MIN_REDUCED_CONTEXT
      let high = contextTokens - 1
      let best: { context: number; evaluation: Evaluation } | null = null
      while (low <= high) {
        const middle = Math.floor((low + high) / 2)
        const alt = tryEvaluate({ contextTokens: middle, ignoreDisk: true })
        if (fitsOutcome(alt.verdict)) {
          best = { context: middle, evaluation: alt }
          low = middle + 1
        } else {
          high = middle - 1
        }
      }
      if (best && best.context < contextTokens) {
        add({
          id: `context-${best.context}`,
          kind: 'context',
          title: `Уменьшите контекст до ${formatContext(best.context)}`,
          detail: `KV-кэш и рабочий буфер уменьшатся: KV-кэш с ${formatBytes(evaluation.kvCacheBytes)} до ${formatBytes(best.evaluation.kvCacheBytes)}. По оценке модель ${outcomeWord(best.evaluation)}. Полный контекст ${formatContext(contextTokens)} не помещается.`,
          recommended: true,
        })
      }
    }

    // 3. Квантование KV-кэша (Q8_0): примерно вдвое меньше KV.
    if (!memoryFits) {
      const alt = tryEvaluate({ kvBytesPerElement: KV_QUANTIZED_BYTES_PER_ELEMENT, ignoreDisk: true })
      if (fitsOutcome(alt.verdict)) {
        add({
          id: 'kv-q8',
          kind: 'kv-cache',
          title: 'Квантуйте KV-кэш (например, Q8_0)',
          detail: `KV-кэш уменьшится примерно вдвое: с ${formatBytes(evaluation.kvCacheBytes)} до ${formatBytes(alt.kvCacheBytes)}. По оценке модель ${outcomeWord(alt)}. Поддержка зависит от backend: llama.cpp — --cache-type-k/v q8_0, vLLM — FP8 KV; проверьте документацию.`,
          recommended: true,
        })
      }
    }

    // 4. Меньшая модель из каталога с тем же квантованием и контекстом.
    const alternatives = calculatorCatalog.variants
      .filter(item => item.id !== variant.id && item.context.maxTokens >= contextTokens)
      .sort((a, b) => b.params.total - a.params.total)
    let modelSuggestions = 0
    for (const candidateVariant of alternatives) {
      if (modelSuggestions >= 2) break
      const alt = tryEvaluate({ variant: candidateVariant })
      if (fitsOutcome(alt.verdict)) {
        modelSuggestions += 1
        add({
          id: `model-${candidateVariant.id}`,
          kind: 'model',
          title: `Рассмотрите модель меньше: ${candidateVariant.name}`,
          detail: `С тем же квантованием ${quantization.shortLabel} и контекстом ${formatContext(contextTokens)}: веса ≈ ${formatBytes(alt.weightsBytes)} (${formatParams(candidateVariant.params.total)} параметров), по оценке ${outcomeWord(alt)}.`,
          recommended: true,
        })
      }
    }
  }

  // 5. Частичная выгрузка на GPU, когда модель уже помещается в RAM.
  if (memoryFits && !evaluation.diskShort && evaluation.placement?.mode === 'cpu' && vram !== null && vram > 0 && backend.partialOffload) {
    const gpuWeights = Math.min(evaluation.weightsBytes, Math.max(0, roundBytes(vram * GIB) - evaluation.runtimeBaseBytes))
    if (gpuWeights > 0) {
      const hint = backend.id === 'llama.cpp' ? '-ngl / --n-gpu-layers; для MoE — --n-cpu-moe или -ot' : backend.id === 'ollama' ? 'параметр num_gpu' : 'настройка GPU offload в интерфейсе'
      add({
        id: 'enable-offload',
        kind: 'memory',
        title: 'Включите частичную выгрузку на GPU',
        detail: `Модель уже помещается в RAM; в VRAM можно выгрузить до ${formatBytes(gpuWeights)} весов (${hint}). Это может ускорить генерацию, но скорость не оценивается: нужны измерения.`,
        recommended: false,
      })
    }
  }

  // 6. Сколько VRAM нужно, чтобы держать модель целиком на GPU.
  if (memoryFits && !evaluation.diskShort && evaluation.placement?.mode === 'gpu+ram' && vram !== null) {
    const fullGpuNeed = evaluation.weightsBytes + evaluation.kvCacheBytes + evaluation.stateBytes + evaluation.runtimeBaseBytes + evaluation.workspaceBytes
    add({
      id: 'more-vram',
      kind: 'memory',
      title: `Для полного размещения в VRAM нужно ≈ ${formatBytes(fullGpuNeed)} видеопамяти`,
      detail: `Сейчас VRAM ${formatBytes(vram)}; в VRAM размещено ${formatBytes(evaluation.placement.vramWeightBytes)} весов, остальное — в RAM. Больше VRAM уменьшит выгрузку; скорость не оценивается.`,
      recommended: false,
    })
  }

  // 7. Если запрещена выгрузка, но она бы помогла.
  if (!memoryFits && streamingMode === 'off' && vram !== null && vram > 0 && backend.partialOffload) {
    const alt = tryEvaluate({ streamingMode: 'auto' })
    if (fitsOutcome(alt.verdict)) {
      add({
        id: 'enable-streaming',
        kind: 'streaming',
        title: 'Разрешите частичную выгрузку в RAM',
        detail: `Режим «Только резидентно» запрещает выгрузку в RAM. С режимом «Авто» по оценке модель ${outcomeWord(alt)}.`,
        recommended: true,
      })
    }
  }

  // 8. Потоковая загрузка экспертов с диска недоступна.
  if (streamingMode === 'expert-stream') {
    add({
      id: 'expert-stream-unavailable',
      kind: 'streaming',
      title: 'Потоковая загрузка экспертов с диска недоступна',
      detail: `${streamingInfo.description} Доступные backend могут выгрузить часть весов только в RAM; диск не считается памятью. Magnitude поддерживает streamed expert bank, но сборка/запуск заблокированы (нет Rust 1.91.1/cargo; оценка требует измеренных ExecutorCosts).`,
      recommended: false,
    })
  }

  // 9. Если ничего рекомендуемого не нашлось — общий совет по памяти.
  const hasRecommended = entries.some(entry => entry.improvement.recommended)
  if (!memoryFits && !hasRecommended) {
    const shortages: string[] = []
    const vramDomain = evaluation.memory.domains.find(domain => domain.id === 'vram')
    const ramDomain = evaluation.memory.domains.find(domain => domain.id === 'ram')
    if (vramDomain && vramDomain.remainingBytes !== null && vramDomain.remainingBytes < 0) shortages.push(`VRAM: не хватает ${formatBytes(-vramDomain.remainingBytes)}`)
    if (ramDomain && ramDomain.remainingBytes !== null && ramDomain.remainingBytes < 0) shortages.push(`RAM: не хватает ${formatBytes(-ramDomain.remainingBytes)}`)
    add({
      id: 'increase-memory',
      kind: 'memory',
      title: 'Увеличьте память или уменьшите требования',
      detail: `${shortages.length ? `Ближайший вариант: ${shortages.join(', ')}. ` : ''}Увеличьте VRAM/RAM, выберите меньшее квантование или модель, либо уменьшите контекст.`,
      recommended: true,
    })
  }

  // 10. Скорость: только измерение.
  if (memoryFits && !evaluation.diskShort) {
    add({
      id: 'measure-speed',
      kind: 'measurement',
      title: 'Измерьте скорость на своей машине',
      detail: 'Калькулятор не выводит токены в секунду: для этого нужны замеры. Запустите бенчмарк (например, llama-bench) на своей конфигурации после загрузки модели; он же покажет реальный запас памяти.',
      recommended: false,
    })
  }

  entries.sort((a, b) => {
    if (a.improvement.recommended !== b.improvement.recommended) return a.improvement.recommended ? -1 : 1
    return a.priority - b.priority
  })
  return entries.slice(0, 6).map(entry => entry.improvement)
}

function buildSummary(evaluation: Evaluation): string {
  const { variant, quantization } = evaluation.params
  const name = `${variant.name} (${quantization.shortLabel})`
  if (evaluation.verdict === 'fits' && evaluation.placement) {
    if (evaluation.placement.mode === 'gpu') {
      const vram = evaluation.memory.domains.find(domain => domain.id === 'vram')
      return `Модель ${name} помещается целиком в VRAM: нужно ≈ ${formatBytes(vram?.requiredBytes ?? 0)} из ${formatBytes(vram?.capacityBytes ?? 0)} (запас ${formatBytes(vram?.remainingBytes ?? 0)}). Веса ≈ ${formatBytes(evaluation.weightsBytes)}, KV-кэш ≈ ${formatBytes(evaluation.kvCacheBytes)}, накладные расходы ≈ ${formatBytes(evaluation.memory.breakdown.overheadBytes)}. Скорость не выводится: нет измерений.`
    }
    if (evaluation.placement.mode === 'unified') {
      const ram = evaluation.memory.domains.find(domain => domain.id === 'ram')
      return `Модель ${name} помещается в единую память: нужно ≈ ${formatBytes(ram?.requiredBytes ?? 0)} из ${formatBytes(ram?.capacityBytes ?? 0)} (запас ${formatBytes(ram?.remainingBytes ?? 0)}). Веса ≈ ${formatBytes(evaluation.weightsBytes)}, KV-кэш ≈ ${formatBytes(evaluation.kvCacheBytes)}. Скорость не выводится: нет измерений.`
    }
    const ram = evaluation.memory.domains.find(domain => domain.id === 'ram')
    const gpuNote = evaluation.params.osInfo.unifiedMemory || evaluation.params.vramGB === null || evaluation.params.vramGB === 0
      ? ''
      : ' В VRAM целиком не помещается, поэтому запуск на CPU.'
    return `Модель ${name} помещается в RAM: нужно ≈ ${formatBytes(ram?.requiredBytes ?? 0)} из ${formatBytes(ram?.capacityBytes ?? 0)} (запас ${formatBytes(ram?.remainingBytes ?? 0)}).${gpuNote} Веса ≈ ${formatBytes(evaluation.weightsBytes)}, KV-кэш ≈ ${formatBytes(evaluation.kvCacheBytes)}. Скорость не выводится: нет измерений.`
  }
  if (evaluation.verdict === 'fits_with_offload' && evaluation.placement && evaluation.fitCandidate) {
    const candidate = evaluation.fitCandidate
    return `Модель ${name} не помещается целиком ни в VRAM, ни в RAM, но помещается с частичной выгрузкой: в VRAM ${formatBytes(candidate.vram?.items.weightsBytes ?? 0)} весов, в RAM ${formatBytes(candidate.ram?.items.weightsBytes ?? 0)} весов; всего нужно ≈ ${formatBytes(candidate.vram?.requiredBytes ?? 0)} VRAM и ≈ ${formatBytes(candidate.ram?.requiredBytes ?? 0)} RAM. Скорость не выводится: нет измерений.`
  }
  if (evaluation.memoryFits && evaluation.diskShort) {
    return `Модель ${name} помещается в памяти, но не помещается на накопитель: файлу нужно ≈ ${formatBytes(evaluation.disk.requiredBytes)}, свободно ${formatBytes(evaluation.disk.freeBytes)}.`
  }
  return `Модель ${name} не помещается при указанной конфигурации: ${evaluation.bottleneck.title.toLowerCase()}. Подробности — в блоках «Узкое место» и «Что улучшить».`
}

function resolveParams(value: NormalizedCalculatorInput): EvaluateParams | null {
  if (
    !value.variantId ||
    !value.quantizationId ||
    value.contextTokens === null ||
    !value.hardware.os ||
    !value.hardware.storageType ||
    value.hardware.ramGB === null ||
    value.hardware.cpuCores === null ||
    value.hardware.freeDiskGB === null ||
    !value.runtime.backend
  ) {
    return null
  }
  const variant = getVariant(value.variantId)
  const quantization = getQuantization(value.quantizationId)
  const osInfo = getOperatingSystem(value.hardware.os)
  const storageInfo = getStorageType(value.hardware.storageType)
  const backend = getBackend(value.runtime.backend)
  const streamingInfo = getStreamingMode(value.runtime.streaming)
  if (!variant || !quantization || !osInfo || !storageInfo || !backend || !streamingInfo) return null
  return {
    variant,
    quantization,
    contextTokens: value.contextTokens,
    osInfo,
    storageInfo,
    backend,
    streamingMode: value.runtime.streaming,
    streamingInfo,
    vramGB: osInfo.unifiedMemory ? null : value.hardware.vramGB,
    ramGB: value.hardware.ramGB,
    cpuCores: value.hardware.cpuCores,
    freeDiskGB: value.hardware.freeDiskGB,
  }
}

/**
 * Оценка по уже нормализованному входу. Используется сервером и клиентским
 * fallback; не бросает исключений на «недостаточно данных»/несовместимость.
 */
export function assessNormalized(value: NormalizedCalculatorInput, options: AssessOptions): CalculatorResult {
  const generatedAt = toIso(options.now)
  const result = baseResult(options, generatedAt)
  const model = buildModelEstimate(value)
  if (model) result.model = model

  const missing = collectMissing(value)
  if (missing.length > 0) {
    result.missing = missing
    result.verdict = 'insufficient_data'
    result.verdictLabel = VERDICT_LABELS.insufficient_data
    result.summary = missingSummary(missing)
    result.warnings.push('Расчёт не выполнен: не хватает данных. Возможность запуска не оценивается, пока не заполнены все поля.')
    if (model && value.contextTokens === null) result.warnings.push('KV-кэш не рассчитан: не указан контекст.')
    return result
  }

  const params = resolveParams(value)
  if (!params) {
    // Сюда попасть нельзя при согласованной валидации; страхуемся честным отказом.
    result.verdict = 'unsupported'
    result.verdictLabel = VERDICT_LABELS.unsupported
    result.blockers = [{ code: 'unresolved_reference', message: 'Не удалось сопоставить входные данные со справочником калькулятора.' }]
    result.summary = 'Конфигурация не поддерживается: не удалось сопоставить входные данные со справочником.'
    result.warnings.push('Память не оценивалась.')
    return result
  }

  const { variant, quantization, osInfo, storageInfo, backend, streamingInfo, contextTokens } = params

  /* Несовместимые комбинации — до расчёта памяти. */
  const capabilities = streamingCapabilities(backend, osInfo, storageInfo)
  const blockers: Blocker[] = []
  if (!backend.os.includes(osInfo.id)) {
    blockers.push({
      code: 'backend_os',
      message: `${backend.label} не поддерживается в ${osInfo.label}. Доступные ОС: ${backend.os.map(id => getOperatingSystem(id)?.label ?? id).join(', ')}.`,
    })
  }
  if (!quantization.formats.includes(backend.nativeFormat)) {
    blockers.push({
      code: 'quant_format',
      message: `Квантование «${quantization.label}» (${quantization.formats.join('/')}) несовместимо с ${backend.label}: backend работает с ${backend.nativeFormatLabel}.`,
    })
  }
  if (contextTokens > variant.context.maxTokens) {
    blockers.push({
      code: 'context_limit',
      message: `Контекст ${formatContext(contextTokens)} превышает максимум модели ${variant.name} — ${formatContext(variant.context.maxTokens)}.`,
    })
  }
  if (!osInfo.unifiedMemory && (params.vramGB ?? 0) === 0 && backend.id === 'vllm') {
    blockers.push({
      code: 'vram_required',
      message: 'vLLM требует видеокарту: укажите VRAM больше 0 или выберите llama.cpp для CPU-режима.',
    })
  }
  if (value.runtime.streaming === 'mmap' && !capabilities.mmap.supported) {
    blockers.push({
      code: 'streaming_unsupported',
      message: `Режим mmap недоступен: ${capabilities.mmap.reason}`,
    })
  }

  if (blockers.length > 0) {
    const candidateStreaming: StreamingReport = {
      requested: value.runtime.streaming,
      requestedLabel: streamingInfo.label,
      mmap: capabilities.mmap,
      partialOffload: capabilities.partialOffload,
      expertOffloadToRam: capabilities.expertOffloadToRam,
      expertStreamFromDisk: capabilities.expertStreamFromDisk,
      used: 'unavailable',
      notes: ['Конфигурация не поддерживается: память не оценивалась.'],
    }
    result.verdict = 'unsupported'
    result.verdictLabel = VERDICT_LABELS.unsupported
    result.blockers = blockers
    result.streaming = candidateStreaming
    result.summary = `Конфигурация не поддерживается: ${blockers.map(item => item.message).join(' ')}`
    result.improvements = buildUnsupportedImprovements(blockers, backend, variant, quantization, contextTokens)
    result.warnings.push('Память не оценивалась: сначала устраните несовместимость конфигурации.')
    return result
  }

  const evaluation = evaluateConfiguration(params)
  result.verdict = evaluation.verdict
  result.verdictLabel = VERDICT_LABELS[evaluation.verdict]
  result.summary = buildSummary(evaluation)
  result.memory = evaluation.memory
  if (evaluation.placement) result.placement = evaluation.placement
  result.bottleneck = evaluation.bottleneck
  result.streaming = evaluation.streaming
  result.improvements = buildImprovements(evaluation)
  result.warnings = buildWarnings(evaluation, value)
  return result
}

/**
 * Полный вход: валидирует и считает. Бросает CalculatorInputError на
 * некорректные типы/неизвестные идентификаторы (ошибка 400 на API).
 */
export function assess(rawInput: unknown, options: AssessOptions): CalculatorResult {
  const validation = validateCalculatorInput(rawInput)
  if (!validation.ok) throw new CalculatorInputError(validation)
  return assessNormalized(validation.value, options)
}
