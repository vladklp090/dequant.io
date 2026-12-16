import { useEffect, useRef } from 'react'
import { ArrowUpRight, X } from 'lucide-react'
import { editorialScore, scoreMeta, type ScoreKey } from '../data/models'
import { ModelLogo } from './ModelLogo'
import { useCatalog } from '../context/CatalogContext'

export function CompareDialog({ ids, weights, onClose, onRemove }: { ids: string[]; weights: Record<ScoreKey, number>; onClose: () => void; onRemove: (id: string) => void }) {
  const { models } = useCatalog()
  const selected = ids.map(id => models.find(model => model.id === id)!).filter(Boolean)
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    closeRef.current?.focus()
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; previous?.focus() }
  }, [onClose])

  return (
    <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <section className="compare-dialog" role="dialog" aria-modal="true" aria-labelledby="compare-title">
        <div className="dialog-header"><div><p className="kicker">До трёх участников</p><h2 id="compare-title">Личное сравнение</h2></div><button ref={closeRef} className="icon-button" onClick={onClose} aria-label="Закрыть сравнение"><X size={20} /></button></div>
        <div className="horizontal-scroll compare-scroll">
          <table className="compare-dialog-table" style={{ '--compare-count': selected.length } as React.CSSProperties}>
            <thead><tr><th>Критерий</th>{selected.map(model => <th key={model.id}><div className="compare-model-heading"><ModelLogo model={model} /><div><span>{model.company}</span><strong>{model.name}</strong></div></div><button onClick={() => onRemove(model.id)} aria-label={`Убрать ${model.shortName}`}><X size={14} /> Убрать</button></th>)}</tr></thead>
            <tbody>
              <tr className="compare-total"><th>Итоговый балл</th>{selected.map(model => <td key={model.id}>{editorialScore(model, weights)}</td>)}</tr>
              {scoreMeta.map(item => <tr key={item.key}><th>{item.short}</th>{selected.map(model => <td key={model.id}>{model.scores[item.key].toFixed(1)}</td>)}</tr>)}
              <tr><th>Цена доступа</th>{selected.map(model => <td key={model.id}>{model.price}</td>)}</tr>
              <tr><th>Контекст</th>{selected.map(model => <td key={model.id}>{model.context}</td>)}</tr>
              <tr><th>Локально</th>{selected.map(model => <td key={model.id}>{model.localLabel}</td>)}</tr>
              <tr><th>Лучше всего</th>{selected.map(model => <td key={model.id}>{model.bestFor}</td>)}</tr>
              <tr><th>Первоисточник</th>{selected.map(model => <td key={model.id}>{model.sources[0] ? <a href={model.sources[0].url} target="_blank" rel="noreferrer">{model.sources[0].label}<ArrowUpRight size={13} /></a> : 'Не указан'}</td>)}</tr>
            </tbody>
          </table>
        </div>
        <p className="dialog-note">Балл использует текущие веса из рейтинга. Сравнение сохраняется только до закрытия страницы; синхронизации между устройствами нет.</p>
      </section>
    </div>
  )
}
