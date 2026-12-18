import { useMemo } from 'react'
import { ArrowUpRight, BookOpen, Search, X } from 'lucide-react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { PageIntro } from '../components/PageIntro'
import {
  getKnowledgeSection,
  glossaryTerms,
  knowledgeSections,
  type GlossaryTerm,
  type KnowledgeSectionId,
} from '../data/knowledge'

const glossarySections = knowledgeSections.filter(section => section.id !== 'glossary')

function matchesTerm(term: GlossaryTerm, query: string) {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return true
  return `${term.term} ${term.definition} ${term.example}`.toLowerCase().includes(normalized)
}

export default function GlossaryPage() {
  const section = getKnowledgeSection('glossary')!
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const targetTermId = location.hash.startsWith('#term-') ? location.hash.slice(1) : ''
  const query = params.get('q') ?? ''
  const activeSection = (params.get('section') ?? '') as KnowledgeSectionId | ''
  const filtered = useMemo(() => glossaryTerms.filter(term => matchesTerm(term, query) && (!activeSection || term.sections.includes(activeSection))), [query, activeSection])

  const update = (nextQuery: string, nextSection: string) => {
    const next = new URLSearchParams()
    if (nextQuery.trim()) next.set('q', nextQuery)
    if (nextSection) next.set('section', nextSection)
    setParams(next, { replace: true })
  }

  return <>
    <PageIntro
      eyebrow={section.eyebrow}
      title={section.title}
      description={section.description}
      aside={<Link className="primary-link" to="/learn/articles">Все статьи <BookOpen size={17} aria-hidden="true" /></Link>}
    />
    <section className="section glossary-section" aria-label="Словарь терминов">
      <div className="glossary-toolbar">
        <label className="guide-search glossary-search">
          <Search size={18} aria-hidden="true" />
          <span className="sr-only">Поиск по словарю</span>
          <input value={query} onChange={event => update(event.target.value, activeSection)} placeholder="Найти термин…" />
          {query && <button type="button" onClick={() => update('', activeSection)} aria-label="Очистить поиск"><X size={16} /></button>}
        </label>
        <div className="guide-categories glossary-filters" role="group" aria-label="Раздел словаря">
          <button type="button" className={!activeSection ? 'active' : ''} aria-pressed={!activeSection} onClick={() => update(query, '')}>Все разделы</button>
          {glossarySections.map(item => <button type="button" key={item.id} className={activeSection === item.id ? 'active' : ''} aria-pressed={activeSection === item.id} onClick={() => update(query, item.id)}>{item.shortTitle}</button>)}
        </div>
      </div>
      <p className="library-count" aria-live="polite">{filtered.length} из {glossaryTerms.length} терминов</p>
      {filtered.length > 0 ? <div className="glossary-list">
        {filtered.map(term => <article className={`glossary-entry${targetTermId === `term-${term.id}` ? ' is-target' : ''}`} id={`term-${term.id}`} key={term.id}>
          <div className="glossary-entry-head">
            <h2>{term.term}</h2>
            <div className="glossary-entry-sections">
              {term.sections.map(sectionId => {
                const target = getKnowledgeSection(sectionId)
                return target ? <Link key={sectionId} to={target.route}>{target.shortTitle}</Link> : null
              })}
            </div>
          </div>
          <p className="glossary-definition">{term.definition}</p>
          <div className="glossary-example"><span className="mini-label">Пример</span><p>{term.example}</p></div>
          <div className="glossary-links">
            {term.links.map(link => link.external
              ? <a key={link.href} href={link.href} target="_blank" rel="noreferrer">{link.label} <ArrowUpRight size={15} aria-hidden="true" /></a>
              : <Link key={link.href} to={link.href}>{link.label} <ArrowUpRight size={15} aria-hidden="true" /></Link>)}
          </div>
        </article>)}
      </div> : <div className="empty-state">
        <strong>Термин не найден</strong>
        <p>Попробуйте другое слово или сбросьте фильтр раздела.</p>
        <button type="button" className="outline-button" onClick={() => update('', '')}>Показать все термины</button>
      </div>}
    </section>
  </>
}
