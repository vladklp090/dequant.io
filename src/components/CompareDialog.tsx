import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, Check, X } from 'lucide-react'
import { editorialScore, scoreMeta, type ScoreKey } from '../data/models'
import { modelTasks } from '../data/onlineModels'
import {
  buildEditorialItems, buildOnlineItems, editorialTasksFor, findCatalogItem, formatDateRu,
  type CatalogItem,
} from '../lib/catalog'
import { useCatalog } from '../context/CatalogContext'
import { useOnlineModels } from '../hooks/useOnlineModels'
import { ModelLogo } from './ModelLogo'

const focusableSelector = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
const MISSING = 'Нет данных'

/** Ключ выбора в App: редакционная модель — model.id, онлайн-модель — uid (online:<id>). */
function selectionKey(item: CatalogItem) {
  return item.source === 'editorial' ? item.id : item.uid
}

/** Короткая подпись для кнопок и aria-label. */
function shortLabel(item: CatalogItem) {
  return item.source === 'editorial' ? item.model.shortName : item.model.id
}

function catalogName(item: CatalogItem) {
  return item.source === 'editorial' ? item.model.name : item.model.id
}

function catalogCompany(item: CatalogItem) {
  return item.source === 'editorial' ? item.model.company : item.owner
}

function tasksLabel(item: CatalogItem) {
  const tasks = item.source === 'editorial' ? editorialTasksFor(item.model) : item.model.tasks
  return tasks.map(task => modelTasks[task]).join(', ')
}

function benchmarkLabel(item: CatalogItem) {
  if (item.source === 'editorial' || !item.model.results.length) return MISSING
  const numberFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 })
  return item.model.results
    .map(result => `${result.name}: ${numberFormat.format(result.value)}% · №${result.rank} · ${result.verified ? 'подтверждён Hub' : 'без проверки Hub'}`)
    .join('; ')
}

function appearedLabel(item: CatalogItem) {
  return item.source === 'online' ? formatDateRu(item.model.createdAt) : MISSING
}

interface CompareRow {
  key: string
  label: string
  values: string[]
  className?: string
  render: (value: string, item: CatalogItem) => React.ReactNode
}

function Missing() {
  return <span className="compare-missing">{MISSING}</span>
}

function valueCell(value: string) {
  return value === MISSING ? <Missing /> : value
}

