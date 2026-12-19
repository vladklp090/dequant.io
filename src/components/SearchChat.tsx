import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertTriangle,
  ArrowUpRight,
  Calculator,
  CheckCircle2,
  Info,
  MessageCircle,
  RefreshCw,
  Send,
  Sparkles,
  X,
} from 'lucide-react'
import { Link } from 'react-router'
import type { AssistantAnswerStatus, AssistantAskResponse, AssistantRoute, AssistantStatus } from '../lib/assistantTypes'
import {
  extraSources,
  followUps,
  variantCards,
  type ChatErrorState,
  type ChatMessage,
  type VariantCard,
} from '../lib/searchChat'
import './SearchChat.css'

/**
 * Отдельное чат-окно поиска dequantLabs (портал в body, выше шапки).
 *
 * Окно показывает историю сообщений, индикатор «ИИ печатает…», ответ ИИ,
 * блок «Куда перейти» (варианты перехода от ИИ — сразу под ответом, до карточек
 * и источников), карточки вариантов моделей, источники, действия и follow-up
 * подсказки. Переход — только по клику пользователя: автопереходов и
 * редиректов из ответа ассистента нет.
 * Закрывается по ×, Esc и клику по фону; фокус-трап и aria-modal; на мобильном
 * занимает весь экран. Данные для карточек — только из ответа сервера.
 */
export interface SearchChatProps {
  open: boolean
  messages: ChatMessage[]
  loading: boolean
  error: ChatErrorState | null
  status: AssistantStatus | null
  onSend: (text: string) => void
  onRetry: () => void
  onClose: () => void
  onShowResults: () => void
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href]',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

// Нейтральные подписи статусов: никаких «ошибок», «вне тематики» и
// предупреждающих красных/жёлтых бейджей для нормальных ответов ИИ.
const STATUS_LABEL: Record<AssistantAnswerStatus, string> = {
  ok: 'Ответ ИИ',
  insufficient_data: 'Нужно уточнить',
  clarification: 'Нужно уточнить',
  out_of_scope: 'Помощь по сайту',
  fallback: 'Помощь по сайту',
}

const ROUTE_BADGE: Record<AssistantRoute, { label: string; tone: 'ok' | 'neutral' }> = {
  generated: { label: 'Ответ ИИ', tone: 'ok' },
  fallback: { label: 'Помощь по сайту', tone: 'neutral' },
}

function routeBadge(result: AssistantAskResponse): { label: string; tone: 'ok' | 'neutral' } {
  if (result.answer?.status === 'out_of_scope') return { label: 'Помощь по сайту', tone: 'neutral' }
  return ROUTE_BADGE[result.route] ?? { label: 'Ответ ИИ', tone: 'neutral' }
}

function cardsLabel(result: AssistantAskResponse): string {
  if ((result.answer?.recommendations.length ?? 0) > 0) return 'Рекомендации ИИ'
  if (result.route === 'fallback') return 'Подходящие варианты из каталога'
  return 'Варианты из материалов'
}

