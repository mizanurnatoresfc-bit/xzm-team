// RP-SUPER-03 R01 — the central (database) side of the parcel-PDF address intelligence.
// Calls the functions of migration 20261201120000_route_area_aliases.sql. Until that migration is on the project the
// functions are missing; `central` then answers null and the import screen keeps using this browser's own alias book.
import { supabase } from './supabase'
import type { AliasBook } from './routeAddress'

export type CentralAlias = { id: string; phrase: string; place_id: string; status: 'pending' | 'approved'; proposed_place_id: string | null; decided_at: string | null }
export type AreaHistory = Array<{ place_id: string | null; days: number; new: number; old: number }>

const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === 'PGRST202' || /Could not find the function/i.test(e.message ?? ''))

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T | null> {
  const { data, error } = await supabase.rpc(fn, args)
  if (missing(error)) return null          // migration not applied yet: the caller falls back to local data
  if (error) throw error
  return data as T
}

export const central = {
  aliases: (hub: string) => call<CentralAlias[]>('route_alias_list', { p_hub: hub }),
  learn: (hub: string, phrase: string, place: string) => call<string>('route_alias_learn', { p_hub: hub, p_phrase: phrase, p_place: place }),
  decide: (id: string, ok: boolean, note?: string) => call<null>('route_alias_decide', { p_id: id, p_ok: ok, p_note: note ?? null }),
  history: (hub: string, days: 7 | 30 | 90) => call<AreaHistory>('route_area_history', { p_hub: hub, p_days: days }),
}

/** The alias book the matcher uses: approved central aliases first, then this browser's own (not yet central) corrections. */
export function mergeAliases(local: AliasBook, list: CentralAlias[] | null): AliasBook {
  if (!list) return local
  const approved = Object.fromEntries(list.filter(a => a.status === 'approved').map(a => [a.phrase, a.place_id]))
  return { ...local, ...approved }
}

/** Phrases the server would refuse (digits in either script, e-mail): kept local only, never sent. */
export const centralSafe = (phrase: string) => /^[a-z\u0980-\u09ff .'-]{2,60}$/u.test(phrase) && !/[0-9০-৯]/.test(phrase)
