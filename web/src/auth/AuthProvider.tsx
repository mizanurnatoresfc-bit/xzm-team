import { clearAllDrafts } from '../lib/draft'
import { removePushDevice, stopNotices } from '../lib/notices'
import { pushToken } from '../lib/native'
import {
  createContext, useCallback, useContext, useEffect, useMemo, useState,
  type PropsWithChildren,
} from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { menuApi } from '../lib/menu'
import { browserStore, classifyError, withTimeout } from '../lib/routeOffline'
import { clearAuthSnapshot, readAuthSnapshot, readStoredSession, saveAuthSnapshot } from '../lib/authOffline'

export type PermissionGrant = {
  permission_code: string
  scope_type: 'global' | 'zone' | 'hub'
  zone_id: string | null
  hub_id: string | null
  is_super: boolean
}

/** A Super Admin looking at the app the way one role sees it. Only menus, buttons and pages change on this
 *  device — the database still answers as the Super Admin, so this is a preview, not a login. */
export type ViewAs = { id: string; name: string; permissions: string[]; is_super: boolean; panels: string[] | null; view: 'self' | 'hub' | 'zone' | null
  /** The pages this role is limited to (null = no limit). */
  menu?: string[] | null }
const VIEW_AS_KEY = 'xzm_viewas'
function readViewAs(): ViewAs | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(VIEW_AS_KEY) || 'null') as ViewAs | null
    return v && typeof v.id === 'string' && Array.isArray(v.permissions) ? v : null
  } catch { return null }
}

