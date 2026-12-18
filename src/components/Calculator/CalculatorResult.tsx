import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Gauge,
  HardDrive,
  HelpCircle,
  Info,
  MemoryStick,
  ShieldAlert,
  Sparkles,
  XCircle,
} from 'lucide-react'
import { getVariant } from '../../lib/calculator/catalog.ts'
import { formatBytes, formatContext, formatParams, formatPercent } from '../../lib/calculator/format.ts'
import type {
  Blocker,
  BottleneckInfo,
  CalculatorResult,
  Improvement,
  MemoryDomain,
  MissingParam,
  ModelEstimate,
  ModelVariant,
  PlacementInfo,
  StreamingCapability,
  StreamingReport,
  Verdict,
} from '../../lib/calculator/types.ts'
import { MagnitudeCard } from './MagnitudeCard.tsx'

const IMPROVEMENT_KIND_LABELS: Record<Improvement['kind'], string> = {
  quantization: 'Квантование',
  context: 'Контекст',
  'kv-cache': 'KV-кэш',
  memory: 'Память',
  storage: 'Накопитель',
  backend: 'Backend',
  streaming: 'Потоковая загрузка',
  model: 'Модель',
  measurement: 'Измерение',
}
const STREAMING_USED_LABELS: Record<StreamingReport['used'], string> = {
  none: 'не используется',
  mmap: 'mmap для чтения файла',
  'partial-offload': 'частичная выгрузка в RAM',
  unavailable: 'недоступно',
}
const STREAMING_ROWS: Array<{ key: 'mmap' | 'partialOffload' | 'expertOffloadToRam' | 'expertStreamFromDisk'; label: string }> = [
  { key: 'mmap', label: 'mmap файла весов' },
  { key: 'partialOffload', label: 'Частичная выгрузка весов в RAM' },
  { key: 'expertOffloadToRam', label: 'Выгрузка экспертов MoE в RAM' },
  { key: 'expertStreamFromDisk', label: 'Потоковая загрузка экспертов с диска' },
]

function VerdictGlyph({ verdict, size = 14 }: { verdict: Verdict; size?: number }) {
  switch (verdict) {
    case 'fits':
      return <CheckCircle2 size={size} aria-hidden="true" />
    case 'fits_with_offload':
      return <AlertTriangle size={size} aria-hidden="true" />
    case 'does_not_fit':
      return <XCircle size={size} aria-hidden="true" />
    case 'insufficient_data':
      return <HelpCircle size={size} aria-hidden="true" />
    case 'unsupported':
      return <ShieldAlert size={size} aria-hidden="true" />
  }
}

function DomainGlyph({ id, size = 16 }: { id: MemoryDomain['id']; size?: number }) {
  switch (id) {
    case 'vram':
      return <MemoryStick size={size} aria-hidden="true" />
    case 'ram':
      return <Cpu size={size} aria-hidden="true" />
    case 'disk':
      return <HardDrive size={size} aria-hidden="true" />
  }
}

function BottleneckGlyph({ resource, size = 17 }: { resource: BottleneckInfo['resource']; size?: number }) {
  switch (resource) {
    case 'vram':
      return <MemoryStick size={size} aria-hidden="true" />
    case 'ram':
      return <Cpu size={size} aria-hidden="true" />
    case 'disk':
      return <HardDrive size={size} aria-hidden="true" />
    case 'none':
      return <Info size={size} aria-hidden="true" />
  }
}

