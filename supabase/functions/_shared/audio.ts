import { EdgeAppError } from './errors.ts'

const ALLOWED_AUDIO_MIMES = new Map<string, string>([
  ['audio/webm', 'webm'],
  ['audio/webm;codecs=opus', 'webm'],
  ['audio/ogg', 'ogg'],
  ['audio/ogg;codecs=opus', 'ogg'],
  ['audio/mp4', 'm4a'],
  ['audio/m4a', 'm4a'],
  ['audio/mpeg', 'mp3'],
  ['audio/mp3', 'mp3'],
  ['audio/wav', 'wav'],
  ['audio/x-wav', 'wav'],
  ['audio/wave', 'wav'],
  ['audio/aac', 'aac'],
  ['audio/flac', 'flac'],
])

export function normalizeAudioMime(mime?: string): string {
  if (!mime) return 'audio/webm'
  const base = mime.split(';')[0].trim().toLowerCase()
  return ALLOWED_AUDIO_MIMES.has(mime.toLowerCase()) ? base : ALLOWED_AUDIO_MIMES.has(base) ? base : ''
}

export function extensionForMime(mime?: string): string {
  const normalized = normalizeAudioMime(mime)
  return ALLOWED_AUDIO_MIMES.get(normalized) ?? 'webm'
}

export function validateAudioPayload(opts: {
  bytes: Uint8Array
  mimeType?: string
  durationSeconds?: number
  maxBytes: number
  maxSeconds: number
}): { mimeType: string } {
  if (!opts.bytes || opts.bytes.byteLength < 64) {
    throw new EdgeAppError(400, 'BAD_REQUEST', 'Recorded audio clip is empty or too short.', false)
  }

  if (opts.bytes.byteLength > opts.maxBytes) {
    throw new EdgeAppError(
      413,
      'PAYLOAD_TOO_LARGE',
      `Audio file (${Math.round(opts.bytes.byteLength / 1024)} KB) exceeds the ${Math.round(opts.maxBytes / 1024)} KB upload limit.`,
      false,
    )
  }

  if (typeof opts.durationSeconds === 'number' && Number.isFinite(opts.durationSeconds)) {
    if (opts.durationSeconds > opts.maxSeconds) {
      throw new EdgeAppError(
        400,
        'BAD_REQUEST',
        `Recording duration (${opts.durationSeconds.toFixed(1)}s) exceeds the ${opts.maxSeconds}s limit.`,
        false,
      )
    }
  }

  const normalizedMime = normalizeAudioMime(opts.mimeType)
  if (!normalizedMime) {
    throw new EdgeAppError(
      400,
      'BAD_REQUEST',
      `Unsupported audio format "${opts.mimeType}". Expected WebM, Ogg, WAV, MP3, MP4, or AAC.`,
      false,
    )
  }

  return { mimeType: normalizedMime }
}

export function decodeBase64ToBytes(rawBase64: string): Uint8Array {
  const clean = rawBase64.includes(',') ? rawBase64.split(',').pop() ?? '' : rawBase64
  const binary = atob(clean.trim())
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

export function encodeBytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}
