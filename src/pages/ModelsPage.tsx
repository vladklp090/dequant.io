import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUpRight, Heart, RefreshCw, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { PageIntro } from '../components/PageIntro'
import { RankingSection } from '../components/RankingSection'
import { ModelTable } from '../components/ModelTable'
import { CatalogFilters, modelsCountLabel } from '../components/CatalogFilters'
import { FilterDrawer } from '../components/FilterDrawer'
import { EditorialModelCard, OnlineModelCard, cardTriggerId } from '../components/CatalogCards'
import { ModelDetailContent, ModelDetailOverlay, ModelStandalonePage, type OriginRect } from '../components/ModelDetail'
import { useCatalog } from '../context/CatalogContext'
import { editorialScore, type AccessType, type ScoreKey } from '../data/models'
import { benchmarks } from '../data/onlineModels'
import { useFavorites } from '../hooks/useFavorites'
import { useOnlineModels } from '../hooks/useOnlineModels'
import {
  activeFilterChips, buildEditorialItems, buildFilterGroups, buildOnlineItems,
  filterCatalogItems, filterGroupMeta, filterGroupOrder, findCatalogItem, parseCatalogFilters, parseCatalogScope,
  type CatalogItem, type CatalogScope, type FilterGroupId,
} from '../lib/catalog'

const updatedDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' })
const pageSize = 24
const pageSession = `${Date.now()}-${Math.random().toString(36).slice(2)}`

type CatalogSort = 'default' | 'score' | 'newest' | 'oldest' | 'name'

interface ModelNavState {
  fromCard?: boolean
  pageSession?: string
  originRect?: OriginRect | null
  returnFocusId?: string
}

function parseCatalogSort(value: string | null): CatalogSort {
  return value === 'score' || value === 'newest' || value === 'oldest' || value === 'name' ? value : 'default'
}

function displayName(item: CatalogItem) {
  return item.source === 'editorial' ? `${item.company} ${item.model.name}` : item.name
}

/** Ключ выбора для сравнения: model.id у редакционной модели, uid у онлайн-модели. */
function selectionKey(item: CatalogItem) {
  return item.source === 'editorial' ? item.id : item.uid
}

interface Props {
  weights: Record<ScoreKey, number>
  setWeights: (weights: Record<ScoreKey, number>) => void
  selectedIds: string[]
  toggleSelected: (id: string) => void
}

