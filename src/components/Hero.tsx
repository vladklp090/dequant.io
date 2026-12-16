import { ArrowRight, ArrowUpRight, HardDrive } from 'lucide-react'
import { Link } from 'react-router'
import { CursorGlyphField } from './CursorGlyphField'

export function Hero() {
  return <section className="landing-hero" aria-labelledby="landing-title">
    <CursorGlyphField />
    <div className="landing-shell landing-hero-layout">
      <div className="landing-hero-content">
        <h1 id="landing-title">Выберите ИИ<br /> <em>под свою задачу</em></h1>
        <p>Сравните модели по бенчмаркам, найдите инструменты для текста, речи и 3D или запустите модель на своём компьютере.</p>
        <div className="landing-actions">
          <Link className="landing-button landing-button-primary" to="/models">
            Открыть каталог <ArrowRight size={19} aria-hidden="true" />
          </Link>
          <Link className="landing-button landing-button-secondary" to="/learn/local">
            Запустить локально
          </Link>
        </div>
      </div>
      <figure className="landing-visual">
        <img src={`${import.meta.env.BASE_URL}images/articles/local-formats.jpg`} alt="SSD и жёсткие диски — накопители для локальных моделей" width="1100" height="825" fetchPriority="high" />
        <figcaption className="landing-photo-links">
          <Link to="/learn/articles/local-model-formats" className="landing-photo-action">
            <HardDrive size={19} aria-hidden="true" /> Форматы локальных моделей <ArrowUpRight size={17} aria-hidden="true" />
          </Link>
          <a href="https://www.pexels.com/photo/35147150/" target="_blank" rel="noreferrer" aria-label="Источник фотографии на Pexels" className="landing-photo-credit">Фото с Pexels</a>
        </figcaption>
      </figure>
    </div>
  </section>
}