export function CompareDialog({
  ids,
  weights,
  onClose,
  onRemove,
  onClear,
}: {
  ids: string[]
  weights: Record<ScoreKey, number>
  onClose: () => void
  onRemove: (id: string) => void
  onClear: () => void
}) {
  const { models } = useCatalog()
  const { snapshot } = useOnlineModels()
  // Сравнивать можно и редакционные модели, и модели онлайн-среза: ключи
  // приходят из App, а записи резолвим из обоих источников каталога.
  const allItems = useMemo(
    () => [...buildEditorialItems(models), ...buildOnlineItems(snapshot)],
    [models, snapshot],
  )
  const selected = useMemo(
    () => ids.map(id => findCatalogItem(allItems, id)).filter((item): item is CatalogItem => Boolean(item)),
    [ids, allItems],
  )
  const [differencesOnly, setDifferencesOnly] = useState(false)
  const [pairKey, setPairKey] = useState<string | null>(null)
  const dialogRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  const pairs = useMemo(() => {
    if (selected.length !== 3) return []
    return [
      [selected[0], selected[1]],
      [selected[0], selected[2]],
      [selected[1], selected[2]],
    ] as const
  }, [selected])

  const activePair = useMemo(() => {
    if (!pairKey || selected.length !== 3) return null
    const [first, second] = pairKey.split('|')
    const matched = selected.filter(model => selectionKey(model) === first || selectionKey(model) === second)
    return matched.length === 2 ? matched : null
  }, [pairKey, selected])

  const shown = activePair ?? selected

  const rows = useMemo<CompareRow[]>(() => {
    const result: CompareRow[] = [
      {
        key: 'total',
        label: 'Итоговый балл',
        values: shown.map(model => model.source === 'editorial' ? String(editorialScore(model.model, weights)) : MISSING),
        className: 'compare-total',
        render: value => valueCell(value),
      },
      ...scoreMeta.map(item => ({
        key: item.key,
        label: item.short,
        values: shown.map(model => model.source === 'editorial' ? model.model.scores[item.key].toFixed(1) : MISSING),
        render: (value: string) => valueCell(value),
      })),
      {
        key: 'tasks',
        label: 'Задачи',
        values: shown.map(tasksLabel),
        render: value => valueCell(value),
      },
      {
        key: 'price',
        label: 'Цена доступа',
        values: shown.map(model => model.source === 'editorial' ? model.model.price : MISSING),
        render: value => valueCell(value),
      },
      {
        key: 'context',
        label: 'Контекст',
        values: shown.map(model => model.source === 'editorial' ? model.model.context : MISSING),
        render: value => valueCell(value),
      },
      {
        key: 'local',
        label: 'Локально',
        values: shown.map(model => model.source === 'editorial' ? model.model.localLabel : MISSING),
        render: value => valueCell(value),
      },
      {
        key: 'bestFor',
        label: 'Лучше всего',
        values: shown.map(model => model.source === 'editorial' ? model.model.bestFor : MISSING),
        render: value => valueCell(value),
      },
      {
        key: 'benchmark',
        label: 'Бенчмарк',
        values: shown.map(benchmarkLabel),
        render: value => valueCell(value),
      },
      {
        key: 'appeared',
        label: 'Дата появления',
        values: shown.map(appearedLabel),
        render: value => valueCell(value),
      },
      {
        key: 'source',
        label: 'Первоисточник',
        values: shown.map(model => model.source === 'online' ? `https://huggingface.co/${model.model.id}` : model.model.sources[0]?.url ?? ''),
        render: (_value, model) => {
          if (model.source === 'online') {
            // В ссылке показываем идентификатор модели: иначе у разных онлайн-моделей
            // видимый текст совпадает («Hugging Face Hub»), и строка «Первоисточник»
            // выглядит одинаковой, хотя URL разные (счётчик отличий считает по URL).
            return <a href={`https://huggingface.co/${model.model.id}`} target="_blank" rel="noreferrer">Hugging Face · {model.model.id}<ArrowUpRight size={13} /></a>
          }
          const source = model.model.sources[0]
          return source
            ? <a href={source.url} target="_blank" rel="noreferrer">{source.label}<ArrowUpRight size={13} /></a>
            : 'Не указан'
        },
      },
    ]
    return result
  }, [shown, weights])

  const differingRows = useMemo(
    () => rows.filter(row => new Set(row.values).size > 1),
    [rows],
  )
  const missingRows = useMemo(
    () => rows.filter(row => row.values.every(value => value === MISSING)),
    [rows],
  )
  const visibleRows = differencesOnly ? differingRows : rows
  const canCompare = selected.length >= 2

  useEffect(() => {
    if (ids.length === 0) onClose()
  }, [ids.length, onClose])

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const previousBodyOverflow = document.body.style.overflow
    const previousHtmlOverflow = document.documentElement.style.overflow
    closeRef.current?.focus()
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }
      if (event.key !== 'Tab' || !dialogRef.current) return
      const focusables = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(focusableSelector))
        .filter(element => element.offsetParent !== null || element === document.activeElement)
      if (!focusables.length) {
        event.preventDefault()
        closeRef.current?.focus()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      const activeInside = dialogRef.current.contains(document.activeElement)
      if (event.shiftKey && (!activeInside || document.activeElement === first || document.activeElement === dialogRef.current)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (!activeInside || document.activeElement === last)) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousBodyOverflow
      document.documentElement.style.overflow = previousHtmlOverflow
      // Возвращаем фокус туда, откуда открыли сравнение. Если исходная кнопка
      // исчезла или стала недоступна (например, после «Очистить всё» трей скрыт,
      // а при одной оставшейся модели «Сравнить» disabled) — на поиск каталога.
      const fallback = document.querySelector<HTMLElement>('.catalog-search input')
      const previousUsable = Boolean(previous && previous.isConnected && !(previous as HTMLButtonElement).disabled)
      const target = previousUsable ? previous : fallback
      window.requestAnimationFrame(() => target?.focus({ preventScroll: true }))
    }
  }, [onClose])

  // После удаления модели из шапки столбца кнопка «Убрать» исчезает вместе с
  // фокусом — возвращаем его в диалог, чтобы фокус-трап не начинался с body.
  useEffect(() => {
    if (!dialogRef.current) return
    if (dialogRef.current.contains(document.activeElement)) return
    const fallback = selected.length > 0 ? dialogRef.current.querySelector<HTMLElement>('.compare-dialog-head-actions button:last-child') : null
    ;(fallback ?? closeRef.current)?.focus()
  }, [selected.length])

  const handleClear = () => {
    onClear()
    onClose()
  }

  return (
    <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <section ref={dialogRef} className="compare-dialog" role="dialog" aria-modal="true" aria-labelledby="compare-title" tabIndex={-1}>
        <div className="dialog-header">
          <div>
            <p className="kicker">До трёх участников</p>
            <h2 id="compare-title">Личное сравнение</h2>
          </div>
          <div className="compare-dialog-head-actions">
            {selected.length > 0 && <button type="button" className="compare-clear" onClick={handleClear}>Очистить всё</button>}
            <button ref={closeRef} type="button" className="icon-button" onClick={onClose} aria-label="Закрыть сравнение"><X size={20} /></button>
          </div>
        </div>

        {!canCompare ? (
          <div className="compare-empty">
            <strong>{selected.length === 0 ? 'Список сравнения пуст' : 'Нужна ещё одна модель'}</strong>
            <p>
              {selected.length === 0
                ? 'Для сравнения выберите минимум две модели из каталога — редакционного рейтинга или онлайн-среза. Отметьте их кнопкой «Сравнить» в карточке.'
                : <>В сравнении сейчас только <strong>{catalogName(selected[0])}</strong>. Добавьте вторую модель кнопкой «Сравнить» в карточке или таблице — и вернитесь сюда.</>}
            </p>
            <button type="button" className="outline-button" onClick={onClose}>Вернуться в каталог</button>
          </div>
        ) : <>
          {selected.length === 3 && <div className="compare-controls" role="group" aria-label="Какие модели сравнивать">
            <div className="compare-pair-switch">
              <span>Пара из трёх</span>
              <button type="button" aria-pressed={activePair === null} onClick={() => setPairKey(null)}>Все три</button>
              {pairs.map(([first, second]) => {
                const key = `${selectionKey(first)}|${selectionKey(second)}`
                return (
                  <button key={key} type="button" aria-pressed={activePair !== null && selectionKey(activePair[0]) === selectionKey(first) && selectionKey(activePair[1]) === selectionKey(second)} onClick={() => setPairKey(key)}>
                    {shortLabel(first)} × {shortLabel(second)}
                  </button>
                )
              })}
            </div>
          </div>}

          <div className="compare-toolbar">
            <button
              type="button"
              className="compare-diff-toggle"
              aria-pressed={differencesOnly}
              disabled={!canCompare}
              onClick={() => setDifferencesOnly(current => !current)}
            >
              {differencesOnly && <Check size={15} aria-hidden="true" />}
              Только различия
            </button>
            <span className="compare-diff-count" aria-live="polite">
              {differencesOnly
                ? `Показано отличий: ${differingRows.length} из ${rows.length}`
                : `Отличий: ${differingRows.length} из ${rows.length}`}
            </span>
          </div>

          <div className="horizontal-scroll compare-scroll">
            <table className="compare-dialog-table" style={{ '--compare-count': shown.length } as React.CSSProperties}>
              <thead>
                <tr>
                  <th scope="col">Критерий</th>
                  {shown.map(model => (
                    <th key={selectionKey(model)} scope="col">
                      <div className="compare-model-heading">
                        <ModelLogo model={model.source === 'editorial' ? model.model : { id: model.model.id, company: model.owner }} />
                        <div><span>{catalogCompany(model)}</span><strong>{catalogName(model)}</strong></div>
                      </div>
                      <button type="button" onClick={() => onRemove(selectionKey(model))} aria-label={`Убрать ${shortLabel(model)}`}>
                        <X size={14} /> Убрать
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map(row => (
                  <tr key={row.key} className={row.className}>
                    <th scope="row">{row.label}</th>
                    {shown.map((model, index) => (
                      <td key={selectionKey(model)}>{row.render(row.values[index], model)}</td>
                    ))}
                  </tr>
                ))}
                {visibleRows.length === 0 && (
                  <tr className="compare-table-empty">
                    <td colSpan={shown.length + 1}>
                      По выбранным критериям модели полностью совпадают. Снимите режим «Только различия», чтобы увидеть все строки.
                      {missingRows.length > 0 && <> Строк без данных: {missingRows.length} — у моделей в срезе нет этих характеристик, поэтому сравнивать нечего; это не означает, что характеристики одинаковы.</>}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>}

        <p className="dialog-note">Балл и оценки редакции доступны только для редакционного рейтинга; у онлайн-моделей эти строки отмечены «Нет данных». Бенчмарки и дата появления есть только у онлайн-среза. Сравнение сохраняется только до закрытия страницы; синхронизации между устройствами нет.</p>
      </section>
    </div>
  )
}
