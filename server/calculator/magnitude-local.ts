/**
 * Адаптер локального Magnitude CLI 0.3.28 для «настоящего» калькулятора.
 *
 * Источник данных — только локальный CLI (`magnitude`): `--version`, `/health`
 * сервиса на 127.0.0.1:10100 и команды `hardware`, `devices list`,
 * `models recommend`, `models show`, `models search`, `models families` с
 * `--json`. Команды, меняющие состояние (`models pull`, `models load`,
 * `models rm`, `models stop`, `devices set`, `update`, …), НЕ вызываются.
 *
 * Все вызовы ограничены таймаутом; JSON разбирается безопасно; ошибки
 * превращаются в `MagnitudeCliError` и не роняют сервер. Результаты кэшируются
 * на 10–30 секунд (по умолчанию 20 с, `MAGNITUDE_CACHE_TTL_MS`).
 *
 * Magnitude считает только для ЭТОГО ПК. Данные отсюда используются для
 * режима `mode: 'magnitude'`; для другой видеокарты сервер отдаёт справочную
 * оценку `dequant-reference` (`src/lib/calculator/magnitudeReference.ts`).
 */

import { execFile } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import {
  MAGNITUDE_GPU_PRESETS,
  gpuLabel,
  type MagnitudeCliStatus,
  type MagnitudeDataOrigin,
  type MagnitudeDrafterInfo,
  type MagnitudeFamily,
  type MagnitudeGpuOption,
  type MagnitudeHardwareSummary,
  type MagnitudeModelInfo,
  type MagnitudeModelResponse,
  type MagnitudeOverviewResponse,
  type MagnitudeRecommendedModel,
  type MagnitudeSpeedSample,
  type MagnitudeSearchResponse,
  type MagnitudeSearchResult,
  type MagnitudeVersion,
  type MagnitudeVersionAssessment,
} from '../../src/lib/calculator/magnitudeTypes.ts'
import { matchReferenceQuantization, matchReferenceVariant } from '../../src/lib/calculator/magnitudeReference.ts'
import { GIB } from '../../src/lib/calculator/assumptions.ts'

export const MAGNITUDE_CLI_DEFAULT_SERVICE_URL = 'http://127.0.0.1:10100'
export const MAGNITUDE_CLI_DEFAULT_CACHE_TTL_MS = 20_000
export const MAGNITUDE_CLI_DEFAULT_TIMEOUT_MS = 40_000
export const MAGNITUDE_CLI_VERSION_TIMEOUT_MS = 8_000
export const MAGNITUDE_HEALTH_TIMEOUT_MS = 1_500

/** Разрешённые «безопасные» команды CLI: только чтение/диагностика. */
export const MAGNITUDE_CLI_SAFE_COMMANDS: string[] = [
  '--version',
  'hardware --json',
  'devices list --json',
  'models recommend --json',
  'models show <model> --json',
  'models search <query> --json',
  'models families --json',
]

const MAX_CAPTURE_BYTES = 8 * 1024 * 1024

export type MagnitudeCliErrorCode =
  | 'cli_unavailable'
  | 'cli_timeout'
  | 'cli_failed'
  | 'cli_bad_json'
  | 'model_not_found'
  | 'invalid_reference'

export class MagnitudeCliError extends Error {
  code: MagnitudeCliErrorCode
  details: Record<string, unknown>

  constructor(code: MagnitudeCliErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message)
    this.name = 'MagnitudeCliError'
    this.code = code
    this.details = details
  }
}

export interface MagnitudeCliCommandResult {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  error?: string
  durationMs: number
}

export type MagnitudeCliRunner = (
  bin: string,
  args: string[],
  options: { timeoutMs: number; env?: NodeJS.ProcessEnv },
) => Promise<MagnitudeCliCommandResult>

export interface MagnitudeCliAdapter {
  readonly serviceUrl: string
  readonly cacheTtlMs: number
  status(): Promise<MagnitudeCliStatus>
  overview(): Promise<MagnitudeOverviewResponse>
  model(repo: string): Promise<MagnitudeModelResponse>
  search(query: string, limit: number): Promise<MagnitudeSearchResponse>
  /** Сброс кэша (для тестов/диагностики). */
  clearCache(): void
}

export interface MagnitudeCliAdapterOptions {
  env?: NodeJS.ProcessEnv
  /** Для тестов: подмена запуска CLI. */
  runner?: MagnitudeCliRunner
  /** Для тестов: подмена проверки service /health. */
  fetchImpl?: typeof fetch
  exists?: (filePath: string) => boolean
  isFile?: (filePath: string) => boolean
  platform?: NodeJS.Platform
  now?: () => Date
  cacheTtlMs?: number
  timeoutMs?: number
  showTimeoutMs?: number
  serviceUrl?: string | null
}

/* ── Мелкие утилиты ──────────────────────────────────────────────────────── */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function int(value: unknown): number | null {
  const parsed = num(value)
  return parsed === null ? null : Math.round(parsed)
}

function bool(value: unknown): boolean {
  return value === true
}

function envPositiveInt(env: NodeJS.ProcessEnv, name: string, fallback: number, minimum: number): number {
  const raw = env[name]
  if (typeof raw !== 'string' || !raw.trim()) return fallback
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed < minimum) return fallback
  return Math.floor(parsed)
}

function envFlag(env: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean {
  const raw = env[name]
  if (raw === undefined || raw === '') return fallback
  if (/^(0|false|no|off|none)$/i.test(raw.trim())) return false
  if (/^(1|true|yes|on)$/i.test(raw.trim())) return true
  return fallback
}

function safeExists(filePath: string): boolean {
  try {
    return existsSync(filePath)
  } catch {
    return false
  }
}

function safeIsFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile()
  } catch {
    return false
  }
}

function firstLine(text: string, max = 240): string {
  const line = text.split(/\r?\n/).map(item => item.trim()).find(Boolean) ?? ''
  return line.length > max ? `${line.slice(0, max)}…` : line
}

/* ── Поиск CLI ───────────────────────────────────────────────────────────── */

export interface ResolvedCli {
  resolved: boolean
  path: string | null
  source: 'env' | 'install' | 'path' | 'missing'
}

function installCandidates(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  const candidates: string[] = []
  if (platform === 'win32') {
    const localAppData = str(env.LOCALAPPDATA) ?? (str(env.USERPROFILE) ? path.join(env.USERPROFILE as string, 'AppData', 'Local') : null)
    if (localAppData) candidates.push(path.join(localAppData, 'Programs', 'Magnitude CLI', 'magnitude.exe'))
  } else {
    const home = str(env.HOME) ?? (() => {
      try {
        return homedir()
      } catch {
        return null
      }
    })()
    if (home) candidates.push(path.join(home, '.local', 'bin', 'magnitude'))
    candidates.push('/usr/local/bin/magnitude', '/opt/homebrew/bin/magnitude')
  }
  return candidates
}

