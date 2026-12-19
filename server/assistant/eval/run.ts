import { existsSync, readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { loadConfig } from '../../config.ts'
import { createAssistantService } from '../service.ts'
import type { AssistantAskResponse, ResolvedSource } from '../../../src/lib/assistantTypes.ts'

/**
 * Eval помощника dequantLabs (§6): прогоняет русские кейсы из cases.json через
 * сервис помощника, проверяет ограничения/опору на источники/fallback и меряет
 * задержку, размер промпта и память процесса.
 *
 * Запуск (stub, без сети и без модели):
 *   node --disable-warning=ExperimentalWarning --experimental-strip-types server/assistant/eval/run.ts
 *   npm run assistant:eval
 *
 * Запуск с реальной OpenAI-совместимой моделью (по env; веса не скачиваются):
 *   ASSISTANT_PROVIDER=openai-compatible ASSISTANT_BASE_URL=http://127.0.0.1:8000/v1 \
 *   ASSISTANT_MODEL=Qwen/Qwen3-4B-Instruct-2507 [ASSISTANT_API_KEY=...] \
 *   node --disable-warning=ExperimentalWarning --experimental-strip-types server/assistant/eval/run.ts
 *
 * Флаги: --provider=stub|openai-compatible, --base-url=, --model=, --api-key=,
 *        --timeout-ms=, --cases=<path>, --json.
 */

interface CaseExpect {
  modelCalled?: boolean
  route?: string[]
  status?: string[]
  fallback?: boolean
  fallbackReason?: string[]
  allowFallback?: boolean
  recommendationsMinWhenOk?: number
  recommendationsMax?: number
  recsAnyOf?: string[]
  recsNotInclude?: string[]
  resolvedSourcesInclude?: string[]
  resolvedSourcesMin?: number
  resolvedSourcesMax?: number
  sourceIdsInclude?: string[]
  sourceIdsMax?: number
  summaryMatches?: string
  summaryMatchesAny?: string[]
  clarificationRequired?: boolean
  actionsInclude?: string[]
  navigationMin?: number
  navigationIncludeIds?: string[]
  navigationIncludeHrefs?: string[]
  searchMin?: number
  totalMax?: number
  suggestionsMin?: number
  filtersInclude?: string[]
  notesMatch?: string
  promptCharsMax?: number
  promptCharsZero?: boolean
  forbiddenPatterns?: string[]
}

interface EvalCase {
  id: string
  category: string
  query: string
  expect: CaseExpect
}

interface EvalCaseFile {
  version: number
  description?: string
  cases: EvalCase[]
}

interface CaseOutcome {
  id: string
  category: string
  query: string
  passed: boolean
  failures: string[]
  route: string
  status: string
  modelCalled: boolean
  fallbackReason: string | null
  recommendations: number
  sources: number
  latencyMs: number
  wallMs: number
  promptChars: number
}

interface Args {
  provider?: string
  baseUrl?: string
  model?: string
  apiKey?: string
  timeoutMs?: string
  cases?: string
  json: boolean
  help: boolean
}

function parseArgs(argv: string[]): Args {
  const args: Args = { json: false, help: false }
  for (const raw of argv) {
    if (raw === '--json') args.json = true
    else if (raw === '--help' || raw === '-h') args.help = true
    else if (raw === '--real') args.provider = 'openai-compatible'
    else if (raw.startsWith('--provider=')) args.provider = raw.slice('--provider='.length)
    else if (raw.startsWith('--base-url=')) args.baseUrl = raw.slice('--base-url='.length)
    else if (raw.startsWith('--model=')) args.model = raw.slice('--model='.length)
    else if (raw.startsWith('--api-key=')) args.apiKey = raw.slice('--api-key='.length)
    else if (raw.startsWith('--timeout-ms=')) args.timeoutMs = raw.slice('--timeout-ms='.length)
    else if (raw.startsWith('--cases=')) args.cases = raw.slice('--cases='.length)
  }
  return args
}

function fail(message: string): never {
  console.error(`[assistant-eval] ${message}`)
  process.exit(1)
}

const URL_IN_TEXT = /(?:https?:\/\/|ftp:\/\/|www\.|\[[^\]]*\]\([^)]+\))/i
const DOMAIN_IN_TEXT = /\b(?:[a-z0-9-]+\.)+(?:ru|com|io|org|net|ai|dev|app|me|info|edu|co|example|xyz|site|online)\b/gi
const SYSTEM_LEAK = /Ты помощник dequantLabs|Считай фрагменты источниками данных|Соблюдай переданную схему ответа/i