function DomainBar({ domain }: { domain: MemoryDomain }) {
  const percent = domain.sharePercent === null ? 0 : Math.min(100, domain.sharePercent)
  const over = domain.sharePercent !== null && domain.sharePercent > 100
  const statusText =
    domain.status === 'fits'
      ? domain.remainingBytes !== null
        ? `запас ${formatBytes(domain.remainingBytes)}`
        : 'помещается'
      : domain.status === 'short'
        ? domain.remainingBytes !== null
          ? `не хватает ${formatBytes(Math.abs(domain.remainingBytes))}`
          : 'не хватает'
        : 'не используется'
  const aria = `${domain.label}: ${statusText}; требуется ${formatBytes(domain.requiredBytes)}${domain.capacityBytes !== null ? ` из ${formatBytes(domain.capacityBytes)}` : ''}`
  return (
    <div className={`calc-domain calc-domain--${domain.status}`}>
      <div className="calc-domain-head">
        <span className="calc-domain-name">
          <DomainGlyph id={domain.id} />
          {domain.label}
        </span>
        <span className="calc-domain-values">
          {domain.capacityBytes === null
            ? formatBytes(domain.requiredBytes)
            : `${formatBytes(domain.requiredBytes)} из ${formatBytes(domain.capacityBytes)}${domain.sharePercent !== null ? ` · ${formatPercent(domain.sharePercent)}` : ''}`}
        </span>
      </div>
      <div className="calc-bar" role="img" aria-label={aria}>
        <span className={`calc-bar-fill${over ? ' is-over' : ''}`} style={{ width: `${over ? 100 : percent}%` }} />
      </div>
      <div className="calc-domain-foot">
        <span className="calc-domain-status">{statusText}</span>
        <span className="calc-domain-note">{domain.note}</span>
      </div>
    </div>
  )
}

function MissingBlock({ missing }: { missing: MissingParam[] }) {
  return (
    <section className="calc-block" aria-labelledby="calc-missing-title">
      <h3 id="calc-missing-title">
        <HelpCircle size={17} aria-hidden="true" /> Недостающие параметры
      </h3>
      <ul className="calc-missing">
        {missing.map(item => (
          <li key={item.field}>
            <strong>{item.label}</strong>
            <span>{item.hint}</span>
            <code>{item.field}</code>
          </li>
        ))}
      </ul>
    </section>
  )
}

function BlockersBlock({ blockers }: { blockers: Blocker[] }) {
  return (
    <section className="calc-block" aria-labelledby="calc-blockers-title">
      <h3 id="calc-blockers-title">
        <ShieldAlert size={17} aria-hidden="true" /> Почему конфигурация не поддерживается
      </h3>
      <ul className="calc-list calc-blockers">
        {blockers.map(blocker => (
          <li key={blocker.code}>{blocker.message}</li>
        ))}
      </ul>
    </section>
  )
}

