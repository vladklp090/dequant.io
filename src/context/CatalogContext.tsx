/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { models as bundledModels, type AIModel } from '../data/models'

export interface CatalogFeed {
  schemaVersion: number
  verifiedAt: string
  models: AIModel[]
}

type SyncStatus = 'idle' | 'loading' | 'success' | 'error'

interface CatalogContextValue {
  models: AIModel[]
  setModels: (models: AIModel[]) => void
  resetCatalog: () => void
  remoteUrl: string
  setRemoteUrl: (url: string) => void
  autoDaily: boolean
  setAutoDaily: (enabled: boolean) => void
  lastChecked: string | null
  syncStatus: SyncStatus
  syncMessage: string
  refreshCatalog: (url?: string) => Promise<boolean>
}

const CatalogContext = createContext<CatalogContextValue | null>(null)
const DAY = 24 * 60 * 60 * 1000

function readModels(): AIModel[] {
  try {
    const saved = localStorage.getItem('aitbc-catalog')
    if (!saved) return bundledModels
    const parsed = JSON.parse(saved)
    return Array.isArray(parsed) && parsed.length ? parsed : bundledModels
  } catch { return bundledModels }
}

function validCatalog(value: unknown): value is CatalogFeed | AIModel[] {
  const list = Array.isArray(value) ? value : (value as CatalogFeed)?.models
  return Array.isArray(list) && list.length > 0 && list.every(model =>
    model && typeof model.id === 'string' && typeof model.company === 'string' &&
    typeof model.name === 'string' && model.scores && model.modalities && model.engines && Array.isArray(model.sources),
  )
}

export function CatalogProvider({ children }: { children: ReactNode }) {
  const [models, setModelsState] = useState<AIModel[]>(readModels)
  const [remoteUrl, setRemoteUrlState] = useState(() => localStorage.getItem('aitbc-feed-url') || '')
  const [autoDaily, setAutoDailyState] = useState(() => localStorage.getItem('aitbc-auto-daily') !== 'false')
  const [lastChecked, setLastChecked] = useState<string | null>(() => localStorage.getItem('aitbc-last-check'))
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle')
  const [syncMessage, setSyncMessage] = useState('Используется встроенный проверенный срез.')

  const setModels = useCallback((next: AIModel[]) => {
    setModelsState(next)
    localStorage.setItem('aitbc-catalog', JSON.stringify(next))
  }, [])

  const resetCatalog = useCallback(() => {
    setModels(bundledModels)
    setSyncStatus('success')
    setSyncMessage('Восстановлен встроенный срез от 11 декабря 2026.')
  }, [setModels])

  const setRemoteUrl = useCallback((url: string) => {
    setRemoteUrlState(url)
    localStorage.setItem('aitbc-feed-url', url)
  }, [])

  const setAutoDaily = useCallback((enabled: boolean) => {
    setAutoDailyState(enabled)
    localStorage.setItem('aitbc-auto-daily', String(enabled))
  }, [])

  const refreshCatalog = useCallback(async (url?: string) => {
    const source = (url ?? remoteUrl) || `${import.meta.env.BASE_URL}data/models.json`
    setSyncStatus('loading')
    setSyncMessage('Проверяем структуру и свежесть каталога…')
    try {
      const response = await fetch(source, { cache: 'no-store' })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const payload: unknown = await response.json()
      if (!validCatalog(payload)) throw new Error('Схема каталога не совпадает с dequantLabs')
      const next = Array.isArray(payload) ? payload : payload.models
      setModels(next)
      const checked = new Date().toISOString()
      setLastChecked(checked)
      localStorage.setItem('aitbc-last-check', checked)
      setSyncStatus('success')
      setSyncMessage(`Каталог обновлён: ${next.length} моделей. Рейтинг пересчитан автоматически.`)
      return true
    } catch (error) {
      setSyncStatus('error')
      setSyncMessage(`Не удалось обновить: ${error instanceof Error ? error.message : 'ошибка сети'}. Текущие данные сохранены.`)
      return false
    }
  }, [remoteUrl, setModels])

  const autoDailyRef = useRef(autoDaily)
  autoDailyRef.current = autoDaily
  const lastCheckedRef = useRef(lastChecked)
  lastCheckedRef.current = lastChecked
  const refreshRef = useRef(refreshCatalog)
  refreshRef.current = refreshCatalog

  useEffect(() => {
    const check = () => {
      if (!autoDailyRef.current || !remoteUrl) return
      const last = lastCheckedRef.current ? new Date(lastCheckedRef.current).getTime() : 0
      if (Date.now() - last >= DAY) void refreshRef.current()
    }
    const timer = window.setTimeout(check, 900)
    const interval = window.setInterval(check, 60 * 60 * 1000)
    return () => { window.clearTimeout(timer); window.clearInterval(interval) }
  }, [remoteUrl])

  const value = useMemo(() => ({ models, setModels, resetCatalog, remoteUrl, setRemoteUrl, autoDaily, setAutoDaily, lastChecked, syncStatus, syncMessage, refreshCatalog }), [models, setModels, resetCatalog, remoteUrl, setRemoteUrl, autoDaily, setAutoDaily, lastChecked, syncStatus, syncMessage, refreshCatalog])
  return <CatalogContext.Provider value={value}>{children}</CatalogContext.Provider>
}

export function useCatalog() {
  const value = useContext(CatalogContext)
  if (!value) throw new Error('useCatalog must be used inside CatalogProvider')
  return value
}
