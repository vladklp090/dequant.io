import type { AIModel } from './models.ts'
import type { ModelTask } from './onlineModels.ts'

/**
 * Редакционная рубрикация уже описанных в каталоге моделей.
 * Задачи отражают только явные сведения из карточки (код, агенты, Codex, Claude Code и т. п.).
 * Единый источник для каталога и поиска: поиск не должен выдавать редакционную
 * модель по задаче, которой ей не назначили в каталоге.
 */
export const editorialTaskMap: Record<string, ModelTask[]> = {
  'openai-astra': ['llm', 'code'],
  'google-neon': ['llm'],
  'anthropic-fable': ['llm', 'code'],
  'xai-grok': ['llm', 'code', 'image', 'video'],
  'kimi-k31': ['llm', 'code'],
  'deepseek-v41': ['llm', 'code'],
  'qwen4-max': ['llm', 'code'],
  'mistral-large4': ['llm', 'code'],
  'glm-54': ['llm', 'code'],
  'perplexity-sonar': ['llm'],
  'yandex-alice': ['llm', 'image'],
  'sber-gigachat4': ['llm', 'code'],
  'bytedance-seed21': ['llm', 'code'],
  'meta-wonder': ['llm', 'code'],
  'minimax-m4': ['llm', 'code'],
}

export function editorialTasksFor(model: Pick<AIModel, 'id'>): ModelTask[] {
  const known = editorialTaskMap[model.id]
  if (known) return known
  return ['llm']
}
