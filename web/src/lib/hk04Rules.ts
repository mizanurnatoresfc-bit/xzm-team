// HK-04 — পিকআপ ও মার্চেন্ট রিটার্ন খাতা: the pure rules of the page (no database, no React). Also run by tests/hk04Pickup.test.mjs.
// The database (migration 20261130110000_hk04_pickup_return_register.sql) decides everything again; these rules only let the page
// say "write the pickup parcels" before a tap is wasted, and keep the words, the order of the boxes and the colours in ONE place.

/** The four boxes, in the order the rider sees them. */
export const FIELDS = ['pickup_parcels', 'pickup_merchants', 'return_parcels', 'return_merchants'] as const
export type Field = typeof FIELDS[number]
export type Numbers = Record<Field, number>
export type Boxes = Record<Field, string>

export const FIELD_LABEL: Record<Field, { bn: string; en: string; hint: { bn: string; en: string } }> = {
  pickup_parcels:   { bn: 'পিকআপ পার্সেল সংখ্যা', en: 'Pickup parcels', hint: { bn: 'আজ মার্চেন্টের কাছ থেকে যত পার্সেল নিয়েছেন', en: 'Parcels collected from merchants today' } },
  pickup_merchants: { bn: 'পিকআপ মার্চেন্ট সংখ্যা', en: 'Pickup merchants', hint: { bn: 'যত জন মার্চেন্টের কাছে পিকআপে গেছেন', en: 'Merchants you collected from' } },
  return_parcels:   { bn: 'রিটার্ন পার্সেল সংখ্যা', en: 'Return parcels', hint: { bn: 'মার্চেন্টকে যত পার্সেল ফেরত দিয়েছেন', en: 'Parcels handed back to merchants' } },
  return_merchants: { bn: 'রিটার্ন মার্চেন্ট সংখ্যা', en: 'Return merchants', hint: { bn: 'যত জন মার্চেন্টকে ফেরত দিয়েছেন', en: 'Merchants you returned parcels to' } },
}

export const MAX = 100000
export const EMPTY_BOXES: Boxes = { pickup_parcels: '', pickup_merchants: '', return_parcels: '', return_merchants: '' }

const BN = '০১২৩৪৫৬৭৮৯'
/** A box as typed → a whole number, null when empty (an empty box is NOT zero), 'bad' when it is not a plain number. Bangla digits are fine. */
export function parseBox(raw: string | null | undefined): number | null | 'bad' {
  const t = String(raw ?? '').trim().replace(/[০-৯]/g, d => String(BN.indexOf(d)))
  if (t === '') return null
  if (!/^\d{1,6}$/.test(t)) return 'bad'
  const n = Number(t)
  return n > MAX ? 'bad' : n
}

export type Problem = { field: Field | null; bn: string; en: string }
/** What is wrong with the four boxes (the same rules as the database), or null. Order: empty first, then wrong numbers, then merchants against parcels. */
export function problemOf(b: Boxes): Problem | null {
  for (const f of FIELDS) {
    const v = parseBox(b[f])
    if (v === null) return { field: f, bn: `${FIELD_LABEL[f].bn} লিখুন (না থাকলে ০)`, en: `Write ${FIELD_LABEL[f].en.toLowerCase()} (0 if none)` }
    if (v === 'bad') return { field: f, bn: `${FIELD_LABEL[f].bn}: ০ থেকে ১,০০,০০০ এর মধ্যে পূর্ণসংখ্যা লিখুন`, en: `${FIELD_LABEL[f].en}: a whole number from 0 to 100000` }
  }
  const n = numbersOf(b)!
  if (n.pickup_merchants > n.pickup_parcels) return { field: 'pickup_merchants', bn: 'পিকআপ মার্চেন্ট সংখ্যা পার্সেলের বেশি হতে পারে না', en: 'Pickup merchants cannot be more than pickup parcels' }
  if (n.pickup_parcels > 0 && n.pickup_merchants === 0) return { field: 'pickup_merchants', bn: 'পিকআপ পার্সেল থাকলে অন্তত ১ মার্চেন্ট লাগবে', en: 'Pickup parcels need at least 1 merchant' }
  if (n.return_merchants > n.return_parcels) return { field: 'return_merchants', bn: 'রিটার্ন মার্চেন্ট সংখ্যা পার্সেলের বেশি হতে পারে না', en: 'Return merchants cannot be more than return parcels' }
  if (n.return_parcels > 0 && n.return_merchants === 0) return { field: 'return_merchants', bn: 'রিটার্ন পার্সেল থাকলে অন্তত ১ মার্চেন্ট লাগবে', en: 'Return parcels need at least 1 merchant' }
  return null
}

/** The four numbers, or null while any box is empty or wrong. */
export function numbersOf(b: Boxes): Numbers | null {
  const out = {} as Numbers
  for (const f of FIELDS) { const v = parseBox(b[f]); if (v === null || v === 'bad') return null; out[f] = v }
  return out
}
export const boxesOf = (n: Partial<Record<Field, number | null>> | null | undefined): Boxes =>
  Object.fromEntries(FIELDS.map(f => [f, n?.[f] == null ? '' : String(n[f])])) as Boxes
