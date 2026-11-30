import { handleCorsPreflight } from '../_shared/cors.ts'
import { getEdgeConfig } from '../_shared/env.ts'
import { errorResponse, jsonResponse } from '../_shared/errors.ts'

export async function handleHealth(req: Request): Promise<Response> {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight

  try {
    if (req.method !== 'GET' && req.method !== 'POST') {
      return jsonResponse(req, 405, { error: 'Method not allowed', code: 'BAD_REQUEST', retryable: false })
    }

    const cfg = getEdgeConfig()
    const sarvamConfigured = Boolean(cfg.sarvamApiKey)
    const geminiConfigured = Boolean(cfg.geminiApiKey)
    const supabaseConfigured = Boolean(cfg.supabaseUrl)
    const mode = sarvamConfigured && geminiConfigured
      ? 'cloud'
      : sarvamConfigured || geminiConfigured
        ? 'hybrid'
        : 'demo'

    return jsonResponse(req, 200, {
      ok: true,
      runtime: 'supabase-edge',
      mode,
      providers: {
        sarvamStt: { configured: sarvamConfigured, model: cfg.sarvamSttModel },
        sarvamTts: { configured: sarvamConfigured, model: cfg.sarvamTtsModel },
        gemini: {
          configured: geminiConfigured,
          model: cfg.geminiModel,
          fallbackModel: cfg.geminiFallbackModel,
        },
        supabase: { configured: supabaseConfigured },
      },
      limits: {
        maxRecordingSeconds: cfg.maxRecordingSeconds,
        maxAudioBytes: cfg.maxAudioBytes,
        ttsMaxChars: cfg.ttsMaxChars,
      },
      features: {
        browserFallback: cfg.enableBrowserFallback,
        localEvaluation: cfg.enableLocalEvaluation,
      },
      timestamp: new Date().toISOString(),
    })
  } catch (err) {
    return errorResponse(req, err)
  }
}

const denoRuntime = (globalThis as { Deno?: { serve?: (h: (req: Request) => Promise<Response>) => void } }).Deno
if (typeof denoRuntime?.serve === 'function') {
  denoRuntime.serve(handleHealth)
}
