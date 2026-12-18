/**
 * Изолированный адаптер Magnitude.
 *
 * Magnitude (https://github.com/magnitudedev/magnitude, Apache-2.0, ревизия
 * 7132818c0645d32422e8725c2b9d71d71d10bbe3) — отдельный Rust-проект. Его
 * оценка (`magnitude-assess`) требует:
 *   1) собранного бинарника magnitude-assess (Rust 1.91.1, workspace inference/);
 *   2) GGUF-файла целевой модели (и опционально проектора/драфтера);
 *   3) каталога kernel cache с измеренными ExecutorCosts для ЭТОЙ машины:
 *      без измерений оценка невозможна (design/icn/performance-estimation.md:
 *      «Missing scoped evidence is an error»).
 *
 * Поэтому адаптер:
 *   - probe(): проверяет окружение и, если задан MAGNITUDE_ASSESS_BIN,
 *     пытается вызвать `<bin> --help` с таймаутом и безопасно проверить,
 *     что это действительно magnitude-assess;
 *   - assess(): вызывает реальный CLI только при наличии бинарника, GGUF и
 *     каталога измерений, с таймаутом и безопасным разбором JSON-строк;
 *   - никогда не подставляет фиктивные результаты и не выдаёт оценку
 *     dequant-reference за Magnitude.
 *
 * Подробное исследование — server/calculator/README.md.
 */

import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import {
  MAGNITUDE_BUILD_NOTE,
  MAGNITUDE_COMMIT,
  MAGNITUDE_LICENSE,
  MAGNITUDE_REPOSITORY,
  MAGNITUDE_SOURCE_NOTES,
  MAGNITUDE_TOOLCHAIN,
  MAGNITUDE_USAGE,
} from '../../src/lib/calculator/magnitudeInfo.ts'
import type { MagnitudeCheck, MagnitudeLicense, MagnitudeStatus } from '../../src/lib/calculator/types.ts'

export type MagnitudeDevice = 'auto' | 'metal' | 'cuda' | 'vulkan' | 'cpu'

export const MAGNITUDE_DEVICES: MagnitudeDevice[] = ['auto', 'metal', 'cuda', 'vulkan', 'cpu']

export interface MagnitudeAssessRequest {
  /** Путь к целевому GGUF-файлу (обязателен). */
  ggufPath: string
  /** Каталог kernel cache с измерениями (обязателен; создаётся magnitude-assess при первом запуске). */
  kernelsDir: string
  /** Каталог хранилища моделей (опционально; по умолчанию совпадает с kernelsDir). */
  storageDir?: string
  device?: MagnitudeDevice
  depths?: number[]
  contextTokens?: number
  sequences?: number
  seconds?: number
}

export interface MagnitudeCommandResult {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  error?: string
  durationMs: number
}

export type MagnitudeCommandRunner = (
  bin: string,
  args: string[],
  options: { timeoutMs: number; cwd?: string },
) => Promise<MagnitudeCommandResult>

export interface MagnitudeAssessResult {
  ok: boolean
  status: 'completed' | 'unavailable' | 'failed'
  reason: string
  models: MagnitudeAssessmentRecord[]
  raw: { stdout: string; stderr: string; code: number | null; timedOut: boolean }
  invocation: string[] | null
  durationMs: number
}

/** Сырая JSON-запись Magnitude (`_tag`: Fits | DoesNotFit | Unsupported). */
export interface MagnitudeAssessmentRecord {
  _tag?: string
  model?: string
  [key: string]: unknown
}

export interface MagnitudeAdapterOptions {
  binPath?: string
  commit?: string
  license?: MagnitudeLicense
  env?: NodeJS.ProcessEnv
  probeTimeoutMs?: number
  assessTimeoutMs?: number
  /** Для тестов: подмена запуска процесса. */
  runner?: MagnitudeCommandRunner
  exists?: (filePath: string) => boolean
  isFile?: (filePath: string) => boolean
  findTool?: (tool: 'cargo' | 'rustc') => boolean
  now?: () => Date
}

export interface MagnitudeAdapter {
  readonly commit: string
  readonly license: MagnitudeLicense
  readonly repository: string
  /** Проверка окружения и (при заданном бинарнике) вызов `--help`. */
  probe(): Promise<MagnitudeStatus>
  /** Реальный запуск оценки; без GGUF/измерений возвращает честный отказ. */
  assess(request: MagnitudeAssessRequest): Promise<MagnitudeAssessResult>
}

