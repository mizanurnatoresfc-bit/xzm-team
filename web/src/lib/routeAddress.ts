// RP-SUPER-02 · Release 01 — address intelligence for Steadfast parcel PDFs.
// Pure functions (no network): Bangla/English address normalisation, a learned alias dictionary, the unknown-address
// review queue, duplicate-PDF fingerprints and the header-total check. Customer names and phone numbers never leave this
// module: a "hint" keeps only place-like words, with phone numbers, long digit runs and anything after 60 characters dropped.
import type { ParsedPdf, PdfAreaRow } from './planPdf'

const BN_DIGITS = '০১২৩৪৫৬৭৮৯'

// Spelling variants of the same place word → one canonical form (Bangla and romanised Bangla as riders and merchants type it).
// Built through NFKC like the input, so precomposed and decomposed Bangla letters (য়/য়, ড়/ড়) compare equal.
const nf = (w: string) => w.normalize('NFKC').toLowerCase()
const CANON = new Map<string, string>(([
  [['bazar', 'bazaar', 'bajar', 'baz', 'বাজার', 'বাজর'], 'বাজার'],
  [['para', 'parha', 'pada', 'পাড়া', 'পারা'], 'পাড়া'],
  [['mor', 'more', 'moor', 'mour', 'মোড়', 'মোর'], 'মোড়'],
  [['road', 'rd', 'রোড'], 'রোড'],
  [['hat', 'haat', 'হাট'], 'হাট'],
  [['union', 'unian', 'ইউনিয়ন'], 'ইউনিয়ন'],
  [['college', 'কলেজ'], 'কলেজ'],
  [['school', 'স্কুল'], 'স্কুল'],
  [['mosjid', 'masjid', 'mosque', 'মসজিদ'], 'মসজিদ'],
] as Array<[string[], string]>).flatMap(([variants, canon]) => variants.map(v => [nf(v), nf(canon)] as [string, string])))
// Words that say nothing about the place (village/post/district labels, filler); dropped before matching.
const NOISE = new Set((['vill', 'village', 'gram', 'গ্রাম', 'po', 'post', 'পোস্ট', 'ps', 'thana', 'থানা', 'upazila', 'উপজেলা', 'dist', 'district', 'জেলা',
  'near', 'নিকট', 'পাশে', 'beside', 'house', 'বাড়ি', 'বাসা', 'holding', 'no', 'নং', 'h', 'r', 'sector', 'block', 'bangladesh', 'বাংলাদেশ',
  'mob', 'mobile', 'phone', 'cell', 'ফোন', 'মোবাইল']).map(nf))

/** Normalised words of an address: NFKC, lower case, Bangla digits → ASCII, phone numbers and long digit runs removed,
 *  punctuation removed, spelling variants unified, noise words dropped. */
export function addressWords(text: string): string[] {
  const s = text.normalize('NFKC').toLowerCase()
    .replace(/[০-৯]/g, d => String(BN_DIGITS.indexOf(d)))
    .replace(/(\+?88)?01\d[\d\s-]{7,10}/g, ' ')        // phone numbers
    .replace(/\d{4,}/g, ' ')                           // parcel ids, invoice numbers, postcodes
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
  return s.split(' ').filter(Boolean).map(w => CANON.get(w) ?? w).filter(w => !NOISE.has(w) && !/^\d{1,3}$/.test(w))
}
export const normalizeAddress = (text: string) => addressWords(text).join(' ')

/** A short, privacy-safe hint of an unmatched address for the review queue (no phone, no long numbers, ≤ 60 chars). */
export const addressHint = (text: string) => normalizeAddress(text).slice(0, 60).trim()

/** Learned aliases: normalised phrase → place id. Learned only from a manager's or zonal manager's approved correction. */
export type AliasBook = Record<string, string>