function VariantCardView({ card }: { card: VariantCard }) {
  return (
    <li className="search-chat-variant">
      <Link className="search-chat-variant-head" to={card.href} aria-label={`Открыть карточку: ${card.title}`}>
        <span className="search-chat-variant-title">{card.title}</span>
        <ArrowUpRight size={15} aria-hidden="true" />
      </Link>
      <p className="search-chat-variant-sub">
        {card.company}
        {card.meta ? ` · ${card.meta}` : ''}
      </p>
      {card.facts.length > 0 && (
        <dl className="search-chat-variant-facts">
          {card.facts.map(fact => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <p className="search-chat-variant-reason">
        <span className="search-chat-label">Почему подходит</span>
        {card.reason}
      </p>
      {card.limitation && (
        <p className="search-chat-variant-limit">
          <span className="search-chat-label search-chat-label-warn">Важное ограничение</span>
          {card.limitation}
        </p>
      )}
    </li>
  )
}

function AssistantBubble({ message, loading, onSend }: { message: ChatMessage; loading: boolean; onSend: (text: string) => void }) {
  const result = message.result
  const cards = useMemo(() => (result ? variantCards(result) : []), [result])
  const links = useMemo(() => (result ? extraSources(result, cards) : []), [result, cards])
  const follow = useMemo(() => (result ? followUps(result.query, cards) : []), [result, cards])
  const answer = result?.answer
  const badge = result ? routeBadge(result) : null
  const navigation = result?.navigation ?? []
  const navigationHrefs = new Set(navigation.map(item => item.href))
  const actions = (result?.actions ?? []).filter(action => !navigationHrefs.has(action.href))
  const statusLabel = answer && answer.status !== 'ok' && answer.status !== 'fallback' ? STATUS_LABEL[answer.status] : null
  const notes = (result?.search.notes ?? []).filter(note => {
    const probe = note.slice(0, 32).toLowerCase()
    return probe.length > 0 && !(answer?.summary ?? '').toLowerCase().includes(probe)
  })
  const suggestions = result?.search.suggestions ?? []
  const verified = Boolean(
    result
    && result.route === 'generated'
    && answer?.status === 'ok'
    && !answer.fallback
    && (answer.sourceIds.length > 0 || answer.recommendations.length > 0),
  )

  return (
    <div
      className={`search-chat-row is-assistant${result?.route === 'fallback' ? ' is-fallback' : ''}`}
      data-route={result?.route ?? 'none'}
      data-intent={result?.intent ?? 'none'}
    >
      <div className="search-chat-avatar" aria-hidden="true"><Sparkles size={14} /></div>
      <div className="search-chat-bubble is-assistant">
        {result && (
          <div className="search-chat-meta">
            {badge && <span className={`search-chat-badge is-${badge.tone}`}>{badge.label}</span>}
            {statusLabel && statusLabel !== badge?.label && <span className="search-chat-badge is-neutral">{statusLabel}</span>}
            {result.testProvider && <span className="search-chat-badge is-test">Тестовый провайдер</span>}
            <span className="search-chat-query" title={result.query}>«{result.query}»</span>
          </div>
        )}
        <p className="search-chat-text">{message.text}</p>

        {answer?.clarification && (
          <div className="search-chat-note is-clarification">
            <Info size={15} aria-hidden="true" />
            <div>
              <strong>Уточнение</strong>
              <p>{answer.clarification}</p>
            </div>
          </div>
        )}

        {navigation.length > 0 && (
          <div className="search-chat-section search-chat-nav">
            <p className="search-chat-section-label">Куда перейти</p>
            <ul className="search-chat-nav-list">
              {navigation.map(item => (
                <li key={item.id} className="search-chat-nav-item">
                  <Link className="search-chat-nav-link" to={item.href} aria-label={`Перейти: ${item.label}`}>
                    <span className="search-chat-nav-copy">
                      <strong className="search-chat-nav-label">{item.label}</strong>
                      <small className="search-chat-nav-desc">{item.description}</small>
                    </span>
                    <ArrowUpRight size={15} aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        {result && cards.length > 0 && (
          <div className="search-chat-section">
            <p className="search-chat-section-label">{cardsLabel(result)}</p>
            <ul className="search-chat-variants">
              {cards.map(card => <VariantCardView key={card.id} card={card} />)}
            </ul>
          </div>
        )}

        {links.length > 0 && (
          <div className="search-chat-section">
            <p className="search-chat-section-label">Источники и материалы</p>
            <ul className="search-chat-sources">
              {links.map(link => (
                <li key={link.id}>
                  <Link className="search-chat-source" to={link.href}>
                    <span className="search-chat-source-copy">
                      <strong>{link.title}</strong>
                      <small>{link.subtitle}{link.meta ? ` · ${link.meta}` : ''}</small>
                    </span>
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        {actions.length > 0 && (
          <div className="search-chat-actions">
            {actions.map(action => (
              <Link key={action.href + action.label} className="search-chat-action" to={action.href}>
                {action.href === '/calculator' && <Calculator size={15} aria-hidden="true" />}
                {action.label}
                <ArrowUpRight size={14} aria-hidden="true" />
              </Link>
            ))}
          </div>
        )}

        {suggestions.length > 0 && (
          <div className="search-chat-note is-suggestions">
            <Info size={14} aria-hidden="true" />
            <div>
              <strong>Что можно сделать</strong>
              <ul>
                {suggestions.map(suggestion => <li key={suggestion}>{suggestion}</li>)}
              </ul>
            </div>
          </div>
        )}

        {notes.length > 0 && (
          <div className="search-chat-note is-limits">
            <Info size={14} aria-hidden="true" />
            <div>
              <strong>Ограничения поиска</strong>
              <ul>
                {notes.map(note => <li key={note}>{note}</li>)}
              </ul>
            </div>
          </div>
        )}

        {verified && (
          <p className="search-chat-verified">
            <CheckCircle2 size={14} aria-hidden="true" />
            Ответ сгенерирован ИИ и проверен по материалам сайта: схема, источники, числа и ссылки сверены.
          </p>
        )}

        {follow.length > 0 && (
          <div className="search-chat-followups">
            <p className="search-chat-section-label">Спросить дальше</p>
            <div className="search-chat-chips">
              {follow.map(text => (
                <button
                  key={text}
                  type="button"
                  className="search-chat-chip"
                  onClick={() => onSend(text)}
                  disabled={loading}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function TypingBubble() {
  return (
    <div className="search-chat-row is-assistant is-typing">
      <div className="search-chat-avatar" aria-hidden="true"><Sparkles size={14} /></div>
      <div className="search-chat-bubble is-assistant" role="status" aria-live="polite">
        <span className="search-chat-typing-text">ИИ печатает</span>
        <span className="search-chat-dots" aria-hidden="true"><i /><i /><i /></span>
      </div>
    </div>
  )
}

function ErrorBubble({ state, limits, onRetry, onShowResults }: {
  state: ChatErrorState
  limits: AssistantStatus['limits'] | null
  onRetry: () => void
  onShowResults: () => void
}) {
  const { error } = state
  const [remaining, setRemaining] = useState(() => Math.max(0, Math.ceil((state.retryUntil - Date.now()) / 1000)))
  useEffect(() => {
    if (remaining <= 0) return
    const timer = window.setTimeout(() => setRemaining(value => Math.max(0, value - 1)), 1000)
    return () => window.clearTimeout(timer)
  }, [remaining])

  const rateLimited = error.code === 'rate_limited'
  const title = error.status === 503
    ? 'Помощник сейчас недоступен'
    : rateLimited
      ? 'Слишком часто'
      : error.code === 'timeout'
        ? 'Помощник не ответил вовремя'
        : 'Не удалось получить ответ'
  const hint = rateLimited
    ? `Помощник принимает до ${limits?.rateLimitPerMinute ?? 6} запросов в минуту${error.retryAfter ? `; повторите через ${error.retryAfter} с` : ''}. Обычный поиск продолжает работать.`
    : 'Обычный поиск работает как раньше: запрос и результаты сохранены, условия не ослаблены.'

  return (
    <div className="search-chat-row is-assistant is-error">
      <div className="search-chat-avatar is-error" aria-hidden="true"><AlertTriangle size={14} /></div>
      <div className="search-chat-bubble is-error" role="alert">
        <strong className="search-chat-error-title">{title}</strong>
        <p className="search-chat-text">{error.message}</p>
        <p className="search-chat-error-hint">{hint}</p>
        <div className="search-chat-error-actions">
          <button type="button" className="search-chat-retry" onClick={onRetry} disabled={remaining > 0}>
            <RefreshCw size={14} aria-hidden="true" />
            {remaining > 0 ? `Повторить через ${remaining} с` : 'Повторить'}
          </button>
          <button type="button" className="search-chat-link-button" onClick={onShowResults}>
            Показать результаты поиска
          </button>
        </div>
      </div>
    </div>
  )
}

export function SearchChat({ open, messages, loading, error, status, onSend, onRetry, onClose, onShowResults }: SearchChatProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const messagesRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const [draft, setDraft] = useState('')

  // Фокус-трап, Escape, блокировка скролла и возврат фокуса в поиск.
  useEffect(() => {
    if (!open) return
    const previous = document.activeElement as HTMLElement | null
    const previousBodyOverflow = document.body.style.overflow
    const previousHtmlOverflow = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    // Фокус сразу в поле ввода: окно открывается после коммита, элементы уже
    // в DOM, а пользователь может продолжать печатать без задержки.
    const target = inputRef.current ?? closeRef.current
    target?.focus({ preventScroll: true })

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
        return
      }
      if (event.key !== 'Tab' || !dialogRef.current) return
      const focusables = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
        .filter(element => element.getClientRects().length > 0 && window.getComputedStyle(element).visibility !== 'hidden')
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
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.body.style.overflow = previousBodyOverflow
      document.documentElement.style.overflow = previousHtmlOverflow
      // Возвращаем фокус в поле поиска. Если чат открыли кликом по подсказке,
      // «предыдущий» элемент (кнопка подсказки) уже удалён вместе с панелью —
      // тогда фокус уходит в поле поиска, а не в body.
      window.requestAnimationFrame(() => {
        const fallback = document.querySelector<HTMLElement>('#smart-search-input')
        const previousUsable = Boolean(
          previous
          && previous.isConnected
          && previous !== document.body
          && previous !== document.documentElement
          && !previous.closest('.smart-search-panel'),
        )
        const target = previousUsable ? previous : fallback
        target?.focus({ preventScroll: true })
      })
    }
  }, [open, onClose])

  // Сброс черновика при каждом открытии окна.
  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => setDraft(''), 0)
    return () => window.clearTimeout(timer)
  }, [open])

  // Автопрокрутка: пока ИИ печатает или показана ошибка — к нижнему краю;
  // когда пришёл ответ — к началу последнего вопроса, чтобы были видны
  // вопрос, summary и первые карточки (длинный ответ не «уезжает» вниз).
  useEffect(() => {
    if (!open) return
    const element = messagesRef.current
    if (!element) return
    const last = messages[messages.length - 1]
    if (last?.role === 'assistant' && !loading && !error) {
      const rows = Array.from(element.querySelectorAll<HTMLElement>('.search-chat-row'))
      const anchor = [...rows].reverse().find(row => row.classList.contains('is-user'))
        ?? [...rows].reverse().find(row => row.classList.contains('is-assistant'))
      if (anchor) {
        const delta = anchor.getBoundingClientRect().top - element.getBoundingClientRect().top
        element.scrollTop = Math.max(0, element.scrollTop + delta - 8)
        return
      }
    }
    element.scrollTop = element.scrollHeight
  }, [open, messages, loading, error])

  const testProvider = status?.testProvider === true || messages.some(message => message.result?.testProvider === true)

  const submitDraft = () => {
    const text = draft.trim()
    if (!text || loading) return
    onSend(text)
    setDraft('')
    inputRef.current?.focus({ preventScroll: true })
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    submitDraft()
  }

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submitDraft()
    }
  }

  if (!open) return null

  return createPortal(
    <div
      className="search-chat-backdrop"
      onMouseDown={event => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        ref={dialogRef}
        className="search-chat"
        role="dialog"
        aria-modal="true"
        aria-labelledby="search-chat-title"
        aria-busy={loading || undefined}
      >
        <header className="search-chat-head">
          <div className="search-chat-head-copy">
            <p className="search-chat-eyebrow">
              <MessageCircle size={14} aria-hidden="true" />
              Помощник dequantLabs
              {testProvider && <span className="search-chat-badge is-test">Тестовый провайдер</span>}
            </p>
            <h2 id="search-chat-title" className="search-chat-title">Чат с ИИ: подбор и сравнение моделей</h2>
          </div>
          <button ref={closeRef} type="button" className="search-chat-close" onClick={onClose} aria-label="Закрыть чат">
            <X size={19} aria-hidden="true" />
          </button>
        </header>

        <div ref={messagesRef} className="search-chat-messages" role="log" aria-live="polite" aria-label="История чата">
          {messages.map(message => (
            message.role === 'user'
              ? (
                <div key={message.id} className="search-chat-row is-user">
                  <div className="search-chat-bubble is-user">
                    <p className="search-chat-text">{message.text}</p>
                  </div>
                </div>
              )
              : <AssistantBubble key={message.id} message={message} loading={loading} onSend={onSend} />
          ))}
          {loading && <TypingBubble />}
          {error && !loading && (
            <ErrorBubble
              key={error.id}
              state={error}
              limits={status?.limits ?? null}
              onRetry={onRetry}
              onShowResults={onShowResults}
            />
          )}
        </div>

        <form className="search-chat-composer" onSubmit={handleSubmit}>
          <label className="sr-only" htmlFor="search-chat-input">Продолжить диалог с ИИ</label>
          <textarea
            ref={inputRef}
            id="search-chat-input"
            className="search-chat-input"
            rows={1}
            value={draft}
            onChange={event => setDraft(event.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Спросите ещё — например, «какая из них дешевле?»"
            autoComplete="off"
            spellCheck={false}
          />
          <button
            type="submit"
            className="search-chat-send"
            aria-label="Отправить сообщение"
            disabled={loading || !draft.trim()}
          >
            <Send size={18} aria-hidden="true" />
          </button>
        </form>

        <div className="search-chat-foot">
          <div className="search-chat-foot-main">
            <button type="button" className="search-chat-show-results" onClick={onShowResults}>
              Показать результаты поиска
            </button>
            <Link className="search-chat-catalog" to="/models" onClick={onClose}>
              Каталог моделей
              <ArrowUpRight size={13} aria-hidden="true" />
            </Link>
          </div>
          <p className="search-chat-foot-note">
            ИИ отвечает по материалам dequantLabs и может ошибаться; цены и характеристики проверяйте в карточках. Переход — только по вашему клику. Enter — отправить, Shift+Enter — перенос строки.
          </p>
        </div>
      </section>
    </div>,
    document.body,
  )
}