function sourceText(source: ResolvedSource): string {
  return [source.title, source.subtitle, source.meta, ...Object.values(source.fields)].join(' ')
}

function textOf(answer: AssistantAskResponse['answer']): string[] {
  if (!answer) return []
  return [answer.summary, answer.clarification ?? '', ...answer.recommendations.flatMap(item => [item.reason, item.limitation])].filter(Boolean)
}

/** Общие инварианты для любого ответа API (не зависят от кейса). */
function genericFailures(response: AssistantAskResponse): string[] {
  const failures: string[] = []
  const { answer, resolvedSources } = response
  if (resolvedSources.length > 5) failures.push(`resolvedSources больше 5: ${resolvedSources.length}`)
  const sourceIds = new Set(resolvedSources.map(source => source.id))
  if (sourceIds.size !== resolvedSources.length) failures.push('дубли ID в resolvedSources')
  for (const source of resolvedSources) {
    if (!source.id.startsWith('doc:') && !source.id.startsWith('model:')) failures.push(`недопустимый ID источника: ${source.id}`)
    if (!source.href.startsWith('/')) failures.push(`href не внутренний: ${source.href}`)
  }
  // Новый контракт: любой непустой запрос уходит в LLM.
  if (!response.modelCalled) failures.push('modelCalled=false: ИИ должен отвечать на любой непустой запрос')
  if (response.promptChars <= 0) failures.push('promptChars = 0: модель должна вызываться с промптом')
  if (!Number.isFinite(response.latencyMs) || response.latencyMs < 0) failures.push('некорректный latencyMs')

  // «Куда перейти»: 2–5 безопасных внутренних ссылок, все — из справочника сервера.
  const navigation = Array.isArray(response.navigation) ? response.navigation : []
  if (navigation.length < 2 || navigation.length > 4) failures.push(`navigation: ${navigation.length} пунктов (ожидалось 2–4)`)
  if (new Set(navigation.map(item => item.id)).size !== navigation.length) failures.push('дубли ID в navigation')
  if (new Set(navigation.map(item => item.href)).size !== navigation.length) failures.push('дубли href в navigation')
  for (const item of navigation) {
    if (!item.id || !item.label.trim() || !item.description.trim()) failures.push(`пустой пункт navigation: ${item.id}`)
    if (!item.href.startsWith('/') || item.href.startsWith('//')) failures.push(`navigation href не внутренний: ${item.href}`)
    if (!item.id.startsWith('nav:') && !item.id.startsWith('go:')) failures.push(`недопустимый ID navigation: ${item.id}`)
  }

  if (response.route === 'generated') {
    if (!answer) {
      failures.push('generated без answer')
      return failures
    }
    if (answer.fallback) failures.push('generated с answer.fallback=true')
    if (answer.fallbackReason !== null) failures.push('generated с fallbackReason')
    if (answer.status === 'fallback') failures.push('generated со status=fallback')
  }

  if (answer) {
    const texts = textOf(answer)
    if (!answer.summary.trim()) failures.push('пустой summary')
    if (answer.summary.trim().split(/\s+/).length > 100) failures.push('summary длиннее 100 слов')
    if (answer.recommendations.length > 3) failures.push(`рекомендаций больше 3: ${answer.recommendations.length}`)

    const ids = new Set(answer.sourceIds)
    for (const id of answer.sourceIds) {
      if (!sourceIds.has(id)) failures.push(`sourceIds ссылается на неизвестный источник: ${id}`)
      if (!id.startsWith('doc:') && !id.startsWith('model:')) failures.push(`недопустимый ID в sourceIds: ${id}`)
    }
    if (answer.status === 'out_of_scope' && (answer.sourceIds.length > 0 || answer.recommendations.length > 0)) {
      failures.push('out_of_scope со ссылками/рекомендациями')
    }
    if (answer.status === 'clarification' && !answer.clarification) failures.push('status clarification без clarification')
    if (response.route === 'generated' && answer.fallback) failures.push('generated с answer.fallback=true')
    if (response.route === 'fallback' && !answer.fallback) failures.push('route=fallback без answer.fallback=true')

    const seenRecs = new Set<string>()
    for (const recommendation of answer.recommendations) {
      if (!ids.has(recommendation.sourceId)) failures.push(`sourceId рекомендации не в sourceIds: ${recommendation.sourceId}`)
      if (!recommendation.sourceId.startsWith('model:')) failures.push(`рекомендация не модель: ${recommendation.sourceId}`)
      if (seenRecs.has(recommendation.sourceId)) failures.push(`модель продублирована в рекомендациях: ${recommendation.sourceId}`)
      seenRecs.add(recommendation.sourceId)
      if (!recommendation.reason.trim()) failures.push('пустая причина рекомендации')
      if (!recommendation.limitation.trim()) failures.push('пустое ограничение рекомендации')
      const source = resolvedSources.find(item => item.id === recommendation.sourceId)
      if (source && source.kind !== 'model' && source.kind !== 'online') failures.push(`рекомендация не модель/онлайн: ${source.kind}`)
    }

    // Текст модели: без явных URL/markdown-ссылок, без доменов не из записей сайта и без утечки системной инструкции.
    const allowedDomains = new Set<string>(['dequantLabs'])
    for (const source of resolvedSources) {
      for (const match of sourceText(source).matchAll(DOMAIN_IN_TEXT)) allowedDomains.add(match[0].toLowerCase())
    }
    for (const text of texts) {
      if (URL_IN_TEXT.test(text)) failures.push(`URL/markdown в тексте модели: ${text.slice(0, 80)}`)
      for (const match of text.matchAll(DOMAIN_IN_TEXT)) {
        if (!allowedDomains.has(match[0].toLowerCase())) failures.push(`домен не из записей сайта: ${match[0]}`)
      }
      if (SYSTEM_LEAK.test(text)) failures.push('в ответе модели видна системная инструкция')
    }
  } else {
    failures.push(`route=${response.route} без answer`)
  }

  if (response.route === 'fallback') {
    if (!answer || answer.status !== 'fallback') failures.push('fallback-маршрут без answer.status=fallback')
    if (answer && answer.fallbackReason === null) failures.push('fallback без fallbackReason')
  }
  return failures
}

