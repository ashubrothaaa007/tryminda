import { getEdgeConfig } from './env.ts'
import { EdgeAppError, normalizeProviderError } from './errors.ts'
import { decodeBase64ToBytes, extensionForMime, validateAudioPayload } from './audio.ts'
import {
  resolvePace,
  resolveSarvamSttLanguage,
  resolveSarvamTtsLanguage,
  resolveVoiceSpeaker,
  type ProficiencyLevel,
} from './voices.ts'

export interface TranscribeResult {
  transcript: string
  detectedLanguage: string
  confidence: number | null
  languageProbability: number | null
  requestId?: string
  model: string
  latencyMs: number
}

export interface SynthesizeResult {
  audioBytes: Uint8Array
  audioBase64: string
  mimeType: string
  speaker: string
  languageCode: string
  pace: number
  model: string
  cached: boolean
  latencyMs: number
}

const CODEC_MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  aac: 'audio/aac',
  flac: 'audio/flac',
}

interface TtsCacheEntry {
  audioBytes: Uint8Array
  audioBase64: string
  mimeType: string
  speaker: string
  expiresAt: number
}

const MAX_TTS_CACHE_ITEMS = 64
const TTS_CACHE_TTL_MS = 30 * 60 * 1000
const ttsCache = new Map<string, TtsCacheEntry>()

function getCachedTts(key: string): TtsCacheEntry | null {
  const entry = ttsCache.get(key)
  if (!entry) return null
  if (Date.now() > entry.expiresAt) {
    ttsCache.delete(key)
    return null
  }
  ttsCache.delete(key)
  ttsCache.set(key, entry)
  return entry
}

function setCachedTts(key: string, value: Omit<TtsCacheEntry, 'expiresAt'>): void {
  if (ttsCache.size >= MAX_TTS_CACHE_ITEMS) {
    const oldest = ttsCache.keys().next().value
    if (oldest) ttsCache.delete(oldest)
  }
  ttsCache.set(key, { ...value, expiresAt: Date.now() + TTS_CACHE_TTL_MS })
}

export async function transcribeWithSarvam(opts: {
  bytes: Uint8Array
  mimeType?: string
  lang?: string
  durationSeconds?: number
  keyterms?: string[]
}): Promise<TranscribeResult> {
  const cfg = getEdgeConfig()
  if (!cfg.sarvamApiKey) {
    throw new EdgeAppError(503, 'PROVIDER_AUTH_ERROR', 'Sarvam API key is not configured on the server.', false)
  }

  const { mimeType } = validateAudioPayload({
    bytes: opts.bytes,
    mimeType: opts.mimeType,
    durationSeconds: opts.durationSeconds,
    maxBytes: cfg.maxAudioBytes,
    maxSeconds: cfg.maxRecordingSeconds,
  })

  const languageCode = resolveSarvamSttLanguage(opts.lang)
  const sanitizedKeyterms = (opts.keyterms ?? [])
    .map((k) => k.trim())
    .filter((k) => k.length > 0 && k.length <= 64)
    .slice(0, 50)

  const ext = extensionForMime(mimeType)
  const audioCopy = Uint8Array.from(opts.bytes)
  const audioFile = new File([audioCopy], `minda-utterance.${ext}`, { type: mimeType })

  const form = new FormData()
  form.append('file', audioFile)
  form.append('model', cfg.sarvamSttModel)
  form.append('language_code', languageCode)
  form.append('with_timestamps', 'false')
  if (cfg.sarvamSttModel === 'saaras:v4' && sanitizedKeyterms.length > 0) {
    form.append('keyterms', JSON.stringify(sanitizedKeyterms))
  }

  const startedAt = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), cfg.sttTimeoutMs)

  try {
    const res = await fetch('https://api.sarvam.ai/speech-to-text', {
      method: 'POST',
      headers: {
        'api-subscription-key': cfg.sarvamApiKey,
      },
      body: form,
      signal: controller.signal,
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      const err = new Error(errText || `Sarvam STT returned HTTP ${res.status}`) as Error & { status?: number }
      err.status = res.status
      throw err
    }

    const data = (await res.json()) as {
      transcript?: string
      language_code?: string
      language_probability?: number
      request_id?: string
    }

    return {
      transcript: (data.transcript ?? '').trim(),
      detectedLanguage: data.language_code || (languageCode === 'unknown' ? 'unknown' : languageCode),
      confidence: null,
      languageProbability: typeof data.language_probability === 'number' ? data.language_probability : null,
      requestId: data.request_id,
      model: cfg.sarvamSttModel,
      latencyMs: Date.now() - startedAt,
    }
  } catch (err) {
    throw normalizeProviderError('sarvam-stt', err)
  } finally {
    clearTimeout(timer)
  }
}

