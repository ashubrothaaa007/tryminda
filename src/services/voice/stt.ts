import { API_BASE, fetchBackendHealth, getCachedBackendHealth, getEdgeHeaders } from '../config'

export interface SttCallbacks {
  onInterim?: (text: string) => void
  onFinal: (
    text: string,
    confidence: number | null,
    meta?: {
      audioBlob?: Blob
      mimeType?: string
      durationSeconds?: number
      engine: 'sarvam' | 'browser'
      detectedLanguage?: string
    },
  ) => void
  onError: (
    message: string,
    code: 'unsupported' | 'permission' | 'no-speech' | 'network' | 'quota' | 'other',
  ) => void
  onLevel?: (level: number) => void
  onStatusChange?: (status: 'recording' | 'transcribing') => void
}

export interface SttSession {
  stop: () => void
  cancel: () => void
}

type SR = {
  lang: string
  interimResults: boolean
  continuous: boolean
  maxAlternatives: number
  start: () => void
  stop: () => void
  abort: () => void
  onresult:
    | ((e: {
        resultIndex: number
        results: ArrayLike<
          ArrayLike<{ transcript: string; confidence: number }> & { isFinal: boolean }
        >
      }) => void)
    | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
}

const SpeechRecognitionCtor = (): (new () => SR) | null => {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    SpeechRecognition?: new () => SR
    webkitSpeechRecognition?: new () => SR
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export const mediaRecorderSupported = () =>
  typeof window !== 'undefined' &&
  Boolean(navigator.mediaDevices?.getUserMedia) &&
  'MediaRecorder' in window

export const browserSpeechSupported = () => Boolean(SpeechRecognitionCtor())

export const speechRecognitionSupported = () =>
  mediaRecorderSupported() || browserSpeechSupported()

function selectSupportedRecorderMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined
  }
  const preferred = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ]
  return preferred.find((m) => MediaRecorder.isTypeSupported(m))
}

/** Live microphone level meter (0..1) for the recording visualiser. */
async function startMeter(onLevel: (l: number) => void) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  })
  const ctx = new AudioContext()
  const src = ctx.createMediaStreamSource(stream)
  const analyser = ctx.createAnalyser()
  analyser.fftSize = 512
  src.connect(analyser)
  const buf = new Uint8Array(analyser.fftSize)
  let raf = 0
  let disposed = false
  const tick = () => {
    if (disposed) return
    analyser.getByteTimeDomainData(buf)
    let sum = 0
    for (let i = 0; i < buf.length; i++) {
      const v = (buf[i] - 128) / 128
      sum += v * v
    }
    onLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4))
    raf = requestAnimationFrame(tick)
  }
  tick()
  return {
    stream,
    dispose: () => {
      if (disposed) return
      disposed = true
      cancelAnimationFrame(raf)
      stream.getTracks().forEach((t) => t.stop())
      ctx.close().catch(() => {})
    },
  }
}

let activeSession: SttSession | null = null
let listenGeneration = 0

export function stopActiveListening(): void {
  listenGeneration += 1
  if (activeSession) {
    const s = activeSession
    activeSession = null
    s.cancel()
  }
}

export interface StartListeningOptions {
  /** If true, returns the recorded Blob directly without calling /api/transcribe so /api/voice-turn can do one single hop. */
  deferTranscription?: boolean
  keyterms?: string[]
  missionId?: string
}

