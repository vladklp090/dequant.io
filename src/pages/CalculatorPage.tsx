import { useEffect, useRef, useState, type FormEvent } from 'react'
import { AlertTriangle, ArrowRight, Info, RefreshCw, Sparkles } from 'lucide-react'
import { Link } from 'react-router'
import { CalculatorResultView } from '../components/Calculator/CalculatorResult.tsx'
import { MagnitudeCard } from '../components/Calculator/MagnitudeCard.tsx'
import { PageIntro } from '../components/PageIntro'
import {
  ASSUMPTIONS,
  assessLocally,
  calculatorCatalog,
  clientMagnitudeStatus,
  compatibleQuantizations,
  defaultQuantizationFor,
  formatBytes,
  formatContext,
  formatParams,
  getBackend,
  getOperatingSystem,
  getQuantization,
  getStorageType,
  getStreamingMode,
  getVariant,
  kvCacheBytes,
  weightsBytesFor,
} from '../lib/calculator/index.ts'
import type {
  BackendId,
  CalculatorInput,
  CalculatorResult,
  CalculatorVariantsResponse,
  MagnitudeStatus,
  OperatingSystem,
  StorageType,
  StreamingMode,
} from '../lib/calculator/types.ts'
import './CalculatorPage.css'

/* ── Состояние формы ─────────────────────────────────────────────────────── */

interface FormState {
  variantId: string
  quantizationId: string
  contextTokens: string
  os: OperatingSystem
  vramGB: string
  ramGB: string
  cpuCores: string
  storageType: StorageType
  freeDiskGB: string
  backend: BackendId
  streaming: StreamingMode
}

const DEFAULT_FORM: FormState = {
  variantId: 'qwen3-8b',
  quantizationId: 'q4_k_m',
  contextTokens: '8192',
  os: 'windows',
  vramGB: '12',
  ramGB: '32',
  cpuCores: '8',
  storageType: 'nvme',
  freeDiskGB: '200',
  backend: 'llama.cpp',
  streaming: 'auto',
}

const DENSE_VARIANTS = calculatorCatalog.variants.filter(variant => variant.architecture === 'dense')
const MOE_VARIANTS = calculatorCatalog.variants.filter(variant => variant.architecture === 'moe')

function parseOptionalNumber(value: string): number | null {
  const trimmed = value.trim().replace(',', '.')
  if (!trimmed) return null
  return Number(trimmed)
}

function buildInputFromForm(state: FormState): { input: CalculatorInput | null; error: string | null } {
  const fields: Array<{ label: string; raw: string; key: 'context' | 'vram' | 'ram' | 'cpu' | 'disk' }> = [
    { label: 'Контекст', raw: state.contextTokens, key: 'context' },
    { label: 'Видеопамять (VRAM)', raw: state.vramGB, key: 'vram' },
    { label: 'Оперативная память (RAM)', raw: state.ramGB, key: 'ram' },
    { label: 'Ядра CPU', raw: state.cpuCores, key: 'cpu' },
    { label: 'Свободное место на накопителе', raw: state.freeDiskGB, key: 'disk' },
  ]
  const parsed: Record<string, number | null> = {}
  for (const field of fields) {
    const value = parseOptionalNumber(field.raw)
    if (value !== null && Number.isNaN(value)) {
      return { input: null, error: `Поле «${field.label}» должно содержать число. Пустое поле допустимо — тогда расчёт покажет, каких данных не хватает.` }
    }
    parsed[field.key] = value
  }
  const isMac = state.os === 'macos'
  return {
    input: {
      variantId: state.variantId,
      quantizationId: state.quantizationId,
      contextTokens: parsed.context,
      hardware: {
        os: state.os,
        vramGB: isMac ? null : parsed.vram,
        ramGB: parsed.ram,
        cpuCores: parsed.cpu,
        storageType: state.storageType,
        freeDiskGB: parsed.disk,
      },
      runtime: { backend: state.backend, streaming: state.streaming },
    },
    error: null,
  }
}

/* ── Запрос к API с fallback на локальный расчёт ─────────────────────────── */

class CalculatorRequestError extends Error {}

