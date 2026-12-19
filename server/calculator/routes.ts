/**
 * API локального калькулятора dequantLabs.
 *
 * Старый справочный контур (не изменён):
 *   GET  /api/calculator/variants — справочный каталог (реальные данные HF)
 *                                   + статус адаптера magnitude-assess.
 *   POST /api/calculator/assess   — оценка dequant-reference по вводу
 *                                   (engine всегда 'dequant-reference').
 *
 * «Настоящий» калькулятор Magnitude 0.3.28 (локальный CLI, только этот ПК):
 *   GET  /api/calculator/magnitude/status   — доступность CLI/сервиса, версия.
 *   GET  /api/calculator/magnitude/overview — hardware, GPU, рекомендованные
 *                                             модели, поддерживаемые семейства.
 *   GET  /api/calculator/magnitude/model    — реальные оценки всех квантований
 *                                             (`models show --json`).
 *   GET  /api/calculator/magnitude/search   — поиск поддерживаемых GGUF.
 *   POST /api/calculator/magnitude/assess   — оценка выбранной версии:
 *       локальная видеокарта → mode:'magnitude' (реальный Magnitude для этого ПК);
 *       другая видеокарта    → mode:'reference' (справочная оценка
 *                              dequant-reference, не Magnitude).
 *
 * Регистрируется через registerCalculatorRoutes(router, config). Подключение
 * к server/app.ts и маршрут страницы /calculator делает lead.
 */

import { HttpError, sendJson, type Router } from '../lib/router.ts'
import type { ServerConfig } from '../config.ts'
import { calculatorCatalog } from '../../src/lib/calculator/catalog.ts'
import { assessNormalized, validateCalculatorInput } from '../../src/lib/calculator/estimate.ts'
import { formatBytes, formatContext, formatGiBNumber } from '../../src/lib/calculator/format.ts'
import {
  MAGNITUDE_BUILD_NOTE,
  MAGNITUDE_COMMIT,
  MAGNITUDE_LICENSE,
  MAGNITUDE_REPOSITORY,
  MAGNITUDE_SOURCE_NOTES,
  MAGNITUDE_TOOLCHAIN,
  MAGNITUDE_USAGE,
} from '../../src/lib/calculator/magnitudeInfo.ts'
import {
  MAGNITUDE_GPU_PRESETS,
  MAGNITUDE_REFERENCE_NOTE,
  MAGNITUDE_SPEED_NOTE,
  assessmentVerdict,
  findGpuPreset,
  isLocalGpuId,
  platformToOs,
  verdictLabelFor,
  type MagnitudeAssessMagnitude,
  type MagnitudeAssessReference,
  type MagnitudeGpuOption,
  type MagnitudeModelResponse,
  type MagnitudeOverviewResponse,
  type MagnitudeReferencePayload,
  type MagnitudeVersion,
} from '../../src/lib/calculator/magnitudeTypes.ts'
import {
  buildCatalogReferenceInput,
  estimateMagnitudeReference,
  matchReferenceQuantization,
  matchReferenceVariant,
} from '../../src/lib/calculator/magnitudeReference.ts'
import { DEQUANT_REFERENCE_LABEL } from '../../src/lib/calculator/types.ts'
import type { CalculatorVariantsResponse, MagnitudeStatus } from '../../src/lib/calculator/types.ts'
import { createConfiguredMagnitudeAdapter } from './magnitude.ts'
import { MagnitudeCliError, createConfiguredMagnitudeCli, type MagnitudeCliAdapter } from './magnitude-local.ts'

const MAGNITUDE_STATUS_TTL_MS = 15_000

const VARIANT_RESPONSE_NOTES: string[] = [
  'Каталог собран из реальных config.json и API Hugging Face; дата проверки — 2026-12-18, источники и ревизии указаны у каждого варианта.',
  'Данные Magnitude в каталоге не используются: это справочник архитектур для оценки dequant-reference.',
  'Размеры квантованных весов — оценка; скорость не выводится без измерений.',
]

const REPO_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/
const VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/
const SEARCH_PATTERN = /^[\p{L}\p{N} ._+\-/]{2,80}$/u

export interface CalculatorRouteDeps {
  /** Для тестов: подменный CLI-адаптер Magnitude (DI). */
  magnitudeCli?: MagnitudeCliAdapter
}