/** Путь к CLI: env `MAGNITUDE_CLI_BIN` → установка по умолчанию → PATH. */
export function resolveMagnitudeCli(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  exists: (filePath: string) => boolean = safeExists,
  isFile: (filePath: string) => boolean = safeIsFile,
): ResolvedCli {
  const configured = str(env.MAGNITUDE_CLI_BIN)
  if (configured) {
    return isFile(configured) && exists(configured)
      ? { resolved: true, path: configured, source: 'env' }
      : { resolved: false, path: configured, source: 'env' }
  }
  for (const candidate of installCandidates(env, platform)) {
    if (exists(candidate) && isFile(candidate)) return { resolved: true, path: candidate, source: 'install' }
  }
  const rawPath = env.PATH ?? env.Path ?? ''
  const extensions = platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : ['']
  for (const directory of rawPath.split(path.delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      const candidate = path.join(directory, `magnitude${extension}`)
      if (exists(candidate) && isFile(candidate)) return { resolved: true, path: candidate, source: 'path' }
    }
  }
  return { resolved: false, path: null, source: 'missing' }
}

/* ── Запуск CLI ──────────────────────────────────────────────────────────── */

function shellQuote(arg: string): string {
  if (/^[A-Za-z0-9._:/\\+=,@%-]+$/.test(arg)) return arg
  return `"${arg.replace(/"/g, '\\"')}"`
}

/** Команда/аргументы для запуска: .js/.mjs/.cjs — node-скрипт (тестовый CLI), .cmd/.bat — через cmd.exe. */
export function buildCliInvocation(
  bin: string,
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): { command: string; argv: string[] } {
  if (/\.(?:mjs|cjs|js)$/i.test(bin)) return { command: process.execPath, argv: [bin, ...args] }
  if (platform === 'win32' && /\.(?:cmd|bat)$/i.test(bin)) {
    const comspec = str(env.ComSpec) ?? str(env.COMSPEC) ?? 'cmd.exe'
    return { command: comspec, argv: ['/d', '/s', '/c', `"${bin}" ${args.map(shellQuote).join(' ')}`] }
  }
  return { command: bin, argv: args }
}

/**
 * Запуск CLI через `child_process.execFile` с таймаутом и ограничением вывода.
 * Не бросает: ошибки возвращаются в результате (`timedOut`, `error`, `code`).
 */
export function runMagnitudeCliCommand(
  bin: string,
  args: string[],
  options: { timeoutMs: number; env?: NodeJS.ProcessEnv },
): Promise<MagnitudeCliCommandResult> {
  return new Promise<MagnitudeCliCommandResult>(resolve => {
    const startedAt = Date.now()
    const childEnv: NodeJS.ProcessEnv = { ...process.env, ...(options.env ?? {}) }
    const invocation = buildCliInvocation(bin, args, childEnv)
    try {
      execFile(
        invocation.command,
        invocation.argv,
        {
          timeout: Math.max(1, options.timeoutMs),
          maxBuffer: MAX_CAPTURE_BYTES,
          windowsHide: true,
          encoding: 'utf8',
          env: childEnv,
        },
        (error, stdout, stderr) => {
          const out = typeof stdout === 'string' ? stdout : String(stdout ?? '')
          const err = typeof stderr === 'string' ? stderr : String(stderr ?? '')
          const durationMs = Date.now() - startedAt
          if (!error) {
            resolve({ code: 0, stdout: out, stderr: err, timedOut: false, durationMs })
            return
          }
          const failure = error as NodeJS.ErrnoException & { killed?: boolean; signal?: NodeJS.Signals | null }
          const timedOut = failure.killed === true || failure.code === 'ETIMEDOUT' || failure.signal === 'SIGTERM' || /timed?\s*out|ETIMEDOUT/i.test(error.message)
          const spawnFailure = failure.code === 'ENOENT' || failure.code === 'EACCES' || failure.code === 'EPERM' || failure.code === 'ENOTDIR' || failure.code === 'EINVAL'
          const numericCode = typeof failure.code === 'number' ? failure.code : null
          resolve({
            code: timedOut ? null : numericCode,
            stdout: out,
            stderr: err,
            timedOut,
            ...(spawnFailure ? { error: error.message } : {}),
            durationMs,
          })
        },
      )
    } catch (error) {
      resolve({
        code: null,
        stdout: '',
        stderr: '',
        timedOut: false,
        error: error instanceof Error ? error.message : String(error),
        durationMs: Date.now() - startedAt,
      })
    }
  })
}

/* ── Безопасный разбор JSON и ошибок CLI ─────────────────────────────────── */

export type ParsedJson = { ok: true; value: unknown } | { ok: false; error: string }

/** Разбор JSON-документа из stdout: допускает BOM и посторонние строки вокруг объекта. */
export function parseJsonDocument(text: string): ParsedJson {
  const trimmed = String(text ?? '').replace(/^\uFEFF/, '').trim()
  if (!trimmed) return { ok: false, error: 'пустой вывод' }
  try {
    return { ok: true, value: JSON.parse(trimmed) }
  } catch {
    // Иногда CLI печатает предупреждения до/после JSON — вырезаем первый объект/массив.
  }
  const starts = [trimmed.indexOf('{'), trimmed.indexOf('[')].filter(index => index >= 0)
  if (starts.length > 0) {
    const start = Math.min(...starts)
    const closer = trimmed[start] === '{' ? '}' : ']'
    const end = trimmed.lastIndexOf(closer)
    if (end > start) {
      try {
        return { ok: true, value: JSON.parse(trimmed.slice(start, end + 1)) }
      } catch {
        // ниже вернём ошибку с фрагментом
      }
    }
  }
  const preview = trimmed.length > 120 ? `${trimmed.slice(0, 120)}…` : trimmed
  return { ok: false, error: `ожидался JSON, получено: ${JSON.stringify(preview)}` }
}

interface CliErrorPayload {
  code: string | null
  message: string | null
}

function extractCliError(text: string): CliErrorPayload | null {
  const parsed = parseJsonDocument(text)
  if (!parsed.ok || !isRecord(parsed.value) || !isRecord(parsed.value.error)) return null
  const error = parsed.value.error
  return { code: str(error.code), message: str(error.message) }
}