interface RequestOutcome {
  result: CalculatorResult
  source: 'server' | 'client'
  notice: string | null
}

function isCalculatorResult(value: unknown): value is CalculatorResult {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return record.engine === 'dequant-reference' && typeof record.verdict === 'string' && Boolean(record.magnitude) && Boolean(record.speed)
}

async function requestAssessment(input: CalculatorInput, fallbackMagnitude: MagnitudeStatus): Promise<RequestOutcome> {
  let response: Response | null = null
  let networkFailed = false
  let timedOut = false
  const controller = new AbortController()
  const timer = window.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, 9000)
  try {
    response = await fetch('/api/calculator/assess', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(input),
      signal: controller.signal,
    })
  } catch {
    networkFailed = true
  } finally {
    window.clearTimeout(timer)
  }

  if (response && response.ok) {
    try {
      const data: unknown = await response.json()
      if (isCalculatorResult(data)) return { result: data, source: 'server', notice: null }
    } catch {
      // Ответ не JSON — уходим в локальный fallback.
    }
  }

  if (response && (response.status === 400 || response.status === 422)) {
    let message = `Сервер отклонил запрос (код ${response.status}).`
    try {
      const data = (await response.json()) as { error?: { message?: string } }
      if (data?.error?.message) message = data.error.message
    } catch {
      // Оставляем общее сообщение.
    }
    throw new CalculatorRequestError(message)
  }

  const reason = networkFailed
    ? timedOut
      ? 'сервер не ответил вовремя'
      : 'сервер недоступен'
    : response && response.ok
      ? 'сервер вернул неожиданный ответ'
      : response
        ? `сервер вернул код ${response.status}`
        : 'сервер недоступен'
  const localResult = assessLocally(input, { magnitude: fallbackMagnitude })
  return {
    result: localResult,
    source: 'client',
    notice: `Сервер не подключён (${reason}): расчёт выполнен локально в браузере. Статус Magnitude в этом случае не проверялся и показан как недоступный.`,
  }
}

/* ── Страница ────────────────────────────────────────────────────────────── */