type AuthContextValue = {
  session: Session | null
  grants: PermissionGrant[]
  loading: boolean
  signIn: (email: string, password: string, portal?: 'staff' | 'admin') => Promise<void>
  signOut: () => Promise<void>
  can: (permission: string) => boolean
  refreshGrants: () => Promise<void>
  /** Set when an admin created the account or reset its password: only the change-password page opens. */
  mustChangePassword: boolean
  /** True after arriving through a "forgot password" email link, until a new password is saved. */
  recovering: boolean
  endRecovery: () => void
  /** True for a real Super Admin, also while previewing another role. */
  isSuperAdmin: boolean
  /** The role being previewed, or null. */
  /** The pages this person is limited to, from their roles (null = no limit). */
  menu: string[] | null
  menuUnavailable: boolean
  viewAs: ViewAs | null
  setViewAs: (role: ViewAs | null) => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

/** invalid | locked | blocked | rate_limited | bad_request | network */
export class LoginError extends Error {
  code: string
  lockedUntil?: string
  constructor(code: string, lockedUntil?: string) { super(code); this.code = code; this.lockedUntil = lockedUntil }
}

const offlineStore = browserStore()
/** No internet (or the server did not answer): then what the phone kept is used instead of throwing the person to the login page. */
const looksOffline = (e: unknown) => (typeof navigator !== 'undefined' && navigator.onLine === false) || classifyError(e) === 'network'
/** The signed-in session; with no internet and an access token that cannot be renewed, the login kept on the phone (the library renews it by itself once there is internet). */
async function currentSession(): Promise<Session | null> {
  const stored = () => readStoredSession<Session>(offlineStore, import.meta.env.VITE_SUPABASE_URL ?? '')
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false
  // no internet: do not wait for the library, which keeps trying to renew an expired access token for minutes
  if (offline) { const s = stored(); if (s) return s }
  // a weak signal (the phone thinks it is online) can also hang that renewal: after 4 seconds the stored login names the person
  try {
    const { data } = await withTimeout(supabase.auth.getSession(), 4000)
    return data.session
  } catch (e) { return classifyError(e) === 'network' ? stored() : null }
}

const RECOVER_KEY = 'xzm_recover'
// The email link lands with "type=recovery" in the address; note it before the sign-in library tidies the address.
const cameByRecoveryLink = typeof location !== 'undefined' && /type=recovery/.test(location.hash + location.search)
function readRecover(): boolean { try { return cameByRecoveryLink || sessionStorage.getItem(RECOVER_KEY) === '1' } catch { return cameByRecoveryLink } }

export function AuthProvider({ children }: PropsWithChildren) {
  const [recovering, setRecovering] = useState(readRecover)
  const markRecovery = useCallback((on: boolean) => {
    setRecovering(on)
    try { if (on) sessionStorage.setItem(RECOVER_KEY, '1'); else sessionStorage.removeItem(RECOVER_KEY) } catch { /* private window */ }
  }, [])
  const endRecovery = useCallback(() => markRecovery(false), [markRecovery])
  const [session, setSession] = useState<Session | null>(null)
  const [grants, setGrants] = useState<PermissionGrant[]>([])
  const [loading, setLoading] = useState(true)
  const [mustChangePassword, setMustChange] = useState(false)
  const [ownMenu, setOwnMenu] = useState<string[] | null | undefined>(undefined)
  const [viewAsPick, setViewAsPick] = useState<ViewAs | null>(readViewAs)
  const setViewAs = useCallback((role: ViewAs | null) => {
    setViewAsPick(role)
    try { if (role) sessionStorage.setItem(VIEW_AS_KEY, JSON.stringify(role)); else sessionStorage.removeItem(VIEW_AS_KEY) } catch { /* private mode */ }
  }, [])

  const refreshGrants = useCallback(async () => {
    const current = await currentSession()
    if (!current) {
      setGrants([])
      setMustChange(false)
      setOwnMenu(undefined)
      return
    }
    try {
      // One failed or hung load used to be final: grants stayed empty (no menu, no manager pages) until a reload.
      // DE-FINAL-01, release run 46677086685: a hub manager's fresh sign-in sent no my_permissions at all and the pickup
      // page showed only the personal panel. Try twice more while the same person is still signed in, then give up as before.
      const load = () => withTimeout(Promise.all([
        supabase.rpc('my_permissions'),
        supabase.from('profiles').select('must_change_password').eq('id', current.user.id).maybeSingle(),
      ]), 8000).then(([perm, profile]) => { if (perm.error) throw perm.error; if (profile.error) throw profile.error; return [perm, profile] as const })
      let res: Awaited<ReturnType<typeof load>> | null = null
      for (let attempt = 0; !res; attempt++) {
        try { res = await load() } catch (e) {
          // Straight to the snapshot below when there is no internet or a snapshot to open with (offline use stays as fast as before).
          // A timeout reads as "network" too: on a fresh sign-in (no snapshot yet) that is exactly the case to try again.
          const noNet = typeof navigator !== 'undefined' && navigator.onLine === false
          const snapshot = looksOffline(e) && !!readAuthSnapshot<PermissionGrant>(offlineStore, current.user.id)
          if (attempt >= 2 || noNet || snapshot || (await currentSession())?.user.id !== current.user.id) throw e
          await new Promise(r => setTimeout(r, attempt === 0 ? 1000 : 3000))
        }
      }
      const [{ data }, prof] = res
      const mustChange = Boolean((prof.data as { must_change_password?: boolean } | null)?.must_change_password)
      const loaded = (data ?? []) as PermissionGrant[]
      const menu = await menuApi.mine().catch(() => undefined)
      setMustChange(mustChange)
      setGrants(loaded)
      setOwnMenu(menu)
      saveAuthSnapshot(offlineStore, current.user.id, { grants: loaded, mustChange, menu })
    } catch (e) {
      // no internet: open with what was loaded last time (the database still refuses anything the person may not do)
      const kept = looksOffline(e) ? readAuthSnapshot<PermissionGrant>(offlineStore, current.user.id) : null
      if (!kept) throw e
      setMustChange(kept.mustChange)
      setGrants(kept.grants)
      setOwnMenu(kept.menu)
    }
  }, [])

  useEffect(() => {
    let alive = true
    currentSession().then(async found => {
      if (!alive) return
      setSession(found)
      if (found) {
        try { await refreshGrants() } catch { setGrants([]) }
      }
      if (alive) setLoading(false)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, next) => {
      // The library found no usable login only because it could not renew an expired one with no internet (the login is still stored): keep the person in.
      // It renews by itself once there is internet and then sends TOKEN_REFRESHED. A real sign-out removes the stored login, so it is not affected.
      if (event === 'INITIAL_SESSION' && !next && readStoredSession(offlineStore, import.meta.env.VITE_SUPABASE_URL ?? '')) return
      if (event === 'PASSWORD_RECOVERY') markRecovery(true)
      if (event === 'SIGNED_OUT') markRecovery(false)
      setSession(next)
      if (!next) {
        setGrants([])
        setOwnMenu(undefined)
      }
      else queueMicrotask(() => { void refreshGrants().catch(() => setGrants([])) })
    })
    return () => {
      alive = false
      subscription.unsubscribe()
    }
  }, [refreshGrants, markRecovery])

  // Sign-in goes through the auth-login Edge Function, which counts failed passwords
  // and locks the account (5 failures -> 30 minutes). See supabase/functions/auth-login.
  const signIn = useCallback(async (email: string, password: string, portal: 'staff' | 'admin' = 'staff') => {
    const { data, error } = await supabase.functions.invoke('auth-login', { body: { email, password, portal } })
    if (error) {
      let body: { error?: string, locked_until?: string } = {}
      const ctx = (error as { context?: Response }).context
      try { if (ctx && typeof ctx.json === 'function') body = await ctx.json() } catch { /* not JSON */ }
      throw new LoginError(body.error ?? 'network', body.locked_until)
    }
    const tokens = data as { access_token?: string, refresh_token?: string }
    if (!tokens?.access_token || !tokens.refresh_token) throw new LoginError('network')
    const { error: setErr } = await supabase.auth.setSession({ access_token: tokens.access_token, refresh_token: tokens.refresh_token })
    if (setErr) throw new LoginError(/locked|not active/i.test(setErr.message) ? 'blocked' : 'network')
    try {
      await refreshGrants()
    } catch {
      await supabase.auth.signOut({ scope: 'local' })
      throw new LoginError('network')
    }
  }, [refreshGrants])

  const signOut = useCallback(async () => {
    stopNotices()
    clearAllDrafts()
    await removePushDevice(pushToken()).catch(() => undefined)
    setViewAs(null)
    const me = session?.user.id
    const { error } = await supabase.auth.signOut()
    if (error) throw error
    if (me) clearAuthSnapshot(offlineStore, me)
  }, [setViewAs, session])

  const isSuperAdmin = useMemo(() => grants.some(g => g.is_super), [grants])
  // The preview only ever narrows what a real Super Admin sees; nobody else can turn it on.
  const viewAs = isSuperAdmin ? viewAsPick : null
  const shown = useMemo<PermissionGrant[]>(() => !viewAs ? grants
    : viewAs.is_super ? [{ permission_code: '*', scope_type: 'global', zone_id: null, hub_id: null, is_super: true }]
    : viewAs.permissions.map(code => ({ permission_code: code, scope_type: 'global' as const, zone_id: null, hub_id: null, is_super: false })), [grants, viewAs])
  const can = useCallback((permission: string) =>
    shown.some(g => g.is_super || g.permission_code === permission), [shown])

  const value = useMemo(() => ({
    session, grants: shown, loading, signIn, signOut, can, refreshGrants, mustChangePassword: mustChangePassword || (recovering && !!session), recovering: recovering && !!session, endRecovery, isSuperAdmin, viewAs, setViewAs,
    menu: viewAs ? (viewAs.is_super ? null : viewAs.menu ?? null) : (ownMenu === undefined ? [] : ownMenu),
    menuUnavailable: !viewAs && ownMenu === undefined,
  }), [ownMenu, session, shown, loading, signIn, signOut, can, refreshGrants, mustChangePassword, recovering, endRecovery, isSuperAdmin, viewAs, setViewAs])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthProvider')
  return value
}
