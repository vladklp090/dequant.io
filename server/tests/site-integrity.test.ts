import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { articles } from '../../src/data/articles.ts'
import { models } from '../../src/data/models.ts'
import { listOnlineModels, readSnapshot } from '../../src/data/onlineModels.ts'
import { localTools } from '../../src/data/tools.ts'
import { articleKnowledge, getPopulatedSections, getSectionMaterialCount, glossaryTerms, knowledgeSections } from '../../src/data/knowledge.ts'
import { runSearch } from '../../src/lib/search.ts'
import { editorialTasksFor } from '../../src/data/editorialTasks.ts'

const snapshot = readSnapshot(JSON.parse(readFileSync('public/data/online-models.json', 'utf8')))

test('каталог: 499 уникальных моделей (15 редакционных + 484 онлайн), без дублей и пересечений', () => {
  const online = listOnlineModels(snapshot)
  assert.equal(models.length, 15, 'редакционный рейтинг')
  assert.equal(online.length, 484, 'онлайн-срез Hugging Face')
  assert.equal(models.length + online.length, 499)

  const editorialIds = new Set(models.map(model => model.id))
  assert.equal(editorialIds.size, 15, 'id редакционных моделей уникальны')
  const onlineIds = new Set(online.map(model => model.id.toLowerCase()))
  assert.equal(onlineIds.size, 484, 'онлайн-модели дедуплицированы по id без учёта регистра')
  for (const id of editorialIds) assert.equal(onlineIds.has(id.toLowerCase()), false, `дубль editorial/${id} в онлайн-срезе`)

  // У каждой онлайн-модели есть задача и дата появления (или она честно отсутствует, но не выдумана).
  for (const model of online) {
    assert.ok(model.tasks.length > 0, `у ${model.id} нет задачи`)
    if (model.createdAt) assert.ok(Number.isFinite(Date.parse(model.createdAt)), `некорректная дата у ${model.id}`)
    for (const result of model.results) assert.equal(typeof result.verified, 'boolean')
  }
})

test('база знаний: 11 статей, 26 терминов, 7 инструментов, все связи валидны', () => {
  const slugs = articles.map(article => article.slug)
  assert.equal(articles.length, 11)
  assert.equal(new Set(slugs).size, 11, 'slug статей уникальны')
  assert.equal(glossaryTerms.length, 26)
  assert.equal(new Set(glossaryTerms.map(term => term.id)).size, 26, 'id терминов уникальны')
  assert.equal(localTools.length, 7)
  assert.equal(new Set(localTools.map(tool => tool.id)).size, 7, 'id инструментов уникальны')
  assert.equal(knowledgeSections.length, 6)
  assert.deepEqual(getPopulatedSections().map(section => section.id).sort(), ['development', 'glossary', 'guides', 'how-ai-works', 'local', 'start'])

  const termIds = new Set(glossaryTerms.map(term => term.id))
  const toolIds = new Set(localTools.map(tool => tool.id))
  const modelIds = new Set(models.map(model => model.id))
  const knownSlugs = new Set(slugs)

  assert.deepEqual(Object.keys(articleKnowledge).sort(), [...slugs].sort(), 'каждая статья описана в таксономии ровно один раз')
  const errors: string[] = []
  for (const [slug, knowledge] of Object.entries(articleKnowledge)) {
    if (!knownSlugs.has(slug)) errors.push(`неизвестная статья ${slug}`)
    for (const term of knowledge.terms) if (!termIds.has(term)) errors.push(`${slug}: термин ${term}`)
    for (const tool of knowledge.tools) if (!toolIds.has(tool)) errors.push(`${slug}: инструмент ${tool}`)
    for (const model of knowledge.models) if (!modelIds.has(model)) errors.push(`${slug}: модель ${model}`)
    for (const related of knowledge.related) if (!knownSlugs.has(related)) errors.push(`${slug}: связанная статья ${related}`)
    for (const section of knowledge.sections) if (!knowledgeSections.some(item => item.id === section)) errors.push(`${slug}: секция ${section}`)
    if (knowledge.primary === 'glossary') errors.push(`${slug}: статья не может иметь основную секцию «Словарь»`)
  }
  assert.deepEqual(errors, [], 'все связи статей валидны')
  for (const section of knowledgeSections) {
    assert.ok(getSectionMaterialCount(section.id) > 0, `секция ${section.id} не должна быть пустой`)
  }
})

