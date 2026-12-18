import { ArrowUpRight, CalendarDays, Check, GitCompareArrows, Heart } from 'lucide-react'
import { Link } from 'react-router'
import { formatDateRu, type CatalogItem, type EditorialCatalogItem, type OnlineCatalogItem } from '../lib/catalog'
import { ModelLogo } from './ModelLogo'

// Утилита нужна и ModelsPage (возврат фокуса на карточку), и самим карточкам,
// поэтому файл экспортирует не только компоненты — для fast-refresh это
// осознанное исключение, как в boilerplate shadcn/ui.
// eslint-disable-next-line react-refresh/only-export-components -- id карточки нужен ModelsPage для возврата фокуса
export function cardTriggerId(uid: string) {
  return `card-trigger-${uid.replace(/[^a-zA-Z0-9_-]/g, '-')}`
}

// Световой блик по кнопке при нажатии (CSS: ::after + @keyframes card-sheen).
// Класс is-sheen и дублирующий data-sheen: React перезаписывает className,
// когда меняется выбранное состояние («Сравнить»/избранное), поэтому CSS
// опирается в том числе на data-атрибут, который React не трогает. Оба
// признака снимаются по таймеру (~700 мс, анимация 640 мс); на логику клика
// эффект не влияет.
const SHEEN_MS = 700
const sheenTimers = new WeakMap<HTMLElement, number>()

function prefersReducedMotion() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function playSheen(element: HTMLElement) {
  if (prefersReducedMotion()) return
  const previous = sheenTimers.get(element)
  if (previous !== undefined) {
    // Повторное нажатие, пока блик ещё идёт: снимаем признаки и форсируем
    // reflow, чтобы анимация запустилась заново. На первом нажатии reflow
    // не форсируем — обработчик pointerdown остаётся дешёвым.
    window.clearTimeout(previous)
    element.classList.remove('is-sheen')
    element.removeAttribute('data-sheen')
    void element.offsetWidth
  }
  element.classList.add('is-sheen')
  element.setAttribute('data-sheen', '')
  sheenTimers.set(element, window.setTimeout(() => {
    element.classList.remove('is-sheen')
    element.removeAttribute('data-sheen')
    sheenTimers.delete(element)
  }, SHEEN_MS))
}

interface OpenProps {
  onOpen: (item: CatalogItem) => void
}

function stop(event: { stopPropagation: () => void }) {
  event.stopPropagation()
}

export function EditorialModelCard({ item, score, selected, compareDisabled, favorite, onOpen, onToggleCompare, onToggleFavorite }: OpenProps & {
  item: EditorialCatalogItem
  score: number
  selected: boolean
  compareDisabled: boolean
  favorite: boolean
  onToggleCompare: (id: string) => void
  onToggleFavorite: (uid: string) => void
}) {
  const model = item.model
  const openDirect = (event: React.MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    onOpen(item)
  }
  return <article
    className="model-card editorial-card"
    data-uid={item.uid}
    onClick={event => {
      if ((event.target as HTMLElement).closest('a, button, input, label, select')) return
      onOpen(item)
    }}
  >
    <div className="model-card-head">
      <ModelLogo model={model} />
      <div className="model-card-identity">
        <span className="model-card-company">{item.company}</span>
        <Link
          id={cardTriggerId(item.uid)}
          className="model-card-title"
          to={`/models?model=${encodeURIComponent(item.uid)}`}
          onClick={openDirect}
        >{item.name}</Link>
      </div>
      <span className="model-card-score" aria-label={`Редакционный балл ${score} из 100`}>{score}<small>/100</small></span>
    </div>

    <p className="model-card-purpose">{model.bestFor}</p>

    <div className="model-card-tags">
      {item.tags.map(tag => <Link key={tag.label} className="model-tag" to={tag.href} onClick={stop}>{tag.label}</Link>)}
    </div>

    <div className="model-card-foot">
      <div className="model-card-offer">
        <strong>{model.price}</strong>
        <small>{model.accessLabel} · {model.plan}</small>
      </div>
      <div className="model-card-actions">
        <button
          type="button"
          className={`card-action${selected ? ' is-selected' : ''}`}
          onPointerDown={event => playSheen(event.currentTarget)}
          onClick={event => { stop(event); if (event.detail === 0) playSheen(event.currentTarget); onToggleCompare(model.id) }}
          disabled={!selected && compareDisabled}
          aria-pressed={selected}
          title={!selected && compareDisabled ? 'В сравнении уже три модели' : undefined}
        >
          {selected ? <Check size={16} aria-hidden="true" /> : <GitCompareArrows size={16} aria-hidden="true" />}
          <span>{selected ? 'В сравнении' : 'Сравнить'}</span>
        </button>
        <button
          type="button"
          className={`card-icon-action${favorite ? ' is-active' : ''}`}
          onPointerDown={event => playSheen(event.currentTarget)}
          onClick={event => { stop(event); if (event.detail === 0) playSheen(event.currentTarget); onToggleFavorite(item.uid) }}
          aria-pressed={favorite}
          aria-label={favorite ? `Убрать ${model.name} из избранного` : `Добавить ${model.name} в избранное`}
          title={favorite ? 'Убрать из избранного' : 'В избранное'}
        >
          <Heart size={18} fill={favorite ? 'currentColor' : 'none'} aria-hidden="true" />
        </button>
      </div>
    </div>
  </article>
}

