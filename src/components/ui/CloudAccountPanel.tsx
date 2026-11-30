import { useState } from 'react'
import { Cloud, LogOut, RefreshCw } from 'lucide-react'
import { useSupabaseAuth } from '@/services/supabase/auth'

interface CloudAccountPanelProps {
  compact?: boolean
  hideWhenUnconfigured?: boolean
  onAuthenticated?: () => void
}

export function CloudAccountPanel({
  compact = false,
  hideWhenUnconfigured = false,
  onAuthenticated,
}: CloudAccountPanelProps) {
  const {
    configured,
    loading,
    syncing,
    user,
    error,
    lastSyncedAt,
    signInWithEmail,
    signUpWithEmail,
    signInWithGoogle,
    signOut,
    syncNow,
    clearError,
  } = useSupabaseAuth()

  const [mode, setMode] = useState<'signin' | 'signup'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')

  if (!configured) {
    if (hideWhenUnconfigured) return null
    return (
      <p className="text-[14px] leading-relaxed text-cream/80">
        Cloud sync isn’t enabled in this local session. Your progress saves automatically on this device so you can start exploring right away.
      </p>
    )
  }

  if (user) {
    return (
      <div className="rounded-2xl bg-lime/10 p-4 text-[13px] ring-1 ring-lime/25">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 font-bold text-cream">
              <Cloud className="h-4 w-4 text-lime" />
              Cloud Sync Active
            </div>
            <div className="mt-0.5 text-cream/80">{user.email ?? 'Signed-in Explorer'}</div>
            {lastSyncedAt && (
              <div className="mt-0.5 text-[11px] text-sage">
                Last synced {new Date(lastSyncedAt).toLocaleTimeString()}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void syncNow()}
              disabled={syncing}
              className="btn-ghost inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Syncing…' : 'Sync'}
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="btn-ghost inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] hover:text-coral"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </div>
        </div>
      </div>
    )
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!email.trim() || password.length < 6) return
    const ok =
      mode === 'signin'
        ? await signInWithEmail(email, password)
        : await signUpWithEmail(email, password, name)
    if (ok && onAuthenticated) {
      onAuthenticated()
    }
  }

  return (
    <div className={`rounded-2xl bg-white/5 ${compact ? 'p-4' : 'p-5'} ring-1 ring-white/10`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[14px] font-bold text-cream">
          <Cloud className="h-4 w-4 text-lime" />
          {mode === 'signin' ? 'Sign in to sync your progress' : 'Create cloud save account'}
        </div>
        <button
          type="button"
          onClick={() => {
            clearError()
            setMode((m) => (m === 'signin' ? 'signup' : 'signin'))
          }}
          className="text-[12px] font-semibold text-lime hover:underline"
        >
          {mode === 'signin' ? 'Create account' : 'Already have an account?'}
        </button>
      </div>

      <form onSubmit={submit} className="mt-3 space-y-2.5">
        {mode === 'signup' && (
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Explorer name (optional)"
            className="h-10 w-full rounded-xl bg-black/25 px-3 text-[13px] text-cream placeholder:text-sage/60 outline-none ring-1 ring-white/15 focus:ring-lime/50"
          />
        )}
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Email address"
          className="h-10 w-full rounded-xl bg-black/25 px-3 text-[13px] text-cream placeholder:text-sage/60 outline-none ring-1 ring-white/15 focus:ring-lime/50"
        />
        <input
          type="password"
          required
          minLength={6}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password (min 6 characters)"
          className="h-10 w-full rounded-xl bg-black/25 px-3 text-[13px] text-cream placeholder:text-sage/60 outline-none ring-1 ring-white/15 focus:ring-lime/50"
        />
        {error && <p className="text-[12px] text-amber-300">{error}</p>}
        <div className="flex flex-wrap gap-2 pt-1">
          <button type="submit" disabled={loading} className="btn-primary flex-1 py-2.5 text-[13px]">
            {loading ? 'Working…' : mode === 'signin' ? 'Sign in & Sync' : 'Create & Sync'}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void signInWithGoogle()}
            className="btn-ghost px-4 py-2.5 text-[13px]"
          >
            Continue with Google
          </button>
        </div>
      </form>
    </div>
  )
}
