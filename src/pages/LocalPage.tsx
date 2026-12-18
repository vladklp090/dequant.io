import { useState } from 'react'
import { ArrowRight, ArrowUpRight, Check, Copy, Gauge, ShieldCheck } from 'lucide-react'
import { Link } from 'react-router'
import { KnowledgeHub } from '../components/KnowledgeHub'
import { LocalSection } from '../components/LocalSection'
import { PageIntro } from '../components/PageIntro'
import { getKnowledgeSection } from '../data/knowledge'
import { localTools as tools } from '../data/tools'

export default function LocalPage() {
  const [copied, setCopied] = useState<string | null>(null)
  const section = getKnowledgeSection('local')!
  const copy = async (name: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(name); window.setTimeout(() => setCopied(null), 1800) } catch { setCopied(null) }
  }
  return <>
    <PageIntro eyebrow="Локальный запуск" title="Модели на своём компьютере" description="Выберите интерфейс, проверьте лицензию и память, начните с небольшой модели. Локальный запуск контролирует инфраструктуру, но не делает небезопасные инструменты безопасными." aside={<Link className="primary-link" to="/learn/articles/local-model-formats">Сравнить GGUF и safetensors <ArrowRight size={18} /></Link>} />
    <section className="local-start section">
      <div className="home-section-heading"><p className="kicker">Первый запуск за пять проверок</p><h2>Начните с небольшой модели</h2></div>
      <ol className="local-steps"><li><span>01</span><strong>Задача</strong><p>Чат, код, документы, изображения или дообучение — разные стеки.</p></li><li><span>02</span><strong>Лицензия</strong><p>Прочитайте условия модели и датасета, а не только надпись open.</p></li><li><span>03</span><strong>Память</strong><p>Оцените веса, KV-cache и runtime reserve с запасом.</p></li><li><span>04</span><strong>Smoke test</strong><p>Проверьте загрузку, короткий ответ, скорость и отсутствие ошибок.</p></li><li><span>05</span><strong>Свой eval</strong><p>Сравните качество на 20–50 реальных задачах до масштабирования.</p></li></ol>
    </section>
    <section className="landing-shell landing-section landing-local" aria-labelledby="local-calc-title">
      <div className="landing-local-card">
        <div>
          <p className="kicker">Локальный калькулятор</p>
          <h2 id="local-calc-title">Проверьте память до скачивания</h2>
          <p>Укажите оборудование, точный вариант модели, квантование и контекст — калькулятор покажет распределение памяти, узкое место и что можно улучшить. Это справочная оценка dequant-reference, а не результат Magnitude.</p>
        </div>
        <div className="landing-local-links">
          <Link className="landing-inline" to="/calculator"><Gauge size={18} aria-hidden="true" /> Открыть калькулятор <ArrowRight size={16} aria-hidden="true" /></Link>
        </div>
      </div>
    </section>
    <section className="tool-directory section section-tinted">
      <div className="home-section-heading"><p className="kicker">Популярные решения</p><h2>Инструмент под каждый уровень</h2><p>Официальные ссылки ведут на документацию. Команда — только пример синтаксиса: доступность конкретного тега проверяйте в библиотеке.</p></div>
      <div className="tool-list">{tools.map(tool => <article className="tool-row" id={`tool-${tool.id}`} key={tool.id}><tool.icon size={24} /><div className="tool-title"><h3>{tool.name}</h3><span>{tool.type}</span></div><p>{tool.description}</p><div className="tool-actions">{tool.command && <button className="command-copy" onClick={() => copy(tool.name, tool.command!)}>{copied === tool.name ? <Check size={15} /> : <Copy size={15} />}<code>{tool.command}</code></button>}<a href={tool.url} target="_blank" rel="noreferrer" aria-label={`Документация ${tool.name}`}>Документация <ArrowUpRight size={15} /></a></div></article>)}</div>
    </section>
    <LocalSection />
    <KnowledgeHub section={section} showIntro={false} showSteps={false} />
    <section className="local-security"><ShieldCheck size={28} /><div><h2>Приватность заканчивается у внешнего инструмента</h2><p>Если локальный агент отправляет фрагмент в облачный API, подключает удалённый MCP или выполняет скрипт custom node, данные покидают предполагаемый периметр. Проверяйте сетевые вызовы, права и поставщиков.</p></div><Link className="text-button" to="/learn/articles/mcp-explained">Безопасность MCP <ArrowRight size={17} /></Link></section>
  </>
}