function unexpectedMagnitudeStatus(config: ServerConfig, error: unknown): MagnitudeStatus {
  const message = error instanceof Error ? error.message : String(error)
  return {
    engine: 'magnitude',
    available: false,
    status: 'unavailable',
    commit: config.calculator.magnitudeCommit || MAGNITUDE_COMMIT,
    license: config.calculator.magnitudeLicense || MAGNITUDE_LICENSE,
    repository: MAGNITUDE_REPOSITORY,
    binary: { configured: Boolean(config.calculator.magnitudeBin), path: config.calculator.magnitudeBin || null, exists: false, probeAttempted: false, probed: false },
    build: { toolchain: MAGNITUDE_TOOLCHAIN, cargoFound: false, rustcFound: false, note: MAGNITUDE_BUILD_NOTE },
    reason: `Magnitude недоступен: проверка адаптера завершилась ошибкой (${message}). Показанная оценка — dequant-reference, не Magnitude.`,
    checks: [{ id: 'probe', ok: false, detail: `ошибка проверки: ${message}` }],
    invocation: { usage: MAGNITUDE_USAGE, note: 'Проверка бинарника не выполнялась из-за ошибки адаптера.' },
    readyForAssess: false,
    missingForAssess: ['MAGNITUDE_ASSESS_BIN (рабочий бинарник magnitude-assess)'],
    checkedAt: new Date().toISOString(),
    notes: MAGNITUDE_SOURCE_NOTES,
  }
}

/* ── Валидация входа Magnitude ───────────────────────────────────────────── */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeRepoInput(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim().replace(/^hf:/i, '').replace(/\/+$/, '').replace(/\.git$/i, '')
  return REPO_PATTERN.test(trimmed) ? trimmed : null
}

function mapCliError(error: unknown): HttpError {
  if (error instanceof HttpError) return error
  if (error instanceof MagnitudeCliError) {
    const details = { ...error.details, reason: error.message }
    switch (error.code) {
      case 'model_not_found':
        return new HttpError(404, 'magnitude_model_not_found', `Magnitude не нашёл модель: ${error.message}`, details)
      case 'invalid_reference':
        return new HttpError(400, 'magnitude_invalid_reference', error.message, details)
      case 'cli_unavailable':
        return new HttpError(503, 'magnitude_unavailable', error.message, details)
      case 'cli_timeout':
        return new HttpError(504, 'magnitude_timeout', error.message, details)
      case 'cli_bad_json':
        return new HttpError(502, 'magnitude_bad_output', error.message, details)
      case 'cli_failed':
        return new HttpError(502, 'magnitude_cli_failed', error.message, details)
    }
  }
  return new HttpError(500, 'magnitude_error', error instanceof Error ? error.message : String(error), { reason: String(error) })
}

interface GpuSelection {
  kind: 'local' | 'reference'
  gpu: MagnitudeGpuOption
}

function syntheticLocalGpu(): MagnitudeGpuOption {
  return {
    id: 'local:0',
    label: 'Этот ПК (видеокарта не обнаружена) — этот ПК',
    name: 'Этот ПК',
    vramGB: 0,
    vramBytes: 0,
    backends: [],
    kind: 'local',
    local: true,
    active: true,
    note: 'Magnitude не обнаружил видеокарту; оценка всё равно относится к этому ПК.',
  }
}

function allowedGpuIds(overview: MagnitudeOverviewResponse): string[] {
  return [...(overview.hardware?.gpus ?? []).map(gpu => gpu.id), ...MAGNITUDE_GPU_PRESETS.map(preset => preset.id)]
}

function resolveGpuSelection(raw: unknown, overview: MagnitudeOverviewResponse): GpuSelection {
  if (raw !== undefined && raw !== null && typeof raw !== 'string') {
    throw new HttpError(400, 'invalid_gpu', 'Поле gpu должно быть строкой — id видеокарты из overview.', { field: 'gpu' })
  }
  const localGpus = overview.hardware?.gpus ?? []
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text || text === 'local' || text === 'this-pc' || text === 'this-machine') {
    const gpu = localGpus.find(item => item.active) ?? localGpus[0] ?? syntheticLocalGpu()
    return { kind: 'local', gpu }
  }
  if (text === 'preset:cpu') {
    const cpu = findGpuPreset(text)
    if (cpu) return { kind: 'reference', gpu: cpu }
  }
  if (isLocalGpuId(text)) {
    const found = localGpus.find(item => item.id === text)
    if (found) return { kind: 'local', gpu: found }
    if (localGpus.length === 0) return { kind: 'local', gpu: syntheticLocalGpu() }
    throw new HttpError(400, 'unknown_gpu', `Видеокарта «${text}» не найдена на этом ПК.`, { field: 'gpu', allowed: allowedGpuIds(overview) })
  }
  const preset = overview.gpuPresets.find(item => item.id === text && item.local === false) ?? findGpuPreset(text)
  if (preset) return { kind: 'reference', gpu: preset }
  throw new HttpError(400, 'unknown_gpu', `Неизвестная видеокарта «${text}».`, { field: 'gpu', allowed: allowedGpuIds(overview) })
}

