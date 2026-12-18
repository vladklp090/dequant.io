/**
 * Контракт «настоящего» калькулятора Magnitude (Magnitude CLI 0.3.28).
 *
 * Модуль чистый (без DOM/Node API): типы и константы используют и серверный
 * адаптер (`server/calculator/magnitude-local.ts`), и страница `/calculator`.
 *
 * Два режима:
 *  - `magnitude` — реальный расчёт Magnitude для ЭТОГО ПК: данные получены из
 *    `magnitude hardware|models recommend|models show --json` (CLI 0.3.28);
 *    память, контекст, размещение и скорость — оценки Magnitude по измерениям
 *    на этом компьютере, а не замер генерации.
 *  - `reference` — справочная оценка `dequant-reference` для ДРУГОЙ видеокарты
 *    (Magnitude считает только для этого ПК). Не является результатом Magnitude.
 */

import type { CalculatorResult, OperatingSystem } from './types.ts'

export const MAGNITUDE_LOCAL_ENGINE_LABEL = 'Magnitude CLI 0.3.28 · этот ПК'
export const MAGNITUDE_REFERENCE_NOTE =
  'Magnitude считает только для этого ПК; для выбранной видеокарты — справочная оценка dequant-reference (не Magnitude).'
export const MAGNITUDE_SPEED_NOTE =
  'Оценка Magnitude по измерениям на этом ПК, не замер генерации: реальная скорость зависит от драйвера, фоновой нагрузки и настроек.'

/* ── Видеокарты ──────────────────────────────────────────────────────────── */

export type MagnitudeGpuKind = 'local' | 'preset' | 'cpu'

export interface MagnitudeGpuOption {
  id: string
  /** Готовая подпись: «NVIDIA GeForce RTX 3070 Laptop GPU · 7,8 ГБ — этот ПК». */
  label: string
  name: string
  vramGB: number
  vramBytes: number
  backends: string[]
  kind: MagnitudeGpuKind
  /** true — видеокарта этого ПК (реальный расчёт Magnitude). */
  local: boolean
  active?: boolean
  note?: string
}

const GIB = 1024 ** 3

export function gpuLabel(name: string, vramGB: number, suffix: string): string {
  return `${name} · ${formatVram(vramGB)} ГБ — ${suffix}`
}

export function formatVram(vramGB: number): string {
  const rounded = Math.round(vramGB * 10) / 10
  return String(rounded).replace('.', ',')
}

/** Пресеты «другой видеокарты»: справочная оценка, не Magnitude. */
export const MAGNITUDE_GPU_PRESETS: MagnitudeGpuOption[] = [
  preset('preset:rtx-4060-8gb', 'NVIDIA GeForce RTX 4060', 8),
  preset('preset:rtx-3060-12gb', 'NVIDIA GeForce RTX 3060', 12),
  preset('preset:rtx-4070-12gb', 'NVIDIA GeForce RTX 4070', 12),
  preset('preset:rtx-4080-16gb', 'NVIDIA GeForce RTX 4080', 16),
  preset('preset:rtx-4090-24gb', 'NVIDIA GeForce RTX 4090', 24),
  preset('preset:rx-7800-xt-16gb', 'AMD Radeon RX 7800 XT', 16),
  {
    id: 'preset:cpu',
    label: 'Без видеокарты (CPU) — справочная оценка',
    name: 'CPU (без видеокарты)',
    vramGB: 0,
    vramBytes: 0,
    backends: [],
    kind: 'cpu',
    local: false,
    note: 'Magnitude 0.3.28 оценивает запуск на этом ПК с GPU; режим без видеокарты — только справочная оценка dequant-reference.',
  },
]

function preset(id: string, name: string, vramGB: number): MagnitudeGpuOption {
  return {
    id,
    label: gpuLabel(name, vramGB, 'другая видеокарта'),
    name,
    vramGB,
    vramBytes: Math.round(vramGB * GIB),
    backends: [],
    kind: 'preset',
    local: false,
    note: 'Magnitude считает только для этого ПК; для выбранной видеокарты — справочная оценка dequant-reference.',
  }
}

