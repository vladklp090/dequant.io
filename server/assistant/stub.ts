import { hasDomainSignal, isMemoryQuestion } from '../../src/lib/assistantTypes.ts'
import type { PromptFragment } from './prompt.ts'
import type { AssistantProvider, ProviderRequest, ProviderResult } from './provider.ts'
import { effectiveFilters, relevantSearchNote, wantsComparison, wantsModelPicks } from './retrieval.ts'
import { matchesAny, namedQueryTokens, queryTerms, stemmedTokens } from './text.ts'

/**
 * Тестовый (stub) провайдер: детерминированный «ответ модели» без сети и без
 * весов. Собирает JSON по той же схеме, что и настоящая модель, только из
 * переданных фрагментов; дальше он проходит ту же строгую проверку, что и
 * ответ реального провайдера. Используется в тестах и локальном e2e, в
 * production запрещён (config.assistant.stubAllowed).
 */

function limitWords(text: string, max: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean)
  if (words.length <= max) return text.trim()
  return `${words.slice(0, max).join(' ').replace(/[,;:—–-]+$/, '')}…`
}

function lowerFirst(text: string): string {
  return text ? `${text.charAt(0).toLowerCase()}${text.slice(1)}` : text
}

function firstItem(value: string): string {
  return (value.split(/;\s*/)[0] ?? value).trim()
}

function titleStems(fragment: PromptFragment): string[] {
  return stemmedTokens(`${fragment.title} ${fragment.subtitle}`)
}

function modelReason(fragment: PromptFragment): string {
  if (fragment.kind === 'model') {
    const parts: string[] = []
    const bestFor = fragment.fields['Лучше всего']
    const price = fragment.fields['Цена']
    if (bestFor) parts.push(`Лучше всего: ${bestFor}.`)
    if (price) parts.push(`Цена: ${price}.`)
    return limitWords(parts.join(' ') || 'Есть в редакционном рейтинге сайта; подробности — в карточке модели.', 50)
  }
  const tasks = fragment.fields['Задачи'] ?? fragment.subtitle
  return limitWords(`Задачи: ${tasks}. Открытые веса на Hugging Face.`, 50)
}

function modelLimitation(fragment: PromptFragment, question: string): string {
  const wantsLocal = /(локальн|офлайн|скачать|gguf|ollama|lm studio|llama)/i.test(question)
  const local = fragment.fields['Локальный запуск']
  if (wantsLocal && local && fragment.kind === 'model') {
    return limitWords(`Локальный запуск: ${local}`, 40)
  }
  const raw = fragment.fields['Ограничения'] ?? ''
  return limitWords(firstItem(raw) || 'Проверьте ограничения в карточке модели.', 40)
}

interface StubAnswer {
  status: 'ok' | 'insufficient_data' | 'clarification' | 'out_of_scope'
  summary: string
  recommendations: { sourceId: string; reason: string; limitation: string }[]
  sourceIds: string[]
  clarification: string | null
}

function outOfScope(): StubAnswer {
  return {
    status: 'out_of_scope',
    summary: 'Я помогаю только с выбором, сравнением и локальным запуском ИИ на dequantLabs. Спросите о моделях, задачах или запуске — например, о подборе модели для кода.',
    recommendations: [],
    sourceIds: [],
    clarification: null,
  }
}

