import { runConversation } from '../_shared/conversation.ts'
import { handleCorsPreflight } from '../_shared/cors.ts'
import { EdgeAppError, errorResponse, jsonResponse } from '../_shared/errors.ts'
import { checkEdgeRateLimit } from '../_shared/rate-limit.ts'
import { parseJsonBody, validateConversationRequest } from '../_shared/types.ts'

export async function handleConversation(req: Request): Promise<Response> {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight

  try {
    if (req.method !== 'POST') {
      throw new EdgeAppError(405, 'BAD_REQUEST', 'Method not allowed. Use POST.', false)
    }

    checkEdgeRateLimit(req, 'conversation', 30, 60_000)

    const body = await parseJsonBody(req)
    const parsed = validateConversationRequest(body)
    if (parsed.mode === 'npc' && !parsed.transcript) {
      throw new EdgeAppError(400, 'BAD_REQUEST', 'Player transcript is required for NPC dialogue turns.', false)
    }

    const result = await runConversation(parsed)
    return jsonResponse(req, 200, result)
  } catch (err) {
    return errorResponse(req, err)
  }
}

const denoRuntime = (globalThis as { Deno?: { serve?: (h: (req: Request) => Promise<Response>) => void } }).Deno
if (typeof denoRuntime?.serve === 'function') {
  denoRuntime.serve(handleConversation)
}