const PRESET_BY_ID = new Map(MAGNITUDE_GPU_PRESETS.map(item => [item.id, item]))

export function findGpuPreset(id: string | null | undefined): MagnitudeGpuOption | null {
  if (!id) return null
  return PRESET_BY_ID.get(id) ?? null
}

/** id локальной видеокарты: local, local:0, local:1… или this-pc. */
export function isLocalGpuId(id: string | null | undefined): boolean {
  if (!id) return true
  return id === 'local' || id === 'this-pc' || /^local:\d+$/.test(id)
}

/* ── Статус CLI/сервиса ──────────────────────────────────────────────────── */

export interface MagnitudeCliStatus {
  engine: 'magnitude'
  available: boolean
  version: string | null
  reason: string
  cli: {
    resolved: boolean
    path: string | null
    /** Откуда взят путь: env MAGNITUDE_CLI_BIN, установка по умолчанию или PATH. */
    source: 'env' | 'install' | 'path' | 'missing'
  }
  service: {
    url: string
    probed: boolean
    running: boolean | null
    version: string | null
    backend: string | null
    gpuName: string | null
  }
  cliVersion: string | null
  checkedAt: string
}

/* ── Оборудование и рекомендации ─────────────────────────────────────────── */

export interface MagnitudeHardwareSummary {
  platform: string
  platformLabel: string
  cpu: string
  cpuCores: number | null
  logicalCpus: number | null
  ramBytes: number
  ramGB: number
  systemFreeBytes: number | null
  systemFreeGB: number | null
  diskFreeBytes: number
  diskFreeGB: number
  gpus: MagnitudeGpuOption[]
  activeGpu: string | null
  deviceSelectionMode: string | null
}

export interface MagnitudeFamily {
  name: string
  developer: { lab: string; name: string; country: string } | null
  architectures: string[]
  status: string
}

export interface MagnitudeDeveloper {
  lab: string | null
  name: string
  country: string | null
}

/* ── Оценка версии (квантования) ─────────────────────────────────────────── */

export type MagnitudeAssessmentTag = 'Fits' | 'DoesNotFit' | 'Unsupported' | 'Unknown'

export interface MagnitudeSpeedSample {
  contextTokens: number
  tokensPerSecond: number
}

export interface MagnitudeMemoryBreakdown {
  weightsBytes: number
  contextBytes: number
  overheadBytes: number
}

export interface MagnitudeResidency {
  tag: string
  bank: {
    experts: number | null
    slots: number | null
    floorSlots: number | null
    coldExpertsTag: string | null
    coldExpertsBytes: number | null
  } | null
  performanceTag: string | null
  samples: MagnitudeSpeedSample[]
  floorSamples: MagnitudeSpeedSample[]
}

export interface MagnitudePlacement {
  deviceBytes: number
  hostBytes: number
  diskBytes: number
  lookupDiskBytes: number
}

export interface MagnitudeUnsupportedReason {
  kind: string
  detail: string
}

export interface MagnitudeVersionAssessment {
  tag: MagnitudeAssessmentTag
  fits: boolean
  doesNotFit: boolean
  unsupported: boolean
  profileContext: number | null
  servedContext: number | null
  totalRequiredBytes: number | null
  requiredSystemMemoryBytes: number | null
  breakdown: MagnitudeMemoryBreakdown | null
  residency: MagnitudeResidency | null
  placement: MagnitudePlacement | null
  shortfall: { contextLength: number | null; deficitBytes: number | null } | null
  unsupportedReasons: MagnitudeUnsupportedReason[]
  detail: string | null
}

