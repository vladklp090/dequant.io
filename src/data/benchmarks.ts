/* Реестр бенчмарков и вычисление индекса по внешним замерам.

  Принцип: каталог не выдумывает оценки, а привязывает публичные замеры
  (Hugging Face Hub leaderboards, Artificial Analysis, Arena WebDev) к
  моделям и нормализует их в 0..1 по границам, которые видны в данных.
  Отсутствующий замер остаётся отсутствующим — вместо него считается
  coverage, а не подставленный ноль.

  Источники реальных значений:
  - https://huggingface.co/api/datasets/SWE-bench/SWE-bench_Verified/leaderboard
  - https://huggingface.co/api/datasets/cais/hle/leaderboard
  - https://artificialanalysis.ai/leaderboards/models
  - https://www.benchleader.com/benchmarks/lmarena_webdev
*/
export type MetricKey = 'swe' | 'hle' | 'aa' | 'webdev' | 'context' | 'value' | 'openness'

export interface MetricMeta {
  key: MetricKey
  label: string
  short: string
  unit: string
  direction: 'higher' | 'lower'
  scale: 'linear' | 'log'
  floor: number
  ceiling: number
  sourceLabel: string
  sourceUrl: string
  description: string
}

export const metrics: Record<MetricKey, MetricMeta> = {
  swe: {
    key: 'swe', label: 'SWE-bench Verified', short: 'SWE', unit: '% решённых задач', direction: 'higher', scale: 'linear',
    floor: 60, ceiling: 90, sourceLabel: 'Hugging Face Hub leaderboard', sourceUrl: 'https://huggingface.co/datasets/SWE-bench/SWE-bench_Verified',
    description: 'Решение реальных issue в репозиториях. Главный агентский замер для кода.',
  },
  hle: {
    key: 'hle', label: 'Humanity’s Last Exam', short: 'HLE', unit: '% ответов', direction: 'higher', scale: 'linear',
    floor: 20, ceiling: 70, sourceLabel: 'CAIS HLE leaderboard', sourceUrl: 'https://huggingface.co/datasets/cais/hle',
    description: 'Трудные вопросы уровня PhD. Сравнивать только внутри одного harness: с инструментами и без.',
  },
  aa: {
    key: 'aa', label: 'Artificial Analysis Intelligence Index', short: 'AA', unit: 'индекс', direction: 'higher', scale: 'linear',
    floor: 45, ceiling: 70, sourceLabel: 'Artificial Analysis', sourceUrl: 'https://artificialanalysis.ai/leaderboards/models',
    description: 'Взвешенная сводка нескольких тестов. Это индекс, а не вероятность успеха.',
  },
  webdev: {
    key: 'webdev', label: 'Arena WebDev Elo', short: 'WebDev', unit: 'Elo', direction: 'higher', scale: 'linear',
    floor: 1600, ceiling: 1850, sourceLabel: 'LMArena WebDev', sourceUrl: 'https://www.benchleader.com/benchmarks/lmarena_webdev',
    description: 'Человеческие предпочтения в коротких веб-задачах. Не тест большого репозитория.',
  },
  context: {
    key: 'context', label: 'Контекст', short: 'Context', unit: 'токенов', direction: 'higher', scale: 'log',
    floor: 128_000, ceiling: 2_000_000, sourceLabel: 'Спецификации моделей', sourceUrl: 'https://huggingface.co/docs/transformers/main/modeldoc/glossary',
    description: 'Длина промпта, которая реально поддерживается. Значение зависит от продукта и тарифа.',
  },
  value: {
    key: 'value', label: 'Стоимость API', short: 'Цена', unit: '$/1M токенов', direction: 'lower', scale: 'log',
    floor: 0.1, ceiling: 60, sourceLabel: 'Прайсы провайдеров', sourceUrl: 'https://openai.com/api/pricing/',
    description: 'Смешанная цена входных и выходных токенов. Подписка не оплачивает API.',
  },
  openness: {
    key: 'openness', label: 'Открытость весов', short: 'Open', unit: 'уровень 0–4', direction: 'higher', scale: 'linear',
    floor: 0, ceiling: 4, sourceLabel: 'Hugging Face Hub и лицензии', sourceUrl: 'https://huggingface.co/models',
    description: 'Сколько реально скачиваемых весов и какая лицензия, а не обещание вендора.',
  },
}

export type Harness = 'tools' | 'no-tools' | 'report'

export interface BenchmarkEntry {
  metric: MetricKey
  value: number
  variant?: Harness
  rank?: number
  verified: boolean
  repo?: string
  url: string
  checkedAt: string
  note?: string
}

/** Repo-адреса, по которым каталожная модель может быть найдена в HF Hub. */
export const catalogBenchmarkIds: Record<string, string[]> = {
  'openai-astra': ['openai/gpt-6-2-astra'],
  'google-neon': ['google/gemini-4-neon'],
  'anthropic-fable': ['anthropic/claude-fable-5-2'],
  'xai-grok': ['xai/grok-4-7'],
  'kimi-k31': ['moonshotai/Kimi-K3.1-Pro', 'moonshotai/Kimi-K3'],
  'deepseek-v41': ['deepseek-ai/DeepSeek-V4.1-Flash', 'deepseek-ai/DeepSeek-V4-Flash', 'deepseek-ai/DeepSeek-V4-Pro'],
  'qwen4-max': ['Qwen/Qwen3.5-397B-A17B', 'Qwen/Qwen3.6-27B', 'Qwen/Qwen3.5-27B'],
  'mistral-large4': ['mistralai/Mistral-Medium-3.5-128B'],
  'glm-54': ['zai-org/GLM-5.3', 'zai-org/GLM-5.2', 'zai-org/GLM-5'],
  'perplexity-sonar': ['perplexity-ai/sonar'],
  'yandex-alice': ['yandex/Alice-AI-Foundation-80B-A3B'],
  'sber-gigachat4': ['sber/gigachat-4'],
  'bytedance-seed21': ['ByteDance/Seed2.1'],
  'meta-wonder': ['meta-models/Muse-Spark-Open-816B-A42B', 'meta-models/Muse-Glimmer-30B'],
  'minimax-m4': ['MiniMaxAI/MiniMax-M3', 'MiniMaxAI/MiniMax-M3.1-Flash'],
}
