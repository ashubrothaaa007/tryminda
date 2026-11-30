import { EdgeAppError } from './errors.ts'

interface Bucket {
  count: number
  resetAt: number
}

const buckets = new Map<string, Bucket>()

export function checkEdgeRateLimit(req: Request, scope: string, maxRequests: number, windowMs: number): void {
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('cf-connecting-ip') ||
    req.headers.get('x-real-ip') ||
    'local'

  const key = `${scope}:${ip}`
  const now = Date.now()

  if (buckets.size > 500) {
    for (const [k, v] of buckets) {
      if (v.resetAt <= now) buckets.delete(k)
    }
  }

  const existing = buckets.get(key)
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return
  }

  if (existing.count >= maxRequests) {
    throw new EdgeAppError(429, 'RATE_LIMITED', 'Too many requests in a short window. Please wait a few seconds.', true)
  }

  existing.count += 1
}
