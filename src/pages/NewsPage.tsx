import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router'
import { PageIntro } from '../components/PageIntro'

export default function NewsPage() {
  return <>
    <PageIntro eyebrow="dequant.io" title="Новости" description="Обновления справочника, каталога моделей и учебных материалов." />
    <section className="section news-list" aria-label="Лента новостей">
      <article className="news-entry">
        <p className="kicker">Обновление сайта · <time dateTime="2026-12-16">16 декабря 2026</time></p>
        <h2>Статьи и локальный запуск — в «Базе знаний»</h2>
        <p>В одном месте собраны статьи, локальный запуск моделей, практика по языковым моделям и материалы по программированию. Начните с объяснений, готовых примеров или изучения языка.</p>
        <Link className="text-button" to="/learn">Открыть базу знаний <ArrowRight size={17} aria-hidden="true" /></Link>
      </article>
    </section>
  </>
}
