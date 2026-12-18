import { articles } from '../data/articles.ts'
import { editorialTasksFor } from '../data/editorialTasks.ts'
import { getArticleKnowledge, getArticleSections, getKnowledgeSection } from '../data/knowledge.ts'
import { models, type AIModel } from '../data/models.ts'
import { listOnlineModels, modelTasks, type ModelTask, type OnlineModel, type OnlineSnapshot } from '../data/onlineModels.ts'
import { localTools } from '../data/tools.ts'

export interface SearchFilters {
  task?: ModelTask
  free: boolean
  russian: boolean
  local: boolean
  diarization: boolean
  vram?: number
}

export interface SearchFilterChip {
  id: keyof SearchFilters
  label: string
}

export interface SearchResult {
  id: string
  kind: 'model' | 'online' | 'article' | 'tool'
  title: string
  subtitle: string
  meta: string
  href: string
  score: number
}

export interface SearchOutcome {
  filters: SearchFilterChip[]
  activeFilters: SearchFilterChip[]
  results: SearchResult[]
  notes: string[]
  suggestions: string[]
}

export const searchExamples = [
  'расшифровать встречу на русском бесплатно',
  'написать код и агента',
  'сгенерировать видео',
  'запустить модель на 12 ГБ VRAM',
  'работа с документами',
]

const stopWords = new Set([
  'а', 'без', 'бы', 'в', 'вам', 'вас', 'весь', 'во', 'вот', 'все', 'всё', 'вы', 'где', 'да', 'для', 'до', 'его', 'ее', 'её', 'если', 'есть', 'еще', 'ещё', 'же', 'за', 'и', 'из', 'или', 'им', 'их', 'к', 'как', 'какая', 'какие', 'какой', 'какую', 'какое', 'каком', 'каков', 'какова', 'ко', 'когда', 'кто', 'куда', 'откуда', 'ли', 'мне', 'может', 'можно', 'мой', 'моя', 'на', 'над', 'надо', 'наш', 'не', 'него', 'нее', 'неё', 'нет', 'ни', 'но', 'ну', 'нужен', 'нужна', 'нужны', 'нужно', 'о', 'об', 'одна', 'он', 'она', 'они', 'оно', 'от', 'по', 'под', 'при', 'про', 'с', 'сам', 'свой', 'себе', 'сделать', 'создать', 'со', 'так', 'там', 'те', 'то', 'тоже', 'только', 'тут', 'у', 'уже', 'хочу', 'хотите', 'чего', 'чей', 'чем', 'что', 'чтобы', 'эта', 'эти', 'это', 'я', 'ии', 'нейросеть', 'нейросети', 'нейросетей', 'модель', 'модели', 'моделей', 'запустить', 'запустится', 'запуск', 'запуске', 'написать', 'писать', 'пиши', 'напиши', 'напишите', 'сгенерировать', 'сгенерируй', 'обработать', 'обработай', 'перевести', 'переведи', 'найти', 'найди', 'найдите', 'работа', 'работать', 'работает', 'делать', 'сделай', 'сделайте', 'создай', 'создайте',
  'почему', 'зачем', 'сколько', 'сравни', 'сравните', 'сравнить', 'подбери', 'подберите', 'подобрать', 'посоветуй', 'посоветуйте', 'порекомендуй', 'порекомендуйте', 'помоги', 'помогите', 'расскажи', 'расскажите', 'объясни', 'объясните', 'опиши', 'опишите', 'покажи', 'покажите', 'выбрать', 'выбирать', 'выбери', 'выберите', 'хватит', 'хватает', 'подходит', 'подойдет', 'подойдёт', 'стоит', 'лучше', 'лучший', 'разница', 'отличается', 'отличаются', 'помещается', 'влезет', 'потянет', 'пожалуйста',
])

