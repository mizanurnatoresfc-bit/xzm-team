// সহজ অনুমোদন কেন্দ্র — the pure part of /app/approvals: no database calls here (also run by tests/approvalCenter.test.mjs).
// The page reads with the existing tables/RPCs (da_rider_lines, da_expense_claims, da_list_sessions) and decides with the existing
// functions (da_rider_accept, da_claim_add, da_claim_reject, da_claim_save). Every rule stays in the database; this file only groups,
// totals and words what the person may already see.

export type ClaimStatus = 'submitted' | 'added' | 'rejected' | 'withdrawn'
/** The three words a worker sees for their own submission. Withdrawn ones are their own decision and are shown apart. */
export type Bucket = 'pending' | 'approved' | 'returned'
export const BUCKET_OF: Record<ClaimStatus, Bucket | null> = { submitted: 'pending', added: 'approved', rejected: 'returned', withdrawn: null }
export const BUCKET_WORD: Record<Bucket, { bn: string; en: string; tone: 'warn' | 'ok' | 'bad' }> = {
  pending: { bn: 'অপেক্ষায়', en: 'Pending', tone: 'warn' },
  approved: { bn: 'অনুমোদিত', en: 'Approved', tone: 'ok' },
  returned: { bn: 'ফেরত', en: 'Returned', tone: 'bad' },
}

/** One thing waiting for a decision, whatever book it came from. */
export type Item = {
  key: string                         // `${kind}:${id}` — unique across kinds
  kind: 'rider' | 'bill' | 'limit'   // limit = a sheet expense above its writer's limit, waiting for the zone's approver
  id: string
  hub_id: string
  who: string                         // the person who sent it
  code: string | null                 // their staff code
  book: string                        // the khata it belongs to, in Bangla
  what: string                        // category / description
  amount: number
  at: string                          // created_at
  evidence: string | null             // storage path of the bill photo / memo
  detail: Array<[string, string]>     // label → value, shown before deciding
  session_id?: string                 // rider lines: the khata they wait in
  own?: boolean                       // the caller wrote it: someone else must decide (shown, not selectable)
}

export const itemKey = (kind: Item['kind'], id: string) => `${kind}:${id}`

/** Selected items with their total — what the manager confirms before pressing the big button. */
export function selectionTotal(items: readonly Item[], picked: ReadonlySet<string>): { count: number; amount: number; riders: number; bills: number } {
  let count = 0, amount = 0, riders = 0, bills = 0
  for (const it of items) {
    if (!picked.has(it.key) || it.own) continue
    count++; amount += Number(it.amount) || 0
    if (it.kind === 'rider') riders++; else bills++
  }
  return { count, amount: round2(amount), riders, bills }
}

/** A selection only keeps keys that are still on the list (after a reload some were decided by someone else). */
export function prune(picked: ReadonlySet<string>, items: readonly Item[]): Set<string> {
  const live = new Set(items.map(i => i.key))
  return new Set([...picked].filter(k => live.has(k)))
}

export type HubCount = { hub_id: string; count: number; amount: number }
/** Waiting items per hub, most waiting first (the zonal manager's hub-wise view). */
export function byHub(items: readonly Item[]): HubCount[] {
  const m = new Map<string, HubCount>()
  for (const it of items) {
    const h = m.get(it.hub_id) ?? { hub_id: it.hub_id, count: 0, amount: 0 }
    h.count++; h.amount = round2(h.amount + (Number(it.amount) || 0))
    m.set(it.hub_id, h)
  }
  return [...m.values()].sort((a, b) => b.count - a.count || b.amount - a.amount)
}

/** Today's decisions on bills: how many and how much went in, how many went back. */
export type Decided = { status: ClaimStatus; amount: number; reviewed_at: string | null }
export function todayDecisions(rows: readonly Decided[], today: string): { approved: number; approvedAmount: number; returned: number; returnedAmount: number } {
  const r = { approved: 0, approvedAmount: 0, returned: 0, returnedAmount: 0 }
  for (const x of rows) {
    if (!x.reviewed_at || dhakaDate(x.reviewed_at) !== today) continue
    if (x.status === 'added') { r.approved++; r.approvedAmount += Number(x.amount) || 0 }
    if (x.status === 'rejected') { r.returned++; r.returnedAmount += Number(x.amount) || 0 }
  }
  r.approvedAmount = round2(r.approvedAmount); r.returnedAmount = round2(r.returnedAmount)
  return r
}

