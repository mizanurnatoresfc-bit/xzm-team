// HK-01 — the five main registers (মূল খাতা) and their archive: THE shared contract file.
// One list of books, their view permissions, the archive address and the day-state vocabulary. The sidebar, the page route
// (navAccess.ts), the archive page and the tests all read this file; nothing here talks to the database (pure — also run by
// tests/registerBooks.test.mjs). What may be read is decided again by the database (hk_register_* functions).
//
// Separate from the manager's writing page: /app/hub-registers (pages/hub/*) is where staff and managers WRITE today's entries.
// The archive at /app/registers only READS the books that came out of that writing. HK-02 may add writing features under
// /app/hub-registers/* but must not change this file's book list, permissions or the /app/registers address.

export type BookKind = 'delivery_cash' | 'pickup_return' | 'pending_return' | 'attendance' | 'hub_expense'
/** What a person finalised (final) · all approved but nobody closed the day (approved) · waiting or returned entries (review) · not submitted (draft). */
export type DayState = 'final' | 'approved' | 'review' | 'draft'

export type Book = {
  kind: BookKind; icon: string; bn: string; en: string
  /** The person must hold at least one of these to open the book's archive (the database checks the same list per hub). */
  perms: readonly string[]
  /** Where the book's data comes from (shown on the page so nobody mistakes the archive for a separate copy). */
  source: { bn: string; en: string }
  /** What "final" means for this book — the one sentence the page shows under the legend. */
  finalIs: { bn: string; en: string }
}

export const BOOKS: readonly Book[] = [
  { kind: 'delivery_cash', icon: 'truck', bn: 'ডেলিভারি ও টাকা খাতা', en: 'Delivery and cash register',
    perms: ['da.sheet.view'],
    source: { bn: 'ডেলিভারি ও টাকা খাতায় লেখা হিসাব দৈনিক শীটে সংরক্ষিত হয়। আর্কাইভে সেই হিসাব দেখা যায়।', en: 'Delivery and cash entries are recorded in the khata. The archive shows the figures saved in the daily sheet.' },
    finalIs: { bn: 'অ্যাকাউন্টস ম্যানেজার শীট যাচাই করে অনুমোদন দিয়েছেন', en: 'The accounts manager verified and approved the sheet' } },
  { kind: 'pickup_return', icon: 'box', bn: 'পিকআপ ও মার্চেন্ট ফেরত খাতা', en: 'Pickup and merchant return register',
    perms: ['ops.staff_daily.view'],
    source: { bn: 'পিকআপ ও মার্চেন্ট ফেরত খাতার অনুমোদিত চার সংখ্যা (আগের দিনগুলোতে কর্মীর দৈনিক সংখ্যা)', en: 'Approved numbers of the pickup & merchant return register (older days: staff daily numbers)' },
    finalIs: { bn: 'দিন বন্ধ হয়েছে (রিপোর্টের সময় বা লেখার সময় শেষে), সবাই লিখেছেন এবং সব অনুমোদিত', en: 'The day closed (report time or writing window over), everybody wrote and everything is approved' } },
  { kind: 'pending_return', icon: 'back', bn: 'পেন্ডিং ও রিটার্ন খাতা', en: 'Pending and return register',
    perms: ['ops.staff_daily.view'],
    source: { bn: 'কর্মীর পেন্ডিং জমা + ডেলিভারি ও ডেলিভারি রিটার্ন', en: 'Staff pending counts + delivery and delivery return' },
    finalIs: { bn: 'দিন বন্ধ হয়েছে (লেখার সময় শেষে বা ম্যানেজার লক করায়), সবার পেন্ডিং ও রিটার্ন অনুমোদিত', en: 'The day closed (writing window over or locked by the manager) and every pending and return entry is approved' } },
  { kind: 'attendance', icon: 'table', bn: 'হাজিরা খাতা', en: 'Attendance register',
    perms: ['hr.attendance.view'],
    source: { bn: 'ম্যানেজারের দৈনিক হাজিরা খাতা', en: "Manager's daily attendance register" },
    finalIs: { bn: 'ম্যানেজার হাজিরা খাতা জমা দিয়ে বন্ধ করেছেন', en: 'The manager submitted and closed the register' } },
  { kind: 'hub_expense', icon: 'receipt', bn: 'হাবের খরচের খাতা', en: 'Hub expense register',
    perms: ['da.sheet.view'],
    source: { bn: 'খাতায় লেখা হাবের খরচের সংরক্ষিত হিসাব ও অপেক্ষমাণ খরচের দাবি', en: 'Saved hub expenses entered in the khata, along with pending expense claims' },
    finalIs: { bn: 'শীট যাচাই হয়েছে এবং কোনো খরচের দাবি অপেক্ষায় নেই', en: 'The sheet is verified and no bill claim is waiting' } },
]

export const BOOK_KINDS: readonly BookKind[] = BOOKS.map(b => b.kind)
export const bookOf = (kind: string | null | undefined): Book | undefined => BOOKS.find(b => b.kind === kind)