export interface MagnitudeVersion {
  label: string
  modelId: string
  files: string[]
  sizeBytes: number
  downloadBytes: number
  recommended: boolean
  assessment: MagnitudeVersionAssessment
  /** Квантование справочного каталога dequant-reference, если оно есть (для вкладки «Справочный расчёт»). */
  referenceQuantizationId: string | null
  referenceQuantizationApproximate: boolean
}

export interface MagnitudeModelInfo {
  repo: string
  name: string
  developer: string
  developerCountry: string | null
  license: string
  description: string | null
  sourceUrl: string | null
  commit: string | null
  variantOf: string | null
  architecture: string | null
  params: { total: number | null; active: number | null } | null
  supported: boolean
  unsupportedArchitectures: string[]
  referenceVariantId: string | null
}

export interface MagnitudeDrafterInfo {
  name: string
  label: string
  method: string
  sizeBytes: number
  memoryBytes: number | null
  automatic: boolean
  onThisComputer: boolean
}

export interface MagnitudeDataOrigin {
  kind: 'magnitude-cli'
  cliVersion: string
  command: string
  serviceUrl: string
  note: string
}

export interface MagnitudeRecommendedModel {
  id: string
  base: string
  repo: string
  name: string
  developer: string
  developerCountry: string | null
  license: string
  description: string | null
  sourceUrl: string | null
  architecture: string | null
  params: { total: number | null; active: number | null } | null
  recommendedQuant: string
  recommendedModelId: string
  meetsTarget: boolean
  rungs: string[]
  assessment: MagnitudeVersionAssessment
}

export interface MagnitudeOverviewResponse {
  engine: 'magnitude'
  available: boolean
  version: string | null
  reason: string | null
  status: MagnitudeCliStatus
  hardware: MagnitudeHardwareSummary | null
  gpuPresets: MagnitudeGpuOption[]
  recommendedModels: MagnitudeRecommendedModel[]
  families: MagnitudeFamily[]
  supportedArchitectures: string[]
  notes: string[]
  checkedAt: string
}

export interface MagnitudeModelResponse {
  engine: 'magnitude'
  available: true
  version: string
  repo: string
  model: MagnitudeModelInfo
  versions: MagnitudeVersion[]
  recommendedVersion: string | null
  selectedVersion: string | null
  drafters: MagnitudeDrafterInfo[]
  projector: { path: string; sizeBytes: number } | null
  source: MagnitudeDataOrigin
  notes: string[]
  checkedAt: string
}

/* ── Поиск по Hugging Face (magnitude models search) ─────────────────────── */

export interface MagnitudeSearchResult {
  repo: string
  name: string
  uploader: string | null
  developer: string
  architecture: string | null
  downloads: number | null
  gated: boolean
  quant: string | null
  verdict: MagnitudeAssessmentTag
  servedContext: number | null
  sizeBytes: number | null
}

export interface MagnitudeSearchResponse {
  engine: 'magnitude'
  available: true
  version: string
  query: string
  results: MagnitudeSearchResult[]
  notes: string[]
  checkedAt: string
}

/* ── Справочная оценка для другой видеокарты ─────────────────────────────── */

export interface MagnitudeReferenceDomain {
  id: 'vram' | 'ram' | 'disk'
  label: string
  capacityBytes: number
  requiredBytes: number
  remainingBytes: number
  sharePercent: number | null
  status: 'fits' | 'short' | 'unused'
  note: string
}

export interface MagnitudeReferenceEstimate {
  engine: 'dequant-reference'
  kind: 'magnitude-model-reference'
  gpu: MagnitudeGpuOption
  verdict: 'fits' | 'fits_with_offload' | 'does_not_fit' | 'insufficient_data'
  verdictLabel: string
  summary: string
  placement: { mode: 'gpu' | 'gpu+ram' | 'cpu' | 'none'; label: string; note: string }
  required: {
    totalBytes: number
    weightsBytes: number | null
    contextBytes: number | null
    overheadBytes: number | null
    systemMemoryBytes: number
    diskBytes: number
    basis: 'magnitude-breakdown' | 'magnitude-total' | 'file-size'
  }
  local: { gpuName: string | null; vramGB: number | null; ramGB: number; diskFreeGB: number }
  domains: MagnitudeReferenceDomain[]
  bottleneck: { resource: 'vram' | 'ram' | 'disk' | 'none'; title: string; detail: string } | null
  speed: { available: false; reason: string; note: string }
  assumptions: string[]
  notes: string[]
  source: { engine: 'dequant-reference'; description: string; dataFrom: string }
  checkedAt: string
}

