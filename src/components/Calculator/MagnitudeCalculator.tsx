import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { AlertTriangle, ArrowRight, ExternalLink, Info, RefreshCw, Search, Sparkles } from 'lucide-react'
import { formatBytes, formatGiBNumber } from '../../lib/calculator/format.ts'
import {
  MAGNITUDE_REFERENCE_NOTE,
  type MagnitudeGpuOption,
  type MagnitudeModelResponse,
  type MagnitudeOverviewResponse,
  type MagnitudeSearchResponse,
  type MagnitudeVersionAssessment,
} from '../../lib/calculator/magnitudeTypes.ts'
import {
  assessWithMagnitude,
  fetchMagnitudeModel,
  fetchMagnitudeSearch,
} from '../../lib/calculator/magnitudeClient.ts'
import { MagnitudeResultView, MagnitudeVersionSummary, type ReferenceHint } from './MagnitudeResult.tsx'

const FALLBACK_REPO = 'unsloth/Qwen3.5-4B-GGUF'
const REPO_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/

/** Примеры реально существующих репозиториев (проверены через `magnitude models show`). */
const REPO_EXAMPLES: Array<{ repo: string; hint: string }> = [
  { repo: 'unsloth/Qwen3.5-4B-GGUF', hint: 'Qwen3.5 4B · 22 кванта' },
  { repo: 'unsloth/Inkling-2-Mini-GGUF', hint: 'Inkling 2 Mini' },
  { repo: 'magnitudedev/Qwen4-35B-A3B-GGUF', hint: 'Qwen4 35B-A3B' },
  { repo: 'Qwen/Qwen3-8B-GGUF', hint: 'Qwen3 8B · Magnitude 0.3.28 не поддерживает' },
]

function defaultGpuId(overview: MagnitudeOverviewResponse): string {
  const hardwareGpus = overview.hardware?.gpus ?? []
  const active = hardwareGpus.find(gpu => gpu.active) ?? hardwareGpus[0]
  if (active) return active.id
  return 'local'
}

function syntheticLocalGpu(): MagnitudeGpuOption {
  return {
    id: 'local',
    label: 'Этот ПК (видеокарта не обнаружена) — этот ПК',
    name: 'Этот ПК',
    vramGB: 0,
    vramBytes: 0,
    backends: [],
    kind: 'local',
    local: true,
    active: true,
  }
}

function verdictShort(assessment: MagnitudeVersionAssessment): string {
  if (assessment.tag === 'Fits') return 'помещается'
  if (assessment.tag === 'DoesNotFit') return 'не помещается'
  if (assessment.tag === 'Unsupported') return 'не поддерживается'
  return 'нет оценки'
}

export interface MagnitudeCalculatorProps {
  overview: MagnitudeOverviewResponse
  onOpenReference: (hint?: ReferenceHint) => void
  onRetryOverview: () => void
}

type ModelState =
  | { status: 'loading'; data: null; error: null }
  | { status: 'ready'; data: MagnitudeModelResponse; error: null }
  | { status: 'error'; data: null; error: string }

interface AssessState {
  loading: boolean
  error: string | null
  result: Awaited<ReturnType<typeof assessWithMagnitude>> | null
}

interface SearchState {
  loading: boolean
  error: string | null
  data: MagnitudeSearchResponse | null
}

const EMPTY_ASSESS: AssessState = { loading: false, error: null, result: null }
const EMPTY_SEARCH: SearchState = { loading: false, error: null, data: null }

/**
 * Вкладка «Magnitude»: настоящий расчёт Magnitude 0.3.28 для этого ПК через
 * серверный адаптер локального CLI. Для «другой видеокарты» сервер возвращает
 * справочную оценку dequant-reference (не Magnitude) — UI показывает её с
 * явной маркировкой.
 */