/** The archive page. One address; the book, hub, year, month and day travel in the query so every level can be bookmarked and shared. */
export const REGISTER_PAGE = '/app/registers'
/** The page opens for anyone who may read at least one book. */
export const REGISTER_ANY: readonly string[] = [...new Set(BOOKS.flatMap(b => b.perms))]

export type ArchiveAt = { hub?: string | null; year?: string | null; month?: string | null; date?: string | null }
/** `/app/registers?book=attendance&hub=…&y=2026&m=2026-11&d=2026-11-28` — only the parts that are set. */
export function bookPath(kind: BookKind | null, at: ArchiveAt = {}): string {
  const q = new URLSearchParams()
  if (kind) q.set('book', kind)
  if (at.hub) q.set('hub', at.hub)
  if (kind && at.year) q.set('y', at.year)
  if (kind && at.month) q.set('m', at.month)
  if (kind && at.date) q.set('d', at.date)
  const s = q.toString()
  return s ? `${REGISTER_PAGE}?${s}` : REGISTER_PAGE
}

const YEAR = /^\d{4}$/, MONTH = /^\d{4}-(0[1-9]|1[0-2])$/, DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
/** Reads the archive position out of the address. Anything malformed is dropped, and a deeper level needs its parents to agree
 *  (a date outside the month in the address is ignored), so a bad link falls back to the nearest valid level instead of a blank page. */
export function parseArchiveAt(search: string | URLSearchParams): { kind: BookKind | null; hub: string; year: string; month: string; date: string } {
  const q = typeof search === 'string' ? new URLSearchParams(search) : search
  const kind = bookOf(q.get('book'))?.kind ?? null
  const hub = q.get('hub') ?? ''
  let year = '', month = '', date = ''
  if (kind) {
    const y = q.get('y') ?? '', m = q.get('m') ?? '', d = q.get('d') ?? ''
    if (YEAR.test(y)) year = y
    if (MONTH.test(m) && (!year || m.startsWith(year))) { month = m; year = m.slice(0, 4) }
    if (DATE.test(d) && (!month || d.startsWith(month))) { date = d; month = d.slice(0, 7); year = d.slice(0, 4) }
  }
  return { kind, hub, year, month, date }
}

export type MonthRow = { month: string; days: number; final_days: number; approved_days: number; review_days: number; draft_days: number
  /** HK-A02: calendar days of the month (from the book's first day up to today) and how many of them hold no register at all. */
  calendar_days?: number; missing_days?: number }
/** Days of a month that are not final: days with a register that is not final, plus calendar days with no register at all. */
export const notFinalDays = (m: MonthRow): number => Math.max(0, m.days - m.final_days) + Math.max(0, m.missing_days ?? 0)
/** Months (newest first, as the database sends them) grouped by year, newest year first. */
export function groupByYear(months: readonly MonthRow[]): Array<{ year: string; months: MonthRow[]; days: number }> {
  const years = new Map<string, MonthRow[]>()
  for (const m of [...months].sort((a, b) => b.month.localeCompare(a.month))) {
    const y = m.month.slice(0, 4)
    years.set(y, [...(years.get(y) ?? []), m])
  }
  return [...years].map(([year, list]) => ({ year, months: list, days: list.reduce((a, m) => a + m.days, 0) }))
}

export type StateMeta = { bn: string; en: string; tone: 'ok' | 'info' | 'warn' | 'neutral'; hint: { bn: string; en: string } }
/** Words and colours of a day. "সম্পূর্ণ" is deliberately not one of them: only a person closing the day makes it চূড়ান্ত. */
export const STATE_META: Record<DayState, StateMeta> = {
  final: { bn: 'চূড়ান্ত', en: 'Final', tone: 'ok', hint: { bn: 'দায়িত্বপ্রাপ্ত ব্যক্তি দিনটি শেষ করেছেন', en: 'The responsible person closed the day' } },
  approved: { bn: 'অনুমোদিত, দিন খোলা', en: 'Approved, day still open', tone: 'info', hint: { bn: 'সব এন্ট্রি অনুমোদিত, দিন এখনো বন্ধ হয়নি', en: 'Every entry is approved; the day has not closed yet' } },
  review: { bn: 'যাচাই বাকি', en: 'Under review', tone: 'warn', hint: { bn: 'কিছু এন্ট্রি অপেক্ষায় বা ফেরত গেছে', en: 'Some entries are waiting or sent back' } },
  draft: { bn: 'অসম্পূর্ণ', en: 'Incomplete', tone: 'neutral', hint: { bn: 'কেউ কেউ এখনো লেখেননি বা জমা হয়নি', en: 'Somebody has not written yet, or it was not submitted' } },
}
export const DAY_STATES: readonly DayState[] = ['final', 'approved', 'review', 'draft']

/** What the sidebar row and the landing card say about a book — honest about the three cases. */
export type Overview = { kind: BookKind; can_view: boolean; first_date: string | null; last_date: string | null; days: number; final_days: number; last_state: DayState | null; live: boolean }
export type BookStatus = 'live' | 'empty' | 'no_access'
export const bookStatus = (o: Pick<Overview, 'can_view' | 'live'> | undefined): BookStatus =>
  !o || !o.can_view ? 'no_access' : o.live ? 'live' : 'empty'
