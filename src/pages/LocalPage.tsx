import { useState } from 'react'
import { ArrowRight, ArrowUpRight, Check, Copy, Database, Gauge, HardDrive, Network, ShieldCheck, TerminalSquare, Workflow } from 'lucide-react'
import { Link } from 'react-router'
import { LocalSection } from '../components/LocalSection'
import { PageIntro } from '../components/PageIntro'

const tools = [
  { name: 'LM Studio', type: 'Desktop • chat + local server', icon: HardDrive, description: 'Графический запуск совместимых локальных LLM, скачивание моделей и локальный API. Удобен для первого опыта без командной строки.', url: 'https://lmstudio.ai/docs', command: null },
  { name: 'Ollama', type: 'CLI • API • model library', icon: TerminalSquare, description: 'Быстрый запуск поддерживаемых моделей и локальный HTTP API. Проверяйте точное имя и размер модели в библиотеке перед скачиванием.', url: 'https://docs.ollama.com/', command: 'ollama run qwen3:8b' },
  { name: 'ComfyUI', type: 'Visual graph • image / video', icon: Workflow, description: 'Нодовые генеративные workflow с контролем моделей, sampler, LoRA, ControlNet и промежуточных данных.', url: 'https://docs.comfy.org/', command: null },
  { name: 'Langflow', type: 'Visual flows • RAG • agents', icon: Network, description: 'Визуальная сборка потоков из retrieval, моделей, инструментов и логики агента. Подходит для прототипа документального pipeline.', url: 'https://docs.langflow.org/', command: null },
  { name: 'Open WebUI', type: 'Self-hosted interface', icon: Database, description: 'Веб-интерфейс для локальных и внешних моделей, рабочие пространства и расширения. Разворачивайте с осмысленными правами доступа.', url: 'https://docs.openwebui.com/', command: null },
  { name: 'llama.cpp', type: 'Runtime • GGUF • inference', icon: Gauge, description: 'Низкоуровневый runtime для совместимых GGUF-моделей, CPU/GPU backend и тонкая настройка inference.', url: 'https://github.com/ggml-org/llama.cpp', command: null },
  { name: 'Unsloth', type: 'Fine-tuning • export', icon: HardDrive, description: 'Рецепты дообучения и экспорта для поддерживаемых архитектур. Проверяйте совместимость конкретной модели и целевого runtime.', url: 'https://docs.unsloth.ai/', command: null },
]

export default function LocalPage() {
  const [copied, setCopied] = useState<string | null>(null)
  const copy = async (name: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(name); window.setTimeout(() => setCopied(null), 1800) } catch { setCopied(null) }
  }
  return <>
    <PageIntro eyebrow="Локальный запуск" title="Модели на своём компьютере" description="Выберите интерфейс, проверьте лицензию и память, начните с небольшой модели. Локальный запуск контролирует инфраструктуру, но не делает небезопасные инструменты безопасными." aside={<Link className="primary-link" to="/learn/articles/local-model-formats">Сравнить GGUF и safetensors <ArrowRight size={18} /></Link>} />
    <section className="local-start section">
      <div className="home-section-heading"><p className="kicker">Первый запуск за пять проверок</p><h2>Начните с небольшой модели</h2></div>
      <ol className="local-steps"><li><span>01</span><strong>Задача</strong><p>Чат, код, документы, изображения или дообучение — разные стеки.</p></li><li><span>02</span><strong>Лицензия</strong><p>Прочитайте условия модели и датасета, а не только надпись open.</p></li><li><span>03</span><strong>Память</strong><p>Оцените веса, KV-cache и runtime reserve с запасом.</p></li><li><span>04</span><strong>Smoke test</strong><p>Проверьте загрузку, короткий ответ, скорость и отсутствие ошибок.</p></li><li><span>05</span><strong>Свой eval</strong><p>Сравните качество на 20–50 реальных задачах до масштабирования.</p></li></ol>
    </section>
    <section className="tool-directory section section-tinted">
      <div className="home-section-heading"><p className="kicker">Популярные решения</p><h2>Инструмент под каждый уровень</h2><p>Официальные ссылки ведут на документацию. Команда — только пример синтаксиса: доступность конкретного тега проверяйте в библиотеке.</p></div>
      <div className="tool-list">{tools.map(tool => <article className="tool-row" key={tool.name}><tool.icon size={24} /><div className="tool-title"><h3>{tool.name}</h3><span>{tool.type}</span></div><p>{tool.description}</p><div className="tool-actions">{tool.command && <button className="command-copy" onClick={() => copy(tool.name, tool.command!)}>{copied === tool.name ? <Check size={15} /> : <Copy size={15} />}<code>{tool.command}</code></button>}<a href={tool.url} target="_blank" rel="noreferrer" aria-label={`Документация ${tool.name}`}>Документация <ArrowUpRight size={15} /></a></div></article>)}</div>
    </section>
    <LocalSection />
    <section className="local-security"><ShieldCheck size={28} /><div><h2>Приватность заканчивается у внешнего инструмента</h2><p>Если локальный агент отправляет фрагмент в облачный API, подключает удалённый MCP или выполняет скрипт custom node, данные покидают предполагаемый периметр. Проверяйте сетевые вызовы, права и поставщиков.</p></div><Link className="text-button" to="/learn/articles/mcp-explained">Безопасность MCP <ArrowRight size={17} /></Link></section>
  </>
}
