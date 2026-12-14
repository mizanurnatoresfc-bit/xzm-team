import { createClient } from '@supabase/supabase-js'
import { createNetGuard } from './netGuard'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const supabaseConfigured = Boolean(url && anonKey)

// One tab may not flood the database API: see lib/netGuard.ts (a queue of 6, shared duplicate reads, a pause when the server fails).
export const netGuard = createNetGuard({ base: url || 'https://placeholder.supabase.co' })

/** May a timer refresh in the background now? Not while the tab is hidden, and not while the server is failing
 *  (then the pause grows from 15 s to 5 min until one call succeeds). A person's own click is never held back. */
export const backgroundOk = () => (typeof document === 'undefined' || document.visibilityState === 'visible') && netGuard.backgroundOk()

/** Live updates over Supabase Realtime. A build with VITE_REALTIME=off uses the timers only (every screen already has one). */
export const realtimeOn = import.meta.env.VITE_REALTIME !== 'off'

export const supabase = createClient(
  url || 'https://placeholder.supabase.co',
  anonKey || 'public-anon-key-not-configured',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
    global: { fetch: netGuard.fetch },
  },
)