export const sameNumbers = (a: Numbers | null, b: Numbers | null) => !!a && !!b && FIELDS.every(f => a[f] === b[f])

// ------------------------------------------------------------------ states and words
export type EntryStatus = 'submitted' | 'approved' | 'returned'
export const ENTRY_META: Record<EntryStatus, { bn: string; en: string; tone: 'ok' | 'warn' | 'bad' }> = {
  submitted: { bn: 'অনুমোদনের অপেক্ষায়', en: 'Waiting for the manager', tone: 'warn' },
  approved:  { bn: 'অনুমোদিত — মূল খাতায় উঠেছে', en: 'Approved — on the main register', tone: 'ok' },
  returned:  { bn: 'সংশোধনের জন্য ফেরত', en: 'Sent back for correction', tone: 'bad' },
}
/** The day, as the database words it. "empty" has no entry; "final" is only a closed book with nothing waiting and nobody missing;
 *  "incomplete" is a closed book that somebody never wrote (HK-A02). */
export type DayState = 'final' | 'approved' | 'review' | 'draft' | 'incomplete' | 'empty'
export const DAY_META: Record<DayState, { bn: string; en: string; tone: 'ok' | 'info' | 'warn' | 'neutral' }> = {
  final:    { bn: 'চূড়ান্ত — খাতা বন্ধ', en: 'Final — register closed', tone: 'ok' },
  approved: { bn: 'সব অনুমোদিত', en: 'All approved', tone: 'info' },
  review:   { bn: 'যাচাই বাকি', en: 'Under review', tone: 'warn' },
  draft:    { bn: 'চলছে', en: 'In progress', tone: 'neutral' },
  incomplete: { bn: 'অসম্পূর্ণ — বন্ধ, সবাই লেখেননি', en: 'Incomplete — closed, not everybody wrote', tone: 'warn' },
  empty:    { bn: 'কিছু লেখা হয়নি', en: 'Nothing written', tone: 'neutral' },
}

/** The six numbers of the smart dashboard, in the order of the brief. `key` is also the key of the name list the database sends. */
export const KPIS = [
  { key: 'total_assigned', bn: 'মোট দায়িত্বপ্রাপ্ত', en: 'Assigned' },
  { key: 'self_written',   bn: 'নিজে লিখেছে', en: 'Wrote themselves' },
  { key: 'pending',        bn: 'জমা বাকি', en: 'Not sent yet' },
  { key: 'manager_wrote',  bn: 'ম্যানেজার লিখেছেন', en: 'Manager wrote' },
  { key: 'approved',       bn: 'অনুমোদিত', en: 'Approved' },
  { key: 'returned',       bn: 'সংশোধনের জন্য ফেরত', en: 'Sent back' },
] as const
export type KpiKey = typeof KPIS[number]['key']

/** Why a rider cannot write right now (the database's `why`), in words. */
export const WHY: Record<string, { bn: string; en: string }> = {
  closed: { bn: 'এই দিনের খাতা বন্ধ। জোনাল ম্যানেজার কারণসহ খুললে তবেই লেখা যাবে।', en: "This day's register is closed. Only the zonal manager can open it again, with a reason." },
  too_old: { bn: 'দিনটি অনেক পুরোনো। জোনাল ম্যানেজারকে খুলতে বলুন।', en: 'This day is too old. Ask the zonal manager to open it.' },
  approved: { bn: 'ম্যানেজার অনুমোদন করেছেন — আর বদলানো যাবে না। ভুল থাকলে ম্যানেজারকে বলুন।', en: 'The manager approved it — it cannot be changed. Tell the manager if something is wrong.' },
  corrected: { bn: 'ম্যানেজার সংখ্যা সংশোধন করেছেন। আবার বদলাতে ম্যানেজারকে বলুন।', en: 'The manager corrected the numbers. Ask the manager to change them again.' },
  manager_wrote: { bn: 'ম্যানেজার আপনার পক্ষে লিখেছেন। বদলাতে ম্যানেজারকে বলুন।', en: 'The manager wrote it for you. Ask the manager to change it.' },
}

/** Report time as the zonal manager types it: HH:MM from 06:00 to 23:59 (Bangladesh time), or empty = no automatic close. */
export function reportTimeProblem(t: string): { bn: string; en: string } | null {
  const v = t.trim()
  if (v === '') return null
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return { bn: 'সময় ঠিকভাবে লিখুন (যেমন ২২:০০)', en: 'Write the time like 22:00' }
  if (v < '06:00') return { bn: 'রিপোর্টের সময় সকাল ০৬:০০ এর আগে হতে পারে না', en: 'The report time cannot be before 06:00' }
  return null
}

/** A month ('YYYY-MM-01') → its first and last day, the last never after today. */
export function monthSpan(month: string, today: string): { from: string; to: string } {
  const [y, m] = month.slice(0, 7).split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
  return { from: `${month.slice(0, 7)}-01`, to: last > today ? today : last }
}