const filterStems = new Set([
  'бесплат', 'free', 'русск', 'локальн', 'офлайн', 'offline', 'vram', 'видеопамят', 'гиг', 'гб', 'gb',
  'различа', 'разделен', 'говорящ', 'участник', 'диариз', 'speaker', 'diarization',
])

const taskWords = new Set([
  'расшифр', 'транскриб', 'встреч', 'интервью', 'аудио', 'речь', 'субтитр', 'asr', 'звонок', 'звонк',
  'синтез', 'озвуч', 'голос', 'tts',
  'изображен', 'картин', 'фото', 'иллюстрац', 'рисов', 'нарисов', 'image', 'midjourney', 'diffusion',
  'видео', 'ролик', 'клип', 'video',
  '3d', 'трехмер', 'трёхмер', 'blender',
  'ocr', 'распозна', 'скан', 'текст',
  'код', 'программ', 'разработ', 'агент', 'code', 'python', 'javascript', 'typescript',
  'эмбед', 'rag', 'вектор', 'embeddings',
  'чат', 'языков', 'llm', 'gpt', 'документ', 'письм', 'презент', 'эссе', 'реферат', 'резюме',
])

const taskRules: { task: ModelTask; pattern: RegExp }[] = [
  { task: 'ocr', pattern: /(ocr|распозна[а-яa-z]*\s+текст|текст[а-яa-z]*\s+с\s+фото|сканир[а-яa-z]*)/ },
  { task: 'embeddings', pattern: /(эмбед|rag|векторн|поиск[а-яa-z]*\s+по\s+документ|семантическ[а-яa-z]*\s+поиск)/ },
  { task: 'voice', pattern: /(синтез[а-яa-z]*\s+речи|озвуч|голос[а-яa-z]*\s+ассистент|tts|text[- ]to[- ]speech)/ },
  { task: 'speech', pattern: /(расшифр|транскриб|субтитр|asr|automatic[- ]speech|запис[а-яa-z]*\s+(встреч|интервью|лекц)|встреч|интервью|аудиозапис|аудио|звонок|звонк|речь[а-яa-z]*\s+в\s+текст)/ },
  { task: 'video', pattern: /((?:^| )видео(?: |$)|видеоролик|видеогенерац|ролик|клип|video|text[- ]to[- ]video)/ },
  { task: 'image', pattern: /(изображен|картин|иллюстрац|рисов|нарисов|(?:^| )фото(?: |$)|image|midjourney|stable\s+diffusion|text[- ]to[- ]image)/ },
  { task: '3d', pattern: /((?:^| )3d(?: |$)|трехмер|трёхмер|blender|text[- ]to[- ]3d|image[- ]to[- ]3d)/ },
  { task: 'code', pattern: /((?:^| )код(?: |$)|программ|разработ|агент|code|python|javascript|typescript|репозитор)/ },
  { task: 'llm', pattern: /(текст|(?:^| )чат(?: |$)|языков|llm|gpt|документ|статья|пересказ|письм|презент|эссе|реферат|резюме)/ },
]

