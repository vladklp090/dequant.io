import { Database, Gauge, HardDrive, Network, TerminalSquare, Workflow, type LucideIcon } from 'lucide-react'

export interface LocalTool {
  id: string
  name: string
  type: string
  icon: LucideIcon
  description: string
  url: string
  command: string | null
}

export const localTools: LocalTool[] = [
  { id: 'lm-studio', name: 'LM Studio', type: 'Desktop • chat + local server', icon: HardDrive, description: 'Графический запуск совместимых локальных LLM, скачивание моделей и локальный API. Удобен для первого опыта без командной строки.', url: 'https://lmstudio.ai/docs', command: null },
  { id: 'ollama', name: 'Ollama', type: 'CLI • API • model library', icon: TerminalSquare, description: 'Быстрый запуск поддерживаемых моделей и локальный HTTP API. Проверяйте точное имя и размер модели в библиотеке перед скачиванием.', url: 'https://docs.ollama.com/', command: 'ollama run qwen3:8b' },
  { id: 'comfyui', name: 'ComfyUI', type: 'Visual graph • image / video', icon: Workflow, description: 'Нодовые генеративные workflow с контролем моделей, sampler, LoRA, ControlNet и промежуточных данных.', url: 'https://docs.comfy.org/', command: null },
  { id: 'langflow', name: 'Langflow', type: 'Visual flows • RAG • agents', icon: Network, description: 'Визуальная сборка потоков из retrieval, моделей, инструментов и логики агента. Подходит для прототипа документального pipeline.', url: 'https://docs.langflow.org/', command: null },
  { id: 'open-webui', name: 'Open WebUI', type: 'Self-hosted interface', icon: Database, description: 'Веб-интерфейс для локальных и внешних моделей, рабочие пространства и расширения. Разворачивайте с осмысленными правами доступа.', url: 'https://docs.openwebui.com/', command: null },
  { id: 'llama-cpp', name: 'llama.cpp', type: 'Runtime • GGUF • inference', icon: Gauge, description: 'Низкоуровневый runtime для совместимых GGUF-моделей, CPU/GPU backend и тонкая настройка inference.', url: 'https://github.com/ggml-org/llama.cpp', command: null },
  { id: 'unsloth', name: 'Unsloth', type: 'Fine-tuning • export', icon: HardDrive, description: 'Рецепты дообучения и экспорта для поддерживаемых архитектур. Проверяйте совместимость конкретной модели и целевого runtime.', url: 'https://docs.unsloth.ai/', command: null },
]
