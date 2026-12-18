import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Gauge,
  Info,
  MemoryStick,
  ShieldAlert,
  Sparkles,
  XCircle,
} from 'lucide-react'
import { formatBytes, formatContext, formatGiBNumber } from '../../lib/calculator/format.ts'
import {
  matchReferenceQuantization,
} from '../../lib/calculator/magnitudeReference.ts'
import type {
  MagnitudeAssessMagnitude,
  MagnitudeAssessReference,
  MagnitudeAssessResponse,
  MagnitudeGpuOption,
  MagnitudeReferenceEstimate,
  MagnitudeSpeedSample,
  MagnitudeVersionAssessment,
} from '../../lib/calculator/magnitudeTypes.ts'
import { CalculatorResultView } from './CalculatorResult.tsx'
import { DomainBar } from './DomainBar.tsx'

export interface ReferenceHint {
  variantId?: string
  quantizationId?: string
  vramGB?: number
}

export interface MagnitudeResultViewProps {
  result: MagnitudeAssessResponse
  onOpenReference: (hint?: ReferenceHint) => void
}

function formatSpeed(tps: number): string {
  const rounded = Math.round(tps * 10) / 10
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', ',')
  return `${text} ток/с`
}

function VerdictGlyph({ verdict }: { verdict: 'fits' | 'does_not_fit' | 'unsupported' }) {
  if (verdict === 'fits') return <CheckCircle2 size={15} aria-hidden="true" />
  if (verdict === 'does_not_fit') return <XCircle size={15} aria-hidden="true" />
  return <ShieldAlert size={15} aria-hidden="true" />
}

