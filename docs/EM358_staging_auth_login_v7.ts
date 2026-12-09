// auth-login: password sign-in with account lockout.
//
// Browser -> POST { email, password, portal } -> this function. "email" may also be an
// employee ID or a mobile number; login_resolve() turns it into the login e-mail.
//   1. refuses at once if the account is locked or inactive (no password check),
//   2. asks Supabase Auth to check the password,
//   3. records the attempt with record_login_attempt() (5 failures -> 30 min lock),
//   4. returns the session tokens; the browser calls supabase.auth.setSession().
// The Custom Access Token hook (migration 20261113001200) blocks locked accounts even
// if someone calls the Auth API directly, so this function is not the only gate.
//
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by
// Supabase automatically. Optional ALLOWED_ORIGINS (comma separated) overrides the list below.
import { createClient } from 'npm:@supabase/supabase-js@2'

// https://localhost = the Android app (Capacitor), capacitor://localhost = a future iPhone app.
const DEFAULT_ORIGINS = ['https://staging.xzmteam.com', 'https://xzm-team-staging-web.pages.dev', 'https://f9599700.xzm-team-staging-web.pages.dev']
const ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map(s => s.trim()).filter(Boolean)
const DEMO_ORIGIN = 'https://xzm-data-entry-demo.sublimehatch8.chatgpt.site'
const allowed = ["https://hk-expense-01.xzm-team-staging-web.pages.dev", ...(ORIGINS.length ? ORIGINS : DEFAULT_ORIGINS), DEMO_ORIGIN, "https://27c8c00b.xzm-team-staging-web.pages.dev", "https://em-03-mobile-employee-manage.xzm-team-staging-web.pages.dev"]
// STAGING ONLY: every preview of the staging Pages project (per-commit and per-branch addresses) may sign in.
// Those deployments are built from this repository only; this project has no production data.
// v7 (EM-358, 2026-12-09): the branch and commit previews of the Cloudflare Worker "xzm-team" too. Their build now gets the STAGING
// database address (Workers Builds variables of the non-production trigger), so a preview link never talks to production.
const isAllowed = (o: string | null) => !!o && (allowed.includes(o) || /^https:\/\/[a-z0-9-]+\.xzm-team-staging-web\.pages\.dev$/.test(o)
  || /^https:\/\/[a-z0-9-]+-xzm-team\.mizanurnatore-sfc\.workers\.dev$/.test(o))

// Best-effort per-IP limit (per function instance): 20 attempts per 10 minutes.
const hits = new Map<string, number[]>()
function tooMany(ip: string): boolean {
  const now = Date.now(), win = 10 * 60_000
  const list = (hits.get(ip) ?? []).filter(t => now - t < win)
  list.push(now); hits.set(ip, list)
  return list.length > 20
}

function cors(origin: string | null): Record<string, string> {
  const ok = isAllowed(origin)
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
  if (req.method === 'OPTIONS') return new Response('ok', { headers })
  if (req.method !== 'POST') return reply(405, { error: 'method' })
  if (origin && !isAllowed(origin)) return reply(403, { error: 'origin' })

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
    const { data: resolved } = await admin.rpc('login_resolve', { p_identifier: email })
    if (!resolved) return reply(401, { error: 'invalid' })
    email = String(resolved).toLowerCase()
  }

  // Fail closed: if the lock state cannot be read, do not check the password at all.
  const { data: st, error: stErr } = await admin.rpc('login_lock_state', { p_email: email })
  if (stErr) return reply(503, { error: 'busy' })
  const state = Array.isArray(st) ? st[0] : st
  if (state?.locked) return reply(423, { error: 'locked', locked_until: state.locked_until })
  if (state && state.active === false) {
    await admin.rpc('record_login_attempt', { p_email: email, p_success: false, p_portal: portal, p_failure_reason: 'inactive account', p_ip: ip, p_user_agent: ua })
    return reply(401, { error: 'invalid' })
  }

  const { data, error } = await pub.auth.signInWithPassword({ email, password })
  if (error || !data.session) {
    const { data: r } = await admin.rpc('record_login_attempt', {
      p_email: email, p_success: false, p_portal: portal,
      p_failure_reason: (error?.message ?? 'no session').slice(0, 200), p_ip: ip, p_user_agent: ua,
    })
    const res = Array.isArray(r) ? r[0] : r
    if (res?.locked) return reply(423, { error: 'locked', locked_until: res.locked_until })
    return reply(401, { error: 'invalid' })
  }

  await admin.rpc('record_login_attempt', { p_email: email, p_success: true, p_portal: portal, p_ip: ip, p_user_agent: ua })
  return reply(200, {
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
    expires_in: data.session.expires_in,
  })
}
