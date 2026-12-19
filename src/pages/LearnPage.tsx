import { useState } from 'react'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import { Link, NavLink, Outlet, useMatch } from 'react-router'
import { PageIntro } from '../components/PageIntro'
import { KnowledgeHub } from '../components/KnowledgeHub'
import {
  getKnowledgeSection,
  getPopulatedSections,
  getSectionMaterialCount,
} from '../data/knowledge'

const resources = [
  { stage: 'Python', title: 'Хендбук по Python от Яндекса', provider: 'Яндекс', description: 'Русскоязычный учебник с задачами: базовые конструкции, коллекции, функции и практика.', url: 'https://contest.yandex.ru/tracks/python', note: 'Бесплатные материалы' },
  { stage: 'Python', title: 'The Python Tutorial', provider: 'Python Software Foundation', description: 'Официальный учебник языка. Удобен как точный справочник после первых практических шагов.', url: 'https://docs.python.org/3/tutorial/', note: 'Бесплатно • English' },
  { stage: 'Python', title: 'CS50’s Introduction to Programming with Python', provider: 'Harvard / CS50', description: 'Системный курс с лекциями и заданиями: функции, ошибки, тесты, файлы, регулярные выражения и ООП.', url: 'https://cs50.harvard.edu/python/', note: 'Материалы бесплатны • English' },
  { stage: 'Python', title: 'Kaggle Learn: Python', provider: 'Kaggle', description: 'Короткая интерактивная практика в браузере и быстрый переход к notebooks и данным.', url: 'https://www.kaggle.com/learn/python', note: 'Бесплатно • English' },
  { stage: 'JavaScript', title: 'JavaScript Guide', provider: 'MDN', description: 'Основы языка, функции, объекты, промисы и модули для работы с веб-приложениями.', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide', note: 'Документация • English' },
  { stage: 'TypeScript', title: 'The TypeScript Handbook', provider: 'TypeScript', description: 'Типы, функции, дженерики и модули. Подойдёт тем, кто уже знаком с JavaScript.', url: 'https://www.typescriptlang.org/docs/handbook/intro.html', note: 'Документация • English' },
  { stage: 'Основы ИИ', title: 'Elements of AI', provider: 'University of Helsinki / MinnaLearn', description: 'Нетехническое введение: что такое машинное обучение, его возможности и ограничения.', url: 'https://www.elementsofai.com/', note: 'Бесплатные материалы' },
  { stage: 'ML', title: 'Machine Learning Crash Course', provider: 'Google', description: 'Практическое введение в ML, loss, обобщение, нейросети и embeddings.', url: 'https://developers.google.com/machine-learning/crash-course', note: 'Бесплатно • English' },
  { stage: 'ML', title: 'Practical Deep Learning for Coders', provider: 'fast.ai', description: 'Практический курс по обучению и применению моделей. Рассчитан на людей с опытом программирования.', url: 'https://course.fast.ai/', note: 'Бесплатно • English' },
  { stage: 'LLM', title: 'Hugging Face LLM Course', provider: 'Hugging Face', description: 'Transformers, tokenizers, fine-tuning и работа с Hub через практические примеры.', url: 'https://huggingface.co/learn/llm-course', note: 'Бесплатно' },
  { stage: 'LLM', title: 'Hugging Face Agents Course', provider: 'Hugging Face', description: 'Агентские циклы, инструменты и фреймворки с практическими заданиями.', url: 'https://huggingface.co/learn/agents-course', note: 'Бесплатные материалы' },
  { stage: 'LLM', title: 'Neural Networks: Zero to Hero', provider: 'Andrej Karpathy', description: 'Глубокий путь от backpropagation к языковым моделям через написание кода.', url: 'https://karpathy.ai/zero-to-hero.html', note: 'Бесплатно • English' },
  { stage: 'LLM', title: 'Generative AI for Beginners', provider: 'Microsoft', description: 'Открытые уроки о генеративном ИИ, приложениях, RAG, агентах и ответственной разработке.', url: 'https://github.com/microsoft/generative-ai-for-beginners', note: 'Открытый репозиторий' },
  { stage: 'Практика', title: 'Kaggle Learn', provider: 'Kaggle', description: 'Небольшие курсы по pandas, data visualization, SQL, Intro to ML и другим практическим темам.', url: 'https://www.kaggle.com/learn', note: 'Бесплатно • English' },
]

export default function LearnPage() {
  const sections = getPopulatedSections()
  return <>
    <PageIntro
      eyebrow="dequantLabs"
      title="База знаний"
      description="Шесть направлений: основы и выбор первой модели, устройство ИИ, локальный запуск, практические руководства, разработка и словарь. Материалы собраны в единую библиотеку и связаны с каталогом моделей и инструментами."
      aside={<Link className="primary-link" to="/learn/articles">Все статьи <ArrowRight size={18} aria-hidden="true" /></Link>}
    />
    <section className="section learning-overview" aria-label="Разделы базы знаний">
      {sections.map((section, index) => <Link className="learning-card knowledge-overview-card" key={section.id} to={section.route}>
        <span className="mini-label">{String(index + 1).padStart(2, '0')} • {section.eyebrow}</span>
        <h2>{section.title}</h2>
        <p>{section.description}</p>
        <span className="knowledge-card-meta">{getSectionMaterialCount(section.id)} материалов <ArrowRight size={19} aria-hidden="true" /></span>
      </Link>)}
    </section>
    <section className="section learning-more" aria-label="Дополнительные материалы">
      <Link className="knowledge-link-card" to="/learn/articles"><strong>Библиотека статей</strong><p>Общий список всех материалов с фильтрами по разделам и темам — без дублей.</p><span className="knowledge-link-more">Открыть <ArrowRight size={15} aria-hidden="true" /></span></Link>
      <Link className="knowledge-link-card" to="/learn/llm"><strong>Практика по LLM</strong><p>Внешние курсы и учебники по основам ИИ, машинному обучению и языковым моделям.</p><span className="knowledge-link-more">Открыть <ArrowRight size={15} aria-hidden="true" /></span></Link>
    </section>
  </>
}

export function LearningLayout() {
  const isOverview = useMatch('/learn')
  const sections = getPopulatedSections()
  return <>
    {!isOverview && <nav className="learning-nav" aria-label="Разделы базы знаний">
      <NavLink to="/learn" end>База знаний</NavLink>
      {sections.map(section => <NavLink key={section.id} to={section.route}>{section.shortTitle}</NavLink>)}
      <NavLink to="/learn/articles">Все статьи</NavLink>
      <NavLink to="/learn/llm">Практика по LLM</NavLink>
    </nav>}
    <Outlet />
  </>
}

export function LearningResources({ track }: { track: 'llm' | 'programming' }) {
  const [filter, setFilter] = useState('Все')
  const isLlm = track === 'llm'
  const categories = isLlm ? ['Основы ИИ', 'ML', 'LLM'] : ['Python', 'JavaScript', 'TypeScript', 'Практика']
  const available = resources.filter(item => categories.includes(item.stage))
  const developmentSection = getKnowledgeSection('development')
  if (!isLlm && developmentSection) {
    return <>
      <PageIntro
        eyebrow={developmentSection.eyebrow}
        title={developmentSection.title}
        description={developmentSection.description}
        aside={<Link className="primary-link" to="/learn/articles?section=development">Статьи раздела <ArrowRight size={18} aria-hidden="true" /></Link>}
      />
      <KnowledgeHub section={developmentSection} />
      <section className="resource-library section section-tinted">
        <div className="home-section-heading"><p className="kicker">Внешние материалы</p><h2>Курсы и учебники по языкам и API</h2></div>
        <div className="resource-filters" role="group" aria-label="Фильтр материалов">{['Все', ...categories].map(item => <button type="button" key={item} className={filter === item ? 'active' : ''} onClick={() => setFilter(item)} aria-pressed={filter === item}>{item}</button>)}</div>
        <div className="resource-list">{available.filter(item => filter === 'Все' || item.stage === filter).map((resource, index) => <a key={resource.title} href={resource.url} target="_blank" rel="noreferrer" className="resource-row"><span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span><div><small>{resource.stage} • {resource.provider}</small><h3>{resource.title}</h3><p>{resource.description}</p></div><strong>{resource.note}</strong><ArrowUpRight size={20} aria-hidden="true" /></a>)}</div>
      </section>
    </>
  }
  return <>
    <PageIntro eyebrow="База знаний" title={isLlm ? 'Практика по LLM' : 'Языки программирования'} description={isLlm ? 'Попробуйте локальный запуск, работу с документами и агентов, затем углубитесь в курсы.' : 'Выберите язык и начните с учебника или упражнений. Python подходит для работы с данными и моделями, JavaScript и TypeScript — для веб-приложений.'} />
    {isLlm && <section className="section learning-overview" aria-label="Прикладные материалы по LLM">
      <Link className="learning-card" to="/learn/local"><h2>Запустить модель локально</h2><p>Выберите программу и проверьте требования к памяти.</p><ArrowRight size={20} aria-hidden="true" /></Link>
      <Link className="learning-card" to="/learn/articles/documents-token-budget"><h2>Обработать большой документ</h2><p>Рассчитайте бюджет токенов и разбейте текст на части.</p><ArrowRight size={20} aria-hidden="true" /></Link>
      <Link className="learning-card" to="/learn/articles/mcp-explained"><h2>Подключить инструменты к агенту</h2><p>Разберитесь в MCP и правах доступа.</p><ArrowRight size={20} aria-hidden="true" /></Link>
    </section>}
    <section className="resource-library section section-tinted">
      <div className="home-section-heading"><h2>Курсы и учебники</h2></div>
      <div className="resource-filters" role="group" aria-label="Фильтр материалов">{['Все', ...categories].map(item => <button type="button" key={item} className={filter === item ? 'active' : ''} onClick={() => setFilter(item)} aria-pressed={filter === item}>{item}</button>)}</div>
      <div className="resource-list">{available.filter(item => filter === 'Все' || item.stage === filter).map((resource, index) => <a key={resource.title} href={resource.url} target="_blank" rel="noreferrer" className="resource-row"><span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span><div><small>{resource.stage} • {resource.provider}</small><h3>{resource.title}</h3><p>{resource.description}</p></div><strong>{resource.note}</strong><ArrowUpRight size={20} aria-hidden="true" /></a>)}</div>
    </section>
  </>
}
