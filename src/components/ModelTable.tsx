import { ArrowUpRight, Check, ChevronDown, Plus, SlidersHorizontal } from 'lucide-react'
import type { ReactNode } from 'react'
import { editorialScore, scoreMeta, type AIModel, type ScoreKey } from '../data/models'
import { EvidenceBadge, ScoreBar, SectionHeading } from './SectionHeading'
import { ModelLogo } from './ModelLogo'

interface Ranked { model: AIModel; score: number }
interface Props {
  visible: Ranked[]
  allRanked: Ranked[]
  weights: Record<ScoreKey, number>
  expandedId: string | null
  setExpandedId: (id: string | null) => void
  selectedIds: string[]
  toggleSelected: (id: string) => void
  onReset: () => void
  toolbar?: ReactNode
}

function ModelDetails({ model }: { model: AIModel }) {
  return (
    <div className="model-details">
      <div className="detail-verdict"><span className="mini-label">Редакционный вывод</span><p>{model.verdict}</p><div className="tag-row"><span>{model.accessLabel}</span><span>{model.context}</span><span>{model.localLabel}</span></div></div>
      <div className="detail-scores">{scoreMeta.map(item => <ScoreBar key={item.key} value={model.scores[item.key]} label={item.short} />)}</div>
      <div className="detail-list"><span className="mini-label">Сильные стороны</span><ul>{model.strengths.map(item => <li key={item}><Check size={15} />{item}</li>)}</ul></div>
      <div className="detail-list limitations"><span className="mini-label">Ограничения и оговорки</span><ul>{model.limitations.map(item => <li key={item}><Plus size={15} />{item}</li>)}</ul></div>
      <div className="detail-facts"><div><span>Тариф и доступ</span><strong>{model.plan}</strong><p>{model.price}</p></div><div><span>Квоты</span><p>{model.quota}</p></div><div><span>Файлы</span><p>{model.fileLimit}</p></div><div><span>API</span><p>{model.api ? `$${model.api.input} / $${model.api.output} за 1M input/output${model.api.note ? ` • ${model.api.note}` : ''}` : 'Нет сопоставимого публичного API у выбранной конфигурации'}</p></div></div>
      <div className="detail-local"><span className="mini-label">Локальный запуск</span><p>{model.localDetail}</p></div>
      <div className="inline-sources"><span>Проверить первоисточники:</span>{model.sources.map(source => <a key={source.url} href={source.url} target="_blank" rel="noreferrer">{source.label}<ArrowUpRight size={13} /></a>)}</div>
    </div>
  )
}

