import type { AssistantIntent, AssistantNavigationOption } from '../../src/lib/assistantTypes.ts'
import { ASSISTANT_NAVIGATION_MAX, ASSISTANT_NAVIGATION_MAX_PICKS, ASSISTANT_NAVIGATION_MIN } from '../../src/lib/assistantTypes.ts'
import type { IndexedSource } from './knowledgeIndex.ts'

/**
 * «Куда перейти»: справочник внутренних разделов сайта и подходящих карточек
 * из выдачи. Модель видит только id/название/описание и возвращает
 * navigationIds; href резолвит сервер из этого же справочника. Поэтому
 * выдуманная моделью ссылка физически не может попасть в ответ, а неизвестные
 * ID просто игнорируются (и заменяются контекстными вариантами по умолчанию).
 */

export type NavigationKind = 'section' | 'model' | 'online' | 'article' | 'term' | 'tool'

/** Пункт справочника, который видит модель (без href: ссылки выбирает сервер). */
export interface PromptNavigationItem {
  id: string
  label: string
  description: string
}

export interface NavigationCandidate extends PromptNavigationItem {
  href: string
  kind: NavigationKind
}

const SECTION_LIST: NavigationCandidate[] = [
  {
    id: 'nav:catalog',
    label: 'Каталог моделей',
    description: 'Все модели dequantLabs: редакционный рейтинг и онлайн-каталог Hugging Face с фильтрами по задачам, цене и доступу.',
    href: '/models',
    kind: 'section',
  },
  {
    id: 'nav:calculator',
    label: 'Локальный калькулятор',
    description: 'Оценка памяти и запуска: VRAM, RAM, квантование, контекст и оборудование; справочный расчёт и Magnitude.',
    href: '/calculator',
    kind: 'section',
  },
  {
    id: 'nav:knowledge',
    label: 'База знаний',
    description: 'Разделы о выборе модели, локальном запуске и работе с ИИ.',
    href: '/learn',
    kind: 'section',
  },
  {
    id: 'nav:news',
    label: 'Новости',
    description: 'Главное из мира ИИ и обновления каталога dequantLabs.',
    href: '/news',
    kind: 'section',
  },
  {
    id: 'nav:ranking',
    label: 'Редакционный рейтинг',
    description: '15 моделей, отобранных редакцией: вердикт, цена, ограничения и дата проверки.',
    href: '/models?source=editorial',
    kind: 'section',
  },
  {
    id: 'nav:compare',
    label: 'Сравнение моделей',
    description: 'Выберите 2–3 модели в каталоге и сравните характеристики, цены и ограничения.',
    href: '/models#compare',
    kind: 'section',
  },
  {
    id: 'nav:local',
    label: 'Локальный запуск',
    description: 'Инструменты и инструкции для запуска моделей на своём компьютере.',
    href: '/learn/local',
    kind: 'section',
  },
  {
    id: 'nav:articles',
    label: 'Статьи',
    description: 'Разборы, гайды и объяснения от редакции dequantLabs.',
    href: '/learn/articles',
    kind: 'section',
  },
  {
    id: 'nav:methodology',
    label: 'Методика и доказательства',
    description: 'Как устроены независимые индексы, редакционные оценки и проверка данных.',
    href: '/evidence',
    kind: 'section',
  },
  {
    id: 'nav:glossary',
    label: 'Глоссарий',
    description: 'Термины ИИ и локального запуска простыми словами.',
    href: '/learn/glossary',
    kind: 'section',
  },
  {
    id: 'nav:donate',
    label: 'Поддержать проект',
    description: 'Пожертвовать на развитие каталога и руководств dequantLabs.',
    href: '/donate',
    kind: 'section',
  },
  {
    id: 'nav:start',
    label: 'С чего начать',
    description: 'Вводный раздел базы знаний для тех, кто только выбирает модель.',
    href: '/learn/start',
    kind: 'section',
  },
  {
    id: 'nav:how-ai-works',
    label: 'Как работает ИИ',
    description: 'Базовые принципы работы нейросетей и моделей.',
    href: '/learn/how-ai-works',
    kind: 'section',
  },
  {
    id: 'nav:guides',
    label: 'Руководства',
    description: 'Практические руководства базы знаний.',
    href: '/learn/guides',
    kind: 'section',
  },
  {
    id: 'nav:llm',
    label: 'Практика по LLM',
    description: 'Практические материалы по работе с языковыми моделями.',
    href: '/learn/llm',
    kind: 'section',
  },
  {
    id: 'nav:programming',
    label: 'Языки программирования',
    description: 'Учебники и практика по Python, JavaScript и TypeScript.',
    href: '/learn/programming',
    kind: 'section',
  },
]

