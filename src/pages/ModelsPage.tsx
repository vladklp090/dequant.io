import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUpRight, RefreshCw, RotateCcw, Search, X } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { PageIntro } from '../components/PageIntro'
import { RankingSection } from '../components/RankingSection'
import { ModelTable } from '../components/ModelTable'
import { OnlineModelList } from '../components/OnlineModelList'
import { useCatalog } from '../context/CatalogContext'
import { editorialScore, type AccessType, type ScoreKey } from '../data/models'
import { benchmarks, modelTasks, type ModelTask } from '../data/onlineModels'
import { useOnlineModels } from '../hooks/useOnlineModels'

const updatedDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' })

interface Props {
  weights: Record<ScoreKey, number>
  setWeights: (weights: Record<ScoreKey, number>) => void
  selectedIds: string[]
  toggleSelected: (id: string) => void
}

export default function ModelsPage({ weights, setWeights, selectedIds, toggleSelected }: Props) {
  const { models } = useCatalog()
  const { snapshot, loading, message, refresh } = useOnlineModels()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedModel = searchParams.get('model')
  const requestedTask = searchParams.get('task')
  const task = requestedTask && Object.hasOwn(modelTasks, requestedTask) ? requestedTask as ModelTask : 'all'
  const showEditorial = task === 'all' || task === 'llm'
  const [query, setQuery] = useState('')
  const [access, setAccess] = useState<'all' | AccessType>('all')
  const [sort, setSort] = useState('score')
  const [expandedId, setExpandedId] = useState<string | null>(requestedModel)

  const ranked = useMemo(() => models.map(model => ({ model, score: editorialScore(model, weights) })).sort((a, b) => b.score - a.score), [models, weights])
  const visible = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    const filtered = ranked.filter(({ model }) => (!normalized || `${model.company} ${model.name} ${model.bestFor} ${model.verdict}`.toLowerCase().includes(normalized)) && (access === 'all' || model.access === access))
    if (sort === 'score') return filtered
    return [...filtered].sort((a, b) => {
      if (sort === 'company') return a.model.company.localeCompare(b.model.company)
      if (sort === 'price') return (a.model.monthlyPrice ?? Number.MAX_SAFE_INTEGER) - (b.model.monthlyPrice ?? Number.MAX_SAFE_INTEGER)
      return b.model.scores[sort as ScoreKey] - a.model.scores[sort as ScoreKey]
    })
  }, [ranked, query, access, sort])

  const reset = useCallback(() => {
    setQuery(''); setAccess('all'); setSort('score')
    setSearchParams({}, { replace: true })
  }, [setSearchParams])

  useEffect(() => {
    if (!showEditorial || !requestedModel || !models.some(model => model.id === requestedModel)) return
    const timer = window.setTimeout(() => {
      setQuery(''); setAccess('all'); setExpandedId(requestedModel)
      const desktop = document.getElementById(`model-${requestedModel}`)
      const mobile = document.getElementById(`mobile-model-${requestedModel}`)
      const target = desktop && desktop.offsetParent !== null ? desktop : mobile
      target?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' })
    }, 180)
    return () => window.clearTimeout(timer)
  }, [requestedModel, models, showEditorial])

  const normalized = query.trim().toLowerCase()
  const latest = Object.values(snapshot).map(source => source.updatedAt).sort().at(-1)

  return (
    <>
      <PageIntro eyebrow="Каталог" title="Модели и рейтинг" description="Найдите модель для конкретной задачи, откройте результаты бенчмарков или сравните до трёх моделей из редакционного рейтинга." />
      <section className="online-catalog" aria-labelledby="online-models-heading">
        <div className="online-catalog-heading">
          <div>
            <h2 id="online-models-heading">Модели по задачам</h2>
            <p>Проверяем источники ежедневно при посещении каталога.</p>
          </div>
          {showEditorial && <button className="text-button" onClick={() => document.getElementById('editorial-models')?.scrollIntoView()}><ArrowDown size={16} /> К редакционному рейтингу</button>}
        </div>
        <div className="guide-categories model-task-filters" role="group" aria-label="Задачи моделей">
          {(['all', ...Object.keys(modelTasks)] as (ModelTask | 'all')[]).map(item =>
            <button type="button" key={item} className={task === item ? 'active' : ''} aria-pressed={task === item}
              onClick={() => setSearchParams(item === 'all' ? {} : { task: item }, { replace: true })}>
              {item === 'all' ? 'Все задачи' : modelTasks[item]}
            </button>
          )}
        </div>
        <div className="online-catalog-tools">
          <label className="guide-search"><Search size={18} /><span className="sr-only">Поиск по моделям</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Модель, компания или задача…" />{query && <button onClick={() => setQuery('')} aria-label="Очистить поиск"><X size={16} /></button>}</label>
          <button type="button" className="outline-button" disabled={loading} onClick={() => void refresh(true)}><RefreshCw size={16} /> {loading ? 'Обновляем…' : 'Обновить'}</button>
        </div>
        <div className="online-catalog-sources">
          <a href="https://huggingface.co/models" target="_blank" rel="noreferrer">Hugging Face Hub <ArrowUpRight size={13} /></a>
          {benchmarks.map(benchmark => <a key={benchmark.dataset} href={`https://huggingface.co/datasets/${benchmark.dataset}`} target="_blank" rel="noreferrer">{benchmark.name} <ArrowUpRight size={13} /></a>)}
          {latest && <time dateTime={latest}>Последняя загрузка · {updatedDate.format(new Date(latest))}</time>}
        </div>
        {message && <p className="online-catalog-status" role="status">{message}</p>}
        <OnlineModelList key={`${task}/${normalized}`} snapshot={snapshot} task={task} query={normalized} loading={loading} />
      </section>
      {showEditorial && <div id="editorial-models">
        <div className="editorial-heading">
          <h2>Редакционный рейтинг</h2>
          <p>Сводный балл 0–100 из семи взвешенных оценок. Фильтры и сортировка находятся прямо над сравнительной матрицей.</p>
        </div>
        <RankingSection ranked={ranked} weights={weights} setWeights={setWeights} />
        <ModelTable visible={visible} allRanked={ranked} weights={weights} expandedId={expandedId} setExpandedId={setExpandedId} selectedIds={selectedIds} toggleSelected={toggleSelected} onReset={reset} toolbar={<>
          <label className="select-field"><span>Доступ</span><select value={access} onChange={event => setAccess(event.target.value as 'all' | AccessType)}><option value="all">Все варианты</option><option value="subscription">Подписка</option><option value="free-api">Бесплатно / API</option><option value="regional">Региональный</option></select></label>
          <label className="select-field"><span>Сортировка</span><select value={sort} onChange={event => setSort(event.target.value)}><option value="score">По рейтингу</option><option value="intelligence">По интеллекту</option><option value="documents">По документам</option><option value="agents">По агентам</option><option value="gameDev">По game-dev</option><option value="multimodal">По медиа</option><option value="price">Сначала дешевле</option><option value="company">По компании</option></select></label>
          <button className="reset-button" onClick={reset}><RotateCcw size={16} /><span>Сбросить</span></button>
        </>} />
      </div>}
    </>
  )
}
