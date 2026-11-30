import { decodeBase64ToBytes } from '../_shared/audio.ts'
import { handleCorsPreflight } from '../_shared/cors.ts'
import { EdgeAppError, errorResponse, jsonResponse } from '../_shared/errors.ts'
import { checkEdgeRateLimit } from '../_shared/rate-limit.ts'
import { transcribeWithSarvam } from '../_shared/sarvam.ts'
import { parseJsonBody } from '../_shared/types.ts'

export async function handleTranscribe(req: Request): Promise<Response> {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight

  try {
    if (req.method !== 'POST') {
      throw new EdgeAppError(405, 'BAD_REQUEST', 'Method not allowed. Use POST.', false)
    }

    checkEdgeRateLimit(req, 'transcribe', 30, 60_000)

    const contentType = req.headers.get('content-type') ?? ''
    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData()
      const fileEntry = form.get('file') ?? form.get('audio')
      if (!(fileEntry instanceof Blob)) {
        throw new EdgeAppError(400, 'BAD_REQUEST', 'Audio file is required in multipart upload.', false)
      }
      const bytes = new Uint8Array(await fileEntry.arrayBuffer())
      const lang = typeof form.get('lang') === 'string' ? String(form.get('lang')) : 'ml-IN'
      const durationRaw = form.get('durationSeconds')
      const durationSeconds = typeof durationRaw === 'string' && durationRaw ? Number(durationRaw) : undefined
      let keyterms: string[] | undefined
      const keytermsRaw = form.get('keyterms')
      if (typeof keytermsRaw === 'string' && keytermsRaw.trim()) {
        try {
          const parsed = JSON.parse(keytermsRaw)
          if (Array.isArray(parsed)) keyterms = parsed.filter((x): x is string => typeof x === 'string')
        } catch {
          keyterms = keytermsRaw.split(',').map((s) => s.trim()).filter(Boolean)
        }
      }

      const result = await transcribeWithSarvam({
        bytes,
        mimeType: fileEntry.type || 'audio/webm',
        lang,
        durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : undefined,
        keyterms,
      })

      return jsonResponse(req, 200, {
        transcript: result.transcript,
        detectedLanguage: result.detectedLanguage,
        confidence: result.confidence,
        languageProbability: result.languageProbability,
        model: result.model,
        latencyMs: result.latencyMs,
        provider: 'sarvam-saaras-v4',
      })
    }

    const body = await parseJsonBody(req)
    if (typeof body.audioBase64 !== 'string' || body.audioBase64.length < 16) {
      throw new EdgeAppError(400, 'BAD_REQUEST', 'audioBase64 is required.', false)
    }

    const bytes = decodeBase64ToBytes(body.audioBase64)
    const keyterms = Array.isArray(body.keyterms)
      ? body.keyterms.filter((x): x is string => typeof x === 'string')
      : undefined

    const result = await transcribeWithSarvam({
      bytes,
      mimeType: typeof body.mimeType === 'string' ? body.mimeType : 'audio/webm',
      lang: typeof body.lang === 'string' ? body.lang : 'ml-IN',
      durationSeconds: typeof body.durationSeconds === 'number' ? body.durationSeconds : undefined,
      keyterms,
    })

    return jsonResponse(req, 200, {
      transcript: result.transcript,
      detectedLanguage: result.detectedLanguage,
      confidence: result.confidence,
      languageProbability: result.languageProbability,
      model: result.model,
      latencyMs: result.latencyMs,
      provider: 'sarvam-saaras-v4',
    })
  } catch (err) {
    return errorResponse(req, err)
  }
}

const denoRuntime = (globalThis as { Deno?: { serve?: (h: (req: Request) => Promise<Response>) => void } }).Deno
if (typeof denoRuntime?.serve === 'function') {
  denoRuntime.serve(handleTranscribe)
}
