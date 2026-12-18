/**
 * Тесты «настоящего» калькулятора Magnitude 0.3.28 (server/calculator/magnitude-local.ts,
 * server/calculator/routes.ts, src/lib/calculator/magnitudeReference.ts).
 *
 * Не зависят от установленного Magnitude: CLI подменяется runner'ом через DI
 * (а для проверки реального `execFile` — временным node-скриптом). Фикстуры —
 * компактные срезы реальных `--json` ответов Magnitude 0.3.28 с этого ПК
 * (server/tests/fixtures/magnitude/). Отдельный smoke-тест на реальный CLI
 * пропускается, если Magnitude/сервис недоступны.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MAGNITUDE_REFERENCE_NOTE,
  findGpuPreset,
} from '../../src/lib/calculator/magnitudeTypes.ts'
import type {
  MagnitudeAssessMagnitude,
  MagnitudeAssessReference,
  MagnitudeCliStatus,
  MagnitudeModelResponse,
  MagnitudeOverviewResponse,
  MagnitudeSearchResponse,
} from '../../src/lib/calculator/magnitudeTypes.ts'
import {
  buildCatalogReferenceInput,
  estimateMagnitudeReference,
  matchReferenceQuantization,
  matchReferenceVariant,
} from '../../src/lib/calculator/magnitudeReference.ts'
import {
  buildCliInvocation,
  createMagnitudeCliAdapter,
  parseJsonDocument,
  parseVersionText,
  resolveMagnitudeCli,
  runMagnitudeCliCommand,
  type MagnitudeCliAdapter,
  type MagnitudeCliCommandResult,
  type MagnitudeCliRunner,
} from '../calculator/magnitude-local.ts'
import { registerCalculatorRoutes } from '../calculator/routes.ts'
import { MAGNITUDE_COMMIT } from '../config.ts'
import { api, startRouterServer } from './helpers.ts'

const FIXTURES_DIR = fileURLToPath(new URL('./fixtures/magnitude/', import.meta.url))

function fixture<T = unknown>(name: string): T {
  const text = readFileSync(path.join(FIXTURES_DIR, name), 'utf8').replace(/^\uFEFF/, '')
  return JSON.parse(text) as T
}

const HARDWARE = fixture('hardware.json')
const DEVICES = fixture('devices.json')
const RECOMMEND = fixture('recommend.json')
const FAMILIES = fixture('families.json')
const SHOW_QWEN35 = fixture('show-qwen35.json')
const SHOW_QWEN3 = fixture('show-qwen3.json')
const SHOW_QWEN4_EMPTY = fixture('show-qwen4-empty.json')
const SHOW_QWEN4_RUNG = fixture('show-qwen4-rung-iq2.json')
const SEARCH = fixture('search-qwen35.json')

const QWEN35_DIR = 'unsloth/Qwen3.5-4B-GGUF'
const QWEN3_DIR = 'Qwen/Qwen3-8B-GGUF'
const QWEN4_DIR = 'ISTA-DASLab/Qwen4-35B-A3B-GSQ-RCO-GGUF'

/* ── Подменный CLI ───────────────────────────────────────────────────────── */

function ok(value: unknown): MagnitudeCliCommandResult {
  return { code: 0, stdout: JSON.stringify(value), stderr: '', timedOut: false, durationMs: 1 }
}

function okText(stdout: string): MagnitudeCliCommandResult {
  return { code: 0, stdout, stderr: '', timedOut: false, durationMs: 1 }
}

function failCli(stderr: string, code = 1): MagnitudeCliCommandResult {
  return { code, stdout: '', stderr, timedOut: false, durationMs: 1 }
}

interface FakeCli {
  runner: MagnitudeCliRunner
  calls: string[][]
}

interface FakeCliOptions {
  show?: Record<string, unknown>
  search?: unknown
  hardware?: unknown
  devices?: unknown
  recommend?: unknown
  families?: unknown
  /** Для rungs-fallback: полный model ID → одиночная модель `{model}`. */
  rungShow?: (modelId: string) => unknown
  /** Перехват произвольной команды (по args.join(' ')). */
  overrides?: Record<string, () => MagnitudeCliCommandResult>
  version?: string
}

function createFakeCli(options: FakeCliOptions = {}): FakeCli {
  const calls: string[][] = []
  const show = options.show ?? { [QWEN35_DIR]: SHOW_QWEN35, [QWEN3_DIR]: SHOW_QWEN3, [QWEN4_DIR]: SHOW_QWEN4_EMPTY }
  const runner: MagnitudeCliRunner = async (_bin, args) => {
    calls.push([...args])
    const key = args.join(' ')
    const override = options.overrides?.[key]
    if (override) return override()
    if (key === '--version') return okText(`${options.version ?? '0.3.28'}\n`)
    if (key === 'hardware --json') return ok(options.hardware ?? HARDWARE)
    if (key === 'devices list --json') return ok(options.devices ?? DEVICES)
    if (key === 'models recommend --json') return ok(options.recommend ?? RECOMMEND)
    if (key === 'models families --json') return ok(options.families ?? FAMILIES)
    if (args[0] === 'models' && args[1] === 'search') return ok(options.search ?? SEARCH)
    if (args[0] === 'models' && args[1] === 'show') {
      const modelRef = args[2]
      if (show[modelRef] !== undefined) return ok(show[modelRef])
      if (options.rungShow && modelRef.startsWith('hf:')) return ok(options.rungShow(modelRef))
      return failCli(JSON.stringify({ error: { message: "Repository not found, or it's private or gated.", code: 'model_repository_not_found' } }))
    }
    return failCli(`unexpected command: ${key}`)
  }
  return { runner, calls }
}

interface AdapterHarness {
  adapter: MagnitudeCliAdapter
  fake: FakeCli
  advance: (ms: number) => void
  setClock: (ms: number) => void
}

function makeAdapter(fake: FakeCli = createFakeCli(), options: { cacheTtlMs?: number; timeoutMs?: number; showTimeoutMs?: number; start?: number } = {}): AdapterHarness {
  let clock = options.start ?? 1_700_000_000_000
  const adapter = createMagnitudeCliAdapter({
    env: { MAGNITUDE_CLI_BIN: 'C:\\fake\\Magnitude CLI\\magnitude.exe', MAGNITUDE_SERVICE_PROBE: '0' },
    runner: fake.runner,
    isFile: () => true,
    exists: () => true,
    platform: 'win32',
    now: () => new Date(clock),
    cacheTtlMs: options.cacheTtlMs ?? 1000,
    timeoutMs: options.timeoutMs ?? 5000,
    showTimeoutMs: options.showTimeoutMs ?? 5000,
  })
  return {
    adapter,
    fake,
    advance: ms => {
      clock += ms
    },
    setClock: ms => {
      clock = ms
    },
  }
}

async function startMagnitudeServer(adapter: MagnitudeCliAdapter) {
  return startRouterServer((router, config) => registerCalculatorRoutes(router, config, { magnitudeCli: adapter }), {
    MAGNITUDE_SERVICE_PROBE: '0',
    NODE_ENV: 'test',
  })
}

/* ── Разбор JSON/версий/CLI ──────────────────────────────────────────────── */

test('parseJsonDocument: BOM, предупреждения вокруг JSON, мусор', () => {
  assert.deepEqual(parseJsonDocument('\uFEFF{"a":1}'), { ok: true, value: { a: 1 } })
  assert.deepEqual(parseJsonDocument('warning: something\n{"a":{"b":2}}\ntrailing'), { ok: true, value: { a: { b: 2 } } })
  assert.deepEqual(parseJsonDocument('[1,2,3]'), { ok: true, value: [1, 2, 3] })
  const bad = parseJsonDocument('<html>not json</html>')
  assert.equal(bad.ok, false)
  assert.equal(parseJsonDocument('   ').ok, false)
})

test('parseVersionText: версия Magnitude из --version', () => {
  assert.equal(parseVersionText('0.3.28\n'), '0.3.28')
  assert.equal(parseVersionText('magnitude 0.3.28 (build 99)'), '0.3.28')
  assert.equal(parseVersionText('no version here'), null)
})

test('resolveMagnitudeCli: env → установка → PATH → не найден', () => {
  const win = 'win32'
  const envBin = { MAGNITUDE_CLI_BIN: 'D:\\tools\\magnitude.exe' }
  assert.deepEqual(resolveMagnitudeCli(envBin, win, p => p === 'D:\\tools\\magnitude.exe', () => true), {
    resolved: true,
    path: 'D:\\tools\\magnitude.exe',
    source: 'env',
  })
  assert.deepEqual(resolveMagnitudeCli(envBin, win, () => false, () => false), {
    resolved: false,
    path: 'D:\\tools\\magnitude.exe',
    source: 'env',
  })

  const localAppData = 'C:\\Users\\u\\AppData\\Local'
  const installPath = path.join(localAppData, 'Programs', 'Magnitude CLI', 'magnitude.exe')
  assert.deepEqual(
    resolveMagnitudeCli({ LOCALAPPDATA: localAppData, PATH: 'C:\\Windows' }, win, p => p === installPath, () => true),
    { resolved: true, path: installPath, source: 'install' },
  )

  const pathDir = 'C:\\tools\\mag'
  const pathBin = path.join(pathDir, 'magnitude.exe')
  assert.deepEqual(
    resolveMagnitudeCli({ LOCALAPPDATA: localAppData, PATH: `${pathDir};C:\\Windows` }, win, p => p === pathBin, () => true),
    { resolved: true, path: pathBin, source: 'path' },
  )

  assert.deepEqual(resolveMagnitudeCli({ LOCALAPPDATA: localAppData, PATH: 'C:\\Windows' }, win, () => false, () => false), {
    resolved: false,
    path: null,
    source: 'missing',
  })
})

