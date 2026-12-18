const hub = 'https://huggingface.co'
export const refreshInterval = 24 * 60 * 60 * 1000

export const modelTasks = {
  llm: 'Языковые модели',
  code: 'Код и агенты',
  '3d': 'Генерация 3D',
  speech: 'Расшифровка речи',
  ocr: 'Распознавание текста (OCR)',
  image: 'Генерация изображений',
  video: 'Генерация видео',
  voice: 'Синтез речи',
  embeddings: 'Эмбеддинги и поиск',
} as const

export type ModelTask = keyof typeof modelTasks

const hubTasks = [
  ['llm', 'text-generation'], ['code', 'text-generation', 'code'],
  ['3d', 'text-to-3d'], ['3d', 'image-to-3d'], ['speech', 'automatic-speech-recognition'],
  ['ocr', 'image-to-text', 'ocr'], ['image', 'text-to-image'], ['video', 'text-to-video'],
  ['voice', 'text-to-speech'], ['embeddings', 'feature-extraction', 'sentence-transformers'],
] satisfies [ModelTask, string, string?][]

export const benchmarks = [
  { task: 'llm', dataset: 'cais/hle', name: 'Humanity’s Last Exam' },
  { task: 'code', dataset: 'SWE-bench/SWE-bench_Verified', name: 'SWE-bench Verified' },
] as const

export interface Source {
  key: string
  task: ModelTask
  url: string
  benchmark?: string
}

/** Описание источников онлайн-снимка: используется и клиентом, и seed БД. */
export const sources: Source[] = [
  ...benchmarks.map(({ task, dataset, name }) => ({
    key: dataset, task, url: `${hub}/api/datasets/${dataset}/leaderboard`, benchmark: name,
  })),
  ...hubTasks.flatMap(([task, pipeline, filter]) => ['trendingScore', 'createdAt'].map(sort => {
    const params = new URLSearchParams({ pipeline_tag: pipeline, sort, direction: '-1', limit: '12' })
    if (filter) params.set('filter', filter)
    return { key: `${task}/${pipeline}/${sort}`, task, url: `${hub}/api/models?${params}` }
  })),
]

interface BenchmarkResult {
  name: string
  dataset: string
  rank: number
  value: number
  verified: boolean
}

interface Entry {
  id: string
  task: ModelTask
  createdAt?: string
  benchmark?: BenchmarkResult
}

interface SourceSnapshot {
  updatedAt: string
  entries: Entry[]
}

export type OnlineSnapshot = Record<string, SourceSnapshot>

export function readSnapshot(value: unknown): OnlineSnapshot {
  if (!value || typeof value !== 'object') return {}
  const snapshot = value as OnlineSnapshot
  return Object.fromEntries(sources.flatMap(({ key }) => {
    const source = snapshot[key]
    return source && Number.isFinite(Date.parse(source.updatedAt)) && Array.isArray(source.entries)
      ? [[key, source]]
      : []
  }))
}

export function mergeSnapshots(current: OnlineSnapshot, incoming: OnlineSnapshot): OnlineSnapshot {
  const knownDates = new Map<string, string>()
  for (const source of [...Object.values(current), ...Object.values(incoming)]) {
    for (const entry of source.entries) {
      if (entry.createdAt && Number.isFinite(Date.parse(entry.createdAt))) knownDates.set(entry.id.toLowerCase(), entry.createdAt)
    }
  }
  const withDate = (entry: Entry): Entry => {
    if (entry.createdAt && Number.isFinite(Date.parse(entry.createdAt))) return entry
    const createdAt = knownDates.get(entry.id.toLowerCase())
    return createdAt ? { ...entry, createdAt } : entry
  }
  const merged = { ...current }
  for (const [key, next] of Object.entries(incoming)) {
    const previous = current[key]
    if (previous && Date.parse(previous.updatedAt) >= Date.parse(next.updatedAt)) continue
    // Keep discoveries when the Hub's top or newest list rotates.
    const seen = new Set(next.entries.map(entry => entry.id.toLowerCase()))
    const entries = (previous && !next.entries.some(entry => entry.benchmark)
      ? [...next.entries, ...previous.entries.filter(old => !seen.has(old.id.toLowerCase()))].slice(0, 60)
      : next.entries).map(withDate)
    merged[key] = { ...next, entries }
  }
  return merged
}

export function needsRefresh(snapshot: OnlineSnapshot) {
  return sources.some(({ key }) => !snapshot[key] || Date.now() - Date.parse(snapshot[key].updatedAt) >= refreshInterval)
}

const modelIdPattern = /^[a-z\d][\w.-]*\/[a-z\d][\w.-]*$/i

