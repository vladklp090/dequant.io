/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

export type SiteTheme = 'classic' | 'winter'
interface ThemeValue { theme: SiteTheme; toggleTheme: () => void }
const ThemeContext = createContext<ThemeValue | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<SiteTheme>(() => localStorage.getItem('aitbc-theme') === 'classic' ? 'classic' : 'winter')
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.style.colorScheme = theme === 'winter' ? 'dark' : 'light'
    localStorage.setItem('aitbc-theme', theme)
    const meta = document.querySelector('meta[name="theme-color"]')
    meta?.setAttribute('content', theme === 'winter' ? '#0c241f' : '#c0392b')
  }, [theme])
  const value = useMemo(() => ({ theme, toggleTheme: () => setTheme(current => current === 'winter' ? 'classic' : 'winter') }), [theme])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme() {
  const value = useContext(ThemeContext)
  if (!value) throw new Error('useTheme must be used inside ThemeProvider')
  return value
}
