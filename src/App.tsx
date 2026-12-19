import { useCallback, useEffect, useMemo, useState } from 'react'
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
import KnowledgeSectionPage from './pages/KnowledgeSectionPage'
import GlossaryPage from './pages/GlossaryPage'
import NewsPage from './pages/NewsPage'
import DonatePage from './pages/DonatePage'
import CalculatorPage from './pages/CalculatorPage'
import { useCatalog } from './context/CatalogContext'
import { useTheme } from './context/ThemeContext'
import { defaultWeights, type ScoreKey } from './data/models'
import { articles } from './data/articles'
import { useOnlineModels } from './hooks/useOnlineModels'
import { buildOnlineItems } from './lib/catalog'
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
    const titles: Record<string, string> = {
      '/': 'dequantLabs — подбор и сравнение нейросетей', '/models': 'Модели и рейтинг — dequantLabs', '/news': 'Новости — dequantLabs',
      '/evidence': 'Доказательства — dequantLabs', '/learn': 'База знаний — dequantLabs', '/learn/start': 'С чего начать — dequantLabs',
      '/learn/how-ai-works': 'Как устроен ИИ — dequantLabs', '/learn/local': 'Локальный ИИ — dequantLabs',
      '/learn/guides': 'Практические руководства — dequantLabs', '/learn/glossary': 'Словарь — dequantLabs',
      '/learn/articles': 'Статьи — dequantLabs', '/learn/llm': 'Практика по LLM — dequantLabs',
      '/learn/programming': 'Разработка — dequantLabs', '/donate': 'Пожертвовать — dequantLabs',
      '/calculator': 'Локальный калькулятор — dequantLabs',
    }
    document.title = article ? `${article.shortTitle} — dequantLabs` : titles[location.pathname] || 'dequantLabs'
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
  const { pathname } = useLocation()
  if (theme !== 'winter') return null
  // Сезонный декор — только на главной (и служебных заглушках); рабочие и
  // читательские области (каталог, база знаний, новости, калькулятор, доказательства,
  // пожертвования) остаются без гирлянд и снега поверх контента.
  // Количество анимированных элементов уменьшено (24 точки + 8 снежинок +
  // 7 гирлянд вместо 52 + 12 + 9): зимняя тема не должна давать длинные кадры
  // при простое/скролле; анимация — только transform/opacity.
  if (pathname.startsWith('/models') || pathname.startsWith('/learn') || pathname.startsWith('/evidence') || pathname.startsWith('/calculator') || pathname.startsWith('/news') || pathname.startsWith('/donate')) return null
  return <div className="winter-decor" aria-hidden="true">
    <div className="winter-garland">{Array.from({ length: 7 }, (_, index) =>
      <span className="winter-garland-loop" key={index}><i /><i /><i /></span>
    )}</div>
    <div className="snow-field">
      {Array.from({ length: 24 }, (_, index) => <i key={index} style={{ '--snow-x': `${(index * 37 + 7) % 101}vw`, '--snow-delay': `${-index * .61}s`, '--snow-duration': `${11 + index % 7}s`, '--snow-size': `${1 + (index % 4)}px` } as React.CSSProperties} />)}
    </div>
    <div className="snow-flakes">
      {Array.from({ length: 8 }, (_, index) => <Snowflake key={index} className="snow-flake" strokeWidth={1}
        style={{ '--flake-x': `${(index * 23 + 9) % 98}vw`, '--flake-delay': `${-index * 2.1}s`, '--flake-duration': `${15 + (index % 5) * 2.5}s`, '--flake-size': `${11 + (index % 3) * 7}px` } as React.CSSProperties} />)}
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
  const { snapshot } = useOnlineModels()
  const location = useLocation()
  const [weights, setWeights] = useState<Record<ScoreKey, number>>(readWeights)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [compareOpen, setCompareOpen] = useState(false)
  useEffect(() => { localStorage.setItem('aitbc-weights', JSON.stringify(weights)) }, [weights])
  const onlineItems = useMemo(() => buildOnlineItems(snapshot), [snapshot])
  // В сравнении могут участвовать и редакционные модели (ключ — model.id),
  // и модели онлайн-среза (ключ — uid вида online:<id>). Недоступные
  // (например, выпавшие из снимка) ключи молча отбрасываются.
  const selectedModels = useMemo(() => selectedIds.map(id => {
    const editorial = models.find(model => model.id === id)
    if (editorial) return { key: id, name: editorial.shortName, fullName: editorial.name, logo: editorial, source: 'editorial' as const }
    const online = onlineItems.find(item => item.uid === id)
    if (online) return { key: id, name: online.name, fullName: online.model.id, logo: { id: online.model.id, company: online.owner }, source: 'online' as const }
    return null
  }).filter((entry): entry is NonNullable<typeof entry> => entry !== null), [selectedIds, models, onlineItems])
  const activeSelectedIds = selectedModels.map(entry => entry.key)
  const toggleSelected = useCallback((id: string) => setSelectedIds(current => current.includes(id) ? current.filter(item => item !== id) : current.length < 3 ? [...current, id] : current), [])
  const closeCompare = useCallback(() => setCompareOpen(false), [])
  const showCompareUi = location.pathname === '/models'

  // Диалог сравнения закрывается при уходе с каталога. Состояние корректируем
  // во время рендера (а не в effect), чтобы не было каскадных перерисовок.
  const [comparePath, setComparePath] = useState(location.pathname)
  if (comparePath !== location.pathname) {
    setComparePath(location.pathname)
    if (compareOpen) setCompareOpen(false)
  }

  useEffect(() => {
    const trayVisible = showCompareUi && activeSelectedIds.length > 0
    document.body.classList.toggle('has-compare-tray', trayVisible)
    return () => document.body.classList.remove('has-compare-tray')
  }, [showCompareUi, activeSelectedIds.length])

  return <>
    <RouteEffects />
    <WinterDecor />
    <Header />
    <main id="main" tabIndex={-1}><div className="route-view" key={location.pathname}><Routes>
      <Route path="/" element={<Home />} />
      <Route path="/models" element={<ModelsPage weights={weights} setWeights={setWeights} selectedIds={activeSelectedIds} toggleSelected={toggleSelected} />} />
      <Route path="/calculator" element={<CalculatorPage />} />
      <Route path="/news" element={<NewsPage />} />
      <Route path="/evidence" element={<EvidencePage />} />
      <Route path="/local" element={<Navigate replace to="/learn/local" />} />
      <Route path="/guides" element={<Navigate replace to="/learn/articles" />} />
      <Route path="/guides/:slug" element={<LegacyArticleRedirect />} />
      <Route path="/learn" element={<LearningLayout />}>
        <Route index element={<LearnPage />} />
        <Route path="start" element={<KnowledgeSectionPage sectionId="start" />} />
        <Route path="how-ai-works" element={<KnowledgeSectionPage sectionId="how-ai-works" />} />
        <Route path="local" element={<LocalPage />} />
        <Route path="guides" element={<KnowledgeSectionPage sectionId="guides" />} />
        <Route path="glossary" element={<GlossaryPage />} />
        <Route path="articles" element={<GuidesPage />} />
        <Route path="articles/:slug" element={<ArticlePage />} />
        <Route path="llm" element={<LearningResources track="llm" />} />
        <Route path="programming" element={<LearningResources track="programming" />} />
      </Route>
      <Route path="/donate" element={<DonatePage />} />
      <Route path="*" element={<NotFound />} />
    </Routes></div></main>
    <Footer />
    {showCompareUi && activeSelectedIds.length > 0 && <div className="compare-tray" aria-label="Выбранные модели"><GitCompareArrows size={19} aria-hidden="true" /><span>Выбрано: <strong>{activeSelectedIds.length}/3</strong></span><div className="tray-names">{selectedModels.map(entry => <button type="button" key={entry.key} onClick={() => toggleSelected(entry.key)} aria-label={`Убрать ${entry.fullName} из сравнения`} title={entry.fullName}><ModelLogo model={entry.logo} className="tray-logo" />{entry.name}<X size={13} aria-hidden="true" /></button>)}</div><button type="button" className="tray-open" onClick={() => setCompareOpen(true)} disabled={activeSelectedIds.length < 2}>Сравнить</button><button type="button" className="tray-clear" onClick={() => setSelectedIds([])}>Очистить</button></div>}
    {showCompareUi && compareOpen && <CompareDialog ids={activeSelectedIds} weights={weights} onClose={closeCompare} onRemove={toggleSelected} onClear={() => setSelectedIds([])} />}
  </>
}
