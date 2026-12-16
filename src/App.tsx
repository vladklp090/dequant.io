import { useCallback, useEffect, useState } from 'react'
import { GitCompareArrows, Snowflake, X } from 'lucide-react'
import { Link, Navigate, Route, Routes, useLocation, useParams } from 'react-router'
import { Header } from './components/Header'
import { Footer } from './components/Footer'
import { CompareDialog } from './components/CompareDialog'
import { ModelLogo } from './components/ModelLogo'
import Home from './pages/Home'
import ModelsPage from './pages/ModelsPage'
import EvidencePage from './pages/EvidencePage'
import LocalPage from './pages/LocalPage'
import GuidesPage from './pages/GuidesPage'
import ArticlePage from './pages/ArticlePage'
import LearnPage, { LearningLayout, LearningResources } from './pages/LearnPage'
import NewsPage from './pages/NewsPage'
import DonatePage from './pages/DonatePage'
import { useCatalog } from './context/CatalogContext'
import { useTheme } from './context/ThemeContext'
import { defaultWeights, type ScoreKey } from './data/models'
import { articles } from './data/articles'
import './App.css'

function readWeights(): Record<ScoreKey, number> {
  try {
    const saved = localStorage.getItem('aitbc-weights') || localStorage.getItem('multiatlas-weights')
    return saved ? { ...defaultWeights, ...JSON.parse(saved) } : { ...defaultWeights }
  } catch { return { ...defaultWeights } }
}

function RouteEffects() {
  const location = useLocation()
  useEffect(() => {
    const anchor = location.hash ? document.getElementById(location.hash.slice(1)) : null
    if (anchor) anchor.scrollIntoView({ behavior: 'instant' })
    else window.scrollTo({ top: 0, behavior: 'instant' })
    const article = articles.find(item => location.pathname === `/learn/articles/${item.slug}`)
    const titles: Record<string, string> = { '/': 'dequant.io — выбор ИИ без мифов', '/models': 'Модели и рейтинг — dequant.io', '/news': 'Новости — dequant.io', '/evidence': 'Доказательства — dequant.io', '/learn': 'База знаний — dequant.io', '/learn/local': 'Локальный запуск — dequant.io', '/learn/articles': 'Статьи — dequant.io', '/learn/llm': 'Практика по LLM — dequant.io', '/learn/programming': 'Языки программирования — dequant.io', '/donate': 'Пожертвовать — dequant.io' }
    document.title = article ? `${article.shortTitle} — dequant.io` : titles[location.pathname] || 'dequant.io'
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const sections = Array.from(document.querySelectorAll<HTMLElement>('main .section'))
    if (reducedMotion || !('IntersectionObserver' in window)) { sections.forEach(section => section.classList.add('is-visible')); return }
    const observer = new IntersectionObserver(entries => entries.forEach(entry => { if (entry.isIntersecting) { entry.target.classList.add('is-visible'); observer.unobserve(entry.target) } }), { threshold: .03, rootMargin: '0px 0px -5% 0px' })
    sections.forEach(section => { section.classList.add('reveal-block'); observer.observe(section) })
    return () => observer.disconnect()
  }, [location.pathname, location.hash])
  return null
}

function WinterDecor() {
  const { theme } = useTheme()
  if (theme !== 'winter') return null
  return <div className="winter-decor" aria-hidden="true">
    <div className="winter-garland">{Array.from({ length: 9 }, (_, index) =>
      <span className="winter-garland-loop" key={index}><i /><i /><i /></span>
    )}</div>
    <div className="snow-field">
      {Array.from({ length: 52 }, (_, index) => <i key={index} style={{ '--snow-x': `${(index * 37 + 7) % 101}vw`, '--snow-delay': `${-index * .61}s`, '--snow-duration': `${12 + index % 9}s`, '--snow-size': `${1 + (index % 4)}px` } as React.CSSProperties} />)}
    </div>
    <div className="snow-flakes">
      {Array.from({ length: 12 }, (_, index) => <Snowflake key={index} className="snow-flake" strokeWidth={1}
        style={{ '--flake-x': `${(index * 17 + 5) % 98}vw`, '--flake-delay': `${-index * 2.1}s`, '--flake-duration': `${15 + (index % 5) * 2.5}s`, '--flake-size': `${11 + (index % 3) * 7}px` } as React.CSSProperties} />)}
    </div>
  </div>
}