function localGpuSummary(overview: MagnitudeOverviewResponse): { name: string; vramGB: number } | null {
  const gpu = overview.hardware?.gpus.find(item => item.active) ?? overview.hardware?.gpus[0]
  return gpu ? { name: gpu.name, vramGB: gpu.vramGB } : null
}

function selectVersion(versions: MagnitudeVersion[], label: string | null, recommendedLabel: string | null): MagnitudeVersion | null {
  if (label) return versions.find(version => version.label.toLowerCase() === label.toLowerCase()) ?? null
  if (recommendedLabel) {
    const recommended = versions.find(version => version.label === recommendedLabel)
    if (recommended) return recommended
  }
  return versions.find(version => version.recommended) ?? versions.find(version => version.assessment.fits) ?? versions[0] ?? null
}

function versionInfo(version: MagnitudeVersion): MagnitudeAssessMagnitude['versionInfo'] {
  return {
    label: version.label,
    modelId: version.modelId,
    files: version.files,
    sizeBytes: version.sizeBytes,
    downloadBytes: version.downloadBytes,
    recommended: version.recommended,
  }
}

function describeRecommendation(model: MagnitudeModelResponse, version: MagnitudeVersion): string {
  const assessment = version.assessment
  const recommendedLabel = model.recommendedVersion
  if (assessment.unsupported) {
    const arch = model.model.unsupportedArchitectures[0] ?? assessment.unsupportedReasons.find(reason => reason.kind === 'Architecture')?.detail
    return `Magnitude 0.3.28 не поддерживает эту модель${arch ? ` (${arch})` : ''}: вердикт «Не поддерживается». Для неё остаётся справочная оценка dequant-reference во вкладке «Справочный расчёт».`
  }
  const parts: string[] = []
  if (recommendedLabel && recommendedLabel !== version.label) {
    const recommended = model.versions.find(item => item.label === recommendedLabel)
    parts.push(`Magnitude рекомендует для этого ПК квант ${recommendedLabel}${recommended?.assessment.fits ? ' (помещается)' : ''}; выбран ${version.label}.`)
  } else if (recommendedLabel) {
    parts.push(`Magnitude рекомендует для этого ПК квант ${recommendedLabel}.`)
  }
  if (assessment.doesNotFit) {
    const context = assessment.shortfall?.contextLength
    parts.push(
      `Версия ${version.label} не помещается${context ? ` при профильном контексте; минимальный контекст для запуска — ${formatContext(context)}` : ''}.`,
    )
  } else if (assessment.fits) {
    if (assessment.residency?.tag === 'Streamed') {
      parts.push('Резидентность Streamed: часть экспертов/слоёв размещается вне VRAM (потоковая выгрузка) — это учтено в оценке Magnitude.')
    }
    if (assessment.placement) {
      parts.push(
        `Размещение: в VRAM ${formatBytes(assessment.placement.deviceBytes)}, в RAM ${formatBytes(assessment.placement.hostBytes)}, на диске ${formatBytes(assessment.placement.diskBytes)}.`,
      )
    }
  }
  return parts.join(' ') || 'Оценка Magnitude для этого ПК.'
}

