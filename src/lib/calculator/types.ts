/**
 * Контракт локального калькулятора dequantLabs.
 *
 * Модуль чистый: без DOM, Node API и React — его используют и сервер
 * (`server/calculator/routes.ts`), и клиентский fallback (`client.ts`).
 *
 * ВАЖНО: движок `dequant-reference` — это прозрачная справочная оценка
 * dequantLabs. Она не является результатом Magnitude и не выдаёт себя за него:
 * в ответе всегда есть `engine: 'dequant-reference'`, `isMagnitude: false`,
 * `magnitudeUsed: false` и отдельный блок `magnitude` со статусом адаптера.
 */

export type EngineId = 'dequant-reference'

export const DEQUANT_REFERENCE_LABEL = 'dequant-reference — справочная оценка dequantLabs'

export type OperatingSystem = 'windows' | 'linux' | 'macos'
export type StorageType = 'nvme' | 'ssd' | 'hdd' | 'emmc' | 'network'
export type BackendId = 'llama.cpp' | 'ollama' | 'lm-studio' | 'vllm' | 'mlx'
export type StreamingMode = 'auto' | 'off' | 'mmap' | 'expert-stream'
export type QuantFormat = 'gguf' | 'safetensors' | 'mlx'
export type ModelArchitecture = 'dense' | 'moe'

export type Verdict = 'fits' | 'fits_with_offload' | 'does_not_fit' | 'insufficient_data' | 'unsupported'
export type PlacementMode = 'gpu' | 'cpu' | 'unified' | 'gpu+ram'
export type DomainId = 'vram' | 'ram' | 'disk'
export type BottleneckResource = 'vram' | 'ram' | 'disk' | 'none'

/* ── Каталог ─────────────────────────────────────────────────────────────── */

export interface QuantizationInfo {
  id: string
  label: string
  shortLabel: string
  /** Средние биты на параметр (оценка, включая служебные данные формата). */
  bitsPerWeight: number
  /** Форматы, в которых существует это квантование. */
  formats: QuantFormat[]
  /** «Оценка»: как получены биты на параметр. */
  note: string
}

export interface BackendInfo {
  id: BackendId
  label: string
  description: string
  /** ОС, в которых backend работает (по документации проекта). */
  os: OperatingSystem[]
  /** Формат весов, с которым backend работает напрямую. */
  nativeFormat: QuantFormat
  nativeFormatLabel: string
  /** Может ли backend работать без видеокарты (полностью на CPU / единой памяти). */
  supportsCpuOnly: boolean
  /** Поддерживает ли backend файловый mmap весов (по документации). */
  mmap: boolean
  /** Поддерживает ли backend частичную выгрузку весов в RAM (слои/эксперты). */
  partialOffload: boolean
  /** Поддерживает ли backend выгрузку экспертов MoE в RAM. */
  expertOffloadToRam: boolean
  /** Потоковая загрузка экспертов с диска во время генерации. */
  expertStreamFromDisk: boolean
  /** Как backend читает файл при загрузке: чанками/mmap или целиком в RAM. */
  loadStaging: 'chunked' | 'full'
  /** Допущения по накладным расходам (ГиБ), см. assumptions.ts. */
  overhead: { computeGib: number; hostReserveGib: number }
  notes: string[]
}

export interface StorageTypeInfo {
  id: StorageType
  label: string
  description: string
  /** Пригодность для mmap с точки зрения типа накопителя. */
  mmapFriendly: boolean
}

export interface OperatingSystemInfo {
  id: OperatingSystem
  label: string
  description: string
  /** Единая память CPU/GPU (как на Apple Silicon). */
  unifiedMemory: boolean
}

export interface StreamingModeInfo {
  id: StreamingMode
  label: string
  description: string
}

export interface ModelSource {
  /** Канонический репозиторий модели на Hugging Face. */
  repo: string
  /** Репозиторий, из которого взят config.json (у gated-моделей — публичное зеркало). */
  configRepo: string
  configUrl: string
  apiUrl: string
  configRepoApiUrl?: string
  /** Дата проверки данных (ISO, YYYY-MM-DD). */
  checkedAt: string
  /** Ревизия (sha) канонического репозитория на дату проверки. */
  repoRevision: string
  /** Ревизия репозитория, из которого взят config.json. */
  configRepoRevision: string
  configAccess: 'public' | 'mirror-public'
  note?: string
}

