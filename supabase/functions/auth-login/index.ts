// auth-login: password sign-in with account lockout.
//
// Browser -> POST { email, password, portal } -> this function. "email" may also be an
// employee ID or a mobile number; login_resolve() turns it into the login e-mail.
//   1. refuses at once if the account is locked or inactive (no password check),
//   2. asks Supabase Auth to check the password,
//   3. records the attempt with record_login_attempt() (5 failures -> 30 min lock); an attempt the Auth service
//      could not judge (timeout, 5xx, no answer) is NOT a failed password: it is answered 503 "busy" and not counted,
//   4. returns the session tokens; the browser calls supabase.auth.setSession().
// The Custom Access Token hook (migration 20261113001200) blocks locked accounts even
// if someone calls the Auth API directly, so this function is not the only gate.
//
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by
// Supabase automatically. Optional ALLOWED_ORIGINS (comma separated) overrides the list below.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { signInOutcome } from './outcome.ts'

// https://localhost = the Android app (Capacitor), capacitor://localhost = a future iPhone app.
// https://xzm-team.pages.dev = the Cloudflare Pages project behind xzmteam.com (production has allowed it since v11).
const DEFAULT_ORIGINS = ['https://xzm-team-erp.netlify.app', 'https://xzmteam.com', 'https://www.xzmteam.com', 'https://xzm-team.pages.dev', 'https://localhost', 'capacitor://localhost', 'http://localhost:5173', 'http://127.0.0.1:5173']
const ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map(s => s.trim()).filter(Boolean)
const allowed = ORIGINS.length ? ORIGINS : DEFAULT_ORIGINS

// Best-effort per-IP limit (per function instance): 20 attempts per 10 minutes.
const hits = new Map<string, number[]>()
function tooMany(ip: string): boolean {
  const now = Date.now(), win = 10 * 60_000
  const list = (hits.get(ip) ?? []).filter(t => now - t < win)
  list.push(now); hits.set(ip, list)
  return list.length > 20
}

function cors(origin: string | null): Record<string, string> {
  const ok = origin && allowed.includes(origin)
  return {
    'Access-Control-Allow-Origin': ok ? origin! : allowed[0],
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Vary': 'Origin',
  }
}

// A stalled database used to keep a sign-in open until the 150 s edge limit (HTTP 546, staging 2026-12-01),
// while the browser retried and added load. After DEADLINE_MS the caller gets a quick 503 "busy" instead.
const DEADLINE_MS = 25_000

Deno.serve(async (req) => {
  const origin = req.headers.get('origin')
  const headers = { ...cors(origin), 'Content-Type': 'application/json' }
  const busy = () => new Response(JSON.stringify({ error: 'busy' }), { status: 503, headers: { ...headers, 'Retry-After': '30' } })
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<Response>(res => { timer = setTimeout(() => res(busy()), DEADLINE_MS) })
  try { return await Promise.race([handle(req, headers), late]) }
  catch { return busy() }
  finally { clearTimeout(timer) }
})

async function handle(req: Request, headers: Record<string, string>): Promise<Response> {
  const origin = req.headers.get('origin')
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers })
  const busy = () => new Response(JSON.stringify({ error: 'busy' }), { status: 503, headers: { ...headers, 'Retry-After': '30' } })
  if (req.method === 'OPTIONS') return new Response('ok', { headers })
  if (req.method !== 'POST') return reply(405, { error: 'method' })
  if (origin && !allowed.includes(origin)) return reply(403, { error: 'origin' })

  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown'
  const ua = (req.headers.get('user-agent') ?? '').slice(0, 300)
  if (tooMany(ip)) return reply(429, { error: 'rate_limited' })

  let email = '', password = '', portal = 'staff'
  try {
    const b = await req.json()
    email = String(b.email ?? b.identifier ?? '').trim().toLowerCase()
    password = String(b.password ?? '')
    portal = b.portal === 'admin' ? 'admin' : 'staff'
  } catch { return reply(400, { error: 'bad_request' }) }
  if (!email || !password || email.length > 254 || password.length > 200) return reply(400, { error: 'bad_request' })

  const url = Deno.env.get('SUPABASE_URL')!
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const pub = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } })

  // Employee ID or phone -> e-mail. Unknown IDs get the same answer as a wrong password.
  if (!email.includes('@')) {
    const { data: resolved, error: resErr } = await admin.rpc('login_resolve', { p_identifier: email })
    if (resErr) return busy()          // the lookup itself failed: not "unknown ID"
    if (!resolved) return reply(401, { error: 'invalid' })
    email = String(resolved).toLowerCase()
  }

  // Fail closed: if the lock state cannot be read, do not check the password at all.
  const { data: st, error: stErr } = await admin.rpc('login_lock_state', { p_email: email })
  if (stErr) return busy()
  const state = Array.isArray(st) ? st[0] : st
  if (state?.locked) return reply(423, { error: 'locked', locked_until: state.locked_until })
  if (state && state.active === false) {
    await admin.rpc('record_login_attempt', { p_email: email, p_success: false, p_portal: portal, p_failure_reason: 'inactive account', p_ip: ip, p_user_agent: ua })
    return reply(401, { error: 'invalid' })
  }

  const { data, error } = await pub.auth.signInWithPassword({ email, password })
  const outcome = signInOutcome(!!data?.session, error)
  // The Auth service did not judge the password (timeout, 5xx, no answer): nothing is counted, nobody is locked.
  if (outcome === 'unavailable') {
    console.warn('auth-login: sign-in not judged', error?.status ?? 'no status', (error?.message ?? 'no session').slice(0, 120))
    return busy()
  }
  if (outcome === 'refused') {
    const { data: r } = await admin.rpc('record_login_attempt', {
      p_email: email, p_success: false, p_portal: portal,
      p_failure_reason: (error?.message ?? 'no session').slice(0, 200), p_ip: ip, p_user_agent: ua,
    })
    const res = Array.isArray(r) ? r[0] : r
    if (res?.locked) return reply(423, { error: 'locked', locked_until: res.locked_until })
    return reply(401, { error: 'invalid' })
  }

  const session = data.session!
  await admin.rpc('record_login_attempt', { p_email: email, p_success: true, p_portal: portal, p_ip: ip, p_user_agent: ua })
  return reply(200, {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_in: session.expires_in,
  })
}
