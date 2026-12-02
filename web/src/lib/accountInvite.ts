// REF-01a — account invite (signed-in referrer / manager / HR) and claim (the employee, not signed in).
// Invite: database functions hr_account_invite_create / _status / _revoke (supabase/migrations/20261203000100_*).
// Claim:  the account-claim Edge Function (supabase/functions/account-claim), which alone may call the claim functions.
import { supabase } from './supabase'
import { HrError } from './hr'

export type Invite = { invite_id: string; employee_id: string; employee_code: string; full_name: string; phone: string; token: string; expires_at: string }
export type InviteState = { invite_id: string; employee_id: string; employee_code: string; full_name: string; phone: string
  state: 'open' | 'claimed' | 'revoked' | 'expired'; expires_at: string }

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new HrError(error.message, error.code)
  return data as T
}

export const accountInvite = {
  create: async (code: string, phone: string) => (await rpc<Invite[]>('hr_account_invite_create', { p_code: code, p_phone: phone }))[0],
  status: async (token: string) => (await rpc<InviteState[]>('hr_account_invite_status', { p_token: token }))[0] ?? null,
  revoke: (token: string, reason: string) => rpc<void>('hr_account_invite_revoke', { p_token: token, p_reason: reason || null }),
}

export class ClaimError extends Error {
  code: string; left: number | null
  constructor(code: string, left: number | null = null) { super(code); this.code = code; this.left = left }
}

/** Calls account-claim without a session (the employee has no login yet). */
async function claim<T>(body: Record<string, unknown>): Promise<T> {
  let res: { data: unknown; error: unknown }
  try { res = await supabase.functions.invoke('account-claim', { body }) } catch { throw new ClaimError('network') }
  if (res.error) {
    let b: { error?: string; left?: number | null } = {}
    const ctx = (res.error as { context?: Response }).context
    try { if (ctx && typeof ctx.json === 'function') b = await ctx.json() } catch { /* not JSON */ }
    throw new ClaimError(b.error ?? (ctx ? 'error' : 'network'), b.left ?? null)
  }
  return res.data as T
}

export const accountClaim = {
  start: (token: string, phone: string) => claim<{ ok: true; expires_in: number }>({ action: 'start', token, phone }),
  finish: (f: { token: string; phone: string; code: string; dob: string; password: string }) =>
    claim<{ ok: true; login: string }>({ action: 'finish', ...f }),
}
