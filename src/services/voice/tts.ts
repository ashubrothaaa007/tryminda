import { API_BASE, fetchBackendHealth, getCachedBackendHealth, getEdgeHeaders } from '../config'

export type TtsResult = {
  engine: 'sarvam' | 'sarvam-cached' | 'browser-native' | 'browser-approx' | 'none'
}

let currentAudio: HTMLAudioElement | null = null
let currentAbort: AbortController | null = null
let resolveActivePlayback: (() => void) | null = null
let voicesCache: SpeechSynthesisVoice[] = []
const clientAudioCache = new Map<string, string>()

function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return Promise.resolve([])
  const v = speechSynthesis.getVoices()
  if (v.length) {
    voicesCache = v
    return Promise.resolve(v)
  }
  return new Promise((resolve) => {
    const done = () => {
      voicesCache = speechSynthesis.getVoices()
      resolve(voicesCache)
    }
    speechSynthesis.addEventListener('voiceschanged', done, { once: true })
    setTimeout(done, 800)
  })
}

export async function nativeVoiceAvailable(tag: string): Promise<boolean> {
  const voices = voicesCache.length ? voicesCache : await loadVoices()
  const base = tag.split('-')[0]
  return voices.some((v) => v.lang.toLowerCase().startsWith(base))
}

export function stopSpeaking() {
  if (currentAbort) {
    currentAbort.abort()
    currentAbort = null
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    speechSynthesis.cancel()
  }
  if (currentAudio) {
    currentAudio.onended = null
    currentAudio.onerror = null
    currentAudio.onloadedmetadata = null
    currentAudio.pause()
    currentAudio.src = ''
    currentAudio = null
  }
  if (resolveActivePlayback) {
    const done = resolveActivePlayback
    resolveActivePlayback = null
    done()
  }
}

function playAudioUrl(url: string, volume: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const audio = new Audio(url)
    audio.volume = Math.max(0.05, Math.min(1, volume))
    currentAudio = audio
    let finished = false
    let safetyTimer = window.setTimeout(() => finish(true), 15_000)

    const finish = (ok: boolean) => {
      if (finished) return
      finished = true
      clearTimeout(safetyTimer)
      audio.onended = null
      audio.onerror = null
      audio.onloadedmetadata = null
      if (currentAudio === audio) currentAudio = null
      if (resolveActivePlayback === onAbort) resolveActivePlayback = null
      resolve(ok)
    }

    const onAbort = () => finish(false)
    resolveActivePlayback = onAbort

    audio.onloadedmetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        clearTimeout(safetyTimer)
        safetyTimer = window.setTimeout(
          () => finish(true),
          Math.min(25_000, Math.ceil(audio.duration * 1000) + 2500),
        )
      }
    }
    audio.onended = () => finish(true)
    audio.onerror = () => finish(false)
    audio.play().catch(() => finish(false))
  })
}

/**
 * Plays base64-encoded audio returned directly by `/api/voice-turn` or `/api/conversation`
 * without making an extra TTS request. Never throws or leaves the mic locked.
 */
export async function playBase64Audio(
  base64: string,
  mimeType: string,
  volume: number,
): Promise<boolean> {
  if (!base64) return false
  stopSpeaking()
  try {
    const dataUrl = `data:${mimeType || 'audio/mpeg'};base64,${base64}`
    return await playAudioUrl(dataUrl, volume)
  } catch {
    return false
  }
}

/**
 * Speak a target-language line.
 * Hierarchy: Sarvam Bulbul v4 Flash (`/api/synthesize`) -> Browser native voice -> Romanised guide.
 */
export async function speak(opts: {
  text: string
  roman: string
  tag: string
  rate: number
  volume: number
  gender?: 'm' | 'f'
  npcId?: string
  proficiency?: 'beginner' | 'basic' | 'intermediate' | 'advanced'
  slow?: boolean
}): Promise<TtsResult> {
  stopSpeaking()

  const cacheKey = `${opts.tag}|${opts.npcId ?? ''}|${opts.gender ?? ''}|${opts.rate.toFixed(2)}|${opts.slow ? 'slow' : 'norm'}|${opts.text}`
  const cachedUrl = clientAudioCache.get(cacheKey)
  if (cachedUrl) {
    const ok = await playAudioUrl(cachedUrl, opts.volume)
    if (ok) return { engine: 'sarvam-cached' }
  }

  const health = await fetchBackendHealth().catch(() => getCachedBackendHealth())
  if (!health.reachable || health.sarvamConfigured) {
    const controller = new AbortController()
    currentAbort = controller
    try {
      const res = await fetch(`${API_BASE}/synthesize`, {
        method: 'POST',
        headers: getEdgeHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          text: opts.text,
          lang: opts.tag,
          npcId: opts.npcId,
          gender: opts.gender,
          pace: opts.rate,
          proficiency: opts.proficiency,
          slow: opts.slow,
          codec: 'mp3',
          format: 'binary',
        }),
        signal: controller.signal,
      })
      if (!res.ok) throw new Error(`TTS ${res.status}`)
      const blob = await res.blob()
      if (controller.signal.aborted) return { engine: 'none' }
      const objectUrl = URL.createObjectURL(blob)
      if (clientAudioCache.size >= 40) {
        const firstKey = clientAudioCache.keys().next().value
        if (firstKey) {
          const oldUrl = clientAudioCache.get(firstKey)
          if (oldUrl) URL.revokeObjectURL(oldUrl)
          clientAudioCache.delete(firstKey)
        }
      }
      clientAudioCache.set(cacheKey, objectUrl)
      currentAbort = null
      const played = await playAudioUrl(objectUrl, opts.volume)
      if (played) return { engine: 'sarvam' }
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return { engine: 'none' }
      console.warn('[MINDA] Cloud TTS failed, falling back to browser speech', e)
    } finally {
      if (currentAbort === controller) currentAbort = null
    }
  }

  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return { engine: 'none' }
  const voices = voicesCache.length ? voicesCache : await loadVoices()
  const base = opts.tag.split('-')[0]
  const native = voices.find((v) => v.lang.toLowerCase().startsWith(base))
  const approx = voices.find((v) => v.lang === 'en-IN') ?? voices.find((v) => v.lang.startsWith('en'))
  const useNative = Boolean(native)
  const utter = new SpeechSynthesisUtterance(useNative ? opts.text : opts.roman || opts.text)
  utter.lang = useNative ? native!.lang : 'en-IN'
  if (useNative) utter.voice = native!
  else if (approx) utter.voice = approx
  utter.rate = Math.max(0.5, Math.min(2.0, opts.rate))
  utter.volume = Math.max(0.05, Math.min(1, opts.volume))
  utter.pitch = opts.gender === 'f' ? 1.15 : 0.95
  await new Promise<void>((resolve) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (resolveActivePlayback === done) resolveActivePlayback = null
      resolve()
    }
    resolveActivePlayback = done
    const timer = window.setTimeout(done, Math.max(2500, opts.text.length * 180) / Math.max(0.5, opts.rate))
    utter.onend = done
    utter.onerror = done
    speechSynthesis.speak(utter)
  })
  return { engine: useNative ? 'browser-native' : 'browser-approx' }
}
