import { decodeBase64ToBytes } from '../_shared/audio.ts'
import { runVoiceTurn } from '../_shared/conversation.ts'
import { handleCorsPreflight } from '../_shared/cors.ts'
import { EdgeAppError, errorResponse, jsonResponse } from '../_shared/errors.ts'
import { checkEdgeRateLimit } from '../_shared/rate-limit.ts'
import { asRecord, parseJsonBody, validateConversationRequest } from '../_shared/types.ts'

export async function handleVoiceTurn(req: Request): Promise<Response> {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight

  try {
    if (req.method !== 'POST') {
      throw new EdgeAppError(405, 'BAD_REQUEST', 'Method not allowed. Use POST.', false)
    }

    checkEdgeRateLimit(req, 'voice-turn', 25, 60_000)

    const contentType = req.headers.get('content-type') ?? ''
    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData()
      const fileEntry = form.get('audio') ?? form.get('file')
      if (!(fileEntry instanceof Blob)) {
        throw new EdgeAppError(400, 'BAD_REQUEST', 'Recorded audio file is required.', false)
      }

      const rawMeta = form.get('metadata') ?? form.get('payload')
      let metaObj: Record<string, unknown> = {}
      if (typeof rawMeta === 'string' && rawMeta.trim()) {
        try {
          metaObj = asRecord(JSON.parse(rawMeta), 'Invalid metadata JSON in multipart upload.')
        } catch {
          throw new EdgeAppError(400, 'BAD_REQUEST', 'Malformed JSON in metadata field.', false)
        }
      }

      const conv = validateConversationRequest({ ...metaObj, transcript: '', source: 'speech' })
      const bytes = new Uint8Array(await fileEntry.arrayBuffer())
      const durationSeconds = typeof metaObj.durationSeconds === 'number' ? metaObj.durationSeconds : undefined
      const keyterms = Array.isArray(metaObj.keyterms)
        ? metaObj.keyterms.filter((x): x is string => typeof x === 'string')
        : undefined
      const lang = typeof metaObj.lang === 'string' ? metaObj.lang : conv.targetLangTag

      const result = await runVoiceTurn({
        audioBytes: bytes,
        mimeType: fileEntry.type || 'audio/webm',
        durationSeconds,
        keyterms,
        conversation: { ...conv, targetLangTag: lang },
      })

      return jsonResponse(req, 200, result)
    }

    const body = await parseJsonBody(req)
    if (typeof body.audioBase64 !== 'string' || body.audioBase64.length < 16) {
      throw new EdgeAppError(400, 'BAD_REQUEST', 'audioBase64 is required.', false)
    }

    const metaObj = body.metadata && typeof body.metadata === 'object'
      ? asRecord(body.metadata)
      : body

    const conv = validateConversationRequest({ ...metaObj, transcript: '', source: 'speech' })
    const bytes = decodeBase64ToBytes(body.audioBase64)
    const keyterms = Array.isArray(metaObj.keyterms)
      ? metaObj.keyterms.filter((x): x is string => typeof x === 'string')
      : undefined
    const lang = typeof metaObj.lang === 'string' ? metaObj.lang : conv.targetLangTag

    const result = await runVoiceTurn({
      audioBytes: bytes,
      mimeType: typeof body.mimeType === 'string' ? body.mimeType : 'audio/webm',
      durationSeconds: typeof body.durationSeconds === 'number' ? body.durationSeconds : undefined,
      keyterms,
      conversation: { ...conv, targetLangTag: lang },
    })

    return jsonResponse(req, 200, result)
  } catch (err) {
    return errorResponse(req, err)
  }
}

const denoRuntime = (globalThis as { Deno?: { serve?: (h: (req: Request) => Promise<Response>) => void } }).Deno
if (typeof denoRuntime?.serve === 'function') {
  denoRuntime.serve(handleVoiceTurn)
}
