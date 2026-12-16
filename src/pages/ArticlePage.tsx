import { useState } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpRight, CalendarDays, Check, Clock3, Copy, PenLine } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { articles } from '../data/articles'
import { ComfyDemo } from '../components/ComfyDemo'

export default function ArticlePage() {
  const { slug } = useParams()
  const article = articles.find(item => item.slug === slug)
  const [copied, setCopied] = useState<number | null>(null)
  if (!article) return <section className="not-found"><p className="kicker">404</p><h1>Статья не найдена</h1><p>Возможно, адрес изменился. Все опубликованные материалы доступны в библиотеке.</p><Link className="primary-link" to="/learn/articles">Открыть библиотеку <ArrowRight size={18} /></Link></section>

  const related = articles.filter(item => item.slug !== article.slug && item.category === article.category).slice(0, 2)
  const copyCode = async (code: string, index: number) => {
    try { await navigator.clipboard.writeText(code); setCopied(index); window.setTimeout(() => setCopied(null), 1600) } catch { setCopied(null) }
  }
  return <article className="article-page">
    <header className="article-hero">
      <Link className="article-back" to="/learn/articles"><ArrowLeft size={17} /> Все статьи</Link>
      <p className="kicker">{article.category} • {article.level}</p>
      <h1>{article.title}</h1>
      <p className="article-description">{article.description}</p>
      {article.image && <figure className="article-cover">
        <img src={article.image} alt={article.imageAlt ?? article.shortTitle} loading="eager" decoding="async" />
        {article.imageSource && <figcaption><a href={article.imageSource} target="_blank" rel="noreferrer">Фото с Pexels <ArrowUpRight size={13} aria-hidden="true" /></a></figcaption>}
      </figure>}
      <div className="article-byline"><span><PenLine size={15} /> Редакция dequant.io</span><span><Clock3 size={15} /> {article.readingTime} мин чтения</span><span><CalendarDays size={15} /> Обновлено {article.updated}</span></div>
    </header>
    <div className="article-layout">
      <aside className="article-toc"><span className="mini-label">В этой статье</span><nav aria-label="Содержание статьи">{article.sections.map((section, index) => <button key={section.heading} onClick={() => document.getElementById(`article-section-${index}`)?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })}><span>{String(index + 1).padStart(2, '0')}</span>{section.heading}</button>)}</nav><Link to="/learn">Перейти в базу знаний <ArrowRight size={15} /></Link></aside>
      <div className="article-content">
        <p className="article-intro">{article.intro}</p>
        {article.sections.map((section, index) => <div key={section.heading}>
          <section className="article-section" id={`article-section-${index}`}><span className="article-section-number">{String(index + 1).padStart(2, '0')}</span><h2>{section.heading}</h2>{section.paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}{section.bullets && <ul>{section.bullets.map(item => <li key={item}>{item}</li>)}</ul>}{section.code && <div className="article-code"><button onClick={() => copyCode(section.code!, index)} aria-label="Копировать схему">{copied === index ? <Check size={15} /> : <Copy size={15} />}{copied === index ? 'Скопировано' : 'Копировать'}</button><pre>{section.code}</pre></div>}{section.note && <aside className="article-note"><strong>Важно</strong><p>{section.note}</p></aside>}</section>
          {article.demo && index === 1 && <section className="article-demo" id="interactive-demo"><div className="demo-heading"><p className="kicker">Интерактивная практика</p><h2>Соберите граф сами</h2><p>Соединяйте output → input. Автоподключение показывает эталонную топологию; любую связь можно удалить и восстановить.</p></div><ComfyDemo /></section>}
        </div>)}
        <section className="article-sources"><p className="kicker">Первоисточники для углубления</p><h2>Документация и исследования</h2><p>Текст написан редакцией самостоятельно. Внешние материалы не копировались; ссылки ведут на официальные документы и исходные статьи.</p><ol>{article.sources.map(source => <li key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.label}<ArrowUpRight size={16} /></a></li>)}</ol></section>
      </div>
    </div>
    {related.length > 0 && <section className="related-guides"><p className="kicker">Продолжить</p><div>{related.map(item => <Link key={item.slug} to={`/learn/articles/${item.slug}`}><span>{item.category} • {item.readingTime} мин</span><h3>{item.shortTitle}</h3><p>{item.description}</p><strong>Читать <ArrowRight size={16} /></strong></Link>)}</div></section>}
  </article>
}
