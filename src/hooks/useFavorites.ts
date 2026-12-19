import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AuthRequestError,
  getCurrentUser,
  getFavorites,
  onAuthChanged,
  putFavorites,
  type AuthUser,
} from '../lib/authClient'

/**
 * Избранное dequantLabs (§7).
 *
 * Гости работают ровно как раньше: список хранится в localStorage
 * (`dequant-favorites`) и не требует сервера. При активной сессии локальный
 * список объединяется с серверным (GET/PUT /api/me/favorites), а переключения
 * отправляются на сервер. Если сервер недоступен или вход выключен, localStorage
 * продолжает работать — данные не теряются. Формат uid не меняется:
 * `editorial:<id>` и `online:<lower-id>` совпадают с models.id в БД.
 */

const STORAGE_KEY = 'dequant-favorites'

function readFavorites(): string[] {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (!saved) return []
    const parsed: unknown = JSON.parse(saved)
    return Array.isArray(parsed) ? [...new Set(parsed.filter((item): item is string => typeof item === 'string' && item.length > 0))] : []
  } catch {
    return []
  }
}

function persistFavorites(items: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items))
  } catch {
    /* localStorage can be unavailable */
  }
}

function sameList(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

interface SaveResult {
  saved: string[] | null
  /**
   * id, которые сервер отверг как отсутствующие в каталоге (устаревшие локальные
   * записи или ещё не заполненный каталог). Из локального списка они НЕ удаляются:
   * localStorage гостя не должен терять данные из-за состояния сервера.
   */
  skipped: string[]
}

export function useFavorites() {
  const [favorites, setFavorites] = useState<string[]>(readFavorites)
  const favoritesRef = useRef<string[]>(favorites)
  const userRef = useRef<AuthUser | null>(null)
  const readyRef = useRef(false)
  const generationRef = useRef(0)
  const queueRef = useRef<Promise<void>>(Promise.resolve())
  const mountedRef = useRef(true)

  const applyFavorites = useCallback((next: string[]) => {
    const uniqueNext = [...new Set(next)]
    favoritesRef.current = uniqueNext
    setFavorites(uniqueNext)
    persistFavorites(uniqueNext)
  }, [])

  /**
   * PUT списка с пропуском устаревших uid: сервер отвечает 400 unknown_model_ids,
   * такие id исключаются из отправляемого набора (но остаются локально), и
   * сохранение повторяется с валидной частью (до 4 попыток).
   */
  const putWithCleanup = useCallback(async (ids: string[]): Promise<SaveResult> => {
    let current = ids
    const skipped: string[] = []
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        const saved = await putFavorites(current)
        return { saved, skipped }
      } catch (error) {
        if (error instanceof AuthRequestError && error.status === 400 && error.unknownModelIds?.length) {
          const unknown = new Set(error.unknownModelIds)
          const next = current.filter(id => !unknown.has(id))
          if (next.length === current.length) throw error
          current = next
          for (const id of unknown) if (!skipped.includes(id)) skipped.push(id)
          continue
        }
        throw error
      }
    }
    throw new Error('favorites_sync_failed')
  }, [])

  /** Последовательная отправка переключений: каждое следующее отправляет актуальный список. */
  const enqueueSave = useCallback((next: string[]) => {
    queueRef.current = queueRef.current.then(async () => {
      if (!mountedRef.current || !userRef.current) return
      try {
        const result = await putWithCleanup(next)
        if (result.saved === null) {
          // Сессия истекла: остаёмся в гостевом режиме, локальный список сохранён.
          userRef.current = null
        }
      } catch {
        // Сеть/сервер недоступны: localStorage уже обновлён; актуальный список
        // уйдёт при следующем переключении или после перезагрузки.
      }
    })
    return queueRef.current
  }, [putWithCleanup])

  /** Объединяет локальное избранное с серверным для активной сессии. */
  const syncWithServer = useCallback(async () => {
    const generation = generationRef.current + 1
    generationRef.current = generation
    readyRef.current = false

    const isCurrent = () => mountedRef.current && generation === generationRef.current

    let user: AuthUser | null = null
    try {
      user = await getCurrentUser()
    } catch {
      user = null
    }
    if (!isCurrent()) return
    userRef.current = user
    if (!user) return

    let serverIds: string[] | null = null
    try {
      serverIds = await getFavorites()
    } catch {
      // Сервер недоступен: остаёмся в локальном режиме, ничего не затираем.
      return
    }
    if (!isCurrent()) return
    if (serverIds === null) {
      // 401/404 — сессия недействительна или вход выключен.
      userRef.current = null
      return
    }

    // Объединяем: локальные (включая переключения во время запроса) + серверные.
    const merged = [...new Set([...favoritesRef.current, ...serverIds])]
    if (!sameList(merged, favoritesRef.current)) applyFavorites(merged)

    let saved: string[] | null = merged
    let skipped: string[] = []
    if (!sameList(merged, serverIds)) {
      try {
        const result = await putWithCleanup(merged)
        saved = result.saved
        skipped = result.skipped
      } catch {
        // Сеть упала после успешного GET: серверный список не тронут; объединение
        // сохранено локально, а следующее переключение отправит актуальный список.
        if (isCurrent()) readyRef.current = true
        return
      }
      if (!isCurrent()) return
      if (saved === null) {
        userRef.current = null
        return
      }
    }

    // Готовность выставляем ДО финальной сверки: иначе клик, попавший в окно
    // между снимком favoritesRef и установкой readyRef, мог не отправиться на
    // сервер (переключатель видел readyRef=false). Очередь enqueueSave
    // сериализует такие сохранения с текущей сверкой.
    readyRef.current = true
    // Переключения, сделанные во время синхронизации, не должны потеряться.
    // Локальные устаревшие uid (skipped) сохраняются локально и не считаются расхождением.
    const current = [...new Set(favoritesRef.current)]
    const syncedSet = new Set([...(saved ?? []), ...skipped])
    const inSync = current.length === syncedSet.size && current.every(id => syncedSet.has(id))
    if (!inSync) {
      try {
        const result = await putWithCleanup(current)
        if (result.saved === null) {
          userRef.current = null
          return
        }
      } catch {
        // Повторим при следующем переключении.
      }
      if (!isCurrent()) return
    }
  }, [applyFavorites, putWithCleanup])

  useEffect(() => {
    mountedRef.current = true
    void syncWithServer()
    const unsubscribe = onAuthChanged(() => {
      void syncWithServer()
    })
    return () => {
      mountedRef.current = false
      generationRef.current += 1
      unsubscribe()
    }
  }, [syncWithServer])

  const toggleFavorite = useCallback((uid: string) => {
    const current = favoritesRef.current
    const next = current.includes(uid) ? current.filter(item => item !== uid) : [...current, uid]
    applyFavorites(next)
    if (userRef.current && readyRef.current) void enqueueSave(next)
  }, [applyFavorites, enqueueSave])

  return { favorites, toggleFavorite }
}
