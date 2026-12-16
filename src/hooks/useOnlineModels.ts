import { useCallback, useEffect, useRef, useState } from 'react'
import { mergeSnapshots, needsRefresh, readSnapshot, refreshOnlineModels, type OnlineSnapshot } from '../data/onlineModels'

const storageKey = 'aitbc-online-models-v1'

function cachedSnapshot() {
  try { return readSnapshot(JSON.parse(localStorage.getItem(storageKey) ?? '{}')) }
  catch { return {} }
}

export function useOnlineModels() {
  const [snapshot, setSnapshot] = useState<OnlineSnapshot>(cachedSnapshot)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const current = useRef(snapshot)
  const inFlight = useRef(false)

  const refresh = useCallback(async (force = false) => {
    if (inFlight.current) return
    inFlight.current = true
    setLoading(true)
    setMessage('')
    const publish = (next: OnlineSnapshot) => {
      current.current = next
      setSnapshot(next)
      try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* The in-memory catalog is still available. */ }
    }

    try {
      // The public snapshot also allows a scheduled host-side refresh.
      try {
        const reply = await fetch(`${import.meta.env.BASE_URL}data/online-models.json`, {
          cache: 'no-store', signal: AbortSignal.timeout(4_000),
        })
        if (reply.ok) publish(mergeSnapshots(current.current, readSnapshot(await reply.json())))
      } catch { /* Try the upstream sources directly. */ }

      if (force || needsRefresh(current.current)) {
        const result = await refreshOnlineModels(current.current, force)
        if (result.updated) publish(result.snapshot)
        if (result.failures.length) {
          setMessage(result.updated
            ? 'Часть источников недоступна. Показываем также данные последнего успешного обновления.'
            : 'Обновление не удалось. Показываем сохранённые данные, если они есть.')
        }
      }
    } finally {
      inFlight.current = false
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible' && needsRefresh(current.current)) void refresh()
    }
    check()
    const timer = window.setInterval(check, 60 * 60 * 1000)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('online', check)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('online', check)
    }
  }, [refresh])

  return { snapshot, loading, message, refresh }
}
