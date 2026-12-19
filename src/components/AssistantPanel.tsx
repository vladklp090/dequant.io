import {
  AlertTriangle,
  ArrowUpRight,
  Calculator,
  CheckCircle2,
  Info,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react'
import { Link } from 'react-router'
import type {
  AssistantAnswerStatus,
  AssistantAskResponse,
  AssistantRecommendation,
  AssistantRoute,
  AssistantStatus,
  ResolvedSource,
} from '../lib/assistantTypes'
import type { AssistantClientError } from '../lib/assistantClient'
import './AssistantPanel.css'

/**
 * Панель помощника в поиске (§6).
 *
 * Показывается только когда генерация реально включена и пользователь отправил
 * содержательный вопрос. Все ссылки, названия, цены и характеристики берутся из
 * resolvedSources (записей сайта), а не из текста модели. При выключенном
 * помощнике или недоступном сервере панель не рендерится вовсе — остаётся
 * обычный поиск.
 */
export interface AssistantPanelProps {
  query: string
  status: AssistantStatus | null
  loading: boolean
  result: AssistantAskResponse | null
  error: AssistantClientError | null
  onRetry: () => void
  onDismiss: () => void
}

const FACT_ORDER: Record<ResolvedSource['kind'], string[]> = {
  model: ['Цена', 'Доступ', 'Контекст', 'Проверено', 'Локальный запуск', 'Лучше всего'],
  online: ['Задачи', 'Создана', 'Данные среза', 'Бенчмарки', 'Скачивание', 'Открытые веса'],
  article: ['Раздел', 'Уровень', 'Обновлено', 'Чтение'],
  term: ['Разделы'],
  tool: ['Тип', 'Команда'],
}

const FACTS_LIMIT = 4

function sourceFacts(source: ResolvedSource): { label: string; value: string }[] {
  const order = FACT_ORDER[source.kind] ?? []
  const keys = [...order.filter(key => key in source.fields), ...Object.keys(source.fields).filter(key => !order.includes(key))]
  const facts: { label: string; value: string }[] = []
  for (const key of keys) {
    if (facts.length >= FACTS_LIMIT) break
    const value = (source.fields[key] ?? '').trim()
    if (!value || value === 'Нет данных') continue
    if (key === 'Ограничения') continue
    facts.push({ label: key, value })
  }
  return facts
}

function SourceCard({ source, showFacts = true }: { source: ResolvedSource; showFacts?: boolean }) {
  const facts = showFacts ? sourceFacts(source) : []
  return (
    <Link className="assistant-source" to={source.href} aria-label={`Открыть на сайте: ${source.title}`}>
      <span className="assistant-source-head">
        <strong>{source.title}</strong>
        <ArrowUpRight size={15} aria-hidden="true" />
      </span>
      <span className="assistant-source-sub">
        {source.subtitle}
        {source.dateLabel ? ` · ${source.dateLabel}` : ''}
      </span>
      <span className="assistant-source-meta">{source.meta}</span>
      {facts.length > 0 && (
        <dl className="assistant-facts">
          {facts.map(fact => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </Link>
  )
}

function RecommendationCard({ recommendation, source }: { recommendation: AssistantRecommendation; source: ResolvedSource }) {
  return (
    <li className="assistant-recommendation">
      <SourceCard source={source} />
      <div className="assistant-rec-notes">
        <p>
          <span className="assistant-label">Почему подходит</span>
          {recommendation.reason}
        </p>
        <p>
          <span className="assistant-label assistant-label-warn">Важное ограничение</span>
          {recommendation.limitation}
        </p>
      </div>
    </li>
  )
}

const STATUS_LABEL: Record<AssistantAnswerStatus, string> = {
  ok: 'Ответ по материалам сайта',
  insufficient_data: 'Недостаточно данных',
  clarification: 'Нужно уточнение',
  out_of_scope: 'Вне тематики dequantLabs',
  fallback: 'Исходная выдача поиска',
}

const ROUTE_BADGE: Partial<Record<AssistantRoute, { label: string; tone: 'ok' | 'warn' | 'neutral' }>> = {
  generated: { label: 'Ответ помощника', tone: 'ok' },
  memory: { label: 'Недостаточно данных', tone: 'warn' },
  empty: { label: 'Недостаточно данных', tone: 'warn' },
  conflict: { label: 'Источники расходятся', tone: 'warn' },
  fallback: { label: 'Ответ не подтверждён', tone: 'warn' },
}

function sourceSectionLabel(route: AssistantRoute, status: AssistantAnswerStatus | undefined): string {
  if (route === 'fallback') return 'Исходная выдача поиска'
  if (route === 'conflict') return 'Расходящиеся источники'
  if (route === 'memory' || route === 'empty') return 'Найденные материалы'
  if (status === 'ok') return 'Источники'
  return 'Найденные материалы'
}

export function AssistantPanel({ query, status, loading, result, error, onRetry, onDismiss }: AssistantPanelProps) {
  if (!loading && !error && !result) return null

  const provider = result?.provider ?? status?.provider ?? null
  const testProvider = result?.testProvider ?? status?.testProvider ?? false
  const testBadge = testProvider ? <span className="assistant-badge assistant-badge-test">Тестовый провайдер</span> : null

  const header = (
    <div className="assistant-head">
      <p className="assistant-eyebrow">
        <Sparkles size={15} aria-hidden="true" />
        Помощник dequantLabs
        {testBadge}
      </p>
      <button type="button" className="assistant-dismiss" onClick={onDismiss} aria-label="Скрыть ответ помощника">
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  )

  if (loading) {
    return (
      <section className="assistant-panel" aria-label="Помощник в поиске" aria-busy="true">
        {header}
        <div className="assistant-loading" role="status" aria-live="polite">
          <Loader2 className="assistant-spin" size={20} aria-hidden="true" />
          <div>
            <strong>Помощник ищет ответ по материалам dequantLabs…</strong>
            <span>Вопрос: «{query}». Обычный поиск продолжает работать — результаты доступны в поле поиска.</span>
          </div>
        </div>
      </section>
    )
  }

  if (error) {
    return (
      <section className="assistant-panel" aria-label="Помощник в поиске">
        {header}
        <div className="assistant-error" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <strong>{error.status === 503 ? 'Помощник сейчас недоступен' : error.code === 'rate_limited' ? 'Слишком часто' : 'Помощник не ответил'}</strong>
            <p>{error.message}</p>
            <p className="assistant-hint">
              {error.code === 'rate_limited' && error.retryAfter
                ? `Повторите через ${error.retryAfter} с. Исходная выдача поиска не изменилась.`
                : 'Обычный поиск работает как раньше: запрос и условия сохранены, результаты не ослаблены.'}
            </p>
          </div>
          <button type="button" className="assistant-retry" onClick={onRetry}>
            <RefreshCw size={14} aria-hidden="true" />
            Повторить
          </button>
        </div>
      </section>
    )
  }

  if (!result) return null

  const answer = result.answer
  const sourceById = new Map(result.resolvedSources.map(source => [source.id, source]))
  const routeBadge = result.route === 'empty' && answer?.status === 'out_of_scope'
    ? { label: 'Вне тематики dequantLabs', tone: 'neutral' as const }
    : ROUTE_BADGE[result.route]
  const recEntries = (answer?.recommendations ?? [])
    .map(recommendation => ({ recommendation, source: sourceById.get(recommendation.sourceId) }))
    .filter((entry): entry is { recommendation: AssistantRecommendation; source: ResolvedSource } => Boolean(entry.source))
  const recommendedIds = new Set(recEntries.map(entry => entry.recommendation.sourceId))
  const cited = (answer?.sourceIds ?? []).map(id => sourceById.get(id)).filter((source): source is ResolvedSource => Boolean(source))
  const extraSources = cited.filter(source => !recommendedIds.has(source.id))
  const showSources = extraSources.length > 0
  const sourcesLabel = sourceSectionLabel(result.route, answer?.status)
  const notes = result.search.notes.filter(note => {
    const probe = note.slice(0, 32).toLowerCase()
    return probe.length > 0 && !(answer?.summary ?? '').toLowerCase().includes(probe)
  })
  const suggestions = result.search.suggestions
  const hasActions = result.actions.length > 0
  const statusLabel = answer ? STATUS_LABEL[answer.status] : null
  const showClarification = Boolean(answer?.clarification)
  const isFallbackRoute = result.route === 'fallback'
  const isOutOfScope = answer?.status === 'out_of_scope'
  const noSources = cited.length === 0 && recEntries.length === 0

  return (
    <section
      className={`assistant-panel${isFallbackRoute ? ' is-fallback' : ''}${isOutOfScope ? ' is-out-of-scope' : ''}`}
      aria-label="Помощник в поиске"
      aria-live="polite"
    >
      {header}

      <div className="assistant-meta">
        {routeBadge && <span className={`assistant-badge assistant-badge-${routeBadge.tone}`}>{routeBadge.label}</span>}
        {statusLabel && answer?.status !== 'ok' && routeBadge?.label !== statusLabel && (
          <span className="assistant-badge assistant-badge-neutral">{statusLabel}</span>
        )}
        <span className="assistant-query" title={result.query}>
          «{result.query}»
        </span>
      </div>

      {answer ? (
        <>
          <p className={`assistant-summary${answer.fallback ? ' is-fallback' : ''}`}>{answer.summary}</p>

          {showClarification && (
            <div className="assistant-clarification">
              <Info size={16} aria-hidden="true" />
              <div>
                <span className="assistant-label">Уточнение</span>
                <p>{answer.clarification}</p>
              </div>
            </div>
          )}

          {recEntries.length > 0 && (
            <div className="assistant-section">
              <p className="assistant-section-label">Рекомендации помощника</p>
              <ul className="assistant-recommendations">
                {recEntries.map(entry => (
                  <RecommendationCard key={entry.recommendation.sourceId} recommendation={entry.recommendation} source={entry.source} />
                ))}
              </ul>
            </div>
          )}

          {isFallbackRoute && (
            <p className="assistant-note assistant-note-warn">
              <AlertTriangle size={14} aria-hidden="true" />
              Модель не дала проверенного ответа, поэтому показана исходная выдача поиска. Условия поиска не ослаблены.
            </p>
          )}

          {isOutOfScope && (
            <p className="assistant-note">
              <Info size={14} aria-hidden="true" />
              Помощник отвечает только по публичным материалам dequantLabs о выборе, сравнении и локальном запуске ИИ.
            </p>
          )}

          {showSources && (
            <div className="assistant-section">
              <p className="assistant-section-label">{sourcesLabel}</p>
              <ul className="assistant-sources">
                {extraSources.map(source => (
                  <li key={source.id}>
                    <SourceCard source={source} />
                  </li>
                ))}
              </ul>
            </div>
          )}

          {hasActions && (
            <div className="assistant-actions">
              {result.actions.map(action => (
                <Link key={action.href + action.label} className="assistant-action" to={action.href}>
                  {action.href === '/calculator' && <Calculator size={16} aria-hidden="true" />}
                  {action.label}
                  <ArrowUpRight size={14} aria-hidden="true" />
                </Link>
              ))}
            </div>
          )}

          {suggestions.length > 0 && (
            <div className="assistant-section">
              <p className="assistant-section-label">Что можно сделать</p>
              <ul className="assistant-suggestions">
                {suggestions.map(suggestion => (
                  <li key={suggestion}>{suggestion}</li>
                ))}
              </ul>
            </div>
          )}

          {notes.length > 0 && (
            <div className="assistant-notes">
              <p className="assistant-section-label">Ограничения поиска</p>
              {notes.map(note => (
                <p key={note}>
                  <Info size={14} aria-hidden="true" />
                  {note}
                </p>
              ))}
            </div>
          )}

          {answer.status === 'ok' && !answer.fallback && (
            <p className="assistant-verified">
              <CheckCircle2 size={14} aria-hidden="true" />
              Ответ прошёл проверку: схема, ID источников, числа и ссылки сверены с материалами сайта.
            </p>
          )}

          {!isOutOfScope && noSources && !showClarification && suggestions.length === 0 && notes.length === 0 && !hasActions && (
            <p className="assistant-note">
              <Info size={14} aria-hidden="true" />
              Подходящих материалов на сайте не нашлось — условия не ослаблялись.
            </p>
          )}
        </>
      ) : (
        <p className="assistant-summary is-fallback">Помощник не сформировал ответ. Условия поиска не ослаблены.</p>
      )}

      <p className="assistant-foot">
        {testBadge ? 'Тестовый провайдер: ответ собран локально по материалам сайта, без обращения к настоящей модели. ' : ''}
        Ссылки, цены и характеристики взяты из записей dequantLabs; проверяйте первоисточники в карточках.
        {provider === 'openai-compatible' && result.route === 'generated' && result.modelCalled ? ' Ответ сгенерирован моделью и проверен на соответствие источникам.' : ''}
      </p>
    </section>
  )
}
