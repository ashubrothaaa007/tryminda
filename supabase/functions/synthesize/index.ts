import { buildCorsHeaders, handleCorsPreflight } from '../_shared/cors.ts'
import { EdgeAppError, errorResponse, jsonResponse } from '../_shared/errors.ts'
import { checkEdgeRateLimit } from '../_shared/rate-limit.ts'
import { synthesizeWithSarvam } from '../_shared/sarvam.ts'
import { parseJsonBody, validateSynthesizeRequest } from '../_shared/types.ts'

export async function handleSynthesize(req: Request): Promise<Response> {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight

  try {
    if (req.method !== 'POST') {
      throw new EdgeAppError(405, 'BAD_REQUEST', 'Method not allowed. Use POST.', false)
    }

    checkEdgeRateLimit(req, 'synthesize', 45, 60_000)

    const body = await parseJsonBody(req)
    const parsed = validateSynthesizeRequest(body)

    const result = await synthesizeWithSarvam({
      text: parsed.text,
      lang: parsed.lang,
      speaker: parsed.speaker,
      npcId: parsed.npcId,
      gender: parsed.gender,
      pace: parsed.pace,
      proficiency: parsed.proficiency,
      slow: parsed.slow,
      codec: parsed.codec,
    })

    if (parsed.format === 'json') {
      return jsonResponse(req, 200, {
        audio: result.audioBase64,
        mimeType: result.mimeType,
        speaker: result.speaker,
        languageCode: result.languageCode,
        pace: result.pace,
        model: result.model,
        cached: result.cached,
        latencyMs: result.latencyMs,
        provider: 'sarvam-bulbul-v4-flash',
      })
    }

    return new Response(Uint8Array.from(result.audioBytes), {
      status: 200,
      headers: {
        ...buildCorsHeaders(req),
        'Content-Type': result.mimeType,
        'Cache-Control': 'private, max-age=1800',
        'X-Minda-Speaker': result.speaker,
        'X-Minda-Cached': String(result.cached),
        'X-Minda-Latency-Ms': String(result.latencyMs),
      },
    })
  } catch (err) {
    return errorResponse(req, err)
  }
}

const denoRuntime = (globalThis as { Deno?: { serve?: (h: (req: Request) => Promise<Response>) => void } }).Deno
if (typeof denoRuntime?.serve === 'function') {
  denoRuntime.serve(handleSynthesize)
}
