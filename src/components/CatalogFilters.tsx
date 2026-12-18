import { useState } from 'react'
import { Check, ChevronDown, RotateCcw, SlidersHorizontal, X } from 'lucide-react'
import type { CatalogFilters, FilterGroupId, FilterGroupView } from '../lib/catalog'

const pluralRules = new Intl.PluralRules('ru-RU')

// Подпись количества («1 модель», «2 модели», «5 моделей») нужна и самой
// панели фильтров, и ModelsPage; выносить её в отдельный файл ради fast-refresh
// нецелесообразно, поэтому здесь точечное исключение.
// eslint-disable-next-line react-refresh/only-export-components -- helper используется в ModelsPage
export function modelsCountLabel(count: number) {
  const form = pluralRules.select(count)
  if (form === 'one') return `${count} модель`
  if (form === 'few') return `${count} модели`
  return `${count} моделей`
}

interface Props {
  groups: FilterGroupView[]
  filters: CatalogFilters
  resultCount: number
  activeCount: number
  idPrefix: string
  onToggle: (group: FilterGroupId, value: string) => void
  onReset: () => void
  includeUnverified?: boolean
  showUnverifiedToggle?: boolean
  onToggleUnverified?: () => void
  onApply?: () => void
  onClose?: () => void
}

export function CatalogFilters({ groups, filters, resultCount, activeCount, idPrefix, onToggle, onReset, includeUnverified, showUnverifiedToggle, onToggleUnverified, onApply, onClose }: Props) {
  const [expanded, setExpanded] = useState(false)
  const primaryGroups = groups.filter(group => group.primary)
  const secondaryGroups = groups.filter(group => !group.primary)
  const secondaryActive = secondaryGroups.some(group => filters[group.id].length > 0)
  const showSecondary = expanded || secondaryActive

  return <div className="filter-panel">
    <div className="filter-panel-head">
      <div>
        <p className="kicker"><SlidersHorizontal size={13} aria-hidden="true" /> Фильтры</p>
        <strong aria-live="polite">{modelsCountLabel(resultCount)}</strong>
      </div>
      {onClose && <button type="button" className="icon-button filter-close" onClick={onClose} aria-label="Закрыть фильтры"><X size={19} /></button>}
    </div>

    {primaryGroups.map(group => <FilterGroup key={group.id} group={group} filters={filters} idPrefix={idPrefix} onToggle={onToggle} />)}

    {secondaryGroups.length > 0 && <>
      <button type="button" className="filter-more" onClick={() => setExpanded(current => !current)} aria-expanded={showSecondary} aria-controls={`${idPrefix}-more`}>
        <span>{showSecondary && !secondaryActive ? 'Свернуть дополнительные фильтры' : `Ещё фильтры · ${secondaryGroups.length}`}</span>
        <ChevronDown size={16} className={showSecondary ? 'rotated' : ''} aria-hidden="true" />
      </button>
      {showSecondary && <div id={`${idPrefix}-more`} className="filter-more-body">
        {secondaryGroups.map(group => <FilterGroup key={group.id} group={group} filters={filters} idPrefix={idPrefix} onToggle={onToggle} />)}
      </div>}
    </>}

    {showUnverifiedToggle && onToggleUnverified && <div className="filter-optin-wrap">
      <label className={`filter-optin${includeUnverified ? ' is-checked' : ''}`}>
        <input type="checkbox" checked={Boolean(includeUnverified)} onChange={onToggleUnverified} />
        <span className="filter-check" aria-hidden="true">{includeUnverified && <Check size={13} />}</span>
        <span className="filter-optin-copy">
          <strong>Неподтверждённые бенчмарки — учитывать в поиске и фильтрах</strong>
          <small>В срезе нет подтверждённых Hub замеров: все 120 записей — без проверки Hub. Строгие фильтры по умолчанию учитывают только подтверждённые данные; включите, чтобы искать и фильтровать по неподтверждённым. На карточках они и так помечены «без проверки Hub».</small>
        </span>
      </label>
    </div>}

    <div className="filter-panel-actions">
      {activeCount > 0 && <button type="button" className="filter-reset" onClick={onReset}><RotateCcw size={15} aria-hidden="true" /> Сбросить фильтры</button>}
      {onApply && <button type="button" className="filter-apply" onClick={onApply}>Показать: {modelsCountLabel(resultCount)}</button>}
    </div>
  </div>
}

function FilterGroup({ group, filters, idPrefix, onToggle }: {
  group: FilterGroupView
  filters: CatalogFilters
  idPrefix: string
  onToggle: Props['onToggle']
}) {
  return <fieldset className="filter-group">
    <legend>{group.label}</legend>
    {group.hint && <p className="filter-hint">{group.hint}</p>}
    <div className="filter-options">
      {group.options.map(option => {
        const checked = filters[group.id].includes(option.value)
        const inputId = `${idPrefix}-${group.id}-${option.value}`
        return <label key={option.value} htmlFor={inputId} className={`filter-option${checked ? ' is-checked' : ''}${option.count === 0 && !checked ? ' is-zero' : ''}`}>
          <input
            id={inputId}
            type="checkbox"
            checked={checked}
            onChange={() => onToggle(group.id, option.value)}
          />
          <span className="filter-check" aria-hidden="true">{checked && <Check size={13} />}</span>
          <span className="filter-option-label">{option.label}</span>
          <span className="filter-option-count" aria-label={`${option.count} совпадений`}>{option.count}</span>
        </label>
      })}
    </div>
  </fieldset>
}
