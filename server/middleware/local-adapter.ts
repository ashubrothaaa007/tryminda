import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Connect, ViteDevServer } from 'vite'
import { ensureServerEnv } from '../config/env.js'

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.writableEnded) return
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(payload))
}

const EDGE_ROUTES: Record<string, { modulePath: string; exportName: string }> = {
  '/functions/v1/health': { modulePath: '/supabase/functions/health/index.ts', exportName: 'handleHealth' },
  '/functions/v1/transcribe': { modulePath: '/supabase/functions/transcribe/index.ts', exportName: 'handleTranscribe' },
  '/functions/v1/synthesize': { modulePath: '/supabase/functions/synthesize/index.ts', exportName: 'handleSynthesize' },
  '/functions/v1/evaluate': { modulePath: '/supabase/functions/evaluate/index.ts', exportName: 'handleEvaluate' },
  '/functions/v1/conversation': { modulePath: '/supabase/functions/conversation/index.ts', exportName: 'handleConversation' },
  '/functions/v1/voice-turn': { modulePath: '/supabase/functions/voice-turn/index.ts', exportName: 'handleVoiceTurn' },
  '/functions/v1/sync-progress': { modulePath: '/supabase/functions/sync-progress/index.ts', exportName: 'handleSyncProgress' },
  // Legacy /api aliases mapped cleanly to the same Supabase Edge handlers during local dev
  '/api/health': { modulePath: '/supabase/functions/health/index.ts', exportName: 'handleHealth' },
  '/api/transcribe': { modulePath: '/supabase/functions/transcribe/index.ts', exportName: 'handleTranscribe' },
  '/api/synthesize': { modulePath: '/supabase/functions/synthesize/index.ts', exportName: 'handleSynthesize' },
  '/api/evaluate': { modulePath: '/supabase/functions/evaluate/index.ts', exportName: 'handleEvaluate' },
  '/api/conversation': { modulePath: '/supabase/functions/conversation/index.ts', exportName: 'handleConversation' },
  '/api/voice-turn': { modulePath: '/supabase/functions/voice-turn/index.ts', exportName: 'handleVoiceTurn' },
}

async function readNodeRequestBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

function toWebHeaders(req: IncomingMessage): Headers {
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) {
    if (typeof v === 'string') headers.set(k, v)
    else if (Array.isArray(v)) headers.set(k, v.join(', '))
  }
  return headers
}

async function writeWebResponse(res: ServerResponse, webRes: Response): Promise<void> {
  res.statusCode = webRes.status
  webRes.headers.forEach((value, key) => {
    res.setHeader(key, value)
  })
  const buf = Buffer.from(await webRes.arrayBuffer())
  res.end(buf)
}

/**
 * Vite dev middleware adapter that executes `supabase/functions/*` locally during
 * development without requiring a remote Supabase project or duplicating backend logic.
 */
export function attachLocalApiMiddleware(server: ViteDevServer): void {
  ensureServerEnv()

  const middleware: Connect.NextHandleFunction = async (req, res, next) => {
    const rawUrl = req.url || '/'
    const pathname = rawUrl.split('?')[0]
    if (!pathname.startsWith('/functions/v1/') && !pathname.startsWith('/api/')) {
      return next()
    }

    const route = EDGE_ROUTES[pathname]
    if (!route) {
      return sendJson(res, 404, {
        error: `Unknown Edge Function route: ${pathname}`,
        code: 'BAD_REQUEST',
        retryable: false,
      })
    }

    try {
      const mod = await server.ssrLoadModule(route.modulePath)
      const handler = mod[route.exportName]
      if (typeof handler !== 'function') {
        throw new Error(`Invalid handler export "${route.exportName}" in ${route.modulePath}`)
      }

      const method = (req.method ?? 'GET').toUpperCase()
      const hasBody = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS'
      const bodyBuffer = hasBody ? await readNodeRequestBody(req) : undefined

      const host = req.headers.host || 'localhost:8443'
      const webReq = new Request(`http://${host}${rawUrl}`, {
        method,
        headers: toWebHeaders(req),
        ...(hasBody && bodyBuffer ? { body: new Uint8Array(bodyBuffer) } : {}),
      })

      const webRes = (await handler(webReq)) as Response
      await writeWebResponse(res, webRes)
    } catch (err) {
      server.ssrFixStacktrace(err as Error)
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Local Edge Function middleware failure',
        code: 'INTERNAL_ERROR',
        retryable: false,
      })
    }
  }

  server.middlewares.use(middleware)
}