export function normalize(value: string) {
  return value
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^a-zа-я0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

export function tokenize(value: string) {
  return normalize(value).split(' ').filter(Boolean)
}

export function stem(word: string) {
  const clean = word.replace(/[^a-zа-я0-9]/g, '')
  if (clean.length <= 3) return clean
  const stripped = clean.replace(/(ировать|ывать|овать|ать|ять|ить|еть|ение|ание|ация|изация|ость|ний|ый|ая|ое|ые|ыми|ами|ов|ев|у|ю|а|я|ы|и|е|о)$/, '')
  return (stripped.length >= 4 ? stripped : clean).slice(0, 6)
}

function queryStems(query: string) {
  return [...new Set(tokenize(query).map(stem))]
}

function textScore(text: string, stems: string[]) {
  if (!stems.length) return 0
  const haystack = tokenize(text).map(stem).join(' ')
  return stems.reduce((score, item) => score + (haystack.includes(item) ? 3 : 0), 0)
}

export function parseSearch(query: string): SearchFilters {
  const normalized = normalize(query)
  const filters: SearchFilters = { free: false, russian: false, local: false, diarization: false }
  const task = taskRules.find(rule => rule.pattern.test(normalized))?.task
  if (task) filters.task = task
  filters.free = /(бесплат|free|без оплат|без подписк)/.test(normalized)
  filters.russian = /(русск|по русски|russian)/.test(normalized)
  filters.local = /(локальн|офлайн|offline|на своем компьютер[а-яa-z]*|на своём компьютер[а-яa-z]*|скачать|gguf|ollama|lm studio|llama cpp)/.test(normalized)
  filters.diarization = /(различа[а-яa-z]*\s+(участник|говорящ)|разделен[а-яa-z]*\s+(говорящ|участник)|диариз|diarization|speaker)/.test(normalized)
  // Диаризация — часть обработки речи: без явной другой задачи предлагаем
  // расшифровку речи и отдельно подчёркиваем разделение говорящих.
  if (filters.diarization && !filters.task) filters.task = 'speech'
  // Точное название инструмента или модели — это обычный поиск по имени,
  // а не намерение «локально»/«языковая модель»: не подставляем лишние условия.
  const exactTool = localTools.some(tool => normalize(tool.name) === normalized)
  const exactModel = models.some(model => normalize(model.name) === normalized || normalize(model.shortName) === normalized)
  if (exactTool || exactModel) {
    filters.task = undefined
    filters.free = false
    filters.russian = false
    filters.local = false
    filters.diarization = false
  }
  const vramMatch = normalized.match(/(?:vram|видеопамят[а-яa-z]*)[^0-9]{0,12}(\d{1,3})\s*(?:гб|gb|гиг)/) ?? normalized.match(/(\d{1,3})\s*(?:гб|gb|гиг)\s*(?:vram|видеопамят)/)
  if (vramMatch) filters.vram = Number(vramMatch[1])
  return filters
}

function filterChips(filters: SearchFilters): SearchFilterChip[] {
  const chips: SearchFilterChip[] = []
  if (filters.task) chips.push({ id: 'task', label: modelTasks[filters.task] })
  if (filters.free) chips.push({ id: 'free', label: 'Бесплатно' })
  if (filters.russian) chips.push({ id: 'russian', label: 'Русский язык' })
  if (filters.local) chips.push({ id: 'local', label: 'Локальный запуск' })
  if (filters.diarization) chips.push({ id: 'diarization', label: 'Разделение говорящих' })
  if (filters.vram) chips.push({ id: 'vram', label: `До ${filters.vram} ГБ VRAM` })
  return chips
}

function applyIgnored(filters: SearchFilters, ignored: (keyof SearchFilters)[]) {
  const next = { ...filters }
  for (const id of ignored) {
    if (id === 'task') delete next.task
    else if (id === 'vram') delete next.vram
    else next[id] = false
  }
  return next
}

function formatDate(value?: string) {
  if (!value) return ''
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  return `${String(date.getUTCDate()).padStart(2, '0')}.${String(date.getUTCMonth() + 1).padStart(2, '0')}.${date.getUTCFullYear()}`
}

function modelText(model: AIModel) {
  return [
    model.company, model.name, model.shortName, model.bestFor, model.verdict,
    model.strengths.join(' '), model.limitations.join(' '), model.localLabel, model.localDetail,
    model.accessLabel, model.plan,
  ].join(' ')
}

function articleText(article: (typeof articles)[number]) {
  const knowledge = getArticleKnowledge(article.slug)
  return [
    article.title, article.shortTitle, article.description, article.category, article.level, article.intro,
    ...(knowledge?.topics ?? []),
    ...getArticleSections(article.slug).flatMap(section => [section.title, section.description]),
    ...article.sections.flatMap(section => [section.heading, ...section.paragraphs, ...(section.bullets ?? [])]),
  ].join(' ')
}

export function runSearch(query: string, options: {
  models?: AIModel[]
  snapshot?: OnlineSnapshot
  ignored?: (keyof SearchFilters)[]
} = {}): SearchOutcome {
  const { models: catalog = models, snapshot = {}, ignored = [] } = options
  const parsed = parseSearch(query)
  const filters = applyIgnored(parsed, ignored)
  const allChips = filterChips(parsed)
  const activeChips = filterChips(filters)
  const normalizedQuery = normalize(query)
  const matchesWordSet = (value: string, set: Set<string>) => {
    const valueStem = stem(value)
    return [...set].some(item => item.startsWith(valueStem) || valueStem.startsWith(item))
  }
  const rawTokens = tokenize(normalizedQuery).filter(token => {
    if (stopWords.has(token)) return false
    if (filters.vram && /^\d+$/.test(token)) return false
    if (matchesWordSet(token, filterStems)) return false
    if (matchesWordSet(token, taskWords)) return false
    return token.length > 1
  })
  const stems = queryStems(rawTokens.join(' '))
  const searchableConditions = Boolean(filters.task || filters.free || filters.local)
  const notes: string[] = []
  const results: SearchResult[] = []
  // Диаризация: отдельного размеченного признака в онлайн-срезе нет. Совпадением
  // считаем только модели, у которых «diarization»/«speaker»/«pyannote» есть в
  // названии, и прямо говорим об этом в примечании — без молчаливого расширения.
  const diarizationModel = (id: string) => /(?:diariz|diar[-_ ]|speaker[-_ ]?diar|pyannote)/i.test(id)
  // VRAM: ни у одной модели каталога нет подтверждённых требований к памяти.
  // Одна цифра VRAM не подтверждает запуск, поэтому строгий поиск не выдаёт
  // модели при активном условии — вместо этого объясняет, чего не хватает.
  const memoryUnknown = Boolean(filters.vram)

  if (!normalizedQuery) return { filters: allChips, activeFilters: activeChips, results: [], notes: [], suggestions: [] }

  if (filters.russian) notes.push('Языковая поддержка не указана в карточках каталога. Проверьте документацию модели, прежде чем рассчитывать на русский язык.')
  if (filters.vram) notes.push(`Недостаточно данных: точные требования к памяти не указаны в каталоге. ${filters.vram} ГБ VRAM — недостаточное условие: нужны квантование, контекст и запас под KV-кэш.`)
  if (filters.free) notes.push('Стоимость не указана в онлайн-каталоге: условие «Бесплатно» не подтверждено для онлайн-моделей. Проверьте лицензию и условия на Hugging Face или снимите это условие.')
  if (filters.local) notes.push('Локальный запуск онлайн-моделей не подтверждён: веса на Hugging Face могут быть gated или ограничены лицензией. Проверьте карточку модели.')
  if (filters.diarization) notes.push('Разделение говорящих — отдельная функция. В онлайн-каталоге нет размеченного признака диаризации: показаны модели, у которых «diarization» / «speaker diarization» есть в названии. Проверьте pipeline в карточке на Hugging Face.')

  const editorialTask = !filters.task || filters.task === 'llm' || filters.task === 'code'
  const editorialCandidates: { model: AIModel; text: number }[] = []
  if (editorialTask && !memoryUnknown) {
    for (const model of catalog) {
      if (filters.task && !editorialTasksFor(model).includes(filters.task)) continue
      if (filters.free && model.access !== 'free-api') continue
      if (filters.local && model.localTier === 0) continue
      editorialCandidates.push({ model, text: textScore(modelText(model), stems) })
    }
  }

  const online = listOnlineModels(snapshot).filter(model => !filters.task || model.tasks.includes(filters.task))
  const onlineCandidates: { model: OnlineModel; text: number; tasks: string }[] = []
  if (!memoryUnknown) {
    for (const model of online) {
      if (filters.diarization && !diarizationModel(model.id)) continue
      const tasks = model.tasks.map(task => modelTasks[task]).join(', ')
      onlineCandidates.push({ model, text: textScore(`${model.id} ${tasks}`, stems), tasks })
    }
  }

  const hasStems = stems.length > 0
  // Строгий проход: при уточняющих словах модель должна совпасть по тексту.
  // Для онлайн-среза без задачи и без текста выдавать «всё подряд» нельзя.
  let chosenEditorial = editorialCandidates.filter(candidate =>
    hasStems ? candidate.text > 0 : Boolean(filters.task || searchableConditions))
  let chosenOnline = onlineCandidates.filter(candidate =>
    hasStems ? candidate.text > 0 : Boolean(filters.task))
  // Если задача распознана, а уточняющие слова не совпали ни с одной моделью,
  // показываем модели задачи и честно объясняем, что слова не сузили выдачу:
  // «рисовать картинки», «расшифровать звонок», «код для 1С» и т. п.
  let taskFallback = false
  if (filters.task && hasStems && !chosenEditorial.length && !chosenOnline.length) {
    taskFallback = true
    chosenEditorial = editorialCandidates
    chosenOnline = onlineCandidates
  }

  for (const { model, text } of chosenEditorial) {
    const taskBoost = filters.task === 'code' ? model.scores.agents : filters.task === 'llm' ? model.scores.intelligence : 0
    const score = text + (filters.task ? 2 : 0) + taskBoost * .15
    results.push({
      id: `model-${model.id}`, kind: 'model', title: model.name, subtitle: model.company,
      meta: `Редакционный рейтинг · ${model.bestFor}`, href: `/models?model=${encodeURIComponent(model.id)}`, score: score + 3,
    })
  }

  for (const { model, text, tasks } of chosenOnline) {
    const score = text + (filters.task ? 4 : 0)
    const date = formatDate(model.createdAt)
    results.push({
      id: `online-${model.id}`, kind: 'online', title: model.id,
      subtitle: tasks, meta: `Онлайн-каталог Hugging Face${date ? ` · появилась ${date}` : ''}`,
      href: `/models?model=${encodeURIComponent(`online:${model.id.toLowerCase()}`)}`, score,
    })
  }

  if (taskFallback && filters.task) {
    notes.push(`Уточняющие слова не сузили выдачу: показаны модели для задачи «${modelTasks[filters.task]}».`)
  }

  if (stems.length) {
    for (const article of articles) {
      const score = textScore(articleText(article), stems)
      if (!score) continue
      const section = getKnowledgeSection(getArticleKnowledge(article.slug)?.primary)
      results.push({
        id: `article-${article.slug}`, kind: 'article', title: article.shortTitle, subtitle: section?.shortTitle ?? article.category,
        meta: `Статья · ${article.readingTime} мин`, href: `/learn/articles/${article.slug}`, score: score + 1,
      })
    }
    for (const tool of localTools) {
      const score = textScore(`${tool.name} ${tool.type} ${tool.description}`, stems)
      if (!score) continue
      results.push({
        id: `tool-${tool.name}`, kind: 'tool', title: tool.name, subtitle: tool.type,
        meta: 'Инструмент · локальный запуск', href: `/learn/local#tool-${tool.id}`, score,
      })
    }
  }

  const sorted = results.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
  const suggestions = sorted.length ? [] : activeChips.map(chip => `Снимите условие «${chip.label}» и попробуйте снова.`)
  if (!sorted.length && !suggestions.length) suggestions.push('Назовите задачу проще: «расшифровка речи», «код», «видео» или «документы».')
  if (filters.vram) suggestions.push('Для расчёта по памяти откройте локальный калькулятор: без варианта модели, квантования и контекста он покажет «Недостаточно данных».')

  return { filters: allChips, activeFilters: activeChips, results: sorted, notes, suggestions }
}