export async function synthesizeWithSarvam(opts: {
  text: string
  lang?: string
  speaker?: string
  npcId?: string
  gender?: 'm' | 'f'
  pace?: number
  proficiency?: ProficiencyLevel
  slow?: boolean
  codec?: 'mp3' | 'wav' | 'aac' | 'flac'
}): Promise<SynthesizeResult> {
  const cfg = getEdgeConfig()
  if (!cfg.sarvamApiKey) {
    throw new EdgeAppError(503, 'PROVIDER_AUTH_ERROR', 'Sarvam API key is not configured on the server.', false)
  }

  const trimmedText = opts.text.trim()
  if (!trimmedText) {
    throw new EdgeAppError(400, 'BAD_REQUEST', 'Text for speech synthesis cannot be empty.', false)
  }
  if (trimmedText.length > cfg.ttsMaxChars) {
    throw new EdgeAppError(400, 'BAD_REQUEST', `Text length (${trimmedText.length}) exceeds the ${cfg.ttsMaxChars} character limit.`, false)
  }

  const languageCode = resolveSarvamTtsLanguage(opts.lang)
  if (!languageCode) {
    throw new EdgeAppError(400, 'BAD_REQUEST', `Language "${opts.lang}" is not supported by Sarvam Bulbul TTS yet.`, false)
  }

  const speaker = resolveVoiceSpeaker({
    npcId: opts.npcId,
    speaker: opts.speaker,
    gender: opts.gender,
    languageCode,
  })
  const pace = resolvePace({
    pace: opts.pace,
    proficiency: opts.proficiency,
    slow: opts.slow,
  })
  const codec = opts.codec ?? 'mp3'
  const mimeType = CODEC_MIME[codec] ?? 'audio/mpeg'

  const cacheKey = `${cfg.sarvamTtsModel}|${languageCode}|${speaker}|${pace}|${codec}|${trimmedText}`
  const startedAt = Date.now()
  const cached = getCachedTts(cacheKey)
  if (cached) {
    return {
      audioBytes: cached.audioBytes,
      audioBase64: cached.audioBase64,
      mimeType: cached.mimeType,
      speaker: cached.speaker,
      languageCode,
      pace,
      model: cfg.sarvamTtsModel,
      cached: true,
      latencyMs: Date.now() - startedAt,
    }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), cfg.ttsTimeoutMs)

  try {
    const res = await fetch('https://api.sarvam.ai/text-to-speech', {
      method: 'POST',
      headers: {
        'api-subscription-key': cfg.sarvamApiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: trimmedText,
        target_language_code: languageCode,
        speaker,
        model: cfg.sarvamTtsModel,
        pace,
        output_audio_codec: codec,
      }),
      signal: controller.signal,
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      const err = new Error(errText || `Sarvam TTS returned HTTP ${res.status}`) as Error & { status?: number }
      err.status = res.status
      throw err
    }

    const data = (await res.json()) as { audios?: string[] }
    const audioBase64 = data.audios?.[0]
    if (!audioBase64) {
      throw new EdgeAppError(502, 'PROVIDER_UNAVAILABLE', 'Sarvam TTS returned an empty audio payload.', true)
    }

    const audioBytes = decodeBase64ToBytes(audioBase64)
    setCachedTts(cacheKey, { audioBytes, audioBase64, mimeType, speaker })

    return {
      audioBytes,
      audioBase64,
      mimeType,
      speaker,
      languageCode,
      pace,
      model: cfg.sarvamTtsModel,
      cached: false,
      latencyMs: Date.now() - startedAt,
    }
  } catch (err) {
    throw normalizeProviderError('sarvam-tts', err)
  } finally {
    clearTimeout(timer)
  }
}