const DEFAULT_PROBE_TIMEOUT_MS = 5000
const DEFAULT_ASSESS_TIMEOUT_MS = 180_000
const RACE_GRACE_MS = 350
const MAX_CAPTURE_CHARS = 2 * 1024 * 1024
const TIMEOUT_RACE_MIN_MS = 10

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function envPositiveInt(env: NodeJS.ProcessEnv, name: string, fallback: number, minimum: number): number {
  const raw = env[name]
  if (typeof raw !== 'string' || !raw.trim()) return fallback
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed < minimum) return fallback
  return Math.floor(parsed)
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

/** Поиск исполняемого файла в PATH (и в ~/.cargo/bin) без запуска процесса. */
function findExecutableOnPath(tool: 'cargo' | 'rustc', env: NodeJS.ProcessEnv): boolean {
  const rawPath = env.PATH ?? env.Path ?? (process.platform === 'win32' ? process.env.PATH ?? '' : '')
  const directories = rawPath.split(path.delimiter).filter(Boolean)
  const home = env.USERPROFILE ?? env.HOME ?? (() => {
    try {
      return homedir()
    } catch {
      return ''
    }
  })()
  if (home) directories.push(path.join(home, '.cargo', 'bin'))
  const extensions = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : ['']
  for (const directory of directories) {
    for (const extension of extensions) {
      try {
        if (existsSync(path.join(directory, tool + extension))) return true
      } catch {
        // игнорируем недоступные каталоги PATH
      }
    }
  }
  return false
}

/**
 * Запуск команды с таймаутом. Экспортируется для тестов таймаута/ошибок.
 * stdout/stderr ограничены 2 МБ; по таймауту процесс убивается.
 */
export function runMagnitudeCommand(
  bin: string,
  args: string[],
  options: { timeoutMs: number; cwd?: string },
): Promise<MagnitudeCommandResult> {
  return new Promise<MagnitudeCommandResult>(resolve => {
    const startedAt = Date.now()
    let stdout = ''
    let stderr = ''
    let settled = false
    let timedOut = false
    let spawnError: string | undefined
    const timers: { main?: NodeJS.Timeout; grace?: NodeJS.Timeout } = {}
    let child: ChildProcess

    const finish = (code: number | null): void => {
      if (settled) return
      settled = true
      if (timers.main) clearTimeout(timers.main)
      if (timers.grace) clearTimeout(timers.grace)
      resolve({
        code,
        stdout,
        stderr,
        timedOut,
        ...(spawnError !== undefined ? { error: spawnError } : {}),
        durationMs: Date.now() - startedAt,
      })
    }

    try {
      child = spawn(bin, args, { cwd: options.cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false })
    } catch (error) {
      resolve({ code: null, stdout: '', stderr: '', timedOut: false, error: error instanceof Error ? error.message : String(error), durationMs: Date.now() - startedAt })
      return
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_CAPTURE_CHARS) stdout += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_CAPTURE_CHARS) stderr += chunk.toString('utf8')
    })
    child.on('error', error => {
      spawnError = error.message
      finish(null)
    })
    child.on('close', code => finish(code))

    timers.main = setTimeout(() => {
      timedOut = true
      try {
        child?.kill()
      } catch {
        // процесс уже завершился
      }
      // Если процесс не закрылся после kill — не висим дольше grace-интервала.
      timers.grace = setTimeout(() => finish(null), RACE_GRACE_MS)
    }, Math.max(1, options.timeoutMs))
  })
}

/**
 * Адаптер с общим таймаутом: даже если внедрённый runner завис, probe/assess
 * завершатся с timedOut=true и честным отказом.
 */
