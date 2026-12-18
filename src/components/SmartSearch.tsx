import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, ArrowUpRight, Calculator, Info, Search, X } from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useCatalog } from '../context/CatalogContext'
import { useOnlineModels } from '../hooks/useOnlineModels'
import { runSearch, searchExamples, type SearchResult } from '../lib/search'
import {
  SEARCH_FILTER_KEYS,
  isSubstantiveQuestion,
  type AssistantAskResponse,
  type AssistantStatus,
  type SearchFilterKey,
} from '../lib/assistantTypes'
import { AssistantClientError, askAssistant, fetchAssistantStatus, isAbortError } from '../lib/assistantClient'
import { AssistantPanel } from './AssistantPanel'

const groupMeta = {
  model: 'Редакционный рейтинг',
  online: 'Онлайн-каталог',
  article: 'Статьи',
  tool: 'Инструменты',
} as const

const QUERY_PARAM = 'q'
const SKIP_PARAM = 'skip'

/** Снятые условия из URL: только известные ключи фильтров, в каноническом порядке. */
function parseSkip(value: string | null): SearchFilterKey[] {
  if (!value) return []
  const requested = new Set(value.split(',').map(item => item.trim()).filter(Boolean))
  return SEARCH_FILTER_KEYS.filter(key => requested.has(key))
}

function serializeSkip(keys: SearchFilterKey[]): string {
  return SEARCH_FILTER_KEYS.filter(key => keys.includes(key)).join(',')
}

type AskState = 'idle' | 'loading' | 'done' | 'error'

interface StatusSnapshot {
  resolved: boolean
  status: AssistantStatus | null
}