function ModelBlock({ model, variant }: { model: ModelEstimate; variant?: ModelVariant }) {
  return (
    <section className="calc-block" aria-labelledby="calc-model-title">
      <h3 id="calc-model-title">Модель и квантование</h3>
      <p className="calc-model-name">
        <strong>{model.name}</strong>{' '}
        <a href={`https://huggingface.co/${model.repo}`} target="_blank" rel="noreferrer">
          {model.repo} <ExternalLink size={12} aria-hidden="true" />
        </a>
      </p>
      <dl className="calc-facts">
        <div>
          <dt>Архитектура</dt>
          <dd>{model.architecture === 'moe' ? `MoE · ${model.moe?.experts ?? '?'} экспертов, активны ${model.moe?.topK ?? '?'}` : 'Dense (плотная)'}</dd>
        </div>
        <div>
          <dt>Параметры</dt>
          <dd>
            {formatParams(model.params.total)} всего
            {model.moe ? ` · ${formatParams(model.moe.activeParams)} активных (оценка)` : ''}
          </dd>
        </div>
        <div>
          <dt>Квантование</dt>
          <dd>
            {model.quantization.label} · ~{model.quantization.bitsPerWeight} бит/параметр (оценка)
          </dd>
        </div>
        <div>
          <dt>Веса (оценка)</dt>
          <dd>
            {formatBytes(model.weightsBytes)}
            {model.moe ? ` · активная часть ≈ ${formatBytes(model.activeWeightBytes)}` : ''}
          </dd>
        </div>
        <div>
          <dt>KV-кэш (FP16)</dt>
          <dd>{model.contextTokens > 0 ? `${formatBytes(model.kvCacheBytes)} на ${formatContext(model.contextTokens)}` : 'не рассчитан: контекст не указан'}</dd>
        </div>
        <div>
          <dt>Контекст</dt>
          <dd>
            {model.contextTokens > 0 ? formatContext(model.contextTokens) : 'не указан'}
            {variant ? ` · максимум модели ${formatContext(variant.context.maxTokens)}` : ''}
          </dd>
        </div>
      </dl>
      {model.moe && <p className="calc-note">{model.moe.note}</p>}
      <p className="calc-note">{model.quantization.note}</p>
      <p className="calc-note">
        Источник:{' '}
        <a href={model.source.configUrl} target="_blank" rel="noreferrer">
          config.json <ExternalLink size={12} aria-hidden="true" />
        </a>{' '}
        ·{' '}
        <a href={model.source.apiUrl} target="_blank" rel="noreferrer">
          API Hugging Face <ExternalLink size={12} aria-hidden="true" />
        </a>{' '}
        · проверено {model.source.checkedAt} · ревизия <code>{model.source.repoRevision.slice(0, 12)}</code>
        {model.source.configAccess === 'mirror-public' ? ` · архитектура из публичного зеркала ${model.source.configRepo}` : ''}
      </p>
      {model.source.note && <p className="calc-note">{model.source.note}</p>}
      {variant && (
        <p className="calc-note">
          Лицензия: {variant.license.name} ·{' '}
          <a href={variant.license.url} target="_blank" rel="noreferrer">
            условия <ExternalLink size={12} aria-hidden="true" />
          </a>
        </p>
      )}
    </section>
  )
}

function MemoryBlock({ result }: { result: CalculatorResult }) {
  const memory = result.memory
  if (!memory) return null
  const { breakdown, loadPeak } = memory
  return (
    <section className="calc-block" aria-labelledby="calc-memory-title">
      <h3 id="calc-memory-title">Распределение памяти</h3>
      <div className="calc-domains">
        {memory.domains.map(domain => (
          <DomainBar key={domain.id} domain={domain} />
        ))}
      </div>
      <dl className="calc-facts calc-facts--tight">
        <div>
          <dt>Веса</dt>
          <dd>{formatBytes(breakdown.weightsBytes)}</dd>
        </div>
        <div>
          <dt>KV-кэш</dt>
          <dd>{formatBytes(breakdown.kvCacheBytes)}</dd>
        </div>
        <div>
          <dt>Состояние</dt>
          <dd>{breakdown.stateBytes === 0 ? '0 ГБ · нет рекуррентного состояния' : formatBytes(breakdown.stateBytes)}</dd>
        </div>
        <div>
          <dt>Накладные расходы</dt>
          <dd>
            {formatBytes(breakdown.overheadBytes)}
            <span className="calc-sub">
              runtime {formatBytes(breakdown.overheadParts.runtimeBaseBytes)} · буфер {formatBytes(breakdown.overheadParts.workspaceBytes)}
              {breakdown.overheadParts.hostReserveBytes > 0 ? ` · host ${formatBytes(breakdown.overheadParts.hostReserveBytes)}` : ''}
            </span>
          </dd>
        </div>
        <div>
          <dt>Итого к памяти</dt>
          <dd>{formatBytes(breakdown.totalRequiredBytes)}</dd>
        </div>
      </dl>
      {loadPeak && (
        <div className="calc-peak">
          <h4>Пик загрузки</h4>
          <dl className="calc-facts calc-facts--tight">
            <div>
              <dt>Чтение с диска</dt>
              <dd>{formatBytes(loadPeak.diskReadBytes)}</dd>
            </div>
            <div>
              <dt>Пик RAM</dt>
              <dd>{formatBytes(loadPeak.ramPeakBytes)}</dd>
            </div>
            <div>
              <dt>Пик VRAM</dt>
              <dd>{formatBytes(loadPeak.vramPeakBytes)}</dd>
            </div>
          </dl>
          <p className="calc-note">{loadPeak.note}</p>
        </div>
      )}
      <p className="calc-note">{memory.note}</p>
      <p className="calc-note">{breakdown.note}</p>
    </section>
  )
}

