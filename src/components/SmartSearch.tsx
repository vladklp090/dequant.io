import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { ArrowRight, ArrowUpRight, Calculator, Info, Search, Sparkles, X } from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useCatalog } from '../context/CatalogContext'
import { useOnlineModels } from '../hooks/useOnlineModels'
import { runSearch, searchExamples, type SearchResult } from '../lib/search'
import {
  SEARCH_FILTER_KEYS,
  type AssistantHistoryMessage,
  type AssistantStatus,
  type SearchFilterKey,
} from '../lib/assistantTypes'
import { AssistantClientError, askAssistant, fetchAssistantStatus, isAbortError } from '../lib/assistantClient'
import {
  AUTO_START_DELAY_MS,
  assistantReplyText,
  autoStartKey,
  historyFromMessages,
  promptSuggestions,
  shouldAutoStart,
  type ChatErrorState,
  type ChatMessage,
} from '../lib/searchChat'
import { SearchChat } from './SearchChat'
import { TypingPlaceholder } from './TypingPlaceholder'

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

interface StatusSnapshot {
  resolved: boolean
  status: AssistantStatus | null
}

/** Открыто ли чат-окно (портал в body). Проверка по DOM нужна в таймерах и
 *  обработчиках, чтобы не читать ref во время рендера. */
function isChatOpenInDom(): boolean {
  return document.querySelector('.search-chat') !== null
}

/** Запрос в чат: вопрос + снятые условия + история (последние реплики). */
interface ChatRequest {
  query: string
  ignored: SearchFilterKey[]
  history: AssistantHistoryMessage[]
}