function SpeedBlock({ samples, floorSamples, available, tag, note }: {
  samples: MagnitudeSpeedSample[]
  floorSamples: MagnitudeSpeedSample[]
  available: boolean
  tag: string | null
  note: string
}) {
  return (
    <div className={`calc-speed calc-speed--magnitude ${available ? 'is-available' : ''}`} role="note">
      <Gauge size={20} aria-hidden="true" />
      <div>
        <strong>
          {available
            ? `Оценка скорости Magnitude${tag === 'Measured' ? ' (измерение)' : ' (Estimated)'} для этого ПК — не замер генерации`
            : 'Скорость не оценена'}
        </strong>
        <p>{note}</p>
        {samples.length > 0 && (
          <ul className="calc-speed-samples" aria-label="Оценка скорости по контекстам">
            {samples.map(sample => (
              <li key={sample.contextTokens}>
                <span>{formatContext(sample.contextTokens)}</span>
                <strong>{formatSpeed(sample.tokensPerSecond)}</strong>
              </li>
            ))}
          </ul>
        )}
        {floorSamples.length > 0 && (
          <details className="calc-speed-floor">
            <summary>Нижняя граница оценки (floor) по контекстам</summary>
            <ul className="calc-speed-samples">
              {floorSamples.map(sample => (
                <li key={sample.contextTokens}>
                  <span>{formatContext(sample.contextTokens)}</span>
                  <strong>{formatSpeed(sample.tokensPerSecond)}</strong>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  )
}

function GpuLine({ gpu }: { gpu: MagnitudeGpuOption }) {
  return (
    <dl className="calc-facts calc-facts--tight">
      <div>
        <dt>Видеокарта</dt>
        <dd>
          {gpu.name}
          <span className="calc-sub">
            {formatGiBNumber(gpu.vramGB, 1)} ГБ · {gpu.local ? 'этот ПК' : 'другая видеокарта'}
            {gpu.backends.length > 0 ? ` · ${gpu.backends.join(', ')}` : ''}
          </span>
        </dd>
      </div>
      <div>
        <dt>Режим расчёта</dt>
        <dd>
          {gpu.local ? 'Magnitude для этого ПК' : 'dequant-reference (справочно)'}
          <span className="calc-sub">{gpu.local ? 'реальные данные локального CLI Magnitude' : 'Magnitude для другой видеокарты не считает'}</span>
        </dd>
      </div>
    </dl>
  )
}

function MemoryFacts({ assessment }: { assessment: MagnitudeVersionAssessment }) {
  return (
    <dl className="calc-facts calc-facts--tight">
      <div>
        <dt>Веса</dt>
        <dd>{assessment.breakdown ? formatBytes(assessment.breakdown.weightsBytes) : '—'}</dd>
      </div>
      <div>
        <dt>Контекст</dt>
        <dd>{assessment.breakdown ? formatBytes(assessment.breakdown.contextBytes) : '—'}</dd>
      </div>
      <div>
        <dt>Накладные расходы</dt>
        <dd>{assessment.breakdown ? formatBytes(assessment.breakdown.overheadBytes) : '—'}</dd>
      </div>
      <div>
        <dt>Итого к памяти</dt>
        <dd>
          {assessment.totalRequiredBytes !== null ? formatBytes(assessment.totalRequiredBytes) : '—'}
          {assessment.requiredSystemMemoryBytes !== null && (
            <span className="calc-sub">системная RAM ≈ {formatBytes(assessment.requiredSystemMemoryBytes)}</span>
          )}
        </dd>
      </div>
    </dl>
  )
}

function ModelSourceLine({ repo, license, commit, developer, sourceUrl }: {
  repo: string
  license: string
  commit: string | null
  developer: string
  sourceUrl: string | null
}) {
  return (
    <p className="calc-note">
      Модель:{' '}
      <a href={sourceUrl ?? `https://huggingface.co/${repo}`} target="_blank" rel="noreferrer">
        {repo} <ExternalLink size={12} aria-hidden="true" />
      </a>{' '}
      · разработчик: {developer} · лицензия: {license}
      {commit ? (
        <>
          {' '}
          · ревизия <code>{commit.slice(0, 12)}</code>
        </>
      ) : null}
    </p>
  )
}

/* ── Реальный результат Magnitude для этого ПК ───────────────────────────── */

export function MagnitudeLocalResult({ result, onOpenReference }: { result: MagnitudeAssessMagnitude; onOpenReference: (hint?: ReferenceHint) => void }) {
  const assessment = result.assessed
  const model = result.model
  const version = result.versionInfo
  const localGpuBlock = result.localGpu
  const hintVariant = model.referenceVariantId
  const quantHint = hintVariant ? matchReferenceQuantization(version.label) : null
  const referenceHint: ReferenceHint = {
    ...(hintVariant ? { variantId: hintVariant } : {}),
    ...(quantHint ? { quantizationId: quantHint.id } : {}),
    ...(result.gpu.local ? { vramGB: Math.round(result.gpu.vramGB * 10) / 10 } : {}),
  }
  const hasReference = Boolean(hintVariant)

  return (
    <article
      className={`calc-result calc-result--magnitude calc-verdict--${result.verdict}`}
      aria-labelledby="magnitude-result-title"
      data-mode="magnitude"
    >
      <header className="calc-result-head">
        <div className="calc-result-title-wrap">
          <p className="kicker">Результат · Magnitude {result.version} · этот ПК</p>
          <h2 id="magnitude-result-title">{result.verdictLabel}</h2>
        </div>
        <div className="calc-result-badges">
          <span className="calc-badge calc-badge--verdict">
            <VerdictGlyph verdict={result.verdict} />
            {result.verdictLabel}
          </span>
          <span className="calc-badge calc-badge--engine">Magnitude {result.version} · не dequant-reference</span>
          <span className="calc-badge calc-badge--source">расчёт для этого ПК · {result.gpu.name}</span>
        </div>
      </header>

      <div className="calc-result-status" role="status" aria-live="polite">
        <p className="calc-summary">{result.recommendation}</p>
      </div>

      <SpeedBlock
        samples={result.speed.samples}
        floorSamples={result.speed.floorSamples}
        available={result.speed.available}
        tag={result.speed.tag}
        note={result.speed.note}
      />

      {result.verdict === 'unsupported' && (
        <section className="calc-block calc-unsupported" aria-labelledby="magnitude-unsupported-title">
          <h3 id="magnitude-unsupported-title">
            <ShieldAlert size={17} aria-hidden="true" /> Magnitude не поддерживает эту модель
          </h3>
          <ul className="calc-list">
            {assessment.unsupportedReasons.map((reason, index) => (
              <li key={`${reason.kind}-${index}`}>
                <strong>{reason.kind}:</strong> {reason.detail}
              </li>
            ))}
            {assessment.detail && <li>{assessment.detail}</li>}
          </ul>
          <p className="calc-note">
            Magnitude 0.3.28 запускает только поддерживаемые семейства (Qwen 3.5–4, Gemma 4, LFM 2.5/3, Nemotron 3/3.5, Muse Glimmer, Inkling 2,
            DeepSeek V4.1, GLM-5.3, Ergo). Qwen3, Mixtral, Llama 3.1, Mistral 7B и Gemma 2 из справочного каталога он не запускает — для них
            остаётся справочная оценка dequant-reference, которая не выдаётся за Magnitude.
          </p>
          <p className="calc-actions calc-actions--inline">
            <button type="button" className="calc-card-action" onClick={() => onOpenReference(referenceHint)}>
              {hasReference ? 'Открыть справочный расчёт dequant-reference' : 'Открыть справочный расчёт'} <ArrowRight size={16} aria-hidden="true" />
            </button>
          </p>
        </section>
      )}

      {assessment.doesNotFit && assessment.shortfall && (
        <section className="calc-block calc-shortfall" aria-labelledby="magnitude-shortfall-title">
          <h3 id="magnitude-shortfall-title">
            <AlertTriangle size={17} aria-hidden="true" /> Чего не хватает
          </h3>
          <dl className="calc-facts">
            {assessment.shortfall.deficitBytes !== null && (
              <div>
                <dt>Дефицит памяти</dt>
                <dd>{formatBytes(assessment.shortfall.deficitBytes)}</dd>
              </div>
            )}
            {assessment.shortfall.contextLength !== null && (
              <div>
                <dt>Минимальный контекст</dt>
                <dd>{formatContext(assessment.shortfall.contextLength)}</dd>
              </div>
            )}
            {assessment.profileContext !== null && (
              <div>
                <dt>Профильный контекст</dt>
                <dd>{formatContext(assessment.profileContext)}</dd>
              </div>
            )}
          </dl>
          <p className="calc-note">
            Версия не помещается при профильном контексте модели. Для запуска на этом ПК уменьшите контекст или выберите другой квант —
            Magnitude рекомендует квант с пометкой «рекомендуется» в списке версий.
          </p>
        </section>
      )}

      <section className="calc-block" aria-labelledby="magnitude-memory-title">
        <h3 id="magnitude-memory-title">
          <MemoryStick size={17} aria-hidden="true" /> Память, контекст и размещение
        </h3>
        <dl className="calc-facts">
          <div>
            <dt>Модель и квант</dt>
            <dd>
              {model.name} · {version.label}
              {version.recommended && <span className="calc-sub">рекомендованный квант Magnitude для этого ПК</span>}
            </dd>
          </div>
          <div>
            <dt>Размер файлов / загрузка</dt>
            <dd>
              {formatBytes(version.sizeBytes)}
              <span className="calc-sub">скачать ≈ {formatBytes(version.downloadBytes)}</span>
            </dd>
          </div>
          <div>
            <dt>Обслуживаемый контекст</dt>
            <dd>
              {assessment.servedContext !== null ? formatContext(assessment.servedContext) : '—'}
              {assessment.profileContext !== null && assessment.servedContext !== null && assessment.servedContext < assessment.profileContext && (
                <span className="calc-sub">профильный максимум — {formatContext(assessment.profileContext)}</span>
              )}
            </dd>
          </div>
          <div>
            <dt>Резидентность</dt>
            <dd>
              {assessment.residency?.tag ?? '—'}
              {assessment.residency?.bank && (
                <span className="calc-sub">
                  экспертов {assessment.residency.bank.experts ?? '—'} · слотов {assessment.residency.bank.slots ?? '—'}
                  {assessment.residency.bank.coldExpertsTag ? ` · холодные: ${assessment.residency.bank.coldExpertsTag}` : ''}
                </span>
              )}
            </dd>
          </div>
        </dl>

        <MemoryFacts assessment={assessment} />

        {assessment.placement && (
          <>
            <h4>Размещение по данным Magnitude</h4>
            <dl className="calc-facts calc-facts--tight">
              <div>
                <dt>В VRAM</dt>
                <dd>{formatBytes(assessment.placement.deviceBytes)}</dd>
              </div>
              <div>
                <dt>В RAM</dt>
                <dd>{formatBytes(assessment.placement.hostBytes)}</dd>
              </div>
              <div>
                <dt>На диске</dt>
                <dd>{formatBytes(assessment.placement.diskBytes)}</dd>
              </div>
              <div>
                <dt>Поиск по диску</dt>
                <dd>{formatBytes(assessment.placement.lookupDiskBytes)}</dd>
              </div>
            </dl>
          </>
        )}

        <h4>Видеокарта и режим</h4>
        <GpuLine gpu={result.gpu} />
        {localGpuBlock && (
          <p className="calc-note">
            Видеокарта этого ПК по данным Magnitude: {localGpuBlock.name} · {formatGiBNumber(localGpuBlock.vramGB, 1)} ГБ.
          </p>
        )}
      </section>

      <section className="calc-block" aria-labelledby="magnitude-source-title">
        <h3 id="magnitude-source-title">
          <Info size={17} aria-hidden="true" /> Источник и ограничения
        </h3>
        <ModelSourceLine repo={result.repo} license={model.license} commit={model.commit} developer={model.developer} sourceUrl={model.sourceUrl} />
        <ul className="calc-list">
          <li>
            Данные: <code>{result.source.command}</code> · CLI Magnitude {result.source.cliVersion} · сервис {result.source.serviceUrl}.
          </li>
          <li>{result.source.note}</li>
        </ul>
        <ul className="calc-list">
          {result.notes.map(note => (
            <li key={note}>{note}</li>
          ))}
        </ul>
        <p className="calc-note">
          Проверено: {result.checkedAt}. Это настоящий результат Magnitude для этого ПК; он не смешивается с оценкой dequant-reference.
        </p>
        {model.supported && (
          <p className="calc-note">
            <Sparkles size={14} aria-hidden="true" /> Хотите сравнить с другой видеокартой? Выберите её в поле «Видеокарта» выше — для другой
            видеокарты будет показана справочная оценка dequant-reference, а не Magnitude.
          </p>
        )}
      </section>
    </article>
  )
}

/* ── Справочная оценка для другой видеокарты ─────────────────────────────── */

function GenericReferenceResult({ result, estimate }: { result: MagnitudeAssessReference; estimate: MagnitudeReferenceEstimate }) {
  const verdict = estimate.verdict
  return (
    <article
      className={`calc-result calc-result--reference calc-verdict--${verdict}`}
      aria-labelledby="reference-result-title"
      data-mode="reference"
    >
      <header className="calc-result-head">
        <div className="calc-result-title-wrap">
          <p className="kicker">Справочная оценка · dequant-reference · не Magnitude</p>
          <h2 id="reference-result-title">{estimate.verdictLabel}</h2>
        </div>
        <div className="calc-result-badges">
          <span className="calc-badge calc-badge--verdict">
            <VerdictGlyph verdict={verdict === 'fits' || verdict === 'fits_with_offload' ? 'fits' : verdict === 'does_not_fit' ? 'does_not_fit' : 'unsupported'} />
            {estimate.verdictLabel}
          </span>
          <span className="calc-badge calc-badge--engine">dequant-reference · не Magnitude</span>
          <span className="calc-badge calc-badge--source">другая видеокарта: {estimate.gpu.name}{estimate.gpu.kind === 'cpu' ? ' (CPU)' : ` · ${formatGiBNumber(estimate.gpu.vramGB, 1)} ГБ`}</span>
        </div>
      </header>

      <div className="calc-result-status" role="status" aria-live="polite">
        <p className="calc-summary">{estimate.summary}</p>
      </div>

      <div className="calc-notice calc-reference-note" role="note">
        <Info size={17} aria-hidden="true" />
        <span>
          <strong>{result.note}</strong> Magnitude 0.3.28 считает только для этого ПК; выбранная видеокарта — не этот ПК. Потребность в памяти
          взята из данных Magnitude для этого ПК, а проверка ёмкости выбранной видеокарты — справочная.
        </span>
      </div>

      <div className="calc-speed calc-speed--magnitude" role="note">
        <Gauge size={20} aria-hidden="true" />
        <div>
          <strong>{estimate.speed.reason}</strong>
          <p>{estimate.speed.note}</p>
        </div>
      </div>

      <section className="calc-block" aria-labelledby="reference-domains-title">
        <h3 id="reference-domains-title">
          <MemoryStick size={17} aria-hidden="true" /> Память выбранной конфигурации (справочно)
        </h3>
        <div className="calc-domains">
          {estimate.domains.map(domain => (
            <DomainBar key={domain.id} domain={domain} />
          ))}
        </div>
        <dl className="calc-facts calc-facts--tight">
          <div>
            <dt>Потребность модели</dt>
            <dd>
              {formatBytes(estimate.required.totalBytes)}
              <span className="calc-sub">
                {estimate.required.weightsBytes !== null ? `веса ${formatBytes(estimate.required.weightsBytes)}` : ''}
                {estimate.required.contextBytes !== null ? ` · контекст ${formatBytes(estimate.required.contextBytes)}` : ''}
                {estimate.required.overheadBytes !== null ? ` · накладные ${formatBytes(estimate.required.overheadBytes)}` : ''}
              </span>
            </dd>
          </div>
          <div>
            <dt>Системная RAM модели</dt>
            <dd>{formatBytes(estimate.required.systemMemoryBytes)}</dd>
          </div>
          <div>
            <dt>Загрузка на диск</dt>
            <dd>{formatBytes(estimate.required.diskBytes)}</dd>
          </div>
          <div>
            <dt>Основа данных</dt>
            <dd>
              {estimate.required.basis === 'magnitude-breakdown'
                ? 'разбивка Magnitude (веса/контекст/накладные)'
                : estimate.required.basis === 'magnitude-total'
                  ? 'итоговая память Magnitude'
                  : 'размер файлов + допущение накладных'}
            </dd>
          </div>
        </dl>
        <h4>Размещение (справочное правило)</h4>
        <p className="calc-note">
          <strong>{estimate.placement.label}.</strong> {estimate.placement.note}
        </p>
        <dl className="calc-facts calc-facts--tight">
          <div>
            <dt>Видеокарта этого ПК</dt>
            <dd>
              {estimate.local.gpuName ?? 'не обнаружена'}
              {estimate.local.vramGB !== null ? <span className="calc-sub">{formatGiBNumber(estimate.local.vramGB, 1)} ГБ · RAM {formatGiBNumber(estimate.local.ramGB, 1)} ГБ · диск {formatGiBNumber(estimate.local.diskFreeGB, 1)} ГБ</span> : null}
            </dd>
          </div>
          <div>
            <dt>Выбранная видеокарта</dt>
            <dd>
              {estimate.gpu.name}
              <span className="calc-sub">
                {estimate.gpu.kind === 'cpu' ? 'без видеокарты (CPU)' : `${formatGiBNumber(estimate.gpu.vramGB, 1)} ГБ`} · другая видеокарта, не этот ПК
              </span>
            </dd>
          </div>
        </dl>
      </section>

      {estimate.bottleneck && (
        <section className="calc-block calc-bottleneck" aria-labelledby="reference-bottleneck-title">
          <h3 id="reference-bottleneck-title">
            <AlertTriangle size={17} aria-hidden="true" /> Узкое место
          </h3>
          <p className="calc-bottleneck-title">{estimate.bottleneck.title}</p>
          <p className="calc-note">{estimate.bottleneck.detail}</p>
        </section>
      )}

      {(estimate.notes.length > 0 || result.notes.length > 0) && (
        <section className="calc-block" aria-labelledby="reference-notes-title">
          <h3 id="reference-notes-title">
            <Info size={17} aria-hidden="true" /> Что важно учитывать
          </h3>
          <ul className="calc-list">
            {[...result.notes, ...estimate.notes].map(note => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </section>
      )}

      <details className="calc-details calc-source">
        <summary>Правила справочной оценки и источник данных (dequant-reference, не Magnitude)</summary>
        <p className="calc-note">
          <strong>{estimate.source.description}</strong>
        </p>
        <p className="calc-note">Данные: {estimate.source.dataFrom}.</p>
        <h4>Правила пересчёта</h4>
        <ol className="calc-list">
          {estimate.assumptions.map(item => (
            <li key={item}>{item}</li>
          ))}
        </ol>
        <p className="calc-note">
          Модель:{' '}
          <a href={result.model.sourceUrl ?? `https://huggingface.co/${result.repo}`} target="_blank" rel="noreferrer">
            {result.repo} <ExternalLink size={12} aria-hidden="true" />
          </a>{' '}
          · {result.model.name} · {result.model.developer} · лицензия {result.model.license} · квант {result.versionInfo.label}.
        </p>
        <p className="calc-note">Проверено: {estimate.checkedAt}.</p>
      </details>
    </article>
  )
}

function ReferenceResult({ result, onOpenReference }: { result: MagnitudeAssessReference; onOpenReference: (hint?: ReferenceHint) => void }) {
  if (result.reference.kind === 'catalog') {
    const reference = result.reference
    return (
      <div className="calc-magnitude-reference" data-mode="reference">
        <div className="calc-reference-banner" role="note">
          <p className="kicker">Справочная оценка для выбранной видеокарты · dequant-reference · не Magnitude</p>
          <p className="calc-reference-banner-title">
            {result.gpu.name}
            {result.gpu.kind === 'cpu' ? ' (CPU)' : ` · ${formatGiBNumber(result.gpu.vramGB, 1)} ГБ`} — другая видеокарта, не этот ПК
          </p>
          <p className="calc-reference-banner-note">
            <strong>{result.note}</strong> Использован существующий справочный движок dequant-reference: модель {reference.variantId}, квантование{' '}
            {reference.quantizationId}
            {reference.quantizationApproximate ? ' (ближайшее квантование: точного для выбранной метки в справочном каталоге нет)' : ''}, контекст{' '}
            {formatContext(reference.contextTokens)}. Скорость для другой видеокарты не оценивается.
          </p>
          {result.notes.length > 0 && (
            <ul className="calc-list calc-reference-banner-list">
              {result.notes.map(note => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </div>
        <CalculatorResultView result={reference.result} calcSource="server" showMagnitudeCard={false} />
      </div>
    )
  }

  if (result.reference.kind === 'generic') {
    return <GenericReferenceResult result={result} estimate={result.reference.estimate} />
  }

  const reference = result.reference
  return (
    <article className="calc-result calc-result--reference calc-verdict--unsupported" aria-labelledby="reference-unavailable-title" data-mode="reference">
      <header className="calc-result-head">
        <div className="calc-result-title-wrap">
          <p className="kicker">Справочная оценка · dequant-reference · не Magnitude</p>
          <h2 id="reference-unavailable-title">Справочная оценка недоступна</h2>
        </div>
        <div className="calc-result-badges">
          <span className="calc-badge calc-badge--engine">dequant-reference · не Magnitude</span>
          <span className="calc-badge calc-badge--source">другая видеокарта: {result.gpu.name}</span>
        </div>
      </header>
      <div className="calc-result-status" role="status" aria-live="polite">
        <p className="calc-summary">{reference.reason}</p>
      </div>
      <div className="calc-notice calc-reference-note" role="note">
        <Info size={17} aria-hidden="true" />
        <span>
          <strong>{result.note}</strong> Для этой модели нет справочной оценки в каталоге dequant-reference; Magnitude для другой видеокарты не
          считает. Откройте вкладку «Справочный расчёт» и выберите модель из справочного каталога.
        </span>
      </div>
      <p className="calc-actions calc-actions--inline">
        <button
          type="button"
          className="calc-card-action"
          onClick={() =>
            onOpenReference({
              ...(reference.hintVariantId ? { variantId: reference.hintVariantId } : {}),
              ...(reference.hintQuantizationId ? { quantizationId: reference.hintQuantizationId } : {}),
              ...(result.gpu.kind !== 'cpu' ? { vramGB: Math.round(result.gpu.vramGB * 10) / 10 } : {}),
            })
          }
        >
          Открыть справочный расчёт <ArrowRight size={16} aria-hidden="true" />
        </button>
      </p>
    </article>
  )
}

/** Результат Magnitude-вкладки: реальный Magnitude для этого ПК или справочная оценка для другой видеокарты. */
export function MagnitudeResultView({ result, onOpenReference }: MagnitudeResultViewProps) {
  if (result.mode === 'magnitude') return <MagnitudeLocalResult result={result} onOpenReference={onOpenReference} />
  return <ReferenceResult result={result} onOpenReference={onOpenReference} />
}

/* ── Компактная сводка выбранной версии (в форме, до нажатия «Рассчитать») ─ */

export function MagnitudeVersionSummary({ assessment, label, recommended }: { assessment: MagnitudeVersionAssessment; label: string; recommended: boolean }) {
  const tone = assessment.tag === 'Fits' ? 'is-fits' : assessment.tag === 'DoesNotFit' ? 'is-does-not-fit' : 'is-unsupported'
  const speed = assessment.residency?.samples ?? []
  const peak = speed.length > 0 ? speed[0] : null
  return (
    <div className={`calc-version-summary ${tone}`} aria-live="polite">
      <div className="calc-version-summary-head">
        <span className="calc-badge calc-badge--engine">{label}</span>
        {recommended && <span className="calc-badge calc-badge--recommended">рекомендуется Magnitude</span>}
        <span className={`calc-version-verdict ${tone}`}>
          {assessment.tag === 'Fits' ? (
            <>
              <CheckCircle2 size={14} aria-hidden="true" /> Помещается
            </>
          ) : assessment.tag === 'DoesNotFit' ? (
            <>
              <XCircle size={14} aria-hidden="true" /> Не помещается
            </>
          ) : (
            <>
              <ShieldAlert size={14} aria-hidden="true" /> Не поддерживается
            </>
          )}
        </span>
      </div>
      {assessment.tag === 'Fits' && assessment.breakdown && (
        <p className="calc-version-summary-line">
          Память: <strong>{assessment.totalRequiredBytes !== null ? formatBytes(assessment.totalRequiredBytes) : '—'}</strong> · веса{' '}
          {formatBytes(assessment.breakdown.weightsBytes)} · контекст {formatBytes(assessment.breakdown.contextBytes)} · накладные{' '}
          {formatBytes(assessment.breakdown.overheadBytes)}
        </p>
      )}
      {assessment.tag === 'Fits' && assessment.servedContext !== null && (
        <p className="calc-version-summary-line">
          Контекст: <strong>{formatContext(assessment.servedContext)}</strong>
          {assessment.residency?.tag ? ` · резидентность ${assessment.residency.tag}` : ''}
          {assessment.placement ? ` · VRAM ${formatBytes(assessment.placement.deviceBytes)} / RAM ${formatBytes(assessment.placement.hostBytes)} / диск ${formatBytes(assessment.placement.diskBytes)}` : ''}
        </p>
      )}
      {assessment.tag === 'Fits' && peak && (
        <p className="calc-version-summary-line">
          Скорость: <strong>{formatSpeed(peak.tokensPerSecond)}</strong> при {formatContext(peak.contextTokens)} (оценка Magnitude для этого ПК, не
          замер генерации)
        </p>
      )}
      {assessment.tag === 'DoesNotFit' && (
        <p className="calc-version-summary-line">
          Не помещается при профильном контексте
          {assessment.shortfall?.contextLength != null ? `; минимальный контекст для запуска — ${formatContext(assessment.shortfall.contextLength)}` : ''}
          {assessment.shortfall?.deficitBytes != null ? `; дефицит ≈ ${formatBytes(assessment.shortfall.deficitBytes)}` : ''}.
        </p>
      )}
      {assessment.tag === 'Unsupported' && (
        <p className="calc-version-summary-line">
          Magnitude 0.3.28 не поддерживает эту модель{assessment.unsupportedReasons[0]?.detail ? `: ${assessment.unsupportedReasons[0].detail}` : ''}. Для
          неё остаётся справочная оценка dequant-reference.
        </p>
      )}
    </div>
  )
}