test('поиск: запрос про интервью даёт фильтры, диаризацию и результаты', () => {
  const outcome = runSearch('Нужно бесплатно расшифровать интервью на русском и различать участников', { snapshot })
  const labels = outcome.activeFilters.map(filter => filter.label)
  assert.ok(labels.includes('Расшифровка речи'), labels.join(' | '))
  assert.ok(labels.includes('Бесплатно'))
  assert.ok(labels.includes('Русский язык'))
  assert.ok(labels.includes('Разделение говорящих'))
  assert.equal(outcome.results.length, 3, 'диаризация — отдельная функция: только модели с diarization/speaker в названии')
  assert.ok(outcome.results.every(result => result.kind === 'online' && result.href.startsWith('/models?model=')))
  assert.ok(outcome.results.every(result => /diariz|diar[-_ ]|speaker/i.test(result.title)), outcome.results.map(result => result.title).join(', '))
  assert.ok(outcome.notes.some(note => /Разделение говорящих — отдельная функция/.test(note)), 'диаризация не должна смешиваться с транскрибацией')
  assert.ok(outcome.notes.some(note => /Языковая поддержка не указана/.test(note)), 'язык не подтверждён каталогом')
  assert.ok(outcome.notes.some(note => /«Бесплатно» не подтверждено/.test(note)), 'бесплатность онлайн-моделей не подтверждена каталогом')
  assert.ok(outcome.results.every(result => result.kind !== 'model'), 'редакционные LLM не должны выдаваться за модель для речи')

  // Снятие условия «Разделение говорящих» расширяет выдачу до всех моделей речи.
  const broader = runSearch('Нужно бесплатно расшифровать интервью на русском и различать участников', { snapshot, ignored: ['diarization'] })
  assert.deepEqual(broader.activeFilters.map(filter => filter.label), ['Расшифровка речи', 'Бесплатно', 'Русский язык'])
  assert.equal(broader.results.length, 42)
  assert.ok(broader.notes.every(note => !/Разделение говорящих/.test(note)))
})

test('поиск: простое снятие условия ослабляет выдачу только по запросу пользователя', () => {
  const outcome = runSearch('расшифровать встречу на русском бесплатно', { snapshot, ignored: ['russian'] })
  assert.deepEqual(outcome.activeFilters.map(filter => filter.label), ['Расшифровка речи', 'Бесплатно'])
  assert.equal(outcome.filters.length, 3, 'исходные условия показываются отдельно')
  assert.equal(outcome.results.length, 42)
  assert.ok(outcome.notes.some(note => /«Бесплатно» не подтверждено/.test(note)))
  assert.ok(outcome.notes.every(note => !/Языковая поддержка/.test(note)), 'снятое условие больше не действует')
})

test('поиск: «бесплатно» не превращается в выдачу всех онлайн-моделей', () => {
  const outcome = runSearch('бесплатно', { snapshot })
  assert.deepEqual(outcome.activeFilters.map(filter => filter.label), ['Бесплатно'])
  assert.ok(outcome.results.length > 0, 'подтверждённые бесплатные редакционные модели остаются')
  assert.ok(outcome.results.every(result => result.kind === 'model'), 'онлайн-срез без цены не считается подтверждённо бесплатным')
  assert.ok(outcome.results.length < 10, 'выдача не раздувается до всего каталога')
  assert.ok(outcome.notes.some(note => /«Бесплатно» не подтверждено/.test(note)))
})

test('поиск: диаризация находится по русским и английским формулировкам', () => {
  for (const query of ['диаризация', 'speaker diarization', 'разделение говорящих']) {
    const outcome = runSearch(query, { snapshot })
    const labels = outcome.activeFilters.map(filter => filter.label)
    assert.ok(labels.includes('Разделение говорящих'), `${query}: ${labels.join(' | ')}`)
    assert.ok(labels.includes('Расшифровка речи'), `${query}: диаризация относится к речи`)
    assert.equal(outcome.results.length, 3, query)
    assert.ok(outcome.results.every(result => /diariz|diar[-_ ]|speaker/i.test(result.title)), query)
  }
})

