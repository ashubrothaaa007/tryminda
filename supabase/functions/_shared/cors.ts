import { getEdgeConfig, getRuntimeEnv } from './env.ts'

export function buildCorsHeaders(req?: Request): Record<string, string> {
  const origin = req?.headers.get('origin') ?? ''
  const strictRaw = getRuntimeEnv('MINDA_ALLOWED_ORIGINS').trim()
  const cfg = getEdgeConfig()

  let allowOrigin = '*'
  if (strictRaw && origin) {
    allowOrigin = cfg.allowedOrigins.includes(origin) ? origin : cfg.allowedOrigins[0] ?? 'https://tryminda.vercel.app'
  } else if (origin && (cfg.allowedOrigins.includes(origin) || origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:'))) {
    allowOrigin = origin
  }

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  }
}

export function handleCorsPreflight(req: Request): Response | null {
  if (req.method.toUpperCase() === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req) })
  }
  return null
}
