import fs from 'node:fs'
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import path from 'node:path'
import { ensureServerEnv } from './config/env.js'
import { getEdgeConfig } from '../supabase/functions/_shared/env.js'
import { handleConversation } from '../supabase/functions/conversation/index.js'
import { handleEvaluate } from '../supabase/functions/evaluate/index.js'
import { handleHealth } from '../supabase/functions/health/index.js'
import { handleSyncProgress } from '../supabase/functions/sync-progress/index.js'
import { handleSynthesize } from '../supabase/functions/synthesize/index.js'
import { handleTranscribe } from '../supabase/functions/transcribe/index.js'
import { handleVoiceTurn } from '../supabase/functions/voice-turn/index.js'

ensureServerEnv()

const PORT = Number.parseInt(process.env.PORT || '8080', 10)
const HOST = process.env.HOST || '0.0.0.0'
const DIST_DIR = path.resolve(process.cwd(), 'dist')
const MAX_BODY_BYTES = 4 * 1024 * 1024

type EdgeHandler = (req: Request) => Promise<Response>

const EDGE_HANDLERS: Record<string, EdgeHandler> = {
  '/functions/v1/health': handleHealth,
  '/functions/v1/transcribe': handleTranscribe,
  '/functions/v1/synthesize': handleSynthesize,
  '/functions/v1/evaluate': handleEvaluate,
  '/functions/v1/conversation': handleConversation,
  '/functions/v1/voice-turn': handleVoiceTurn,
  '/functions/v1/sync-progress': handleSyncProgress,
  // Backwards-compatible aliases
  '/api/health': handleHealth,
  '/api/transcribe': handleTranscribe,
  '/api/synthesize': handleSynthesize,
  '/api/evaluate': handleEvaluate,
  '/api/conversation': handleConversation,
  '/api/voice-turn': handleVoiceTurn,
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.webm': 'audio/webm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.wasm': 'application/wasm',
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.writableEnded) return
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(payload))
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.byteLength
    if (total > MAX_BODY_BYTES) {
      throw new Error('Request payload exceeds server limit')
    }
    chunks.push(buf)
  }
  return Buffer.concat(chunks)
}

function toHeaders(req: IncomingMessage): Headers {
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) {
    if (typeof v === 'string') headers.set(k, v)
    else if (Array.isArray(v)) headers.set(k, v.join(', '))
  }
  return headers
}

async function pipeWebResponse(res: ServerResponse, webRes: Response): Promise<void> {
  res.statusCode = webRes.status
  webRes.headers.forEach((value, key) => {
    res.setHeader(key, value)
  })
  const buf = Buffer.from(await webRes.arrayBuffer())
  res.end(buf)
}

function serveStaticFile(res: ServerResponse, pathname: string): void {
  const cleanRel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '')
  const candidate = path.resolve(DIST_DIR, cleanRel)

  let filePath = candidate
  if (!candidate.startsWith(DIST_DIR) || !fs.existsSync(candidate) || fs.statSync(candidate).isDirectory()) {
    // Unknown extension asset should return 404; SPA routes fall back to index.html
    if (path.extname(cleanRel)) {
      sendJson(res, 404, { error: 'Asset not found', code: 'BAD_REQUEST', retryable: false })
      return
    }
    filePath = path.join(DIST_DIR, 'index.html')
  }

  if (!fs.existsSync(filePath)) {
    sendJson(res, 503, { error: 'Frontend bundle not built.', code: 'INTERNAL_ERROR', retryable: false })
    return
  }

  const ext = path.extname(filePath).toLowerCase()
  res.statusCode = 200
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream')
  res.setHeader(
    'Cache-Control',
    cleanRel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  )
  res.setHeader('X-Content-Type-Options', 'nosniff')
  fs.createReadStream(filePath).pipe(res)
}

const server = http.createServer(async (req, res) => {
  const rawUrl = req.url || '/'
  const pathname = rawUrl.split('?')[0]

  try {
    const edgeHandler = EDGE_HANDLERS[pathname]
    if (edgeHandler) {
      const method = (req.method || 'GET').toUpperCase()
      const hasBody = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS'
      const bodyBuffer = hasBody ? await readBody(req) : undefined
      const host = req.headers.host || `127.0.0.1:${PORT}`

      const webReq = new Request(`http://${host}${rawUrl}`, {
        method,
        headers: toHeaders(req),
        ...(hasBody && bodyBuffer ? { body: new Uint8Array(bodyBuffer) } : {}),
      })
      const webRes = await edgeHandler(webReq)
      await pipeWebResponse(res, webRes)
      return
    }

    if (pathname.startsWith('/functions/v1/') || pathname.startsWith('/api/')) {
      sendJson(res, 404, { error: `Unknown endpoint: ${pathname}`, code: 'BAD_REQUEST', retryable: false })
      return
    }

    serveStaticFile(res, pathname)
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Unexpected server error',
      code: 'INTERNAL_ERROR',
      retryable: false,
    })
  }
})

server.listen(PORT, HOST, () => {
  const cfg = getEdgeConfig()
  const isLive = Boolean(cfg.sarvamApiKey || cfg.geminiApiKey || cfg.supabaseUrl)
  console.log('[MINDA] Application started successfully.')
  console.log(`[MINDA] Open application: http://localhost:${PORT}`)
  console.log(`[MINDA] Health check: http://localhost:${PORT}/functions/v1/health`)
  console.log(`[MINDA] Mode: ${isLive ? 'Live' : 'Demo'}`)
})
