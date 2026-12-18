import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, LogIn, LogOut, UserRound } from 'lucide-react'
import { useAuth } from '../hooks/useAuth'
import { loginUrl } from '../lib/authClient'
import './AuthMenu.css'

/**
 * Минимальное меню входа в шапке (§7).
 *
 * Показывается только когда сервер доступен и настроен хотя бы один
 * OIDC-провайдер (иначе возвращает null — никаких нерабочих кнопок).
 *  - не вошёл: «Войти» (один провайдер — прямая ссылка; несколько — меню со ссылками
 *    /api/auth/login/<id>?next=<текущий путь>);
 *  - вошёл: имя и «Выйти» (на узких экранах — компактная кнопка профиля с меню).
 * Вход — полная навигация на сервер (редирект через провайдера), не SPA-переход.
 */
export function AuthMenu() {
  const { status, providers, user, logout } = useAuth()
  const [menuOpen, setMenuOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuId = useId()

  const closeMenu = useCallback((restoreFocus = false) => {
    setMenuOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }, [])

  useEffect(() => {
    if (!menuOpen) return
    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && event.target instanceof Node && !rootRef.current.contains(event.target)) closeMenu()
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeMenu(true)
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [menuOpen, closeMenu])

  const handleLogout = useCallback(async () => {
    if (busy) return
    setBusy(true)
    try {
      await logout()
    } finally {
      setBusy(false)
      setMenuOpen(false)
    }
  }, [busy, logout])

  // Пока состояние не загружено или вход не настроен — ничего не рендерим.
  if (status !== 'ready') return null
  if (!user && providers.length === 0) return null

  if (user) {
    return (
      <div className={`auth-menu${menuOpen ? ' auth-menu--open' : ''}`} ref={rootRef}>
        <span className="auth-user auth-desktop-only" title={user.email ?? user.name}>
          {user.avatarUrl
            ? <img className="auth-avatar" src={user.avatarUrl} alt="" referrerPolicy="no-referrer" />
            : <span className="auth-avatar auth-avatar--fallback" aria-hidden="true"><UserRound size={15} /></span>}
          <span className="auth-user-name">{user.name}</span>
        </span>
        <button
          type="button"
          className="auth-button auth-desktop-only"
          onClick={handleLogout}
          disabled={busy}
          aria-busy={busy}
        >
          <LogOut size={15} aria-hidden="true" />
          <span>{busy ? 'Выходим…' : 'Выйти'}</span>
        </button>
        <button
          type="button"
          ref={triggerRef}
          className="auth-icon-button auth-mobile-only"
          aria-label={`Профиль: ${user.name}. Открыть меню`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuId}
          onClick={() => setMenuOpen(open => !open)}
        >
          {user.avatarUrl
            ? <img className="auth-avatar" src={user.avatarUrl} alt="" referrerPolicy="no-referrer" />
            : <UserRound size={18} aria-hidden="true" />}
        </button>
        {menuOpen && (
          <div className="auth-popover auth-popover--user auth-mobile-only" id={menuId} role="menu" aria-label="Профиль">
            <div className="auth-menu-meta">
              <span className="auth-menu-name">{user.name}</span>
              {user.email && <span className="auth-menu-email">{user.email}</span>}
              <span className="auth-menu-note">Избранное синхронизируется с сервером</span>
            </div>
            <button type="button" role="menuitem" className="auth-menu-item" onClick={handleLogout} disabled={busy}>
              <LogOut size={15} aria-hidden="true" />
              <span>{busy ? 'Выходим…' : 'Выйти'}</span>
            </button>
          </div>
        )}
      </div>
    )
  }

  if (providers.length === 1) {
    const provider = providers[0]
    return (
      <div className="auth-menu" ref={rootRef}>
        <a className="auth-button" href={loginUrl(provider.id)} aria-label={`Войти через ${provider.label}`}>
          <LogIn size={15} aria-hidden="true" />
          <span>Войти</span>
        </a>
      </div>
    )
  }

  return (
    <div className="auth-menu" ref={rootRef}>
      <button
        type="button"
        ref={triggerRef}
        className="auth-button"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuId}
        onClick={() => setMenuOpen(open => !open)}
      >
        <LogIn size={15} aria-hidden="true" />
        <span>Войти</span>
        <ChevronDown className="auth-caret" size={14} aria-hidden="true" />
      </button>
      {menuOpen && (
        <div className="auth-popover" id={menuId} role="menu" aria-label="Способы входа">
          <span className="auth-popover-title">Вход через OpenID Connect</span>
          {providers.map(provider => (
            <a
              key={provider.id}
              role="menuitem"
              className="auth-menu-item"
              href={loginUrl(provider.id)}
              onClick={() => setMenuOpen(false)}
            >
              <LogIn size={15} aria-hidden="true" />
              <span>Войти через {provider.label}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  )
}
