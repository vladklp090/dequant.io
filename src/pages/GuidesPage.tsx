import { useMemo, useState } from 'react'
import { ArrowRight, BookOpen, Clock3, Network, Search, X } from 'lucide-react'
import { Link } from 'react-router'
import { articles } from '../data/articles'
import { PageIntro } from '../components/PageIntro'

const categories = ['Все', 'Основы', 'Практика', 'Инженерия'] as const

export default function GuidesPage() {
  const [category, setCategory] = useState<(typeof categories)[number]>('Все')
  const [query, setQuery] = useState('')
  const filtered = useMemo(() => articles.filter(article => (category === 'Все' || article.category === category) && (!query.trim() || `${article.title} ${article.description}`.toLowerCase().includes(query.trim().toLowerCase()))), [category, query])
  return <>
    <PageIntro eyebrow="Оригинальные материалы редакции" title="Статьи об ИИ и локальных моделях" description="Руководства по форматам весов, инструментам и инженерным практикам со ссылками на официальную документацию." />
    <section className="guides-section section">
      <div className="library-toolbar">
        <div className="guide-categories" role="group" aria-label="Категория статей">{categories.map(item => <button key={item} className={category === item ? 'active' : ''} onClick={() => setCategory(item)} aria-pressed={category === item}>{item}</button>)}</div>
        <label className="guide-search"><Search size={18} /><span className="sr-only">Поиск статей</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Найти тему…" />{query && <button onClick={() => setQuery('')} aria-label="Очистить поиск"><X size={16} /></button>}</label>
      </div>
      <p className="library-count" aria-live="polite">{filtered.length} из {articles.length} материалов</p>
      {filtered.length ? <div className="guide-grid">{filtered.map((article) => <Link to={`/learn/articles/${article.slug}`} className="guide-card" key={article.slug}>
        {article.image && <div className="guide-card-media"><img src={article.image} alt={article.imageAlt ?? article.shortTitle} loading="lazy" decoding="async" /></div>}
        <div className="guide-card-top"><span>{String(articles.indexOf(article) + 1).padStart(2, '0')}</span>{article.demo ? <Network size={23} /> : <BookOpen size={23} />}</div>
        <div><span className="mini-label">{article.category} • {article.level}</span><h2>{article.shortTitle}</h2><p>{article.description}</p></div>
        <div className="guide-card-meta"><span><Clock3 size={14} /> {article.readingTime} мин</span>{article.demo && <span>Интерактив</span>}<strong>Читать <ArrowRight size={17} /></strong></div>
      </Link>)}</div> : <div className="empty-state"><strong>Такой темы пока нет</strong><p>Сбросьте фильтры или попробуйте более общий запрос.</p><button className="outline-button" onClick={() => { setQuery(''); setCategory('Все') }}>Показать все статьи</button></div>}
    </section>
  </>
}