function localNotes(model: MagnitudeModelResponse, version: MagnitudeVersion): string[] {
  const assessment = version.assessment
  const notes: string[] = [
    `Magnitude считает только для этого ПК: оценка получена из \`magnitude models show ${model.repo} --json\` (CLI ${model.version}).`,
    'Скорость — оценка Magnitude по измерениям на этом ПК, не замер генерации; реальная скорость зависит от драйвера, фоновой нагрузки и настроек.',
  ]
  if (assessment.profileContext !== null && assessment.servedContext !== null && assessment.servedContext < assessment.profileContext) {
    notes.push(
      `Профильный контекст модели — ${formatContext(assessment.profileContext)}; Magnitude обслуживает ${formatContext(assessment.servedContext)} на этом ПК.`,
    )
  }
  if (assessment.shortfall?.contextLength !== null && assessment.shortfall?.contextLength !== undefined) {
    notes.push(`При профильном контексте не хватает памяти; минимальный контекст для запуска на этом ПК — ${formatContext(assessment.shortfall.contextLength)}.`)
  }
  if (assessment.unsupported) {
    notes.push('Magnitude 0.3.28 не поддерживает эту архитектуру/токенизатор. Справочная оценка dequant-reference — во вкладке «Справочный расчёт».')
  }
  if (assessment.residency?.tag === 'Streamed') {
    notes.push('Резидентность Streamed: часть экспертов/слоёв размещается вне VRAM; смотрите блок «Размещение».')
  }
  return notes
}