export async function startListening(
  langTag: string,
  cb: SttCallbacks,
  opts: StartListeningOptions = {},
): Promise<SttSession> {
  // Prevent simultaneous microphone recordings and invalidate any pending setup
  stopActiveListening()
  const gen = listenGeneration
  let cancelledBeforeStart = false

  const preSession: SttSession = {
    stop: () => {
      cancelledBeforeStart = true
    },
    cancel: () => {
      cancelledBeforeStart = true
      if (listenGeneration === gen) listenGeneration += 1
    },
  }

  const health = await fetchBackendHealth().catch(() => getCachedBackendHealth())
  if (cancelledBeforeStart || gen !== listenGeneration) {
    return preSession
  }

  let meter: Awaited<ReturnType<typeof startMeter>> | null = null
  try {
    meter = await startMeter((l) => cb.onLevel?.(l))
  } catch (e) {
    if (cancelledBeforeStart || gen !== listenGeneration) {
      return preSession
    }
    const name = (e as Error)?.name
    cb.onError(
      name === 'NotAllowedError'
        ? 'Microphone access was blocked. Allow the mic in your browser, or type your answer below.'
        : 'No microphone was found. You can type your answer below.',
      'permission',
    )
    return preSession
  }

  // If cancelled while getUserMedia was prompting/resolving, immediately release stream
  if (cancelledBeforeStart || gen !== listenGeneration) {
    meter.dispose()
    return preSession
  }

  const useCloudRecorder =
    mediaRecorderSupported() && (!health.reachable || health.sarvamConfigured)

  if (useCloudRecorder) {
    const mimeOpt = selectSupportedRecorderMime()
    const rec = mimeOpt
      ? new MediaRecorder(meter.stream, { mimeType: mimeOpt, audioBitsPerSecond: 32_000 })
      : new MediaRecorder(meter.stream)
    const chunks: Blob[] = []
    let cancelled = false
    let settled = false
    const startedAt = Date.now()
    const fetchAbort = new AbortController()

    const maxTimer = setTimeout(() => {
      if (rec.state === 'recording') {
        rec.stop()
      }
    }, health.maxRecordingSeconds * 1000)

    rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data)
    }

    rec.onstop = async () => {
      clearTimeout(maxTimer)
      meter?.dispose()
      if (activeSession === session) activeSession = null
      if (cancelled || settled) return
      settled = true

      const durationSeconds = Math.max(0.1, (Date.now() - startedAt) / 1000)
      const actualMime = rec.mimeType || mimeOpt || 'audio/webm'
      const blob = new Blob(chunks, { type: actualMime })

      if (blob.size < 128) {
        cb.onError('I didn’t catch any audio. Tap the mic and speak clearly.', 'no-speech')
        return
      }
      if (blob.size > health.maxAudioBytes) {
        cb.onError('Recording was too long. Try keeping your reply under 15 seconds.', 'other')
        return
      }

      if (opts.deferTranscription) {
        cb.onFinal('', null, {
          audioBlob: blob,
          mimeType: actualMime,
          durationSeconds,
          engine: 'sarvam',
        })
        return
      }

      cb.onStatusChange?.('transcribing')
      try {
        const form = new FormData()
        form.append('file', blob, 'speech.webm')
        form.append('lang', langTag)
        form.append('durationSeconds', String(durationSeconds))
        if (opts.keyterms?.length) {
          form.append('keyterms', JSON.stringify(opts.keyterms))
        }
        const res = await fetch(`${API_BASE}/transcribe`, {
          method: 'POST',
          headers: getEdgeHeaders(),
          body: form,
          signal: fetchAbort.signal,
        })
        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as {
            error?: string
            code?: string
          }
          if (res.status === 429 || errBody.code === 'PROVIDER_QUOTA_EXCEEDED') {
            cb.onError(
              errBody.error || 'Voice service quota reached. You can type your reply below.',
              'quota',
            )
            return
          }
          throw new Error(errBody.error || `STT ${res.status}`)
        }
        const data = (await res.json()) as {
          transcript: string
          confidence: number | null
          detectedLanguage?: string
        }
        if (!data.transcript?.trim()) {
          cb.onError('I didn’t catch anything. Try speaking a little louder.', 'no-speech')
        } else {
          cb.onFinal(data.transcript.trim(), data.confidence ?? null, {
            engine: 'sarvam',
            detectedLanguage: data.detectedLanguage,
          })
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return
        cb.onError(
          'Speech recognition could not be reached. Type your answer below, or try again.',
          'network',
        )
      }
    }

    const session: SttSession = {
      stop: () => {
        if (rec.state !== 'inactive') rec.stop()
      },
      cancel: () => {
        cancelled = true
        clearTimeout(maxTimer)
        fetchAbort.abort()
        meter?.dispose()
        if (rec.state !== 'inactive') {
          try {
            rec.stop()
          } catch {
            /* already stopped */
          }
        }
        if (activeSession === session) activeSession = null
      },
    }

    activeSession = session
    cb.onStatusChange?.('recording')
    rec.start(250)
    return session
  }

  // Fallback path: Browser Web Speech API
  const Ctor = SpeechRecognitionCtor()
  if (!Ctor) {
    meter.dispose()
    cb.onError(
      'Speech recognition is unavailable in this browser. Type your answer below.',
      'unsupported',
    )
    return preSession
  }

  const sr = new Ctor()
  sr.lang = langTag
  sr.interimResults = true
  sr.continuous = false
  sr.maxAlternatives = 1
  let finalText = ''
  let finalConf: number | null = null
  let settled = false
  let cancelled = false

  sr.onresult = (e) => {
    let interim = ''
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i]
      if (r.isFinal) {
        finalText += r[0].transcript
        finalConf = r[0].confidence || null
      } else {
        interim += r[0].transcript
      }
    }
    cb.onInterim?.((finalText + ' ' + interim).trim())
  }

  sr.onerror = (e) => {
    if (settled || cancelled) return
    settled = true
    meter?.dispose()
    if (activeSession === session) activeSession = null
    const map: Record<
      string,
      [string, 'unsupported' | 'permission' | 'no-speech' | 'network' | 'other']
    > = {
      'not-allowed': [
        'Microphone access was blocked. Allow the mic, or type your answer below.',
        'permission',
      ],
      'no-speech': ['I didn’t hear anything. Tap the mic and speak clearly.', 'no-speech'],
      network: [
        'Browser speech recognition needs an internet connection. Type your answer instead.',
        'network',
      ],
      'language-not-supported': [
        'Your browser can’t recognise this language natively. Type your answer below.',
        'unsupported',
      ],
    }
    const [msg, code] = map[e.error] ?? [
      'Speech recognition stopped unexpectedly. Try again or type your answer.',
      'other',
    ]
    cb.onError(msg, code)
  }

  sr.onend = () => {
    meter?.dispose()
    if (activeSession === session) activeSession = null
    if (settled || cancelled) return
    settled = true
    if (finalText.trim()) {
      cb.onFinal(finalText.trim(), finalConf, { engine: 'browser' })
    } else {
      cb.onError('I didn’t catch that. Tap the mic and try again.', 'no-speech')
    }
  }

  const session: SttSession = {
    stop: () => sr.stop(),
    cancel: () => {
      cancelled = true
      meter?.dispose()
      try {
        sr.abort()
      } catch {
        /* already stopped */
      }
      if (activeSession === session) activeSession = null
    },
  }

  try {
    activeSession = session
    cb.onStatusChange?.('recording')
    sr.start()
  } catch {
    meter.dispose()
    if (activeSession === session) activeSession = null
    cb.onError('Could not start speech recognition. Type your answer instead.', 'other')
  }

  return session
}
