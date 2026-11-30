import { buildCorsHeaders } from './cors.ts'

export type ErrorCode =
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMITED'
  | 'PROVIDER_AUTH_ERROR'
  | 'PROVIDER_TIMEOUT'
  | 'PROVIDER_UNAVAILABLE'
  | 'INTERNAL_ERROR'

export class EdgeAppError extends Error {
  readonly status: number
  readonly code: ErrorCode
  readonly retryable: boolean

  constructor(status: number, code: ErrorCode, message: string, retryable = false) {
    super(message)
    this.name = 'EdgeAppError'
    this.status = status
    this.code = code
    this.retryable = retryable
  }
}

export function normalizeProviderError(provider: 'sarvam-stt' | 'sarvam-tts' | 'gemini', err: unknown): EdgeAppError {
  if (err instanceof EdgeAppError) return err

  const msg = err instanceof Error ? err.message : String(err)
  const lower = msg.toLowerCase()
  const statusGuess =
    typeof (err as { status?: number })?.status === 'number'
      ? (err as { status: number }).status
      : typeof (err as { statusCode?: number })?.statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 0

  if (statusGuess === 401 || statusGuess === 403 || lower.includes('api key') || lower.includes('unauthorized') || lower.includes('invalid_api_key')) {
    return new EdgeAppError(503, 'PROVIDER_AUTH_ERROR', `${provider} authentication is not configured or rejected.`, false)
  }

  if (statusGuess === 429 || lower.includes('rate limit') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return new EdgeAppError(429, 'RATE_LIMITED', `${provider} rate limit exceeded. Please pause briefly and try again.`, true)
  }

  if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('aborted')) {
    return new EdgeAppError(504, 'PROVIDER_TIMEOUT', `${provider} timed out while processing your request.`, true)
  }

  if (statusGuess >= 400 && statusGuess < 500) {
    return new EdgeAppError(400, 'BAD_REQUEST', `${provider} rejected the request parameters.`, false)
  }

  return new EdgeAppError(502, 'PROVIDER_UNAVAILABLE', `${provider} is temporarily unavailable.`, true)
}

export function jsonResponse(req: Request, status: number, body: unknown, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...buildCorsHeaders(req),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  })
}

export function errorResponse(req: Request, err: unknown): Response {
  const appErr =
    err instanceof EdgeAppError
      ? err
      : new EdgeAppError(500, 'INTERNAL_ERROR', err instanceof Error ? err.message : 'Unexpected server error.', false)

  return jsonResponse(req, appErr.status, {
    error: appErr.message,
    code: appErr.code,
    retryable: appErr.retryable,
  })
}
