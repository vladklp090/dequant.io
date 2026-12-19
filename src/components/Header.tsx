import { useState } from 'react'
import { Menu, Snowflake, Sun, X } from 'lucide-react'
import { Link, NavLink } from 'react-router'
import { AuthMenu } from './AuthMenu'
import { useTheme } from '../context/ThemeContext'

const navItems = [
  { label: 'Модели', to: '/models' },
  { label: 'Новости', to: '/news' },
  { label: 'База знаний', to: '/learn' },
  { label: 'Пожертвовать', to: '/donate' },
]

export function Header() {
  const [menuOpen, setMenuOpen] = useState(false)
  const { theme, toggleTheme } = useTheme()

  return (
    <header className="site-header">
      {/* HashRouter: обычный href="#main" сменил бы hash-маршрут на «main» и
          показал 404. Переводим фокус на <main> программно, без смены маршрута. */}
      <a
        className="skip-link"
        href="#main"
        onClick={event => {
          event.preventDefault()
          const main = document.getElementById('main')
          if (!main) return
          main.focus({ preventScroll: true })
          main.scrollIntoView({ block: 'start' })
        }}
      >К содержанию</a>
      <div className="topline">
        <Link className="brand" to="/" onClick={() => setMenuOpen(false)} aria-label="dequantLabs — главная">
          <span className="brand-mark" aria-hidden="true">
            <img src="/brand/dequantlabs-tile.png" alt="" width="36" height="36" decoding="async" />
          </span>
          <span className="brand-word">dequant<span>Labs</span></span>
        </Link>
        <nav className="desktop-nav" aria-label="Основная навигация">
          {navItems.map(item => <NavLink key={item.to} to={item.to} className={({ isActive }) => isActive ? 'active' : ''}>{item.label}</NavLink>)}
        </nav>
        <div className="header-actions">
          <AuthMenu />
          <button className="icon-button theme-toggle" onClick={toggleTheme} title={theme === 'winter' ? 'Включить светлую тему' : 'Включить зимнюю тему'} aria-label={theme === 'winter' ? 'Включить светлую тему' : 'Включить зимнюю тему'}>
            {theme === 'winter' ? <Sun size={19} /> : <Snowflake size={19} />}
          </button>
          <button className="icon-button mobile-menu-button" onClick={() => setMenuOpen(!menuOpen)} aria-expanded={menuOpen} aria-controls="mobile-navigation" aria-label={menuOpen ? 'Закрыть меню' : 'Открыть меню'}>
            {menuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>
      {menuOpen && <nav className="mobile-nav" id="mobile-navigation" aria-label="Мобильная навигация">
        {navItems.map(item => <NavLink key={item.to} to={item.to} onClick={() => setMenuOpen(false)} className={({ isActive }) => isActive ? 'active' : ''}>{item.label}</NavLink>)}
        <button onClick={toggleTheme}>{theme === 'winter' ? <Sun size={17} /> : <Snowflake size={17} />}{theme === 'winter' ? 'Светлая тема' : 'Зимняя тема'}</button>
      </nav>}
    </header>
  )
}
