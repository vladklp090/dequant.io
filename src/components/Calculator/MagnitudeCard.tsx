import { ArrowRight, CheckCircle2, ExternalLink, ShieldAlert, XCircle } from 'lucide-react'
import type { MagnitudeStatus } from '../../lib/calculator/types.ts'
import type { MagnitudeOverviewResponse } from '../../lib/calculator/magnitudeTypes.ts'

export interface MagnitudeCardProps {
  /** Статус отдельного бинарника magnitude-assess (старый адаптер). */
  status: MagnitudeStatus
  /** Статус настоящего Magnitude CLI 0.3.28 (из /api/calculator/magnitude/overview). */
  local?: MagnitudeOverviewResponse | null
  /** Перейти на вкладку «Magnitude» (настоящий расчёт). */
  onOpenMagnitude?: () => void
}

/**
 * Карточка Magnitude. Показывается на вкладке справочного расчёта и в
 * результате dequant-reference. Честно разделяет:
 *  - настоящий Magnitude 0.3.28 (локальный CLI/сервис, только этот ПК);
 *  - отдельный бинарник magnitude-assess из исследования (не собран в среде);
 *  - справочную оценку dequant-reference.
 */
export function MagnitudeCard({ status, local, onOpenMagnitude }: MagnitudeCardProps) {
  const localAvailable = Boolean(local?.available)
  const cli = local?.status
  const title = localAvailable
    ? `Magnitude ${local?.version ?? ''} доступен на этом ПК`
    : 'Magnitude недоступен'
  const reason = localAvailable
    ? local?.reason ?? 'CLI Magnitude найден, сервис отвечает; настоящий расчёт — на вкладке «Magnitude».'
    : local?.reason ?? status.reason

  return (
    <section className={`calc-explainer calc-magnitude-card ${localAvailable ? 'is-available' : 'is-unavailable'}`} aria-labelledby="calc-magnitude-title">
      <p className="kicker">Magnitude · {localAvailable ? 'настоящий расчёт доступен' : 'отдельный движок'}</p>
      <h2 id="calc-magnitude-title">{title}</h2>
      <p className="calc-magnitude-reason">{reason}</p>

      {localAvailable ? (
        <dl className="calc-facts">
          <div>
            <dt>Версия CLI</dt>
            <dd>
              <code>{local?.version ?? cli?.version ?? '—'}</code>
            </dd>
          </div>
          <div>
            <dt>Сервис</dt>
            <dd>
              {cli?.service.url ?? '127.0.0.1:10100'} · {cli?.service.running ? 'отвечает' : 'не проверялся'}
              {cli?.service.gpuName ? <span className="calc-sub">{cli.service.gpuName}</span> : null}
            </dd>
          </div>
          <div>
            <dt>CLI</dt>
            <dd>
              <code>{cli?.cli.path ?? 'magnitude'}</code>
              <span className="calc-sub">только этот ПК: hardware, devices, models recommend/show/search</span>
            </dd>
          </div>
          <div>
            <dt>Лицензия</dt>
            <dd>{status.license}</dd>
          </div>
        </dl>
      ) : (
        <dl className="calc-facts">
          <div>
            <dt>Ревизия (исследование)</dt>
            <dd>
              <code>{status.commit.slice(0, 12)}</code>{' '}
              <a href={`${status.repository}/tree/${status.commit}`} target="_blank" rel="noreferrer">
                исходники <ExternalLink size={12} aria-hidden="true" />
              </a>
            </dd>
          </div>
          <div>
            <dt>Лицензия</dt>
            <dd>{status.license}</dd>
          </div>
          <div>
            <dt>Сборка</dt>
            <dd>
              Rust {status.build.toolchain}: cargo {status.build.cargoFound ? 'найден' : 'не найден'}, rustc {status.build.rustcFound ? 'найден' : 'не найден'}
            </dd>
          </div>
          <div>
            <dt>Бинарник</dt>
            <dd>
              {status.binary.configured
                ? `${status.binary.path ?? 'путь не задан'}${status.binary.exists ? '' : ' (не найден)'}`
                : 'не задан (MAGNITUDE_ASSESS_BIN)'}
            </dd>
          </div>
        </dl>
      )}

      {localAvailable && onOpenMagnitude && (
        <p className="calc-magnitude-cta">
          <button type="button" className="calc-card-action" onClick={onOpenMagnitude}>
            Открыть настоящий расчёт Magnitude <ArrowRight size={16} aria-hidden="true" />
          </button>
        </p>
      )}

      {localAvailable && (
        <p className="calc-note">
          На вкладке «Magnitude» — реальные данные Magnitude 0.3.28 для этого ПК: рекомендованные модели, квантования, память, размещение и
          оценка скорости по измерениям Magnitude. Для другой видеокарты там же — справочная оценка dequant-reference.
        </p>
      )}
      {!localAvailable && local && (
        <p className="calc-note">
          Настоящий Magnitude CLI 0.3.28 сейчас недоступен ({local.reason ?? 'причина не указана'}). Справочная оценка dequant-reference ниже
          остаётся доступной и не выдаётся за Magnitude.
        </p>
      )}

      <details className="calc-details">
        <summary>Почему dequant-reference — не Magnitude и что нужно для настоящего расчёта</summary>
        {localAvailable ? (
          <>
            <p className="calc-note">
              Настоящий расчёт Magnitude выполняется локальным CLI {local?.version ?? '0.3.28'}: <code>magnitude hardware --json</code>,{' '}
              <code>magnitude devices list --json</code>, <code>magnitude models recommend --json</code>,{' '}
              <code>magnitude models show &lt;repo&gt; --json</code>. Magnitude оценивает только этот ПК и только поддерживаемые семейства
              (Qwen 3.5–4, Gemma 4, LFM 2.5/3, Nemotron 3/3.5, Muse Glimmer, Inkling 2, DeepSeek V4.1, GLM-5.3, Ergo). Qwen3, Mixtral, Llama
              3.1, Mistral 7B и Gemma 2 из справочного каталога Magnitude 0.3.28 не запускает — для них остаётся только dequant-reference.
            </p>
            <p className="calc-note">
              Скорость в ток/с — оценка Magnitude по измерениям на этом ПК, не замер генерации. Модели не скачиваются и не загружаются.
            </p>
          </>
        ) : (
          <>
            <ul className="calc-checks">
              {status.checks.map(check => (
                <li key={check.id} className={check.ok ? 'is-ok' : 'is-fail'}>
                  {check.ok ? <CheckCircle2 size={15} aria-hidden="true" /> : <XCircle size={15} aria-hidden="true" />}
                  <span>{check.detail}</span>
                </li>
              ))}
            </ul>
            <p className="calc-note">{status.build.note}</p>
            <p className="calc-note">
              Отдельный бинарник из исследования: <code>{status.invocation.usage}</code>
            </p>
            <p className="calc-note">{status.invocation.note}</p>
            {status.missingForAssess.length > 0 && (
              <p className="calc-note">
                Для старого бинарника magnitude-assess не хватает: <code>{status.missingForAssess.join('</code>, <code>')}</code>.
              </p>
            )}
            {status.notes.map(note => (
              <p className="calc-note" key={note}>
                {note}
              </p>
            ))}
          </>
        )}
      </details>

      <p className="calc-disclaimer">
        <ShieldAlert size={15} aria-hidden="true" />
        <span>
          {localAvailable ? (
            <>
              На этой вкладке показана справочная оценка <strong>dequant-reference</strong>, а не результат Magnitude. Настоящий расчёт
              Magnitude — на вкладке «Magnitude»: он считает только для этого ПК.
            </>
          ) : (
            <>
              Показанные в калькуляторе числа — оценка <strong>dequant-reference</strong>, а не результат Magnitude. Настоящий расчёт
              Magnitude недоступен: проверьте вкладку «Magnitude» и статус CLI/сервиса.
            </>
          )}
        </span>
      </p>
    </section>
  )
}