export function ModelTable({ visible, allRanked, weights, expandedId, setExpandedId, selectedIds, toggleSelected, onReset, toolbar }: Props) {
  const rankOf = (id: string) => allRanked.findIndex(item => item.model.id === id) + 1
  const toggleDetails = (id: string) => setExpandedId(expandedId === id ? null : id)
  return (
    <section className="section" id="compare">
      <SectionHeading index="02" eyebrow="Единый sourced dataset" title="Сравнительная матрица" description="Фильтры и сортировка ниже относятся именно к этой таблице. Раскройте строку, чтобы увидеть квоты, ограничения, локальный deployment и ссылки для конкретной модели." />
      <div className="matrix-toolbar" aria-label="Фильтры и сортировка сравнительной матрицы">
        <span className="matrix-toolbar-label"><SlidersHorizontal size={15} aria-hidden="true" /> Фильтры</span>
        {toolbar}
        <span className="result-count">{visible.length} из {allRanked.length}</span>
      </div>
      {visible.length === 0 ? <div className="empty-state"><strong>Ничего не найдено</strong><p>Попробуйте другое название или сбросьте фильтры.</p><button className="outline-button" onClick={onReset}>Сбросить фильтры</button></div> : <>
        <div className="desktop-table-wrap">
          <table className="model-table">
            <thead><tr><th aria-label="Сравнить" /><th>№</th><th>Модель / доступ</th><th>Входная цена</th><th>Балл</th><th>Интеллект</th><th>Игры</th><th>Локально</th><th>Данные</th><th aria-label="Подробнее" /></tr></thead>
            <tbody>{visible.map(({ model, score }, index) => {
              const selected = selectedIds.includes(model.id)
              const expanded = expandedId === model.id
              return [
                <tr key={model.id} className={expanded ? 'expanded-row' : ''} id={`model-${model.id}`} style={{ '--row-index': Math.min(index, 9) } as React.CSSProperties}>
                  <td><button className={`compare-check ${selected ? 'selected' : ''}`} onClick={() => toggleSelected(model.id)} disabled={!selected && selectedIds.length >= 3} aria-label={`${selected ? 'Убрать' : 'Добавить'} ${model.shortName} ${selected ? 'из' : 'в'} сравнения`}>{selected && <Check size={14} />}</button></td>
                  <td className="rank-cell">{String(rankOf(model.id)).padStart(2, '0')}</td>
                  <td><button className="model-name-button" onClick={() => toggleDetails(model.id)}><ModelLogo model={model} /><span className="model-name-copy"><span>{model.company}</span><strong>{model.name}</strong><small>{model.accessLabel}</small></span></button></td>
                  <td><strong className="price-cell">{model.price}</strong><small>{model.plan}</small></td>
                  <td className="big-score">{score}</td>
                  <td>{model.scores.intelligence.toFixed(1)}</td><td>{model.scores.gameDev.toFixed(1)}</td>
                  <td><span className={`local-pill tier-${model.localTier}`}>{model.localLabel}</span></td>
                  <td><EvidenceBadge level={model.evidence} /></td>
                  <td><button className="expand-button" onClick={() => toggleDetails(model.id)} aria-expanded={expanded} aria-label={`${expanded ? 'Скрыть' : 'Показать'} детали ${model.shortName}`}><ChevronDown className={expanded ? 'rotated' : ''} size={18} /></button></td>
                </tr>,
                expanded && <tr key={`${model.id}-details`} className="details-row"><td colSpan={10}><ModelDetails model={model} /></td></tr>,
              ]
            })}</tbody>
          </table>
        </div>
        <div className="mobile-model-list">
          {visible.map(({ model, score }, index) => {
            const selected = selectedIds.includes(model.id)
            const expanded = expandedId === model.id
            return <article key={model.id} id={`mobile-model-${model.id}`} className="mobile-model-card" style={{ '--row-index': Math.min(index, 9) } as React.CSSProperties}>
              <div className="mobile-card-top"><span className="rank-cell">{String(rankOf(model.id)).padStart(2, '0')}</span><div className="mobile-card-identity"><ModelLogo model={model} /><div><span>{model.company}</span><h3>{model.name}</h3></div></div><strong className="big-score">{score}</strong></div>
              <p className="mobile-best">{model.bestFor}</p>
              <div className="mobile-facts"><span>{model.price}</span><span>{model.context}</span><span>{model.localLabel}</span><EvidenceBadge level={model.evidence} /></div>
              <div className="mobile-card-actions"><button className={`outline-button ${selected ? 'selected' : ''}`} onClick={() => toggleSelected(model.id)} disabled={!selected && selectedIds.length >= 3}>{selected ? <Check size={16} /> : <Plus size={16} />}{selected ? 'В сравнении' : 'Сравнить'}</button><button className="text-button" onClick={() => toggleDetails(model.id)} aria-expanded={expanded}>Детали <ChevronDown className={expanded ? 'rotated' : ''} size={17} /></button></div>
              {expanded && <ModelDetails model={model} />}
            </article>
          })}
        </div>
      </>}
      <p className="table-footnote">Балл пересчитан с текущими весами: сумма всех весов = {Object.values(weights).reduce((a, b) => a + b, 0)}. Пример независимой проверки формулы для первой строки: {allRanked[0] ? `${allRanked[0].model.shortName} = ${editorialScore(allRanked[0].model, weights)}` : '—'}.</p>
    </section>
  )
}