/** Контекстные наборы по умолчанию (когда ИИ не выбрал варианты или выбрал < 2). */
const DEFAULT_IDS: Record<AssistantIntent, string[]> = {
  greeting: ['nav:catalog', 'nav:calculator', 'nav:knowledge', 'nav:news'],
  small_talk: ['nav:catalog', 'nav:calculator', 'nav:knowledge', 'nav:news'],
  nonsense: ['nav:catalog', 'nav:calculator', 'nav:knowledge', 'nav:news'],
  off_topic: ['nav:catalog', 'nav:calculator', 'nav:knowledge', 'nav:news'],
  memory: ['nav:calculator', 'nav:local', 'nav:articles', 'nav:catalog'],
  model: ['nav:catalog', 'nav:calculator', 'nav:ranking'],
  general: ['nav:catalog', 'nav:calculator', 'nav:knowledge', 'nav:news'],
}

/** Обязательные пункты для типов, где вариант «по смыслу» критичен. */
const REQUIRED_IDS: Record<AssistantIntent, string[]> = {
  greeting: ['nav:catalog', 'nav:calculator'],
  small_talk: ['nav:catalog', 'nav:calculator'],
  nonsense: ['nav:catalog', 'nav:calculator'],
  off_topic: ['nav:catalog', 'nav:calculator'],
  memory: ['nav:calculator', 'nav:local'],
  model: ['nav:catalog', 'nav:calculator'],
  general: [],
}

const KIND_LABEL: Record<NavigationKind, string> = {
  section: 'Раздел сайта',
  model: 'Карточка модели',
  online: 'Онлайн-модель',
  article: 'Статья',
  term: 'Термин словаря',
  tool: 'Инструмент',
}

function clip(value: string, max: number): string {
  const text = value.replace(/\s+/g, ' ').trim()
  if (text.length <= max) return text
  return `${text.slice(0, max - 1).trimEnd()}…`
}

export function sourceNavigationCandidate(source: IndexedSource): NavigationCandidate {
  const details: string[] = [KIND_LABEL[source.kind]]
  if (source.kind === 'model') {
    const price = source.fields['Цена']
    if (price && price !== 'Нет данных') details.push(price)
    else if (source.subtitle) details.push(source.subtitle)
  } else if (source.kind === 'online') {
    if (source.subtitle) details.push(source.subtitle)
  } else if (source.subtitle) {
    details.push(source.subtitle)
  }
  return {
    // Префикс go: отличает пункт справочника от ID фрагмента (model:/doc:),
    // чтобы модель не путала navigationIds с sourceIds.
    id: `go:${source.id}`,
    label: clip(source.title, 90),
    description: clip(details.join(' · '), 150),
    href: source.href,
    kind: source.kind,
  }
}

function isInternalHref(href: string): boolean {
  return typeof href === 'string' && href.startsWith('/') && !href.startsWith('//') && !/[\r\n]/.test(href)
}

/**
 * Собирает справочник: сначала разделы сайта (каталог, калькулятор, база
 * знаний, новости — первыми), затем подходящие карточки из выдачи.
 */
export function buildNavigationCatalog(sources: IndexedSource[] = []): NavigationCandidate[] {
  const catalog: NavigationCandidate[] = SECTION_LIST.filter(item => isInternalHref(item.href))
  const seen = new Set(catalog.map(item => item.id))
  for (const source of sources) {
    if (!isInternalHref(source.href)) continue
    const candidate = sourceNavigationCandidate(source)
    if (seen.has(candidate.id)) continue
    seen.add(candidate.id)
    catalog.push(candidate)
  }
  return catalog
}

/** Справочник для промпта: без href — ссылки модель не придумывает. */
export function toPromptNavigation(catalog: NavigationCandidate[]): PromptNavigationItem[] {
  return catalog.map(item => ({ id: item.id, label: item.label, description: item.description }))
}

/** Первая подходящая карточка модели (редакционная важнее онлайн). */
export function firstModelCardId(catalog: NavigationCandidate[]): string | null {
  const editorial = catalog.find(item => item.kind === 'model')
  if (editorial) return editorial.id
  const online = catalog.find(item => item.kind === 'online')
  return online?.id ?? null
}

