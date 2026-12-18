/**
 * Базовый адрес API. На локальном сервере и через Tailscale Funnel сайт и API
 * живут на одном origin, поэтому по умолчанию пусто. На GitHub Pages (dequantlabs.ru)
 * статика отдаётся отдельно, а API калькулятора/помощника работает на ПК
 * владельца: адрес задаётся при сборке через VITE_API_BASE.
 */
const env = import.meta.env as unknown as Record<string, string | undefined>
const rawBase = env?.VITE_API_BASE ?? ''

export const API_BASE = rawBase.trim().replace(/\/+$/, '')

export function apiUrl(path: string): string {
  if (!API_BASE || !path.startsWith('/')) return path
  return `${API_BASE}${path}`
}
