import { isMemoryQuestion } from '../../src/lib/assistantTypes.ts'
import type { PromptFragment } from './prompt.ts'
import type { AssistantProvider, ProviderRequest, ProviderResult } from './provider.ts'
import { effectiveFilters, relevantSearchNote, wantsComparison, wantsModelPicks } from './retrieval.ts'
import { matchesAny, namedQueryTokens, queryTerms, stemmedTokens } from './text.ts'

/**
 * Тестовый (stub) провайдер: детерминированный «ответ модели» без сети и без
 * весов. Собирает JSON по той же схеме, что и настоящая модель, только из
 * переданных фрагментов и справочника «Куда перейти»; дальше он проходит ту же
 * строгую проверку, что и ответ реального провайдера. Используется в тестах и
 * локальном e2e, в production запрещён (config.assistant.stubAllowed).
 *
 * Stub умеет все сценарии нового контракта: приветствие/small talk, непонятный
 * запрос, посторонний запрос, память/VRAM, конфликт данных, подбор/сравнение,
 * термин, материалы и пустую выдачу. Во всех случаях он выбирает navigationIds
 * только из переданного справочника.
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
  navigationIds: string[]
}

const NAV_GREETING = ['nav:catalog', 'nav:calculator', 'nav:knowledge', 'nav:news']
const NAV_MEMORY = ['nav:calculator', 'nav:local', 'nav:articles', 'nav:catalog']
const NAV_GENERAL = ['nav:catalog', 'nav:calculator', 'nav:knowledge', 'nav:news']
const NAV_GLOSSARY = ['nav:glossary', 'nav:knowledge', 'nav:catalog', 'nav:calculator']

/** Выбирает только существующие в справочнике ID; всегда 2–4 пункта при наличии. */
function pickNav(request: ProviderRequest, preferred: string[]): string[] {
  const available = new Set(request.navigation.map(item => item.id))
  const chosen: string[] = []
  const add = (id: string) => {
    if (chosen.length >= 4 || chosen.includes(id) || !available.has(id)) return
    chosen.push(id)
  }
  for (const id of preferred) add(id)
  for (const item of request.navigation) {
    if (chosen.length >= 2) break
    add(item.id)
  }
  return chosen
}

function navIds(request: ProviderRequest, preferred: string[]): string[] {
  return pickNav(request, preferred)
}

function cardNavId(fragment: PromptFragment | undefined): string | null {
  return fragment ? `go:${fragment.id}` : null
}

function greet(request: ProviderRequest): StubAnswer {
  const navigationIds = navIds(request, NAV_GREETING)
  return {
    status: 'ok',
    summary: 'Здравствуйте! Я помощник dequantLabs: помогу подобрать модель под задачу, сравнить варианты, рассчитать память и запустить ИИ локально. Спросите, что вам нужно, — например, «какая модель лучше для кода?».',
    recommendations: [],
    sourceIds: [],
    clarification: null,
    navigationIds,
  }
}

function smallTalk(request: ProviderRequest, question: string): StubAnswer {
  const navigationIds = navIds(request, NAV_GREETING)
  let summary: string
  if (/(спасибо|благодар|thanks|thx|пасиб)/i.test(question)) {
    summary = 'Пожалуйста! Рад помочь. Если хотите, подберу модель под задачу, сравню варианты или подскажу, как рассчитать память и запустить ИИ локально.'
  } else if (/(пока|до свидания|до встречи|прощай)/i.test(question)) {
    summary = 'До встречи! Если понадобится помощь с выбором модели, сравнением или локальным запуском — я на связи.'
  } else if (/(как дела|как настроение|как ты|как вы)/i.test(question)) {
    summary = 'Спасибо, всё хорошо! Готов помочь: подберу модель под задачу, сравню варианты, подскажу, как рассчитать память и запустить ИИ локально.'
  } else if (/(кто ты|ты кто|что ты умеешь|что умеешь|чем .*помочь|чем помочь|помоги)/i.test(question)) {
    summary = 'Я помощник dequantLabs: помогаю выбрать модель, сравнить варианты, рассчитать память и запустить ИИ локально. Спросите о задаче — подберу варианты.'
  } else {
    summary = 'Я помощник dequantLabs: помогаю выбрать модель, сравнить варианты, рассчитать память и запустить ИИ локально. Напишите, что хотите сделать, или выберите раздел ниже.'
  }
  return {
    status: 'ok',
    summary: limitWords(summary, 100),
    recommendations: [],
    sourceIds: [],
    clarification: null,
    navigationIds,
  }
}

function nonsense(request: ProviderRequest): StubAnswer {
  return {
    status: 'clarification',
    summary: 'Не совсем понял запрос. Вот чем могу помочь: подберу модель под задачу, сравню варианты, подскажу, как рассчитать память и запустить ИИ локально. Напишите, что хотите сделать, или выберите раздел ниже.',
    recommendations: [],
    sourceIds: [],
    clarification: 'Что вы хотите сделать: подобрать модель, сравнить варианты, рассчитать память или запустить ИИ локально?',
    navigationIds: navIds(request, NAV_GREETING),
  }
}