/** Номер версии из `magnitude --version` («0.3.28»). */
export function parseVersionText(text: string): string | null {
  const match = String(text ?? '').match(/(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/)
  return match ? match[1] : null
}

function normalizeRepo(repo: string): string {
  return repo.trim().replace(/^hf:/i, '').replace(/\.git$/i, '')
}

function repoFromModelId(modelId: string | null): string | null {
  if (!modelId) return null
  const stripped = modelId.replace(/^hf:/i, '')
  const parts = stripped.split('/').filter(Boolean)
  if (parts.length >= 2) return `${parts[0]}/${parts[1]}`
  return null
}

/* ── Разбор hardware/devices ─────────────────────────────────────────────── */

export interface ParsedHardware {
  hardware: MagnitudeHardwareSummary
  raw: Record<string, unknown>
}

function platformLabel(platform: string): string {
  const lower = platform.toLowerCase()
  if (lower.includes('win')) return 'Windows'
  if (lower.includes('mac') || lower.includes('darwin')) return 'macOS'
  if (lower.includes('linux')) return 'Linux'
  return platform || 'неизвестно'
}

/** Разбор `magnitude hardware --json` (+ `magnitude devices list --json` для VRAM/активности). */
export function parseHardwarePayload(hardwareRaw: unknown, devicesRaw: unknown): ParsedHardware {
  const root = isRecord(hardwareRaw) ? hardwareRaw : {}
  const hw = isRecord(root.hardware) ? root.hardware : root
  const platform = str(hw.platform) ?? ''
  const memoryDomains = asArray(hw.memoryDomains).filter(isRecord)
  const systemDomain = memoryDomains.find(item => str(item.kind) === 'System')
  const physicalDomains = memoryDomains.filter(item => str(item.kind) === 'PhysicalDevice')
  const accelerators = asArray(hw.accelerators).filter(isRecord)
  const modelStorage = isRecord(hw.modelStorage) ? hw.modelStorage : {}
  const devicesRoot = isRecord(devicesRaw) ? devicesRaw : {}
  const devices = asArray(devicesRoot.devices).filter(isRecord)

  const gpus: MagnitudeGpuOption[] = []
  if (devices.length > 0) {
    devices.forEach((device, index) => {
      const name = str(device.name) ?? `GPU ${index + 1}`
      const vramBytes = Math.max(0, int(device.vramBytes) ?? 0)
      const backend = str(device.backend)
      const active = bool(device.active)
      gpus.push({
        id: `local:${index}`,
        label: gpuLabel(name, vramBytes / GIB, 'этот ПК'),
        name,
        vramGB: vramBytes / GIB,
        vramBytes,
        backends: backend ? [backend.toLowerCase()] : [],
        kind: 'local',
        local: true,
        active,
        note: active ? 'Активная видеокарта Magnitude на этом ПК.' : 'Обнаружена Magnitude на этом ПК; не активна.',
      })
    })
  } else {
    accelerators.forEach((accelerator, index) => {
      const name = str(accelerator.name) ?? `GPU ${index + 1}`
      const executors = asArray(accelerator.executors).filter(isRecord)
      const backends = [...new Set(executors.map(executor => str(executor.backend)?.toLowerCase()).filter((item): item is string => Boolean(item)))]
      const vramBytes = Math.max(0, int(physicalDomains[index]?.totalBytes) ?? int(physicalDomains[0]?.totalBytes) ?? 0)
      const active = str(hw.deviceSelectionMode) === 'automatic' ? true : index === 0
      gpus.push({
        id: `local:${index}`,
        label: gpuLabel(name, vramBytes / GIB, 'этот ПК'),
        name,
        vramGB: vramBytes / GIB,
        vramBytes,
        backends,
        kind: 'local',
        local: true,
        active,
        note: 'Видеокарта этого ПК по данным `magnitude hardware --json`.',
      })
    })
  }

  const activeFromDevices = devices.filter(device => bool(device.active)).map(device => str(device.name)).filter((name): name is string => Boolean(name))
  const activeFromAccelerators = accelerators.map(item => str(item.name)).filter((name): name is string => Boolean(name))
  const activeGpu =
    activeFromDevices.length > 0
      ? activeFromDevices.join(' + ')
      : str(hw.deviceSelectionMode) === 'automatic'
        ? (activeFromAccelerators.join(' + ') || null)
        : (activeFromAccelerators[0] ?? null)

  const totalSystemMemoryBytes = Math.max(0, int(hw.totalSystemMemoryBytes) ?? 0)
  const systemFreeBytes = systemDomain ? int(systemDomain.availableBytes) : null
  const diskFreeBytes = Math.max(0, int(modelStorage.freeBytes) ?? 0)
  const cpu = str(hw.processor) ?? 'CPU не определён'
  const chipCores = int(hw.chipCores)
  const logicalCpus = int(hw.logicalCpus)

  const hardware: MagnitudeHardwareSummary = {
    platform,
    platformLabel: platformLabel(platform),
    cpu,
    cpuCores: chipCores ?? int(hw.cpuPoolCores),
    logicalCpus,
    ramBytes: totalSystemMemoryBytes,
    ramGB: totalSystemMemoryBytes / GIB,
    systemFreeBytes: systemFreeBytes ?? null,
    systemFreeGB: systemFreeBytes === null ? null : systemFreeBytes / GIB,
    diskFreeBytes,
    diskFreeGB: diskFreeBytes / GIB,
    gpus,
    activeGpu,
    deviceSelectionMode: str(hw.deviceSelectionMode),
  }
  return { hardware, raw: root }
}

/* ── Разбор оценок (Fits / DoesNotFit / Unsupported) ─────────────────────── */

function parseSpeedSamples(raw: unknown): { samples: MagnitudeSpeedSample[]; tag: string | null } {
  const record = isRecord(raw) ? raw : null
  if (!record) return { samples: [], tag: null }
  const samples = asArray(record.samples)
    .filter(isRecord)
    .map(sample => {
      const contextTokens = int(sample.contextTokens)
      const tokensPerSecond = num(sample.estimatedTokensPerSecond) ?? num(sample.tokensPerSecond) ?? num(sample.measuredTokensPerSecond) ?? num(sample.tokensPerSecondMeasured)
      if (contextTokens === null || tokensPerSecond === null) return null
      return { contextTokens, tokensPerSecond }
    })
    .filter((sample): sample is MagnitudeSpeedSample => sample !== null)
    .sort((a, b) => a.contextTokens - b.contextTokens)
  return { samples, tag: str(record._tag) }
}

function parseResidency(raw: unknown): MagnitudeVersionAssessment['residency'] {
  if (!isRecord(raw)) return null
  const bank = isRecord(raw.bank)
    ? {
        experts: int(raw.bank.experts),
        slots: int(raw.bank.slots),
        floorSlots: int(raw.bank.floorSlots),
        coldExpertsTag: isRecord(raw.bank.coldExperts) ? str(raw.bank.coldExperts._tag) : null,
        coldExpertsBytes: isRecord(raw.bank.coldExperts) ? int(raw.bank.coldExperts.cacheBytes) : null,
      }
    : null
  const performance = parseSpeedSamples(raw.performance)
  const floor = parseSpeedSamples(raw.floorPerformance)
  return {
    tag: str(raw._tag) ?? 'Unknown',
    bank,
    performanceTag: performance.tag,
    samples: performance.samples,
    floorSamples: floor.samples,
  }
}

function describeUnsupportedReason(raw: unknown): { kind: string; detail: string } {
  if (!isRecord(raw)) return { kind: 'Unknown', detail: String(raw ?? '') }
  const kind = str(raw._tag) ?? 'Unknown'
  if (kind === 'Architecture') return { kind, detail: `архитектура ${str(raw.architecture) ?? 'неизвестна'}` }
  if (kind === 'Tokenizer') return { kind, detail: `токенизатор: model ${str(raw.model) ?? '?'}, pre ${str(raw.pre) ?? '?'}` }
  const rest = Object.entries(raw).filter(([key]) => key !== '_tag')
  return { kind, detail: rest.map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`).join(', ') || kind }
}

export function parseAssessment(raw: unknown): MagnitudeVersionAssessment {
  const record = isRecord(raw) ? raw : {}
  const tagRaw = str(record._tag)
  const tag: MagnitudeVersionAssessment['tag'] = tagRaw === 'Fits' || tagRaw === 'DoesNotFit' || tagRaw === 'Unsupported' ? tagRaw : 'Unknown'
  const profile = isRecord(record.profile) ? record.profile : {}
  const served = isRecord(record.served) ? record.served : {}
  const memory = isRecord(record.memory) ? record.memory : {}
  const breakdownRaw = isRecord(memory.breakdown) ? memory.breakdown : null
  const weightsBytes = breakdownRaw ? int(breakdownRaw.weightsBytes) : null
  const contextBytes = breakdownRaw ? int(breakdownRaw.contextBytes) : null
  const overheadBytes = breakdownRaw ? int(breakdownRaw.overheadBytes) : null
  const breakdown =
    weightsBytes !== null && contextBytes !== null && overheadBytes !== null ? { weightsBytes, contextBytes, overheadBytes } : null
  const shortfallRaw = isRecord(record.shortfall) ? record.shortfall : null
  const shortfallContext = shortfallRaw ? int(shortfallRaw.contextLength) : null
  const shortfallDeficit = shortfallRaw ? int(shortfallRaw.deficitBytes) : null
  const topDeficit = int(record.deficitBytes)
  const shortfall =
    shortfallRaw || topDeficit !== null
      ? { contextLength: shortfallContext, deficitBytes: shortfallDeficit ?? topDeficit }
      : null
  const placementRaw = isRecord(record.placement) ? record.placement : null
  const placement = placementRaw
    ? {
        deviceBytes: int(placementRaw.deviceBytes) ?? 0,
        hostBytes: int(placementRaw.hostBytes) ?? 0,
        diskBytes: int(placementRaw.diskBytes) ?? 0,
        lookupDiskBytes: int(placementRaw.lookupDiskBytes) ?? 0,
      }
    : null
  const unsupportedReasons = asArray(record.reasons).map(describeUnsupportedReason)

  return {
    tag,
    fits: tag === 'Fits',
    doesNotFit: tag === 'DoesNotFit',
    unsupported: tag === 'Unsupported',
    profileContext: int(profile.contextLength),
    servedContext: int(served.contextLength),
    totalRequiredBytes: int(memory.totalRequiredBytes) ?? int(record.totalRequiredBytes),
    requiredSystemMemoryBytes: int(memory.requiredSystemMemoryBytes) ?? int(record.requiredSystemMemoryBytes),
    breakdown,
    residency: parseResidency(record.residency),
    placement,
    shortfall,
    unsupportedReasons,
    detail: str(record.detail),
  }
}

function parseVersion(raw: unknown, referenceVariantId: string | null): MagnitudeVersion | null {
  if (!isRecord(raw)) return null
  const label = str(raw.label) ?? str(raw.name)
  if (!label) return null
  const quant = referenceVariantId ? matchReferenceQuantization(label) : null
  return {
    label,
    modelId: str(raw.modelId) ?? '',
    files: asArray(raw.files).map(item => str(item)).filter((item): item is string => Boolean(item)),
    sizeBytes: Math.max(0, int(raw.sizeBytes) ?? 0),
    downloadBytes: Math.max(0, int(raw.downloadBytes) ?? int(raw.sizeBytes) ?? 0),
    recommended: bool(raw.recommended),
    assessment: parseAssessment(raw.assessment),
    referenceQuantizationId: quant?.id ?? null,
    referenceQuantizationApproximate: quant?.approximate ?? false,
  }
}

function parseDrafters(raw: unknown): MagnitudeDrafterInfo[] {
  return asArray(raw)
    .filter(isRecord)
    .map(item => {
      const method = isRecord(item.method) ? item.method : {}
      const verdict = isRecord(item.verdict) ? item.verdict : {}
      return {
        name: str(item.name) ?? 'Drafter',
        label: str(item.label) ?? '',
        method: str(method._tag) ?? 'Unknown',
        sizeBytes: Math.max(0, int(item.sizeBytes) ?? 0),
        memoryBytes: int(verdict.memoryBytes),
        automatic: bool(item.automatic),
        onThisComputer: bool(item.onThisComputer),
      }
    })
}

interface ParsedShow {
  model: MagnitudeModelInfo
  versions: MagnitudeVersion[]
  recommendedVersion: string | null
  selectedVersion: string | null
  drafters: MagnitudeDrafterInfo[]
  projector: { path: string; sizeBytes: number } | null
  notes: string[]
}

function emptyModelInfo(repo: string): MagnitudeModelInfo {
  return {
    repo,
    name: repo,
    developer: '—',
    developerCountry: null,
    license: 'unknown',
    description: null,
    sourceUrl: `https://huggingface.co/${repo}`,
    commit: null,
    variantOf: null,
    architecture: null,
    params: null,
    supported: true,
    unsupportedArchitectures: [],
    referenceVariantId: matchReferenceVariant(repo),
  }
}

function unsupportedArchitectureList(raw: unknown): string[] {
  return asArray(raw)
    .filter(isRecord)
    .map(item => str(item.architecture) ?? str(item._tag) ?? 'unknown')
    .filter(Boolean)
}

function parseVersionList(rawVersions: unknown, referenceVariantId: string | null): MagnitudeVersion[] {
  const seen = new Set<string>()
  const versions: MagnitudeVersion[] = []
  for (const raw of asArray(rawVersions)) {
    const version = parseVersion(raw, referenceVariantId)
    if (!version || seen.has(version.label)) continue
    seen.add(version.label)
    versions.push(version)
  }
  return versions
}

/** Разбор `magnitude models show <owner/repo> --json` (форма `{inspection, drafters}`). */
export function parseShowPayload(repoInput: string, raw: unknown): ParsedShow {
  const repo = normalizeRepo(repoInput)
  if (!isRecord(raw)) {
    return { model: emptyModelInfo(repo), versions: [], recommendedVersion: null, selectedVersion: null, drafters: [], projector: null, notes: ['Magnitude вернул неожиданный ответ.'] }
  }
  if (isRecord(raw.error)) {
    const code = str(raw.error.code)
    throw new MagnitudeCliError(
      code === 'model_repository_not_found' ? 'model_not_found' : 'cli_failed',
      str(raw.error.message) ?? 'Magnitude CLI вернул ошибку',
      { cliCode: code },
    )
  }
  const inspection = isRecord(raw.inspection) ? raw.inspection : null
  if (!inspection) {
    // Одиночная модель (`models show hf:...`): форма `{model}`.
    return parseSingleModelShow(repo, raw, null)
  }
  const source = isRecord(inspection.source) ? inspection.source : {}
  const sourceTag = str(source._tag)
  const repository = str(source.repository) ?? repo
  const commit = str(source.commit)
  const developer = isRecord(inspection.developer) ? inspection.developer : {}
  const referenceVariantId = matchReferenceVariant(repository)
  const versions = parseVersionList(inspection.versions, referenceVariantId)
  const unsupportedArchitectures = unsupportedArchitectureList(inspection.unsupportedArchitecture)
  const supported = unsupportedArchitectures.length === 0 && (versions.length === 0 || versions.some(version => version.assessment.tag !== 'Unsupported'))
  const recommendedVersion = versions.find(version => version.recommended)?.label ?? null
  const selectedVersion = str(inspection.selectedVersion) ?? recommendedVersion ?? versions[0]?.label ?? null
  const projectorRaw = isRecord(inspection.projector) ? inspection.projector : null
  const projector = projectorRaw && str(projectorRaw.path) ? { path: str(projectorRaw.path) as string, sizeBytes: Math.max(0, int(projectorRaw.sizeBytes) ?? 0) } : null
  const notes: string[] = []
  if (!supported) {
    notes.push('Magnitude 0.3.28 не поддерживает эту модель: архитектура/токенизатор отсутствуют в поддерживаемых семействах.')
  }
  if (unsupportedArchitectures.length > 0) {
    notes.push(`Неподдерживаемые архитектуры: ${unsupportedArchitectures.join(', ')}.`)
  }
  if (referenceVariantId) {
    notes.push(
      supported
        ? `Модель есть в справочном каталоге dequant-reference (${referenceVariantId}).`
        : `Модель есть в справочном каталоге dequant-reference (${referenceVariantId}); для неё доступна справочная оценка, хотя Magnitude её не запускает.`,
    )
  }
  if (versions.length === 0) {
    notes.push('Magnitude не вернул квантований для этого репозитория.')
  }
  const description = str(inspection.description) ?? (isRecord(raw.explore) ? str(raw.explore.description) : null)
  return {
    model: {
      repo: repository,
      name: str(inspection.displayName) ?? repository,
      developer: str(developer.name) ?? '—',
      developerCountry: str(developer.country),
      license: str(inspection.license) ?? 'unknown',
      description,
      sourceUrl: sourceTag === 'HuggingFace' || sourceTag === null ? `https://huggingface.co/${repository}` : null,
      commit,
      variantOf: str(inspection.variantOf),
      architecture: null,
      params: null,
      supported,
      unsupportedArchitectures,
      referenceVariantId,
    },
    versions,
    recommendedVersion,
    selectedVersion,
    drafters: parseDrafters(raw.drafters),
    projector,
    notes,
  }
}

/** Одиночная модель (`models show hf:owner/repo/file.gguf --json`): `{model}`. */
function parseSingleModelShow(fallbackRepo: string, raw: unknown, recommendedModelId: string | null): ParsedShow {
  const model = isRecord(raw) && isRecord(raw.model) ? raw.model : null
  if (!model) {
    return { model: emptyModelInfo(fallbackRepo), versions: [], recommendedVersion: null, selectedVersion: null, drafters: [], projector: null, notes: ['Magnitude вернул неожиданный ответ.'] }
  }
  const explore = isRecord(model.explore) ? model.explore : {}
  const presentation = isRecord(model.presentation) ? model.presentation : {}
  const quant = isRecord(explore.quant) ? explore.quant : {}
  const servingState = isRecord(model.servingState) ? model.servingState : {}
  const metadata = isRecord(servingState.metadata) ? servingState.metadata : {}
  const developer = isRecord(presentation.developer) ? presentation.developer : isRecord(explore.developer) ? explore.developer : {}
  const modelId = str(model.modelId) ?? ''
  const repo = str(quant.repository) ?? repoFromModelId(modelId) ?? fallbackRepo
  const label = str(quant.name) ?? str(presentation.variantLabel) ?? 'модель'
  const assessment = parseAssessment(servingState.assessment)
  const qMap = matchReferenceQuantization(label)
  const variantId = matchReferenceVariant(repo)
  const sizeBytes = Math.max(0, int(model.storageBytes) ?? int(quant.downloadBytes) ?? 0)
  const downloadBytes = Math.max(0, int(quant.downloadBytes) ?? sizeBytes)
  const version: MagnitudeVersion = {
    label,
    modelId,
    files: str(quant.path) ? [str(quant.path) as string] : [],
    sizeBytes,
    downloadBytes,
    recommended: recommendedModelId !== null ? modelId === recommendedModelId : false,
    assessment,
    referenceQuantizationId: variantId ? (qMap?.id ?? null) : null,
    referenceQuantizationApproximate: variantId ? (qMap?.approximate ?? false) : false,
  }
  const projectorRaw = isRecord(explore.projector) ? explore.projector : null
  const projector = projectorRaw && str(projectorRaw.path) ? { path: str(projectorRaw.path) as string, sizeBytes: Math.max(0, int(projectorRaw.sizeBytes) ?? 0) } : null
  const parameterization = isRecord(explore.parameterization) ? explore.parameterization : null
  const sourceUrls = asArray(presentation.sourceUrls).map(item => str(item)).filter((item): item is string => Boolean(item))
  const info: MagnitudeModelInfo = {
    repo,
    name: str(presentation.displayName) ?? repo,
    developer: str(developer.name) ?? '—',
    developerCountry: str(developer.country),
    license: str(presentation.license) ?? 'unknown',
    description: str(presentation.description) ?? str(explore.description),
    sourceUrl: sourceUrls[0] ?? `https://huggingface.co/${repo}`,
    commit: str(quant.revision),
    variantOf: str(presentation.variantOf),
    architecture: str(metadata.architecture) ?? str(parameterization?.architecture),
    params: parameterization
      ? { total: int(parameterization.totalParameters), active: int(parameterization.activeParameters) }
      : null,
    supported: assessment.tag !== 'Unsupported',
    unsupportedArchitectures: assessment.unsupported ? assessment.unsupportedReasons.filter(reason => reason.kind === 'Architecture').map(reason => reason.detail.replace(/^архитектура\s+/, '')) : [],
    referenceVariantId: variantId,
  }
  return {
    model: info,
    versions: [version],
    recommendedVersion: version.recommended ? version.label : null,
    selectedVersion: version.label,
    drafters: [],
    projector,
    notes: [],
  }
}

/* ── Разбор recommend/families/search ────────────────────────────────────── */

interface ParsedRecommend {
  models: MagnitudeRecommendedModel[]
}

export function parseRecommendPayload(raw: unknown): ParsedRecommend {
  const root = isRecord(raw) ? raw : {}
  const models: MagnitudeRecommendedModel[] = []
  for (const itemRaw of asArray(root.models)) {
    if (!isRecord(itemRaw)) continue
    const model = isRecord(itemRaw.model) ? itemRaw.model : null
    if (!model) continue
    const explore = isRecord(model.explore) ? model.explore : {}
    const presentation = isRecord(model.presentation) ? model.presentation : {}
    const quant = isRecord(explore.quant) ? explore.quant : {}
    const servingState = isRecord(model.servingState) ? model.servingState : {}
    const metadata = isRecord(servingState.metadata) ? servingState.metadata : {}
    const developer = isRecord(presentation.developer) ? presentation.developer : isRecord(explore.developer) ? explore.developer : {}
    const parameterization = isRecord(explore.parameterization) ? explore.parameterization : null
    const modelId = str(model.modelId) ?? ''
    const repo = str(quant.repository) ?? repoFromModelId(modelId)
    if (!repo) continue
    const sourceUrls = asArray(presentation.sourceUrls).map(value => str(value)).filter((value): value is string => Boolean(value))
    const recommendedQuant = str(presentation.variantLabel) ?? str(quant.name) ?? '—'
    models.push({
      id: str(itemRaw.base) ?? repo,
      base: str(itemRaw.base) ?? repo,
      repo,
      name: str(presentation.displayName) ?? repo,
      developer: str(developer.name) ?? '—',
      developerCountry: str(developer.country),
      license: str(presentation.license) ?? 'unknown',
      description: str(presentation.description) ?? str(explore.description),
      sourceUrl: sourceUrls[0] ?? `https://huggingface.co/${repo}`,
      architecture: str(metadata.architecture) ?? str(parameterization?.architecture),
      params: parameterization ? { total: int(parameterization.totalParameters), active: int(parameterization.activeParameters) } : null,
      recommendedQuant,
      recommendedModelId: modelId,
      meetsTarget: bool(itemRaw.meetsTarget),
      rungs: asArray(itemRaw.rungs).map(value => str(value)).filter((value): value is string => Boolean(value)),
      assessment: parseAssessment(servingState.assessment),
    })
  }
  return { models }
}

export function parseFamiliesPayload(raw: unknown): MagnitudeFamily[] {
  const root = isRecord(raw) ? raw : {}
  return asArray(root.families)
    .filter(isRecord)
    .map(item => {
      const developer = isRecord(item.developer) ? item.developer : null
      return {
        name: str(item.name) ?? '—',
        developer: developer
          ? { lab: str(developer.lab) ?? '', name: str(developer.name) ?? '—', country: str(developer.country) ?? '' }
          : null,
        architectures: asArray(item.architectures).map(value => str(value)).filter((value): value is string => Boolean(value)),
        status: str(item.status) ?? 'Unknown',
      }
    })
}

export function parseSearchPayload(raw: unknown): MagnitudeSearchResult[] {
  const root = isRecord(raw) ? raw : {}
  const results: MagnitudeSearchResult[] = []
  for (const item of asArray(root.results)) {
    if (!isRecord(item)) continue
    const repo = str(item.repository)
    if (!repo) continue
    const recommended = isRecord(item.recommended) ? item.recommended : null
    const assessment = parseAssessment(recommended?.assessment)
    const developer = isRecord(item.developer) ? item.developer : {}
    results.push({
      repo,
      name: str(item.displayName) ?? repo,
      uploader: str(item.uploader),
      developer: str(developer.name) ?? '—',
      architecture: str(item.architecture),
      downloads: int(item.downloads),
      gated: bool(item.gated),
      quant: recommended ? (str(recommended.label) ?? null) : null,
      verdict: assessment.tag,
      servedContext: assessment.servedContext,
      sizeBytes: recommended ? int(recommended.sizeBytes) : null,
    })
  }
  return results
}

/* ── Кэш ─────────────────────────────────────────────────────────────────── */

class AsyncCache {
  private entries = new Map<string, { at: number; value: unknown }>()
  private inflight = new Map<string, Promise<unknown>>()
  private ttlMs: number
  private nowMs: () => number

  constructor(ttlMs: number, nowMs: () => number) {
    this.ttlMs = ttlMs
    this.nowMs = nowMs
  }

  get<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.entries.get(key)
    if (hit && this.nowMs() - hit.at < this.ttlMs) return Promise.resolve(hit.value as T)
    const pending = this.inflight.get(key)
    if (pending) return pending as Promise<T>
    const promise = load()
      .then(value => {
        this.entries.set(key, { at: this.nowMs(), value })
        return value
      })
      .finally(() => {
        this.inflight.delete(key)
      })
    this.inflight.set(key, promise)
    return promise
  }

  clear(): void {
    this.entries.clear()
    this.inflight.clear()
  }

  /** Текущее закэшированное значение без загрузки (для обогащения данных). */
  peek<T>(key: string): T | null {
    const hit = this.entries.get(key)
    if (!hit || this.nowMs() - hit.at >= this.ttlMs) return null
    return hit.value as T
  }
}

