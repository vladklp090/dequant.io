import { Search, X } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { ArticleCard } from '../components/ArticleCards'
import { PageIntro } from '../components/PageIntro'
import { articles } from '../data/articles'
import {
  getArticleKnowledge,
  getPopulatedSections,
  getSectionArticles,
  getSectionTopics,
  type KnowledgeSectionId,
} from '../data/knowledge'

const legacyCategories = ['Основы', 'Практика', 'Инженерия'] as const

function matchesQuery(slug: string, query: string) {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return true
  const article = articles.find(item => item.slug === slug)
  if (!article) return false
  const knowledge = getArticleKnowledge(article.slug)
  const haystack = [
    article.title, article.shortTitle, article.description, article.intro,
    article.category, article.level,
    ...(knowledge?.topics ?? []),
  ].join(' ').toLowerCase()
  return haystack.includes(normalized)
}

export default function GuidesPage() {
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const rawSection = params.get('section') ?? ''
  const rawTopic = params.get('topic') ?? ''
  const rawCategory = params.get('category') ?? ''

  const sectionOptions = getPopulatedSections().filter(section => getSectionArticles(section.id).length > 0)
  const activeSection = sectionOptions.some(section => section.id === rawSection) ? rawSection as KnowledgeSectionId : ''
  const activeCategory = legacyCategories.includes(rawCategory as (typeof legacyCategories)[number]) ? rawCategory : ''
  const topicOptions = activeSection ? getSectionTopics(activeSection) : [...new Set(sectionOptions.flatMap(section => getSectionTopics(section.id)))]
  const activeTopic = topicOptions.includes(rawTopic) ? rawTopic : ''

  // Список статей маленький (11 записей), поэтому фильтруем без ручного useMemo:
  // React Compiler сам кэширует вычисление, а ручная мемоизация конфликтовала
  // с импортированным массивом articles (lint: preserve-manual-memoization).
  const filtered = articles.filter(article => {
    const knowledge = getArticleKnowledge(article.slug)
    if (activeSection && !knowledge?.sections.includes(activeSection)) return false
    if (activeTopic && !knowledge?.topics.includes(activeTopic)) return false
    if (activeCategory && article.category !== activeCategory) return false
    return matchesQuery(article.slug, query)
  })

  const update = (next: { q?: string; section?: string; topic?: string; category?: string }) => {
    const nextParams = new URLSearchParams()
    const q = next.q ?? query
    const section = next.section ?? activeSection
    const topic = next.topic ?? activeTopic
    const category = next.category ?? activeCategory
    if (q.trim()) nextParams.set('q', q)
    if (section) nextParams.set('section', section)
    if (topic) nextParams.set('topic', topic)
    if (category) nextParams.set('category', category)
    setParams(nextParams, { replace: true })
  }

  const reset = () => setParams(new URLSearchParams(), { replace: true })
  const hasFilters = Boolean(query || activeSection || activeTopic || activeCategory)

  return <>
    <PageIntro
      eyebrow="Оригинальные материалы редакции"
      title="Статьи об ИИ и локальных моделях"
      description="Единая библиотека руководств: выберите направление базы знаний или тему. Материалы связаны с разделами, словарём, инструментами и карточками моделей."
    />
    <section className="guides-section section">
      <div className="library-toolbar knowledge-library-toolbar">
        <div className="guide-filter-groups">
          <div className="guide-categories" role="group" aria-label="Раздел базы знаний">
            <button type="button" className={!activeSection ? 'active' : ''} onClick={() => update({ section: '', topic: '', category: '' })} aria-pressed={!activeSection}>Все разделы</button>
            {sectionOptions.map(section => <button type="button" key={section.id} className={activeSection === section.id ? 'active' : ''} onClick={() => update({ section: section.id, topic: '', category: '' })} aria-pressed={activeSection === section.id}>{section.title}</button>)}
          </div>
          {topicOptions.length > 0 && <div className="guide-categories guide-topics" role="group" aria-label="Темы статей">
            <button type="button" className={!activeTopic ? 'active' : ''} onClick={() => update({ topic: '' })} aria-pressed={!activeTopic}>Все темы</button>
            {topicOptions.map(topic => <button type="button" key={topic} className={activeTopic === topic ? 'active' : ''} onClick={() => update({ topic })} aria-pressed={activeTopic === topic}>{topic}</button>)}
          </div>}
        </div>
        <label className="guide-search"><Search size={18} aria-hidden="true" /><span className="sr-only">Поиск статей</span><input value={query} onChange={event => update({ q: event.target.value })} placeholder="Найти тему…" />{query && <button type="button" onClick={() => update({ q: '' })} aria-label="Очистить поиск"><X size={16} /></button>}</label>
      </div>
      <div className="library-status-row">
        <p className="library-count" aria-live="polite">{filtered.length} из {articles.length} материалов</p>
        {activeCategory && <span className="library-legacy-note">Категория: {activeCategory}</span>}
        {hasFilters && <button type="button" className="library-reset" onClick={reset}>Сбросить фильтры</button>}
      </div>
      {filtered.length ? <div className="guide-grid">{filtered.map(article => <ArticleCard key={article.slug} article={article} index={articles.indexOf(article)} />)}</div> : <div className="empty-state">
        <strong>Такой темы пока нет</strong>
        <p>Сбросьте фильтры или попробуйте более общий запрос.</p>
        <button type="button" className="outline-button" onClick={reset}>Показать все статьи</button>
      </div>}
    </section>
  </>
}
