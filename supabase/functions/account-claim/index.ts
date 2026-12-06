// account-claim: REF-01a part 2 — the employee (the referee) makes their OWN login from an invite.
//
//   start   { token, phone }                        → a one-time 6-digit code is sent by SMS to that phone
//   finish  { token, phone, code, dob?, password }  → the code is checked, a NEW login is created with the
//                                                     password the employee typed, and linked to the employee
//
// Nobody is signed in (the employee has no login yet), so the function is deployed with verify_jwt = false.
// Every rule lives in the database (supabase/migrations/20261203000200_ref_01a_part2_account_claim.sql);
// the functions it calls are service_role only. This function never updates an existing auth user and has
// no password-reset path: auth.admin.createUser fails when the e-mail already exists, and that is final.
//
// Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (provided by Supabase),
//          SMS_WEBHOOK_URL (+ optional SMS_FORMAT, SMS_API_KEY, … — sms.ts) — the SMS gateway. Without it, start answers
//          503 sms_not_configured and no code is minted (fail closed: no phone check, no account).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { buildSmsRequest, smsAccepted, smsConfig } from './sms.ts'

const DEFAULT_ORIGINS = ['https://staging.xzmteam.com', 'https://xzm-team-erp.netlify.app', 'https://xzmteam.com', 'https://www.xzmteam.com', 'https://localhost', 'capacitor://localhost', 'http://localhost:5173', 'http://127.0.0.1:5173']
const ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map(s => s.trim()).filter(Boolean)
const allowed = ORIGINS.length ? ORIGINS : DEFAULT_ORIGINS

// Best-effort per-IP limit (per function instance): 10 calls per 10 minutes. The database limits codes per invite.
const hits = new Map<string, number[]>()
function tooMany(ip: string): boolean {
  const now = Date.now(), win = 10 * 60_000
  const list = (hits.get(ip) ?? []).filter(t => now - t < win)
  list.push(now); hits.set(ip, list)
  return list.length > 10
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

const weak = (pw: string) => pw.length < 6 || pw.length > 72        // same rule as admin-users
const str = (v: unknown, max: number) => typeof v === 'string' && v.length <= max ? v.trim() : ''
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v)

// Database errors → a short answer that does not tell an anonymous caller WHY a token is no good.
function dbAnswer(e: { message: string; code?: string }): [number, string] {
  switch (e.code) {
    case 'P0002': return [400, 'invalid']          // wrong / expired / used / cancelled token, or wrong phone
    case '23505': return [409, 'taken']            // the phone or the login was taken meanwhile
    case '55P03': return [409, 'busy']             // another claim of this invite is in progress
    case '54000': return [429, e.message === 'wait' ? 'wait' : 'too_many']
    default:      return [500, 'error']
  }
}

// Provider settings are Edge Function secrets (see sms.ts): format, field names, sender ID and number style can be
// changed later without a code change.
const sms = () => smsConfig(n => Deno.env.get(n))

async function sendSms(to: string, text: string): Promise<boolean> {
  const cfg = sms()
  if (!cfg) return false
  const { url, init } = buildSmsRequest(cfg, to, text)
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) }).catch(() => null)
  if (!r) return false
  const body = await r.text().catch(() => '')
  return smsAccepted(cfg, r.status, body)
}

Deno.serve(async (req) => {
  const origin = req.headers.get('origin')
  const headers = { ...cors(origin), 'Content-Type': 'application/json' }
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers })
  if (req.method === 'OPTIONS') return new Response('ok', { headers })
  if (req.method !== 'POST') return reply(405, { error: 'method' })
  if (origin && !allowed.includes(origin)) return reply(403, { error: 'origin' })
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown'
  if (tooMany(ip)) return reply(429, { error: 'rate_limited' })

  let b: Record<string, unknown>
  try { b = await req.json() } catch { return reply(400, { error: 'bad_request' }) }
  const token = str(b.token, 128), phone = str(b.phone, 32)
  if (!/^[0-9a-f]{48}$/.test(token) || !phone) return reply(400, { error: 'invalid' })

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

  // ---------- 1. send a one-time code to the invite's phone ----------
  if (b.action === 'start') {
    if (!sms()) return reply(503, { error: 'sms_not_configured' })
    const { data, error } = await admin.rpc('hr_account_invite_claim_start', { p_token: token, p_phone: phone })
    if (error) { const [s, e] = dbAnswer(error); return reply(s, { error: e }) }
    const sent = await sendSms(data.phone, `XZM-TEAM: আপনার অ্যাকাউন্ট তৈরির কোড ${data.code} — ১০ মিনিট চালু থাকবে। কাউকে বলবেন না।`)
    if (!sent) return reply(502, { error: 'sms_failed' })
    // The code is never in the answer.
    return reply(200, { ok: true, expires_in: data.expires_in })
  }

  // ---------- 2. check the code, create the NEW login, link it ----------
  if (b.action === 'finish') {
    const code = str(b.code, 6), dob = str(b.dob, 10), password = typeof b.password === 'string' ? b.password : ''
    if (!/^\d{6}$/.test(code)) return reply(400, { error: 'code_wrong' })
    if (dob && !isDate(dob)) return reply(400, { error: 'bad_request' })
    if (weak(password)) return reply(400, { error: 'weak_password' })

    const { data: v, error: ve } = await admin.rpc('hr_account_invite_claim_verify',
      { p_token: token, p_phone: phone, p_code: code, p_dob: dob || null })
    if (ve) { const [s, e] = dbAnswer(ve); return reply(s, { error: e }) }
    if (!v?.ok) return reply(400, { error: v?.error ?? 'code_wrong', left: v?.left ?? null })

    const abort = () => admin.rpc('hr_account_invite_claim_abort', { p_invite: v.invite_id, p_lock: v.lock })

    // createUser only: an existing e-mail fails here and is NOT updated (no takeover, no password reset).
    const { data: made, error: ce } = await admin.auth.admin.createUser({
      email: v.email, password, email_confirm: true, user_metadata: { full_name: v.full_name } })
    if (ce || !made?.user) { await abort(); return reply(409, { error: 'taken' }) }

    const { data: done, error: de } = await admin.rpc('hr_account_invite_claim_complete',
      { p_invite: v.invite_id, p_lock: v.lock, p_user: made.user.id })
    if (de || !done?.ok) {
      // Never leave a usable login that is not linked to its employee. Profiles cannot be deleted
      // (profiles_no_delete), so the new login is switched off — as admin-users does — and the lock released.
      // HR can link it later with the existing hr_link_login, or archive it.
      await admin.from('profiles').update({ status: 'inactive' }).eq('id', made.user.id)
      await abort()
      const [s, e] = de ? dbAnswer(de) : [500, 'error']
      return reply(s, { error: e })
    }
    // The login ID the employee signs in with (Employee ID, phone, or this e-mail all work: login_resolve).
    return reply(200, { ok: true, login: v.email })
  }

  return reply(400, { error: 'bad_request' })
})
