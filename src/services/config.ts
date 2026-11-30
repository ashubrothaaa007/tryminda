import { useEffect, useState } from 'react'

function sanitizePublicEnv(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (!s) return ''
  if (/^(your[_-]|replace[_-]|placeholder|changeme|example|<.*>)/i.test(s)) return ''
  if (s.includes('your-project-ref.supabase.co') || s.includes('your_supabase_')) return ''
  return s
}

export const SUPABASE_URL: string =
  sanitizePublicEnv(import.meta.env.VITE_SUPABASE_URL).replace(/\/$/, '')

export const SUPABASE_PUBLISHABLE_KEY: string =
  sanitizePublicEnv(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY)

export const isSupabaseClientConfigured = (): boolean =>
  Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY)

/**
 * Resolves the Edge Function base URL:
 * 1) Explicit `VITE_MINDA_API_URL` override when provided
 * 2) Hosted/Local Supabase Edge Functions `${VITE_SUPABASE_URL}/functions/v1` when configured
 * 3) Same-origin `/functions/v1` served locally by Vite/Docker middleware (or graceful Demo Mode fallback)
 */
export const API_BASE: string =
  sanitizePublicEnv(import.meta.env.VITE_MINDA_API_URL).replace(/\/$/, '') ||
  (SUPABASE_URL ? `${SUPABASE_URL}/functions/v1` : '/functions/v1')

let sessionTokenProvider: (() => string | null) | null = null

export function registerSessionTokenProvider(fn: () => string | null): void {
  sessionTokenProvider = fn
}

export function getActiveAccessToken(): string | null {
  return sessionTokenProvider ? sessionTokenProvider() : null
}

/**
 * Builds safe request headers for Supabase Edge Functions.
 * Uses the signed-in user's JWT when authenticated, or the public publishable key in Guest Mode.
 * Private provider secrets (SARVAM_API_KEY, GEMINI_API_KEY) NEVER touch browser bundles.
 */
export function getEdgeHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) }
  const token = getActiveAccessToken() || SUPABASE_PUBLISHABLE_KEY
  if (SUPABASE_PUBLISHABLE_KEY) {
    headers['apikey'] = SUPABASE_PUBLISHABLE_KEY
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`
  }
  return headers
}

export type Engine = 'cloud' | 'browser' | 'demo'

export interface BackendHealth {
  reachable: boolean
  runtime: 'supabase-edge' | 'local-proxy' | 'demo'
  mode: 'cloud' | 'hybrid' | 'demo'
  sarvamConfigured: boolean
  geminiConfigured: boolean
  supabaseConfigured: boolean
  sttModel: string
  ttsModel: string
  geminiModel: string
  maxRecordingSeconds: number
  maxAudioBytes: number
  browserFallbackEnabled: boolean
  localEvaluationEnabled: boolean
}

const DEFAULT_HEALTH: BackendHealth = {
  reachable: false,
  runtime: isSupabaseClientConfigured() ? 'supabase-edge' : 'demo',
  mode: 'demo',
  sarvamConfigured: false,
  geminiConfigured: false,
  supabaseConfigured: isSupabaseClientConfigured(),
  sttModel: 'saaras:v4',
  ttsModel: 'bulbul:v4-flash',
  geminiModel: 'gemini-3.5-flash-lite',
  maxRecordingSeconds: 15,
  maxAudioBytes: 2_000_000,
  browserFallbackEnabled: true,
  localEvaluationEnabled: true,
}

let cachedHealth: BackendHealth | null = null
let inflightHealth: Promise<BackendHealth> | null = null

export function getCachedBackendHealth(): BackendHealth {
  return cachedHealth ?? DEFAULT_HEALTH
}

export async function fetchBackendHealth(force = false): Promise<BackendHealth> {
  if (cachedHealth && !force) return cachedHealth
  if (inflightHealth && !force) return inflightHealth

  inflightHealth = (async () => {
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 3500)
      const res = await fetch(`${API_BASE}/health`, {
        method: 'GET',
        headers: getEdgeHeaders(),
        signal: controller.signal,
      })
      clearTimeout(timer)
      if (!res.ok) throw new Error(`health ${res.status}`)

      const data = (await res.json()) as {
        runtime?: string
        mode?: 'cloud' | 'hybrid' | 'demo'
        providers?: {
          sarvam?: { configured?: boolean; sttModel?: string; ttsModel?: string }
          sarvamStt?: { configured?: boolean; model?: string }
          sarvamTts?: { configured?: boolean; model?: string }
          gemini?: { configured?: boolean; model?: string }
          supabase?: { configured?: boolean }
        }
        limits?: { maxRecordingSeconds?: number; maxAudioBytes?: number }
        features?: { browserFallback?: boolean; localEvaluation?: boolean }
        fallbacks?: { browserSpeech?: boolean; localEvaluation?: boolean }
      }

      const sarvamConfigured = Boolean(
        data.providers?.sarvamStt?.configured ??
        data.providers?.sarvamTts?.configured ??
        data.providers?.sarvam?.configured,
      )
      const geminiConfigured = Boolean(data.providers?.gemini?.configured)
      const supabaseConfigured = Boolean(data.providers?.supabase?.configured ?? isSupabaseClientConfigured())
      const runtime: BackendHealth['runtime'] =
        data.runtime === 'supabase-edge'
          ? 'supabase-edge'
          : sarvamConfigured || geminiConfigured
            ? 'local-proxy'
            : 'demo'
      const mode: BackendHealth['mode'] =
        data.mode ?? (sarvamConfigured && geminiConfigured ? 'cloud' : sarvamConfigured || geminiConfigured ? 'hybrid' : 'demo')

      cachedHealth = {
        reachable: true,
        runtime,
        mode,
        sarvamConfigured,
        geminiConfigured,
        supabaseConfigured,
        sttModel: data.providers?.sarvamStt?.model || data.providers?.sarvam?.sttModel || 'saaras:v4',
        ttsModel: data.providers?.sarvamTts?.model || data.providers?.sarvam?.ttsModel || 'bulbul:v4-flash',
        geminiModel: data.providers?.gemini?.model || 'gemini-3.5-flash-lite',
        maxRecordingSeconds: data.limits?.maxRecordingSeconds ?? 15,
        maxAudioBytes: data.limits?.maxAudioBytes ?? 2_000_000,
        browserFallbackEnabled: data.features?.browserFallback ?? data.fallbacks?.browserSpeech ?? true,
        localEvaluationEnabled: data.features?.localEvaluation ?? data.fallbacks?.localEvaluation ?? true,
      }
      return cachedHealth
    } catch {
      cachedHealth = { ...DEFAULT_HEALTH, reachable: false }
      return cachedHealth
    } finally {
      inflightHealth = null
    }
  })()

  return inflightHealth
}

export const backendMode = (): 'cloud' | 'demo' => {
  const h = getCachedBackendHealth()
  return h.reachable && (h.sarvamConfigured || h.geminiConfigured) ? 'cloud' : 'demo'
}

/** Reactive hook subscribing to the live Edge Function `/health` status. */
export function useBackendStatus(): { cloudActive: boolean; health: BackendHealth } {
  const [health, setHealth] = useState<BackendHealth>(() => getCachedBackendHealth())

  useEffect(() => {
    let active = true
    fetchBackendHealth().then((next) => {
      if (active) setHealth(next)
    })
    return () => {
      active = false
    }
  }, [])

  const cloudActive = health.reachable && (health.sarvamConfigured || health.geminiConfigured)
  return { cloudActive, health }
}
