import { ArrowRight, BookOpen, Clock3, Network } from 'lucide-react'
import { Link } from 'react-router'
import type { GuideArticle } from '../data/articles'
import { getArticleKnowledge, getKnowledgeSection } from '../data/knowledge'

export function ArticleCard({ article, index, showMedia = true }: { article: GuideArticle; index: number; showMedia?: boolean }) {
  const knowledge = getArticleKnowledge(article.slug)
  const primary = getKnowledgeSection(knowledge?.primary)
  return <Link to={`/learn/articles/${article.slug}`} className={`guide-card${article.image && showMedia ? '' : ' guide-card--text'}`}>
    {showMedia && article.image && <div className="guide-card-media"><img src={article.image} alt={article.imageAlt ?? article.shortTitle} loading="lazy" decoding="async" /></div>}
    <div className="guide-card-top"><span>{String(index + 1).padStart(2, '0')}</span>{article.demo ? <Network size={23} aria-hidden="true" /> : <BookOpen size={23} aria-hidden="true" />}</div>
    <div>
      <span className="mini-label">{primary?.shortTitle ?? article.category} • {article.level}</span>
      <h2>{article.shortTitle}</h2>
      <p>{article.description}</p>
      {knowledge && knowledge.topics.length > 0 && <div className="guide-card-topics">{knowledge.topics.slice(0, 3).map(topic => <span key={topic}>{topic}</span>)}</div>}
    </div>
    <div className="guide-card-meta">
      <span><Clock3 size={14} aria-hidden="true" /> {article.readingTime} мин</span>
      {article.demo && <span>Интерактив</span>}
      <strong>Читать <ArrowRight size={17} aria-hidden="true" /></strong>
    </div>
  </Link>
}