export function buildStubAnswer(request: ProviderRequest): StubAnswer {
  const { question, fragments, notes } = request
  const terms = queryTerms(question)
  const docFragments = fragments.filter(fragment => fragment.kind === 'article' || fragment.kind === 'term' || fragment.kind === 'tool')
  const modelFragments = fragments.filter(fragment => fragment.kind === 'model' || fragment.kind === 'online')
  const picks = wantsModelPicks(question)

  // Посторонний запрос: ни темы ИИ, ни моделей/запуска в вопросе.
  if (!hasDomainSignal(question)) return outOfScope()

  // Вопрос про расчёт памяти не отдаём модели; на всякий случай — честный отказ.
  if (isMemoryQuestion(question) && modelFragments.length === 0) {
    return {
      status: 'insufficient_data',
      summary: 'Недостаточно данных: расчёт памяти и запуска зависит от варианта модели, квантования, контекста и оборудования. Используйте локальный калькулятор.',
      recommendations: [],
      sourceIds: docFragments.slice(0, 3).map(fragment => fragment.id),
      clarification: 'Укажите точный вариант модели, квантование, контекст и оборудование.',
    }
  }

  // Определение термина из словаря — раньше рекомендаций моделей.
  if (!picks) {
    const term = docFragments.find(fragment => fragment.kind === 'term' && matchesAny(titleStems(fragment), terms).length > 0)
    if (term) {
      const definition = term.text.split(/\s+Пример:/)[0]?.trim() || term.text
      const sourceIds = [...new Set([term.id, ...docFragments.filter(fragment => fragment.id !== term.id).map(fragment => fragment.id)])].slice(0, 5)
      return {
        status: 'ok',
        summary: limitWords(definition || `В словаре есть термин «${term.title}».`, 100),
        recommendations: [],
        sourceIds,
        clarification: null,
      }
    }
  }

  // Подбор/сравнение/вопрос о конкретной модели.
  if (modelFragments.length > 0) {
    const named = namedQueryTokens(question)
    const matchedNamed = modelFragments
      .map((fragment, order) => ({ fragment, order, order_matches: matchesAny(titleStems(fragment), named).length }))
      .filter(item => item.order_matches > 0)
      .sort((a, b) => b.order_matches - a.order_matches
        || (a.fragment.kind === 'model' ? 0 : 1) - (b.fragment.kind === 'model' ? 0 : 1)
        || a.order - b.order)
      .map(item => item.fragment)
    // Если в вопросе названы редакционные модели, рекомендуем именно их, а не
    // одноимённые онлайн-репозитории; онлайн-модели — когда редакционных нет.
    const editorialNamed = matchedNamed.filter(fragment => fragment.kind === 'model')
    const onlineNamed = matchedNamed.filter(fragment => fragment.kind === 'online')
    const namedSelection = editorialNamed.length ? editorialNamed : onlineNamed
    const chosen = (namedSelection.length ? namedSelection : modelFragments).slice(0, 3)
    const recommendations = chosen.map(fragment => ({
      sourceId: fragment.id,
      reason: modelReason(fragment),
      limitation: modelLimitation(fragment, question),
    }))
    const sourceIds = [...new Set([...recommendations.map(item => item.sourceId), ...docFragments.map(fragment => fragment.id)])].slice(0, 5)

    let summary: string
    if (namedSelection.length === 1 && /(сколько стоит|цена|стоимость|тариф|подписк|бюджет)/i.test(question)) {
      const model = namedSelection[0]
      const price = model.fields['Цена'] ?? 'Нет данных'
      const access = model.fields['Доступ'] ?? 'Нет данных'
      summary = limitWords(`${model.title} (${model.subtitle}): цена — ${price}; доступ — ${access}.`, 100)
    } else if (wantsComparison(question) && namedSelection.length >= 2) {
      summary = limitWords(`Сравнение по данным сайта: ${namedSelection.slice(0, 3).map(model => model.title).join(', ')}. Причины выбора и ограничения — ниже; окончательный выбор зависит от задачи и бюджета.`, 100)
    } else if (namedSelection.length === 1) {
      const model = namedSelection[0]
      const bestFor = model.fields['Лучше всего']
      const price = model.fields['Цена']
      summary = limitWords(`${model.title} — ${model.subtitle}.${bestFor ? ` Лучше всего: ${bestFor}.` : ''}${price ? ` Цена: ${price}.` : ''} Подробности и ограничения — ниже.`, 100)
    } else if (namedSelection.length > 1) {
      summary = limitWords(`По данным сайта подходят: ${namedSelection.slice(0, 3).map(model => model.title).join(', ')}. Причины и ограничения — ниже; проверяйте карточки перед выбором.`, 100)
    } else {
      summary = limitWords(`По запросу на сайте есть такие варианты: ${chosen.map(model => model.title).join(', ')}. Причины и ограничения — ниже; проверяйте карточки перед выбором.`, 100)
    }

    // Если тема — язык или диаризация, а подтверждённых моделей нет, не выдаём
    // онлайн-модели за подходящие: такие запросы не доходят сюда (кандидаты
    // отсекаются строгими условиями), поэтому здесь достаточно обычного ответа.
    return { status: 'ok', summary, recommendations, sourceIds, clarification: null }
  }

  // Нет подтверждённых моделей, но есть предупреждения поиска (язык, диаризация,
  // бесплатность, локальный запуск) — честно говорим «Недостаточно данных».
  const filters = effectiveFilters(question)
  const relevantNote = relevantSearchNote(notes, filters, question)
  if (relevantNote && /(недостаточно данных|не указана|нет .{0,24}признака|не подтвержд)/i.test(relevantNote)) {
    const isDiarization = filters.diarization || /диариз|говорящ|различ|транскриб/i.test(question)
    const isRussian = filters.russian || /русск/i.test(question)
    const clarification = isDiarization
      ? 'Уточните, нужна ли расшифровка речи, разделение говорящих или оба условия.'
      : isRussian
        ? 'Уточните задачу и проверьте поддержку языка в документации конкретной модели.'
        : 'Уточните задачу или снимите часть условий.'
    return {
      status: 'insufficient_data',
      summary: limitWords(`Недостаточно данных: ${lowerFirst(relevantNote)}`, 100),
      recommendations: [],
      sourceIds: docFragments.slice(0, 5).map(fragment => fragment.id),
      clarification,
    }
  }

  // Только материалы: честно говорим, что нашли, без выдуманных рекомендаций.
  if (docFragments.length > 0) {
    const titles = docFragments.slice(0, 3).map(fragment => `«${fragment.title}»`).join(', ')
    return {
      status: 'ok',
      summary: limitWords(`На сайте есть материалы по теме: ${titles}. В них — подробности и ограничения; откройте источники ниже.`, 100),
      recommendations: [],
      sourceIds: docFragments.slice(0, 5).map(fragment => fragment.id),
      clarification: null,
    }
  }

  return {
    status: 'insufficient_data',
    summary: 'Недостаточно данных: в материалах сайта нет сведений по этому вопросу.',
    recommendations: [],
    sourceIds: [],
    clarification: 'Уточните задачу или проверьте формулировку.',
  }
}

export class StubProvider implements AssistantProvider {
  readonly kind = 'stub' as const
  readonly model = 'stub'

  async complete(request: ProviderRequest): Promise<ProviderResult> {
    const started = Date.now()
    const answer = buildStubAnswer(request)
    return { ok: true, content: JSON.stringify(answer), latencyMs: Date.now() - started }
  }
}