export function OnlineModelCard({ item, selected, compareDisabled, favorite, onOpen, onToggleCompare, onToggleFavorite }: OpenProps & {
  item: OnlineCatalogItem
  selected: boolean
  compareDisabled: boolean
  favorite: boolean
  onToggleCompare: (uid: string) => void
  onToggleFavorite: (uid: string) => void
}) {
  const model = item.model
  const openDirect = (event: React.MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    onOpen(item)
  }
  return <article
    className="model-card online-card"
    data-uid={item.uid}
    onClick={event => {
      if ((event.target as HTMLElement).closest('a, button, input, label, select')) return
      onOpen(item)
    }}
  >
    <div className="model-card-head">
      <ModelLogo model={{ id: model.id, company: item.owner }} />
      <div className="model-card-identity">
        <span className="model-card-company">{item.owner}</span>
        <Link
          id={cardTriggerId(item.uid)}
          className="model-card-title"
          to={`/models?model=${encodeURIComponent(item.uid)}`}
          onClick={openDirect}
        >{item.name}</Link>
      </div>
      <span className="online-card-source">Hub</span>
    </div>

    <p className="online-card-repo">{model.id}</p>

    <div className="model-card-tags">
      {item.tags.map(tag => <Link key={tag.label} className="model-tag" to={tag.href} onClick={stop}>{tag.label}</Link>)}
    </div>

    <div className="model-card-foot">
      <div className="online-card-meta">
        <p className="online-model-date"><CalendarDays size={13} aria-hidden="true" /> Появилась: <time dateTime={model.createdAt ?? undefined}>{formatDateRu(model.createdAt)}</time></p>
        {model.results.length
          ? <p className="online-card-benchmark">
              {model.results.map(result => `${result.name}: ${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 }).format(result.value)}% · №${result.rank}`).join(' · ')}
              {model.results.some(result => !result.verified) && <span className="online-card-unverified"> · без проверки Hub</span>}
            </p>
          : <p className="online-card-note">Замер бенчмарка в срезе не указан</p>}
      </div>
      <div className="model-card-actions">
        <button
          type="button"
          className={`card-action${selected ? ' is-selected' : ''}`}
          onPointerDown={event => playSheen(event.currentTarget)}
          onClick={event => { stop(event); if (event.detail === 0) playSheen(event.currentTarget); onToggleCompare(item.uid) }}
          disabled={!selected && compareDisabled}
          aria-pressed={selected}
          title={!selected && compareDisabled ? 'В сравнении уже три модели' : undefined}
        >
          {selected ? <Check size={16} aria-hidden="true" /> : <GitCompareArrows size={16} aria-hidden="true" />}
          <span>{selected ? 'В сравнении' : 'Сравнить'}</span>
        </button>
        <button
          type="button"
          className={`card-icon-action${favorite ? ' is-active' : ''}`}
          onPointerDown={event => playSheen(event.currentTarget)}
          onClick={event => { stop(event); if (event.detail === 0) playSheen(event.currentTarget); onToggleFavorite(item.uid) }}
          aria-pressed={favorite}
          aria-label={favorite ? `Убрать ${model.id} из избранного` : `Добавить ${model.id} в избранное`}
          title={favorite ? 'Убрать из избранного' : 'В избранное'}
        >
          <Heart size={18} fill={favorite ? 'currentColor' : 'none'} aria-hidden="true" />
        </button>
        <a
          className="card-hub-link"
          href={`https://huggingface.co/${model.id}`}
          target="_blank"
          rel="noreferrer"
          onPointerDown={event => playSheen(event.currentTarget)}
          onClick={event => { stop(event); if (event.detail === 0) playSheen(event.currentTarget) }}
          aria-label={`Открыть ${model.id} на Hugging Face`}
          title="Открыть на Hugging Face"
        ><ArrowUpRight size={17} aria-hidden="true" /></a>
      </div>
    </div>
  </article>
}