/** A worker's own claims, split into the three buckets (newest first inside each). */
export function bucketsOf<T extends { status?: ClaimStatus | null; created_at: string }>(rows: readonly T[]): Record<Bucket, T[]> {
  const out: Record<Bucket, T[]> = { pending: [], approved: [], returned: [] }
  for (const r of rows) {
    const b = BUCKET_OF[(r.status ?? 'submitted') as ClaimStatus]
    if (b) out[b].push(r)
  }
  for (const b of Object.keys(out) as Bucket[]) out[b].sort((x, y) => y.created_at.localeCompare(x.created_at))
  return out
}

/** A returned claim is put up again as a NEW claim (the returned one stays as it was — nothing is overwritten).
 *  It is offered only while no newer claim with the same name, amount and bill date is already waiting or approved,
 *  so pressing "আবার জমা দিন" twice cannot put the same bill up twice. */
export function canResubmit<T extends { id: string; status?: ClaimStatus | null; expense_name: string; amount: number; bill_date: string; created_at: string }>(
  claim: T, all: readonly T[]): boolean {
  if ((claim.status ?? 'submitted') !== 'rejected') return false
  return !all.some(o => o.id !== claim.id && o.created_at > claim.created_at
    && (o.status === 'submitted' || o.status === 'added')
    && o.expense_name.trim() === claim.expense_name.trim() && Number(o.amount) === Number(claim.amount) && o.bill_date === claim.bill_date)
}

/** The daily sheets of a month, summed per day and per hub (accounts' own figures, read-only). */
export type SheetLite = { hub_id: string; hub_name: string; account_date: string; status: string; amount: number; expense: number; delivery: number; pickup: number }
export type DayTotal = { date: string; sheets: number; amount: number; expense: number; delivery: number; pickup: number; approved: number }
export type HubTotal = { hub_id: string; hub_name: string; sheets: number; amount: number; expense: number; approved: number; waiting: number }
export function monthTotals(rows: readonly SheetLite[]): { days: DayTotal[]; hubs: HubTotal[]; total: { amount: number; expense: number; sheets: number } } {
  const d = new Map<string, DayTotal>(), h = new Map<string, HubTotal>()
  let amount = 0, expense = 0
  for (const r of rows) {
    const a = Number(r.amount) || 0, e = Number(r.expense) || 0
    amount += a; expense += e
    const day = d.get(r.account_date) ?? { date: r.account_date, sheets: 0, amount: 0, expense: 0, delivery: 0, pickup: 0, approved: 0 }
    day.sheets++; day.amount += a; day.expense += e; day.delivery += Number(r.delivery) || 0; day.pickup += Number(r.pickup) || 0
    if (r.status === 'approved') day.approved++
    d.set(r.account_date, day)
    const hub = h.get(r.hub_id) ?? { hub_id: r.hub_id, hub_name: r.hub_name, sheets: 0, amount: 0, expense: 0, approved: 0, waiting: 0 }
    hub.sheets++; hub.amount += a; hub.expense += e
    if (r.status === 'approved') hub.approved++
    if (r.status === 'submitted') hub.waiting++
    h.set(r.hub_id, hub)
  }
  const days = [...d.values()].map(x => ({ ...x, amount: round2(x.amount), expense: round2(x.expense) })).sort((a, b) => b.date.localeCompare(a.date))
  const hubs = [...h.values()].map(x => ({ ...x, amount: round2(x.amount), expense: round2(x.expense) })).sort((a, b) => b.expense - a.expense || a.hub_name.localeCompare(b.hub_name))
  return { days, hubs, total: { amount: round2(amount), expense: round2(expense), sheets: rows.length } }
}

/** The calendar date in Dhaka (UTC+6, no daylight saving) of a timestamp. */
export function dhakaDate(ts: string): string {
  const t = Date.parse(ts)
  return Number.isNaN(t) ? '' : new Date(t + 6 * 3600 * 1000).toISOString().slice(0, 10)
}
export const monthStart = (iso: string) => iso.slice(0, 8) + '01'
const round2 = (n: number) => Math.round(n * 100) / 100