function offTopic(request: ProviderRequest): StubAnswer {
  return {
    status: 'out_of_scope',
    summary: 'Я помощник dequantLabs: помогаю выбрать модель, сравнить варианты, рассчитать память и запустить ИИ локально. Спросите о задаче или выберите раздел ниже — подскажу, с чего начать.',
    recommendations: [],
    sourceIds: [],
    clarification: null,
    navigationIds: navIds(request, NAV_GREETING),
  }
}

function memory(request: ProviderRequest, fragments: PromptFragment[]): StubAnswer {
  const docFragments = fragments.filter(fragment => fragment.kind === 'article' || fragment.kind === 'term' || fragment.kind === 'tool')
  const sourceIds = (docFragments.length ? docFragments : fragments).slice(0, 5).map(fragment => fragment.id)
  return {
    status: 'clarification',
    summary: 'Точный расчёт памяти и запуска выполняет локальный калькулятор: он учитывает модель, квантование, контекст и оборудование. По одному объёму памяти совместимость не обещаю — уточните параметры.',
    recommendations: [],
    sourceIds,
    clarification: 'Укажите точный вариант модели, квантование, контекст и оборудование — без них расчёт памяти невозможен.',
    navigationIds: navIds(request, NAV_MEMORY),
  }
}

function conflict(request: ProviderRequest): StubAnswer | null {
  const conflict = request.conflict
  if (!conflict || conflict.values.length < 2) return null
  const values = conflict.values.slice(0, 2)
  const quote = values.map(value => `«${limitWords(value.value, 12)}»`).join(' и ')
  const sourceIds = [...new Set(values.map(value => value.sourceId))]
  const navigationIds = navIds(request, [...sourceIds.map(id => `go:${id}`), 'nav:catalog', 'nav:calculator'])
  return {
    status: 'insufficient_data',
    summary: limitWords(
      `Недостаточно данных: материалы сайта расходятся в поле «${conflict.field}» для «${conflict.entity}»: ${quote}. Проверьте первоисточник в карточке, прежде чем выбирать.`,
      100,
    ),
    recommendations: [],
    sourceIds,
    clarification: 'Уточните, какому источнику доверять, или проверьте первоисточник в карточке модели.',
    navigationIds,
  }
}

export function buildStubAnswer(request: ProviderRequest): StubAnswer {
  const { question, fragments, notes } = request
  const intent = request.intent

  // Приветствие, small talk, бессмыслица и посторонний запрос — без фактов и источников.
  if (intent === 'greeting') return greet(request)
  if (intent === 'small_talk') return smallTalk(request, question)
  if (intent === 'nonsense') return nonsense(request)
  if (intent === 'off_topic') return offTopic(request)
  if (intent === 'memory' || isMemoryQuestion(question, effectiveFilters(question))) return memory(request, fragments)

  const conflictAnswer = conflict(request)
  if (conflictAnswer) return conflictAnswer

  const terms = queryTerms(question)
  const docFragments = fragments.filter(fragment => fragment.kind === 'article' || fragment.kind === 'term' || fragment.kind === 'tool')
  const modelFragments = fragments.filter(fragment => fragment.kind === 'model' || fragment.kind === 'online')
  const picks = intent === 'model' || wantsModelPicks(question)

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
        navigationIds: navIds(request, NAV_GLOSSARY),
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

    const cardId = cardNavId(chosen[0])
    return {
      status: 'ok',
      summary,
      recommendations,
      sourceIds,
      clarification: null,
      navigationIds: navIds(request, [...(cardId ? [cardId] : []), 'nav:catalog', 'nav:calculator', 'nav:ranking']),
    }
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
      navigationIds: navIds(request, [...(cardNavId(docFragments[0]) ? [cardNavId(docFragments[0])!] : []), 'nav:catalog', 'nav:calculator', 'nav:knowledge']),
    }
  }

  // Только материалы: честно говорим, что нашли, без выдуманных рекомендаций.
  if (docFragments.length > 0) {
    const titles = docFragments.slice(0, 3).map(fragment => `«${fragment.title}»`).join(', ')
    const cardId = cardNavId(docFragments[0])
    return {
      status: 'ok',
      summary: limitWords(`На сайте есть материалы по теме: ${titles}. В них — подробности и ограничения; откройте источники ниже.`, 100),
      recommendations: [],
      sourceIds: docFragments.slice(0, 5).map(fragment => fragment.id),
      clarification: null,
      navigationIds: navIds(request, [...(cardId ? [cardId] : []), 'nav:knowledge', 'nav:articles', 'nav:catalog']),
    }
  }

  return {
    status: 'clarification',
    summary: 'Недостаточно данных: в материалах сайта нет сведений по этому вопросу. Попробуйте сформулировать иначе или выберите раздел ниже — подскажу, чем могу помочь.',
    recommendations: [],
    sourceIds: [],
    clarification: 'Уточните задачу или проверьте формулировку — подберу модель, сравню варианты или помогу с локальным запуском.',
    navigationIds: navIds(request, NAV_GENERAL),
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
