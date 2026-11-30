import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL, isSupabaseClientConfigured } from '../config'

let cachedClient: SupabaseClient | null = null

export function isSupabaseConfigured(): boolean {
  return isSupabaseClientConfigured()
}

/**
 * Returns the lazily initialized Supabase client when public Supabase env keys
 * are configured, or `null` when MINDA is running in Guest / Demo Mode.
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseClientConfigured()) return null
  if (!cachedClient) {
    cachedClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: 'minda-supabase-auth',
      },
    })
  }
  return cachedClient
}