async function fetchSource(source: Source): Promise<[string, SourceSnapshot]> {
  const response = await fetch(source.url, { cache: 'no-store', signal: AbortSignal.timeout(12_000) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const rows: unknown = await response.json()
  if (!Array.isArray(rows)) throw new Error('Unexpected Hub response')
  const entries: Entry[] = []
  for (const row of rows) {
    const id = row?.modelId ?? row?.model_id ?? row?.id
    if (typeof id !== 'string' || !modelIdPattern.test(id)) continue
    if (source.benchmark) {
      if (!Number.isFinite(row.value) || !Number.isInteger(row.rank) || row.rank < 1) continue
      entries.push({ id, task: source.task, benchmark: {
        dataset: source.key, name: source.benchmark, rank: row.rank, value: row.value, verified: row.verified === true,
      } })
    } else {
      const createdAt = typeof row?.createdAt === 'string' && Number.isFinite(Date.parse(row.createdAt)) ? row.createdAt : undefined
      entries.push({ id, task: source.task, ...(createdAt ? { createdAt } : {}) })
    }
  }
  if (!entries.length) throw new Error('Hub returned no model entries')
  return [source.key, { updatedAt: new Date().toISOString(), entries: entries.slice(0, 60) }]
}

async function fetchModelCreatedAt(id: string): Promise<string | undefined> {
  try {
    const response = await fetch(`${hub}/api/models/${id}?expand[]=createdAt`, {
      cache: 'no-store', signal: AbortSignal.timeout(8_000),
    })
    if (!response.ok) return undefined
    const data: unknown = await response.json()
    const createdAt = (data as { createdAt?: unknown })?.createdAt
    return typeof createdAt === 'string' && Number.isFinite(Date.parse(createdAt)) ? createdAt : undefined
  } catch {
    return undefined
  }
}

export async function enrichModelDates(snapshot: OnlineSnapshot): Promise<OnlineSnapshot> {
  const missing = new Set<string>()
  for (const source of Object.values(snapshot)) {
    for (const entry of source.entries) {
      if (!entry.createdAt || !Number.isFinite(Date.parse(entry.createdAt))) missing.add(entry.id)
    }
  }
  if (!missing.size) return snapshot
  const dates = new Map<string, string>()
  const ids = [...missing]
  for (let offset = 0; offset < ids.length; offset += 8) {
    const batch = ids.slice(offset, offset + 8)
    const results = await Promise.all(batch.map(async id => [id, await fetchModelCreatedAt(id)] as const))
    for (const [id, createdAt] of results) if (createdAt) dates.set(id.toLowerCase(), createdAt)
  }
  if (!dates.size) return snapshot
  return Object.fromEntries(Object.entries(snapshot).map(([key, source]) => [key, {
    ...source,
    entries: source.entries.map(entry => {
      if (entry.createdAt && Number.isFinite(Date.parse(entry.createdAt))) return entry
      const createdAt = dates.get(entry.id.toLowerCase())
      return createdAt ? { ...entry, createdAt } : entry
    }),
  }]))
}

export async function refreshOnlineModels(previous: OnlineSnapshot, force = false) {
  const pending = sources.filter(({ key }) => force || !previous[key] || Date.now() - Date.parse(previous[key].updatedAt) >= refreshInterval)
  const incoming: OnlineSnapshot = {}
  const failures: string[] = []
  for (let offset = 0; offset < pending.length; offset += 6) {
    const batch = pending.slice(offset, offset + 6)
    const results = await Promise.allSettled(batch.map(fetchSource))
    for (const [index, result] of results.entries()) {
      if (result.status === 'fulfilled') incoming[result.value[0]] = result.value[1]
      else failures.push(batch[index].key)
    }
  }
  const merged = mergeSnapshots(previous, incoming)
  return { snapshot: await enrichModelDates(merged), failures, updated: Object.keys(incoming).length }
}

export interface OnlineModel {
  id: string
  tasks: ModelTask[]
  results: BenchmarkResult[]
  createdAt?: string
}

export function listOnlineModels(snapshot: OnlineSnapshot): OnlineModel[] {
  const models = new Map<string, OnlineModel>()
  for (const entry of Object.values(snapshot).flatMap(source => source.entries)) {
    const key = entry.id.toLowerCase()
    const model = models.get(key) ?? { id: entry.id, tasks: [], results: [] }
    if (!model.createdAt && entry.createdAt && Number.isFinite(Date.parse(entry.createdAt))) model.createdAt = entry.createdAt
    if (!model.tasks.includes(entry.task)) model.tasks.push(entry.task)
    if (entry.benchmark) {
      const current = model.results.findIndex(result => result.dataset === entry.benchmark?.dataset)
      if (current === -1) model.results.push(entry.benchmark)
      else if (model.results[current].rank > entry.benchmark.rank) model.results[current] = entry.benchmark
    }
    models.set(key, model)
  }
  return [...models.values()]
}
