import { ArrowUp, BookOpen, Gauge, GitCompareArrows, HardDrive, Heart, Newspaper } from 'lucide-react'
import { Link } from 'react-router'

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="footer-main">
        <div>
          <Link className="footer-brand" to="/">
            <img src="/brand/dequantlabs-tile.png" alt="" width="32" height="32" decoding="async" />
            dequant<span>Labs</span>
          </Link>
          <p>Независимый справочник моделей, локальных инструментов и понятных инженерных практик. Проверяйте условия и источники перед покупкой.</p>
        </div>
        <nav aria-label="Разделы сайта">
          <Link to="/models"><GitCompareArrows size={16} /> Сравнение моделей</Link>
          <Link to="/news"><Newspaper size={16} /> Новости</Link>
          <Link to="/learn/local"><HardDrive size={16} /> Локальный запуск</Link>
          <Link to="/calculator"><Gauge size={16} /> Локальный калькулятор</Link>
          <Link to="/learn"><BookOpen size={16} /> База знаний</Link>
          <Link to="/donate"><Heart size={16} /> Пожертвовать</Link>
        </nav>
        <button className="back-top" onClick={() => window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })} aria-label="К началу страницы"><ArrowUp size={20} /></button>
      </div>
    </footer>
  )
}