/* ── Адаптер ─────────────────────────────────────────────────────────────── */

const OVERVIEW_NOTES: string[] = [
  'Magnitude 0.3.28 считает только для этого ПК: hardware, devices, recommend и show получены через локальный CLI Magnitude.',
  'Скорость в ток/с — оценка Magnitude по измерениям на этом ПК, а не замер генерации.',
  'Калькулятор не скачивает и не загружает модели: вызываются только hardware, devices list, models recommend/show/search/families.',
  'Magnitude 0.3.28 не поддерживает Qwen3, Mixtral, Llama 3.1, Mistral 7B и Gemma 2 из справочного каталога — для них доступна только справочная оценка dequant-reference.',
]

export function createMagnitudeCliAdapter(options: MagnitudeCliAdapterOptions = {}): MagnitudeCliAdapter {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const exists = options.exists ?? safeExists
  const isFile = options.isFile ?? safeIsFile
  const runner = options.runner ?? runMagnitudeCliCommand
  const fetchImpl = options.fetchImpl ?? fetch
  const now = options.now ?? (() => new Date())
  const nowMs = (): number => now().getTime()
  const cacheTtlMs = options.cacheTtlMs ?? envPositiveInt(env, 'MAGNITUDE_CACHE_TTL_MS', MAGNITUDE_CLI_DEFAULT_CACHE_TTL_MS, 1)
  const timeoutMs = options.timeoutMs ?? envPositiveInt(env, 'MAGNITUDE_CLI_TIMEOUT_MS', MAGNITUDE_CLI_DEFAULT_TIMEOUT_MS, 10)
  const showTimeoutMs = options.showTimeoutMs ?? envPositiveInt(env, 'MAGNITUDE_SHOW_TIMEOUT_MS', timeoutMs, 10)
  const versionTimeoutMs = envPositiveInt(env, 'MAGNITUDE_VERSION_TIMEOUT_MS', MAGNITUDE_CLI_VERSION_TIMEOUT_MS, 10)
  const healthTimeoutMs = envPositiveInt(env, 'MAGNITUDE_HEALTH_TIMEOUT_MS', MAGNITUDE_HEALTH_TIMEOUT_MS, 10)

  const serviceProbeEnabled = options.serviceUrl !== null && envFlag(env, 'MAGNITUDE_SERVICE_PROBE', true)
  const serviceUrl = options.serviceUrl === null
    ? ''
    : options.serviceUrl ?? str(env.MAGNITUDE_SERVICE_URL) ?? MAGNITUDE_CLI_DEFAULT_SERVICE_URL
  const cache = new AsyncCache(cacheTtlMs, nowMs)

  function cliContext(): ResolvedCli {
    return resolveMagnitudeCli(env, platform, exists, isFile)
  }

  async function probeHealth(): Promise<{ ok: boolean; version: string | null; backend: string | null; gpuName: string | null; error?: string }> {
    if (!serviceProbeEnabled || !serviceUrl) return { ok: false, version: null, backend: null, gpuName: null, error: 'проверка сервиса отключена' }
    try {
      const response = await fetchImpl(`${serviceUrl}/health`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(healthTimeoutMs) })
      if (!response.ok) return { ok: false, version: null, backend: null, gpuName: null, error: `HTTP ${response.status}` }
      const data: unknown = await response.json()
      const record = isRecord(data) ? data : {}
      const state = isRecord(record.state) ? record.state : {}
      const hardware = isRecord(state.hardware) ? state.hardware : {}
      return {
        ok: true,
        version: str(record.version),
        backend: str(hardware.backend),
        gpuName: str(hardware.gpuName),
      }
    } catch (error) {
      return { ok: false, version: null, backend: null, gpuName: null, error: error instanceof Error ? error.message : String(error) }
    }
  }

  async function status(): Promise<MagnitudeCliStatus> {
    return cache.get<MagnitudeCliStatus>('status', async () => {
      const resolved = cliContext()
      const checkedAt = now().toISOString()
      const service = {
        url: serviceUrl || MAGNITUDE_CLI_DEFAULT_SERVICE_URL,
        probed: serviceProbeEnabled && Boolean(serviceUrl),
        running: null as boolean | null,
        version: null as string | null,
        backend: null as string | null,
        gpuName: null as string | null,
      }
      let cliVersion: string | null = null
      let versionError: string | null = null
      let healthError: string | null = null

      const health = service.probed ? await probeHealth() : null
      if (health) {
        service.running = health.ok
        service.version = health.version
        service.backend = health.backend
        service.gpuName = health.gpuName
        if (health.ok) cliVersion = health.version
        else healthError = health.error ?? 'сервис не ответил'
      }

      if (resolved.resolved && resolved.path && cliVersion === null) {
        const result = await runner(resolved.path, ['--version'], { timeoutMs: versionTimeoutMs, env })
        if (result.timedOut) versionError = `--version не завершился за ${versionTimeoutMs} мс`
        else if (result.error) versionError = result.error
        else if (result.code !== 0) versionError = `код выхода ${String(result.code)}${firstLine(result.stderr) ? ` (${firstLine(result.stderr)})` : ''}`
        else {
          cliVersion = parseVersionText(`${result.stdout}\n${result.stderr}`)
          if (!cliVersion) versionError = 'в выводе --version нет номера версии'
        }
      }

      const version = service.version ?? cliVersion
      let available = false
      let reason: string
      if (!resolved.resolved) {
        if (resolved.source === 'env') {
          reason = `MAGNITUDE_CLI_BIN указывает на «${resolved.path ?? ''}», но файл не найден. Установите Magnitude или исправьте путь к CLI.`
        } else {
          reason = 'CLI Magnitude не найден: нет установленного `%LOCALAPPDATA%\\Programs\\Magnitude CLI\\magnitude.exe` и команды `magnitude` в PATH. Установите Magnitude или задайте MAGNITUDE_CLI_BIN.'
        }
      } else if (service.probed && health && !health.ok) {
        reason = `CLI Magnitude${cliVersion ? ` ${cliVersion}` : ''} найден (${resolved.path ?? 'путь не определён'}), но сервис Magnitude не отвечает на ${service.url}${healthError ? ` (${healthError})` : ''}. Запустите Magnitude (приложение или «magnitude serve»).`
      } else if (version === null) {
        reason = `CLI Magnitude найден (${resolved.path ?? 'путь не определён'}), но не ответил на --version${versionError ? `: ${versionError}` : ''}.`
      } else {
        available = true
        reason =
          service.probed && health?.ok
            ? `CLI Magnitude ${version} найден (${resolved.path ?? 'путь не определён'}); сервис Magnitude отвечает на ${service.url}.`
            : `CLI Magnitude ${version} найден (${resolved.path ?? 'путь не определён'}); проверка сервиса ${service.probed ? 'не прошла' : 'отключена'}.`
      }

      return {
        engine: 'magnitude',
        available,
        version,
        reason,
        cli: { resolved: resolved.resolved, path: resolved.path, source: resolved.source },
        service,
        cliVersion,
        checkedAt,
      }
    })
  }

  function requireCli(st: MagnitudeCliStatus): ResolvedCli {
    if (!st.available || !st.cli.resolved) throw new MagnitudeCliError('cli_unavailable', st.reason)
    const resolved = cliContext()
    if (!resolved.resolved || !resolved.path) throw new MagnitudeCliError('cli_unavailable', st.reason)
    return resolved
  }

  async function cliJson<T>(key: string, args: string[], commandTimeoutMs: number): Promise<T> {
    return cache.get<T>(`cli:${key}`, async () => {
      const st = await status()
      const resolved = requireCli(st)
      const result = await runner(resolved.path as string, args, { timeoutMs: commandTimeoutMs, env })
      if (result.timedOut) {
        throw new MagnitudeCliError('cli_timeout', `Magnitude CLI не ответил за ${commandTimeoutMs} мс (magnitude ${args.join(' ')})`)
      }
      if (result.error) {
        throw new MagnitudeCliError('cli_unavailable', `Не удалось запустить Magnitude CLI: ${result.error}`)
      }
      if (result.code !== 0) {
        const apiError = extractCliError(result.stderr) ?? extractCliError(result.stdout)
        if (apiError?.code === 'model_repository_not_found') {
          throw new MagnitudeCliError(
            'model_not_found',
            apiError.message ?? 'Репозиторий не найден, приватный или gated.',
            { cliCode: apiError.code },
          )
        }
        if (apiError?.code === 'invalid_model_reference') {
          throw new MagnitudeCliError('invalid_reference', apiError.message ?? 'Некорректная ссылка на модель.', { cliCode: apiError.code })
        }
        const detail = apiError?.message ?? firstLine(result.stderr) ?? firstLine(result.stdout)
        throw new MagnitudeCliError(
          'cli_failed',
          `Magnitude CLI завершился с кодом ${String(result.code)}${detail ? `: ${detail}` : ''}`,
          { cliCode: apiError?.code ?? null },
        )
      }
      const parsed = parseJsonDocument(result.stdout)
      if (!parsed.ok) {
        throw new MagnitudeCliError('cli_bad_json', `Не удалось разобрать JSON Magnitude CLI: ${parsed.error}`)
      }
      return parsed.value as T
    })
  }

  function cliVersionOf(st: MagnitudeCliStatus): string {
    return st.version ?? st.cliVersion ?? '0.3.28'
  }

  function origin(st: MagnitudeCliStatus, command: string): MagnitudeDataOrigin {
    return {
      kind: 'magnitude-cli',
      cliVersion: cliVersionOf(st),
      command,
      serviceUrl: st.service.url,
      note: 'Оценка версии — из `magnitude models show --json`; инференс не запускался, модели не скачивались и не загружались.',
    }
  }

  async function overview(): Promise<MagnitudeOverviewResponse> {
    const checkedAt = now().toISOString()
    const staticPresets = MAGNITUDE_GPU_PRESETS.map(item => ({ ...item, backends: [...item.backends] }))
    const st = await status()
    const base = {
      engine: 'magnitude' as const,
      version: st.version,
      status: st,
      notes: OVERVIEW_NOTES,
      checkedAt,
    }
    if (!st.available || !st.cli.resolved) {
      return {
        ...base,
        available: false,
        reason: st.reason,
        hardware: null,
        gpuPresets: staticPresets,
        recommendedModels: [],
        families: [],
        supportedArchitectures: [],
      }
    }
    try {
      const [hardwareRaw, recommendRaw, devicesRaw, familiesRaw] = await Promise.all([
        cliJson<unknown>('hardware', ['hardware', '--json'], timeoutMs),
        cliJson<unknown>('recommend', ['models', 'recommend', '--json'], timeoutMs),
        cliJson<unknown>('devices', ['devices', 'list', '--json'], timeoutMs).catch(() => null),
        cliJson<unknown>('families', ['models', 'families', '--json'], timeoutMs).catch(() => null),
      ])
      const { hardware } = parseHardwarePayload(hardwareRaw, devicesRaw)
      const recommendedModels = parseRecommendPayload(recommendRaw).models
      const families = parseFamiliesPayload(familiesRaw)
      const supportedArchitectures = [...new Set(families.flatMap(family => family.architectures))]
      return {
        ...base,
        available: true,
        reason: null,
        hardware,
        gpuPresets: [...hardware.gpus.map(gpu => ({ ...gpu, backends: [...gpu.backends] })), ...staticPresets],
        recommendedModels,
        families,
        supportedArchitectures,
        checkedAt: now().toISOString(),
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return {
        ...base,
        available: false,
        reason: `Не удалось получить данные Magnitude: ${message}`,
        hardware: null,
        gpuPresets: staticPresets,
        recommendedModels: [],
        families: [],
        supportedArchitectures: [],
        checkedAt: now().toISOString(),
      }
    }
  }

  async function showRaw(modelRef: string, showTimeout = showTimeoutMs): Promise<unknown> {
    return cliJson<unknown>(`show:${modelRef}`, ['models', 'show', modelRef, '--json'], showTimeout)
  }

  async function rungsFallback(repo: string): Promise<{ parsed: ParsedShow; fallback: true } | null> {
    let recommend: ParsedRecommend
    try {
      recommend = parseRecommendPayload(await cliJson<unknown>('recommend', ['models', 'recommend', '--json'], timeoutMs))
    } catch {
      return null
    }
    const item = recommend.models.find(model => model.repo.toLowerCase() === repo.toLowerCase())
    if (!item || item.rungs.length === 0) return null
    const rungs = item.rungs.slice(0, 8)
    const shows = await Promise.all(
      rungs.map(async rungId => {
        try {
          return { rungId, raw: await showRaw(rungId) }
        } catch {
          return { rungId, raw: null }
        }
      }),
    )
    const versions: MagnitudeVersion[] = []
    let modelInfo: MagnitudeModelInfo | null = null
    let projector: { path: string; sizeBytes: number } | null = null
    for (const itemShow of shows) {
      if (!itemShow.raw) continue
      const parsed = parseSingleModelShow(repo, itemShow.raw, item.recommendedModelId || null)
      if (parsed.versions.length === 0) continue
      const version = parsed.versions[0]
      if (!versions.some(existing => existing.label === version.label)) versions.push(version)
      if (!modelInfo) modelInfo = { ...parsed.model, repo, referenceVariantId: matchReferenceVariant(repo) }
      if (!projector && parsed.projector) projector = parsed.projector
    }
    if (versions.length === 0) return null
    const recommendedVersion = versions.find(version => version.recommended)?.label ?? item.recommendedQuant ?? versions[0].label
    const parsed: ParsedShow = {
      model: modelInfo ?? { ...emptyModelInfo(repo), repo },
      versions,
      recommendedVersion,
      selectedVersion: recommendedVersion,
      drafters: [],
      projector,
      notes: [
        '`magnitude models show <owner/repo>` не вернул список квантований для этого репозитория; версии собраны по рекомендованным вариантам (`rungs`) из `magnitude models recommend --json` (полные model ID).',
      ],
    }
    return { parsed, fallback: true }
  }

  async function model(repoInput: string): Promise<MagnitudeModelResponse> {
    const repo = normalizeRepo(repoInput)
    const st = await status()
    requireCli(st)
    const checkedAt = now().toISOString()
    const command = `magnitude models show ${repo} --json`
    const raw = await showRaw(repo)
    let parsed = parseShowPayload(repo, raw)
    let fallbackUsed = false
    if (parsed.versions.length === 0) {
      const fallback = await rungsFallback(repo)
      if (fallback) {
        const baseNotes = parsed.notes.filter(note => !/не вернул квантований/.test(note))
        parsed = { ...fallback.parsed, notes: [...baseNotes, ...fallback.parsed.notes] }
        fallbackUsed = true
      }
    }
    // Обогащаем карточку модели архитектурой/параметрами из уже загруженного recommend (если он в кэше).
    const cachedRecommend = cache.peek<unknown>('cli:recommend')
    if (cachedRecommend) {
      try {
        const rec = parseRecommendPayload(cachedRecommend).models.find(item => item.repo.toLowerCase() === parsed.model.repo.toLowerCase())
        if (rec) {
          parsed = {
            ...parsed,
            model: {
              ...parsed.model,
              architecture: parsed.model.architecture ?? rec.architecture,
              params: parsed.model.params ?? rec.params,
              description: parsed.model.description ?? rec.description,
            },
          }
        }
      } catch {
        // обогащение необязательно
      }
    }
    if (parsed.versions.length === 0 && !fallbackUsed) {
      parsed = {
        ...parsed,
        notes: [...parsed.notes, 'Magnitude не вернул квантований для этого репозитория; проверить модель нельзя.'],
      }
    }
    return {
      engine: 'magnitude',
      available: true,
      version: cliVersionOf(st),
      repo: parsed.model.repo,
      model: parsed.model,
      versions: parsed.versions,
      recommendedVersion: parsed.recommendedVersion,
      selectedVersion: parsed.selectedVersion,
      drafters: parsed.drafters,
      projector: parsed.projector,
      source: origin(st, command),
      notes: [...parsed.notes, 'Magnitude считает только для этого ПК.'],
      checkedAt,
    }
  }

  async function search(query: string, limit: number): Promise<MagnitudeSearchResponse> {
    const st = await status()
    requireCli(st)
    const safeLimit = Math.min(20, Math.max(1, Math.round(limit)))
    const raw = await cliJson<unknown>(`search:${query}:${safeLimit}`, ['models', 'search', query, '--limit', String(safeLimit), '--json'], timeoutMs)
    return {
      engine: 'magnitude',
      available: true,
      version: cliVersionOf(st),
      query,
      results: parseSearchPayload(raw),
      notes: [
        'Поиск выполняется через `magnitude models search` по Hugging Face; ссылки на скачивание не открываются, модели не скачиваются.',
        'Вердикт и рекомендуемый квант — оценка Magnitude для этого ПК.',
      ],
      checkedAt: now().toISOString(),
    }
  }

  return {
    serviceUrl,
    cacheTtlMs,
    status,
    overview,
    model,
    search,
    clearCache: () => cache.clear(),
  }
}

/** Фабрика для серверных маршрутов: читает окружение процесса. */
export function createConfiguredMagnitudeCli(env: NodeJS.ProcessEnv = process.env): MagnitudeCliAdapter {
  return createMagnitudeCliAdapter({ env })
}