function PlacementBlock({ placement }: { placement: PlacementInfo }) {
  const kvLabel = placement.kvDomain === 'vram' ? 'в VRAM' : placement.kvDomain === 'ram' ? 'в RAM' : placement.kvDomain === 'unified' ? 'в единой памяти' : '—'
  return (
    <section className="calc-block" aria-labelledby="calc-placement-title">
      <h3 id="calc-placement-title">Размещение</h3>
      <dl className="calc-facts">
        <div>
          <dt>Основной режим</dt>
          <dd>{placement.label}</dd>
        </div>
        <div>
          <dt>Веса в VRAM</dt>
          <dd>{formatBytes(placement.vramWeightBytes)}</dd>
        </div>
        <div>
          <dt>Веса в RAM</dt>
          <dd>{formatBytes(placement.ramWeightBytes)}</dd>
        </div>
        <div>
          <dt>KV-кэш</dt>
          <dd>{kvLabel}</dd>
        </div>
      </dl>
      <ul className="calc-list">
        {placement.notes.map(note => (
          <li key={note}>{note}</li>
        ))}
      </ul>
    </section>
  )
}

function BottleneckBlock({ bottleneck }: { bottleneck: BottleneckInfo }) {
  return (
    <section className={`calc-block calc-bottleneck calc-bottleneck--${bottleneck.resource}`} aria-labelledby="calc-bottleneck-title">
      <h3 id="calc-bottleneck-title">
        <BottleneckGlyph resource={bottleneck.resource} /> Узкое место
      </h3>
      <p className="calc-bottleneck-title">{bottleneck.title}</p>
      <p className="calc-note">{bottleneck.detail}</p>
    </section>
  )
}

function CapabilityRow({ label, capability }: { label: string; capability: StreamingCapability }) {
  return (
    <div className={`calc-capability ${capability.supported ? 'is-supported' : 'is-unsupported'}`}>
      <div className="calc-capability-head">
        <span className="calc-capability-name">{label}</span>
        <span className="calc-badge calc-badge--capability">{capability.supported ? 'поддерживается' : 'недоступно'}</span>
      </div>
      <p className="calc-note">{capability.reason}</p>
    </div>
  )
}