test('buildCliInvocation: .exe напрямую, .js — через node, .cmd — через cmd.exe', () => {
  assert.deepEqual(buildCliInvocation('C:\\mag\\magnitude.exe', ['hardware', '--json'], {}, 'win32'), {
    command: 'C:\\mag\\magnitude.exe',
    argv: ['hardware', '--json'],
  })
  assert.deepEqual(buildCliInvocation('C:\\fake\\cli.mjs', ['models', 'show', 'a/b', '--json'], {}, 'win32'), {
    command: process.execPath,
    argv: ['C:\\fake\\cli.mjs', 'models', 'show', 'a/b', '--json'],
  })
  const cmd = buildCliInvocation('C:\\fake\\magnitude.cmd', ['models', 'show', 'unsloth/Qwen3.5-4B-GGUF', '--json'], { ComSpec: 'C:\\Windows\\System32\\cmd.exe' }, 'win32')
  assert.equal(cmd.command, 'C:\\Windows\\System32\\cmd.exe')
  assert.deepEqual(cmd.argv.slice(0, 4), ['/d', '/s', '/c', '"C:\\fake\\magnitude.cmd" models show unsloth/Qwen3.5-4B-GGUF --json'])
})

test('runMagnitudeCliCommand: реальный execFile через node-скрипт (тестовый CLI)', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mag-cli-test-'))
  try {
    const script = path.join(dir, 'fake-cli.mjs')
    writeFileSync(
      script,
      `const args = process.argv.slice(2)\n` +
        `if (args[0] === '--version') { process.stdout.write('0.3.28\\n'); process.exit(0) }\n` +
        `if (args[0] === 'models' && args[1] === 'show') { process.stdout.write(JSON.stringify({ inspection: { source: { _tag: 'HuggingFace', repository: 'x/y', commit: 'abc' }, displayName: 'X', license: 'mit', developer: { name: 'D' }, versions: [] }, drafters: [] })); process.exit(0) }\n` +
        `process.exit(2)\n`,
    )
    const version = await runMagnitudeCliCommand(script, ['--version'], { timeoutMs: 5000 })
    assert.equal(version.code, 0)
    assert.equal(version.timedOut, false)
    assert.equal(version.stdout.trim(), '0.3.28')
    const missing = await runMagnitudeCliCommand(path.join(dir, 'nope.exe'), ['--version'], { timeoutMs: 5000 })
    assert.ok(missing.error, 'отсутствующий файл должен вернуть ошибку запуска')
    assert.equal(missing.timedOut, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

/* ── Статус ──────────────────────────────────────────────────────────────── */

test('status: CLI есть, сервис не проверяется (probe off) → available, версия из --version, без тяжёлых команд', async () => {
  const fake = createFakeCli()
  const { adapter } = makeAdapter(fake)
  const status = await adapter.status()
  assert.equal(status.engine, 'magnitude')
  assert.equal(status.available, true)
  assert.equal(status.version, '0.3.28')
  assert.equal(status.cli.source, 'env')
  assert.equal(status.cli.path, 'C:\\fake\\Magnitude CLI\\magnitude.exe')
  assert.equal(status.service.probed, false)
  assert.equal(status.service.running, null)
  assert.deepEqual(fake.calls, [['--version']], 'status не вызывает hardware/recommend/show')
  assert.match(status.reason, /0\.3\.28/)
})

test('status: сервис /health отвечает → версия и running из health, CLI --version не вызывается', async () => {
  const fake = createFakeCli()
  const fetchCalls: string[] = []
  const fetchImpl = (async (input: RequestInfo | URL) => {
    fetchCalls.push(String(input))
    return new Response(
      JSON.stringify({ service: 'magnitude-acn', version: '0.3.28', state: { _tag: 'Ready', hardware: { backend: 'cuda', gpuName: 'NVIDIA GeForce RTX 3070 Laptop GPU' } } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }) as typeof fetch
  const adapter = createMagnitudeCliAdapter({
    env: { MAGNITUDE_CLI_BIN: 'C:\\fake\\magnitude.exe' },
    runner: fake.runner,
    fetchImpl,
    isFile: () => true,
    exists: () => true,
    platform: 'win32',
  })
  const status = await adapter.status()
  assert.equal(status.available, true)
  assert.equal(status.version, '0.3.28')
  assert.equal(status.service.running, true)
  assert.equal(status.service.version, '0.3.28')
  assert.equal(status.service.backend, 'cuda')
  assert.equal(status.service.gpuName, 'NVIDIA GeForce RTX 3070 Laptop GPU')
  assert.deepEqual(fetchCalls, ['http://127.0.0.1:10100/health'])
  assert.equal(fake.calls.length, 0, 'при рабочем /health --version не нужен')
})

test('status: сервис не отвечает → available:false с причиной, CLI всё ещё определяется', async () => {
  const fake = createFakeCli()
  const fetchImpl = (async () => {
    throw new Error('connect ECONNREFUSED 127.0.0.1:10100')
  }) as typeof fetch
  const adapter = createMagnitudeCliAdapter({
    env: { MAGNITUDE_CLI_BIN: 'C:\\fake\\magnitude.exe' },
    runner: fake.runner,
    fetchImpl,
    isFile: () => true,
    exists: () => true,
    platform: 'win32',
  })
  const status = await adapter.status()
  assert.equal(status.available, false)
  assert.equal(status.version, '0.3.28', 'версия CLI всё равно известна')
  assert.equal(status.service.running, false)
  assert.match(status.reason, /сервис Magnitude не отвечает/)
  assert.match(status.reason, /10100/)
})

test('status: CLI не найден / env указывает на несуществующий файл / --version падает', async () => {
  const missing = createMagnitudeCliAdapter({ env: {}, isFile: () => false, exists: () => false, platform: 'win32', now: () => new Date(0) })
  const missingStatus = await missing.status()
  assert.equal(missingStatus.available, false)
  assert.equal(missingStatus.cli.source, 'missing')
  assert.match(missingStatus.reason, /CLI Magnitude не найден/)

  const badEnv = createMagnitudeCliAdapter({
    env: { MAGNITUDE_CLI_BIN: 'C:\\nope\\magnitude.exe' },
    isFile: () => false,
    exists: () => false,
    platform: 'win32',
  })
  const badEnvStatus = await badEnv.status()
  assert.equal(badEnvStatus.available, false)
  assert.equal(badEnvStatus.cli.source, 'env')
  assert.match(badEnvStatus.reason, /MAGNITUDE_CLI_BIN/)

  const fake = createFakeCli()
  const broken = createMagnitudeCliAdapter({
    env: { MAGNITUDE_CLI_BIN: 'C:\\fake\\magnitude.exe', MAGNITUDE_SERVICE_PROBE: '0' },
    runner: async () => ({ code: 1, stdout: '', stderr: 'boom', timedOut: false, durationMs: 1 }),
    isFile: () => true,
    exists: () => true,
    platform: 'win32',
  })
  const brokenStatus = await broken.status()
  assert.equal(brokenStatus.available, false)
  assert.match(brokenStatus.reason, /--version/)
  void fake
})

/* ── Обзор ───────────────────────────────────────────────────────────────── */

test('overview: hardware, GPU, пресеты, 8 рекомендованных моделей, семейства; кэш', async () => {
  const fake = createFakeCli()
  const { adapter, advance } = makeAdapter(fake, { cacheTtlMs: 1000 })
  const overview = await adapter.overview()
  assert.equal(overview.engine, 'magnitude')
  assert.equal(overview.available, true)
  assert.equal(overview.version, '0.3.28')
  assert.ok(overview.hardware)
  const hw = overview.hardware
  assert.equal(hw.platform, 'Windows')
  assert.match(hw.cpu, /Ryzen 7 5800H/)
  assert.equal(hw.cpuCores, 8)
  assert.equal(hw.logicalCpus, 16)
  assert.ok(Math.abs(hw.ramGB - 15.4) < 0.1)
  const expectedDiskFreeGB = ((HARDWARE as { hardware: { modelStorage: { freeBytes: number } } }).hardware.modelStorage.freeBytes) / 1024 ** 3
  assert.ok(Math.abs(hw.diskFreeGB - expectedDiskFreeGB) < 0.01)
  assert.equal(hw.gpus.length, 1)
  assert.equal(hw.gpus[0].name, 'NVIDIA GeForce RTX 3070 Laptop GPU')
  assert.equal(hw.gpus[0].local, true)
  assert.equal(hw.gpus[0].active, true)
  assert.ok(Math.abs(hw.gpus[0].vramGB - 7.83) < 0.01)
  assert.deepEqual(hw.gpus[0].backends, ['cuda'])
  assert.match(hw.gpus[0].label, /RTX 3070 Laptop GPU · 7,8 ГБ — этот ПК/)
  assert.equal(hw.activeGpu, 'NVIDIA GeForce RTX 3070 Laptop GPU')

  const ids = overview.gpuPresets.map(item => item.id)
  assert.ok(ids.includes('local:0'))
  for (const presetId of ['preset:rtx-4060-8gb', 'preset:rtx-3060-12gb', 'preset:rtx-4070-12gb', 'preset:rtx-4080-16gb', 'preset:rtx-4090-24gb', 'preset:cpu']) {
    assert.ok(ids.includes(presetId), `нет пресета ${presetId}`)
  }
  const localPreset = overview.gpuPresets.find(item => item.id === 'local:0')
  const otherPreset = overview.gpuPresets.find(item => item.id === 'preset:rtx-4060-8gb')
  assert.equal(localPreset?.local, true)
  assert.equal(otherPreset?.local, false)
  assert.match(otherPreset?.label ?? '', /RTX 4060 · 8 ГБ — другая видеокарта/)

  assert.equal(overview.recommendedModels.length, 8)
  const qwen4 = overview.recommendedModels[0]
  assert.equal(qwen4.repo, QWEN4_DIR)
  assert.equal(qwen4.name, 'Qwen4 35B-A3B')
  assert.equal(qwen4.developer, 'Alibaba')
  assert.equal(qwen4.license, 'apache-2.0')
  assert.equal(qwen4.recommendedQuant, 'IQ2')
  assert.equal(qwen4.assessment.tag, 'Fits')
  assert.ok(qwen4.rungs.length > 0)
  assert.equal(overview.recommendedModels[7].meetsTarget, false)

  assert.equal(overview.families.length, 9)
  assert.ok(overview.supportedArchitectures.includes('qwen35'))
  assert.ok(overview.supportedArchitectures.includes('gemma4'))
  assert.equal(overview.supportedArchitectures.includes('qwen3'), false)

  // Кэш: повторный вызов не запускает CLI; после TTL — запускает.
  const callsAfterFirst = fake.calls.length
  assert.equal(callsAfterFirst, 5, 'hardware + recommend + devices + families + status(--version)')
  await adapter.overview()
  assert.equal(fake.calls.length, callsAfterFirst, 'повторный overview берётся из кэша')
  advance(1500)
  await adapter.overview()
  assert.ok(fake.calls.length > callsAfterFirst, 'после TTL кэш обновляется')
})

test('overview: ошибка CLI/таймаут → available:false без исключения', async () => {
  const fake = createFakeCli({
    overrides: {
      'hardware --json': () => ({ code: null, stdout: '', stderr: '', timedOut: true, durationMs: 10 }),
    },
  })
  const { adapter } = makeAdapter(fake)
  const overview = await adapter.overview()
  assert.equal(overview.available, false)
  assert.equal(overview.hardware, null)
  assert.match(overview.reason ?? '', /не ответил|таймаут|не удалось/i)
  assert.deepEqual(overview.recommendedModels, [])
  // Пресеты для выбора другой видеокарты остаются доступны.
  assert.ok(overview.gpuPresets.some(item => item.id === 'preset:rtx-4090-24gb'))
  assert.ok(overview.gpuPresets.every(item => item.local === false))
})

test('overview: CLI недоступен → available:false, причина из status', async () => {
  const adapter = createMagnitudeCliAdapter({
    env: { MAGNITUDE_CLI_BIN: 'C:\\nope\\magnitude.exe', MAGNITUDE_SERVICE_PROBE: '0' },
    isFile: () => false,
    exists: () => false,
    platform: 'win32',
  })
  const overview = await adapter.overview()
  assert.equal(overview.available, false)
  assert.match(overview.reason ?? '', /MAGNITUDE_CLI_BIN/)
  assert.deepEqual(overview.recommendedModels, [])
  assert.ok(overview.gpuPresets.length >= 6)
})

/* ── Модель: реальные квантования ────────────────────────────────────────── */

test('model: Qwen3.5-4B-GGUF — Fits/DoesNotFit, рекомендованный квант, скорость, размещение', async () => {
  const fake = createFakeCli()
  const { adapter } = makeAdapter(fake)
  const model = await adapter.model(QWEN35_DIR)
  assert.equal(model.engine, 'magnitude')
  assert.equal(model.available, true)
  assert.equal(model.version, '0.3.28')
  assert.equal(model.model.repo, QWEN35_DIR)
  assert.equal(model.model.name, 'Qwen3.5 4B')
  assert.equal(model.model.developer, 'Alibaba')
  assert.equal(model.model.license, 'apache-2.0')
  assert.equal(model.model.commit, 'e87f176479d0855a907a41277aca2f8ee7a09523')
  assert.equal(model.model.supported, true)
  assert.equal(model.model.referenceVariantId, null)
  assert.equal(model.recommendedVersion, 'Q8_0')
  assert.equal(model.selectedVersion, 'Q8_0')
  assert.deepEqual(
    model.versions.map(version => version.label),
    ['BF16', 'Q3_K_S', 'Q4_K_M', 'Q8_0', 'UD-Q8_K_XL'],
  )
  assert.equal(model.versions.filter(version => version.recommended).length, 1)

  const bf16 = model.versions.find(version => version.label === 'BF16')
  assert.ok(bf16)
  assert.equal(bf16.assessment.tag, 'DoesNotFit')
  assert.equal(bf16.assessment.fits, false)
  assert.equal(bf16.assessment.doesNotFit, true)
  assert.equal(bf16.assessment.shortfall?.contextLength, 32768)
  assert.equal(bf16.assessment.shortfall?.deficitBytes, 2293091652)
  assert.equal(bf16.assessment.totalRequiredBytes, 12622668775)
  assert.equal(bf16.assessment.breakdown, null)
  assert.equal(bf16.referenceQuantizationId, null)

  const q8 = model.versions.find(version => version.label === 'Q8_0')
  assert.ok(q8)
  assert.equal(q8.recommended, true)
  assert.equal(q8.assessment.tag, 'Fits')
  assert.equal(q8.assessment.servedContext, 65536)
  assert.equal(q8.assessment.profileContext, 262144)
  assert.equal(q8.assessment.totalRequiredBytes, 9779851209)
  assert.equal(q8.assessment.requiredSystemMemoryBytes, 1503623205)
  assert.deepEqual(q8.assessment.breakdown, { weightsBytes: 5199268256, contextBytes: 1810316896, overheadBytes: 2770266057 })
  assert.equal(q8.assessment.residency?.tag, 'Resident')
  assert.equal(q8.assessment.residency?.performanceTag, 'Estimated')
  assert.deepEqual(q8.assessment.residency?.samples, [
    { contextTokens: 25000, tokensPerSecond: 181.1876854734397 },
    { contextTokens: 50000, tokensPerSecond: 150.8691966857504 },
    { contextTokens: 65536, tokensPerSecond: 136.66081251595796 },
  ])
  assert.equal(q8.assessment.placement?.deviceBytes, 5818028032)
  assert.equal(q8.assessment.placement?.hostBytes, 0)
  assert.ok(q8.sizeBytes > 0)
  assert.ok(q8.downloadBytes >= q8.sizeBytes)
  assert.equal(q8.modelId, 'hf:unsloth/Qwen3.5-4B-GGUF/Qwen3.5-4B-Q8_0.gguf')
  assert.equal(q8.files[0], 'Qwen3.5-4B-Q8_0.gguf')

  assert.equal(model.drafters.length, 1)
  assert.equal(model.drafters[0].name, 'Magnitude DFlash for Qwen3.5 4B')
  assert.deepEqual(model.projector, { path: 'mmproj-F16.gguf', sizeBytes: 672423616 })
  assert.match(model.source.command, /magnitude models show unsloth\/Qwen3\.5-4B-GGUF --json/)
  assert.equal(model.source.cliVersion, '0.3.28')
  assert.ok(model.notes.some(note => /только для этого ПК/.test(note)))
})

test('model: Qwen3-8B-GGUF — Unsupported (qwen3), но есть справочный вариант dequant-reference', async () => {
  const fake = createFakeCli()
  const { adapter } = makeAdapter(fake)
  const model = await adapter.model(QWEN3_DIR)
  assert.equal(model.model.supported, false)
  assert.deepEqual(model.model.unsupportedArchitectures, ['qwen3'])
  assert.equal(model.model.referenceVariantId, 'qwen3-8b')
  assert.equal(model.recommendedVersion, null)
  assert.equal(model.selectedVersion, 'Q4_K_M')
  assert.ok(model.versions.every(version => version.assessment.tag === 'Unsupported'))
  const q4 = model.versions[0]
  assert.equal(q4.label, 'Q4_K_M')
  assert.equal(q4.assessment.unsupported, true)
  assert.deepEqual(q4.assessment.unsupportedReasons.map(reason => reason.kind), ['Architecture', 'Tokenizer'])
  assert.match(q4.assessment.unsupportedReasons[0].detail, /qwen3/)
  assert.match(q4.assessment.detail ?? '', /no registered model family recognizes architecture "qwen3"/)
  assert.equal(q4.referenceQuantizationId, 'q4_k_m')
  assert.equal(q4.referenceQuantizationApproximate, false)
  const q5 = model.versions.find(version => version.label === 'Q5_0')
  assert.ok(q5)
  assert.equal(q5.referenceQuantizationId, 'q5_k_m')
  assert.equal(q5.referenceQuantizationApproximate, true)
  assert.ok(model.notes.some(note => /не поддерживает/.test(note)))
  assert.ok(model.notes.some(note => /qwen3-8b/.test(note)))
})

test('model: рекомендованный Qwen4 — fallback на rungs, когда show по репозиторию пуст', async () => {
  const fake = createFakeCli({ rungShow: modelId => makeRungShow(modelId) })
  const { adapter } = makeAdapter(fake)
  const model = await adapter.model(QWEN4_DIR)
  assert.equal(model.model.name, 'Qwen4 35B-A3B')
  assert.equal(model.model.architecture, 'qwen4exp')
  assert.equal(model.model.params?.total, 35_000_000_000)
  assert.equal(model.model.params?.active, 3_000_000_000)
  assert.deepEqual(
    model.versions.map(version => version.label),
    ['IQ2_S', 'IQ3_XXS', 'NVFP4', 'UD-Q6_K_XL', 'UD-Q8_K_XL'],
  )
  assert.equal(model.recommendedVersion, 'IQ2_S')
  assert.equal(model.selectedVersion, 'IQ2_S')
  assert.equal(model.versions[0].recommended, true)
  assert.equal(model.versions[1].recommended, false)
  const iq2 = model.versions[0]
  assert.equal(iq2.assessment.tag, 'Fits')
  assert.equal(iq2.assessment.residency?.tag, 'Streamed')
  assert.equal(iq2.assessment.residency?.samples.length, 4)
  assert.equal(iq2.assessment.placement?.deviceBytes, 5939496896)
  assert.equal(iq2.assessment.placement?.hostBytes, 1653571584)
  assert.ok(model.notes.some(note => /rungs/.test(note)))
  // Полные ID rungs действительно запрашивались через `models show`.
  assert.ok(fake.calls.some(call => call[0] === 'models' && call[1] === 'show' && call[2].startsWith('hf:')))
})

test('model: неизвестный репозиторий → model_not_found; таймаут → cli_timeout; кэш show', async () => {
  const fake = createFakeCli()
  const { adapter } = makeAdapter(fake, { cacheTtlMs: 1000 })
  await assert.rejects(
    () => adapter.model('nobody/nothing-here'),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, 'model_not_found')
      assert.match((error as Error).message, /Repository not found/)
      return true
    },
  )

  const timeoutFake = createFakeCli({
    overrides: { [`models show ${QWEN35_DIR} --json`]: () => ({ code: null, stdout: '', stderr: '', timedOut: true, durationMs: 10 }) },
  })
  const timeoutHarness = makeAdapter(timeoutFake)
  await assert.rejects(
    () => timeoutHarness.adapter.model(QWEN35_DIR),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, 'cli_timeout')
      return true
    },
  )

  // Кэш: два вызова model → один show; после TTL → ещё один show.
  const cacheFake = createFakeCli()
  const cacheHarness = makeAdapter(cacheFake, { cacheTtlMs: 1000 })
  const first = await cacheHarness.adapter.model(QWEN35_DIR)
  await cacheHarness.adapter.model(QWEN35_DIR)
  const showCalls = () => cacheFake.calls.filter(call => call[0] === 'models' && call[1] === 'show').length
  assert.equal(showCalls(), 1)
  assert.equal(first.repo, QWEN35_DIR)
  cacheHarness.advance(1500)
  await cacheHarness.adapter.model(QWEN35_DIR)
  assert.equal(showCalls(), 2)
})

test('model: параллельные запросы объединяются (inflight), без дублирования CLI', async () => {
  const fake = createFakeCli()
  const { adapter } = makeAdapter(fake)
  const [a, b] = await Promise.all([adapter.model(QWEN35_DIR), adapter.model(QWEN35_DIR)])
  assert.equal(a.model.name, b.model.name)
  assert.equal(fake.calls.filter(call => call[0] === 'models' && call[1] === 'show').length, 1)
})

test('search: разбор результатов Hugging Face через Magnitude', async () => {
  const fake = createFakeCli()
  const { adapter } = makeAdapter(fake)
  const result = await adapter.search('qwen3.5', 3)
  assert.equal(result.engine, 'magnitude')
  assert.equal(result.available, true)
  assert.equal(result.query, 'qwen3.5')
  assert.equal(result.results.length, 3)
  const first = result.results[0]
  assert.equal(first.repo, 'unsloth/Qwen3.5-9B-GGUF')
  assert.equal(first.name, 'Qwen3.5 9B')
  assert.equal(first.developer, 'Alibaba')
  assert.equal(first.architecture, 'qwen35')
  assert.equal(first.quant, 'UD-Q5_K_XL')
  assert.equal(first.verdict, 'Fits')
  assert.equal(first.servedContext, 65536)
  assert.ok(fake.calls.some(call => call[1] === 'search' && call[2] === 'qwen3.5' && call.includes('--limit')))
})

test('безопасность CLI: вызываются только read-only команды (без pull/load/rm/stop/update)', async () => {
  const fake = createFakeCli({ rungShow: modelId => makeRungShow(modelId) })
  const { adapter } = makeAdapter(fake)
  await adapter.status()
  await adapter.overview()
  await adapter.model(QWEN35_DIR)
  await adapter.model(QWEN3_DIR)
  await adapter.model(QWEN4_DIR)
  await adapter.search('qwen3.5', 3)
  const flat = fake.calls.map(call => call.join(' '))
  const forbidden = ['pull', 'load', 'rm', 'stop', 'cancel', 'update', 'hide', 'unhide', 'drafter', 'context', 'devices set', 'serve', 'app', 'hf']
  for (const command of flat) {
    const first = command.split(' ')
    assert.ok(!forbidden.includes(first[0]), `запрещённая команда: ${command}`)
    if (first[0] === 'models') {
      assert.ok(['recommend', 'show', 'search', 'families', 'list'].includes(first[1]), `лишняя models-команда: ${command}`)
    }
    if (first[0] === 'devices') assert.equal(first[1], 'list')
  }
  assert.ok(flat.includes('hardware --json'))
  assert.ok(flat.includes('devices list --json'))
  assert.ok(flat.includes('models recommend --json'))
  assert.ok(flat.includes('models families --json'))
})

/* ── Справочная оценка для другой видеокарты ─────────────────────────────── */

test('matchReferenceVariant: Qwen3/Mixtral/Llama/Mistral/Gemma 2 → каталог; Qwen3.5/4, Gemma 4 — нет', () => {
  assert.equal(matchReferenceVariant('Qwen/Qwen3-8B-GGUF'), 'qwen3-8b')
  assert.equal(matchReferenceVariant('unsloth/Qwen3-8B-GGUF'), 'qwen3-8b')
  assert.equal(matchReferenceVariant('Qwen/Qwen3-30B-A3B-Instruct-2507-GGUF'), 'qwen3-30b-a3b')
  assert.equal(matchReferenceVariant('Qwen/Qwen3-235B-A22B-GGUF'), 'qwen3-235b-a22b')
  assert.equal(matchReferenceVariant('unsloth/Llama-3.1-8B-GGUF'), 'llama-3.1-8b')
  assert.equal(matchReferenceVariant('google/gemma-2-9b-it-GGUF'), 'gemma-2-9b')
  assert.equal(matchReferenceVariant('mistralai/Mixtral-8x7B-Instruct-v0.1-GGUF'), 'mixtral-8x7b-instruct-v0.1')
  assert.equal(matchReferenceVariant('unsloth/Qwen3.5-4B-GGUF'), null)
  assert.equal(matchReferenceVariant('unsloth/Qwen3.6-35B-A3B-MTP-GGUF'), null)
  assert.equal(matchReferenceVariant('unsloth/gemma-4-12B-it-qat-GGUF'), null)
  assert.equal(matchReferenceVariant('ISTA-DASLab/Qwen4-35B-A3B-GSQ-RCO-GGUF'), null)
  assert.equal(matchReferenceVariant('LiquidAI/LFM3-1.7B-GGUF'), null)
})

test('matchReferenceQuantization: точные и приближённые соответствия', () => {
  assert.deepEqual(matchReferenceQuantization('Q4_K_M'), { id: 'q4_k_m', approximate: false })
  assert.deepEqual(matchReferenceQuantization('Q8_0'), { id: 'q8_0', approximate: false })
  assert.deepEqual(matchReferenceQuantization('BF16'), { id: 'fp16', approximate: false })
  assert.deepEqual(matchReferenceQuantization('Q5_0'), { id: 'q5_k_m', approximate: true })
  assert.deepEqual(matchReferenceQuantization('UD-Q4_K_XL'), { id: 'q4_k_m', approximate: true })
  assert.deepEqual(matchReferenceQuantization('IQ4_NL'), { id: 'q4_k_m', approximate: true })
  assert.deepEqual(matchReferenceQuantization('UD-IQ3_XXS'), { id: 'q3_k_m', approximate: true })
  assert.deepEqual(matchReferenceQuantization('UD-IQ2_M'), { id: 'q2_k', approximate: true })
  assert.equal(matchReferenceQuantization('NVFP4'), null)
  assert.equal(matchReferenceQuantization('MXFP4_MOE'), null)
})

test('buildCatalogReferenceInput: контекст ограничен максимумом модели, CPU → VRAM 0, macOS → общая память', () => {
  const gpu = findGpuPreset('preset:rtx-4090-24gb')
  assert.ok(gpu)
  const input = buildCatalogReferenceInput({
    variantId: 'qwen3-8b',
    quantizationId: 'q4_k_m',
    contextTokens: 999_999_999,
    gpu,
    ramGB: 15.4,
    cpuCores: 16,
    diskFreeGB: 236,
    os: 'windows',
  })
  assert.ok(input)
  assert.equal(input.variantId, 'qwen3-8b')
  assert.equal(input.quantizationId, 'q4_k_m')
  assert.equal(input.contextTokens, 40960)
  assert.equal(input.hardware.vramGB, 24)
  assert.equal(input.hardware.ramGB, 15.4)
  assert.equal(input.runtime?.backend, 'llama.cpp')
  assert.equal(input.runtime?.streaming, 'auto')

  const cpu = findGpuPreset('preset:cpu')
  assert.ok(cpu)
  const cpuInput = buildCatalogReferenceInput({ variantId: 'qwen3-8b', quantizationId: 'q8_0', contextTokens: 8192, gpu: cpu, ramGB: 15.4, cpuCores: 8, diskFreeGB: 100, os: 'windows' })
  assert.equal(cpuInput?.hardware.vramGB, 0)
  assert.equal(buildCatalogReferenceInput({ variantId: 'nope', quantizationId: 'q4_k_m', contextTokens: 8192, gpu, ramGB: 16, cpuCores: 8, diskFreeGB: 100, os: 'linux' }), null)
})

async function versionsFromFixture(repo = QWEN35_DIR): Promise<MagnitudeModelResponse> {
  const fake = createFakeCli({ rungShow: modelId => makeRungShow(modelId) })
  const { adapter } = makeAdapter(fake)
  return adapter.model(repo)
}

test('estimateMagnitudeReference: Qwen3.5-4B Q8_0 на RTX 4090 24 ГБ → помещается в VRAM', async () => {
  const model = await versionsFromFixture()
  const version = model.versions.find(item => item.label === 'Q8_0')
  assert.ok(version)
  const gpu = findGpuPreset('preset:rtx-4090-24gb')
  assert.ok(gpu)
  const estimate = estimateMagnitudeReference({
    repo: model.repo,
    displayName: model.model.name,
    version,
    assessment: version.assessment,
    gpu,
    localGpuName: 'NVIDIA GeForce RTX 3070 Laptop GPU',
    localVramBytes: 8407482368,
    ramBytes: 16_535_937_024,
    diskFreeBytes: 254_053_691_392,
    now: '2026-12-19T00:00:00.000Z',
  })
  assert.equal(estimate.engine, 'dequant-reference')
  assert.equal(estimate.kind, 'magnitude-model-reference')
  assert.equal(estimate.verdict, 'fits')
  assert.equal(estimate.placement.mode, 'gpu')
  assert.equal(estimate.required.totalBytes, 9779851209)
  assert.equal(estimate.required.basis, 'magnitude-breakdown')
  assert.equal(estimate.speed.available, false)
  assert.equal(estimate.domains.length, 3)
  assert.equal(estimate.domains.find(domain => domain.id === 'vram')?.status, 'fits')
  assert.equal(estimate.domains.find(domain => domain.id === 'vram')?.requiredBytes, 9779851209)
  assert.match(estimate.summary, /dequant-reference, а не Magnitude/)
  assert.ok(estimate.assumptions.some(item => /только для этого ПК/.test(item)))
})

test('estimateMagnitudeReference: RTX 4060 8 ГБ (не меньше локальной 7,8 ГБ) → не хуже этого ПК', async () => {
  const model = await versionsFromFixture()
  const version = model.versions.find(item => item.label === 'Q8_0')
  assert.ok(version)
  const gpu = findGpuPreset('preset:rtx-4060-8gb')
  assert.ok(gpu)
  const estimate = estimateMagnitudeReference({
    repo: model.repo,
    displayName: model.model.name,
    version,
    assessment: version.assessment,
    gpu,
    localGpuName: 'NVIDIA GeForce RTX 3070 Laptop GPU',
    localVramBytes: 8407482368,
    ramBytes: 16_535_937_024,
    diskFreeBytes: 254_053_691_392,
  })
  assert.equal(estimate.verdict, 'fits')
  assert.equal(estimate.placement.mode, 'gpu')
  assert.ok(estimate.notes.some(note => /не меньше установленной/.test(note)))
})

test('estimateMagnitudeReference: Qwen4 35B (Streamed) на RTX 3060 12 ГБ → с выгрузкой в RAM; на CPU — не помещается', async () => {
  const model = await versionsFromFixture(QWEN4_DIR)
  const version = model.versions.find(item => item.label === 'IQ2_S')
  assert.ok(version)
  const gpu3060 = findGpuPreset('preset:rtx-3060-12gb')
  assert.ok(gpu3060)
  const common = {
    repo: model.repo,
    displayName: model.model.name,
    version,
    assessment: version.assessment,
    localGpuName: 'NVIDIA GeForce RTX 3070 Laptop GPU',
    localVramBytes: 8407482368,
    ramBytes: 16_535_937_024,
    diskFreeBytes: 254_053_691_392,
  }
  const on3060 = estimateMagnitudeReference({ ...common, gpu: gpu3060 })
  assert.equal(on3060.verdict, 'fits_with_offload')
  assert.equal(on3060.placement.mode, 'gpu+ram')
  assert.equal(on3060.required.basis, 'magnitude-breakdown')
  assert.equal(on3060.required.totalBytes, 15461440619)
  assert.equal(on3060.speed.available, false)

  const cpu = findGpuPreset('preset:cpu')
  assert.ok(cpu)
  const onCpu = estimateMagnitudeReference({ ...common, gpu: cpu })
  assert.equal(onCpu.verdict, 'does_not_fit')
  assert.equal(onCpu.placement.mode, 'none')
  assert.equal(onCpu.bottleneck?.resource, 'ram')
  assert.equal(onCpu.domains.find(domain => domain.id === 'vram')?.status, 'unused')
})

test('estimateMagnitudeReference: BF16 (DoesNotFit на этом ПК) — на 4090 помещается, на 4060 нет; shortfall контекста', async () => {
  const model = await versionsFromFixture()
  const version = model.versions.find(item => item.label === 'BF16')
  assert.ok(version)
  assert.equal(version.assessment.tag, 'DoesNotFit')
  const common = {
    repo: model.repo,
    displayName: model.model.name,
    version,
    assessment: version.assessment,
    localGpuName: 'NVIDIA GeForce RTX 3070 Laptop GPU',
    localVramBytes: 8407482368,
    ramBytes: 16_535_937_024,
    diskFreeBytes: 254_053_691_392,
  }
  const gpu4090 = findGpuPreset('preset:rtx-4090-24gb')
  const gpu4060 = findGpuPreset('preset:rtx-4060-8gb')
  assert.ok(gpu4090 && gpu4060)
  const on4090 = estimateMagnitudeReference({ ...common, gpu: gpu4090 })
  assert.equal(on4090.verdict, 'fits')
  assert.equal(on4090.placement.mode, 'gpu')
  assert.equal(on4090.required.basis, 'magnitude-total')
  assert.equal(on4090.required.totalBytes, 12622668775)
  assert.ok(on4090.notes.some(note => /32768/.test(note)))

  const on4060 = estimateMagnitudeReference({ ...common, gpu: gpu4060 })
  assert.equal(on4060.verdict, 'does_not_fit')
  assert.equal(on4060.bottleneck?.resource, 'vram')
  assert.match(on4060.bottleneck?.detail ?? '', /32768/)

  // CPU-режим: справочно проверяется размещение в RAM этого ПК (15,4 ГБ; нужно 12,62 + 1 ГБ системной).
  const cpu = findGpuPreset('preset:cpu')
  assert.ok(cpu)
  const onCpu = estimateMagnitudeReference({ ...common, gpu: cpu })
  assert.equal(onCpu.verdict, 'fits')
  assert.equal(onCpu.placement.mode, 'cpu')
  assert.equal(onCpu.domains.find(domain => domain.id === 'vram')?.status, 'unused')
})

test('estimateMagnitudeReference: CPU-режим для Qwen3.5 Q8_0 помещается в RAM; нехватка диска → does_not_fit', async () => {
  const model = await versionsFromFixture()
  const version = model.versions.find(item => item.label === 'Q8_0')
  assert.ok(version)
  const cpu = findGpuPreset('preset:cpu')
  const gpu4090 = findGpuPreset('preset:rtx-4090-24gb')
  assert.ok(cpu && gpu4090)
  const common = {
    repo: model.repo,
    displayName: model.model.name,
    version,
    assessment: version.assessment,
    localGpuName: 'NVIDIA GeForce RTX 3070 Laptop GPU',
    localVramBytes: 8407482368,
    ramBytes: 16_535_937_024,
    diskFreeBytes: 254_053_691_392,
  }
  const onCpu = estimateMagnitudeReference({ ...common, gpu: cpu })
  assert.equal(onCpu.verdict, 'fits')
  assert.equal(onCpu.placement.mode, 'cpu')
  assert.match(onCpu.notes.join(' '), /CPU-режим|Без видеокарты/)

  const tinyDisk = estimateMagnitudeReference({ ...common, gpu: gpu4090, diskFreeBytes: 1024 ** 3 })
  assert.equal(tinyDisk.verdict, 'does_not_fit')
  assert.equal(tinyDisk.bottleneck?.resource, 'disk')
  assert.equal(tinyDisk.domains.find(domain => domain.id === 'disk')?.status, 'short')
})

/* ── API: /api/calculator/magnitude/* ────────────────────────────────────── */

test('API: status/overview/model/search — контракт и коды ошибок', async () => {
  const fake = createFakeCli({ rungShow: modelId => makeRungShow(modelId) })
  const { adapter } = makeAdapter(fake)
  const server = await startMagnitudeServer(adapter)
  try {
    const status = await api<MagnitudeCliStatus>(server.url, '/api/calculator/magnitude/status')
    assert.equal(status.status, 200)
    assert.equal(status.body.engine, 'magnitude')
    assert.equal(status.body.available, true)
    assert.equal(status.body.version, '0.3.28')
    assert.match(status.headers.get('content-type') ?? '', /application\/json/)
    assert.equal(status.headers.get('cache-control'), 'no-store')

    const overview = await api<MagnitudeOverviewResponse>(server.url, '/api/calculator/magnitude/overview')
    assert.equal(overview.status, 200)
    assert.equal(overview.body.available, true)
    assert.equal(overview.body.hardware?.gpus.length, 1)
    assert.equal(overview.body.recommendedModels.length, 8)
    assert.ok(overview.body.gpuPresets.some(item => item.id === 'preset:rtx-4090-24gb'))

    const model = await api<MagnitudeModelResponse>(server.url, `/api/calculator/magnitude/model?repo=${encodeURIComponent(QWEN35_DIR)}`)
    assert.equal(model.status, 200)
    assert.equal(model.body.repo, QWEN35_DIR)
    assert.equal(model.body.versions.length, 5)
    assert.equal(model.body.recommendedVersion, 'Q8_0')

    const unsupported = await api<MagnitudeModelResponse>(server.url, `/api/calculator/magnitude/model?repo=${encodeURIComponent(QWEN3_DIR)}`)
    assert.equal(unsupported.status, 200)
    assert.equal(unsupported.body.model.supported, false)
    assert.equal(unsupported.body.model.referenceVariantId, 'qwen3-8b')
    assert.ok(unsupported.body.versions.every(version => version.assessment.tag === 'Unsupported'))

    const missingRepo = await api<{ error: { code: string } }>(server.url, '/api/calculator/magnitude/model?repo=nobody%2Fnothing')
    assert.equal(missingRepo.status, 404)
    assert.equal(missingRepo.body.error.code, 'magnitude_model_not_found')

    const invalidRepo = await api<{ error: { code: string } }>(server.url, '/api/calculator/magnitude/model?repo=not-a-repo')
    assert.equal(invalidRepo.status, 400)
    assert.equal(invalidRepo.body.error.code, 'invalid_repo')

    const noRepo = await api<{ error: { code: string } }>(server.url, '/api/calculator/magnitude/model')
    assert.equal(noRepo.status, 400)

    const search = await api<MagnitudeSearchResponse>(server.url, '/api/calculator/magnitude/search?q=qwen3.5&limit=3')
    assert.equal(search.status, 200)
    assert.equal(search.body.available, true)
    assert.equal(search.body.results.length, 3)
    assert.equal(search.body.results[0].repo, 'unsloth/Qwen3.5-9B-GGUF')

    const badSearch = await api<{ error: { code: string } }>(server.url, '/api/calculator/magnitude/search?q=%3Cscript%3E')
    assert.equal(badSearch.status, 400)
    assert.equal(badSearch.body.error.code, 'invalid_query')
  } finally {
    await server.close()
  }
})

test('API: POST assess для локальной видеокарты → mode:magnitude, реальные данные Magnitude', async () => {
  const fake = createFakeCli({ rungShow: modelId => makeRungShow(modelId) })
  const { adapter } = makeAdapter(fake)
  const server = await startMagnitudeServer(adapter)
  try {
    const response = await api<MagnitudeAssessMagnitude>(server.url, '/api/calculator/magnitude/assess', {
      body: { repo: QWEN35_DIR, version: 'Q8_0', gpu: 'local:0' },
    })
    assert.equal(response.status, 200)
    const body = response.body
    assert.equal(body.mode, 'magnitude')
    assert.equal(body.engine, 'magnitude')
    assert.equal(body.isMagnitude, true)
    assert.equal(body.version, '0.3.28')
    assert.equal(body.repo, QWEN35_DIR)
    assert.equal(body.versionInfo.label, 'Q8_0')
    assert.equal(body.verdict, 'fits')
    assert.equal(body.verdictLabel, 'Помещается')
    assert.equal(body.assessed.tag, 'Fits')
    assert.equal(body.assessed.servedContext, 65536)
    assert.equal(body.assessed.totalRequiredBytes, 9779851209)
    assert.equal(body.assessed.breakdown?.weightsBytes, 5199268256)
    assert.equal(body.assessed.residency?.tag, 'Resident')
    assert.equal(body.speed.available, true)
    assert.equal(body.speed.samples.length, 3)
    assert.equal(body.speed.samples[0].contextTokens, 25000)
    assert.match(body.speed.note, /не замер генерации/)
    assert.equal(body.speed.tag, 'Estimated')
    assert.equal(body.gpu.id, 'local:0')
    assert.equal(body.gpu.local, true)
    assert.deepEqual(body.localGpu, { name: 'NVIDIA GeForce RTX 3070 Laptop GPU', vramGB: 7.830078125 })
    assert.match(body.recommendation, /Q8_0/)
    assert.match(body.source.command, /magnitude models show/)
    assert.equal(body.source.cliVersion, '0.3.28')
    assert.ok(body.notes.some(note => /только для этого ПК/.test(note)))
    assert.ok(body.notes.some(note => /не замер генерации/.test(note)))
    assert.equal(body.model.developer, 'Alibaba')
    assert.equal(body.model.license, 'apache-2.0')
  } finally {
    await server.close()
  }
})

test('API: POST assess без version/gpu → рекомендованный квант и активная видеокарта', async () => {
  const fake = createFakeCli({ rungShow: modelId => makeRungShow(modelId) })
  const { adapter } = makeAdapter(fake)
  const server = await startMagnitudeServer(adapter)
  try {
    const response = await api<MagnitudeAssessMagnitude>(server.url, '/api/calculator/magnitude/assess', { body: { repo: QWEN35_DIR } })
    assert.equal(response.status, 200)
    assert.equal(response.body.mode, 'magnitude')
    assert.equal(response.body.versionInfo.label, 'Q8_0')
    assert.equal(response.body.versionInfo.recommended, true)
    assert.equal(response.body.gpu.id, 'local:0')
  } finally {
    await server.close()
  }
})

test('API: POST assess для Qwen3 (локально) → mode:magnitude, verdict unsupported, есть рекомендация справочного расчёта', async () => {
  const fake = createFakeCli()
  const { adapter } = makeAdapter(fake)
  const server = await startMagnitudeServer(adapter)
  try {
    const response = await api<MagnitudeAssessMagnitude>(server.url, '/api/calculator/magnitude/assess', {
      body: { repo: QWEN3_DIR, version: 'Q8_0', gpu: 'local' },
    })
    assert.equal(response.status, 200)
    assert.equal(response.body.mode, 'magnitude')
    assert.equal(response.body.isMagnitude, true)
    assert.equal(response.body.verdict, 'unsupported')
    assert.equal(response.body.verdictLabel, 'Не поддерживается')
    assert.equal(response.body.assessed.tag, 'Unsupported')
    assert.equal(response.body.assessed.unsupportedReasons[0].kind, 'Architecture')
    assert.equal(response.body.speed.available, false)
    assert.match(response.body.recommendation, /не поддерживает/)
    assert.match(response.body.recommendation, /справочная оценка/i)
    assert.ok(response.body.notes.some(note => /не поддерживает/.test(note)))
  } finally {
    await server.close()
  }
})

test('API: POST assess для другой видеокарты (Qwen3-8B, RTX 4080 16 ГБ) → mode:reference + существующий dequant-reference', async () => {
  const fake = createFakeCli()
  const { adapter } = makeAdapter(fake)
  const server = await startMagnitudeServer(adapter)
  try {
    const response = await api<MagnitudeAssessReference>(server.url, '/api/calculator/magnitude/assess', {
      body: { repo: QWEN3_DIR, version: 'Q4_K_M', gpu: 'preset:rtx-4080-16gb' },
    })
    assert.equal(response.status, 200)
    const body = response.body
    assert.equal(body.mode, 'reference')
    assert.equal(body.engine, 'dequant-reference')
    assert.equal(body.isMagnitude, false)
    assert.equal(body.note, MAGNITUDE_REFERENCE_NOTE)
    assert.match(body.note, /Magnitude считает только для этого ПК/)
    assert.equal(body.gpu.id, 'preset:rtx-4080-16gb')
    assert.equal(body.gpu.local, false)
    assert.equal(body.reference.kind, 'catalog')
    if (body.reference.kind !== 'catalog') return
    assert.equal(body.reference.variantId, 'qwen3-8b')
    assert.equal(body.reference.quantizationId, 'q4_k_m')
    assert.equal(body.reference.quantizationApproximate, false)
    assert.equal(body.reference.contextTokens, 40960)
    const result = body.reference.result
    assert.equal(result.engine, 'dequant-reference')
    assert.equal(result.isMagnitude, false)
    assert.equal(result.magnitudeUsed, false)
    assert.equal(result.verdict, 'fits')
    assert.equal(result.model?.variantId, 'qwen3-8b')
    assert.equal(result.model?.quantization.id, 'q4_k_m')
    assert.equal(result.speed.available, false)
    assert.equal(result.memory?.domains.find(domain => domain.id === 'vram')?.capacityBytes, 16 * 1024 ** 3)
    assert.ok(body.notes.some(note => /dequant-reference/.test(note)))
    assert.ok(body.notes.some(note => /не поддерживает/.test(note)))
  } finally {
    await server.close()
  }
})

test('API: POST assess для другой видеокарты (Qwen3.5-4B, RTX 4090 24 ГБ) → generic справочная оценка, не Magnitude', async () => {
  const fake = createFakeCli()
  const { adapter } = makeAdapter(fake)
  const server = await startMagnitudeServer(adapter)
  try {
    const response = await api<MagnitudeAssessReference>(server.url, '/api/calculator/magnitude/assess', {
      body: { repo: QWEN35_DIR, version: 'Q8_0', gpu: 'preset:rtx-4090-24gb' },
    })
    assert.equal(response.status, 200)
    const body = response.body
    assert.equal(body.mode, 'reference')
    assert.equal(body.engine, 'dequant-reference')
    assert.equal(body.isMagnitude, false)
    assert.equal(body.note, MAGNITUDE_REFERENCE_NOTE)
    assert.equal(body.localGpu?.name, 'NVIDIA GeForce RTX 3070 Laptop GPU')
    assert.equal(body.reference.kind, 'generic')
    if (body.reference.kind !== 'generic') return
    const estimate = body.reference.estimate
    assert.equal(estimate.engine, 'dequant-reference')
    assert.equal(estimate.kind, 'magnitude-model-reference')
    assert.equal(estimate.verdict, 'fits')
    assert.equal(estimate.placement.mode, 'gpu')
    assert.equal(estimate.gpu.id, 'preset:rtx-4090-24gb')
    assert.equal(estimate.speed.available, false)
    assert.equal(estimate.required.totalBytes, 9779851209)
    assert.equal(estimate.local.vramGB, 7.830078125)
    assert.ok(body.notes.some(note => /RTX 4090/.test(note)))
    assert.ok(estimate.assumptions.some(item => /не пересчитывается движком Magnitude/.test(item)))
  } finally {
    await server.close()
  }
})

test('API: POST assess для другой видеокарты (Qwen4 35B, RTX 3060 12 ГБ; CPU) → fallback rungs + reference', async () => {
  const fake = createFakeCli({ rungShow: modelId => makeRungShow(modelId) })
  const { adapter } = makeAdapter(fake)
  const server = await startMagnitudeServer(adapter)
  try {
    const gpuResponse = await api<MagnitudeAssessReference>(server.url, '/api/calculator/magnitude/assess', {
      body: { repo: QWEN4_DIR, gpu: 'preset:rtx-3060-12gb' },
    })
    assert.equal(gpuResponse.status, 200)
    const gpuBody = gpuResponse.body
    assert.equal(gpuBody.mode, 'reference')
    assert.equal(gpuBody.versionInfo.label, 'IQ2_S')
    assert.equal(gpuBody.reference.kind, 'generic')
    if (gpuBody.reference.kind === 'generic') {
      assert.equal(gpuBody.reference.estimate.verdict, 'fits_with_offload')
      assert.equal(gpuBody.reference.estimate.placement.mode, 'gpu+ram')
      assert.equal(gpuBody.reference.estimate.required.totalBytes, 15461440619)
    }

    const cpuResponse = await api<MagnitudeAssessReference>(server.url, '/api/calculator/magnitude/assess', {
      body: { repo: QWEN4_DIR, gpu: 'preset:cpu' },
    })
    assert.equal(cpuResponse.status, 200)
    assert.equal(cpuResponse.body.reference.kind, 'generic')
    if (cpuResponse.body.reference.kind === 'generic') {
      assert.equal(cpuResponse.body.reference.estimate.verdict, 'does_not_fit')
      assert.equal(cpuResponse.body.reference.estimate.bottleneck?.resource, 'ram')
    }
  } finally {
    await server.close()
  }
})

test('API: POST assess для другой видеокарты и Qwen3.5 BF16 → консервативно не помещается на 4060, помещается на 4090', async () => {
  const fake = createFakeCli()
  const { adapter } = makeAdapter(fake)
  const server = await startMagnitudeServer(adapter)
  try {
    const on4060 = await api<MagnitudeAssessReference>(server.url, '/api/calculator/magnitude/assess', {
      body: { repo: QWEN35_DIR, version: 'BF16', gpu: 'preset:rtx-4060-8gb' },
    })
    assert.equal(on4060.status, 200)
    assert.equal(on4060.body.reference.kind, 'generic')
    if (on4060.body.reference.kind === 'generic') {
      assert.equal(on4060.body.reference.estimate.verdict, 'does_not_fit')
      assert.equal(on4060.body.reference.estimate.bottleneck?.resource, 'vram')
    }
    const on4090 = await api<MagnitudeAssessReference>(server.url, '/api/calculator/magnitude/assess', {
      body: { repo: QWEN35_DIR, version: 'BF16', gpu: 'preset:rtx-4090-24gb' },
    })
    assert.equal(on4090.status, 200)
    if (on4090.body.reference.kind === 'generic') {
      assert.equal(on4090.body.reference.estimate.verdict, 'fits')
    }
  } finally {
    await server.close()
  }
})

test('API: ошибки assess — неизвестная версия/видеокарта, неверное тело, отсутствующий repo', async () => {
  const fake = createFakeCli()
  const { adapter } = makeAdapter(fake)
  const server = await startMagnitudeServer(adapter)
  try {
    const badVersion = await api<{ error: { code: string; allowed?: string[] } }>(server.url, '/api/calculator/magnitude/assess', {
      body: { repo: QWEN35_DIR, version: 'NOPE', gpu: 'local:0' },
    })
    assert.equal(badVersion.status, 400)
    assert.equal(badVersion.body.error.code, 'unknown_magnitude_version')
    assert.ok(badVersion.body.error.allowed?.includes('Q8_0'))

    const badGpu = await api<{ error: { code: string } }>(server.url, '/api/calculator/magnitude/assess', {
      body: { repo: QWEN35_DIR, gpu: 'preset:gtx-1080' },
    })
    assert.equal(badGpu.status, 400)
    assert.equal(badGpu.body.error.code, 'unknown_gpu')

    const badLocalGpu = await api<{ error: { code: string } }>(server.url, '/api/calculator/magnitude/assess', {
      body: { repo: QWEN35_DIR, gpu: 'local:7' },
    })
    assert.equal(badLocalGpu.status, 400)
    assert.equal(badLocalGpu.body.error.code, 'unknown_gpu')

    const badBody = await api<{ error: { code: string } }>(server.url, '/api/calculator/magnitude/assess', { body: ['not', 'object'] })
    assert.equal(badBody.status, 400)
    assert.equal(badBody.body.error.code, 'invalid_body')

    const badRepo = await api<{ error: { code: string } }>(server.url, '/api/calculator/magnitude/assess', { body: { repo: 'x' } })
    assert.equal(badRepo.status, 400)
    assert.equal(badRepo.body.error.code, 'invalid_repo')

    const notFound = await api<{ error: { code: string } }>(server.url, '/api/calculator/magnitude/assess', { body: { repo: 'nobody/nothing' } })
    assert.equal(notFound.status, 404)
    assert.equal(notFound.body.error.code, 'magnitude_model_not_found')
  } finally {
    await server.close()
  }
})

test('API: Magnitude недоступен → overview 200 available:false, model/assess 503; старые эндпоинты работают', async () => {
  const unavailable = createMagnitudeCliAdapter({
    env: { MAGNITUDE_CLI_BIN: 'C:\\nope\\magnitude.exe', MAGNITUDE_SERVICE_PROBE: '0' },
    isFile: () => false,
    exists: () => false,
    platform: 'win32',
  })
  const server = await startMagnitudeServer(unavailable)
  try {
    const overview = await api<MagnitudeOverviewResponse>(server.url, '/api/calculator/magnitude/overview')
    assert.equal(overview.status, 200)
    assert.equal(overview.body.available, false)
    assert.match(overview.body.reason ?? '', /MAGNITUDE_CLI_BIN/)
    assert.ok(overview.body.gpuPresets.some(item => item.id === 'preset:rtx-4060-8gb'))

    const status = await api<MagnitudeCliStatus>(server.url, '/api/calculator/magnitude/status')
    assert.equal(status.status, 200)
    assert.equal(status.body.available, false)
    assert.match(status.body.reason, /MAGNITUDE_CLI_BIN/)

    const model = await api<{ error: { code: string } }>(server.url, `/api/calculator/magnitude/model?repo=${encodeURIComponent(QWEN35_DIR)}`)
    assert.equal(model.status, 503)
    assert.equal(model.body.error.code, 'magnitude_unavailable')

    const assess = await api<{ error: { code: string } }>(server.url, '/api/calculator/magnitude/assess', { body: { repo: QWEN35_DIR } })
    assert.equal(assess.status, 503)
    assert.equal(assess.body.error.code, 'magnitude_unavailable')

    // Старые эндпоинты не зависят от нового Magnitude CLI.
    const variants = await api<{ engine: string; catalog: { variants: unknown[] }; magnitude: { available: boolean; commit: string } }>(server.url, '/api/calculator/variants')
    assert.equal(variants.status, 200)
    assert.equal(variants.body.engine, 'dequant-reference')
    assert.equal(variants.body.catalog.variants.length, 10)
    assert.equal(variants.body.magnitude.available, false)
    assert.equal(variants.body.magnitude.commit, MAGNITUDE_COMMIT)

    const oldAssess = await api<{ engine: string; isMagnitude: boolean; verdict: string }>(server.url, '/api/calculator/assess', {
      body: {
        variantId: 'qwen3-8b',
        quantizationId: 'q4_k_m',
        contextTokens: 8192,
        hardware: { os: 'windows', vramGB: 12, ramGB: 32, cpuCores: 8, storageType: 'nvme', freeDiskGB: 200 },
        runtime: { backend: 'llama.cpp', streaming: 'auto' },
      },
    })
    assert.equal(oldAssess.status, 200)
    assert.equal(oldAssess.body.engine, 'dequant-reference')
    assert.equal(oldAssess.body.isMagnitude, false)
    assert.equal(oldAssess.body.verdict, 'fits')
  } finally {
    await server.close()
  }
})

test('API: старые /variants и /assess не вызывают новый Magnitude CLI и сохраняют контракт', async () => {
  const fake = createFakeCli()
  const { adapter } = makeAdapter(fake)
  const server = await startMagnitudeServer(adapter)
  try {
    const variants = await api<{ engine: string; engineLabel: string; magnitude: { available: boolean; commit: string; license: string }; notes: string[] }>(
      server.url,
      '/api/calculator/variants',
    )
    assert.equal(variants.status, 200)
    assert.equal(variants.body.engine, 'dequant-reference')
    assert.match(variants.body.engineLabel, /dequant-reference/)
    assert.equal(variants.body.magnitude.available, false)
    assert.equal(variants.body.magnitude.commit, MAGNITUDE_COMMIT)
    assert.equal(variants.body.magnitude.license, 'Apache-2.0')
    assert.ok(Array.isArray(variants.body.notes))

    const assess = await api<{ engine: string; isMagnitude: boolean; magnitudeUsed: boolean; verdict: string; speed: { available: boolean }; magnitude: { available: boolean } }>(
      server.url,
      '/api/calculator/assess',
      {
        body: {
          variantId: 'qwen3-8b',
          quantizationId: 'q4_k_m',
          contextTokens: 8192,
          hardware: { os: 'windows', vramGB: 8, ramGB: 32, cpuCores: 8, storageType: 'nvme', freeDiskGB: 200 },
          runtime: { backend: 'llama.cpp', streaming: 'auto' },
        },
      },
    )
    assert.equal(assess.status, 200)
    assert.equal(assess.body.engine, 'dequant-reference')
    assert.equal(assess.body.isMagnitude, false)
    assert.equal(assess.body.magnitudeUsed, false)
    assert.equal(assess.body.speed.available, false)
    assert.equal(assess.body.magnitude.available, false)
    assert.equal(fake.calls.length, 0, 'старые эндпоинты не должны трогать новый CLI Magnitude')
  } finally {
    await server.close()
  }
})

test('API: реальный execFile через временный test-CLI (node-скрипт) — status/overview/model/assess', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mag-cli-api-'))
  try {
    const script = path.join(dir, 'fake-cli.mjs')
    writeFileSync(
      script,
      [
        "const args = process.argv.slice(2)",
        "const out = value => { process.stdout.write(JSON.stringify(value)); process.exit(0) }",
        "if (args[0] === '--version') { process.stdout.write('0.3.28\\n'); process.exit(0) }",
        "if (args[0] === 'hardware') out(" + JSON.stringify(HARDWARE) + ")",
        "if (args[0] === 'devices') out(" + JSON.stringify(DEVICES) + ")",
        "if (args[0] === 'models' && args[1] === 'recommend') out(" + JSON.stringify(RECOMMEND) + ")",
        "if (args[0] === 'models' && args[1] === 'families') out(" + JSON.stringify(FAMILIES) + ")",
        "if (args[0] === 'models' && args[1] === 'show') out(" + JSON.stringify(SHOW_QWEN35) + ")",
        "process.exit(2)",
      ].join('\n'),
    )
    const adapter = createMagnitudeCliAdapter({
      env: { MAGNITUDE_CLI_BIN: script, MAGNITUDE_SERVICE_PROBE: '0' },
      platform: 'win32',
      cacheTtlMs: 500,
    })
    const status = await adapter.status()
    assert.equal(status.available, true, 'status через реальный execFile')
    assert.equal(status.version, '0.3.28')
    assert.equal(status.cli.path, script)
    const model = await adapter.model(QWEN35_DIR)
    assert.equal(model.versions.length, 5)
    const server = await startMagnitudeServer(adapter)
    try {
      const assess = await api<MagnitudeAssessMagnitude>(server.url, '/api/calculator/magnitude/assess', {
        body: { repo: QWEN35_DIR, version: 'Q8_0', gpu: 'local:0' },
      })
      assert.equal(assess.status, 200)
      assert.equal(assess.body.mode, 'magnitude')
      assert.equal(assess.body.verdict, 'fits')
    } finally {
      await server.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('реальный таймаут execFile: зависший models show ограничен showTimeoutMs', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mag-cli-hang-'))
  try {
    const script = path.join(dir, 'hang-cli.mjs')
    writeFileSync(
      script,
      `const args = process.argv.slice(2)\n` +
        `if (args[0] === '--version') { process.stdout.write('0.3.28\\n'); process.exit(0) }\n` +
        `setTimeout(() => { process.stdout.write('{}'); process.exit(0) }, 15000)\n`,
    )
    const adapter = createMagnitudeCliAdapter({
      env: { MAGNITUDE_CLI_BIN: script, MAGNITUDE_SERVICE_PROBE: '0', MAGNITUDE_SHOW_TIMEOUT_MS: '300', MAGNITUDE_CLI_TIMEOUT_MS: '300' },
      platform: 'win32',
      cacheTtlMs: 500,
    })
    const startedAt = Date.now()
    await assert.rejects(
      () => adapter.model(QWEN35_DIR),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, 'cli_timeout')
        return true
      },
    )
    assert.ok(Date.now() - startedAt < 5000, 'таймаут должен сработать быстро')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

/* ── Smoke на реальном Magnitude (пропускается, если CLI/сервиса нет) ────── */

test('smoke: реальный Magnitude CLI — models show unsloth/Qwen3.5-4B-GGUF', async t => {
  const resolved = resolveMagnitudeCli(process.env)
  if (!resolved.resolved) {
    t.skip('Magnitude CLI не установлен в этой среде')
    return
  }
  const adapter = createMagnitudeCliAdapter({ env: process.env, timeoutMs: 60_000, showTimeoutMs: 60_000 })
  const status = await adapter.status()
  if (!status.available) {
    t.skip(`Magnitude CLI/сервис недоступен: ${status.reason}`)
    return
  }
  assert.equal(status.available, true)
  assert.equal(typeof status.version, 'string')
  const model = await adapter.model('unsloth/Qwen3.5-4B-GGUF')
  assert.equal(model.engine, 'magnitude')
  assert.equal(model.model.name, 'Qwen3.5 4B')
  assert.ok(model.versions.length >= 1, 'должны быть реальные квантования')
  const recommended = model.versions.find(version => version.label === model.recommendedVersion)
  assert.ok(recommended, `рекомендованный квант ${String(model.recommendedVersion)} должен быть в списке`)
  assert.equal(recommended.recommended, true)
  assert.ok(['Fits', 'DoesNotFit', 'Unsupported'].includes(recommended.assessment.tag))
  assert.match(model.source.command, /magnitude models show unsloth\/Qwen3\.5-4B-GGUF --json/)
  assert.equal(model.source.cliVersion, status.version)
})

/* ── Вспомогательное: одиночная модель rung из фикстуры ──────────────────── */

function makeRungShow(modelId: string): unknown {
  const clone = JSON.parse(JSON.stringify(SHOW_QWEN4_RUNG)) as {
    model: { modelId: string; explore: { quant: { name?: string; path?: string } } }
  }
  const labels: Array<[RegExp, string]> = [
    [/IQ2_S/, 'IQ2_S'],
    [/IQ3_XXS/, 'IQ3_XXS'],
    [/NVFP4/, 'NVFP4'],
    [/UD-Q6_K_XL/, 'UD-Q6_K_XL'],
    [/UD-Q8_K_XL/, 'UD-Q8_K_XL'],
  ]
  const label = labels.find(([pattern]) => pattern.test(modelId))?.[1] ?? 'IQ2_S'
  clone.model.modelId = modelId
  clone.model.explore.quant.name = label
  clone.model.explore.quant.path = `Qwen4-35B-A3B-${label}-00001-of-00002.gguf`
  return clone
}