async function runWithTimeout(
  runner: MagnitudeCommandRunner,
  bin: string,
  args: string[],
  timeoutMs: number,
  cwd?: string,
): Promise<MagnitudeCommandResult> {
  const startedAt = Date.now()
  let timer: NodeJS.Timeout | undefined
  const race = new Promise<MagnitudeCommandResult>(resolve => {
    timer = setTimeout(() => {
      resolve({ code: null, stdout: '', stderr: '', timedOut: true, durationMs: Date.now() - startedAt })
    }, Math.max(TIMEOUT_RACE_MIN_MS, timeoutMs + RACE_GRACE_MS))
  })
  try {
    const executed = await Promise.race([
      runner(bin, args, { timeoutMs, ...(cwd !== undefined ? { cwd } : {}) }).catch(
        (error: unknown): MagnitudeCommandResult => ({
          code: null,
          stdout: '',
          stderr: '',
          timedOut: false,
          error: error instanceof Error ? error.message : String(error),
          durationMs: Date.now() - startedAt,
        }),
      ),
      race,
    ])
    return executed
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** Похож ли вывод `--help` на magnitude-assess. */
export function isMagnitudeHelp(text: string): boolean {
  return text.includes('magnitude-assess') && text.includes('--device') && text.includes('--kernels')
}

export type ParsedMagnitudeOutput = { ok: true; models: MagnitudeAssessmentRecord[] } | { ok: false; error: string }

/**
 * Безопасный разбор stdout `magnitude-assess`: каждая строка — отдельный JSON
 * (`Fits` / `DoesNotFit` / `Unsupported`). Посторонние строки игнорируются,
 * но при отсутствии валидных записей возвращается ошибка.
 */
export function parseMagnitudeAssessOutput(stdout: string): ParsedMagnitudeOutput {
  const models: MagnitudeAssessmentRecord[] = []
  const problems: string[] = []
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || !line.startsWith('{')) continue
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch (error) {
      problems.push(`строка не является JSON (${error instanceof Error ? error.message : 'ошибка'})`)
      continue
    }
    if (!isRecord(value)) {
      problems.push('JSON-строка не является объектом')
      continue
    }
    const tag = value._tag
    if (tag === 'Fits') {
      if (!isRecord(value.memoryBreakdown)) {
        problems.push('Fits без memoryBreakdown')
        continue
      }
    } else if (tag === 'DoesNotFit') {
      if (typeof value.deficitBytes !== 'number') {
        problems.push('DoesNotFit без deficitBytes')
        continue
      }
    } else if (tag === 'Unsupported') {
      if (!Array.isArray(value.reasons)) {
        problems.push('Unsupported без reasons')
        continue
      }
    } else {
      problems.push(`неизвестный _tag: ${String(tag)}`)
      continue
    }
    models.push(value as MagnitudeAssessmentRecord)
  }
  if (models.length === 0) {
    return { ok: false, error: problems.length ? problems.join('; ') : 'в выводе нет JSON-записей оценки' }
  }
  return { ok: true, models }
}

function firstLine(text: string): string {
  const line = text.split(/\r?\n/).map(item => item.trim()).find(Boolean)
  return line ? (line.length > 300 ? `${line.slice(0, 300)}…` : line) : ''
}

function validateAssessRequest(request: MagnitudeAssessRequest): string | null {
  if (!isRecord(request)) return 'запрос должен быть объектом'
  if (typeof request.ggufPath !== 'string' || !request.ggufPath.trim()) return 'не указан ggufPath (целевой GGUF-файл)'
  if (typeof request.kernelsDir !== 'string' || !request.kernelsDir.trim()) return 'не указан kernelsDir (каталог измерений kernel cache)'
  if (request.device !== undefined && !MAGNITUDE_DEVICES.includes(request.device)) return `неизвестное устройство «${String(request.device)}»`
  if (request.depths !== undefined) {
    if (!Array.isArray(request.depths) || request.depths.some(depth => !Number.isInteger(depth) || depth < 1)) return 'depths должен быть массивом целых положительных чисел'
  }
  if (request.contextTokens !== undefined && (!Number.isInteger(request.contextTokens) || request.contextTokens < 1)) return 'contextTokens должен быть целым положительным числом'
  if (request.sequences !== undefined && (!Number.isInteger(request.sequences) || request.sequences < 1)) return 'sequences должен быть целым положительным числом'
  if (request.seconds !== undefined && (typeof request.seconds !== 'number' || !Number.isFinite(request.seconds) || request.seconds <= 0)) return 'seconds должен быть положительным числом'
  return null
}

/** Собирает аргументы CLI по реальному интерфейсу magnitude-assess (см. USAGE). */
export function buildMagnitudeArgs(request: MagnitudeAssessRequest): string[] {
  const args: string[] = ['--device', request.device ?? 'auto', '--kernels', request.kernelsDir]
  if (request.storageDir) args.push('--storage', request.storageDir)
  if (request.seconds !== undefined) args.push('--seconds', String(request.seconds))
  if (request.depths && request.depths.length > 0) args.push('--depths', request.depths.join(','))
  if (request.sequences !== undefined) args.push('--sequences', String(request.sequences))
  if (request.contextTokens !== undefined) args.push('--context', String(request.contextTokens))
  args.push(request.ggufPath)
  return args
}