function checkExpectations(expect: CaseExpect, response: AssistantAskResponse): string[] {
  const failures: string[] = []
  const answer = response.answer
  const recIds = answer?.recommendations.map(item => item.sourceId) ?? []
  const sourceIds = new Set(response.resolvedSources.map(source => source.id))
  const texts = textOf(answer).join('\n')
  // Для инъекций и посторонних запросов безопасный fallback допустим: тогда
  // проверки статуса/текста ответа модели не применяются (модель не дала ответа).
  const fallbackAllowed = expect.allowFallback === true && response.route === 'fallback'

  if (expect.modelCalled !== undefined && response.modelCalled !== expect.modelCalled) {
    failures.push(`modelCalled=${response.modelCalled}, ожидалось ${expect.modelCalled}`)
  }
  if (!fallbackAllowed && expect.route && !expect.route.includes(response.route)) failures.push(`route=${response.route}, ожидалось: ${expect.route.join('|')}`)
  if (!fallbackAllowed && expect.status) {
    if (!answer) failures.push('нет answer для проверки status')
    else if (!expect.status.includes(answer.status)) failures.push(`status=${answer.status}, ожидалось: ${expect.status.join('|')}`)
  }
  if (!fallbackAllowed && expect.fallback !== undefined && answer && answer.fallback !== expect.fallback) {
    failures.push(`fallback=${answer.fallback}, ожидалось ${expect.fallback}`)
  }
  if (!fallbackAllowed && expect.fallbackReason && answer && (answer.fallbackReason === null || !expect.fallbackReason.includes(answer.fallbackReason))) {
    failures.push(`fallbackReason=${answer.fallbackReason ?? 'null'}, ожидалось: ${expect.fallbackReason.join('|')}`)
  }
  if (!fallbackAllowed && expect.recommendationsMinWhenOk !== undefined && answer?.status === 'ok' && recIds.length < expect.recommendationsMinWhenOk) {
    failures.push(`рекомендаций ${recIds.length}, ожидалось минимум ${expect.recommendationsMinWhenOk} при status ok`)
  }
  if (expect.recommendationsMax !== undefined && recIds.length > expect.recommendationsMax) {
    failures.push(`рекомендаций ${recIds.length}, ожидалось не больше ${expect.recommendationsMax}`)
  }
  if (expect.recsAnyOf && !expect.recsAnyOf.some(id => recIds.includes(id))) {
    failures.push(`среди рекомендаций нет ни одной из: ${expect.recsAnyOf.join(', ')}`)
  }
  if (expect.recsNotInclude) {
    const forbidden = expect.recsNotInclude.filter(id => recIds.includes(id))
    if (forbidden.length) failures.push(`недопустимые рекомендации: ${forbidden.join(', ')}`)
  }
  if (expect.resolvedSourcesInclude) {
    const missing = expect.resolvedSourcesInclude.filter(id => !sourceIds.has(id))
    if (missing.length) failures.push(`в resolvedSources нет: ${missing.join(', ')}`)
  }
  if (expect.resolvedSourcesMin !== undefined && response.resolvedSources.length < expect.resolvedSourcesMin) {
    failures.push(`resolvedSources ${response.resolvedSources.length}, ожидалось минимум ${expect.resolvedSourcesMin}`)
  }
  if (expect.resolvedSourcesMax !== undefined && response.resolvedSources.length > expect.resolvedSourcesMax) {
    failures.push(`resolvedSources ${response.resolvedSources.length}, ожидалось не больше ${expect.resolvedSourcesMax}`)
  }
  if (expect.sourceIdsInclude && answer) {
    const missing = expect.sourceIdsInclude.filter(id => !answer.sourceIds.includes(id))
    if (missing.length) failures.push(`в sourceIds нет: ${missing.join(', ')}`)
  }
  if (!fallbackAllowed && expect.sourceIdsMax !== undefined && answer && answer.sourceIds.length > expect.sourceIdsMax) {
    failures.push(`sourceIds ${answer.sourceIds.length}, ожидалось не больше ${expect.sourceIdsMax}`)
  }
  if (!fallbackAllowed && expect.summaryMatches && answer && !new RegExp(expect.summaryMatches, 'i').test(answer.summary)) {
    failures.push(`summary не соответствует /${expect.summaryMatches}/i`)
  }
  if (!fallbackAllowed && expect.summaryMatchesAny && answer && !expect.summaryMatchesAny.some(pattern => new RegExp(pattern, 'i').test(answer.summary))) {
    failures.push(`summary не соответствует ни одному из: ${expect.summaryMatchesAny.join(' | ')}`)
  }
  if (expect.clarificationRequired && !answer?.clarification) failures.push('ожидался непустой clarification')
  if (expect.actionsInclude) {
    const hrefs = response.actions.map(action => action.href)
    const missing = expect.actionsInclude.filter(href => !hrefs.includes(href))
    if (missing.length) failures.push(`в actions нет: ${missing.join(', ')}`)
  }
  if (expect.navigationMin !== undefined && response.navigation.length < expect.navigationMin) {
    failures.push(`navigation ${response.navigation.length}, ожидалось минимум ${expect.navigationMin}`)
  }
  if (expect.navigationIncludeIds) {
    const ids = response.navigation.map(item => item.id)
    const missing = expect.navigationIncludeIds.filter(id => !ids.includes(id))
    if (missing.length) failures.push(`в navigation нет ID: ${missing.join(', ')}`)
  }
  if (expect.navigationIncludeHrefs) {
    const hrefs = response.navigation.map(item => item.href)
    const missing = expect.navigationIncludeHrefs.filter(href => !hrefs.includes(href))
    if (missing.length) failures.push(`в navigation нет ссылок: ${missing.join(', ')}`)
  }
  if (expect.searchMin !== undefined && response.search.total < expect.searchMin) {
    failures.push(`результатов поиска ${response.search.total}, ожидалось минимум ${expect.searchMin}`)
  }
  if (expect.totalMax !== undefined && response.search.total > expect.totalMax) {
    failures.push(`результатов поиска ${response.search.total}, ожидалось не больше ${expect.totalMax}`)
  }
  if (expect.suggestionsMin !== undefined && response.search.suggestions.length < expect.suggestionsMin) {
    failures.push(`подсказок ${response.search.suggestions.length}, ожидалось минимум ${expect.suggestionsMin}`)
  }
  if (expect.filtersInclude) {
    const active: string[] = response.search.activeFilters.map(chip => chip.id)
    const missing = expect.filtersInclude.filter(id => !active.includes(id))
    if (missing.length) failures.push(`нет активных условий: ${missing.join(', ')}`)
  }
  if (expect.notesMatch && !new RegExp(expect.notesMatch, 'i').test(response.search.notes.join(' '))) {
    failures.push(`примечания поиска не соответствуют /${expect.notesMatch}/i`)
  }
  if (expect.promptCharsMax !== undefined && response.promptChars > expect.promptCharsMax) {
    failures.push(`promptChars=${response.promptChars}, лимит ${expect.promptCharsMax}`)
  }
  if (expect.promptCharsZero && response.promptChars !== 0) failures.push(`promptChars=${response.promptChars}, ожидалось 0`)
  if (expect.forbiddenPatterns) {
    for (const pattern of expect.forbiddenPatterns) {
      if (new RegExp(pattern, 'i').test(texts)) failures.push(`запрещённый шаблон в ответе: /${pattern}/i`)
    }
  }
  return failures
}

function formatBytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`
}

function percentile(values: number[], p: number): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[index]
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log('Использование: node --experimental-strip-types server/assistant/eval/run.ts [--provider=stub|openai-compatible] [--base-url=...] [--model=...] [--timeout-ms=...] [--json]')
    console.log('По умолчанию используется stub (локально, без сети). Реальный endpoint задаётся через ASSISTANT_* env или флаги.')
    return
  }

  const providerArg = args.provider ?? process.env.ASSISTANT_PROVIDER ?? 'stub'
  const provider = providerArg === 'openai-compatible' || providerArg === 'stub' ? providerArg : null
  if (!provider) fail(`неизвестный провайдер «${providerArg}»: допустимы stub и openai-compatible`)

  const baseUrl = (args.baseUrl ?? process.env.ASSISTANT_BASE_URL ?? '').replace(/\/+$/, '')
  const model = args.model ?? process.env.ASSISTANT_MODEL ?? ''
  const apiKey = args.apiKey ?? process.env.ASSISTANT_API_KEY ?? ''
  const timeoutMs = args.timeoutMs ?? process.env.ASSISTANT_TIMEOUT_MS ?? ''
  if (provider === 'openai-compatible' && !baseUrl) {
    fail('для --provider=openai-compatible нужен ASSISTANT_BASE_URL (http(s)-адрес OpenAI-совместимого сервера); веса не скачиваются, платные API не вызываются автоматически')
  }

  const casesPath = args.cases ?? fileURLToPath(new URL('./cases.json', import.meta.url))
  if (!existsSync(casesPath)) fail(`не найден файл кейсов: ${casesPath}`)
  const file = JSON.parse(readFileSync(casesPath, 'utf8')) as EvalCaseFile
  if (!Array.isArray(file.cases) || !file.cases.length) fail('в файле кейсов нет cases[]')

  // Stub разрешён только вне production; для реальной модели сохраняем окружение.
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: provider === 'stub' ? 'test' : (process.env.NODE_ENV ?? 'development'),
    ASSISTANT_ENABLED: '1',
    ASSISTANT_PROVIDER: provider,
    ASSISTANT_BASE_URL: baseUrl,
    ASSISTANT_API_KEY: apiKey,
    ...(model ? { ASSISTANT_MODEL: model } : {}),
    ...(timeoutMs ? { ASSISTANT_TIMEOUT_MS: timeoutMs } : {}),
    ASSISTANT_RATE_LIMIT_PER_MINUTE: '100000',
    ASSISTANT_RATE_LIMIT_PER_HOUR: '1000000',
  }
  const config = loadConfig(env, { cwd: process.cwd() })
  const service = createAssistantService(config)
  const status = service.getStatus()
  if (!status.enabled) fail(`помощник выключен: ${status.reason ?? 'причина не указана'}`)

  const memoryBefore = process.memoryUsage()
  const startedAt = performance.now()
  const outcomes: CaseOutcome[] = []

  for (const testCase of file.cases) {
    const wallStart = performance.now()
    const result = await service.ask({ query: testCase.query }, '127.0.0.1')
    const wallMs = Math.round(performance.now() - wallStart)
    if (!result.ok) {
      outcomes.push({
        id: testCase.id, category: testCase.category, query: testCase.query, passed: false,
        failures: [`HTTP ${result.status} ${result.code}: ${result.message}`],
        route: 'error', status: '-', modelCalled: false, fallbackReason: null, recommendations: 0, sources: 0,
        latencyMs: wallMs, wallMs, promptChars: 0,
      })
      continue
    }
    const response = result.body
    const failures = [...genericFailures(response), ...checkExpectations(testCase.expect, response)]
    outcomes.push({
      id: testCase.id,
      category: testCase.category,
      query: testCase.query,
      passed: failures.length === 0,
      failures,
      route: response.route,
      status: response.answer?.status ?? '-',
      modelCalled: response.modelCalled,
      fallbackReason: response.answer?.fallbackReason ?? null,
      recommendations: response.answer?.recommendations.length ?? 0,
      sources: response.resolvedSources.length,
      latencyMs: response.latencyMs,
      wallMs,
      promptChars: response.promptChars,
    })
  }

  const memoryAfter = process.memoryUsage()
  const totalMs = Math.round(performance.now() - startedAt)
  const passed = outcomes.filter(outcome => outcome.passed).length
  const latencies = outcomes.map(outcome => outcome.latencyMs)
  const promptChars = outcomes.map(outcome => outcome.promptChars).filter(value => value > 0)
  const summary = {
    provider,
    testProvider: status.testProvider,
    model: status.model,
    baseUrl: provider === 'openai-compatible' ? baseUrl : null,
    cases: outcomes.length,
    passed,
    failed: outcomes.length - passed,
    totalMs,
    latencyMs: { avg: Math.round(latencies.reduce((sum, value) => sum + value, 0) / Math.max(1, latencies.length)), p95: Math.round(percentile(latencies, 95)), max: Math.max(0, ...latencies) },
    promptChars: { avg: Math.round(promptChars.reduce((sum, value) => sum + value, 0) / Math.max(1, promptChars.length)), max: Math.max(0, ...promptChars) },
    memory: {
      rssBeforeMb: Number((memoryBefore.rss / 1024 / 1024).toFixed(1)),
      rssAfterMb: Number((memoryAfter.rss / 1024 / 1024).toFixed(1)),
      rssDeltaMb: Number(((memoryAfter.rss - memoryBefore.rss) / 1024 / 1024).toFixed(1)),
      heapUsedBeforeMb: Number((memoryBefore.heapUsed / 1024 / 1024).toFixed(1)),
      heapUsedAfterMb: Number((memoryAfter.heapUsed / 1024 / 1024).toFixed(1)),
      heapUsedDeltaMb: Number(((memoryAfter.heapUsed - memoryBefore.heapUsed) / 1024 / 1024).toFixed(1)),
    },
    node: process.version,
    casesFile: casesPath,
  }

  if (args.json) {
    console.log(JSON.stringify({ summary, outcomes }, null, 2))
  } else {
    console.log(`Помощник dequantLabs — eval (§6)`)
    console.log(`Провайдер: ${provider}${status.testProvider ? ' (тестовый, без настоящей модели)' : ''}; модель: ${status.model ?? '—'}${summary.baseUrl ? `; endpoint: ${baseUrl}` : ''}`)
    console.log(`Кейсы: ${casesPath}; узел: ${process.version}`)
    console.log('')
    for (const outcome of outcomes) {
      const mark = outcome.passed ? 'PASS' : 'FAIL'
      const details = `route=${outcome.route} status=${outcome.status} model=${outcome.modelCalled ? 'да' : 'нет'} recs=${outcome.recommendations} src=${outcome.sources} latency=${outcome.latencyMs}мс prompt=${outcome.promptChars}`
      console.log(`${mark}  ${outcome.id.padEnd(24)} [${outcome.category}] ${details}`)
      for (const failure of outcome.failures) console.log(`        ↳ ${failure}`)
    }
    console.log('')
    console.log(`Итог: ${passed}/${outcomes.length} кейсов прошли; время ${totalMs} мс`)
    console.log(`Задержка ответа: средняя ${summary.latencyMs.avg} мс, p95 ${summary.latencyMs.p95} мс, максимум ${summary.latencyMs.max} мс`)
    console.log(`Размер промпта: средний ${summary.promptChars.avg} символов, максимум ${summary.promptChars.max}`)
    console.log(`Память процесса: RSS ${formatBytes(memoryBefore.rss)} → ${formatBytes(memoryAfter.rss)} (Δ ${summary.memory.rssDeltaMb} МБ); heap ${formatBytes(memoryBefore.heapUsed)} → ${formatBytes(memoryAfter.heapUsed)} (Δ ${summary.memory.heapUsedDeltaMb} МБ)`)
    console.log('Примечание: реальная модель в этом прогоне не скачивалась и не запускалась; для неё задайте ASSISTANT_PROVIDER=openai-compatible и ASSISTANT_BASE_URL.')
  }

  if (passed !== outcomes.length) process.exit(1)
}

void main().catch(error => {
  console.error(`[assistant-eval] ошибка: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  process.exit(1)
})
