import { ArrowRight, ArrowUpRight, Layers3 } from 'lucide-react'
import { Link } from 'react-router'
import { articles } from '../data/articles'
import {
  getSectionArticles,
  getSectionTerms,
  type KnowledgeSection,
} from '../data/knowledge'
import { ArticleCard } from './ArticleCards'

export function KnowledgeHub({
  section,
  showIntro = true,
  showSteps = true,
  showArticles = true,
  showCatalog = true,
  showTerms = true,
}: {
  section: KnowledgeSection
  showIntro?: boolean
  showSteps?: boolean
  showArticles?: boolean
  showCatalog?: boolean
  showTerms?: boolean
}) {
  const sectionArticles = getSectionArticles(section.id)
  const terms = getSectionTerms(section.id)
  const catalogLinks = section.catalogLinks ?? []

  return <>
    {showIntro && <section className="section knowledge-intro">
      <div className="knowledge-intro-copy">
        <span className="mini-label">{section.eyebrow}</span>
        <p>{section.intro}</p>
      </div>
      <div className="knowledge-focus" aria-label="Темы раздела">
        {section.focus.map(item => <span key={item}>{item}</span>)}
      </div>
    </section>}

    {showSteps && section.steps && section.steps.length > 0 && <section className="section section-tinted knowledge-steps-section" aria-labelledby={`steps-${section.id}`}>
      <div className="home-section-heading">
        <p className="kicker">Маршрут</p>
        <h2 id={`steps-${section.id}`}>С чего начать в этом разделе</h2>
      </div>
      <ol className="knowledge-steps">
        {section.steps.map((step, index) => <li key={step.title}>
          <span>{String(index + 1).padStart(2, '0')}</span>
          <strong>{step.title}</strong>
          <p>{step.text}</p>
        </li>)}
      </ol>
    </section>}

    {showArticles && sectionArticles.length > 0 && <section className="section knowledge-articles" aria-labelledby={`articles-${section.id}`}>
      <div className="knowledge-section-head">
        <div>
          <p className="kicker">Материалы раздела</p>
          <h2 id={`articles-${section.id}`}>Статьи и руководства</h2>
        </div>
        <Link className="text-button" to={`/learn/articles?section=${section.id}`}>Все статьи раздела <ArrowRight size={17} aria-hidden="true" /></Link>
      </div>
      <div className="guide-grid">
        {sectionArticles.map(article => <ArticleCard key={article.slug} article={article} index={articles.indexOf(article)} />)}
      </div>
    </section>}

    {showCatalog && catalogLinks.length > 0 && <section className="section section-tinted knowledge-next" aria-labelledby={`next-${section.id}`}>
      <div className="home-section-heading">
        <p className="kicker">Продолжить</p>
        <h2 id={`next-${section.id}`}>Каталог, инструменты и источники</h2>
      </div>
      <div className="knowledge-link-grid">
        {catalogLinks.map(link => <Link key={`${link.to}-${link.label}`} to={link.to} className="knowledge-link-card">
          <span className="knowledge-link-icon" aria-hidden="true"><ArrowUpRight size={18} /></span>
          <strong>{link.label}</strong>
          <p>{link.description}</p>
          <span className="knowledge-link-more">Открыть <ArrowRight size={15} aria-hidden="true" /></span>
        </Link>)}
      </div>
    </section>}

    {showTerms && terms.length > 0 && <section className="section knowledge-terms" aria-labelledby={`terms-${section.id}`}>
      <div className="knowledge-section-head">
        <div>
          <p className="kicker">Словарь раздела</p>
          <h2 id={`terms-${section.id}`}>Ключевые понятия</h2>
        </div>
        <Link className="text-button" to="/learn/glossary">Весь словарь <ArrowRight size={17} aria-hidden="true" /></Link>
      </div>
      <div className="knowledge-term-grid">
        {terms.slice(0, 8).map(term => <Link key={term.id} to={`/learn/glossary#term-${term.id}`} className="knowledge-term-card">
          <Layers3 size={17} aria-hidden="true" />
          <strong>{term.term}</strong>
          <p>{term.definition}</p>
        </Link>)}
      </div>
    </section>}
  </>
}
