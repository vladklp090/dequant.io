import { useCallback, useEffect, useReducer } from 'react'
import { mergeSnapshots, needsRefresh, readSnapshot, refreshOnlineModels, type OnlineSnapshot } from '../data/onlineModels'

const storageKey = 'aitbc-online-models-v1'
const snapshotUrl = `${import.meta.env.BASE_URL}data/online-models.json`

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
let pendingForce = false
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function publish(next: OnlineSnapshot) {
  snapshotState = next
  try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* The in-memory catalog is still available. */ }
  emit()
}

/**
 * Загружает публичный снимок `/data/online-models.json` (его обновляет хост,
 * например `npm run models:refresh`). Внешних запросов к Hugging Face здесь нет:
 * снимок мог устареть, но каталог остаётся отзывчивым и работает с последними
 * сохранёнными данными. Признак устаревания отдаётся в состоянии `stale`.
 */
async function loadPublicSnapshot(): Promise<void> {
  try {
    const reply = await fetch(snapshotUrl, { cache: 'no-store', signal: AbortSignal.timeout(4_000) })
    if (!reply.ok) return
    const incoming = readSnapshot(await reply.json())
    if (Object.keys(incoming).length) publish(mergeSnapshots(snapshotState, incoming))
  } catch { /* Оставляем локальный кэш, если публичный снимок недоступен. */ }
}

async function refreshShared(force = false): Promise<void> {
  if (inFlight) {
    // Если пользователь нажал «Обновить HF», пока в фоне шёл только запрос
    // публичного снимка, не теряем его действие — выполним после текущего.
    if (force) pendingForce = true
    return
  }
  inFlight = true
  const manual = force
  if (manual) messageState = ''
  // Фоновое обновление публичного снимка при уже сохранённом кэше не должно
  // показывать «Загружаем…» и прятать подсказку об устаревании.
  const showLoading = manual || Object.keys(snapshotState).length === 0
  if (showLoading) {
    loadingState = true
    emit()
  }
  try {
    await loadPublicSnapshot()
    // Внешнее обновление (запросы к Hugging Face Hub) — только по явному
    // действию пользователя: кнопка «Обновить HF» вызывает refresh(true).
    // При загрузке страницы, по таймеру и при возврате на вкладку оно не запускается.
    if (force) {
      const result = await refreshOnlineModels(snapshotState, true)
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
    if (pendingForce) {
      pendingForce = false
      void refreshShared(true)
    }
  }
}

function startSharedLoad() {
  if (started) return
  started = true
  // Один запрос публичного снимка на загрузку страницы. Никаких таймеров,
  // visibilitychange и online-обработчиков, которые дёргали бы внешний Hub.
  void refreshShared(false)
}

export function useOnlineModels() {
  const [, rerender] = useReducer((count: number) => count + 1, 0)

  useEffect(() => {
    listeners.add(rerender)
    startSharedLoad()
    return () => { listeners.delete(rerender) }
  }, [])

  const refresh = useCallback((force = false) => refreshShared(force), [])
  // Снимок устарел, если какого-то источника нет или ему больше 24 часов.
  // Автоматического внешнего обновления нет — ModelsPage показывает подсказку.
  const stale = needsRefresh(snapshotState)

  return { snapshot: snapshotState, loading: loadingState, message: messageState, stale, refresh }
}