export function MagnitudeCalculator({ overview, onOpenReference, onRetryOverview }: MagnitudeCalculatorProps) {
  const defaultGpu = useMemo(() => defaultGpuId(overview), [overview])
  const defaultRepo = useMemo(() => overview.recommendedModels[0]?.repo ?? FALLBACK_REPO, [overview])
  const [gpuId, setGpuId] = useState(defaultGpu)
  const [repo, setRepo] = useState(defaultRepo)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [customRepo, setCustomRepo] = useState('')
  const [repoError, setRepoError] = useState<string | null>(null)
  const [selectedVersion, setSelectedVersion] = useState<string | null>(null)
  const [modelState, setModelState] = useState<ModelState>({ status: 'loading', data: null, error: null })
  const [assess, setAssess] = useState<AssessState>(EMPTY_ASSESS)
  const [searchQuery, setSearchQuery] = useState('qwen3.5')
  const [search, setSearch] = useState<SearchState>(EMPTY_SEARCH)
  const requestIdRef = useRef(0)
  const resultRef = useRef<HTMLDivElement | null>(null)

  const localGpus = overview.hardware?.gpus ?? []
  const localOptions = localGpus.length > 0 ? localGpus : [syntheticLocalGpu()]
  const otherOptions = overview.gpuPresets.filter(gpu => gpu.local === false)
  const selectedGpu = overview.gpuPresets.find(gpu => gpu.id === gpuId) ?? localOptions.find(gpu => gpu.id === gpuId) ?? localOptions[0]
  const isLocalGpu = selectedGpu.local

  const recommendedRepos = useMemo(() => new Set(overview.recommendedModels.map(model => model.repo)), [overview.recommendedModels])
  const exampleOptions = useMemo(() => REPO_EXAMPLES.filter(item => !recommendedRepos.has(item.repo) && item.repo !== defaultRepo), [recommendedRepos, defaultRepo])
  const repoInList = recommendedRepos.has(repo) || exampleOptions.some(item => item.repo === repo)

  const modelData = modelState.status === 'ready' ? modelState.data : null
  const versions = modelData?.versions ?? []
  const selectedVersionData = versions.find(version => version.label === selectedVersion) ?? null
  const recommendedVersion = modelData?.recommendedVersion ?? null

  // Загрузка версий модели при смене репозитория/повторе. Состояние «loading»
  // выставляется обработчиками до смены repo — без синхронного setState в эффекте.
  useEffect(() => {
    let cancelled = false
    const requestId = ++requestIdRef.current
    fetchMagnitudeModel(repo)
      .then(data => {
        if (cancelled || requestId !== requestIdRef.current) return
        const nextVersion =
          data.selectedVersion ??
          data.recommendedVersion ??
          data.versions.find(version => version.recommended)?.label ??
          data.versions.find(version => version.assessment.fits)?.label ??
          data.versions[0]?.label ??
          null
        setModelState({ status: 'ready', data, error: null })
        setSelectedVersion(nextVersion)
      })
      .catch((error: unknown) => {
        if (cancelled || requestId !== requestIdRef.current) return
        setModelState({
          status: 'error',
          data: null,
          error: error instanceof Error ? error.message : 'Не удалось загрузить квантования модели.',
        })
        setSelectedVersion(null)
      })
    return () => {
      cancelled = true
    }
  }, [repo, reloadNonce])

  function startLoading(nextRepo: string): void {
    setRepo(nextRepo)
    setModelState({ status: 'loading', data: null, error: null })
    setSelectedVersion(null)
    setAssess(EMPTY_ASSESS)
    setRepoError(null)
  }

  function retryModel(): void {
    setModelState({ status: 'loading', data: null, error: null })
    setSelectedVersion(null)
    setAssess(EMPTY_ASSESS)
    setReloadNonce(value => value + 1)
  }

  function handleModelSelect(nextRepo: string): void {
    if (!nextRepo || nextRepo === repo) return
    setCustomRepo('')
    startLoading(nextRepo)
  }

  function handleApplyRepo(): void {
    const normalized = customRepo.trim().replace(/^hf:/i, '')
    if (!REPO_PATTERN.test(normalized)) {
      setRepoError('Укажите репозиторий в формате owner/repo, например unsloth/Qwen3.5-4B-GGUF. Ссылки и пробелы не принимаются.')
      return
    }
    setRepoError(null)
    if (normalized === repo) {
      retryModel()
      return
    }
    startLoading(normalized)
  }

  function handlePickSearch(nextRepo: string): void {
    setCustomRepo('')
    if (nextRepo === repo) {
      retryModel()
      return
    }
    startLoading(nextRepo)
  }

  async function handleSearch(): Promise<void> {
    const query = searchQuery.trim()
    if (query.length < 2) {
      setSearch({ loading: false, error: 'Введите хотя бы 2 символа для поиска.', data: null })
      return
    }
    setSearch({ loading: true, error: null, data: null })
    try {
      const data = await fetchMagnitudeSearch(query, { limit: 6, timeoutMs: 35_000 })
      setSearch({ loading: false, error: null, data })
    } catch (error) {
      setSearch({ loading: false, error: error instanceof Error ? error.message : 'Поиск не удался.', data: null })
    }
  }

  function handleGpuChange(nextId: string): void {
    setGpuId(nextId)
    setAssess(EMPTY_ASSESS)
  }

  function handleVersionChange(nextLabel: string): void {
    setSelectedVersion(nextLabel)
    setAssess(EMPTY_ASSESS)
  }

  function handleReset(): void {
    setGpuId(defaultGpu)
    setCustomRepo('')
    setRepoError(null)
    setSearchQuery('qwen3.5')
    setSearch(EMPTY_SEARCH)
    setAssess(EMPTY_ASSESS)
    setRepo(defaultRepo)
    setModelState({ status: 'loading', data: null, error: null })
    setSelectedVersion(null)
    setReloadNonce(value => value + 1)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (!modelData || !selectedVersionData) {
      return
    }
    setAssess({ loading: true, error: null, result: null })
    try {
      const result = await assessWithMagnitude({ repo: modelData.repo, version: selectedVersionData.label, gpu: gpuId }, { timeoutMs: 60_000 })
      setAssess({ loading: false, error: null, result })
      window.requestAnimationFrame(() => {
        if (window.matchMedia('(max-width: 1100px)').matches) {
          const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
          resultRef.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
        }
      })
    } catch (error) {
      setAssess({
        loading: false,
        error: error instanceof Error ? error.message : 'Не удалось выполнить расчёт Magnitude. Попробуйте ещё раз.',
        result: null,
      })
    }
  }

  const gpuHint = isLocalGpu
    ? `Magnitude оценит модель для этого ПК: ${selectedGpu.name}${selectedGpu.vramGB > 0 ? ` · ${formatGiBNumber(selectedGpu.vramGB, 1)} ГБ` : ''}; RAM ${formatGiBNumber(overview.hardware?.ramGB ?? 0, 1)} ГБ; свободно на диске ${formatGiBNumber(overview.hardware?.diskFreeGB ?? 0, 1)} ГБ. Это реальный расчёт Magnitude 0.3.28.`
    : selectedGpu.kind === 'cpu'
      ? 'Без видеокарты (CPU): Magnitude 0.3.28 оценивает запуск с GPU, поэтому для CPU-режима будет показана только справочная оценка dequant-reference (проверка размещения в RAM этого ПК). Это не расчёт Magnitude.'
      : `Magnitude считает только для этого ПК. Для «${selectedGpu.name} · ${formatGiBNumber(selectedGpu.vramGB, 1)} ГБ» будет показана справочная оценка dequant-reference (не Magnitude): потребность в памяти — из данных Magnitude для этого ПК, проверка ёмкости выбранной видеокарты — по справочным правилам. Скорость для другой видеокарты не оценивается.`

  const modelHint = modelData
    ? `${modelData.versions.length} квантований${recommendedVersion ? `; Magnitude рекомендует ${recommendedVersion}` : ''}; модель ${modelData.model.supported ? 'поддерживается Magnitude 0.3.28' : 'НЕ поддерживается Magnitude 0.3.28'}.`
    : 'Список рекомендованных Magnitude для этого ПК с разработчиком и лицензией. Другой репозиторий можно ввести вручную или найти через Magnitude.'

  const busy = assess.loading || modelState.status === 'loading'
  const canSubmit = Boolean(modelData && selectedVersionData) && !busy
  const unsupportedArchitectures = modelData?.model.unsupportedArchitectures ?? []

  return (
    <div className="calc-layout calc-layout--magnitude">
      <section className="calc-form-panel" aria-labelledby="mag-form-title">
        <div className="calc-panel-head">
          <div>
            <p className="kicker">Magnitude {overview.version ?? '0.3.28'} · этот ПК</p>
            <h2 id="mag-form-title">Настоящий расчёт</h2>
          </div>
          <span className="calc-server-chip calc-server-chip--connected">
            <i aria-hidden="true" />
            Magnitude доступен
          </span>
        </div>

        <form className="calc-form calc-form--magnitude" onSubmit={handleSubmit} noValidate aria-busy={busy}>
          <fieldset className="calc-fieldset">
            <legend>Видеокарта</legend>
            <div className="calc-field">
              <label htmlFor="mag-gpu">Видеокарта</label>
              <select id="mag-gpu" value={selectedGpu.id} onChange={event => handleGpuChange(event.target.value)} aria-describedby="mag-gpu-hint">
                <optgroup label="Этот ПК — реальный расчёт Magnitude">
                  {localOptions.map(gpu => (
                    <option key={gpu.id} value={gpu.id}>
                      {gpu.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Другая видеокарта / CPU — справочная оценка dequant-reference (не Magnitude)">
                  {otherOptions.map(gpu => (
                    <option key={gpu.id} value={gpu.id}>
                      {gpu.label}
                    </option>
                  ))}
                </optgroup>
              </select>
              <p id="mag-gpu-hint" className="calc-hint">
                {gpuHint}
              </p>
            </div>
            <p className={`calc-mode-note ${isLocalGpu ? 'is-local' : 'is-reference'}`}>
              <Info size={15} aria-hidden="true" />
              <span>
                {isLocalGpu
                  ? 'Режим: настоящий Magnitude для этого ПК — реальные данные hardware/recommend/show, память, контекст, размещение и оценка скорости Magnitude.'
                  : 'Режим: справочная оценка dequant-reference для выбранной видеокарты. Она не является результатом Magnitude; скорость для другой видеокарты не оценивается.'}
              </span>
            </p>
          </fieldset>

          <fieldset className="calc-fieldset">
            <legend>Модель</legend>
            <div className="calc-field">
              <label htmlFor="mag-model">Модель Magnitude</label>
              <select id="mag-model" value={repo} onChange={event => handleModelSelect(event.target.value)} aria-describedby="mag-model-hint">
                <optgroup label={`Рекомендованные Magnitude для этого ПК (${overview.recommendedModels.length})`}>
                  {overview.recommendedModels.map(model => (
                    <option key={model.repo} value={model.repo}>
                      {model.name} — {model.developer} · {model.license} · рек. {model.recommendedQuant}
                    </option>
                  ))}
                </optgroup>
                {exampleOptions.length > 0 && (
                  <optgroup label="Другие поддерживаемые репозитории (примеры)">
                    {exampleOptions.map(item => (
                      <option key={item.repo} value={item.repo}>
                        {item.repo} — {item.hint}
                      </option>
                    ))}
                  </optgroup>
                )}
                {!repoInList && (
                  <optgroup label="Выбранный репозиторий">
                    <option value={repo}>{repo}</option>
                  </optgroup>
                )}
              </select>
              <p id="mag-model-hint" className="calc-hint">
                {modelHint}
              </p>
            </div>

            <div className="calc-field">
              <label htmlFor="mag-repo">Другой репозиторий (owner/repo)</label>
              <div className="calc-inline-row">
                <input
                  id="mag-repo"
                  type="text"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="unsloth/Qwen3.5-4B-GGUF"
                  value={customRepo}
                  onChange={event => setCustomRepo(event.target.value)}
                  aria-describedby="mag-repo-hint"
                  aria-invalid={repoError ? true : undefined}
                />
                <button type="button" className="calc-mini-btn" onClick={handleApplyRepo} disabled={modelState.status === 'loading'}>
                  Показать
                </button>
              </div>
              <p id="mag-repo-hint" className="calc-hint">
                Репозиторий с GGUF-файлами, поддерживаемый Magnitude. Примеры: unsloth/Qwen3.5-4B-GGUF, unsloth/Qwen3.6-35B-A3B-MTP-GGUF,
                unsloth/Inkling-2-Mini-GGUF, magnitudedev/Qwen4-35B-A3B-GGUF. Qwen/Qwen3-8B-GGUF — пример неподдерживаемой модели: Magnitude
                вернёт «Не поддерживается», а справочная оценка останется на вкладке «Справочный расчёт».
              </p>
              {repoError && (
                <p className="calc-hint calc-hint--warn" role="alert">
                  {repoError}
                </p>
              )}
            </div>

            <div className="calc-field">
              <label htmlFor="mag-search">Поиск по Hugging Face через Magnitude</label>
              <div className="calc-inline-row">
                <input
                  id="mag-search"
                  type="search"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="qwen3.5"
                  value={searchQuery}
                  onChange={event => setSearchQuery(event.target.value)}
                  aria-describedby="mag-search-hint"
                />
                <button type="button" className="calc-mini-btn" onClick={() => void handleSearch()} disabled={search.loading}>
                  {search.loading ? (
                    <>
                      <RefreshCw className="calc-spin" size={15} aria-hidden="true" /> Ищем…
                    </>
                  ) : (
                    <>
                      <Search size={15} aria-hidden="true" /> Найти
                    </>
                  )}
                </button>
              </div>
              <p id="mag-search-hint" className="calc-hint">
                Поиск выполняется локальным CLI Magnitude по Hugging Face; ссылки не открываются, модели не скачиваются. Поиск может занять
                несколько секунд.
              </p>
              {search.error && (
                <p className="calc-hint calc-hint--warn" role="alert">
                  {search.error}
                </p>
              )}
              {search.data && (
                <div className="calc-search-results" role="region" aria-label="Результаты поиска Magnitude">
                  {search.data.results.length === 0 ? (
                    <p className="calc-hint">По запросу «{search.data.query}» ничего не найдено.</p>
                  ) : (
                    <>
                      <p className="calc-hint">Найдено {search.data.results.length}. Нажмите на модель, чтобы загрузить её квантования:</p>
                      <ul>
                        {search.data.results.map(result => (
                          <li key={result.repo}>
                            <button type="button" className="calc-search-result" onClick={() => handlePickSearch(result.repo)} disabled={modelState.status === 'loading'}>
                              <strong>{result.name}</strong>
                              <span>{result.repo}</span>
                              <em>
                                {result.developer} · {result.quant ?? '—'} · {result.verdict === 'Fits' ? 'помещается' : result.verdict === 'DoesNotFit' ? 'не помещается' : 'не поддерживается'}
                                {result.architecture ? ` · ${result.architecture}` : ''}
                              </em>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              )}
            </div>

            {modelState.status === 'loading' && (
              <p className="calc-model-loading" role="status">
                <RefreshCw className="calc-spin" size={16} aria-hidden="true" /> Запрашиваем квантования и оценки Magnitude для {repo}…
              </p>
            )}
            {modelState.status === 'error' && (
              <div className="calc-model-error" role="alert">
                <p className="calc-error">
                  <AlertTriangle size={17} aria-hidden="true" />
                  <span>{modelState.error}</span>
                </p>
                <p className="calc-actions calc-actions--inline">
                  <button type="button" className="calc-mini-btn" onClick={retryModel}>
                    Повторить загрузку
                  </button>
                  <button type="button" className="calc-mini-btn" onClick={() => onOpenReference()}>
                    Открыть справочный расчёт
                  </button>
                </p>
              </div>
            )}

            {modelData && (
              <>
                <div className="calc-model-card">
                  <p className="calc-model-name">
                    <strong>{modelData.model.name}</strong>{' '}
                    <a href={modelData.model.sourceUrl ?? `https://huggingface.co/${modelData.repo}`} target="_blank" rel="noreferrer">
                      {modelData.repo} <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  </p>
                  <p className="calc-hint">
                    {modelData.model.developer} · лицензия {modelData.model.license}
                    {modelData.model.commit ? ` · ревизия ${modelData.model.commit.slice(0, 12)}` : ''}
                    {modelData.model.architecture ? ` · архитектура ${modelData.model.architecture}` : ''}
                    {modelData.model.params?.total ? ` · параметров ≈ ${Math.round(modelData.model.params.total / 1e9)} млрд` : ''}
                    {modelData.model.params?.active ? ` (активных ≈ ${Math.round(modelData.model.params.active / 1e9)} млрд)` : ''}
                    {' '}· квантований: {modelData.versions.length}
                  </p>
                  {!modelData.model.supported && (
                    <p className="calc-hint calc-hint--warn">
                      Magnitude 0.3.28 не поддерживает эту модель{unsupportedArchitectures.length > 0 ? ` (${unsupportedArchitectures.join(', ')})` : ''}: все версии
                      получат вердикт «Не поддерживается». Справочная оценка dequant-reference — на вкладке «Справочный расчёт»
                      {modelData.model.referenceVariantId ? ` (модель есть в каталоге: ${modelData.model.referenceVariantId})` : ''}.
                    </p>
                  )}
                  {modelData.model.supported && modelData.model.referenceVariantId && (
                    <p className="calc-hint">
                      Модель поддерживается Magnitude и есть в справочном каталоге dequant-reference ({modelData.model.referenceVariantId}): для
                      другой видеокарты будет использована справочная оценка dequant-reference.
                    </p>
                  )}
                  {modelData.notes
                    .filter(note => /rungs|квантований|справочном каталоге/.test(note))
                    .map(note => (
                      <p className="calc-hint" key={note}>
                        {note}
                      </p>
                    ))}
                </div>

                {modelData.versions.length === 0 ? (
                  <p className="calc-hint calc-hint--warn" role="status">
                    Magnitude не вернул квантований для этого репозитория. Проверьте имя репозитория или выберите другой.
                  </p>
                ) : (
                  <>
                    <div className="calc-field">
                      <label htmlFor="mag-quant">Квантование (версия Magnitude)</label>
                      <select id="mag-quant" value={selectedVersion ?? ''} onChange={event => handleVersionChange(event.target.value)} aria-describedby="mag-quant-hint">
                        {modelData.versions.map(version => (
                          <option key={version.label} value={version.label}>
                            {version.label}
                            {version.recommended ? ' — рекомендуется' : ''} · {verdictShort(version.assessment)} · {formatBytes(version.sizeBytes)}
                          </option>
                        ))}
                      </select>
                      <p id="mag-quant-hint" className="calc-hint">
                        Версии и вердикты — из <code>magnitude models show</code> для этого ПК; «рекомендуется» — выбор Magnitude. Размер — фактические
                        файлы; скачать ≈ {selectedVersionData ? formatBytes(selectedVersionData.downloadBytes) : '—'}.
                        {selectedVersionData && selectedVersionData.files.length > 0 ? ` Файл: ${selectedVersionData.files[0]}${selectedVersionData.files.length > 1 ? ` и ещё ${selectedVersionData.files.length - 1}` : ''}.` : ''}
                      </p>
                    </div>
                    {selectedVersionData && (
                      <MagnitudeVersionSummary assessment={selectedVersionData.assessment} label={selectedVersionData.label} recommended={selectedVersionData.recommended} />
                    )}
                  </>
                )}
              </>
            )}
          </fieldset>

          {assess.error && (
            <p className="calc-error" role="alert">
              <AlertTriangle size={17} aria-hidden="true" />
              <span>{assess.error}</span>
            </p>
          )}
          {(assess.error || modelState.status === 'error') && (
            <p className="calc-actions calc-actions--inline">
              <button type="button" className="calc-mini-btn" onClick={() => onOpenReference()}>
                Открыть справочный расчёт dequant-reference <ArrowRight size={15} aria-hidden="true" />
              </button>
            </p>
          )}

          <div className="calc-actions">
            <button type="submit" className="calc-submit" disabled={!canSubmit}>
              {assess.loading ? (
                <>
                  <RefreshCw className="calc-spin" size={18} aria-hidden="true" /> Magnitude считает…
                </>
              ) : (
                <>
                  <Sparkles size={18} aria-hidden="true" /> Рассчитать
                </>
              )}
            </button>
            <button type="button" className="calc-reset" onClick={handleReset} disabled={busy}>
              Сбросить
            </button>
          </div>
          <p className="calc-form-note">
            Запрос уходит только на этот же сайт (<code>/api/calculator/magnitude/assess</code>). Локальный CLI Magnitude запускается только на
            сервере; модели не скачиваются и не загружаются. Для другой видеокарты сервер вернёт справочную оценку dequant-reference — не Magnitude.
          </p>
        </form>
      </section>

      <div className="calc-output" ref={resultRef}>
        {assess.loading && (
          <div className="calc-placeholder calc-placeholder--loading" role="status" aria-live="polite">
            <RefreshCw className="calc-spin" size={24} aria-hidden="true" />
            <h2>Magnitude считает для этого ПК…</h2>
            <p>Берём реальные данные `magnitude models show`: память, контекст, размещение и оценку скорости.</p>
          </div>
        )}
        {!assess.loading && assess.result && (
          <MagnitudeResultView
            result={assess.result}
            onOpenReference={hint => onOpenReference(hint)}
          />
        )}
        {!assess.loading && !assess.result && (
          <>
            <div className="calc-placeholder">
              <p className="kicker">Результат</p>
              <h2>Здесь появится расчёт Magnitude</h2>
              <p>
                Выберите видеокарту, модель и квантование — Magnitude {overview.version ?? '0.3.28'} посчитает для этого ПК: помещается ли версия,
                сколько памяти нужно (веса, контекст, накладные), какой контекст обслуживается, как размещаются слои и какова оценка скорости по
                измерениям Magnitude.
              </p>
              <ol className="calc-placeholder-steps">
                <li>«Этот ПК» в поле «Видеокарта» → реальный расчёт Magnitude для этого компьютера.</li>
                <li>Другая видеокарта или CPU → справочная оценка dequant-reference: Magnitude считает только для этого ПК, скорость для другой видеокарты не оценивается.</li>
                <li>Magnitude 0.3.28 не запускает Qwen3, Mixtral, Llama 3.1, Mistral 7B и Gemma 2 — для них остаётся справочный расчёт dequant-reference.</li>
                <li>Скорость в ток/с — оценка Magnitude по измерениям на этом ПК, не замер генерации; модели не скачиваются.</li>
              </ol>
              {modelState.status === 'ready' && modelData && (
                <div className="calc-model-loaded">
                  <p className="calc-note">
                    <strong>{modelData.model.name}</strong> · {modelData.model.developer} · {modelData.model.license}
                    {modelData.model.architecture ? ` · ${modelData.model.architecture}` : ''} · квантований: {modelData.versions.length}
                    {recommendedVersion ? ` · рекомендуется: ${recommendedVersion}` : ''}.
                  </p>
                  <p className="calc-note">
                    {isLocalGpu
                      ? `Нажмите «Рассчитать» — оценка будет выполнена Magnitude для этого ПК (${selectedGpu.name}${selectedGpu.vramGB > 0 ? ` · ${formatGiBNumber(selectedGpu.vramGB, 1)} ГБ` : ''}).`
                      : `Нажмите «Рассчитать» — для «${selectedGpu.name}» будет показана справочная оценка dequant-reference (не Magnitude).`}
                  </p>
                </div>
              )}
              <p className="calc-note calc-scope-note">
                {MAGNITUDE_REFERENCE_NOTE} Справочный расчёт dequant-reference для произвольной конфигурации (VRAM/RAM/диск/backend) остаётся на
                вкладке «Справочный расчёт».
              </p>
            </div>
            <div className="calc-magnitude-facts">
              <section className="calc-explainer" aria-labelledby="mag-hardware-title">
                <p className="kicker">Этот ПК · данные Magnitude</p>
                <h2 id="mag-hardware-title">Оборудование, которое видит Magnitude</h2>
                <dl className="calc-facts">
                  <div>
                    <dt>Процессор</dt>
                    <dd>
                      {overview.hardware?.cpu ?? '—'}
                      {overview.hardware?.cpuCores ? <span className="calc-sub">{overview.hardware.cpuCores} ядер · {overview.hardware.logicalCpus ?? '—'} потоков</span> : null}
                    </dd>
                  </div>
                  <div>
                    <dt>RAM</dt>
                    <dd>
                      {formatGiBNumber(overview.hardware?.ramGB ?? 0, 1)} ГБ
                      {overview.hardware?.systemFreeGB !== null && overview.hardware?.systemFreeGB !== undefined ? (
                        <span className="calc-sub">свободно ≈ {formatGiBNumber(overview.hardware.systemFreeGB, 1)} ГБ</span>
                      ) : null}
                    </dd>
                  </div>
                  <div>
                    <dt>Накопитель</dt>
                    <dd>
                      свободно ≈ {formatGiBNumber(overview.hardware?.diskFreeGB ?? 0, 1)} ГБ
                      <span className="calc-sub">модели не скачиваются</span>
                    </dd>
                  </div>
                  <div>
                    <dt>Видеокарты</dt>
                    <dd>
                      {localGpus.length > 0
                        ? localGpus.map(gpu => `${gpu.name} · ${formatGiBNumber(gpu.vramGB, 1)} ГБ${gpu.active ? ' (активна)' : ''}`).join('; ')
                        : 'не обнаружены'}
                      <span className="calc-sub">{overview.hardware?.deviceSelectionMode ? `выбор устройств: ${overview.hardware.deviceSelectionMode}` : ''}</span>
                    </dd>
                  </div>
                </dl>
                {overview.families.length > 0 && (
                  <p className="calc-note">
                    Magnitude {overview.version ?? '0.3.28'} поддерживает семейства: {overview.families.map(family => `${family.name} (${family.architectures.join(', ')})`).join(' · ')}.
                  </p>
                )}
                <p className="calc-note">
                  {overview.recommendedModels.length} рекомендованных моделей Magnitude для этого ПК; список и лицензии — в поле «Модель Magnitude».
                </p>
              </section>
              <button type="button" className="calc-mini-btn calc-retry-overview" onClick={onRetryOverview}>
                <RefreshCw size={15} aria-hidden="true" /> Обновить данные Magnitude
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