export default function CalculatorPage() {
  const [form, setForm] = useState<FormState>(DEFAULT_FORM)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [result, setResult] = useState<CalculatorResult | null>(null)
  const [calcSource, setCalcSource] = useState<'server' | 'client' | null>(null)
  const [serverState, setServerState] = useState<'checking' | 'connected' | 'offline'>('checking')
  const [serverMagnitude, setServerMagnitude] = useState<MagnitudeStatus>(() => clientMagnitudeStatus())
  const resultRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    fetch('/api/calculator/variants', { headers: { Accept: 'application/json' }, signal: controller.signal })
      .then(async response => (response.ok ? ((await response.json()) as unknown) : null))
      .then((data: unknown) => {
        if (cancelled) return
        const payload = data as Partial<CalculatorVariantsResponse> | null
        if (payload && payload.engine === 'dequant-reference' && payload.magnitude && payload.catalog) {
          setServerState('connected')
          setServerMagnitude(payload.magnitude)
        } else {
          setServerState('offline')
          setServerMagnitude(clientMagnitudeStatus())
        }
      })
      .catch(() => {
        if (cancelled) return
        setServerState('offline')
        setServerMagnitude(clientMagnitudeStatus())
      })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [])

  const variant = getVariant(form.variantId) ?? calculatorCatalog.variants[0]
  const backend = getBackend(form.backend) ?? calculatorCatalog.backends[0]
  const quantizations = compatibleQuantizations(backend)
  const quantization = getQuantization(form.quantizationId) ?? quantizations[0]
  const osInfo = getOperatingSystem(form.os) ?? calculatorCatalog.operatingSystems[0]
  const storageInfo = getStorageType(form.storageType) ?? calculatorCatalog.storageTypes[0]
  const streamingInfo = getStreamingMode(form.streaming) ?? calculatorCatalog.streamingModes[0]
  const isMac = osInfo.unifiedMemory
  const contextNumber = parseOptionalNumber(form.contextTokens)
  const contextValid = contextNumber !== null && Number.isInteger(contextNumber) && contextNumber > 0
  const kvPreview = contextValid && contextNumber !== null ? kvCacheBytes(variant, contextNumber) : null
  const contextForRange = contextValid && contextNumber !== null ? Math.min(variant.context.maxTokens, Math.max(512, contextNumber)) : 512
  const mmapPreview = backend.mmap && storageInfo.mmapFriendly
  const offloadPreview = backend.partialOffload && !isMac
  const backendOsOk = backend.os.includes(osInfo.id)

  function updateField<K extends keyof FormState>(key: K, value: FormState[K]): void {
    setForm(previous => ({ ...previous, [key]: value }))
  }

  function handleVariantChange(nextId: string): void {
    const nextVariant = getVariant(nextId)
    setForm(previous => {
      const next: FormState = { ...previous, variantId: nextId }
      if (nextVariant) {
        const parsed = parseOptionalNumber(previous.contextTokens)
        if (parsed !== null && Number.isFinite(parsed) && parsed > nextVariant.context.maxTokens) {
          next.contextTokens = String(nextVariant.context.maxTokens)
        }
      }
      return next
    })
  }

  function handleBackendChange(nextId: BackendId): void {
    const nextBackend = getBackend(nextId)
    if (!nextBackend) return
    setForm(previous => {
      const next: FormState = { ...previous, backend: nextId }
      if (!compatibleQuantizations(nextBackend).some(item => item.id === previous.quantizationId)) {
        next.quantizationId = defaultQuantizationFor(nextBackend).id
      }
      return next
    })
  }

  function handleReset(): void {
    setForm(DEFAULT_FORM)
    setResult(null)
    setCalcSource(null)
    setError(null)
    setNotice(null)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const built = buildInputFromForm(form)
    if (built.error || !built.input) {
      setError(built.error ?? 'Проверьте поля формы.')
      return
    }
    setError(null)
    setNotice(null)
    setLoading(true)
    setResult(null)
    setCalcSource(null)
    try {
      const outcome = await requestAssessment(built.input, clientMagnitudeStatus())
      setResult(outcome.result)
      setCalcSource(outcome.source)
      setNotice(outcome.notice)
      setServerState(outcome.source === 'server' ? 'connected' : 'offline')
      window.requestAnimationFrame(() => {
        if (window.matchMedia('(max-width: 1100px)').matches) {
          const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
          resultRef.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
        }
      })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Не удалось выполнить расчёт. Проверьте поля и попробуйте ещё раз.')
    } finally {
      setLoading(false)
    }
  }

  const serverChip =
    serverState === 'connected' ? 'API подключён' : serverState === 'checking' ? 'Проверяем API…' : 'API недоступен — расчёт локальный'

  return (
    <>
      <PageIntro
        eyebrow="Локальный калькулятор"
        title="Поместится ли модель на ваш компьютер"
        description="Проверьте, хватит ли видеопамяти, оперативной памяти и места на накопителе для выбранной модели и квантования. Это справочная оценка dequant-reference, а не Magnitude; скорость без измерений не выводится."
        aside={
          <Link className="primary-link" to="/learn/local">
            Локальный запуск: с чего начать <ArrowRight size={18} />
          </Link>
        }
      />

      <div className="calculator-page">
        <div className="calc-layout">
        <section className="calc-form-panel" aria-labelledby="calc-form-title">
          <div className="calc-panel-head">
            <div>
              <p className="kicker">Параметры</p>
              <h2 id="calc-form-title">Ваша конфигурация</h2>
            </div>
            <span className={`calc-server-chip calc-server-chip--${serverState}`}>
              <i aria-hidden="true" />
              {serverChip}
            </span>
          </div>

          <form className="calc-form" onSubmit={handleSubmit} noValidate aria-busy={loading}>
            <fieldset className="calc-fieldset">
              <legend>Модель</legend>
              <div className="calc-field">
                <label htmlFor="calc-variant">Модель и точный вариант</label>
                <select id="calc-variant" value={form.variantId} onChange={event => handleVariantChange(event.target.value)}>
                  <optgroup label="Плотные (dense)">
                    {DENSE_VARIANTS.map(item => (
                      <option key={item.id} value={item.id}>
                        {item.name} — {formatParams(item.params.total)} параметров
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="MoE (смесь экспертов)">
                    {MOE_VARIANTS.map(item => (
                      <option key={item.id} value={item.id}>
                        {item.name} — {formatParams(item.params.total)} параметров, активны {formatParams(item.params.active)}
                      </option>
                    ))}
                  </optgroup>
                </select>
                <p className="calc-hint">
                  {variant.repo} ·{' '}
                  {variant.architecture === 'moe'
                    ? `MoE: ${variant.experts?.count ?? '?'} экспертов, активны ${variant.experts?.topK ?? '?'}; активная часть ≈ ${formatParams(variant.params.active)} из ${formatParams(variant.params.total)} параметров`
                    : `Dense: ${formatParams(variant.params.total)} параметров`}{' '}
                  · контекст до {formatContext(variant.context.maxTokens)} · {variant.license.name}
                </p>
              </div>

              <div className="calc-field">
                <label htmlFor="calc-quant">Квантование</label>
                <select id="calc-quant" value={quantization.id} onChange={event => updateField('quantizationId', event.target.value)}>
                  {quantizations.map(item => (
                    <option key={item.id} value={item.id}>
                      {item.label} — ≈ {formatBytes(weightsBytesFor(variant, item))}
                    </option>
                  ))}
                </select>
                <p className="calc-hint">
                  {quantization.note} Для этой модели веса ≈ {formatBytes(weightsBytesFor(variant, quantization))}.
                </p>
              </div>

              <div className="calc-field">
                <label htmlFor="calc-context">Контекст, токенов</label>
                <div className="calc-context-row">
                  <input
                    id="calc-context"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={variant.context.maxTokens}
                    step={1}
                    value={form.contextTokens}
                    onChange={event => updateField('contextTokens', event.target.value)}
                    aria-describedby="calc-context-hint"
                  />
                  <input
                    type="range"
                    min={512}
                    max={variant.context.maxTokens}
                    step={512}
                    value={contextForRange}
                    onChange={event => updateField('contextTokens', event.target.value)}
                    aria-label="Контекст, ползунок"
                  />
                </div>
                <p id="calc-context-hint" className="calc-hint">
                  Максимум модели — {formatContext(variant.context.maxTokens)}.{' '}
                  {kvPreview !== null
                    ? `KV-кэш (FP16) при этом контексте ≈ ${formatBytes(kvPreview)}.`
                    : 'KV-кэш не рассчитан: укажите целое число токенов больше нуля.'}
                </p>
              </div>
            </fieldset>

            <fieldset className="calc-fieldset">
              <legend>Оборудование</legend>
              <div className="calc-fields-grid">
                <div className="calc-field calc-field--wide">
                  <label htmlFor="calc-os">Операционная система</label>
                  <select id="calc-os" value={form.os} onChange={event => updateField('os', event.target.value as OperatingSystem)}>
                    {calculatorCatalog.operatingSystems.map(item => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  <p className="calc-hint">{osInfo.description}</p>
                </div>

                <div className="calc-field">
                  <label htmlFor="calc-vram">Видеопамять (VRAM), ГБ</label>
                  <input
                    id="calc-vram"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step={0.5}
                    value={isMac ? '' : form.vramGB}
                    placeholder={isMac ? 'не используется' : '12'}
                    disabled={isMac}
                    onChange={event => updateField('vramGB', event.target.value)}
                    aria-describedby="calc-vram-hint"
                  />
                  <p id="calc-vram-hint" className="calc-hint">
                    {isMac
                      ? 'На macOS с единой памятью отдельной VRAM нет: учитывается общий объём RAM.'
                      : '0 — если видеокарты нет (только CPU). Пустое поле — «Недостаточно данных».'}
                  </p>
                </div>

                <div className="calc-field">
                  <label htmlFor="calc-ram">Оперативная память (RAM), ГБ</label>
                  <input
                    id="calc-ram"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step={1}
                    value={form.ramGB}
                    placeholder="32"
                    onChange={event => updateField('ramGB', event.target.value)}
                    aria-describedby="calc-ram-hint"
                  />
                  <p id="calc-ram-hint" className="calc-hint">
                    {isMac ? 'Общий объём единой памяти Mac.' : 'Сколько RAM доступно системе.'}
                  </p>
                </div>

                <div className="calc-field">
                  <label htmlFor="calc-cpu">Ядра CPU</label>
                  <input
                    id="calc-cpu"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    step={1}
                    value={form.cpuCores}
                    placeholder="8"
                    onChange={event => updateField('cpuCores', event.target.value)}
                    aria-describedby="calc-cpu-hint"
                  />
                  <p id="calc-cpu-hint" className="calc-hint">
                    На оценку памяти не влияет; скорость по ядрам не оценивается.
                  </p>
                </div>

                <div className="calc-field">
                  <label htmlFor="calc-storage">Тип накопителя</label>
                  <select id="calc-storage" value={form.storageType} onChange={event => updateField('storageType', event.target.value as StorageType)}>
                    {calculatorCatalog.storageTypes.map(item => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  <p className="calc-hint">{storageInfo.description}</p>
                </div>

                <div className="calc-field">
                  <label htmlFor="calc-disk">Свободное место, ГБ</label>
                  <input
                    id="calc-disk"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step={1}
                    value={form.freeDiskGB}
                    placeholder="200"
                    onChange={event => updateField('freeDiskGB', event.target.value)}
                    aria-describedby="calc-disk-hint"
                  />
                  <p id="calc-disk-hint" className="calc-hint">
                    Файл модели должен поместиться целиком; метаданные не учитываются.
                  </p>
                </div>
              </div>
            </fieldset>

            <fieldset className="calc-fieldset">
              <legend>Запуск</legend>
              <div className="calc-fields-grid">
                <div className="calc-field calc-field--wide">
                  <label htmlFor="calc-backend">Backend</label>
                  <select id="calc-backend" value={form.backend} onChange={event => handleBackendChange(event.target.value as BackendId)}>
                    {calculatorCatalog.backends.map(item => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  <p className="calc-hint">
                    {backend.description} Формат: {backend.nativeFormatLabel}. mmap: {mmapPreview ? 'поддерживается' : 'недоступен'}; частичная
                    выгрузка в RAM: {offloadPreview ? 'поддерживается' : 'недоступна'}; потоковая загрузка экспертов с диска: недоступна.
                  </p>
                  {!backendOsOk && (
                    <p className="calc-hint calc-hint--warn">
                      {backend.label} не поддерживается в {osInfo.label}: расчёт покажет несовместимость и предложит варианты.
                    </p>
                  )}
                </div>

                <div className="calc-field calc-field--wide">
                  <label htmlFor="calc-streaming">Потоковая загрузка</label>
                  <select id="calc-streaming" value={form.streaming} onChange={event => updateField('streaming', event.target.value as StreamingMode)}>
                    {calculatorCatalog.streamingModes.map(item => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  <p className="calc-hint">{streamingInfo.description}</p>
                </div>
              </div>
            </fieldset>

            {error && (
              <p className="calc-error" role="alert">
                <AlertTriangle size={17} aria-hidden="true" />
                <span>{error}</span>
              </p>
            )}
            {notice && (
              <p className="calc-notice" role="status">
                <Info size={17} aria-hidden="true" />
                <span>{notice}</span>
              </p>
            )}

            <div className="calc-actions">
              <button type="submit" className="calc-submit" disabled={loading}>
                {loading ? (
                  <>
                    <RefreshCw className="calc-spin" size={18} aria-hidden="true" /> Считаем…
                  </>
                ) : (
                  <>
                    <Sparkles size={18} aria-hidden="true" /> Рассчитать
                  </>
                )}
              </button>
              <button type="button" className="calc-reset" onClick={handleReset} disabled={loading}>
                Сбросить
              </button>
            </div>
            <p className="calc-form-note">
              Запрос уходит только на этот же сайт (<code>/api/calculator/assess</code>). Если API недоступен, расчёт выполняется в браузере.
              Данные не отправляются внешним сервисам.
            </p>
          </form>
        </section>

        <div className="calc-output" ref={resultRef}>
          {loading && (
            <div className="calc-placeholder calc-placeholder--loading" role="status" aria-live="polite">
              <RefreshCw className="calc-spin" size={24} aria-hidden="true" />
              <h2>Считаем распределение памяти…</h2>
              <p>Сверяем веса, KV-кэш, накладные расходы и свободное место.</p>
            </div>
          )}
          {!loading && result && calcSource && <CalculatorResultView result={result} calcSource={calcSource} />}
          {!loading && !result && (
            <>
              <div className="calc-placeholder">
                <p className="kicker">Результат</p>
                <h2>Здесь появится оценка</h2>
                <p>
                  Выберите модель и квантование, укажите память и накопитель — калькулятор покажет, поместится ли модель, что станет узким
                  местом и что можно улучшить.
                </p>
                <ol className="calc-placeholder-steps">
                  <li>Веса и KV-кэш считаются по архитектуре из config.json.</li>
                  <li>Проверяются VRAM, RAM, накопитель и поддержка потоковой загрузки выбранным backend.</li>
                  <li>Скорость не выводится: для неё нужны измерения на конкретной машине.</li>
                </ol>
              </div>
              <MagnitudeCard status={serverMagnitude} />
            </>
          )}
        </div>
        </div>

        <section className="calc-about" aria-labelledby="calc-about-title">
        <div className="home-section-heading">
          <p className="kicker">Как это работает</p>
          <h2 id="calc-about-title">Прозрачная оценка, а не обещание запуска</h2>
          <p>
            Калькулятор считает по архитектуре модели из config.json и вашим объёмам памяти. Он не запускает модель, не скачивает веса и не
            измеряет скорость; для проверки запустите бенчмарк на своей машине.
          </p>
        </div>
        <div className="calc-about-grid">
          <article>
            <h3>Что учитывается</h3>
            <ul className="calc-list">
              <li>Веса: параметры × биты на параметр / 8 (для квантований — оценка).</li>
              <li>KV-кэш: 2 × KV-головки × head_dim × 2 байта × токены; sliding-слои ограничены окном.</li>
              <li>Накладные расходы backend, рабочий буфер активаций и пик загрузки.</li>
              <li>Раздельные домены VRAM, RAM и накопителя; единая память macOS.</li>
              <li>Частичная выгрузка в RAM и mmap — только если backend и накопитель это поддерживают.</li>
            </ul>
          </article>
          <article>
            <h3>Чего калькулятор не делает</h3>
            <ul className="calc-list">
              <li>Не выводит токены в секунду без измерений.</li>
              <li>Не считает диск частью памяти: подкачка ОС не гарантирует запуск.</li>
              <li>Не выдаёт активные параметры MoE за резидентные: все эксперты должны быть в памяти.</li>
              <li>Не подставляет профиль сервера вместо вашего компьютера.</li>
              <li>Не является результатом Magnitude и не заменяет замер на вашей машине.</li>
            </ul>
          </article>
          <article>
            <h3>Magnitude и dequant-reference</h3>
            <p className="calc-note">
              Magnitude — отдельный Rust-движок (Apache-2.0, ревизия 7132818): он оценивает GGUF по измеренным ExecutorCosts и требует
              собранного бинарника magnitude-assess. В этой среде Rust-тулчейн и бинарник отсутствуют, поэтому сайт показывает справочную
              оценку <strong>dequant-reference</strong> и отдельно — честный статус Magnitude.
            </p>
            <p className="calc-note">
              Модели и лицензии: <Link to="/models">каталог моделей</Link> · <Link to="/learn/local">локальный запуск</Link>
            </p>
          </article>
        </div>
        <details className="calc-details calc-about-assumptions">
          <summary>Все допущения расчёта ({ASSUMPTIONS.length})</summary>
          <ul className="calc-list">
            {ASSUMPTIONS.map(item => (
              <li key={item.id}>{item.text}</li>
            ))}
          </ul>
          <p className="calc-note">Данные каталога проверены {calculatorCatalog.checkedAt}: {calculatorCatalog.notes[0]}</p>
        </details>
        </section>
      </div>
    </>
  )
}
