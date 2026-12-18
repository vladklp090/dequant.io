import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router'
import { KnowledgeHub } from '../components/KnowledgeHub'
import { PageIntro } from '../components/PageIntro'
import {
  getKnowledgeSection,
  getSectionArticles,
  type KnowledgeSectionId,
} from '../data/knowledge'

export default function KnowledgeSectionPage({ sectionId }: { sectionId: Exclude<KnowledgeSectionId, 'glossary' | 'local' | 'development'> }) {
  const section = getKnowledgeSection(sectionId)
  if (!section) return null
  const articleCount = getSectionArticles(section.id).length
  return <>
    <PageIntro
      eyebrow={section.eyebrow}
      title={section.title}
      description={section.description}
      aside={<Link className="primary-link" to={`/learn/articles?section=${section.id}`}>Все статьи раздела ({articleCount}) <ArrowRight size={18} aria-hidden="true" /></Link>}
    />
    <KnowledgeHub section={section} />
  </>
}
