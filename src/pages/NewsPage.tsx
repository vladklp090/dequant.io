import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, ArrowUpRight, CalendarDays, X } from 'lucide-react'
import { Link } from 'react-router'
import { PageIntro } from '../components/PageIntro'
import { aiNews, type AINewsItem } from '../data/articles'

const sortedNews = [...aiNews].sort((a, b) => Date.parse(b.added) - Date.parse(a.added))

export default function NewsPage() {
  const [selected, setSelected] = useState<AINewsItem | null>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!selected) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelected(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [selected])

  return <>
    <PageIntro eyebrow="dequantLabs" title="Новости" description="Главное из мира ИИ за день и обновления справочника." />

    <section className="section news-section" aria-labelledby="daily-news-heading">
      <div className="news-section-head">
        <h2 id="daily-news-heading">Новости дня</h2>
        <p>Нажмите на карточку, чтобы прочитать новость полностью и открыть источники.</p>
      </div>
      <div className="news-card-grid">
        {sortedNews.map(item => <article className="news-card" key={item.slug}>
          <button type="button" className="news-card-button" onClick={() => setSelected(item)} aria-haspopup="dialog">
            <span className="kicker"><CalendarDays size={13} aria-hidden="true" /> Новость ИИ дня · <time dateTime={item.published}>{item.publishedLabel}</time></span>
            <h3>{item.title}</h3>
            <span className="news-card-subtitle">{item.subtitle}</span>
            <span className="news-card-summary">{item.summary}</span>
            <span className="news-card-more">Читать полностью <ArrowRight size={16} aria-hidden="true" /></span>
          </button>
        </article>)}
      </div>
    </section>

    <section className="section news-list news-updates" aria-labelledby="site-updates-heading">
      <div className="news-section-head">
        <h2 id="site-updates-heading">Обновления сайта</h2>
      </div>
      <article className="news-entry">
        <p className="kicker">Обновление сайта · <time dateTime="2026-12-16">16 декабря 2026</time></p>
        <h2>Статьи и локальный запуск — в «Базе знаний»</h2>
        <p>В одном месте собраны статьи, локальный запуск моделей, практика по языковым моделям и материалы по программированию. Начните с объяснений, готовых примеров или изучения языка.</p>
        <Link className="text-button" to="/learn">Открыть базу знаний <ArrowRight size={17} aria-hidden="true" /></Link>
      </article>
    </section>

    {selected && createPortal(
      <div className="news-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setSelected(null) }}>
        <article className="news-dialog" role="dialog" aria-modal="true" aria-labelledby="news-dialog-title">
          <button ref={closeRef} type="button" className="news-dialog-close" onClick={() => setSelected(null)} aria-label="Закрыть новость"><X size={20} /></button>
          <p className="kicker">Новость ИИ дня · <time dateTime={selected.published}>{selected.publishedLabel}</time></p>
          <h2 id="news-dialog-title">{selected.title}</h2>
          <p className="news-dialog-subtitle">{selected.subtitle}</p>
          <div className="news-dialog-body">
            {selected.paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
          </div>
          <section className="news-dialog-sources" aria-label="Источники">
            <p className="kicker">Источники</p>
            <ol>
              {selected.source.map(source => <li key={source.url}>
                <a href={source.url} target="_blank" rel="noreferrer">{source.label}<ArrowUpRight size={14} aria-hidden="true" /></a>
              </li>)}
            </ol>
          </section>
          <p className="kicker news-dialog-added"><CalendarDays size={13} aria-hidden="true" /> Добавлено на сайт: <time dateTime={selected.added}>{selected.addedLabel}</time></p>
        </article>
      </div>,
      document.body,
    )}
  </>
}
