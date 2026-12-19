import { ArrowRight, ArrowUpRight, AudioLines, BookOpen, Box, Braces, Gauge, GraduationCap, HardDrive, Image, MessageSquare, ScanText, Video, Waves, Search } from 'lucide-react'
import { Link } from 'react-router'
import { Hero } from '../components/Hero'
import { ModelLogo } from '../components/ModelLogo'
import { articles } from '../data/articles'
import { defaultWeights, editorialScore } from '../data/models'
import { modelTasks, type ModelTask } from '../data/onlineModels'
import { useCatalog } from '../context/CatalogContext'
import './Home.css'

const taskIcons = {
  llm: MessageSquare,
  code: Braces,
  '3d': Box,
  speech: AudioLines,
  ocr: ScanText,
  image: Image,
  video: Video,
  voice: Waves,
  embeddings: Search,
} satisfies Record<ModelTask, typeof Box>

const taskLinks = Object.entries(taskIcons) as [ModelTask, typeof Box][]

export default function Home() {
  const { models } = useCatalog()
  const leaders = models.map(model => ({ model, score: editorialScore(model, defaultWeights) }))
    .sort((a, b) => b.score - a.score).slice(0, 3)

  return <div className="landing">
    <Hero />

    <section className="landing-shell landing-section" aria-labelledby="landing-tasks">
      <div className="landing-section-head">
        <h2 id="landing-tasks">Модели по задачам</h2>
        <Link className="landing-inline" to="/models">Весь каталог <ArrowRight size={17} aria-hidden="true" /></Link>
      </div>
      <div className="landing-task-grid">
        {taskLinks.map(([task, Icon]) =>
          <Link key={task} to={`/models?task=${task}`} className="landing-task">
            <Icon size={23} strokeWidth={1.6} aria-hidden="true" />
            <span>{modelTasks[task]}</span>
            <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
        )}
      </div>
    </section>

    <section className="landing-shell landing-section landing-local" aria-labelledby="landing-local">
      <div className="landing-section-head">
        <h2 id="landing-local">Проверьте память и формат до скачивания</h2>
        <Link className="landing-inline" to="/calculator"><Gauge size={18} aria-hidden="true" /> Локальный калькулятор <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      <div className="landing-local-card">
        <div>
          <p className="kicker">Перед скачиванием</p>
          <p>Требования к памяти, квантование и форматы GGUF или safetensors — до выбора программы запуска.</p>
        </div>
        <div className="landing-local-links">
          <Link className="landing-inline" to="/learn/local"><HardDrive size={18} aria-hidden="true" /> Локальный запуск <ArrowRight size={16} aria-hidden="true" /></Link>
          <Link className="landing-inline" to="/learn/articles/local-model-formats">Форматы локальных моделей <ArrowRight size={16} aria-hidden="true" /></Link>
        </div>
      </div>
    </section>

    <section className="landing-shell landing-section landing-ranking" aria-labelledby="landing-ranking">
      <div className="landing-section-head">
        <h2 id="landing-ranking">Редакционный рейтинг</h2>
        <Link className="landing-inline" to="/models#editorial-models">Настроить рейтинг <ArrowRight size={17} aria-hidden="true" /></Link>
      </div>
      <div className="landing-ranking-body">
        <p>Три модели с наивысшим баллом при стандартных весах. В каталоге можно задать свои приоритеты.</p>
        <ol className="landing-leader-list">
          {leaders.map(({ model, score }) => <li key={model.id}>
            <Link to={`/models?model=${encodeURIComponent(model.id)}`}>
              <ModelLogo model={model} />
              <span><small>{model.company}</small><strong>{model.name}</strong></span>
              <b aria-label={`Редакционный балл ${score} из 100`}>{score}<small> / 100</small></b>
            </Link>
          </li>)}
        </ol>
      </div>
    </section>

    <section className="landing-shell landing-section" aria-labelledby="landing-guides">
      <div className="landing-section-head">
        <h2 id="landing-guides">Практические руководства</h2>
        <Link className="landing-inline" to="/learn/articles">Все статьи <ArrowRight size={17} aria-hidden="true" /></Link>
      </div>
      <div className="landing-article-grid">
        {articles.slice(0, 3).map(article => <Link className="landing-article" to={`/learn/articles/${article.slug}`} key={article.slug}>
          {article.image && <img src={article.image} alt="" width="360" height="180" loading="lazy" decoding="async" />}
          <div>
            <small>{article.category} · {article.readingTime} мин</small>
            <h3>{article.shortTitle}</h3>
            <p>{article.description}</p>
            <span className="landing-inline">Читать <ArrowRight size={16} aria-hidden="true" /></span>
          </div>
        </Link>)}
      </div>
    </section>

    <nav className="landing-shell landing-more" aria-label="Другие разделы справочника">
      <Link to="/learn"><GraduationCap size={24} aria-hidden="true" /> База знаний <ArrowUpRight size={18} aria-hidden="true" /></Link>
      <Link to="/evidence"><BookOpen size={22} aria-hidden="true" /> Методика и источники <ArrowUpRight size={18} aria-hidden="true" /></Link>
    </nav>
  </div>
}