export default function ModelsPage({ weights, setWeights, selectedIds, toggleSelected }: Props) {
  const { models } = useCatalog()
  const { snapshot, loading, message, stale, refresh } = useOnlineModels()
  const { favorites, toggleFavorite } = useFavorites()
  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)
  const [limit, setLimit] = useState(pageSize)
  const [matrixAccess, setMatrixAccess] = useState<'all' | AccessType>('all')
  const [matrixSort, setMatrixSort] = useState('score')
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const filters = useMemo(() => parseCatalogFilters(searchParams), [searchParams])
  const includeUnverified = searchParams.get('unverified') === '1' || filters.bench.includes('unverified')
  const query = searchParams.get('q') ?? ''
  const normalizedQuery = query.trim()
  // Основной параметр — source; scope принимаем как алиас для старых ссылок из базы знаний.
  const scope = parseCatalogScope(searchParams.get('source') ?? searchParams.get('scope'))
  const favoritesOnly = searchParams.get('fav') === '1'
  const catalogSort = parseCatalogSort(searchParams.get('sort'))
  const requestedModel = searchParams.get('model')
  const navState = (location.state as ModelNavState | null) ?? null

  const editorialItems = useMemo(() => buildEditorialItems(models), [models])
  const onlineItems = useMemo(() => buildOnlineItems(snapshot), [snapshot])
  const allItems = useMemo(() => [...editorialItems, ...onlineItems], [editorialItems, onlineItems])

  const ranked = useMemo(
    () => models.map(model => ({ model, score: editorialScore(model, weights) })).sort((a, b) => b.score - a.score),
    [models, weights],
  )
  const scoreById = useMemo(() => new Map(ranked.map(entry => [entry.model.id, entry.score])), [ranked])

  const hasUnverifiedBenchmarks = useMemo(
    () => onlineItems.some(item => item.model.results.some(result => !result.verified)),
    [onlineItems],
  )
  const baseOptions = useMemo(
    () => ({ scope, query: normalizedQuery, favoritesOnly, favorites, includeUnverified }),
    [scope, normalizedQuery, favoritesOnly, favorites, includeUnverified],
  )
  const filteredItems = useMemo(() => filterCatalogItems(allItems, filters, baseOptions), [allItems, filters, baseOptions])
  const filterGroups = useMemo(() => buildFilterGroups(allItems, filters, baseOptions), [allItems, filters, baseOptions])
  const scopeCounts = useMemo(() => ({
    all: filterCatalogItems(allItems, filters, { ...baseOptions, scope: 'all' as const }).length,
    editorial: filterCatalogItems(allItems, filters, { ...baseOptions, scope: 'editorial' as const }).length,
    online: filterCatalogItems(allItems, filters, { ...baseOptions, scope: 'online' as const }).length,
  }), [allItems, filters, baseOptions])

  const sortedItems = useMemo(() => {
    const items = [...filteredItems]
    if (catalogSort === 'name') return items.sort((a, b) => displayName(a).localeCompare(displayName(b), 'ru'))
    const editorialCompare = (a: CatalogItem, b: CatalogItem) => {
      if (a.source !== 'editorial' || b.source !== 'editorial') return 0
      return (scoreById.get(b.model.id) ?? 0) - (scoreById.get(a.model.id) ?? 0)
    }
    const onlineOrder = new Map(onlineItems.map((item, index) => [item.uid, index]))
    const taskFilter = filters.task.length === 1 ? filters.task[0] : null
    const benchmark = taskFilter ? benchmarks.find(item => item.task === taskFilter) : undefined
    const onlineDefaultCompare = (a: CatalogItem, b: CatalogItem) => {
      if (a.source !== 'online' || b.source !== 'online') return 0
      if (benchmark) {
        const rankA = a.model.results.find(result => result.dataset === benchmark.dataset)?.rank ?? Number.MAX_SAFE_INTEGER
        const rankB = b.model.results.find(result => result.dataset === benchmark.dataset)?.rank ?? Number.MAX_SAFE_INTEGER
        if (rankA !== rankB) return rankA - rankB
      }
      return (onlineOrder.get(a.uid) ?? 0) - (onlineOrder.get(b.uid) ?? 0)
    }
    const timeOf = (item: CatalogItem) => {
      if (item.source !== 'online' || !item.model.createdAt) return Number.NaN
      const time = Date.parse(item.model.createdAt)
      return Number.isFinite(time) ? time : Number.NaN
    }
    return items.sort((a, b) => {
      if (catalogSort === 'newest' || catalogSort === 'oldest') {
        const timeA = timeOf(a)
        const timeB = timeOf(b)
        const missingA = Number.isNaN(timeA)
        const missingB = Number.isNaN(timeB)
        if (missingA !== missingB) return missingA ? 1 : -1
        if (missingA && missingB) return editorialCompare(a, b)
        return catalogSort === 'newest' ? timeB - timeA : timeA - timeB
      }
      const sourceOrder = (a.source === 'editorial' ? 0 : 1) - (b.source === 'editorial' ? 0 : 1)
      if (sourceOrder !== 0) return sourceOrder
      if (a.source === 'editorial') return editorialCompare(a, b)
      return onlineDefaultCompare(a, b)
    })
  }, [filteredItems, catalogSort, scoreById, onlineItems, filters.task])

  const clientKey = `${scope}|${normalizedQuery}|${catalogSort}|${favoritesOnly}|${filterGroupOrder.map(group => `${group}=${filters[group].join(',')}`).join('&')}`
  // Сброс пагинации при смене условий — корректировкой состояния во время
  // рендера (как в App), без setState в эффекте и лишних каскадных рендеров.
  const [limitKey, setLimitKey] = useState(clientKey)
  if (limitKey !== clientKey) {
    setLimitKey(clientKey)
    setLimit(pageSize)
  }
  const visibleItems = sortedItems.slice(0, limit)

  const activeChips = activeFilterChips(filters)
  const activeCount = activeChips.length + (normalizedQuery ? 1 : 0) + (favoritesOnly ? 1 : 0) + (includeUnverified ? 1 : 0)

  const matrixVisible = useMemo(() => {
    const filtered = ranked.filter(({ model }) => matrixAccess === 'all' || model.access === matrixAccess)
    if (matrixSort === 'score') return filtered
    return [...filtered].sort((a, b) => {
      if (matrixSort === 'company') return a.model.company.localeCompare(b.model.company)
      if (matrixSort === 'price') return (a.model.monthlyPrice ?? Number.MAX_SAFE_INTEGER) - (b.model.monthlyPrice ?? Number.MAX_SAFE_INTEGER)
      return b.model.scores[matrixSort as ScoreKey] - a.model.scores[matrixSort as ScoreKey]
    })
  }, [ranked, matrixAccess, matrixSort])
  const resetMatrix = useCallback(() => { setMatrixAccess('all'); setMatrixSort('score') }, [])

  const updateParams = useCallback((mutate: (params: URLSearchParams) => void, replace = true) => {
    setSearchParams(previous => {
      const next = new URLSearchParams(previous)
      mutate(next)
      return next
    }, { replace })
  }, [setSearchParams])

  const toggleFilter = useCallback((group: FilterGroupId, value: string) => {
    const current = parseCatalogFilters(searchParams)
    const values = current[group].includes(value)
      ? current[group].filter(item => item !== value)
      : [...current[group], value]
    updateParams(params => {
      if (values.length) params.set(group, values.join(','))
      else params.delete(group)
    })
  }, [searchParams, updateParams])

  const resetFilters = useCallback(() => {
    updateParams(params => {
      for (const group of filterGroupOrder) params.delete(group)
      params.delete('q')
      params.delete('fav')
      params.delete('unverified')
    })
  }, [updateParams])

  const toggleUnverified = useCallback(() => {
    updateParams(params => {
      if (includeUnverified) {
        params.delete('unverified')
        const bench = (params.get('bench') ?? '').split(',').filter(value => value && value !== 'unverified')
        if (bench.length) params.set('bench', bench.join(','))
        else params.delete('bench')
      } else {
        params.set('unverified', '1')
      }
    })
  }, [includeUnverified, updateParams])

  const latest = Object.values(snapshot).map(source => source.updatedAt).sort().at(-1)
  const requestedItem = findCatalogItem(allItems, requestedModel)
  const isOverlay = Boolean(requestedItem && navState?.fromCard && navState.pageSession === pageSession)

  const openItem = useCallback((item: CatalogItem) => {
    const trigger = document.getElementById(cardTriggerId(item.uid))
    const card = trigger?.closest<HTMLElement>('.model-card')
    const rect = (card ?? trigger)?.getBoundingClientRect()
    const params = new URLSearchParams(searchParams)
    params.set('model', item.uid)
    const state: ModelNavState = {
      fromCard: true,
      pageSession,
      originRect: rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null,
      returnFocusId: cardTriggerId(item.uid),
    }
    setSearchParams(params, { state })
  }, [searchParams, setSearchParams])

  const closeOverlay = useCallback(() => {
    if (navState?.fromCard && navState.pageSession === pageSession) {
      navigate(-1)
      return
    }
    updateParams(params => params.delete('model'))
  }, [navState, navigate, updateParams])

  useEffect(() => {
    if (!requestedItem) return
    const name = requestedItem.source === 'editorial' ? requestedItem.model.name : requestedItem.model.id
    const previous = document.title
    document.title = `${name} — dequantLabs`
    return () => { document.title = previous }
  }, [requestedItem])

  // Якоря каталога (#editorial-models, #ranking, #compare) при прямом заходе по
  // ссылке: RouteEffects в App прокручивает к цели сразу после монтирования, но
  // онлайн-снимок ещё не загружен — карточки появляются выше и сдвигают цель.
  // После окончания загрузки снимка доводим прокрутку до нужного якоря.
  useEffect(() => {
    if (loading) return
    const anchorId = location.hash.replace(/^#/, '')
    if (!anchorId) return
    const anchor = document.getElementById(anchorId)
    if (!anchor) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const frame = window.requestAnimationFrame(() => {
      anchor.scrollIntoView({ behavior: reduced ? 'auto' : 'instant', block: 'start' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [loading, location.hash])

  const backParams = new URLSearchParams(searchParams)
  backParams.delete('model')
  const backHref = backParams.toString() ? `/models?${backParams.toString()}` : '/models'

  if (requestedModel && !isOverlay) {
    const onlineLoading = Boolean(requestedItem === null && requestedModel.startsWith('online:') && loading)
    return <>
      {requestedItem ? <ModelStandalonePage
        item={requestedItem}
        backHref={backHref}
        editorialModels={models}
        onlineItems={onlineItems}
        weights={weights}
        selected={selectedIds.includes(selectionKey(requestedItem))}
        compareDisabled={selectedIds.length >= 3 && !selectedIds.includes(selectionKey(requestedItem))}
        favorite={favorites.includes(requestedItem.uid)}
        snapshotUpdatedAt={latest}
        onToggleCompare={toggleSelected}
        onToggleFavorite={toggleFavorite}
      /> : <section className="model-standalone model-standalone--message">
        <div className="model-standalone-top">
          <Link to={backHref} className="model-back-link">← Ко всем моделям</Link>
          <span className="model-standalone-source">dequantLabs</span>
        </div>
        <div className="model-standalone-panel">
          <p className="kicker">{onlineLoading ? 'Загрузка' : 'Карточка не найдена'}</p>
          <h1 id="model-detail-title">{onlineLoading ? 'Загружаем модель из онлайн-каталога…' : 'Такой модели нет в каталоге'}</h1>
          <p>{onlineLoading ? 'Подключаем снимок Hugging Face Hub.' : 'Ссылка могла устареть или модель отсутствует в текущем срезе. Вернитесь в каталог и попробуйте найти её через поиск.'}</p>
          {!onlineLoading && <Link className="outline-button" to={backHref}><RotateCcw size={16} aria-hidden="true" /> Вернуться в каталог</Link>}
        </div>
      </section>}
    </>
  }

  const scopes: { id: CatalogScope; label: string; count: number }[] = [
    { id: 'all', label: 'Все модели', count: scopeCounts.all },
    { id: 'editorial', label: 'Редакционный рейтинг', count: scopeCounts.editorial },
    { id: 'online', label: 'Онлайн HF', count: scopeCounts.online },
  ]

  const setScope = (nextScope: CatalogScope) => updateParams(params => {
    if (nextScope === 'all') params.delete('source')
    else params.set('source', nextScope)
  })

  const scrollToEditorial = () => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    document.getElementById('editorial-models')?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' })
  }

  const requestedSelected = requestedItem ? selectedIds.includes(selectionKey(requestedItem)) : false

  return <>
    <PageIntro eyebrow="Каталог" title="Модели и рейтинг" description="Найдите модель для конкретной задачи, отфильтруйте по доступности и возможностям, откройте карточку с источниками или сравните до трёх моделей из каталога — редакционного рейтинга и онлайн-среза." />

    <section className="catalog-explorer" aria-labelledby="catalog-heading">
      <div className="catalog-explorer-head">
        <div>
          <p className="kicker">Каталог · {modelsCountLabel(allItems.length)}</p>
          <h2 id="catalog-heading">Подбор модели под задачу</h2>
          <p>Редакционный рейтинг и онлайн-срез Hugging Face в одном каталоге. Фильтры строгие: модель попадает в выдачу только при подтверждённых данных, а отсутствующие свойства не додумываются.</p>
        </div>
        <button type="button" className="text-button" onClick={scrollToEditorial}><ArrowDown size={16} aria-hidden="true" /> К рейтингу и матрице</button>
      </div>

      <div className="catalog-tools" role="search" aria-label="Поиск и параметры каталога">
        <label className="guide-search catalog-search">
          <Search size={18} aria-hidden="true" />
          <span className="sr-only">Поиск по каталогу моделей</span>
          <input
            value={query}
            onChange={event => updateParams(params => {
              if (event.target.value) params.set('q', event.target.value)
              else params.delete('q')
            })}
            placeholder="Название, компания или задача…"
          />
          {query && <button type="button" onClick={() => updateParams(params => params.delete('q'))} aria-label="Очистить поиск"><X size={16} aria-hidden="true" /></button>}
        </label>

        <div className="catalog-scope-tabs" role="group" aria-label="Раздел каталога">
          {scopes.map(item => <button
            key={item.id}
            type="button"
            className={scope === item.id ? 'active' : ''}
            aria-pressed={scope === item.id}
            onClick={() => setScope(item.id)}
          >
            {item.label} <span>{item.count}</span>
          </button>)}
        </div>

        <label className="select-field catalog-sort-field">
          <span>Сортировка</span>
          <select
            value={catalogSort}
            onChange={event => updateParams(params => {
              if (event.target.value === 'default') params.delete('sort')
              else params.set('sort', event.target.value)
            })}
          >
            <option value="default">По умолчанию</option>
            <option value="score">По редакционному баллу</option>
            <option value="newest">Сначала новые</option>
            <option value="oldest">Сначала старые</option>
            <option value="name">По названию</option>
          </select>
        </label>

        <button
          type="button"
          className={`outline-button catalog-fav-toggle${favoritesOnly ? ' selected' : ''}`}
          aria-pressed={favoritesOnly}
          onClick={() => updateParams(params => {
            if (favoritesOnly) params.delete('fav')
            else params.set('fav', '1')
          })}
        >
          <Heart size={16} fill={favoritesOnly ? 'currentColor' : 'none'} aria-hidden="true" />
          Избранное{favorites.length > 0 ? ` · ${favorites.length}` : ''}
        </button>

        <button type="button" className="outline-button" disabled={loading} onClick={() => void refresh(true)}>
          <RefreshCw size={16} aria-hidden="true" /> {loading ? 'Обновляем…' : 'Обновить HF'}
        </button>
      </div>

      {stale && !loading && <p className="online-catalog-status catalog-stale-hint" role="status">
        Снимок Hugging Face старше 24 часов — нажмите „Обновить“
      </p>}

      <div className="online-catalog-sources catalog-sources">
        <a href="https://huggingface.co/models" target="_blank" rel="noreferrer">Hugging Face Hub <ArrowUpRight size={13} aria-hidden="true" /></a>
        {benchmarks.map(benchmark => <a key={benchmark.dataset} href={`https://huggingface.co/datasets/${benchmark.dataset}`} target="_blank" rel="noreferrer">{benchmark.name} <ArrowUpRight size={13} aria-hidden="true" /></a>)}
        {latest && <time dateTime={latest}>Онлайн-снимок · {updatedDate.format(new Date(latest))}</time>}
        <span>Редакционный срез · проверено 11.12.2026</span>
      </div>
      {message && <p className="online-catalog-status" role="status">{message}</p>}

      {(activeChips.length > 0 || normalizedQuery || favoritesOnly || includeUnverified) && <div className="catalog-active-row" aria-label="Активные фильтры">
        <div className="catalog-active-chips">
          {normalizedQuery && <button type="button" className="active-filter-chip" onClick={() => updateParams(params => params.delete('q'))}>
            Поиск: «{normalizedQuery}» <X size={13} aria-hidden="true" />
          </button>}
          {activeChips.map(chip => <button
            key={`${chip.group}-${chip.value}`}
            type="button"
            className="active-filter-chip"
            title={filterGroupMeta[chip.group].label}
            onClick={() => toggleFilter(chip.group, chip.value)}
          >
            {chip.label} <X size={13} aria-hidden="true" />
          </button>)}
          {favoritesOnly && <button type="button" className="active-filter-chip" onClick={() => updateParams(params => params.delete('fav'))}>
            Только избранное <X size={13} aria-hidden="true" />
          </button>}
          {includeUnverified && <button type="button" className="active-filter-chip" onClick={toggleUnverified}>
            Неподтверждённые бенчмарки <X size={13} aria-hidden="true" />
          </button>}
        </div>
        <button type="button" className="catalog-reset-link" onClick={resetFilters}><RotateCcw size={14} aria-hidden="true" /> Сбросить всё</button>
      </div>}

      <div className="catalog-layout">
        <aside className="catalog-sidebar" aria-label="Фильтры каталога">
          <CatalogFilters
            groups={filterGroups}
            filters={filters}
            resultCount={filteredItems.length}
            activeCount={activeCount}
            includeUnverified={includeUnverified}
            showUnverifiedToggle={scope !== 'editorial' && hasUnverifiedBenchmarks}
            onToggleUnverified={toggleUnverified}
            idPrefix="desktop"
            onToggle={toggleFilter}
            onReset={resetFilters}
          />
        </aside>

        <div className="catalog-results">
          <div className="catalog-results-bar">
            <button id="mobile-filters-button" type="button" className="outline-button catalog-mobile-filter-button" onClick={() => setMobileFiltersOpen(true)} aria-haspopup="dialog">
              <SlidersHorizontal size={16} aria-hidden="true" /> Фильтры
              {activeChips.length > 0 && <span className="filter-count-badge">{activeChips.length}</span>}
            </button>
            <p className="catalog-result-count" aria-live="polite">
              {filteredItems.length > 0
                ? <>
                  Найдено: <strong>{modelsCountLabel(filteredItems.length)}</strong>
                  {sortedItems.length > visibleItems.length && <span> · показано {visibleItems.length}</span>}
                </>
                : loading && scope !== 'editorial'
                  ? 'Загружаем онлайн-каталог…'
                  : 'По этим условиям совпадений нет.'}
            </p>
            {filteredItems.length > 0 && scope !== 'editorial' && <span className="catalog-result-scope">{scope === 'online' ? 'Hugging Face Hub' : 'рейтинг + HF'}</span>}
          </div>

          {visibleItems.length > 0 ? <>
            <div className="catalog-card-grid">
              {visibleItems.map(item => item.source === 'editorial'
                ? <EditorialModelCard
                  key={item.uid}
                  item={item}
                  score={scoreById.get(item.model.id) ?? 0}
                  selected={selectedIds.includes(item.model.id)}
                  compareDisabled={selectedIds.length >= 3 && !selectedIds.includes(item.model.id)}
                  favorite={favorites.includes(item.uid)}
                  onOpen={openItem}
                  onToggleCompare={toggleSelected}
                  onToggleFavorite={toggleFavorite}
                />
                : <OnlineModelCard
                  key={item.uid}
                  item={item}
                  selected={selectedIds.includes(item.uid)}
                  compareDisabled={selectedIds.length >= 3 && !selectedIds.includes(item.uid)}
                  favorite={favorites.includes(item.uid)}
                  onOpen={openItem}
                  onToggleCompare={toggleSelected}
                  onToggleFavorite={toggleFavorite}
                />)}
            </div>
            {sortedItems.length > visibleItems.length && <div className="catalog-more-wrap">
              <button type="button" className="outline-button catalog-more-button" onClick={() => setLimit(current => current + pageSize)}>
                Показать ещё <span>{Math.min(pageSize, sortedItems.length - visibleItems.length)}</span>
              </button>
              <span>Осталось: {modelsCountLabel(sortedItems.length - visibleItems.length)}</span>
            </div>}
          </> : <div className="empty-state catalog-empty">
            <strong>{loading && scope !== 'editorial' ? 'Загружаем онлайн-каталог…' : 'Ничего не найдено'}</strong>
            <p>Под строгие фильтры не попала ни одна модель. Снимите часть условий, смените раздел каталога или сбросьте фильтры.</p>
            {!includeUnverified && hasUnverifiedBenchmarks && normalizedQuery && <p>Ищете по названию бенчмарка? В срезе все замеры — без проверки Hub, поэтому строгие фильтры их не учитывают. Включите «Учитывать неподтверждённые бенчмарки» в фильтрах.</p>}
            {activeCount > 0 && <button type="button" className="outline-button" onClick={resetFilters}><RotateCcw size={16} aria-hidden="true" /> Сбросить фильтры</button>}
          </div>}
        </div>
      </div>
    </section>

    <div id="editorial-models">
      <div className="editorial-heading">
        <h2>Редакционный рейтинг</h2>
        <p>Отдельный вход в рейтинг: сводный балл 0–100 из семи взвешенных оценок редакции по проверенным источникам. Веса можно настроить, а рядом сохранена полная сравнительная матрица.</p>
      </div>
      <RankingSection ranked={ranked} weights={weights} setWeights={setWeights} />
      <ModelTable
        visible={matrixVisible}
        allRanked={ranked}
        weights={weights}
        expandedId={expandedId}
        setExpandedId={setExpandedId}
        selectedIds={selectedIds}
        toggleSelected={toggleSelected}
        onReset={resetMatrix}
        toolbar={<>
          <label className="select-field"><span>Доступ</span><select value={matrixAccess} onChange={event => setMatrixAccess(event.target.value as 'all' | AccessType)}>
            <option value="all">Все варианты</option>
            <option value="subscription">Подписка</option>
            <option value="free-api">Бесплатно / API</option>
            <option value="regional">Региональный</option>
          </select></label>
          <label className="select-field"><span>Сортировка</span><select value={matrixSort} onChange={event => setMatrixSort(event.target.value)}>
            <option value="score">По рейтингу</option>
            <option value="intelligence">По интеллекту</option>
            <option value="documents">По документам</option>
            <option value="agents">По агентам</option>
            <option value="gameDev">По game-dev</option>
            <option value="multimodal">По медиа</option>
            <option value="price">Сначала дешевле</option>
            <option value="company">По компании</option>
          </select></label>
          <button className="reset-button" onClick={resetMatrix}><RotateCcw size={16} aria-hidden="true" /><span>Сбросить</span></button>
        </>}
      />
    </div>

    {mobileFiltersOpen && <FilterDrawer
      groups={filterGroups}
      filters={filters}
      resultCount={filteredItems.length}
      activeCount={activeCount}
      includeUnverified={includeUnverified}
      showUnverifiedToggle={scope !== 'editorial' && hasUnverifiedBenchmarks}
      onToggleUnverified={toggleUnverified}
      onToggle={toggleFilter}
      onReset={resetFilters}
      onClose={() => setMobileFiltersOpen(false)}
    />}

    {isOverlay && requestedItem && navState && <ModelDetailOverlay
      originRect={navState.originRect ?? null}
      returnFocusId={navState.returnFocusId ?? cardTriggerId(requestedItem.uid)}
      labelledBy="model-detail-title"
      onClose={closeOverlay}
    >
      <ModelDetailContent
        item={requestedItem}
        editorialModels={models}
        onlineItems={onlineItems}
        weights={weights}
        selected={requestedSelected}
        compareDisabled={selectedIds.length >= 3 && !requestedSelected}
        favorite={favorites.includes(requestedItem.uid)}
        snapshotUpdatedAt={latest}
        onToggleCompare={toggleSelected}
        onToggleFavorite={toggleFavorite}
      />
    </ModelDetailOverlay>}
  </>
}
