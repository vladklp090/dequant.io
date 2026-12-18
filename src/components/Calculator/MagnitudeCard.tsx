import { CheckCircle2, ExternalLink, ShieldAlert, XCircle } from 'lucide-react'
import type { MagnitudeStatus } from '../../lib/calculator/types.ts'

/**
 * Карточка статуса Magnitude. Показывается и до расчёта, и в результате.
 * Честно отделяет Magnitude от справочной оценки dequant-reference.
 */
export function MagnitudeCard({ status }: { status: MagnitudeStatus }) {
  return (
    <section className={`calc-explainer calc-magnitude-card ${status.available ? 'is-available' : 'is-unavailable'}`} aria-labelledby="calc-magnitude-title">
      <p className="kicker">Magnitude · отдельный движок</p>
      <h2 id="calc-magnitude-title">
        {status.available ? 'Бинарник magnitude-assess найден' : 'Magnitude недоступен'}
      </h2>
      <p className="calc-magnitude-reason">{status.reason}</p>

      <dl className="calc-facts">
        <div>
          <dt>Ревизия</dt>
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

      <details className="calc-details">
        <summary>Почему Magnitude не используется и что нужно для запуска</summary>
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
          Реальный вызов: <code>{status.invocation.usage}</code>
        </p>
        <p className="calc-note">{status.invocation.note}</p>
        {status.missingForAssess.length > 0 && (
          <p className="calc-note">
            Для реальной оценки не хватает: <code>{status.missingForAssess.join('</code>, <code>')}</code>.
          </p>
        )}
        {status.notes.map(note => (
          <p className="calc-note" key={note}>{note}</p>
        ))}
      </details>

      <p className="calc-disclaimer">
        <ShieldAlert size={15} aria-hidden="true" />
        <span>
          Показанные в калькуляторе числа — оценка <strong>dequant-reference</strong>, а не результат Magnitude.
          Magnitude оценивает GGUF по измеренным ExecutorCosts (kernel cache) и в этой среде не собран и не запущен.
        </span>
      </p>
    </section>
  )
}
