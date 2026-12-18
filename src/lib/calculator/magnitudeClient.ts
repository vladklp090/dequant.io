/**
 * Клиентские запросы к API настоящего калькулятора Magnitude.
 *
 * Сервер — единственный, кто запускает локальный CLI Magnitude; браузер только
 * запрашивает готовые JSON. При недоступном API/таймауте выбрасывается
 * `MagnitudeClientError` с понятным сообщением — без выдуманных результатов и
 * без подмены Magnitude справочной оценкой.
 */

import type {
  MagnitudeAssessRequest,
  MagnitudeAssessResponse,
  MagnitudeModelResponse,
  MagnitudeOverviewResponse,
  MagnitudeSearchResponse,
} from './magnitudeTypes.ts'
import { apiUrl } from '../apiBase.ts'

export class MagnitudeClientError extends Error {
  status: number | null
  code: string
  reason: string | null

  constructor(message: string, options: { status?: number | null; code?: string; reason?: string | null } = {}) {
    super(message)
    this.name = 'MagnitudeClientError'
    this.status = options.status ?? null
    this.code = options.code ?? 'magnitude_client_error'
    this.reason = options.reason ?? null
  }
}

interface FetchOptions {
  method?: 'GET' | 'POST'
  body?: unknown
  timeoutMs?: number
}

function extractError(payload: unknown): { code: string; message: string; reason: string | null } | null {
  if (!payload || typeof payload !== 'object') return null
  const record = payload as Record<string, unknown>
  const error = record.error
  if (!error || typeof error !== 'object') return null
  const errorRecord = error as Record<string, unknown>
  const message = typeof errorRecord.message === 'string' && errorRecord.message.trim() ? errorRecord.message : 'Сервер вернул ошибку.'
  const code = typeof errorRecord.code === 'string' ? errorRecord.code : 'magnitude_error'
  const reason = typeof errorRecord.reason === 'string' ? errorRecord.reason : null
  return { code, message, reason }
}

/** Общий JSON-запрос с таймаутом; ошибки API разбираются в MagnitudeClientError. */
export async function fetchMagnitudeJson<T>(url: string, options: FetchOptions = {}): Promise<T> {
  const controller = new AbortController()
  let timedOut = false
  const timeoutMs = options.timeoutMs ?? 30_000
  const timer = globalThis.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  let response: Response
  try {
    response = await fetch(apiUrl(url), {
      method: options.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      signal: controller.signal,
    })
  } catch {
    if (timedOut) {
      throw new MagnitudeClientError(`Сервер не ответил вовремя (${Math.round(timeoutMs / 1000)} с). Попробуйте ещё раз или откройте справочный расчёт.`, { code: 'client_timeout' })
    }
    throw new MagnitudeClientError('Сервер недоступен: не удалось подключиться к API калькулятора. Настоящий расчёт Magnitude возможен только через сервер с установленным Magnitude CLI.', {
      code: 'network_error',
    })
  } finally {
    globalThis.clearTimeout(timer)
  }

  let payload: unknown = null
  let parseFailed = false
  try {
    payload = await response.json()
  } catch {
    parseFailed = true
  }

  if (!response.ok) {
    const parsed = extractError(payload)
    if (parsed) {
      throw new MagnitudeClientError(parsed.message, {
        status: response.status,
        code: parsed.code,
        reason: parsed.reason,
      })
    }
    throw new MagnitudeClientError(
      parseFailed
        ? `Сервер вернул код ${response.status} и не-JSON ответ.`
        : `Сервер вернул код ${response.status}.`,
      { status: response.status },
    )
  }
  if (parseFailed) {
    throw new MagnitudeClientError('Сервер вернул неожиданный ответ (не JSON).', { status: response.status, code: 'bad_response' })
  }
  return payload as T
}

export function fetchMagnitudeOverview(options: { timeoutMs?: number } = {}): Promise<MagnitudeOverviewResponse> {
  return fetchMagnitudeJson<MagnitudeOverviewResponse>('/api/calculator/magnitude/overview', { timeoutMs: options.timeoutMs ?? 25_000 })
}

export function fetchMagnitudeModel(repo: string, options: { timeoutMs?: number } = {}): Promise<MagnitudeModelResponse> {
  return fetchMagnitudeJson<MagnitudeModelResponse>(`/api/calculator/magnitude/model?repo=${encodeURIComponent(repo)}`, {
    timeoutMs: options.timeoutMs ?? 55_000,
  })
}

export function fetchMagnitudeSearch(query: string, options: { timeoutMs?: number; limit?: number } = {}): Promise<MagnitudeSearchResponse> {
  return fetchMagnitudeJson<MagnitudeSearchResponse>(
    `/api/calculator/magnitude/search?q=${encodeURIComponent(query)}&limit=${options.limit ?? 6}`,
    { timeoutMs: options.timeoutMs ?? 35_000 },
  )
}

export function assessWithMagnitude(request: MagnitudeAssessRequest, options: { timeoutMs?: number } = {}): Promise<MagnitudeAssessResponse> {
  return fetchMagnitudeJson<MagnitudeAssessResponse>('/api/calculator/magnitude/assess', {
    method: 'POST',
    body: request,
    timeoutMs: options.timeoutMs ?? 60_000,
  })
}
