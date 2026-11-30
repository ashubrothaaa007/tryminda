import type { User } from '@supabase/supabase-js'
import { create } from 'zustand'
import { registerSessionTokenProvider } from '../config'
import { getSupabaseClient, isSupabaseConfigured } from './client'
import { reconcileCloudProgress } from './sync'

interface AuthState {
  configured: boolean
  initialized: boolean
  loading: boolean
  syncing: boolean
  user: User | null
  accessToken: string | null
  error: string | null
  lastSyncedAt: string | null
  init: () => Promise<void>
  signInWithEmail: (email: string, password: string) => Promise<boolean>
  signUpWithEmail: (email: string, password: string, displayName?: string) => Promise<boolean>
  signInWithGoogle: () => Promise<void>
  signOut: () => Promise<void>
  syncNow: () => Promise<boolean>
  clearError: () => void
}

let initializedOnce = false

export const useSupabaseAuth = create<AuthState>((set, get) => ({
  configured: isSupabaseConfigured(),
  initialized: !isSupabaseConfigured(),
  loading: false,
  syncing: false,
  user: null,
  accessToken: null,
  error: null,
  lastSyncedAt: null,

  init: async () => {
    registerSessionTokenProvider(() => get().accessToken)
    const client = getSupabaseClient()
    if (!client) {
      set({ configured: false, initialized: true, user: null, accessToken: null })
      return
    }
    if (initializedOnce) return
    initializedOnce = true

    set({ loading: true })
    try {
      const { data, error } = await client.auth.getSession()
      if (error) {
        set({ error: error.message, initialized: true, loading: false })
      } else {
        const session = data.session
        set({
          configured: true,
          initialized: true,
          loading: false,
          user: session?.user ?? null,
          accessToken: session?.access_token ?? null,
        })
        if (session?.access_token) {
          void get().syncNow()
        }
      }

      client.auth.onAuthStateChange((event, session) => {
        set({
          user: session?.user ?? null,
          accessToken: session?.access_token ?? null,
          error: null,
        })
        if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.access_token) {
          void get().syncNow()
        }
      })
    } catch (err) {
      set({
        initialized: true,
        loading: false,
        error: err instanceof Error ? err.message : 'Unable to restore session.',
      })
    }
  },

  signInWithEmail: async (email, password) => {
    const client = getSupabaseClient()
    if (!client) {
      set({ error: 'Cloud accounts are not configured yet. Continuing in Guest Mode.' })
      return false
    }
    set({ loading: true, error: null })
    const { data, error } = await client.auth.signInWithPassword({ email: email.trim(), password })
    if (error) {
      set({ loading: false, error: error.message })
      return false
    }
    set({
      loading: false,
      user: data.user,
      accessToken: data.session?.access_token ?? null,
    })
    if (data.session?.access_token) {
      await get().syncNow()
    }
    return true
  },

  signUpWithEmail: async (email, password, displayName) => {
    const client = getSupabaseClient()
    if (!client) {
      set({ error: 'Cloud accounts are not configured yet. Continuing in Guest Mode.' })
      return false
    }
    set({ loading: true, error: null })
    const { data, error } = await client.auth.signUp({
      email: email.trim(),
      password,
      options: displayName ? { data: { full_name: displayName.trim() } } : undefined,
    })
    if (error) {
      set({ loading: false, error: error.message })
      return false
    }
    set({
      loading: false,
      user: data.user,
      accessToken: data.session?.access_token ?? null,
      error: data.session ? null : 'Check your inbox to verify your email, then sign in.',
    })
    if (data.session?.access_token) {
      await get().syncNow()
    }
    return Boolean(data.session)
  },

  signInWithGoogle: async () => {
    const client = getSupabaseClient()
    if (!client) {
      set({ error: 'Google sign-in requires Supabase configuration.' })
      return
    }
    set({ loading: true, error: null })
    const { error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
      },
    })
    if (error) {
      set({ loading: false, error: error.message })
    }
  },

  signOut: async () => {
    const client = getSupabaseClient()
    if (client) {
      await client.auth.signOut().catch(() => {})
    }
    set({ user: null, accessToken: null, error: null })
  },

  syncNow: async () => {
    set({ syncing: true })
    try {
      const res = await reconcileCloudProgress()
      set({ syncing: false, ...(res.ok ? { lastSyncedAt: new Date().toISOString() } : {}) })
      return res.ok
    } catch {
      set({ syncing: false })
      return false
    }
  },

  clearError: () => set({ error: null }),
}))
