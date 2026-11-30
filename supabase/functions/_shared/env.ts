/**
 * Runtime environment reader compatible with both Deno (Supabase Edge Functions)
 * and Node.js (local unit tests / Vite & Docker server adapters).
 */
export function getRuntimeEnv(key: string): string {
  const denoGlobal = (globalThis as { Deno?: { env?: { get?: (k: string) => string | undefined } } }).Deno
  const denoVal = denoGlobal?.env?.get?.(key)
  if (typeof denoVal === 'string' && denoVal.length > 0) return denoVal

  const nodeProcess = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
  const nodeVal = nodeProcess?.env?.[key]
  return typeof nodeVal === 'string' ? nodeVal : ''
}

export function isPlaceholderOrEmpty(val: string | undefined): boolean {
  const s = (val ?? '').trim()
  if (!s) return true
  if (/^(your[_-]|replace[_-]|placeholder|changeme|example|<.*>)/i.test(s)) return true
  if (
    s.includes('your-project-ref.supabase.co') ||
    s.includes('your_sarvam') ||
    s.includes('your_gemini') ||
    s.includes('your_supabase')
  ) {
    return true
  }
  return false
}

export function cleanSecretEnv(key: string): string {
  const v = getRuntimeEnv(key).trim()
  return isPlaceholderOrEmpty(v) ? '' : v
}

function readIntEnv(key: string, fallback: number): number {
  const raw = getRuntimeEnv(key).trim()
  if (!raw) return fallback
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback
}

function readBoolEnv(key: string, fallback: boolean): boolean {
  const raw = getRuntimeEnv(key).trim().toLowerCase()
  if (!raw) return fallback
  if (raw === 'true' || raw === '1' || raw === 'yes') return true
  if (raw === 'false' || raw === '0' || raw === 'no') return false
  return fallback
}

export interface EdgeConfig {
  sarvamApiKey: string
  geminiApiKey: string
  sarvamSttModel: string
  sarvamTtsModel: string
  geminiModel: string
  geminiFallbackModel: string
  supabaseUrl: string
  supabaseServiceRoleKey: string
  supabaseAnonKey: string
  maxRecordingSeconds: number
  maxAudioBytes: number
  ttsMaxChars: number
  sttTimeoutMs: number
  ttsTimeoutMs: number
  llmTimeoutMs: number
  maxHistoryTurns: number
  enableBrowserFallback: boolean
  enableLocalEvaluation: boolean
  allowedOrigins: string[]
}

export function getEdgeConfig(): EdgeConfig {
  const allowedRaw = getRuntimeEnv('MINDA_ALLOWED_ORIGINS')
  const allowedOrigins = allowedRaw
    ? allowedRaw.split(',').map((s) => s.trim()).filter(Boolean)
    : [
        'http://localhost:8080',
        'http://127.0.0.1:8080',
        'http://localhost:8443',
        'http://127.0.0.1:8443',
        'http://localhost:5173',
        'https://tryminda.vercel.app',
      ]

  return {
    sarvamApiKey: cleanSecretEnv('SARVAM_API_KEY'),
    geminiApiKey: cleanSecretEnv('GEMINI_API_KEY'),
    sarvamSttModel: cleanSecretEnv('SARVAM_STT_MODEL') || 'saaras:v4',
    sarvamTtsModel: cleanSecretEnv('SARVAM_TTS_MODEL') || 'bulbul:v4-flash',
    geminiModel: cleanSecretEnv('GEMINI_MODEL') || 'gemini-3.5-flash-lite',
    geminiFallbackModel: cleanSecretEnv('GEMINI_FALLBACK_MODEL') || 'gemini-3.1-flash-lite',
    supabaseUrl: cleanSecretEnv('SUPABASE_URL') || cleanSecretEnv('VITE_SUPABASE_URL'),
    supabaseServiceRoleKey: cleanSecretEnv('SUPABASE_SERVICE_ROLE_KEY'),
    supabaseAnonKey: cleanSecretEnv('SUPABASE_ANON_KEY') || cleanSecretEnv('VITE_SUPABASE_PUBLISHABLE_KEY'),
    maxRecordingSeconds: readIntEnv('MINDA_MAX_RECORDING_SECONDS', 15),
    maxAudioBytes: readIntEnv('MINDA_MAX_AUDIO_BYTES', 2_000_000),
    ttsMaxChars: readIntEnv('MINDA_TTS_MAX_CHARS', 450),
    sttTimeoutMs: readIntEnv('MINDA_STT_TIMEOUT_MS', 15_000),
    ttsTimeoutMs: readIntEnv('MINDA_TTS_TIMEOUT_MS', 15_000),
    llmTimeoutMs: readIntEnv('MINDA_LLM_TIMEOUT_MS', 18_000),
    maxHistoryTurns: readIntEnv('MINDA_MAX_HISTORY_TURNS', 6),
    enableBrowserFallback: readBoolEnv('MINDA_ENABLE_BROWSER_FALLBACK', true),
    enableLocalEvaluation: readBoolEnv('MINDA_ENABLE_LOCAL_EVALUATION', true),
    allowedOrigins,
  }
}
