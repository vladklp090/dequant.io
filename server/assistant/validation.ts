import type { AssistantAnswerStatus, AssistantRecommendation, ResolvedSourceKind } from '../../src/lib/assistantTypes.ts'
import { ASSISTANT_NAVIGATION_MAX_PICKS } from '../../src/lib/assistantTypes.ts'
import { MAX_CLARIFICATION_WORDS, MAX_LIMITATION_WORDS, MAX_RECOMMENDATIONS, MAX_REASON_WORDS, MAX_SUMMARY_WORDS } from './prompt.ts'
import { canonicalNumber, countWords, domainTokens, extractNumbers, findUrls } from './text.ts'

/**
 * Строгая проверка структурированного ответа модели.
 *
 * Схема: { status, summary, recommendations:[{sourceId, reason, limitation}],
 *          sourceIds, clarification, navigationIds }.
 * Ответы без фрагментов/sourceIds/recommendations разрешены (приветствие,
 * small talk, непонятный или посторонний запрос) — это нормальный режим, а не
 * ошибка. navigationIds могут быть пустыми/отсутствовать: сервер подставит
 * контекстные варианты; неизвестные ID игнорируются, ссылки резолвит сервер.
 * Любое нарушение — повод показать исходную выдачу поиска (fallback), а не
 * «починить» ответ модели.
 */

export const ANSWER_STATUSES: AssistantAnswerStatus[] = ['ok', 'insufficient_data', 'clarification', 'out_of_scope']
/** Статус fallback выставляет только сервер, модель его вернуть не может. */
export const MODEL_ALLOWED_STATUSES = ANSWER_STATUSES

export interface ParsedAssistantAnswer {
  status: 'ok' | 'insufficient_data' | 'clarification' | 'out_of_scope'
  summary: string
  recommendations: AssistantRecommendation[]
  sourceIds: string[]
  clarification: string | null
  /** Известные ID справочника «Куда перейти» (неизвестные отброшены). */
  navigationIds: string[]
}

export type ValidationFailureReason = 'invalid_json' | 'invalid_response' | 'unverified_claim'

export type ValidationResult =
  | { ok: true; answer: ParsedAssistantAnswer }
  | { ok: false; reason: ValidationFailureReason; detail: string }

export interface ValidationContext {
  /** ID фрагментов, переданных модели (только они допустимы). */
  fragmentIds: Set<string>
  fragmentKinds: Map<string, ResolvedSourceKind>
  /** Числа, встречающиеся в переданных фрагментах, примечаниях и вопросе. */
  allowedNumbers: Set<string>
  /** Домены из переданных записей сайта (плюс dequantLabs): только их можно упоминать. */
  allowedDomains: Set<string>
  /** ID справочника «Куда перейти», переданного модели. */
  navigationIds: Set<string>
}

const TOP_LEVEL_KEYS = ['status', 'summary', 'recommendations', 'sourceIds', 'clarification', 'navigationIds']
const RECOMMENDATION_KEYS = ['sourceId', 'reason', 'limitation']
const RECOMMENDABLE_KINDS: ResolvedSourceKind[] = ['model', 'online']

