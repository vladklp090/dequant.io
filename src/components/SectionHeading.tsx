export function SectionHeading({ index, eyebrow, title, description, aside }: { index: string; eyebrow: string; title: string; description: string; aside?: React.ReactNode }) {
  return (
    <div className="section-heading">
      <div className="section-number">{index}</div>
      <div className="section-title-wrap">
        <p className="kicker">{eyebrow}</p>
        <h2>{title}</h2>
        <p className="section-description">{description}</p>
      </div>
      {aside && <div className="section-aside">{aside}</div>}
    </div>
  )
}

export function EvidenceBadge({ level }: { level: 'high' | 'medium' | 'limited' }) {
  const labels = { high: 'сильная база', medium: 'средняя база', limited: 'мало данных' }
  return <span className={`evidence-badge ${level}`} title="Полнота официальных и независимых данных">{labels[level]}</span>
}

export function ScoreBar({ value, label }: { value: number; label: string }) {
  return (
    <div className="score-bar-row">
      <span>{label}</span>
      <div className="score-track" aria-hidden="true"><i style={{ width: `${value * 10}%` }} /></div>
      <strong>{value.toFixed(1)}</strong>
    </div>
  )
}