function NotFound() {
  return <section className="not-found"><p className="kicker">404</p><h1>Такой страницы нет</h1><p>Вернитесь на главную или откройте каталог моделей.</p><div><Link className="primary-link" to="/">На главную</Link><Link className="outline-button" to="/models">К моделям</Link></div></section>
}

function LegacyArticleRedirect() {
  const { slug } = useParams()
  const { search, hash } = useLocation()
  return <Navigate replace to={{ pathname: `/learn/articles/${encodeURIComponent(slug ?? '')}`, search, hash }} />
}

export default function App() {
  const { models } = useCatalog()
  const location = useLocation()
  const [weights, setWeights] = useState<Record<ScoreKey, number>>(readWeights)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [compareOpen, setCompareOpen] = useState(false)
  useEffect(() => { localStorage.setItem('aitbc-weights', JSON.stringify(weights)) }, [weights])
  const activeSelectedIds = selectedIds.filter(id => models.some(model => model.id === id))
  const toggleSelected = useCallback((id: string) => setSelectedIds(current => current.includes(id) ? current.filter(item => item !== id) : current.length < 3 ? [...current, id] : current), [])
  const closeCompare = useCallback(() => setCompareOpen(false), [])
  const selectedModels = activeSelectedIds.map(id => models.find(model => model.id === id)).filter(Boolean)

  return <>
    <RouteEffects />
    <WinterDecor />
    <Header />
    <main id="main"><div className="route-view" key={location.pathname}><Routes>
      <Route path="/" element={<Home />} />
      <Route path="/models" element={<ModelsPage weights={weights} setWeights={setWeights} selectedIds={activeSelectedIds} toggleSelected={toggleSelected} />} />
      <Route path="/news" element={<NewsPage />} />
      <Route path="/evidence" element={<EvidencePage />} />
      <Route path="/local" element={<Navigate replace to="/learn/local" />} />
      <Route path="/guides" element={<Navigate replace to="/learn/articles" />} />
      <Route path="/guides/:slug" element={<LegacyArticleRedirect />} />
      <Route path="/learn" element={<LearningLayout />}>
        <Route index element={<LearnPage />} />
        <Route path="local" element={<LocalPage />} />
        <Route path="articles" element={<GuidesPage />} />
        <Route path="articles/:slug" element={<ArticlePage />} />
        <Route path="llm" element={<LearningResources track="llm" />} />
        <Route path="programming" element={<LearningResources track="programming" />} />
      </Route>
      <Route path="/donate" element={<DonatePage />} />
      <Route path="*" element={<NotFound />} />
    </Routes></div></main>
    <Footer />
    {activeSelectedIds.length > 0 && <div className="compare-tray" aria-label="Выбранные модели"><GitCompareArrows size={19} /><span>Выбрано: <strong>{activeSelectedIds.length}/3</strong></span><div className="tray-names">{selectedModels.map(model => model && <button key={model.id} onClick={() => toggleSelected(model.id)} aria-label={`Убрать ${model.shortName}`}><ModelLogo model={model} className="tray-logo" />{model.shortName}<X size={13} /></button>)}</div><button className="tray-open" onClick={() => setCompareOpen(true)} disabled={activeSelectedIds.length < 2}>Сравнить</button><button className="tray-clear" onClick={() => setSelectedIds([])}>Очистить</button></div>}
    {compareOpen && <CompareDialog ids={activeSelectedIds} weights={weights} onClose={closeCompare} onRemove={toggleSelected} />}
  </>
}
