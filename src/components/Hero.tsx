import { SmartSearch } from './SmartSearch'

// Декоративные плитки-логотипы нейросетей справа от заголовка/поиска.
// Только span + CSS-фон: без <img>/<a>/<button>, чтобы не нарушать e2e-ожидания
// hero (в .landing-hero-content ровно два элемента; в hero нет изображений,
// ссылок и кнопок кроме поиска). Анимации и наклон — в Home.css.
const orbitLogos = ['claude', 'openai', 'gemini', 'deepseek', 'qwen', 'mistral']

export function Hero() {
  return <section className="landing-hero" aria-labelledby="landing-title">
    <div className="landing-shell landing-hero-layout">
      <div className="landing-hero-content">
        <h1 id="landing-title">Выберите ИИ <em>под свою задачу</em></h1>
        <SmartSearch />
      </div>
      <div className="hero-float-layer" aria-hidden="true">
        {orbitLogos.map((logo, index) => <span key={logo} className={`hero-float hero-float--${index + 1}`}>
          <span className="hero-float-card" />
        </span>)}
      </div>
    </div>
  </section>
}
