import fs from 'node:fs'
import path from 'node:path'

let envLoaded = false

/**
 * Loads `.env.local` (and `.env` fallback) into `process.env` without overwriting
 * variables already provided by the host runtime (e.g. Docker Compose or Edge runtime).
 * Never prints or logs secret values.
 */
export function ensureServerEnv(): void {
  if (envLoaded) return
  envLoaded = true

  const candidates = ['.env.local', '.env']
  for (const filename of candidates) {
    const filePath = path.resolve(process.cwd(), filename)
    if (!fs.existsSync(filePath)) continue
    let raw = ''
    try {
      raw = fs.readFileSync(filePath, 'utf8')
    } catch {
      continue
    }
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const eq = trimmed.indexOf('=')
      if (eq <= 0) continue
      const key = trimmed.slice(0, eq).trim()
      if (!key || key in process.env) continue
      let val = trimmed.slice(eq + 1).trim()
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1)
      }
      process.env[key] = val
    }
  }
}

function parsePositiveInt(val: string | undefined, fallback: number): number {
  const n = Number.parseInt(val ?? '', 10)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

function parseBool(val: string | undefined, fallback: boolean): boolean {
  if (val === undefined || val === '') return fallback
  return val.toLowerCase() === 'true' || val === '1'
}

export interface ServerConfig {
  sarvamApiKey: string | undefined
  geminiApiKey: string | undefined
  sarvamSttModel: 'saaras:v4' | 'saaras:v3'
  sarvamTtsModel: 'bulbul:v4-flash' | 'bulbul:v3' | 'bulbul:v2'
  geminiModel: string
  geminiFallbackModel: string
  maxRecordingSeconds: number
  maxAudioBytes: number
  enableBrowserFallback: boolean
  enableLocalEvaluation: boolean
  sttTimeoutMs: number
  ttsTimeoutMs: number
  llmTimeoutMs: number
  ttsMaxChars: number
  maxHistoryTurns: number
}

function cleanEnvValue(val: string | undefined): string | undefined {
  const s = val?.trim()
  if (!s) return undefined
  if (/^(your[_-]|replace[_-]|placeholder|changeme|example|<.*>)/i.test(s)) return undefined
  if (s.includes('your-project-ref.supabase.co')) return undefined
  return s
}

export function getServerConfig(): ServerConfig {
  ensureServerEnv()

  const sttRaw = (process.env.SARVAM_STT_MODEL || 'saaras:v4').trim()
  const sarvamSttModel = sttRaw === 'saaras:v3' ? 'saaras:v3' : 'saaras:v4'

  const ttsRaw = (process.env.SARVAM_TTS_MODEL || 'bulbul:v4-flash').trim()
  const sarvamTtsModel =
    ttsRaw === 'bulbul:v3' || ttsRaw === 'bulbul:v2' ? ttsRaw : 'bulbul:v4-flash'

  const geminiModel = (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim()
  const geminiFallbackModel = (
    process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.1-flash-lite'
  ).trim()

  return {
    sarvamApiKey: cleanEnvValue(process.env.SARVAM_API_KEY),
    geminiApiKey: cleanEnvValue(process.env.GEMINI_API_KEY),
    sarvamSttModel,
    sarvamTtsModel,
    geminiModel:
      geminiModel && !geminiModel.includes('verified_')
        ? geminiModel
        : 'gemini-3.5-flash-lite',
    geminiFallbackModel,
    maxRecordingSeconds: parsePositiveInt(process.env.MINDA_MAX_RECORDING_SECONDS, 15),
    maxAudioBytes: parsePositiveInt(process.env.MINDA_MAX_AUDIO_BYTES, 2_000_000),
    enableBrowserFallback: parseBool(process.env.MINDA_ENABLE_BROWSER_FALLBACK, true),
    enableLocalEvaluation: parseBool(process.env.MINDA_ENABLE_LOCAL_EVALUATION, true),
    sttTimeoutMs: parsePositiveInt(process.env.MINDA_STT_TIMEOUT_MS, 12_000),
    ttsTimeoutMs: parsePositiveInt(process.env.MINDA_TTS_TIMEOUT_MS, 9_000),
    llmTimeoutMs: parsePositiveInt(process.env.MINDA_LLM_TIMEOUT_MS, 10_000),
    ttsMaxChars: parsePositiveInt(process.env.MINDA_TTS_MAX_CHARS, 500),
    maxHistoryTurns: parsePositiveInt(process.env.MINDA_MAX_HISTORY_TURNS, 6),
  }
}