export interface ModelVariant {
  id: string
  repo: string
  name: string
  developer: string
  family: string
  architecture: ModelArchitecture
  modelType: string
  license: { name: string; url: string }
  params: {
    /** Всего параметров (из метаданных Hugging Face). */
    total: number
    /** Активные параметры за токен (для dense = total; для MoE — оценка по config). */
    active: number
    /** true, если active посчитано по config, а не взято из карточки модели. */
    activeEstimated: boolean
  }
  /** Файлы канонического репозитория: тип и суммарный размер (факт с HF). */
  sourceWeights: { dtype: string; totalFileSizeBytes: number }
  context: { maxTokens: number }
  layers: number
  hiddenSize: number
  attentionHeads: number
  keyValueHeads: number
  headDim: number
  vocabSize: number
  intermediateSize?: number
  /** Окно скользящего внимания (если применимо). */
  slidingWindow: number | null
  /** Типы слоёв (например, у Gemma 2 чередуются sliding/full). */
  layerTypes?: Array<'sliding_attention' | 'full_attention'>
  experts?: { count: number; topK: number; moeIntermediateSize: number }
  tieWordEmbeddings: boolean
  source: ModelSource
  tags: string[]
  notes: string[]
}

export interface CalculatorCatalog {
  checkedAt: string
  variants: ModelVariant[]
  quantizations: QuantizationInfo[]
  backends: BackendInfo[]
  storageTypes: StorageTypeInfo[]
  operatingSystems: OperatingSystemInfo[]
  streamingModes: StreamingModeInfo[]
  notes: string[]
}

/* ── Вход ────────────────────────────────────────────────────────────────── */

export interface CalculatorHardwareInput {
  os?: OperatingSystem | null
  /** Видеопамять, ГБ (1 ГБ = 1024 МБ). На macOS с единой памятью не требуется. */
  vramGB?: number | null
  ramGB?: number | null
  cpuCores?: number | null
  storageType?: StorageType | null
  freeDiskGB?: number | null
}

export interface CalculatorRuntimeInput {
  backend?: BackendId | null
  /** По умолчанию 'auto'. */
  streaming?: StreamingMode | null
}

export interface CalculatorInput {
  variantId?: string | null
  quantizationId?: string | null
  contextTokens?: number | null
  hardware?: CalculatorHardwareInput | null
  runtime?: CalculatorRuntimeInput | null
}

export interface NormalizedCalculatorInput {
  variantId: string | null
  quantizationId: string | null
  contextTokens: number | null
  hardware: {
    os: OperatingSystem | null
    vramGB: number | null
    ramGB: number | null
    cpuCores: number | null
    storageType: StorageType | null
    freeDiskGB: number | null
  }
  runtime: {
    backend: BackendId | null
    streaming: StreamingMode
  }
}

/* ── Magnitude (общий тип для сервера и клиента) ─────────────────────────── */

export type MagnitudeLicense = 'Apache-2.0'

export interface MagnitudeCheck {
  id: string
  ok: boolean
  detail: string
}

export interface MagnitudeStatus {
  engine: 'magnitude'
  /** true только если бинарник найден и подтвердил себя как magnitude-assess. */
  available: boolean
  status: 'available' | 'unavailable'
  commit: string
  license: MagnitudeLicense
  repository: string
  binary: {
    configured: boolean
    path: string | null
    exists: boolean
    probeAttempted: boolean
    probed: boolean
  }
  build: {
    toolchain: string
    cargoFound: boolean
    rustcFound: boolean
    note: string
  }
  /** Точная причина статуса (человекочитаемо, по-русски). */
  reason: string
  checks: MagnitudeCheck[]
  invocation: { usage: string; note: string }
  /** Готов ли адаптер запустить реальную оценку (нужны бинарник, GGUF и каталог измерений). */
  readyForAssess: boolean
  /** Чего не хватает для реального запуска оценки (переменные окружения/файлы). */
  missingForAssess: string[]
  checkedAt: string
  notes: string[]
}

/* ── Результат ───────────────────────────────────────────────────────────── */

export interface MissingParam {
  field: string
  label: string
  hint: string
}

export interface Blocker {
  code: string
  message: string
}

export interface Assumption {
  id: string
  text: string
}