test('поиск: «Какая модель запустится на 12 ГБ VRAM?» не обещает совместимость', () => {
  const outcome = runSearch('Какая модель запустится на 12 ГБ VRAM?', { snapshot })
  assert.deepEqual(outcome.activeFilters.map(filter => filter.label), ['До 12 ГБ VRAM'])
  assert.equal(outcome.results.length, 0, 'без квантования, контекста и требований памяти подбор невозможен')
  assert.ok(outcome.notes.some(note => note.includes('Недостаточно данных')), outcome.notes.join(' // '))
  assert.ok(outcome.notes.some(note => /недостаточное условие/.test(note)))
  assert.ok(outcome.suggestions.some(suggestion => suggestion.includes('Недостаточно данных')))
  assert.ok(outcome.suggestions.some(suggestion => /калькулятор/.test(suggestion)))

  // Одна цифра VRAM не должна пропускать модели даже при указанной задаче.
  const codeVram = runSearch('код на 12 ГБ VRAM', { snapshot })
  assert.deepEqual(codeVram.activeFilters.map(filter => filter.label), ['Код и агенты', 'До 12 ГБ VRAM'])
  assert.equal(codeVram.results.length, 0)
  assert.ok(codeVram.notes.some(note => note.includes('Недостаточно данных')))
})

test('поиск: названия моделей и статьи находятся, ссылки ведут на карточки и статьи', () => {
  const articleOutcome = runSearch('форматы локальных моделей', { snapshot })
  assert.ok(articleOutcome.results.some(result => result.href === '/learn/articles/local-model-formats'))
  const modelOutcome = runSearch('GPT-6.2 Astra', { snapshot })
  assert.ok(modelOutcome.results.some(result => result.kind === 'model' && result.href === '/models?model=openai-astra'))
  const toolOutcome = runSearch('Ollama', { snapshot })
  assert.ok(toolOutcome.results.some(result => result.kind === 'tool' && result.href === '/learn/local#tool-ollama'))

  // Разговорные словоформы глаголов не должны ломать поиск по задаче.
  const codeOutcome = runSearch('писать код', { snapshot })
  const codeOutcomeInfinitive = runSearch('написать код', { snapshot })
  assert.ok(codeOutcome.results.length > 0)
  assert.equal(codeOutcome.results.length, codeOutcomeInfinitive.results.length)
})

test('поиск: естественные формулировки находят задачу, а не пустую выдачу', () => {
  const cases: [string, string, number][] = [
    ['рисовать картинки', 'Генерация изображений', 30],
    ['нарисовать картинку', 'Генерация изображений', 30],
    ['расшифровать звонок', 'Расшифровка речи', 40],
    ['обработать аудио', 'Расшифровка речи', 40],
    ['написать письмо', 'Языковые модели', 50],
    ['сделать презентацию', 'Языковые модели', 50],
  ]
  for (const [query, chip, minResults] of cases) {
    const outcome = runSearch(query, { snapshot })
    assert.ok(outcome.activeFilters.some(filter => filter.label === chip), `${query}: ${outcome.activeFilters.map(filter => filter.label).join(' | ')}`)
    assert.ok(outcome.results.length >= minResults, `${query}: результатов ${outcome.results.length}`)
    assert.equal(outcome.suggestions.length, 0, `${query}: не должно быть подсказок «снимите условие»`)
  }
})

test('поиск и каталог согласованы по задачам редакционных моделей', () => {
  const code = runSearch('написать код и агента', { snapshot })
  const editorial = code.results.filter(result => result.kind === 'model')
  assert.equal(editorial.length, models.filter(model => editorialTasksFor(model).includes('code')).length, 'поиск по коду не должен добавлять редакционные модели без задачи «код»')
  assert.equal(editorial.length, 12)
  assert.equal(editorial.some(result => /Gemini|Sonar|Alice/.test(result.title)), false, 'Gemini/Perplexity/Alice не размечены как «код»')
  const llm = runSearch('написать письмо', { snapshot })
  assert.equal(llm.results.filter(result => result.kind === 'model').length, 15)
})

test('поиск: точные названия инструментов и моделей не дают ложных условий', () => {
  const ollama = runSearch('Ollama', { snapshot })
  assert.deepEqual(ollama.activeFilters, [], 'название инструмента не должно добавлять условие «Локальный запуск»')
  assert.ok(ollama.results.some(result => result.kind === 'tool' && result.title === 'Ollama'))
  const gpt = runSearch('GPT-6.2 Astra', { snapshot })
  assert.deepEqual(gpt.activeFilters, [], 'название модели не должно добавлять условие «Языковые модели»')
  assert.ok(gpt.results.some(result => result.kind === 'model' && result.href === '/models?model=openai-astra'))
})

test('ссылки базы знаний в каталог используют актуальный параметр source (а не scope)', () => {
  const knowledge = readFileSync('src/data/knowledge.ts', 'utf8')
  assert.equal(knowledge.includes('scope='), false, 'в ссылках базы знаний не должно остаться устаревшего scope=')
  assert.ok(knowledge.includes('/models?source=online'))
  assert.ok(knowledge.includes('/models?source=editorial'))
})