/** Remember a correction: the most specific phrase of the hint (the whole hint, at least two letters long). */
const GENERIC = new Set(CANON.values())
export function learnAlias(book: AliasBook, hint: string, placeId: string): AliasBook {
  const key = normalizeAddress(hint)
  // a phrase of generic words only (বাজার, রোড, পাড়া …) would match half the hub: never learned
  if (key.length < 2 || key.split(' ').every(w => GENERIC.has(w))) return book
  return { ...book, [key]: placeId }
}

/** Wrap a place matcher with the alias book: the base matcher first; an alias contained in the address only when the base
 *  matcher found nothing or several places (the longest alias wins). */
export function withAliases(base: (text: string) => Set<string>, book: AliasBook) {
  const entries = Object.entries(book).sort((a, b) => b[0].length - a[0].length)
  return (text: string): Set<string> => {
    const found = base(text)
    if (found.size === 1 || !entries.length) return found
    const whole = ' ' + normalizeAddress(text) + ' '
    for (const [phrase, id] of entries) if (whole.includes(' ' + phrase + ' ')) return new Set([id])
    return found
  }
}

export type AreaRow = { id: number; area: string | null; state: 'matched' | 'ambiguous' | 'unknown'; hint?: string }
/** Classify the PDF rows; the hint is kept only for rows that still need a human (ambiguous or unknown). */
export function classifyRows(rows: PdfAreaRow[], match: (text: string) => Set<string>): AreaRow[] {
  return rows.map(row => {
    const m = [...match(row.text)]
    if (m.length === 1) return { id: row.id, area: m[0], state: 'matched' }
    return { id: row.id, area: null, state: m.length ? 'ambiguous' : 'unknown', hint: addressHint(row.text) }
  })
}

/** After a correction is learned: re-match every waiting row whose hint the new alias now explains. */
export function applyAlias(rows: AreaRow[], book: AliasBook): AreaRow[] {
  const match = withAliases(() => new Set(), book)
  return rows.map(row => {
    if (row.area || !row.hint) return row
    const m = [...match(row.hint)]
    return m.length === 1 ? { id: row.id, area: m[0], state: 'matched' } : row
  })
}

/** Same PDF uploaded twice (even renamed): kind + date + hub + rider + the sorted parcel ids. */
export function pdfFingerprint(p: Pick<ParsedPdf, 'kind' | 'doc_no' | 'doc_date' | 'hub_text' | 'rider_code' | 'parcel_ids'>): string {
  const ids = [...new Set(p.parcel_ids)].sort((a, b) => a - b).join(',')
  const text = [p.kind, p.doc_no, p.doc_date ?? '', (p.hub_text ?? '').toLowerCase().trim(), p.rider_code ?? '', ids].join('|')
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(16).padStart(8, '0') + ':' + new Set(p.parcel_ids).size
}

export type Reconcile = { unique: number; declared: number | null; declaredNew: number | null; declaredOld: number | null; ok: boolean; diff: number }
/** Header total vs the unique parcels read. Old parcels (from other lists) are part of the total, never new work. */
export function reconcile(p: Pick<ParsedPdf, 'kind' | 'counts' | 'parcel_ids'>): Reconcile {
  // a dispatch sheet declares pieces (one parcel can be several pieces); a delivery or update list declares parcels
  const unique = p.kind === 'dispatch' ? p.counts.pieces ?? new Set(p.parcel_ids).size : new Set(p.parcel_ids).size
  const declared = (p.kind === 'dispatch' ? p.counts.declared_pieces : p.counts.declared_parcels) || null
  const declaredNew = p.counts.declared_new ?? null, declaredOld = p.counts.declared_old ?? null
  const checks = [declared === null || declared === unique, declaredNew === null || declaredOld === null || declared === null || declaredNew + declaredOld === declared]
  return { unique, declared, declaredNew, declaredOld, ok: checks.every(Boolean), diff: declared === null ? 0 : unique - declared }
}

/** New parcels of a delivery list: the declared new count when the header gives it, else every unique parcel. */
export const newParcels = (r: Reconcile) => r.declaredNew ?? r.unique
