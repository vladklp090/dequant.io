import { useCallback, useEffect, useState } from 'react'
import {
  getAuthProviders,
  getCurrentUser,
  logout as logoutRequest,
  notifyAuthChanged,
  onAuthChanged,
  type AuthProvider,
  type AuthUser,
} from '../lib/authClient'

/**
 * Состояние входа для UI (§7).
 *
 * Запрашивает /api/auth/providers и /api/auth/me с таймаутом. Если провайдеры
 * не настроены или сервер недоступен, status = 'unavailable'/'ready' с пустым
 * списком провайдеров — AuthMenu в этом случае ничего не рендерит, поэтому
 * нерабочих кнопок на сайте не появляется. Гостевые сценарии не зависят от хука.
 */

export type AuthStatus = 'loading' | 'ready' | 'unavailable'

export interface AuthState {
  status: AuthStatus
  providers: AuthProvider[]
  user: AuthUser | null
}

export interface UseAuthResult extends AuthState {
  /** Вход реально доступен: провайдеры настроены и сервер ответил. */
  enabled: boolean
  /** Перечитать состояние (например, после logout или ручного входа). */
  refresh: () => void
  /** Завершить сессию; возвращает true, если запрос logout прошёл успешно. */
  logout: () => Promise<boolean>
}

export function useAuth(): UseAuthResult {
  const [state, setState] = useState<AuthState>({ status: 'loading', providers: [], user: null })
  const [refreshKey, setRefreshKey] = useState(0)

  const refresh = useCallback(() => {
    setRefreshKey(current => current + 1)
  }, [])

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      const [providersResult, userResult] = await Promise.allSettled([getAuthProviders(), getCurrentUser()])
      if (cancelled) return
      if (providersResult.status !== 'fulfilled') {
        setState({ status: 'unavailable', providers: [], user: null })
        return
      }
      const providers = providersResult.value.providers
      const user = userResult.status === 'fulfilled' ? userResult.value : null
      setState({ status: 'ready', providers, user })
    }
    void run()
    const unsubscribe = onAuthChanged(refresh)
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [refreshKey, refresh])

  const logout = useCallback(async (): Promise<boolean> => {
    let ok = false
    try {
      await logoutRequest()
      ok = true
    } catch {
      // Сеть/CSRF: не притворяемся, что вышли — ниже перечитаем фактическое состояние.
      ok = false
    }
    // Уведомляем все хуки в окне; подписка этого хука перечитает /api/auth/me.
    notifyAuthChanged()
    return ok
  }, [])

  return {
    status: state.status,
    providers: state.providers,
    user: state.user,
    enabled: state.status === 'ready' && state.providers.length > 0,
    refresh,
    logout,
  }
}
