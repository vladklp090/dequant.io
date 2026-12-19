import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ArrowRight, ArrowUpRight, CalendarDays, Check, GitCompareArrows, Heart, Info, Plus, X } from 'lucide-react'
import { Link } from 'react-router'
import { editorialScore, scoreMeta, type AIModel, type ScoreKey } from '../data/models'
import { modelTasks } from '../data/onlineModels'
import {
  editorialVerifiedAt, formatDateRu, relatedGuides, similarEditorialModels, similarOnlineItems,
  type CatalogItem, type EditorialCatalogItem, type OnlineCatalogItem,
} from '../lib/catalog'
import { ModelLogo } from './ModelLogo'
import { ScoreBar } from './SectionHeading'

export interface ModelDetailProps {
  item: CatalogItem
  editorialModels: AIModel[]
  onlineItems: OnlineCatalogItem[]
  weights: Record<ScoreKey, number>
  selected: boolean
  compareDisabled: boolean
  favorite: boolean
  snapshotUpdatedAt?: string
  headingTag?: 'h1' | 'h2'
  onToggleCompare: (id: string) => void
  onToggleFavorite: (uid: string) => void
}

export interface OriginRect {
  left: number
  top: number
  width: number
  height: number
}

function benchmarkCountLabel(count: number) {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return `${count} замер`
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} замера`
  return `${count} замеров`
}

function modelHref(uid: string) {
  return `/models?model=${encodeURIComponent(uid)}`
}

// Световой блик по кнопкам действий в раскрытой карточке (CSS: ::after +
// @keyframes card-sheen). Класс is-sheen и дублирующий data-sheen: React
// перезаписывает className при переключении «Сравнить»/«В избранное», а
// data-атрибут переживает перерисовку; оба признака снимаются по таймеру
// (~700 мс, анимация 640 мс).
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

function DetailTags({ item }: { item: CatalogItem }) {
  return <div className="model-card-tags model-detail-tags">
    {item.tags.map(tag => <Link key={tag.label} className="model-tag" to={tag.href}>{tag.label}</Link>)}
  </div>
}

function DetailActions({ item, selected, compareDisabled, favorite, onToggleCompare, onToggleFavorite }: Pick<ModelDetailProps, 'item' | 'selected' | 'compareDisabled' | 'favorite' | 'onToggleCompare' | 'onToggleFavorite'>) {
  // Ключ выбора: редакционная модель — model.id, онлайн-модель — uid (online:<id>).
  const selectionKey = item.source === 'editorial' ? item.id : item.uid
  return <div className="model-detail-actions">
    <button
      type="button"
      className={`card-action${selected ? ' is-selected' : ''}`}
      onPointerDown={event => playSheen(event.currentTarget)}
      onClick={event => { if (event.detail === 0) playSheen(event.currentTarget); onToggleCompare(selectionKey) }}
      disabled={!selected && compareDisabled}
      aria-pressed={selected}
      title={!selected && compareDisabled ? 'В сравнении уже три модели' : undefined}
    >
      {selected ? <Check size={16} aria-hidden="true" /> : <GitCompareArrows size={16} aria-hidden="true" />}
      <span>{selected ? 'В сравнении' : 'Сравнить'}</span>
    </button>
    <button
      type="button"
      className={`card-action${favorite ? ' is-selected' : ''}`}
      onPointerDown={event => playSheen(event.currentTarget)}
      onClick={event => { if (event.detail === 0) playSheen(event.currentTarget); onToggleFavorite(item.uid) }}
      aria-pressed={favorite}
    >
      <Heart size={16} fill={favorite ? 'currentColor' : 'none'} aria-hidden="true" />
      <span>{favorite ? 'В избранном' : 'В избранное'}</span>
    </button>
  </div>
}

function RelatedGuides({ item }: { item: CatalogItem }) {
  const guides = relatedGuides(item.source, item.tasks, item.source === 'editorial' ? item.model.localTier : undefined)
  if (!guides.length) return null
  return <section className="model-detail-section" aria-labelledby="model-detail-guides">
    <h3 id="model-detail-guides">Связанные руководства</h3>
    <div className="model-detail-link-list">
      {guides.map(guide => <Link key={guide.slug} to={`/learn/articles/${guide.slug}`} className="model-detail-link-row">
        <span><strong>{guide.shortTitle}</strong><small>{guide.category} · {guide.readingTime} мин</small></span>
        <ArrowRight size={16} aria-hidden="true" />
      </Link>)}
    </div>
  </section>
}

function EditorialDetail({ item, editorialModels, weights, selected, compareDisabled, favorite, headingTag, onToggleCompare, onToggleFavorite }: ModelDetailProps & { item: EditorialCatalogItem }) {
  const model = item.model
  const Heading = headingTag ?? 'h2'
  const score = editorialScore(model, weights)
  const similar = similarEditorialModels(editorialModels, model)
  return <div className="model-detail-content">
    <header className="model-detail-head">
      <ModelLogo model={model} className="model-detail-logo" />
      <div className="model-detail-identity">
        <p className="model-detail-company">{model.company}</p>
        <Heading id="model-detail-title" className="model-detail-title">{model.name}</Heading>
        <p className="model-detail-purpose">{model.bestFor}</p>
      </div>
      <span className="model-detail-score" aria-label={`Редакционный балл ${score} из 100`}>{score}<small>/100</small></span>
    </header>

    <DetailTags item={item} />
    <DetailActions item={item} selected={selected} compareDisabled={compareDisabled} favorite={favorite} onToggleCompare={onToggleCompare} onToggleFavorite={onToggleFavorite} />

    <div className="model-detail-facts">
      <div className="detail-fact">
        <span>Цена и доступ</span>
        <strong>{model.price}</strong>
        <p>{model.accessLabel} · {model.plan}</p>
      </div>
      <div className="detail-fact">
        <span>Контекст</span>
        <strong>{model.context}</strong>
        <p>Файлы: {model.fileLimit}</p>
      </div>
      <div className="detail-fact">
        <span>Локальный запуск</span>
        <strong>{model.localLabel}</strong>
        <p>Подробности ниже</p>
      </div>
      <div className="detail-fact">
        <span>Проверено редакцией</span>
        <strong>{formatDateRu(editorialVerifiedAt)}</strong>
        <p>Источники указаны ниже</p>
      </div>
    </div>

    <section className="model-detail-section" aria-labelledby="model-detail-verdict">
      <h3 id="model-detail-verdict">Редакционный вывод</h3>
      <p className="model-detail-verdict">{model.verdict}</p>
    </section>

    <div className="model-detail-proscons">
      <section className="model-detail-section" aria-labelledby="model-detail-strengths">
        <h3 id="model-detail-strengths">Сильные стороны</h3>
        <ul className="model-detail-list positive">
          {model.strengths.map(strength => <li key={strength}><Check size={15} aria-hidden="true" />{strength}</li>)}
        </ul>
      </section>
      <section className="model-detail-section" aria-labelledby="model-detail-limitations">
        <h3 id="model-detail-limitations">Ограничения и оговорки</h3>
        <ul className="model-detail-list negative">
          {model.limitations.map(limitation => <li key={limitation}><Plus size={15} aria-hidden="true" />{limitation}</li>)}
        </ul>
      </section>
    </div>

    <section className="model-detail-section" aria-labelledby="model-detail-scores">
      <div className="model-detail-section-head">
        <h3 id="model-detail-scores">Оценки редакции</h3>
        <p>Итоговый балл с текущими весами рейтинга: <strong>{score} / 100</strong></p>
      </div>
      <div className="model-detail-scores">
        {scoreMeta.map(meta => <ScoreBar key={meta.key} value={model.scores[meta.key]} label={meta.short} />)}
      </div>
    </section>

    <section className="model-detail-section" aria-labelledby="model-detail-launch">
      <h3 id="model-detail-launch">Запуск, тариф и требования</h3>
      <dl className="model-detail-facts-list">
        <div><dt>Локальный запуск</dt><dd>{model.localDetail}</dd></div>
        <div><dt>Тариф и квоты</dt><dd>{model.plan}. {model.quota}</dd></div>
        <div><dt>API</dt><dd>{model.api ? `$${model.api.input} / $${model.api.output} за 1M входных/выходных токенов${model.api.note ? ` · ${model.api.note}` : ''}` : 'Нет данных о сопоставимом публичном API.'}</dd></div>
        <div><dt>Требования к CPU, RAM и VRAM</dt><dd>Нет данных: в редакционном срезе нет структурированных требований к оборудованию.</dd></div>
      </dl>
    </section>

    <section className="model-detail-section" aria-labelledby="model-detail-sources">
      <h3 id="model-detail-sources">Источники</h3>
      <div className="model-detail-sources">
        {model.sources.map(source => <a key={source.url} href={source.url} target="_blank" rel="noreferrer">{source.label}<ArrowUpRight size={14} aria-hidden="true" /></a>)}
      </div>
      <p className="model-detail-source-note">Изменяемые факты сверены с редакционным срезом от {formatDateRu(editorialVerifiedAt)}. Перед покупкой проверяйте условия по первоисточникам.</p>
    </section>

    {similar.length > 0 && <section className="model-detail-section" aria-labelledby="model-detail-similar">
      <h3 id="model-detail-similar">Похожие модели</h3>
      <div className="model-detail-similar">
        {similar.map(modelItem => <Link key={modelItem.id} className="model-similar-row" to={modelHref(`editorial:${modelItem.id}`)}>
          <ModelLogo model={modelItem} />
          <span><small>{modelItem.company}</small><strong>{modelItem.name}</strong></span>
          <ArrowRight size={16} aria-hidden="true" />
        </Link>)}
      </div>
    </section>}

    <RelatedGuides item={item} />
  </div>
}

function OnlineDetail({ item, onlineItems, selected, compareDisabled, favorite, snapshotUpdatedAt, headingTag, onToggleCompare, onToggleFavorite }: ModelDetailProps & { item: OnlineCatalogItem }) {
  const model = item.model
  const Heading = headingTag ?? 'h2'
  const similar = similarOnlineItems(onlineItems, item)
  const numberFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 })
  return <div className="model-detail-content">
    <header className="model-detail-head">
      <ModelLogo model={{ id: model.id, company: item.owner }} className="model-detail-logo" />
      <div className="model-detail-identity">
        <p className="model-detail-company">{item.owner} · Hugging Face Hub</p>
        <Heading id="model-detail-title" className="model-detail-title">{item.name}</Heading>
        <p className="model-detail-purpose">{model.id}</p>
      </div>
    </header>

    <DetailTags item={item} />
    <DetailActions item={item} selected={selected} compareDisabled={compareDisabled} favorite={favorite} onToggleCompare={onToggleCompare} onToggleFavorite={onToggleFavorite} />

    <div className="model-detail-facts">
      <div className="detail-fact">
        <span>Появилась на Hub</span>
        <strong>{formatDateRu(model.createdAt)}</strong>
        <p>Дата создания репозитория</p>
      </div>
      <div className="detail-fact">
        <span>Задачи</span>
        <strong>{model.tasks.map(task => modelTasks[task]).join(', ')}</strong>
        <p>По разметке Hub</p>
      </div>
      <div className="detail-fact">
        <span>Снимок данных</span>
        <strong>{formatDateRu(snapshotUpdatedAt)}</strong>
        <p>Открытый API Hugging Face</p>
      </div>
      <div className="detail-fact">
        <span>Бенчмарки</span>
        <strong>{model.results.length ? `${benchmarkCountLabel(model.results.length)}${model.results.some(result => !result.verified) ? ' · без проверки Hub' : ''}` : 'Нет данных'}</strong>
        <p>Только из лидербордов Hub</p>
      </div>
    </div>

    <div className="model-detail-missing" role="note">
      <Info size={16} aria-hidden="true" />
      <p><strong>Чего нет в этом срезе:</strong> лицензия, поддерживаемые языки, требования к памяти, стоимость, коммерческое использование и разделение говорящих — <strong>Нет данных</strong>. Онлайн-каталог получает из Hub только идентификатор, задачи, дату появления и результаты бенчмарков. Проверяйте карточку модели на Hugging Face.</p>
    </div>

    <section className="model-detail-section" aria-labelledby="model-detail-benchmarks">
      <h3 id="model-detail-benchmarks">Результаты бенчмарков</h3>
      {model.results.length ? <ul className="online-model-results model-detail-results">
        {model.results.map(result => <li key={result.dataset}>
          <a href={`https://huggingface.co/datasets/${result.dataset}`} target="_blank" rel="noreferrer">{result.name}<ArrowUpRight size={13} aria-hidden="true" /></a>
          <strong>{numberFormat.format(result.value)}% · №{result.rank}</strong>
          <small>{result.verified ? 'Подтверждён в Hub' : 'Без независимой проверки в Hub'}</small>
        </li>)}
      </ul> : <p className="model-detail-verdict">Нет данных: модель не попала в загруженные лидерборды. Это не означает отсутствие результатов вне среза.</p>}
      <a className="outline-button model-detail-external" href={`https://huggingface.co/${model.id}`} target="_blank" rel="noreferrer"><CalendarDays size={16} aria-hidden="true" /> Открыть карточку на Hugging Face <ArrowUpRight size={15} aria-hidden="true" /></a>
    </section>

    {similar.length > 0 && <section className="model-detail-section" aria-labelledby="model-detail-similar">
      <h3 id="model-detail-similar">Похожие в онлайн-каталоге</h3>
      <div className="model-detail-link-list">
        {similar.map(entry => <Link key={entry.uid} className="model-detail-link-row" to={modelHref(entry.uid)}>
          <span><strong>{entry.name}</strong><small>{entry.owner} · {entry.tasks.map(task => modelTasks[task]).join(', ')}</small></span>
          <ArrowRight size={16} aria-hidden="true" />
        </Link>)}
      </div>
    </section>}

    <RelatedGuides item={item} />
  </div>
}

