import { Cpu, HardDrive, MemoryStick } from 'lucide-react'
import { formatBytes, formatPercent } from '../../lib/calculator/format.ts'

/** Минимальный набор полей домена памяти, общий для dequant-reference и справочной оценки Magnitude. */
export interface CalcDomainView {
  id: 'vram' | 'ram' | 'disk'
  label: string
  capacityBytes: number | null
  requiredBytes: number
  remainingBytes: number | null
  sharePercent: number | null
  status: 'fits' | 'short' | 'unused'
  note: string
}

export function DomainGlyph({ id, size = 16 }: { id: CalcDomainView['id']; size?: number }) {
  switch (id) {
    case 'vram':
      return <MemoryStick size={size} aria-hidden="true" />
    case 'ram':
      return <Cpu size={size} aria-hidden="true" />
    case 'disk':
      return <HardDrive size={size} aria-hidden="true" />
  }
}

/** Полоса домена памяти: требуется / ёмкость, статус и пояснение. */
export function DomainBar({ domain, label }: { domain: CalcDomainView; label?: string }) {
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
          {label ?? domain.label}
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
