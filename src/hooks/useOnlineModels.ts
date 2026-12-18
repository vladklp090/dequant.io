import { useCallback, useEffect, useReducer } from 'react'
import { mergeSnapshots, needsRefresh, readSnapshot, refreshOnlineModels, type OnlineSnapshot } from '../data/onlineModels'

const storageKey = 'aitbc-online-models-v1'

function cachedSnapshot(): OnlineSnapshot {
  try { return readSnapshot(JSON.parse(localStorage.getItem(storageKey) ?? '{}')) }
  catch { return {} }
}

// Общее состояние онлайн-снимка для всех компонентов (главная, каталог, трей
// сравнения, диалог сравнения). Раньше каждый вызов хука держал свою копию:
// трей и диалог могли не видеть выбранную онлайн-модель до собственной загрузки.
let snapshotState: OnlineSnapshot = cachedSnapshot()
let loadingState = Object.keys(snapshotState).length === 0
let messageState = ''
let inFlight = false
let started = false
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function publish(next: OnlineSnapshot) {
  snapshotState = next
  try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* The in-memory catalog is still available. */ }
  emit()
}

async function refreshShared(force = false): Promise<void> {
  if (inFlight) return
  inFlight = true
  loadingState = true
  messageState = ''
  emit()
  try {
    // The public snapshot also allows a scheduled host-side refresh.
    try {
      const reply = await fetch(`${import.meta.env.BASE_URL}data/online-models.json`, {
        cache: 'no-store', signal: AbortSignal.timeout(4_000),
      })
      if (reply.ok) publish(mergeSnapshots(snapshotState, readSnapshot(await reply.json())))
    } catch { /* Try the upstream sources directly. */ }

    if (force || needsRefresh(snapshotState)) {
      const result = await refreshOnlineModels(snapshotState, force)
      if (result.updated) publish(result.snapshot)
      if (result.failures.length) {
        messageState = result.updated
          ? 'Часть источников недоступна. Показываем также данные последнего успешного обновления.'
          : 'Обновление не удалось. Показываем сохранённые данные, если они есть.'
      }
    }
  } finally {
    inFlight = false
    loadingState = false
    emit()
  }
}

function startSharedRefresh() {
  if (started) return
  started = true
  const check = () => {
    if (document.visibilityState === 'visible' && needsRefresh(snapshotState)) void refreshShared()
  }
  check()
  window.setInterval(check, 60 * 60 * 1000)
  document.addEventListener('visibilitychange', check)
  window.addEventListener('online', check)
}

export function useOnlineModels() {
  const [, rerender] = useReducer((count: number) => count + 1, 0)

  useEffect(() => {
    listeners.add(rerender)
    startSharedRefresh()
    return () => { listeners.delete(rerender) }
  }, [])

  const refresh = useCallback((force = false) => refreshShared(force), [])

  return { snapshot: snapshotState, loading: loadingState, message: messageState, refresh }
}