export interface ModelEstimate {
  variantId: string
  repo: string
  name: string
  architecture: ModelArchitecture
  params: { total: number; active: number; activeEstimated: boolean }
  quantization: {
    id: string
    label: string
    bitsPerWeight: number
    format: QuantFormat
    note: string
  }
  contextTokens: number
  /** Оценка весов: params.total × bitsPerWeight / 8. */
  weightsBytes: number
  /** Для MoE: сколько весов приходится на активных экспертов (оценка). */
  activeWeightBytes: number
  weightsSource: 'estimate'
  kvCacheBytes: number
  stateBytes: number
  moe?: {
    experts: number
    topK: number
    moeIntermediateSize: number
    activeParams: number
    totalParams: number
    note: string
  }
  source: ModelSource
}

export interface MemoryBreakdown {
  weightsBytes: number
  kvCacheBytes: number
  stateBytes: number
  /** runtime + рабочий буфер активаций + (для GPU) резерв host-процесса. */
  overheadBytes: number
  overheadParts: {
    runtimeBaseBytes: number
    workspaceBytes: number
    hostReserveBytes: number
  }
  /** Суммарные требования к памяти для выбранного/ближайшего варианта (не сравнивайте с одним объёмом). */
  totalRequiredBytes: number
  note: string
}

export interface MemoryDomain {
  id: DomainId
  label: string
  capacityBytes: number | null
  requiredBytes: number
  remainingBytes: number | null
  /** Доля требуемого от ёмкости, 0..N (может быть > 100 при нехватке). */
  sharePercent: number | null
  status: 'fits' | 'short' | 'unused'
  items: {
    weightsBytes: number
    kvCacheBytes: number
    stateBytes: number
    overheadBytes: number
  }
  note: string
}

export interface LoadPeak {
  diskReadBytes: number
  ramPeakBytes: number
  vramPeakBytes: number
  note: string
}

export interface MemoryInfo {
  breakdown: MemoryBreakdown
  domains: MemoryDomain[]
  loadPeak?: LoadPeak
  note: string
}

export interface PlacementInfo {
  mode: PlacementMode
  label: string
  vramWeightBytes: number
  ramWeightBytes: number
  kvDomain: 'vram' | 'ram' | 'unified' | 'none'
  notes: string[]
}

export interface BottleneckInfo {
  resource: BottleneckResource
  title: string
  detail: string
}

export interface Improvement {
  id: string
  kind:
    | 'quantization'
    | 'context'
    | 'kv-cache'
    | 'memory'
    | 'storage'
    | 'backend'
    | 'streaming'
    | 'model'
    | 'measurement'
  title: string
  detail: string
  /** true — рекомендация, которая по нашей оценке меняет исход на «помещается». */
  recommended: boolean
}

export interface StreamingCapability {
  supported: boolean
  reason: string
}

export interface StreamingReport {
  requested: StreamingMode
  requestedLabel: string
  mmap: StreamingCapability
  partialOffload: StreamingCapability
  expertOffloadToRam: StreamingCapability
  expertStreamFromDisk: StreamingCapability
  /** Что реально использовано в оценке. */
  used: 'none' | 'mmap' | 'partial-offload' | 'unavailable'
  notes: string[]
}

export interface SpeedInfo {
  /** Всегда false: без измерений скорость не выводится. */
  available: false
  label: string
  reason: string
  note: string
}

export interface CalculatorSourceInfo {
  engine: EngineId
  label: string
  description: string
  method: string[]
  catalogCheckedAt: string
  disclaimer: string
}

export interface CalculatorResult {
  engine: EngineId
  engineLabel: string
  /** Явная гарантия: результат не является оценкой Magnitude. */
  isMagnitude: false
  magnitudeUsed: false
  magnitude: MagnitudeStatus
  source: CalculatorSourceInfo
  assumptions: Assumption[]
  verdict: Verdict
  verdictLabel: string
  summary: string
  model?: ModelEstimate
  memory?: MemoryInfo
  placement?: PlacementInfo
  bottleneck?: BottleneckInfo
  improvements: Improvement[]
  streaming?: StreamingReport
  missing: MissingParam[]
  blockers: Blocker[]
  warnings: string[]
  speed: SpeedInfo
  generatedAt: string
}

export interface CalculatorVariantsResponse {
  engine: EngineId
  engineLabel: string
  catalog: CalculatorCatalog
  magnitude: MagnitudeStatus
  notes: string[]
}

/* ── Ошибки валидации входа ──────────────────────────────────────────────── */

export interface InputValidationIssue {
  code: string
  message: string
  field?: string
}

export type InputValidationResult =
  | { ok: true; value: NormalizedCalculatorInput }
  | { ok: false; status: number; code: string; message: string; details?: Record<string, unknown> }