/** Достаёт JSON из ответа модели: снимает <think>, markdown-ограждения и текст вокруг. */
export function extractJson(content: string): { ok: true; value: unknown } | { ok: false; detail: string } {
  if (typeof content !== 'string' || !content.trim()) return { ok: false, detail: 'пустой ответ модели' }
  let text = content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return { ok: false, detail: 'в ответе нет JSON-объекта' }
  const candidate = text.slice(start, end + 1)
  try {
    return { ok: true, value: JSON.parse(candidate) as unknown }
  } catch {
    return { ok: false, detail: 'JSON не разбирается' }
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function textFields(answer: ParsedAssistantAnswer): string[] {
  const fields = [answer.summary, answer.clarification ?? '']
  for (const recommendation of answer.recommendations) {
    fields.push(recommendation.reason, recommendation.limitation)
  }
  return fields.filter(Boolean)
}

/**
 * Приводит ID источника к ID фрагмента. Модель иногда путает поля и пишет в
 * sourceIds ID справочника «Куда перейти» (go:…/source:…) — если за префиксом
 * стоит реальный переданный фрагмент, это безопасно приводим к нему. Всё
 * остальное (выдуманные ID) отклоняется вызывающим кодом.
 */
function normalizeFragmentId(id: string, context: ValidationContext): string | null {
  if (context.fragmentIds.has(id)) return id
  for (const prefix of ['go:', 'source:']) {
    if (!id.startsWith(prefix)) continue
    const rest = id.slice(prefix.length)
    if (context.fragmentIds.has(rest)) return rest
  }
  return null
}

export function validateAssistantAnswer(raw: unknown, context: ValidationContext): ValidationResult {
  if (!isPlainObject(raw)) return { ok: false, reason: 'invalid_response', detail: 'ответ не является JSON-объектом' }
  const keys = Object.keys(raw)
  const extraKeys = keys.filter(key => !TOP_LEVEL_KEYS.includes(key))
  if (extraKeys.length) return { ok: false, reason: 'invalid_response', detail: `лишние поля ответа: ${extraKeys.join(', ')}` }

  const rawStatus = raw.status
  if (typeof rawStatus !== 'string' || !MODEL_ALLOWED_STATUSES.includes(rawStatus as AssistantAnswerStatus)) {
    return { ok: false, reason: 'invalid_response', detail: 'недопустимый status' }
  }
  const status = rawStatus as ParsedAssistantAnswer['status']

  if (typeof raw.summary !== 'string') return { ok: false, reason: 'invalid_response', detail: 'summary должен быть строкой' }
  const summary = raw.summary.trim()
  if (!summary) return { ok: false, reason: 'invalid_response', detail: 'пустой summary' }
  if (countWords(summary) > MAX_SUMMARY_WORDS) {
    return { ok: false, reason: 'invalid_response', detail: `summary длиннее ${MAX_SUMMARY_WORDS} слов` }
  }

  if (raw.clarification !== null && raw.clarification !== undefined && typeof raw.clarification !== 'string') {
    return { ok: false, reason: 'invalid_response', detail: 'clarification должен быть строкой или null' }
  }
  const clarificationRaw = typeof raw.clarification === 'string' ? raw.clarification.trim() : ''
  if (clarificationRaw && countWords(clarificationRaw) > MAX_CLARIFICATION_WORDS) {
    return { ok: false, reason: 'invalid_response', detail: `clarification длиннее ${MAX_CLARIFICATION_WORDS} слов` }
  }
  const clarification = clarificationRaw || null

  if (!Array.isArray(raw.sourceIds)) return { ok: false, reason: 'invalid_response', detail: 'sourceIds должен быть массивом' }
  if (raw.sourceIds.some(item => typeof item !== 'string')) {
    return { ok: false, reason: 'invalid_response', detail: 'sourceIds должен содержать строки' }
  }
  const rawSourceIds = (raw.sourceIds as string[]).map(item => item.trim())
  if (rawSourceIds.some(id => !id)) return { ok: false, reason: 'invalid_response', detail: 'пустой ID в sourceIds' }
  const sourceIds: string[] = []
  for (const rawId of rawSourceIds) {
    const normalized = normalizeFragmentId(rawId, context)
    if (normalized) {
      if (!sourceIds.includes(normalized)) sourceIds.push(normalized)
      continue
    }
    // ID справочника «Куда перейти» в sourceIds — не источник, а путаница полей:
    // он не может ничего «протащить» в ответ, поэтому просто игнорируем.
    if (rawId.startsWith('nav:') || context.navigationIds.has(rawId)) continue
    return { ok: false, reason: 'invalid_response', detail: `выдуманный или недопустимый ID источника: ${rawId}` }
  }
  if (sourceIds.length > context.fragmentIds.size) {
    return { ok: false, reason: 'invalid_response', detail: 'sourceIds содержит больше ID, чем передано фрагментов' }
  }

  if (!Array.isArray(raw.recommendations)) return { ok: false, reason: 'invalid_response', detail: 'recommendations должен быть массивом' }
  if (raw.recommendations.length > MAX_RECOMMENDATIONS) {
    return { ok: false, reason: 'invalid_response', detail: `рекомендаций больше ${MAX_RECOMMENDATIONS}` }
  }
  const recommendations: AssistantRecommendation[] = []
  const seenRecommendations = new Set<string>()
  for (const item of raw.recommendations) {
    if (!isPlainObject(item)) return { ok: false, reason: 'invalid_response', detail: 'рекомендация должна быть объектом' }
    const extra = Object.keys(item).filter(key => !RECOMMENDATION_KEYS.includes(key))
    if (extra.length) return { ok: false, reason: 'invalid_response', detail: `лишние поля рекомендации: ${extra.join(', ')}` }
    if (typeof item.sourceId !== 'string' || typeof item.reason !== 'string' || typeof item.limitation !== 'string') {
      return { ok: false, reason: 'invalid_response', detail: 'у рекомендации должны быть строковые sourceId, reason и limitation' }
    }
    const rawRecommendationSourceId = item.sourceId.trim()
    const reason = item.reason.trim()
    const limitation = item.limitation.trim()
    if (!rawRecommendationSourceId || !reason || !limitation) {
      return { ok: false, reason: 'invalid_response', detail: 'пустые поля рекомендации' }
    }
    const sourceId = normalizeFragmentId(rawRecommendationSourceId, context)
    if (!sourceId) {
      return { ok: false, reason: 'invalid_response', detail: `выдуманный или недопустимый ID в рекомендации: ${rawRecommendationSourceId}` }
    }
    const kind = context.fragmentKinds.get(sourceId)
    if (!kind || !RECOMMENDABLE_KINDS.includes(kind)) {
      return { ok: false, reason: 'invalid_response', detail: `рекомендовать можно только модели и онлайн-модели, а не ${kind ?? 'неизвестный источник'}` }
    }
    if (!sourceIds.includes(sourceId)) {
      return { ok: false, reason: 'invalid_response', detail: `sourceId рекомендации отсутствует в sourceIds: ${sourceId}` }
    }
    if (seenRecommendations.has(sourceId)) {
      return { ok: false, reason: 'invalid_response', detail: `модель указана в рекомендациях дважды: ${sourceId}` }
    }
    if (countWords(reason) > MAX_REASON_WORDS) {
      return { ok: false, reason: 'invalid_response', detail: `reason длиннее ${MAX_REASON_WORDS} слов` }
    }
    if (countWords(limitation) > MAX_LIMITATION_WORDS) {
      return { ok: false, reason: 'invalid_response', detail: `limitation длиннее ${MAX_LIMITATION_WORDS} слов` }
    }
    seenRecommendations.add(sourceId)
    recommendations.push({ sourceId, reason, limitation })
  }

  // status ok допускает пустые sourceIds: приветствие/small talk, непонятный
  // или посторонний запрос — нормальные ответы без фрагментов.
  // Рекомендации допустимы при любом статусе, кроме out_of_scope: ИИ может
  // предложить кандидатов с оговорками и при «Недостаточно данных»/уточнении.
  if (status === 'out_of_scope' && recommendations.length > 0) {
    return { ok: false, reason: 'invalid_response', detail: 'рекомендации недопустимы при status out_of_scope' }
  }
  if (status === 'clarification' && !clarification) {
    return { ok: false, reason: 'invalid_response', detail: 'status clarification требует непустой clarification' }
  }
  if (status === 'out_of_scope' && sourceIds.length > 0) {
    return { ok: false, reason: 'invalid_response', detail: 'status out_of_scope не должен ссылаться на источники' }
  }

  // navigationIds: массив строк из справочника; отсутствие/пустой массив
  // допустимы (сервер подставит варианты по умолчанию), неизвестные ID
  // игнорируются, лишние/нестроковые/слишком длинные — нарушение схемы.
  let navigationIds: string[] = []
  if (raw.navigationIds !== undefined && raw.navigationIds !== null) {
    if (!Array.isArray(raw.navigationIds)) {
      return { ok: false, reason: 'invalid_response', detail: 'navigationIds должен быть массивом' }
    }
    if (raw.navigationIds.some(item => typeof item !== 'string')) {
      return { ok: false, reason: 'invalid_response', detail: 'navigationIds должен содержать строки' }
    }
    const requested = [...new Set((raw.navigationIds as string[]).map(item => item.trim()))]
    if (requested.some(id => !id)) {
      return { ok: false, reason: 'invalid_response', detail: 'пустой ID в navigationIds' }
    }
    if (requested.length > ASSISTANT_NAVIGATION_MAX_PICKS) {
      return { ok: false, reason: 'invalid_response', detail: `navigationIds: не больше ${ASSISTANT_NAVIGATION_MAX_PICKS} пунктов` }
    }
    navigationIds = requested.filter(id => context.navigationIds.has(id))
  }

  const answer: ParsedAssistantAnswer = { status, summary, recommendations, sourceIds, clarification, navigationIds }

  // URL/домены и markdown-ссылки в тексте модели запрещены. Домен без схемы
  // допустим, только если он уже есть в переданных записях сайта.
  for (const field of textFields(answer)) {
    for (const url of findUrls(field)) {
      if (!url.hard && context.allowedDomains.has(url.token.toLowerCase())) continue
      return { ok: false, reason: 'unverified_claim', detail: `ссылка или домен в ответе модели: ${url.token}` }
    }
  }

  // Числа в ответе должны встречаться в переданных фрагментах, примечаниях или вопросе.
  for (const field of textFields(answer)) {
    for (const number of extractNumbers(field)) {
      if (!context.allowedNumbers.has(number)) {
        return { ok: false, reason: 'unverified_claim', detail: `неподтверждённое число в ответе модели: ${number}` }
      }
    }
  }

  return { ok: true, answer }
}

/** Собирает множество разрешённых чисел из строк-источников. */
export function collectAllowedNumbers(pieces: string[]): Set<string> {
  const result = new Set<string>()
  for (const piece of pieces) {
    for (const number of extractNumbers(piece)) result.add(canonicalNumber(number))
  }
  return result
}

/** Домены, которые встречаются в переданных записях сайта. «dequantLabs» разрешён всегда. */
export function collectAllowedDomains(pieces: string[]): Set<string> {
  const result = new Set<string>(['dequantLabs'])
  for (const piece of pieces) {
    for (const domain of domainTokens(piece)) result.add(domain)
  }
  return result
}
