import { clearAllDrafts } from '../lib/draft'
import { removePushDevice, stopNotices } from '../lib/notices'
import { pushToken } from '../lib/native'
import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type PropsWithChildren,
} from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { menuApi } from '../lib/menu'
import { browserStore, classifyError, withTimeout } from '../lib/routeOffline'
import { clearAuthSnapshot, readAuthSnapshot, readStoredSession, saveAuthSnapshot } from '../lib/authOffline'
import { dropCached } from '../lib/shellCache'
import { createLoadGate } from '../lib/loadGate'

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

const SIG_KEY = 'xzm_sc_sig'
/** A short mark of a long text (not secret, not for security): only to notice "the permissions are not what they were". */
function shortHash(text: string): string {
  let a = 5381, b = 52711
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = (a * 33) ^ c; b = (b * 33) ^ c }
  return `${text.length}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`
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

  // P0 staging (13 Dec 2026): my_permissions was asked 46,000 times for 13,700 page loads. Start-up asked twice at once
  // (start + the library's first event) and the library repeats SIGNED_IN every time the tab comes back to the screen.
  //  * `flight`: loads for the same person that start within 1.5 s share one answer;
  //  * `loadedFor`: a sign-in event for the person whose permissions were read less than a minute ago does not read them again.
  // A call a page makes itself (after a password change, a role change …) always reads again.
  const flight = useRef<{ user: string; at: number; p: Promise<void> } | null>(null)
  const loadedFor = useRef<{ user: string; at: number; sig: string } | null>(null)
  const gate = useRef(createLoadGate()).current
  const loadGrants = useCallback(async (current: Session) => {
    // An answer is written only for the person signed in now, and never over the answer of a load that started later.
    const turn = gate.begin(current.user.id)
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
      // What the page frame kept for this person (hub list, employee pages, menu numbers) follows the permissions: changed → forget it.
      // The mark is also kept for this tab, so a full page reload notices a change made in between.
      if (!turn.fresh()) return   // signed out, another person signed in, or a newer load already answered: drop this one
      turn.commit()
      const sig = shortHash(current.user.id + JSON.stringify([loaded, menu ?? null]))
      let before: string | null = loadedFor.current?.sig ?? null
      try { before ??= sessionStorage.getItem(SIG_KEY); sessionStorage.setItem(SIG_KEY, sig) } catch { /* private window */ }
      if (before !== null && before !== sig) dropCached()
      loadedFor.current = { user: current.user.id, at: Date.now(), sig }
      setMustChange(mustChange)
      setGrants(loaded)
      setOwnMenu(menu)
      saveAuthSnapshot(offlineStore, current.user.id, { grants: loaded, mustChange, menu })
    } catch (e) {
      // no internet: open with what was loaded last time (the database still refuses anything the person may not do)
      const kept = looksOffline(e) ? readAuthSnapshot<PermissionGrant>(offlineStore, current.user.id) : null
      if (!kept) throw e
      if (!turn.fresh()) return
      setMustChange(kept.mustChange)
      setGrants(kept.grants)
      setOwnMenu(kept.menu)
    }
  }, [gate])

  const shareGrants = useCallback(async (fresh = false) => {
    const current = await currentSession()
    gate.setUser(current?.user.id ?? null)
    if (!current) {
      loadedFor.current = null
      setGrants([])
      setMustChange(false)
      setOwnMenu(undefined)
      return
    }
    const uid = current.user.id
    const air = flight.current
    // Start-up, the sign-in form and the library's own events ask at the same moment: they share one load.
    // A page that asks after saving something (a role, a password) passes fresh: it gets a load that started after its save.
    if (air && air.user === uid && Date.now() - air.at < 1500) {
      if (!fresh) return air.p
      await air.p.catch(() => undefined)
    }
    const p = loadGrants(current).finally(() => { if (flight.current?.p === p) flight.current = null })
    flight.current = { user: uid, at: Date.now(), p }
    return p
  }, [loadGrants, gate])
  const refreshGrants = useCallback(() => shareGrants(true), [shareGrants])

  useEffect(() => {
    let alive = true
    currentSession().then(async found => {
      if (!alive) return
      setSession(found)
      if (found) {
        try { await shareGrants() } catch { setGrants([]) }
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
      gate.setUser(next?.user.id ?? null)
      if (!next) {
        loadedFor.current = null
        dropCached()   // signed out here or elsewhere (expired login): nothing kept for the page frame outlives the session
        setGrants([])
        setOwnMenu(undefined)
        return
      }
      // The library sends SIGNED_IN again on every return to the tab and TOKEN_REFRESHED every hour: the same person's
      // permissions, read less than a minute ago, are not read again. Any other event (USER_UPDATED, a new person) reads.
      const seen = loadedFor.current
      const repeat = (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED')
        && !!seen && seen.user === next.user.id && Date.now() - seen.at < 60_000
      if (!repeat) queueMicrotask(() => { void shareGrants().catch(() => setGrants([])) })
    })
    return () => {
      alive = false
      subscription.unsubscribe()
    }
  }, [shareGrants, markRecovery, gate])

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
      await shareGrants()
    } catch {
      await supabase.auth.signOut({ scope: 'local' })
      throw new LoginError('network')
    }
  }, [shareGrants])

  const signOut = useCallback(async () => {
    stopNotices()
    clearAllDrafts()
    await removePushDevice(pushToken()).catch(() => undefined)
    setViewAs(null)
    const me = session?.user.id
    const { error } = await supabase.auth.signOut()
    if (error) throw error
    dropCached()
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