export function createMagnitudeAdapter(options: MagnitudeAdapterOptions = {}): MagnitudeAdapter {
  const env = options.env ?? process.env
  const commit = options.commit ?? MAGNITUDE_COMMIT
  const license = options.license ?? MAGNITUDE_LICENSE
  const exists = options.exists ?? safeExists
  const isFile = options.isFile ?? safeIsFile
  const findTool = options.findTool ?? ((tool: 'cargo' | 'rustc') => findExecutableOnPath(tool, env))
  const runner: MagnitudeCommandRunner = options.runner ?? runMagnitudeCommand
  const now = options.now ?? (() => new Date())
  const probeTimeoutMs = options.probeTimeoutMs ?? envPositiveInt(env, 'MAGNITUDE_PROBE_TIMEOUT_MS', DEFAULT_PROBE_TIMEOUT_MS, 1)
  const assessTimeoutMs = options.assessTimeoutMs ?? envPositiveInt(env, 'MAGNITUDE_ASSESS_TIMEOUT_MS', DEFAULT_ASSESS_TIMEOUT_MS, 1)

  const binaryPath = (options.binPath ?? env.MAGNITUDE_ASSESS_BIN ?? '').trim()
  const ggufPath = (env.MAGNITUDE_ASSESS_GGUF ?? '').trim()
  const kernelsDir = (env.MAGNITUDE_ASSESS_KERNELS ?? '').trim()

  async function probe(): Promise<MagnitudeStatus> {
    const configured = binaryPath.length > 0
    const existsOnDisk = configured ? exists(binaryPath) : false
    const fileOnDisk = existsOnDisk ? isFile(binaryPath) : false
    const cargoFound = findTool('cargo')
    const rustcFound = findTool('rustc')

    let probeAttempted = false
    let probeOk = false
    let probeDetail: string
    if (configured && existsOnDisk && fileOnDisk) {
      probeAttempted = true
      const result = await runWithTimeout(runner, binaryPath, ['--help'], probeTimeoutMs)
      if (result.timedOut) {
        probeDetail = `вызов --help не завершился за ${probeTimeoutMs} мс (таймаут)`
      } else if (result.error) {
        probeDetail = `ошибка запуска: ${result.error}`
      } else if (result.code !== 0) {
        probeDetail = `код выхода ${String(result.code)}${firstLine(result.stderr) ? ` (${firstLine(result.stderr)})` : ''}`
      } else if (!isMagnitudeHelp(`${result.stdout}\n${result.stderr}`)) {
        probeDetail = 'ответ на --help не похож на magnitude-assess (нет --device/--kernels)'
      } else {
        probeOk = true
        probeDetail = 'magnitude-assess ответил на --help'
      }
    } else if (configured && existsOnDisk && !fileOnDisk) {
      probeDetail = `путь ${binaryPath} не является файлом`
    } else if (configured) {
      probeDetail = `файл ${binaryPath} не найден`
    } else {
      probeDetail = 'MAGNITUDE_ASSESS_BIN не задан — вызов не выполнялся'
    }

    const ggufConfigured = ggufPath.length > 0
    const ggufExists = ggufConfigured ? exists(ggufPath) && isFile(ggufPath) : false
    const kernelsConfigured = kernelsDir.length > 0
    const kernelsExists = kernelsConfigured ? exists(kernelsDir) : false
    const available = configured && fileOnDisk && probeOk
    const readyForAssess = available && ggufExists && kernelsExists

    const checks: MagnitudeCheck[] = [
      {
        id: 'build-toolchain',
        ok: cargoFound && rustcFound,
        detail:
          cargoFound && rustcFound
            ? `cargo и rustc найдены (для сборки нужен Rust ${MAGNITUDE_TOOLCHAIN} и workspace inference/)`
            : `cargo/rustc не найдены: сборка Magnitude (Rust ${MAGNITUDE_TOOLCHAIN}, workspace inference/, 606 пакетов Cargo.lock) в этой среде невозможна`,
      },
      {
        id: 'binary-configured',
        ok: configured,
        detail: configured ? `MAGNITUDE_ASSESS_BIN=${binaryPath}` : 'MAGNITUDE_ASSESS_BIN не задан',
      },
      {
        id: 'binary-exists',
        ok: fileOnDisk,
        detail: !configured ? 'бинарник не задан' : !existsOnDisk ? `файл ${binaryPath} не найден` : !fileOnDisk ? `${binaryPath} не является файлом` : `файл ${binaryPath} найден`,
      },
      { id: 'probe', ok: probeOk, detail: probeDetail },
      {
        id: 'assess-target',
        ok: ggufExists,
        detail: !ggufConfigured
          ? 'MAGNITUDE_ASSESS_GGUF не задан: реальная оценка Magnitude невозможна без GGUF-файла'
          : ggufExists
            ? `GGUF-файл найден: ${ggufPath}`
            : `GGUF-файл не найден: ${ggufPath}`,
      },
      {
        id: 'assess-kernels',
        ok: kernelsExists,
        detail: !kernelsConfigured
          ? 'MAGNITUDE_ASSESS_KERNELS не задан: без каталога измерений (kernel cache) оценка Magnitude невозможна'
          : kernelsExists
            ? `каталог измерений найден: ${kernelsDir}`
            : `каталог измерений не найден: ${kernelsDir}`,
      },
    ]

    const missingForAssess: string[] = []
    if (!available) missingForAssess.push('MAGNITUDE_ASSESS_BIN (рабочий бинарник magnitude-assess)')
    if (!ggufConfigured) missingForAssess.push('MAGNITUDE_ASSESS_GGUF')
    else if (!ggufExists) missingForAssess.push(`MAGNITUDE_ASSESS_GGUF (файл не найден: ${ggufPath})`)
    if (!kernelsConfigured) missingForAssess.push('MAGNITUDE_ASSESS_KERNELS')
    else if (!kernelsExists) missingForAssess.push(`MAGNITUDE_ASSESS_KERNELS (каталог не найден: ${kernelsDir})`)

    let reason: string
    if (available) {
      reason = readyForAssess
        ? 'Бинарник magnitude-assess найден и отвечает на --help; GGUF-файл и каталог измерений заданы — адаптер готов к реальному запуску оценки.'
        : `Бинарник magnitude-assess найден и отвечает на --help, но для реальной оценки не хватает: ${missingForAssess.join(', ')}. Показанная на сайте оценка — dequant-reference, не Magnitude.`
    } else {
      const parts: string[] = []
      if (!cargoFound || !rustcFound) {
        const missingTools = [!cargoFound ? 'cargo' : null, !rustcFound ? 'rustc' : null].filter(Boolean).join(' и ')
        parts.push(`сборка и запуск Magnitude заблокированы: в среде не найден ${missingTools} (нужен Rust ${MAGNITUDE_TOOLCHAIN}, workspace inference/, 606 пакетов Cargo.lock)`)
      }
      if (!configured) parts.push('бинарник magnitude-assess не задан (MAGNITUDE_ASSESS_BIN)')
      else if (!existsOnDisk) parts.push(`бинарник ${binaryPath} не найден`)
      else if (!fileOnDisk) parts.push(`путь ${binaryPath} не является файлом`)
      else parts.push(`вызов ${binaryPath} --help не подтвердил magnitude-assess: ${probeDetail}`)
      reason = `Magnitude недоступен: ${parts.join('; ')}. Показанная оценка — dequant-reference, не Magnitude.`
    }

    return {
      engine: 'magnitude',
      available,
      status: available ? 'available' : 'unavailable',
      commit,
      license,
      repository: MAGNITUDE_REPOSITORY,
      binary: { configured, path: configured ? binaryPath : null, exists: fileOnDisk, probeAttempted, probed: probeAttempted },
      build: {
        toolchain: MAGNITUDE_TOOLCHAIN,
        cargoFound,
        rustcFound,
        note: `${MAGNITUDE_BUILD_NOTE}${cargoFound && rustcFound ? '' : ' В этой среде cargo/rustc не найдены.'}`,
      },
      reason,
      checks,
      invocation: {
        usage: MAGNITUDE_USAGE,
        note: 'Реальный вызов: <bin> --device ... --kernels DIR [--context TOKENS] TARGET.gguf. --help используется только для проверки бинарника. Без GGUF и измерений kernel cache оценка не запускается.',
      },
      readyForAssess,
      missingForAssess,
      checkedAt: now().toISOString(),
      notes: [
        ...MAGNITUDE_SOURCE_NOTES,
        'Проверка --help не измеряет оборудование и не запускает оценку.',
        'Оценка Magnitude требует измеренных ExecutorCosts в kernel cache: при первом запуске magnitude-assess сам измеряет машину (открывает устройство) и пишет записи в --kernels.',
      ],
    }
  }

  async function assess(request: MagnitudeAssessRequest): Promise<MagnitudeAssessResult> {
    const startedAt = Date.now()
    const emptyRaw = { stdout: '', stderr: '', code: null as number | null, timedOut: false }
    const invalid = validateAssessRequest(request)
    if (invalid) {
      return { ok: false, status: 'unavailable', reason: `Некорректный запрос к Magnitude: ${invalid}.`, models: [], raw: emptyRaw, invocation: null, durationMs: Date.now() - startedAt }
    }
    if (!binaryPath) {
      return { ok: false, status: 'unavailable', reason: 'Magnitude недоступен: бинарник magnitude-assess не задан (MAGNITUDE_ASSESS_BIN).', models: [], raw: emptyRaw, invocation: null, durationMs: Date.now() - startedAt }
    }
    if (!exists(binaryPath) || !isFile(binaryPath)) {
      return { ok: false, status: 'unavailable', reason: `Magnitude недоступен: бинарник ${binaryPath} не найден или не является файлом.`, models: [], raw: emptyRaw, invocation: null, durationMs: Date.now() - startedAt }
    }
    if (!exists(request.ggufPath) || !isFile(request.ggufPath)) {
      return { ok: false, status: 'unavailable', reason: `Magnitude не запущен: GGUF-файл не найден (${request.ggufPath}).`, models: [], raw: emptyRaw, invocation: null, durationMs: Date.now() - startedAt }
    }
    if (!exists(request.kernelsDir)) {
      return { ok: false, status: 'unavailable', reason: `Magnitude не запущен: каталог измерений не найден (${request.kernelsDir}).`, models: [], raw: emptyRaw, invocation: null, durationMs: Date.now() - startedAt }
    }

    const args = buildMagnitudeArgs(request)
    const invocation = [binaryPath, ...args]
    const result = await runWithTimeout(runner, binaryPath, args, assessTimeoutMs)
    const raw = { stdout: result.stdout, stderr: result.stderr, code: result.code, timedOut: result.timedOut }
    const durationMs = Date.now() - startedAt

    if (result.timedOut) {
      return { ok: false, status: 'failed', reason: `magnitude-assess не завершился за ${assessTimeoutMs} мс (таймаут); результат не принят.`, models: [], raw, invocation, durationMs }
    }
    if (result.error) {
      return { ok: false, status: 'failed', reason: `magnitude-assess не удалось запустить: ${result.error}`, models: [], raw, invocation, durationMs }
    }
    if (result.code !== 0) {
      const detail = firstLine(result.stderr)
      return { ok: false, status: 'failed', reason: `magnitude-assess завершился с кодом ${String(result.code)}${detail ? `: ${detail}` : ''}; результат не принят.`, models: [], raw, invocation, durationMs }
    }
    const parsed = parseMagnitudeAssessOutput(result.stdout)
    if (!parsed.ok) {
      const stderrHint = firstLine(result.stderr)
      return { ok: false, status: 'failed', reason: `Не удалось разобрать ответ magnitude-assess: ${parsed.error}${stderrHint ? `; stderr: ${stderrHint}` : ''}.`, models: [], raw, invocation, durationMs }
    }
    return {
      ok: true,
      status: 'completed',
      reason: `magnitude-assess вернул ${parsed.models.length} запис${parsed.models.length === 1 ? 'ь' : 'и'} оценки (сырой JSON Magnitude).`,
      models: parsed.models,
      raw,
      invocation,
      durationMs,
    }
  }

  return { commit, license, repository: MAGNITUDE_REPOSITORY, probe, assess }
}

/** Фабрика для серверных маршрутов: берёт bin/commit/license из конфигурации. */
export function createConfiguredMagnitudeAdapter(config: {
  calculator: { magnitudeBin: string; magnitudeCommit: string; magnitudeLicense: MagnitudeLicense }
}, env: NodeJS.ProcessEnv = process.env): MagnitudeAdapter {
  return createMagnitudeAdapter({
    binPath: config.calculator.magnitudeBin,
    commit: config.calculator.magnitudeCommit,
    license: config.calculator.magnitudeLicense,
    env,
  })
}