/**
 * Поиск dequantLabs = чат с ИИ.
 *
 *  - Пока пользователь печатает, в панели «вылетают» подсказки: вопросы к ИИ
 *    (курируемые промпты) и подходящие результаты поиска.
 *  - Если подсказками не воспользоваться, через паузу 1.5 с ИИ запускается сам
 *    и открывает отдельное чат-окно (портал в body): на приветствия/small talk,
 *    вопросы и обычные фразы («openai astra», «абракадабра»). Короткий
 *    технический токен («vram») сам чат не открывает. Enter/стрелка запускают
 *    чат сразу; при выбранном стрелками результате Enter по-прежнему открывает
 *    карточку. Из ответа ассистента автопереходов нет — только клик по варианту.
 *  - Автозапуск вооружается только реальным вводом/кликом пользователя:
 *    восстановление из URL и программный ввод не запускают ИИ.
 *  - При выключенном/недоступном помощнике остаётся прежний быстрый поиск
 *    (результаты, условия, оговорки, клавиатура, URL ?q=&skip=).
 */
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
  // Ключ URL, который записали сами (ввод, чипы, очистка, старт чата из
  // подсказки): внешнее изменение URL не должно затирать ввод и открытый чат.
  const [selfNavKey, setSelfNavKey] = useState<string | null>(null)
  const [lastSearchKey, setLastSearchKey] = useState(searchKey)

  // ── Помощник: статус, чат, история ────────────────────────────────────────
  const [assistantState, setAssistantState] = useState<{ checked: boolean; status: AssistantStatus | null }>({ checked: false, status: null })
  const statusPromiseRef = useRef<Promise<AssistantStatus | null> | null>(null)
  const statusSnapshotRef = useRef<StatusSnapshot>({ resolved: false, status: null })

  const [chatOpen, setChatOpen] = useState(false)
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
  const [chatLoading, setChatLoading] = useState(false)
  const [chatError, setChatError] = useState<ChatErrorState | null>(null)
  const chatAbortRef = useRef<AbortController | null>(null)
  const chatSeqRef = useRef(0)
  const chatRequestRef = useRef<ChatRequest | null>(null)
  const messageSeqRef = useRef(0)
  const errorSeqRef = useRef(0)

  // Автозапуск ИИ после паузы.
  const autoTimerRef = useRef<number | null>(null)
  const autoAskedRef = useRef<Set<string>>(new Set())
  const suppressAutoRef = useRef(false)
  // Таймер «вооружён» только реальным вводом/кликом по примеру: клик по полю
  // после восстановления из URL или закрытия чата не должен сам запускать ИИ.
  const autoArmedRef = useRef(false)
  const [autoCancelToken, setAutoCancelToken] = useState(0)

  const assistantStatus = assistantState.checked ? assistantState.status : null
  const assistantEnabled = assistantStatus?.enabled === true

  const resolveStatus = useCallback(async (): Promise<AssistantStatus | null> => {
    if (statusSnapshotRef.current.resolved && statusSnapshotRef.current.status) return statusSnapshotRef.current.status
    if (statusPromiseRef.current) {
      const status = await statusPromiseRef.current
      if (status ?? statusSnapshotRef.current.status) return status ?? statusSnapshotRef.current.status
    }
    // Первый запрос мог не уложиться в таймаут (холодный PHP-прокси/Funnel).
    // Повторяем один раз перед тем, как считать помощника выключенным.
    if (statusSnapshotRef.current.resolved) {
      const promise = fetchAssistantStatus({ timeoutMs: 4000 })
      statusPromiseRef.current = promise
      try {
        const status = await promise
        statusSnapshotRef.current = { resolved: true, status }
        setAssistantState({ checked: true, status })
        return status
      } finally {
        if (statusPromiseRef.current === promise) statusPromiseRef.current = null
      }
    }
    return null
  }, [])

  const cancelAutoStart = useCallback(() => {
    if (autoTimerRef.current !== null) {
      window.clearTimeout(autoTimerRef.current)
      autoTimerRef.current = null
    }
  }, [])

  const nextMessageId = () => {
    messageSeqRef.current += 1
    return `chat-message-${messageSeqRef.current}`
  }

  /** Единственная точка вызова /api/assistant/ask из чата. */
  const askChat = useCallback(async (request: ChatRequest, options: { appendUser: boolean }) => {
    const seq = chatSeqRef.current + 1
    chatSeqRef.current = seq
    chatAbortRef.current?.abort()
    const controller = new AbortController()
    chatAbortRef.current = controller
    chatRequestRef.current = request
    setChatError(null)
    if (options.appendUser) {
      setChatMessages(previous => [...previous, { id: nextMessageId(), role: 'user', text: request.query }])
    }
    setChatLoading(true)
    try {
      const result = await askAssistant(
        {
          query: request.query,
          ...(request.ignored.length ? { ignored: request.ignored } : {}),
          ...(request.history.length ? { history: request.history } : {}),
        },
        { signal: controller.signal },
      )
      if (seq !== chatSeqRef.current) return
      chatAbortRef.current = null
      setChatLoading(false)
      setChatMessages(previous => [...previous, {
        id: nextMessageId(),
        role: 'assistant',
        text: assistantReplyText(result),
        result,
      }])
    } catch (error) {
      if (seq !== chatSeqRef.current || isAbortError(error)) return
      chatAbortRef.current = null
      setChatLoading(false)
      const clientError = error instanceof AssistantClientError
        ? error
        : new AssistantClientError('network_error', 0, 'Не удалось получить ответ помощника. Обычный поиск продолжает работать.')
      errorSeqRef.current += 1
      setChatError({
        error: clientError,
        id: errorSeqRef.current,
        retryUntil: clientError.code === 'rate_limited' && clientError.retryAfter ? Date.now() + clientError.retryAfter * 1000 : 0,
      })
    }
  }, [])

  const closeChat = useCallback(() => {
    autoArmedRef.current = false
    chatSeqRef.current += 1
    chatAbortRef.current?.abort()
    chatAbortRef.current = null
    setChatOpen(false)
    setChatLoading(false)
    setChatError(null)
  }, [])

  const sendFollowUp = useCallback((text: string) => {
    const trimmed = text.trim()
    if (!trimmed) return
    cancelAutoStart()
    // Если предыдущий вопрос завершился ошибкой и пользователь пишет новый
    // вопрос вместо Retry, не тащим неудавшуюся реплику в историю диалога.
    const last = chatMessages[chatMessages.length - 1]
    const base = chatError && last?.role === 'user' ? chatMessages.slice(0, -1) : chatMessages
    const history = historyFromMessages(base)
    void askChat({ query: trimmed, ignored: [...ignored], history }, { appendUser: true })
  }, [askChat, cancelAutoStart, chatError, chatMessages, ignored])

  const retryChat = useCallback(() => {
    const request = chatRequestRef.current
    if (!request) return
    void askChat(request, { appendUser: false })
  }, [askChat])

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

  /** Открыть чат с новым вопросом из поиска (автозапуск, Enter, подсказка). */
  const startChat = useCallback((text: string, options: { syncQuery?: boolean } = {}) => {
    const trimmed = text.trim()
    if (!trimmed) return
    cancelAutoStart()
    // Любой запуск из поиска (в т.ч. ручной) закрывает повторный автозапуск
    // для того же запроса: ИИ не должен сам открываться второй раз.
    autoAskedRef.current.add(autoStartKey(trimmed))
    autoArmedRef.current = false
    setOpen(false)
    setActive(-1)
    setChatMessages([])
    setChatError(null)
    setChatOpen(true)
    if (options.syncQuery) writeParams(trimmed, [])
    const request: ChatRequest = { query: trimmed, ignored: [...ignored], history: [] }
    void askChat(request, { appendUser: true })
  }, [askChat, cancelAutoStart, ignored, writeParams])

  const maybeAutoStart = useCallback(async (value: string) => {
    autoTimerRef.current = null
    const trimmed = value.trim()
    const current = () => (inputRef.current?.value ?? '').trim()
    if (!trimmed || isChatOpenInDom()) return
    if (current() !== trimmed) return
    if (!shouldAutoStart(trimmed)) return
    const key = autoStartKey(trimmed)
    if (autoAskedRef.current.has(key)) return
    const status = await resolveStatus()
    if (!status?.enabled) return
    // Пока проверяли статус, пользователь мог продолжить ввод, выбрать
    // подсказку или закрыть панель — тогда автозапуск отменяется.
    if (isChatOpenInDom() || current() !== trimmed) return
    if (autoAskedRef.current.has(key)) return
    autoArmedRef.current = false
    autoAskedRef.current.add(key)
    startChat(trimmed)
  }, [resolveStatus, startChat])

  const scheduleAutoStart = useCallback((value: string) => {
    cancelAutoStart()
    const trimmed = value.trim()
    if (!trimmed || isChatOpenInDom()) return
    if (!shouldAutoStart(trimmed)) return
    if (autoAskedRef.current.has(autoStartKey(trimmed))) return
    autoArmedRef.current = true
    autoTimerRef.current = window.setTimeout(() => {
      autoTimerRef.current = null
      void maybeAutoStart(trimmed)
    }, AUTO_START_DELAY_MS)
  }, [cancelAutoStart, maybeAutoStart])

  // Синхронизация с внешним изменением URL (назад/вперёд, ссылка на /#/?q=…):
  // собственные обновления (ввод, чипы, очистка, старт чата из подсказки) не
  // должны затирать ввод и открытый чат, поэтому помечаем ключ, который
  // записали сами. При внешнем переходе чат закрывается, запрос — из URL.
  if (lastSearchKey !== searchKey) {
    setLastSearchKey(searchKey)
    if (selfNavKey === searchKey) {
      setSelfNavKey(null)
    } else {
      setOpen((params.get(QUERY_PARAM) ?? '').trim().length > 0)
      setActive(-1)
      // Таймер и незавершённый запрос отменяем эффектами ниже: во время рендера
      // ref трогать нельзя.
      setAutoCancelToken(token => token + 1)
      setChatOpen(false)
      setChatMessages([])
      setChatLoading(false)
      setChatError(null)
    }
  }

  // Внешний переход по URL (назад/вперёд, ссылка на /#/?q=…) отменяет
  // отложенный автозапуск. Собственный ввод сюда не попадает: он меняет
  // searchKey, но не autoCancelToken.
  useEffect(() => {
    if (autoCancelToken === 0) return
    autoArmedRef.current = false
    cancelAutoStart()
  }, [autoCancelToken, cancelAutoStart])

  // Закрытие чата (×, Esc, фон, «Показать результаты», внешний переход)
  // прерывает незавершённый запрос, чтобы ответ не «догнал» закрытое окно.
  useEffect(() => {
    if (chatOpen) return
    chatSeqRef.current += 1
    chatAbortRef.current?.abort()
    chatAbortRef.current = null
  }, [chatOpen])

  // Статус помощника проверяем один раз с таймаутом; при выключенном/недоступном
  // сервере остаётся обычный поиск без каких-либо кнопок-обманок.
  useEffect(() => {
    let cancelled = false
    const promise = fetchAssistantStatus({ timeoutMs: 5000 })
    statusPromiseRef.current = promise
    void promise.then(status => {
      statusSnapshotRef.current = { resolved: true, status }
      if (cancelled) return
      statusPromiseRef.current = null
      setAssistantState({ checked: true, status })
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Клик/тап вне `.smart-search` закрывает панель и отменяет автозапуск; клик
  // по подсказке/результату/кнопке тоже отменяет таймер (пользователь сделал
  // выбор). Клик по самому полю — не выбор подсказки: пауза начинается заново.
  // Слушаем pointerdown в фазе capture, как и раньше: панель закрывается до
  // клика по ссылке, но клик по ссылке внутри rootRef панель не закрывает.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const root = rootRef.current
      if (!root) return
      const target = event.target
      if (!(target instanceof Element)) return
      if (!root.contains(target)) {
        // Клик вне поиска: не перевзводить таймер при уходе курсора с панели.
        suppressAutoRef.current = true
        autoArmedRef.current = false
        cancelAutoStart()
        setOpen(false)
        setActive(-1)
        return
      }
      suppressAutoRef.current = false
      cancelAutoStart()
      if (target.closest('button, a, [role="option"]')) {
        autoArmedRef.current = false
        return
      }
      // Клик по полю продолжает уже начатую паузу (после ввода/примера), но не
      // вооружает таймер сам по себе — например, после возврата из URL.
      if (autoArmedRef.current && (target === inputRef.current || target.closest('input'))) {
        scheduleAutoStart(inputRef.current?.value ?? '')
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open, cancelAutoStart, scheduleAutoStart])

  // При размонтировании отменяем таймер и незавершённый запрос к помощнику.
  useEffect(() => () => {
    if (autoTimerRef.current !== null) {
      window.clearTimeout(autoTimerRef.current)
      autoTimerRef.current = null
    }
    chatAbortRef.current?.abort()
  }, [])

  const outcome = useMemo(() => runSearch(query, { models, snapshot, ignored }), [query, models, snapshot, ignored])
  const groups = useMemo(() => ([
    { kind: 'model' as const, items: outcome.results.filter(item => item.kind === 'model').slice(0, 4) },
    { kind: 'online' as const, items: outcome.results.filter(item => item.kind === 'online').slice(0, 4) },
    { kind: 'article' as const, items: outcome.results.filter(item => item.kind === 'article').slice(0, 3) },
    { kind: 'tool' as const, items: outcome.results.filter(item => item.kind === 'tool').slice(0, 2) },
  ]).filter(group => group.items.length), [outcome.results])
  const flat = useMemo(() => groups.flatMap(group => group.items), [groups])
  const hasQuery = query.trim().length > 0
  const promptIdeas = useMemo(() => promptSuggestions(query, 3), [query])

  // Ввод текста: сбрасываем снятые условия (skip), открываем панель.
  // Автозапуск вооружается только реальным вводом/вставкой пользователя
  // (isTrusted + inputType): автозаполнение, восстановление из URL и
  // программная установка значения не должны запускать ИИ сами.
  const updateQuery = useCallback((value: string, options: { arm?: boolean } = {}) => {
    cancelAutoStart()
    setActive(-1)
    setOpen(true)
    writeParams(value, [])
    if (options.arm) scheduleAutoStart(value)
  }, [cancelAutoStart, scheduleAutoStart, writeParams])

  const handleInputChange = (value: string, trusted: boolean, inputType: string) => {
    suppressAutoRef.current = false
    const autofill = inputType === 'insertReplacementText' || inputType === ''
    const arm = trusted && !autofill && /^(?:insert|delete)/.test(inputType)
    updateQuery(value, { arm })
  }

  const removeFilter = (id: SearchFilterKey) => {
    cancelAutoStart()
    setActive(-1)
    setOpen(true)
    writeParams(query, [...ignored, id])
  }

  // Отправка (Enter без выбранного результата или кнопка-стрелка): при
  // включённом помощнике сразу открываем чат; иначе — прежний быстрый поиск.
  const submit = async () => {
    const trimmed = (inputRef.current?.value ?? query).trim()
    if (!trimmed) {
      setOpen(true)
      return
    }
    cancelAutoStart()
    let status = assistantState.checked ? assistantState.status : null
    if (!assistantState.checked) {
      status = await resolveStatus()
      statusSnapshotRef.current = { resolved: true, status }
      setAssistantState({ checked: true, status })
    }
    if ((inputRef.current?.value ?? '').trim() !== trimmed) return
    if (status?.enabled) {
      startChat(trimmed)
      return
    }
    setOpen(true)
    setActive(flat.length ? 0 : -1)
  }

  // Клик по вопросу-подсказке: при включённом ИИ сразу открывает чат с этим
  // вопросом; при выключенном — подставляет его в обычный поиск.
  const choosePrompt = async (text: string) => {
    cancelAutoStart()
    const status = await resolveStatus()
    if (status?.enabled) {
      startChat(text, { syncQuery: true })
      return
    }
    updateQuery(text)
    setOpen(true)
    inputRef.current?.focus()
  }

  const go = (result: SearchResult) => {
    cancelAutoStart()
    setOpen(false)
    navigate(result.href)
  }

  const showResults = useCallback(() => {
    const lastUser = [...chatMessages].reverse().find(message => message.role === 'user')?.text.trim() ?? ''
    const currentQuery = (inputRef.current?.value ?? '').trim()
    closeChat()
    setOpen(true)
    setActive(-1)
    if (lastUser && lastUser !== currentQuery) writeParams(lastUser, [])
    inputRef.current?.focus()
  }, [chatMessages, closeChat, writeParams])

  const assistantHint = assistantEnabled
    ? assistantStatus?.testProvider
      ? ' · помощник: тестовый провайдер (без настоящей модели)'
      : ' · помощник включён'
    : ''
  // В пустом состоянии по запросу про память/VRAM показываем ссылку на калькулятор
  // даже при выключенном помощнике (§1/§10).
  const showCalculatorLink = flat.length === 0 && outcome.notes.some(note => /Недостаточно данных/i.test(note)) && outcome.suggestions.some(suggestion => /калькулятор/i.test(suggestion))
  const promptsLabel = !assistantState.checked || assistantEnabled ? 'Спросить у ИИ' : 'Попробовать запрос'
  const emptyHint = assistantEnabled
    ? 'ИИ отвечает на любой запрос — даже «привет» или непонятную фразу: подберёт модели по материалам dequantLabs, сравнит варианты или предложит, куда перейти. Если не выбрать подсказку, через пару секунд чат откроется сам.'
    : 'Поиск идёт по опубликованным моделям, задачам, статьям и инструментам. Без ИИ и без отправки запроса наружу.'

  return <div className="smart-search" ref={rootRef}>
    <form role="search" onSubmit={event => { event.preventDefault(); void submit() }}>
      <label className="sr-only" htmlFor="smart-search-input">Что вы хотите сделать?</label>
      <Search className="smart-search-icon" size={22} aria-hidden="true" />
      <input
        ref={inputRef}
        id="smart-search-input"
        type="search"
        value={query}
        onChange={event => {
          const native = event.nativeEvent as InputEvent
          const inputType = typeof native.inputType === 'string' ? native.inputType : ''
          handleInputChange(event.target.value, native.isTrusted === true, inputType)
        }}
        // Повторный ввод/клик по уже сфокусированному полю после Escape снова
        // открывает панель (даже если текст не изменился: input event без onChange).
        onInput={() => setOpen(true)}
        onClick={() => {
          suppressAutoRef.current = false
          setOpen(true)
          // Клик по полю продолжает только уже вооружённую вводом паузу.
          if (autoArmedRef.current) scheduleAutoStart(query)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={event => {
          // Любая клавиша — действие пользователя: текущая пауза автозапуска
          // сбрасывается (новый ввод взведёт её заново через onChange).
          cancelAutoStart()
          autoArmedRef.current = false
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
            } else if (chatOpen) {
              closeChat()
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
      {query.length === 0 && <TypingPlaceholder />}
      {hasQuery && <button type="button" className="smart-search-clear" onClick={() => { updateQuery(''); inputRef.current?.focus() }} aria-label="Очистить поиск"><X size={17} /></button>}
      <button type="submit" className="smart-search-submit" aria-label="Найти">
        <ArrowRight size={21} aria-hidden="true" />
      </button>
    </form>

    <p className="sr-only" aria-live="polite">{hasQuery ? `Найдено результатов: ${outcome.results.length}` : ''}</p>

    {open && <div
      className="smart-search-panel"
      onPointerEnter={() => {
        suppressAutoRef.current = false
        // Пользователь наводится на подсказки — не выдёргиваем панель из-под курсора.
        cancelAutoStart()
      }}
      onPointerLeave={event => {
        if (!autoArmedRef.current) return
        const currentQuery = inputRef.current?.value ?? ''
        const next = event.relatedTarget
        if (next instanceof Node && rootRef.current?.contains(next)) {
          scheduleAutoStart(currentQuery)
          return
        }
        if (!suppressAutoRef.current && !isChatOpenInDom()) {
          scheduleAutoStart(currentQuery)
        }
      }}
    >
      {!hasQuery ? <div className="smart-search-examples">
        <p className="smart-search-label">Например</p>
        <div>{searchExamples.map(example => <button key={example} type="button" onClick={() => { updateQuery(example, { arm: true }); inputRef.current?.focus() }}>{example}</button>)}</div>
        <p className="smart-search-hint">{emptyHint}</p>
      </div> : <>
        {promptIdeas.length > 0 && <div className="smart-search-suggestions" role="group" aria-label="Подсказки запросов">
          <p className="smart-search-label"><Sparkles size={13} aria-hidden="true" />{promptsLabel}</p>
          <div className="smart-search-suggestions-list">
            {promptIdeas.map((idea, index) => <button
              key={idea.id}
              type="button"
              className="smart-search-prompt"
              title={idea.hint}
              style={{ '--i': index } as CSSProperties}
              onClick={() => { void choosePrompt(idea.text) }}
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>{idea.text}</span>
            </button>)}
          </div>
        </div>}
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
                style={{ '--i': index } as CSSProperties}
                onMouseEnter={() => setActive(index)}
                onClick={() => { cancelAutoStart(); setOpen(false) }}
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
          <span>{assistantEnabled ? 'Enter — спросить ИИ, ↑ ↓ — выбрать, Esc — закрыть' : 'Enter — открыть, ↑ ↓ — выбрать, Esc — закрыть'}</span>
        </div>
      </>}
    </div>}

    <SearchChat
      open={chatOpen}
      messages={chatMessages}
      loading={chatLoading}
      error={chatError}
      status={assistantStatus}
      onSend={sendFollowUp}
      onRetry={retryChat}
      onClose={closeChat}
      onShowResults={showResults}
    />
  </div>
}