export function SmartSearch() {
  const { models } = useCatalog()
  const { snapshot, loading } = useOnlineModels()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const searchKey = searchParams.toString()
  const params = useMemo(() => new URLSearchParams(searchKey), [searchKey])
  // Запрос и снятые условия живут в URL (?q=&skip=): возврат с карточки
  // восстанавливает поиск, а ввод/снятие чипа обновляют адрес через replace.
  const query = params.get(QUERY_PARAM) ?? ''
  const ignored = useMemo(() => parseSkip(params.get(SKIP_PARAM)), [params])

  const [open, setOpen] = useState(() => (params.get(QUERY_PARAM) ?? '').trim().length > 0)
  const [active, setActive] = useState(-1)
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // Клик/тап вне `.smart-search` (поле, панель «Например», результаты и
  // панель помощника — всё внутри rootRef) закрывает выпадающую панель.
  // Слушаем pointerdown, а не click: панель успевает закрыться до клика по
  // ссылке-результату, при этом клик по самой ссылке (pointerdown внутри
  // rootRef) панель не закрывает, поэтому переход по ней срабатывает как
  // раньше. Фаза capture — чтобы сработать, даже если обработчик цели
  // останавливает всплытие. Ответ помощника живёт отдельно от open и не
  // сбрасывается: закрытие панели поиска его не ломает.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const root = rootRef.current
      if (!root) return
      const target = event.target
      if (target instanceof Node && root.contains(target)) return
      setOpen(false)
      setActive(-1)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open])

  // Помощник: статус проверяем один раз с таймаутом; при выключенном/недоступном
  // сервере остаётся обычный поиск без каких-либо кнопок-обманок.
  const [assistantState, setAssistantState] = useState<{ checked: boolean; status: AssistantStatus | null }>({ checked: false, status: null })
  const [askState, setAskState] = useState<AskState>('idle')
  const [assistantResult, setAssistantResult] = useState<AssistantAskResponse | null>(null)
  const [askError, setAskError] = useState<AssistantClientError | null>(null)
  const statusPromiseRef = useRef<Promise<AssistantStatus | null> | null>(null)
  const statusSnapshotRef = useRef<StatusSnapshot>({ resolved: false, status: null })
  const activeRequestRef = useRef<AbortController | null>(null)
  const requestSeqRef = useRef(0)

  // Синхронизация с внешним изменением URL (назад/вперёд, ссылка на /#/?q=…):
  // собственные обновления (ввод, чипы, очистка) не должны затирать ввод,
  // поэтому помечаем ключ, который записали сами.
  const [selfNavKey, setSelfNavKey] = useState<string | null>(null)
  const [lastSearchKey, setLastSearchKey] = useState(searchKey)
  if (lastSearchKey !== searchKey) {
    setLastSearchKey(searchKey)
    if (selfNavKey === searchKey) {
      setSelfNavKey(null)
    } else {
      setOpen((params.get(QUERY_PARAM) ?? '').trim().length > 0)
      setActive(-1)
      setAssistantResult(null)
      setAskError(null)
      setAskState('idle')
    }
  }

  useEffect(() => {
    let cancelled = false
    const promise = fetchAssistantStatus({ timeoutMs: 1500 })
    statusPromiseRef.current = promise
    void promise.then(status => {
      statusSnapshotRef.current = { resolved: true, status }
      if (cancelled) return
      statusPromiseRef.current = null
      setAssistantState({ checked: true, status })
    })
    return () => {
      cancelled = true
      activeRequestRef.current?.abort()
    }
  }, [])

  // При смене запроса/условий (в т. ч. внешнем переходе по URL) прерываем
  // незавершённый запрос к помощнику, чтобы старый ответ не «догнал» новый запрос.
  useEffect(() => () => {
    activeRequestRef.current?.abort()
  }, [searchKey])

  const outcome = useMemo(() => runSearch(query, { models, snapshot, ignored }), [query, models, snapshot, ignored])
  const groups = useMemo(() => ([
    { kind: 'model' as const, items: outcome.results.filter(item => item.kind === 'model').slice(0, 4) },
    { kind: 'online' as const, items: outcome.results.filter(item => item.kind === 'online').slice(0, 4) },
    { kind: 'article' as const, items: outcome.results.filter(item => item.kind === 'article').slice(0, 3) },
    { kind: 'tool' as const, items: outcome.results.filter(item => item.kind === 'tool').slice(0, 2) },
  ]).filter(group => group.items.length), [outcome.results])
  const flat = useMemo(() => groups.flatMap(group => group.items), [groups])
  const hasQuery = query.trim().length > 0
  const assistantStatus = assistantState.checked ? assistantState.status : null
  const assistantEnabled = assistantStatus?.enabled === true

  const clearAssistant = useCallback(() => {
    activeRequestRef.current?.abort()
    activeRequestRef.current = null
    requestSeqRef.current += 1
    setAssistantResult(null)
    setAskError(null)
    setAskState('idle')
  }, [])

  const writeParams = useCallback((nextQuery: string, nextSkip: SearchFilterKey[]) => {
    const next = new URLSearchParams(searchKey)
    if (nextQuery) next.set(QUERY_PARAM, nextQuery)
    else next.delete(QUERY_PARAM)
    const skip = serializeSkip(nextSkip)
    if (skip) next.set(SKIP_PARAM, skip)
    else next.delete(SKIP_PARAM)
    const nextKey = next.toString()
    if (nextKey === searchKey) return
    setSelfNavKey(nextKey)
    setSearchParams(next, { replace: true })
  }, [searchKey, setSearchParams])

  // Ввод текста: сбрасываем снятые условия (skip), открываем панель, скрываем
  // старый ответ помощника. Генерация — только по отправке, не на каждую букву.
  const updateQuery = (value: string) => {
    clearAssistant()
    setActive(-1)
    setOpen(true)
    writeParams(value, [])
  }

  const removeFilter = (id: SearchFilterKey) => {
    clearAssistant()
    setActive(-1)
    setOpen(true)
    writeParams(query, [...ignored, id])
  }

  const runAssistant = useCallback(async (question: string, skipKeys: SearchFilterKey[]) => {
    activeRequestRef.current?.abort()
    const controller = new AbortController()
    activeRequestRef.current = controller
    const seq = requestSeqRef.current + 1
    requestSeqRef.current = seq
    setAskState('loading')
    setAskError(null)
    setAssistantResult(null)
    try {
      const result = await askAssistant(
        { query: question, ...(skipKeys.length ? { ignored: skipKeys } : {}) },
        { signal: controller.signal },
      )
      if (seq !== requestSeqRef.current) return
      activeRequestRef.current = null
      setAssistantResult(result)
      setAskState('done')
      // Сервер — источник истины: если вопрос оказался обычным поиском, возвращаем список.
      if (result.route === 'ordinary') setOpen(true)
    } catch (error) {
      if (seq !== requestSeqRef.current || isAbortError(error)) return
      activeRequestRef.current = null
      setAskError(
        error instanceof AssistantClientError
          ? error
          : new AssistantClientError('network_error', 0, 'Не удалось получить ответ помощника. Обычный поиск продолжает работать.'),
      )
      setAskState('error')
    }
  }, [])

  const resolveStatus = async (): Promise<AssistantStatus | null> => {
    if (statusSnapshotRef.current.resolved) return statusSnapshotRef.current.status
    if (statusPromiseRef.current) {
      const status = await statusPromiseRef.current
      return statusSnapshotRef.current.resolved ? statusSnapshotRef.current.status : status
    }
    return null
  }

  // Отправка: единственный момент, когда вызывается генерация. Только для
  // содержательного вопроса и только при включённом помощнике.
  const submit = async () => {
    const trimmed = query.trim()
    if (!trimmed) {
      setOpen(true)
      return
    }
    let status = assistantState.checked ? assistantState.status : null
    if (!assistantState.checked) {
      status = await resolveStatus()
      statusSnapshotRef.current = { resolved: true, status }
      setAssistantState({ checked: true, status })
    }
    if (status?.enabled && isSubstantiveQuestion(trimmed)) {
      setOpen(false)
      setActive(-1)
      await runAssistant(trimmed, ignored)
      return
    }
    setOpen(true)
    setActive(flat.length ? 0 : -1)
  }

  const go = (result: SearchResult) => {
    setOpen(false)
    navigate(result.href)
  }

  const dismissAssistant = () => {
    clearAssistant()
    inputRef.current?.focus()
  }

  const retryAssistant = () => {
    const trimmed = query.trim()
    if (!trimmed || !assistantEnabled) return
    setOpen(false)
    void runAssistant(trimmed, ignored)
  }

  const showAssistantPanel = assistantEnabled && (askState === 'loading' || askState === 'error' || (assistantResult !== null && assistantResult.route !== 'ordinary'))
  const assistantHint = assistantEnabled
    ? assistantStatus?.testProvider
      ? ' · помощник: тестовый провайдер (без настоящей модели)'
      : ' · помощник включён'
    : ''
  // В пустом состоянии по запросу про память/VRAM показываем ссылку на калькулятор
  // даже при выключенном помощнике (§1/§10).
  const showCalculatorLink = flat.length === 0 && outcome.notes.some(note => /Недостаточно данных/i.test(note)) && outcome.suggestions.some(suggestion => /калькулятор/i.test(suggestion))

  return <div className="smart-search" ref={rootRef}>
    <form role="search" onSubmit={event => { event.preventDefault(); void submit() }}>
      <label className="sr-only" htmlFor="smart-search-input">Что вы хотите сделать?</label>
      <Search className="smart-search-icon" size={22} aria-hidden="true" />
      <input
        ref={inputRef}
        id="smart-search-input"
        type="search"
        value={query}
        onChange={event => updateQuery(event.target.value)}
        // Повторный ввод/клик по уже сфокусированному полю после Escape снова
        // открывает панель (даже если текст не изменился: input event без onChange).
        onInput={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onFocus={() => setOpen(true)}
        onKeyDown={event => {
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            setOpen(true)
            setActive(current => Math.min(current + 1, Math.max(flat.length - 1, 0)))
          } else if (event.key === 'ArrowUp') {
            event.preventDefault()
            setActive(current => Math.max(current - 1, 0))
          } else if (event.key === 'Escape') {
            // preventDefault: иначе Chrome нативно очищает input[type=search].
            event.preventDefault()
            event.stopPropagation()
            if (open) {
              setOpen(false)
              setActive(-1)
            } else if (askState !== 'idle' || assistantResult) {
              clearAssistant()
            }
          } else if (event.key === 'Enter' && open && active >= 0 && flat[active]) {
            event.preventDefault()
            go(flat[active])
          }
        }}
        placeholder="Что вы хотите сделать?"
        role="combobox"
        autoComplete="off"
        spellCheck={false}
        aria-expanded={open && hasQuery}
        aria-controls={hasQuery ? 'smart-search-results' : undefined}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 && flat[active] ? `smart-result-${active}` : undefined}
      />
      {hasQuery && <button type="button" className="smart-search-clear" onClick={() => { updateQuery(''); inputRef.current?.focus() }} aria-label="Очистить поиск"><X size={17} /></button>}
      <button type="submit" className="smart-search-submit" aria-label="Найти">
        <ArrowRight size={21} aria-hidden="true" />
      </button>
    </form>

    <p className="sr-only" aria-live="polite">{hasQuery ? `Найдено результатов: ${outcome.results.length}` : ''}</p>

    {open && <div className="smart-search-panel">
      {!hasQuery ? <div className="smart-search-examples">
        <p className="smart-search-label">Например</p>
        <div>{searchExamples.map(example => <button key={example} type="button" onClick={() => { updateQuery(example); inputRef.current?.focus() }}>{example}</button>)}</div>
        <p className="smart-search-hint">{assistantEnabled
          ? 'Обычный поиск идёт по опубликованным моделям, задачам, статьям и инструментам и не отправляет запрос наружу. Помощник отвечает только после отправки содержательного вопроса — по материалам dequant.io.'
          : 'Поиск идёт по опубликованным моделям, задачам, статьям и инструментам. Без ИИ и без отправки запроса наружу.'}</p>
      </div> : <>
        {outcome.activeFilters.length > 0 && <div className="smart-search-filters">
          <span className="smart-search-label">Условия</span>
          {outcome.activeFilters.map(filter => <button key={filter.id} type="button" onClick={() => removeFilter(filter.id)} aria-label={`Убрать условие «${filter.label}»`}>
            {filter.label}<X size={13} aria-hidden="true" />
          </button>)}
        </div>}
        {outcome.notes.length > 0 && <div className="smart-search-notes">
          {outcome.notes.map(note => <p key={note}><Info size={14} aria-hidden="true" />{note}</p>)}
        </div>}

        {flat.length > 0 ? <div id="smart-search-results" className="smart-search-results" role="listbox" aria-label="Результаты поиска">
          {groups.map(group => <div className="smart-search-group" key={group.kind}>
            <p className="smart-search-group-label" role="presentation">{groupMeta[group.kind]}</p>
            {group.items.map(item => {
              const index = flat.indexOf(item)
              return <Link
                key={item.id}
                id={`smart-result-${index}`}
                to={item.href}
                role="option"
                aria-selected={active === index}
                className={`smart-search-result${active === index ? ' is-active' : ''}`}
                onMouseEnter={() => setActive(index)}
                onClick={() => setOpen(false)}
              >
                <span className="smart-search-result-copy"><strong>{item.title}</strong><small>{item.subtitle}</small></span>
                <span className="smart-search-result-meta">{item.meta}</span>
                <ArrowUpRight size={16} aria-hidden="true" />
              </Link>
            })}
          </div>)}
        </div> : <div className="smart-search-empty">
          <p><strong>Ничего не найдено.</strong> Условия не ослаблены автоматически.</p>
          {outcome.suggestions.map(suggestion => <p key={suggestion}>{suggestion}</p>)}
          {showCalculatorLink && <Link className="smart-search-calc" to="/calculator" onClick={() => setOpen(false)}>
            <Calculator size={15} aria-hidden="true" />
            Открыть локальный калькулятор
            <ArrowUpRight size={14} aria-hidden="true" />
          </Link>}
        </div>}

        <div className="smart-search-foot">
          <span>{loading ? 'Загружаем онлайн-каталог…' : `Найдено: ${outcome.results.length}`}{assistantHint}</span>
          <span>Enter — открыть, ↑ ↓ — выбрать, Esc — закрыть</span>
        </div>
      </>}
    </div>}

    {showAssistantPanel && <AssistantPanel
      query={query.trim()}
      status={assistantStatus}
      loading={askState === 'loading'}
      result={assistantResult}
      error={askError}
      onRetry={retryAssistant}
      onDismiss={dismissAssistant}
    />}
  </div>
}
