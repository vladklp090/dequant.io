import { SmartSearch } from './SmartSearch'

export function Hero() {
  return <section className="landing-hero" aria-labelledby="landing-title">
    <div className="landing-shell landing-hero-layout">
      <div className="landing-hero-content">
        <h1 id="landing-title">Выберите ИИ <em>под свою задачу</em></h1>
        <SmartSearch />
      </div>
    </div>
  </section>
}