export function defaultNavigationIds(intent: AssistantIntent, catalog: NavigationCandidate[]): string[] {
  const available = new Set(catalog.map(item => item.id))
  const ids = [...DEFAULT_IDS[intent]]
  if (intent === 'model') {
    const card = firstModelCardId(catalog)
    if (card) ids.unshift(card)
  }
  return [...new Set(ids)].filter(id => available.has(id))
}

export function requiredNavigationIds(intent: AssistantIntent, catalog: NavigationCandidate[]): string[] {
  const available = new Set(catalog.map(item => item.id))
  const ids = [...REQUIRED_IDS[intent]]
  if (intent === 'model') {
    const card = firstModelCardId(catalog)
    if (card) ids.unshift(card)
  }
  return [...new Set(ids)].filter(id => available.has(id))
}

/**
 * Строгая валидация navigationIds и резолв в безопасные ссылки:
 *  - неизвестные ID игнорируются (ссылку нельзя «навязать» из текста модели);
 *  - дубликаты убираются; больше 5 пунктов не отдаём;
 *  - для приветствия/бессмыслицы/off-topic/памяти/модели гарантируются
 *    ключевые пункты (каталог+калькулятор, калькулятор+локальный запуск,
 *    карточка модели+каталог+калькулятор);
 *  - если ИИ ничего не выбрал (или выбрал один пункт) — подставляются
 *    контекстные варианты по умолчанию; в ответе всегда ≥ 2 пунктов.
 */
export function resolveNavigation(input: {
  pickedIds: string[]
  catalog: NavigationCandidate[]
  intent: AssistantIntent
}): AssistantNavigationOption[] {
  const { pickedIds, catalog, intent } = input
  const byId = new Map(catalog.map(item => [item.id, item] as const))
  const max = ASSISTANT_NAVIGATION_MAX
  const maxPicks = ASSISTANT_NAVIGATION_MAX_PICKS

  const picked: NavigationCandidate[] = []
  const seen = new Set<string>()
  for (const raw of pickedIds) {
    const id = typeof raw === 'string' ? raw.trim() : ''
    if (!id || seen.has(id)) continue
    const candidate = byId.get(id)
    if (!candidate) continue
    seen.add(id)
    picked.push(candidate)
    if (picked.length >= maxPicks) break
  }

  const defaults = defaultNavigationIds(intent, catalog).map(id => byId.get(id)).filter((item): item is NavigationCandidate => Boolean(item))
  const required = requiredNavigationIds(intent, catalog).map(id => byId.get(id)).filter((item): item is NavigationCandidate => Boolean(item))
  const core = intent !== 'general'

  let chosen: NavigationCandidate[]
  if (core) {
    if (picked.length === 0) {
      chosen = defaults
    } else {
      const requiredSet = new Set(required.map(item => item.id))
      // Сохраняем порядок выбора ИИ; обязательные пункты добавляем, а если
      // мест не хватает — вытесняем последние необязательные выборы ИИ.
      const merged = [...picked]
      for (const item of required) {
        if (!merged.some(entry => entry.id === item.id)) merged.push(item)
      }
      while (merged.length > max) {
        let drop = -1
        for (let index = merged.length - 1; index >= 0; index -= 1) {
          if (!requiredSet.has(merged[index].id)) {
            drop = index
            break
          }
        }
        if (drop === -1) break
        merged.splice(drop, 1)
      }
      chosen = merged
      // Если ИИ выбрал только один пункт, дополняем контекстными вариантами.
      if (picked.length < 2) chosen = [...chosen, ...defaults]
    }
  } else {
    chosen = picked.length >= 2 ? picked : [...picked, ...defaults]
  }

  const result: NavigationCandidate[] = []
  for (const candidate of chosen) {
    if (result.length >= max) break
    if (result.some(item => item.id === candidate.id)) continue
    if (!isInternalHref(candidate.href)) continue
    result.push(candidate)
  }
  // Жёсткая гарантия минимума: даже при неполном справочнике добавим разделы.
  if (result.length < ASSISTANT_NAVIGATION_MIN) {
    for (const candidate of [...defaults, ...SECTION_LIST]) {
      if (result.length >= ASSISTANT_NAVIGATION_MIN) break
      if (result.some(item => item.id === candidate.id)) continue
      if (!isInternalHref(candidate.href)) continue
      result.push(candidate)
    }
  }
  return result.slice(0, max).map(item => ({
    id: item.id,
    label: item.label,
    href: item.href,
    description: item.description,
  }))
}