export function ModelDetailContent(props: ModelDetailProps) {
  if (props.item.source === 'editorial') return <EditorialDetail {...props} item={props.item} />
  return <OnlineDetail {...props} item={props.item} />
}

interface OverlayProps {
  originRect: OriginRect | null
  returnFocusId: string
  labelledBy: string
  onClose: () => void
  children: ReactNode
}

function isReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function isLowPowerDevice() {
  if (typeof navigator === 'undefined') return false
  const nav = navigator as Navigator & { deviceMemory?: number }
  return (nav.hardwareConcurrency ?? 8) <= 2 || (nav.deviceMemory ?? 8) <= 2
}

export function ModelDetailOverlay({ originRect, returnFocusId, labelledBy, onClose, children }: OverlayProps) {
  const panelRef = useRef<HTMLElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const closingRef = useRef(false)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const lowPower = isLowPowerDevice()

  const requestClose = () => {
    if (closingRef.current) return
    closingRef.current = true
    const finish = () => onCloseRef.current()
    const panel = panelRef.current
    if (!originRect || !panel || isReducedMotion()) { finish(); return }
    const finalRect = panel.getBoundingClientRect()
    if (!finalRect.width || !finalRect.height) { finish(); return }
    const dx = originRect.left - finalRect.left
    const dy = originRect.top - finalRect.top
    const sx = originRect.width / finalRect.width
    const sy = originRect.height / finalRect.height
    const finalRadius = getComputedStyle(panel).borderRadius || '24px'
    const animation = panel.animate([
      { transform: 'none', borderRadius: finalRadius, opacity: 1 },
      { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, borderRadius: '16px', opacity: 0.35 },
    ], { duration: 260, easing: 'cubic-bezier(.4, 0, .2, 1)' })
    backdropRef.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: 'ease-out' })
    animation.onfinish = finish
    animation.oncancel = () => { /* unmount cancels silently */ }
  }

  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    const finalRect = panel.getBoundingClientRect()
    if (originRect && !isReducedMotion() && finalRect.width && finalRect.height) {
      const dx = originRect.left - finalRect.left
      const dy = originRect.top - finalRect.top
      const sx = originRect.width / finalRect.width
      const sy = originRect.height / finalRect.height
      const finalRadius = getComputedStyle(panel).borderRadius || '24px'
      panel.animate([
        { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, borderRadius: '16px' },
        { transform: 'none', borderRadius: finalRadius },
      ], { duration: 360, easing: 'cubic-bezier(.2, .8, .2, 1)' })
    }
    // Initial measure must happen before paint only once for the opened model.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const previousHtmlOverflow = document.documentElement.style.overflow
    const previousBodyOverflow = document.body.style.overflow
    document.documentElement.style.overflow = 'hidden'
    document.body.style.overflow = 'hidden'
    closeRef.current?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        requestClose()
        return
      }
      if (event.key !== 'Tab' || !panelRef.current) return
      const focusables = Array.from(panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )).filter(element => element.offsetParent !== null)
      if (!focusables.length) {
        event.preventDefault()
        panelRef.current.focus()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.documentElement.style.overflow = previousHtmlOverflow
      document.body.style.overflow = previousBodyOverflow
      const target = document.getElementById(returnFocusId)
      window.requestAnimationFrame(() => target?.focus({ preventScroll: true }))
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returnFocusId])

  return createPortal(
    <div className={`model-modal-root${lowPower ? ' is-opaque' : ''}`}>
      <div ref={backdropRef} className="model-modal-backdrop" aria-hidden="true" />
      <div className="model-modal-viewport" onClick={event => { if (event.target === event.currentTarget) requestClose() }}>
        <section
          ref={panelRef}
          className="model-modal-panel"
          role="dialog"
          aria-modal="true"
          aria-labelledby={labelledBy}
          tabIndex={-1}
        >
          <button ref={closeRef} type="button" className="model-modal-close" onClick={requestClose} aria-label="Закрыть карточку модели">
            <X size={20} aria-hidden="true" />
          </button>
          <div className="model-modal-scroll">
            {children}
          </div>
        </section>
      </div>
    </div>,
    document.body,
  )
}

export function ModelStandalonePage({ item, backHref = '/models', onToggleCompare, onToggleFavorite, ...rest }: ModelDetailProps & { item: CatalogItem; backHref?: string }) {
  const name = item.source === 'editorial' ? item.model.name : item.model.id
  return <section className="model-standalone" aria-labelledby="model-detail-title">
    <div className="model-standalone-top">
      <Link to={backHref} className="model-back-link"><ArrowLeft size={16} aria-hidden="true" /> Ко всем моделям</Link>
      <span className="model-standalone-source">{item.source === 'editorial' ? 'Редакционный каталог' : 'Онлайн-каталог Hugging Face'}</span>
    </div>
    <div className="model-standalone-panel">
      <ModelDetailContent
        {...rest}
        item={item}
        headingTag="h1"
        onToggleCompare={onToggleCompare}
        onToggleFavorite={onToggleFavorite}
      />
    </div>
    <p className="model-standalone-footnote">{name} · прямая ссылка на карточку модели dequantLabs</p>
  </section>
}