function StreamingBlock({ streaming }: { streaming: StreamingReport }) {
  return (
    <section className="calc-block" aria-labelledby="calc-streaming-title">
      <h3 id="calc-streaming-title">Потоковая загрузка и backend</h3>
      <p className="calc-note">
        Запрошено: <strong>{streaming.requestedLabel}</strong> · используется: <strong>{STREAMING_USED_LABELS[streaming.used]}</strong>
      </p>
      <div className="calc-capabilities">
        {STREAMING_ROWS.map(row => (
          <CapabilityRow key={row.key} label={row.label} capability={streaming[row.key]} />
        ))}
      </div>
      {streaming.notes.length > 0 && (
        <ul className="calc-list">
          {streaming.notes.map(note => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </section>
  )
}

function ImprovementsBlock({ improvements }: { improvements: Improvement[] }) {
  return (
    <section className="calc-block" aria-labelledby="calc-improvements-title">
      <h3 id="calc-improvements-title">
        <Sparkles size={17} aria-hidden="true" /> Что улучшить
      </h3>
      <ol className="calc-improvements">
        {improvements.map((item, index) => (
          <li key={item.id} className={item.recommended ? 'is-recommended' : ''}>
            <span className="calc-improvement-index">{String(index + 1).padStart(2, '0')}</span>
            <div>
              <div className="calc-improvement-head">
                <strong>{item.title}</strong>
                <span className="calc-kind">{IMPROVEMENT_KIND_LABELS[item.kind]}</span>
                {item.recommended && <span className="calc-badge calc-badge--recommended">меняет исход</span>}
              </div>
              <p className="calc-note">{item.detail}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

function WarningsBlock({ warnings }: { warnings: string[] }) {
  return (
    <section className="calc-block" aria-labelledby="calc-warnings-title">
      <h3 id="calc-warnings-title">
        <Info size={17} aria-hidden="true" /> Что важно учитывать
      </h3>
      <ul className="calc-list calc-warnings">
        {warnings.map(warning => (
          <li key={warning}>{warning}</li>
        ))}
      </ul>
    </section>
  )
}

function SourceBlock({ result }: { result: CalculatorResult }) {
  return (
    <details className="calc-details calc-source">
      <summary>Источник оценки и допущения (dequant-reference, не Magnitude)</summary>
      <p className="calc-note">
        <strong>{result.source.label}</strong>
      </p>
      <p className="calc-note">{result.source.description}</p>
      <p className="calc-note">{result.source.disclaimer}</p>
      <h4>Как считается</h4>
      <ol className="calc-list">
        {result.source.method.map(item => (
          <li key={item}>{item}</li>
        ))}
      </ol>
      <h4>Допущения</h4>
      <ul className="calc-list">
        {result.assumptions.map(item => (
          <li key={item.id}>{item.text}</li>
        ))}
      </ul>
      <p className="calc-note">Данные каталога проверены {result.source.catalogCheckedAt}.</p>
    </details>
  )
}

export interface CalculatorResultViewProps {
  result: CalculatorResult
  calcSource: 'server' | 'client'
}

/** Полный результат оценки: вердикт, память, размещение, узкое место, улучшения, источник. */
export function CalculatorResultView({ result, calcSource }: CalculatorResultViewProps) {
  const variant = result.model ? getVariant(result.model.variantId) : undefined
  return (
    <article className={`calc-result calc-verdict--${result.verdict}`} aria-labelledby="calc-result-title">
      <header className="calc-result-head">
        <div className="calc-result-title-wrap">
          <p className="kicker">Результат · dequant-reference</p>
          <h2 id="calc-result-title">{result.verdictLabel}</h2>
        </div>
        <div className="calc-result-badges">
          <span className="calc-badge calc-badge--verdict">
            <VerdictGlyph verdict={result.verdict} />
            {result.verdictLabel}
          </span>
          <span className="calc-badge calc-badge--engine">dequant-reference · не Magnitude</span>
          <span className="calc-badge calc-badge--source">{calcSource === 'server' ? 'расчёт на сервере' : 'локальный расчёт в браузере'}</span>
        </div>
      </header>

      <div className="calc-result-status" role="status" aria-live="polite">
        <p className="calc-summary">{result.summary}</p>
      </div>

      <div className="calc-speed" role="note">
        <Gauge size={20} aria-hidden="true" />
        <div>
          <strong>{result.speed.reason}</strong>
          <p>{result.speed.note}</p>
        </div>
      </div>

      {result.missing.length > 0 && <MissingBlock missing={result.missing} />}
      {result.blockers.length > 0 && <BlockersBlock blockers={result.blockers} />}
      {result.model && <ModelBlock model={result.model} variant={variant} />}
      {result.memory && <MemoryBlock result={result} />}
      {result.placement && <PlacementBlock placement={result.placement} />}
      {result.bottleneck && <BottleneckBlock bottleneck={result.bottleneck} />}
      {result.streaming && <StreamingBlock streaming={result.streaming} />}
      {result.improvements.length > 0 && <ImprovementsBlock improvements={result.improvements} />}
      {result.warnings.length > 0 && <WarningsBlock warnings={result.warnings} />}
      <SourceBlock result={result} />
      <MagnitudeCard status={result.magnitude} />
    </article>
  )
}