/* ── POST /api/calculator/magnitude/assess ───────────────────────────────── */

export interface MagnitudeAssessRequest {
  repo?: string | null
  version?: string | null
  gpu?: string | null
}

export interface MagnitudeAssessMagnitude {
  mode: 'magnitude'
  engine: 'magnitude'
  isMagnitude: true
  version: string
  repo: string
  model: MagnitudeModelInfo
  versionInfo: Pick<MagnitudeVersion, 'label' | 'modelId' | 'files' | 'sizeBytes' | 'downloadBytes' | 'recommended'>
  assessed: MagnitudeVersionAssessment
  verdict: 'fits' | 'does_not_fit' | 'unsupported'
  verdictLabel: string
  recommendation: string
  speed: {
    available: boolean
    tag: string | null
    samples: MagnitudeSpeedSample[]
    floorSamples: MagnitudeSpeedSample[]
    note: string
  }
  gpu: MagnitudeGpuOption
  localGpu: { name: string; vramGB: number } | null
  source: MagnitudeDataOrigin
  notes: string[]
  checkedAt: string
}

export type MagnitudeReferencePayload =
  | {
      kind: 'catalog'
      variantId: string
      quantizationId: string
      quantizationApproximate: boolean
      contextTokens: number
      result: CalculatorResult
    }
  | { kind: 'generic'; estimate: MagnitudeReferenceEstimate }
  | { kind: 'unavailable'; reason: string; hintVariantId: string | null; hintQuantizationId: string | null }

export interface MagnitudeAssessReference {
  mode: 'reference'
  engine: 'dequant-reference'
  isMagnitude: false
  note: string
  repo: string
  model: MagnitudeModelInfo
  versionInfo: Pick<MagnitudeVersion, 'label' | 'modelId' | 'files' | 'sizeBytes' | 'downloadBytes' | 'recommended'>
  gpu: MagnitudeGpuOption
  localGpu: { name: string; vramGB: number } | null
  reference: MagnitudeReferencePayload
  source: { engine: 'dequant-reference'; description: string }
  notes: string[]
  checkedAt: string
}

export type MagnitudeAssessResponse = MagnitudeAssessMagnitude | MagnitudeAssessReference

/* ── Ошибки API ──────────────────────────────────────────────────────────── */

export interface MagnitudeApiErrorBody {
  error: {
    code: string
    message: string
    reason?: string
    allowed?: string[]
    [key: string]: unknown
  }
}

/* ── Хелперы ─────────────────────────────────────────────────────────────── */

export function platformToOs(platform: string | null | undefined): OperatingSystem {
  const value = String(platform ?? '').toLowerCase()
  if (value.includes('mac') || value.includes('darwin')) return 'macos'
  if (value.includes('linux')) return 'linux'
  return 'windows'
}

export function assessmentVerdict(tag: MagnitudeAssessmentTag): 'fits' | 'does_not_fit' | 'unsupported' {
  if (tag === 'Fits') return 'fits'
  if (tag === 'DoesNotFit') return 'does_not_fit'
  return 'unsupported'
}

export function verdictLabelFor(verdict: 'fits' | 'does_not_fit' | 'unsupported'): string {
  if (verdict === 'fits') return 'Помещается'
  if (verdict === 'does_not_fit') return 'Не помещается'
  return 'Не поддерживается'
}