export function registerCalculatorRoutes(router: Router, config: ServerConfig, deps: CalculatorRouteDeps = {}): void {
  const adapter = createConfiguredMagnitudeAdapter(config)
  const magnitudeCli = deps.magnitudeCli ?? createConfiguredMagnitudeCli(process.env)
  let cachedStatus: { at: number; value: MagnitudeStatus } | null = null
  let inflight: Promise<MagnitudeStatus> | null = null

  async function magnitudeStatus(): Promise<MagnitudeStatus> {
    const now = Date.now()
    if (cachedStatus && now - cachedStatus.at < MAGNITUDE_STATUS_TTL_MS) return cachedStatus.value
    if (!inflight) {
      inflight = adapter
        .probe()
        .catch(error => unexpectedMagnitudeStatus(config, error))
        .then(value => {
          cachedStatus = { at: Date.now(), value }
          return value
        })
        .finally(() => {
          inflight = null
        })
    }
    return inflight
  }

  /* ── Старый справочный контур (без изменений контракта) ───────────────── */

  router.get('/api/calculator/variants', async ctx => {
    const magnitude = await magnitudeStatus()
    const body: CalculatorVariantsResponse = {
      engine: 'dequant-reference',
      engineLabel: DEQUANT_REFERENCE_LABEL,
      catalog: calculatorCatalog,
      magnitude,
      notes: VARIANT_RESPONSE_NOTES,
    }
    sendJson(ctx, 200, body)
  })

  router.post('/api/calculator/assess', async ctx => {
    const validation = validateCalculatorInput(ctx.body)
    if (!validation.ok) {
      throw new HttpError(validation.status, validation.code, validation.message, validation.details)
    }
    const magnitude = await magnitudeStatus()
    const result = assessNormalized(validation.value, { magnitude })
    sendJson(ctx, 200, result)
  })

  /* ── Magnitude 0.3.28: статус, обзор, модель, поиск ───────────────────── */

  router.get('/api/calculator/magnitude/status', async ctx => {
    sendJson(ctx, 200, await magnitudeCli.status())
  })

  router.get('/api/calculator/magnitude/overview', async ctx => {
    sendJson(ctx, 200, await magnitudeCli.overview())
  })

  router.get('/api/calculator/magnitude/model', async ctx => {
    const repo = normalizeRepoInput(ctx.query.get('repo'))
    if (!repo) {
      throw new HttpError(400, 'invalid_repo', 'Укажите репозиторий в формате owner/repo, например repo=unsloth%2FQwen3.5-4B-GGUF.', { field: 'repo' })
    }
    try {
      const response = await magnitudeCli.model(repo)
      sendJson(ctx, 200, response)
    } catch (error) {
      throw mapCliError(error)
    }
  })

  router.get('/api/calculator/magnitude/search', async ctx => {
    const rawQuery = (ctx.query.get('q') ?? '').trim()
    if (!SEARCH_PATTERN.test(rawQuery)) {
      throw new HttpError(400, 'invalid_query', 'Поисковый запрос — от 2 до 80 символов: буквы, цифры, пробел, . _ + - /.', { field: 'q' })
    }
    const rawLimit = Number(ctx.query.get('limit') ?? '6')
    const limit = Number.isFinite(rawLimit) ? Math.min(10, Math.max(1, Math.floor(rawLimit))) : 6
    try {
      sendJson(ctx, 200, await magnitudeCli.search(rawQuery, limit))
    } catch (error) {
      throw mapCliError(error)
    }
  })

  /* ── Magnitude 0.3.28: assess (magnitude | reference) ─────────────────── */

  router.post('/api/calculator/magnitude/assess', async ctx => {
    if (!isRecord(ctx.body)) {
      throw new HttpError(400, 'invalid_body', 'Тело запроса должно быть JSON-объектом { repo, version?, gpu? }.')
    }
    const body = ctx.body
    const repo = normalizeRepoInput(body.repo)
    if (!repo) {
      throw new HttpError(400, 'invalid_repo', 'Укажите репозиторий в формате owner/repo, например unsloth/Qwen3.5-4B-GGUF.', { field: 'repo' })
    }
    const rawVersion = body.version
    if (rawVersion !== undefined && rawVersion !== null && typeof rawVersion !== 'string') {
      throw new HttpError(400, 'invalid_version', 'Поле version должно быть строкой — меткой квантования (например, Q4_K_M).', { field: 'version' })
    }
    const versionLabel = typeof rawVersion === 'string' && rawVersion.trim() ? rawVersion.trim() : null
    if (versionLabel !== null && !VERSION_PATTERN.test(versionLabel)) {
      throw new HttpError(400, 'invalid_version', `Некорректная метка квантования «${versionLabel}».`, { field: 'version' })
    }

    let overview: MagnitudeOverviewResponse
    try {
      overview = await magnitudeCli.overview()
    } catch (error) {
      throw mapCliError(error)
    }
    if (!overview.available || !overview.hardware) {
      throw new HttpError(503, 'magnitude_unavailable', overview.reason ?? 'Magnitude недоступен на этом сервере.', {
        reason: overview.reason ?? 'Magnitude недоступен на этом сервере.',
      })
    }
    const selection = resolveGpuSelection(body.gpu, overview)

    let model: MagnitudeModelResponse
    try {
      model = await magnitudeCli.model(repo)
    } catch (error) {
      throw mapCliError(error)
    }
    if (model.versions.length === 0) {
      throw new HttpError(422, 'magnitude_no_versions', `Magnitude не вернул квантований для ${repo}; выберите другой репозиторий.`, { repo })
    }

    const selected = selectVersion(model.versions, versionLabel, model.recommendedVersion)
    if (!selected) {
      throw new HttpError(400, 'unknown_magnitude_version', `У модели ${repo} нет версии «${versionLabel ?? '—'}».`, {
        field: 'version',
        allowed: model.versions.map(version => version.label),
      })
    }
    const checkedAt = new Date().toISOString()
    const localGpu = localGpuSummary(overview)

    if (selection.kind === 'local') {
      const assessment = selected.assessment
      const verdict = assessmentVerdict(assessment.tag)
      const speedSamples = assessment.residency?.samples ?? []
      const response: MagnitudeAssessMagnitude = {
        mode: 'magnitude',
        engine: 'magnitude',
        isMagnitude: true,
        version: model.version,
        repo: model.repo,
        model: model.model,
        versionInfo: versionInfo(selected),
        assessed: assessment,
        verdict,
        verdictLabel: verdictLabelFor(verdict),
        recommendation: describeRecommendation(model, selected),
        speed: {
          available: speedSamples.length > 0,
          tag: assessment.residency?.performanceTag ?? null,
          samples: speedSamples,
          floorSamples: assessment.residency?.floorSamples ?? [],
          note:
            speedSamples.length > 0
              ? MAGNITUDE_SPEED_NOTE
              : 'Magnitude не вернул оценку скорости для этой версии (например, модель не поддерживается или не помещается).',
        },
        gpu: selection.gpu,
        localGpu,
        source: model.source,
        notes: localNotes(model, selected),
        checkedAt,
      }
      sendJson(ctx, 200, response)
      return
    }

    /* ── Другая видеокарта: только справочная оценка dequant-reference ──── */
    const gpu = selection.gpu
    const localGpus = overview.hardware.gpus
    const localActive = localGpus.find(item => item.active) ?? localGpus[0] ?? null
    const localVramBytes = localActive?.vramBytes ?? null
    const referenceNotes: string[] = [
      MAGNITUDE_REFERENCE_NOTE,
      `Выбрана видеокарта «${gpu.label}» — это не этот ПК; Magnitude 0.3.28 для неё не считает.`,
      'Потребность в памяти — из реальных данных Magnitude для этого ПК; проверка ёмкости выбранной видеокарты — справочная (dequant-reference). Скорость для другой видеокарты не оценивается.',
    ]
    let reference: MagnitudeReferencePayload

    const variantId = model.model.referenceVariantId
    if (variantId && selected.referenceQuantizationId) {
      const contextTokens = selected.assessment.servedContext ?? selected.assessment.profileContext ?? 0
      const input = buildCatalogReferenceInput({
        variantId,
        quantizationId: selected.referenceQuantizationId,
        contextTokens,
        gpu,
        ramGB: overview.hardware.ramGB,
        cpuCores: overview.hardware.logicalCpus ?? overview.hardware.cpuCores,
        diskFreeGB: overview.hardware.diskFreeGB,
        os: platformToOs(overview.hardware.platform),
      })
      if (input) {
        const magnitude = await magnitudeStatus()
        const result = assessNormalized(input, { magnitude })
        reference = {
          kind: 'catalog',
          variantId,
          quantizationId: input.quantizationId as string,
          quantizationApproximate: selected.referenceQuantizationApproximate,
          contextTokens: input.contextTokens as number,
          result,
        }
        referenceNotes.push(
          `Использован существующий справочный движок dequant-reference: модель ${variantId}, квантование ${input.quantizationId}${selected.referenceQuantizationApproximate ? ` (для ${selected.label} в справочном каталоге нет точного квантования — взято ближайшее)` : ''}, контекст ${formatContext(input.contextTokens as number)}.`,
        )
        if (selected.assessment.unsupported) {
          referenceNotes.push(
            `Magnitude 0.3.28 не поддерживает эту модель${model.model.unsupportedArchitectures[0] ? ` (${model.model.unsupportedArchitectures[0]})` : ''}; для неё доступна только справочная оценка.`,
          )
        }
      } else {
        reference = {
          kind: 'unavailable',
          reason: 'Не удалось собрать вход справочного движка для этой модели/квантования.',
          hintVariantId: variantId,
          hintQuantizationId: selected.referenceQuantizationId,
        }
      }
    } else if (selected.assessment.tag === 'Unsupported' || selected.assessment.tag === 'Unknown') {
      const mapped = matchReferenceQuantization(selected.label)
      const hintVariant = matchReferenceVariant(model.repo)
      reference = {
        kind: 'unavailable',
        reason: `Magnitude 0.3.28 не поддерживает ${model.model.name} (${selected.label})${model.model.unsupportedArchitectures[0] ? `: архитектура ${model.model.unsupportedArchitectures[0]}` : ''}. Для выбранной видеокарты справочная оценка по этой модели недоступна: её нет в справочном каталоге dequant-reference. Откройте вкладку «Справочный расчёт» и выберите модель из каталога.`,
        hintVariantId: hintVariant,
        hintQuantizationId: mapped?.id ?? null,
      }
    } else {
      const estimate = estimateMagnitudeReference({
        repo: model.repo,
        displayName: model.model.name,
        version: selected,
        assessment: selected.assessment,
        gpu,
        localGpuName: localActive?.name ?? null,
        localVramBytes,
        ramBytes: overview.hardware.ramBytes,
        diskFreeBytes: overview.hardware.diskFreeBytes,
        now: checkedAt,
      })
      reference = { kind: 'generic', estimate }
      referenceNotes.push(
        `Потребность модели ≈ ${formatBytes(estimate.required.totalBytes)}; RAM этого ПК ${formatGiBNumber(overview.hardware.ramGB, 1)} ГБ, свободно на диске ${formatGiBNumber(overview.hardware.diskFreeGB, 1)} ГБ.`,
      )
      if (selected.assessment.tag === 'DoesNotFit') {
        const context = selected.assessment.shortfall?.contextLength
        referenceNotes.push(
          `На этом ПК Magnitude не помещает ${selected.label} при профильном контексте${context ? `; минимальный контекст для запуска — ${formatContext(context)}` : ''}. Справочная оценка для другой видеокарты консервативна.`,
        )
      }
    }

    const response: MagnitudeAssessReference = {
      mode: 'reference',
      engine: 'dequant-reference',
      isMagnitude: false,
      note: MAGNITUDE_REFERENCE_NOTE,
      repo: model.repo,
      model: model.model,
      versionInfo: versionInfo(selected),
      gpu,
      localGpu,
      reference,
      source: {
        engine: 'dequant-reference',
        description: 'Справочная оценка dequant-reference для выбранной видеокарты; не Magnitude. Magnitude считает только для этого ПК.',
      },
      notes: referenceNotes,
      checkedAt,
    }
    sendJson(ctx, 200, response)
  })
}
