// Shared helpers for the release test system (scripts/release-tests). STAGING ONLY.
// Signs the five existing DEMO accounts in through the staging auth-login function (the same function the login page uses)
// and calls the database with each person's own session token, so the real RLS and RPC rules decide every answer.
// No user, no migration and no production call is ever made here.

export const STAGING_REF = 'mbpjvqeizwjjsvnbjerb'
export const PRODUCTION_REF = 'ndgnhvbpmtxrpplgsslz'
export const SUPABASE_URL = process.env.E2E_SUPABASE_URL ?? `https://${STAGING_REF}.supabase.co`
// The staging publishable key is public by design (it is in every visitor's browser); RLS protects the data.
export const ANON_KEY = process.env.E2E_SUPABASE_ANON_KEY ?? 'sb_publishable_77AVbOVWM6_9sxwUcNjSOQ_zwAWXxq3'
export const PASSWORD = process.env.E2E_DEMO_PASSWORD ?? process.env.DEMO_PASSWORD ?? ''

/** Refuse to start unless every address is the staging project. Called first by every suite. */
export function stagingOnly() {
  if (SUPABASE_URL.includes(PRODUCTION_REF) || !SUPABASE_URL.includes(STAGING_REF)) {
    throw new Error(`release tests run against staging (${STAGING_REF}) only — refused ${SUPABASE_URL}`)
  }
  if (!PASSWORD) throw new Error('Set E2E_DEMO_PASSWORD (the staging DEMO accounts password; GitHub secret STAGING_DEMO_PASSWORD)')
}

// The five existing staging DEMO accounts (same list as web/tests/e2e/lib.mjs). The tests never create a user.
export const ACCOUNTS = { super_admin: '1@xzm.com', zonal: '2@xzm.com', hub_mgr: '3@xzm.com', staff: '4@xzm.com', rider: '5@xzm.com' }
// Staging DEMO hubs: DEMO-HUB and DEMO-HUB-2 are in "DEMO Zone", DEMO-HUB-3 is in "DEMO Security Zone".
export const HUB_CODES = { own: 'DEMO-HUB', sameZone: 'DEMO-HUB-2', otherZone: 'DEMO-HUB-3' }

const sleep = ms => new Promise(r => setTimeout(r, ms))

// Set after the first successful sign-in of this run: the password is right, so a later 401 is a staging hiccup, not a bad password.
let passwordProven = false

/** Sign in through auth-login (no browser Origin header, so the staging origin list does not apply). Returns { token, user }. */
export async function apiLogin(role) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(`${SUPABASE_URL}/functions/v1/auth-login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: ANON_KEY, authorization: `Bearer ${ANON_KEY}` },
      body: JSON.stringify({ email: ACCOUNTS[role], password: PASSWORD, portal: 'staff' }),
    })
    const body = await r.json().catch(() => ({}))
    if (r.ok && body.access_token) {
      const payload = JSON.parse(Buffer.from(body.access_token.split('.')[1], 'base64url').toString())
      passwordProven = true
      return { token: body.access_token, user: payload.sub, role }
    }
    // auth-login allows 20 sign-ins per address in 10 minutes: one pause and retry instead of failing the run
    if (r.status === 429 && attempt === 0) { await sleep(70000); continue }
    // Staging Auth sometimes answers "Gateway Timeout" when several test runs sign in at once; auth-login reports that as
    // 401 "invalid" (seen 1 Dec 2026, login_events). Retry only when this run already proved the password, so a wrong
    // password never adds failed attempts (5 lock a DEMO account for 30 minutes).
    if ((r.status === 401 || r.status >= 500) && passwordProven && attempt < 2) {
      console.log(`retry: ${role} sign-in answered ${r.status} ${body.error ?? ''} after the password was proven (staging hiccup)`)
      await sleep(8000 * (attempt + 1)); continue
    }
    throw new Error(`${role} (${ACCOUNTS[role]}) could not sign in: HTTP ${r.status} ${body.error ?? ''}`)
  }
}

const headers = s => ({ 'content-type': 'application/json', apikey: ANON_KEY, authorization: `Bearer ${s.token}` })
const answer = async r => { let body = null; try { body = await r.json() } catch { /* empty */ } return { status: r.status, body, code: body?.code ?? null } }

/** Call an RPC as the signed-in person. */
export const rpc = async (s, fn, args = {}) =>
  answer(await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: headers(s), body: JSON.stringify(args) }))

/** Read a table as the signed-in person (PostgREST query string). */
export const select = async (s, table, query) =>
  answer(await fetch(`${SUPABASE_URL}/rest/v1/${table}?${query}`, { headers: headers(s) }))

/** Bangladesh date (the app's day). */
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date())
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)

/** A small ok/FAIL recorder that every suite shares, so run.mjs can merge the reports. */
export function recorder(suite) {
  const results = []
  return {
    results,
    check(ok, what, got = '', severity = 'fail') {
      results.push({ suite, ok: !!ok, what, got: ok ? undefined : String(got).slice(0, 300), severity: ok ? undefined : severity })
      console.log(`${ok ? 'ok  ' : severity === 'critical' ? 'CRIT' : 'FAIL'} ${what}${!ok && got !== '' ? `  [${String(got).slice(0, 200)}]` : ''}`)
    },
    summary() { const failed = results.filter(r => !r.ok).length; return { suite, passed: results.length - failed, failed, results } },
  }
}
