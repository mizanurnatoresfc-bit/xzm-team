import { useMemo, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../auth/AuthProvider'
import { AppShell } from '../../components/AppShell'
import { Icon } from '../../components/Icon'
import { addDays, todayDhaka } from '../../lib/dailyAccounts'
import { expensePath, expensePermission } from '../../lib/hubExpense'
import { usePrefs } from '../../lib/prefs'
import { BOOKS, DAY_STATES, STATE_META, bookOf, bookPath, bookStatus, groupByYear, notFinalDays, parseArchiveAt,
  type Book, type BookKind, type DayState, type Overview } from '../../lib/registerBooks'
import { hk, type DayDetail, type DayRow } from '../../lib/registers'
import { wfFriendly } from '../../lib/workforce'
import { resolveWorkHub, useWorkHub } from '../../lib/workHub'
import { Badge, useLoad } from '../accounts/ui'
import { Empty, fmtDay, fmtLong, fmtStamp, Loading, monthName, recordLabel, useHubList, WmTable, type WCol } from '../workforce/shared'
import { RegisterDashboard } from './RegisterDashboard'
import './registers.css'

/** মূল খাতা — the archive of the five main registers: year → month → date, read only.
 *  Writing today's entries stays on /app/hub-registers (the manager's and the staff's own page); nothing here writes. */
export function RegisterArchive() {
  const { L } = usePrefs()
  const { can, session } = useAuth()
  const [sp] = useSearchParams()
  const at = parseArchiveAt(sp)
  const hubs = useHubList()
  const saved = useWorkHub(session?.user.id ?? '')
  const list = hubs.data?.hubs ?? []
  const hub = resolveWorkHub(list, saved, at.hub || null)
  const books = BOOKS.filter(b => b.perms.some(can))
  const book = at.kind ? bookOf(at.kind) : undefined
  const title = book ? L(book.bn, book.en) : L('মূল খাতা', 'Main registers')

  return <AppShell title={title} subtitle={hub?.name}>
    <WritingNote />
    {book?.kind === 'hub_expense' && hub && can(expensePermission) &&
      <Link className="reg-open" to={expensePath + '?' + new URLSearchParams(at.date ? { hub: hub.id, d: at.date } : { hub: hub.id })}>
        {L('হাবের খরচের খাতা খুলুন', 'Open the hub expense register')}
      </Link>}
    {!books.length ? <p className="notice" role="status">{L('এই পাতা দেখার অনুমতি আপনার রোলে নেই।', 'Your role may not open this page.')}</p>
      : hubs.error ? <p className="da-error" role="alert">{wfFriendly(hubs.error)}</p>
      : hubs.loading ? <Loading />
      : !hub ? <p className="notice" role="status">{list.length
          ? L('হেডার থেকে কাজের হাব বেছে নিন।', 'Choose a working hub in the header.')
          : L('আপনার দেখার মতো কোনো হাব নেই।', 'There is no hub you can see.')}</p>
      : <Body key={`${hub.id}:${at.kind ?? ''}`} hub={hub.id} hubName={hub.name} book={book} books={books} />}
  </AppShell>
}

/** The two things are different pages: say so, and point to the other one. */
function WritingNote() {
  const { L } = usePrefs()
  return <p className="reg-write-note muted small">
    <Icon name="form" size={15} />
    {L('এটা সংরক্ষিত মূল খাতা — শুধু দেখার জন্য। আজকের এন্ট্রি লিখতে ', 'This is the saved main registers, view only. To write today’s entries, open ')}
    <Link to="/app/hub-registers">{L('খাতা লেখার পাতা', 'the register writing page')}</Link>.
  </p>
}

function Body({ hub, hubName, book, books }: { hub: string; hubName: string; book: Book | undefined; books: Book[] }) {
  const { L } = usePrefs()
  const overview = useLoad(() => hk.overview(hub), [hub])
  if (overview.error) return <p className="da-error" role="alert">{wfFriendly(overview.error)}</p>
  if (!overview.data) return <Loading />
  const byKind = new Map(overview.data.map(o => [o.kind, o]))
  if (!book) return <Landing hub={hub} books={books} byKind={byKind} />
  if (!books.some(b => b.kind === book.kind)) {
    return <p className="notice" role="status">{L('এই খাতা দেখার অনুমতি আপনার রোলে নেই।', 'Your role may not read this register.')}</p>
  }
  return <BookView hub={hub} hubName={hubName} book={book} overview={byKind.get(book.kind)} />
}

// ------------------------------------------------------------------ the five books
function Landing({ hub, books, byKind }: { hub: string; books: Book[]; byKind: Map<BookKind, Overview> }) {
  const { L, n, lang } = usePrefs()
  return <>
    <RegisterDashboard hub={hub} books={books} />
    <div className="reg-grid">
    {books.map(b => {
      const o = byKind.get(b.kind)
      const status = bookStatus(o)
      return <section key={b.kind} className={`panel reg-card reg-${status}`}>
        <h2><Icon name={b.icon} size={22} />{L(b.bn, b.en)}</h2>
        <p className="muted small">{L('উৎস:', 'Source:')} {L(b.source.bn, b.source.en)}</p>
        {status === 'live' && o && <>
          <p><Badge tone="ok">{L('আর্কাইভ চালু', 'Archive on')}</Badge></p>
          <p className="small">{L(`${n(o.days)} দিনের খাতা · ${n(o.final_days)} দিন চূড়ান্ত`, `${o.days} days kept · ${o.final_days} final`)}
            {o.first_date && o.last_date && <><br />{fmtDay(o.first_date, lang)} — {fmtDay(o.last_date, lang)}</>}</p>
        </>}
        {status === 'empty' && <p className="small"><Badge tone="neutral">{L('চালু নয়', 'Not live')}</Badge>{' '}
          {L('এই হাবে এখনো কোনো দিনের খাতা নেই', 'No day of this register exists for this hub yet')}</p>}
        {status === 'no_access' && <p className="small"><Badge tone="neutral">{L('অনুমতি নেই', 'No access')}</Badge>{' '}
          {L('এই হাবের এই খাতা দেখার অনুমতি আপনার নেই', 'You may not read this register of this hub')}</p>}
        {status !== 'no_access' && <Link className="reg-open" to={bookPath(b.kind, { hub })}>
          {status === 'live' ? L('খাতা খুলুন', 'Open the register') : L('বিস্তারিত দেখুন', 'See details')}</Link>}
      </section>
    })}
  </div>
  </>
}

// ------------------------------------------------------------------ one book: year -> month -> date -> day
function BookView({ hub, hubName, book, overview }: { hub: string; hubName: string; book: Book; overview: Overview | undefined }) {
  const { L, n, lang } = usePrefs()
  const [sp] = useSearchParams()
  const at = parseArchiveAt(sp)
  const status = bookStatus(overview)
  const months = useLoad(() => status === 'live' ? hk.months(hub, book.kind) : Promise.resolve([]), [hub, book.kind, status])
  const years = useMemo(() => groupByYear(months.data ?? []), [months.data])
  // Just opened (no year, month or day in the address): show the newest month. A year alone shows that year's months, none picked.
  const opened = !at.year && !at.month && !at.date
  const year = at.year || years[0]?.year || ''
  const month = at.month || (opened ? years[0]?.months[0]?.month.slice(0, 7) ?? '' : '')
  const yearRow = years.find(y => y.year === year)
  const here = { hub }

  const crumbs: Array<[string, string | null]> = [[L('মূল খাতা', 'Main registers'), bookPath(null, here)], [L(book.bn, book.en), bookPath(book.kind, here)]]
  if (year) crumbs.push([n(year), bookPath(book.kind, { ...here, year })])
  if (month) crumbs.push([monthName(month, lang), bookPath(book.kind, { ...here, month })])
  if (at.date) crumbs.push([fmtDay(at.date, lang), null])

  return <>
    <nav className="reg-crumbs" aria-label={L('কোথায় আছেন', 'Where you are')}>
      {crumbs.map(([label, to], i) => <span key={i}>{i > 0 && <span aria-hidden="true"> › </span>}
        {to && i < crumbs.length - 1 ? <Link to={to}>{label}</Link> : <b aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{label}</b>}</span>)}
    </nav>
    <section className="panel reg-head">
      <h2><Icon name={book.icon} size={22} />{L(book.bn, book.en)} <small className="muted">· {hubName}</small></h2>
      <p className="muted small">{L('উৎস:', 'Source:')} {L(book.source.bn, book.source.en)}</p>
      <Legend book={book} />
    </section>

    {status === 'no_access' ? <p className="notice" role="status">{L('এই হাবের এই খাতা দেখার অনুমতি আপনার নেই।', 'You may not read this register of this hub.')}</p>
      : status === 'empty' ? <p className="notice" role="status">
          {L('এই খাতার আর্কাইভ এই হাবে এখনো চালু হয়নি — কোনো দিনের তথ্য জমা নেই। তথ্য জমা হলে এখানে বছর-মাস-তারিখ অনুযায়ী আসবে।',
             'The archive of this register is not live for this hub yet: no day has been recorded. Once entries exist they appear here by year, month and date.')}</p>
      : months.error ? <p className="da-error" role="alert">{wfFriendly(months.error)}</p>
      : months.loading && !months.data ? <Loading />
      : <>
        {overview?.first_date && <p className="muted small reg-since">{L(`এই হাবের খাতা ${fmtDay(overview.first_date, lang)} ${n(overview.first_date.slice(0, 4))} থেকে সংরক্ষিত — তার আগের কোনো খাতা এখানে নেই।`,
          `Kept for this hub since ${fmtDay(overview.first_date, lang)} ${overview.first_date.slice(0, 4)}; nothing earlier exists here.`)}</p>}
        <section className="panel reg-nav" aria-label={L('বছর', 'Year')}>
          <h3>{L('বছর বাছুন', 'Choose a year')}</h3>
          <div className="reg-years" role="group">
            {years.map(y => <Link key={y.year} className={`reg-year${y.year === year ? ' on' : ''}`} aria-current={y.year === year ? 'true' : undefined}
              to={bookPath(book.kind, { ...here, year: y.year })}>{n(y.year)} <small>{L(`${n(y.days)} দিন`, `${y.days} days`)}</small></Link>)}
          </div>
          {yearRow && <>
            <h3>{L('মাস বাছুন', 'Choose a month')}</h3>
            <ul className="reg-months">
              {yearRow.months.map(m => <li key={m.month}><Link className={`reg-month${m.month.slice(0, 7) === month ? ' on' : ''}`}
                aria-current={m.month.slice(0, 7) === month ? 'true' : undefined} to={bookPath(book.kind, { ...here, month: m.month.slice(0, 7) })}>
                <b>{monthName(m.month, lang)}</b>
                <span>{L(`${n(m.days)} দিনের খাতা`, `${m.days} days`)}</span>
                <span className="small muted">{L(`চূড়ান্ত ${n(m.final_days)}`, `${m.final_days} final`)}{notFinalDays(m) > 0 && ` · ${L(`বাকি ${n(notFinalDays(m))}`, `${notFinalDays(m)} not final`)}`}{(m.missing_days ?? 0) > 0 && ` · ${L(`খাতা নেই ${n(m.missing_days ?? 0)} দিন`, `${m.missing_days} days with no register`)}`}</span>
              </Link></li>)}
            </ul>
          </>}
        </section>
        {month && <Month hub={hub} book={book} month={month} date={at.date} />}
      </>}
  </>
}

function Legend({ book }: { book: Book }) {
  const { L } = usePrefs()
  return <details className="reg-legend">
    <summary>{L('চিহ্নের মানে', 'What the marks mean')}</summary>
    <ul>{DAY_STATES.map(s => <li key={s}><Badge tone={STATE_META[s].tone}>{GLYPH[s]} {L(STATE_META[s].bn, STATE_META[s].en)}</Badge>
      <span className="small muted"> {s === 'final' ? L(book.finalIs.bn, book.finalIs.en) : L(STATE_META[s].hint.bn, STATE_META[s].hint.en)}</span></li>)}
      <li><span className="reg-none">—</span><span className="small muted"> {L('এই দিনে খাতায় কিছু নেই', 'Nothing in the register on this day')}</span></li></ul>
  </details>
}

const GLYPH: Record<DayState, string> = { final: '✓', approved: '◐', review: '!', draft: '…' }

// ------------------------------------------------------------------ the days of a month
function Month({ hub, book, month, date }: { hub: string; book: Book; month: string; date: string }) {
  const { L, n, lang } = usePrefs()
  const first = `${month}-01`
  const days = useLoad(() => hk.days(hub, book.kind, first), [hub, book.kind, first])
  const today = todayDhaka()
  const byDate = new Map((days.data ?? []).map(d => [d.date, d]))
  // Saturday-first week, like the attendance pages
  const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 1) % 7
  const total = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()
  const cells: Array<string | null> = [...Array<null>(lead).fill(null), ...Array.from({ length: total }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)]
  // 2026-11-28 is a Saturday: seven days from it name the week, Saturday first
  const heads = Array.from({ length: 7 }, (_, i) => new Date(`${addDays('2026-11-28', i)}T00:00:00Z`)
    .toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-GB', { timeZone: 'UTC', weekday: 'short' }))

  return <>
    <section className="panel reg-nav" aria-label={L('তারিখ', 'Date')}>
      <h3>{L('তারিখ বাছুন', 'Choose a date')} — {monthName(month, lang)}</h3>
      {days.error ? <p className="da-error" role="alert">{wfFriendly(days.error)}</p>
        : days.loading && !days.data ? <Loading />
        : <>
          <div className="reg-cal" role="grid" aria-label={monthName(month, lang)}>
            {heads.map(h => <span key={h} className="reg-wd" role="columnheader">{h}</span>)}
            {cells.map((iso, i) => !iso ? <span key={`b${i}`} className="reg-cell blank" aria-hidden="true" /> : <DayCell key={iso} iso={iso} row={byDate.get(iso)}
              future={iso > today} on={iso === date} to={bookPath(book.kind, { hub, month, date: iso })} />)}
          </div>
          {!days.data?.length && <Empty>{L('এই মাসে খাতায় কোনো দিনের তথ্য নেই।', 'No day of this month has any entry.')}</Empty>}
        </>}
    </section>
    {date ? <Day hub={hub} book={book} date={date} /> : <p className="muted small reg-pick">{L('দিনের বিস্তারিত দেখতে একটি তারিখ বাছুন।', 'Pick a date to see that day in full.')}</p>}
  </>
  function DayCell({ iso, row, future, on, to }: { iso: string; row: DayRow | undefined; future: boolean; on: boolean; to: string }) {
    const num = n(Number(iso.slice(8)))
    if (!row) return <span className={`reg-cell none${future ? ' future' : ''}`} role="gridcell"
      aria-label={`${fmtDay(iso, lang)}: ${future ? L('আগামী দিন', 'Future day') : L('খাতায় কিছু নেই', 'nothing in the register')}`}><b>{num}</b><i>{future ? '' : '—'}</i></span>
    const meta = STATE_META[row.state]
    return <Link to={to} role="gridcell" className={`reg-cell st-${row.state}${on ? ' on' : ''}`} aria-current={on ? 'date' : undefined}
      aria-label={`${fmtDay(iso, lang)}: ${L(meta.bn, meta.en)}`} title={L(meta.bn, meta.en)}><b>{num}</b><i aria-hidden="true">{GLYPH[row.state]}</i></Link>
  }
}

// ------------------------------------------------------------------ one day in full
function Day({ hub, book, date }: { hub: string; book: Book; date: string }) {
  const { L, n, lang } = usePrefs()
  const day = useLoad(() => hk.day(hub, book.kind, date), [hub, book.kind, date])
  const d = day.data
  return <section className="panel reg-day" aria-live="polite">
    <h3>{fmtLong(date, lang)}</h3>
    {day.error ? <p className="da-error" role="alert">{wfFriendly(day.error)}</p>
      : day.loading && !d ? <Loading />
      : !d ? null
      : !d.exists || !d.state ? <p className="notice" role="status">{L('এই দিনে এই খাতায় কোনো তথ্য নেই। এটা সম্পূর্ণ বা চূড়ান্ত খাতা নয় — খাতাই তৈরি হয়নি।', 'Nothing was recorded in this register on this day. It is not a complete or final register: no register was made.')}</p>
      : <>
        <div className="reg-state">
          <Badge tone={STATE_META[d.state].tone}>{GLYPH[d.state]} {L(STATE_META[d.state].bn, STATE_META[d.state].en)}</Badge>
          <span className="small muted">{explain(d, book, L, n)}</span>
          {d.closed_at && <span className="small muted">{L('বন্ধ করা হয়েছে:', 'Closed:')} {fmtStamp(d.closed_at, lang)}</span>}
        </div>
        <Figures d={d} />
        <DayTables d={d} />
      </>}
  </section>
}

type LFn = (bn: string, en: string) => string
/** One plain sentence on why a day is not final — from the numbers the database sent, never a guess. */
export function explain(d: DayDetail, book: Book, L: LFn, n: (v: number) => string): string {
  const f = d.figures ?? {}
  const num = (k: string) => n(Number(f[k] ?? 0))
  if (d.state === 'final') return L(book.finalIs.bn, book.finalIs.en)
  if (d.state === 'approved') return L('সব এন্ট্রি অনুমোদিত; দিন এখনো বন্ধ হয়নি, তাই চূড়ান্ত নয়।', 'Every entry is approved; the day has not closed yet, so it is not final.')
  switch (book.kind) {
    case 'attendance': return L(`হাজিরা খাতা জমা হয়নি; ${num('unmarked')} জনের হাজিরা বাকি।`, `The register was not submitted; ${num('unmarked')} people are still unmarked.`)
    case 'delivery_cash': return f.sheet_status === 'submitted'
      ? L('শীট জমা হয়েছে, অ্যাকাউন্টস ম্যানেজার এখনো যাচাই করেননি।', 'The sheet was submitted; the accounts manager has not verified it yet.')
      : f.sheet_status === 'correction' ? L('শীট সংশোধনের জন্য ফেরত গেছে।', 'The sheet was sent back for correction.')
      : L('শীট জমা হয়নি।', 'The sheet was not submitted.')
    case 'hub_expense': return Number(f.approvals_waiting ?? 0) > 0
      ? L(`${num('approvals_waiting')}টি খরচ জোনাল অনুমোদনের অপেক্ষায় (৳${num('approvals_waiting_amount')})।`, `${num('approvals_waiting')} expenses wait for the zonal approver (৳${num('approvals_waiting_amount')}).`)
      : Number(f.claims_waiting ?? 0) > 0
      ? L(`${num('claims_waiting')}টি খরচের দাবি এখনো অপেক্ষায়।`, `${num('claims_waiting')} bill claims are still waiting.`)
      : f.sheet_status === 'submitted' ? L('শীট জমা হয়েছে, যাচাই বাকি।', 'The sheet was submitted; verification is pending.')
      : f.sheet_status === 'correction' ? L('শীট সংশোধনের জন্য ফেরত গেছে।', 'The sheet was sent back for correction.')
      : L('শীট জমা হয়নি।', 'The sheet was not submitted.')
    case 'pickup_return': return L(`${num('waiting')}টি অপেক্ষায়, ${num('returned')}টি ফেরত, ${num('missing')} জন লেখেননি।`, `${num('waiting')} waiting, ${num('returned')} sent back, ${num('missing')} did not write.`)
    case 'pending_return': return L(`পেন্ডিং: ${num('waiting')}টি অপেক্ষায়, ${num('returned')}টি ফেরত, ${num('missing')} জনের অনুমোদিত গণনা নেই; রিটার্ন এন্ট্রি অপেক্ষায় ${num('return_entries_waiting')}টি।`,
      `Pending: ${num('waiting')} waiting, ${num('returned')} sent back, ${num('missing')} without an approved count; return entries waiting: ${num('return_entries_waiting')}.`)
  }
}

function Figures({ d }: { d: DayDetail }) {
  const { L, n } = usePrefs()
  const f = d.figures ?? {}
  const num = (k: string) => n(Number(f[k] ?? 0))
  const tiles: Array<[string, string]> = d.kind === 'attendance' ? [
    [L('উপস্থিত', 'Present'), num('present')], [L('দেরিতে', 'Late'), num('late')], [L('অর্ধদিবস', 'Half day'), num('half_day')],
    [L('অনুপস্থিত', 'Absent'), num('absent')], [L('ছুটি', 'Leave'), num('leave')], [L('হাজিরা বাকি', 'Not marked'), num('unmarked')]]
  : d.kind === 'delivery_cash' ? [
    [L('ডেলিভারি', 'Delivery'), num('delivery_qty')], [L('পিকআপ', 'Pickup'), num('pickup_qty')], [L('মোট টাকা', 'Total amount'), num('amount')],
    [L('জমা', 'Paid'), num('paid_amount')], [L('বাকি', 'Due'), num('due')], [L('মোবাইল ব্যাংকিং', 'Mobile banking'), num('mobile_banking')]]
  : d.kind === 'hub_expense' ? [
    [L('খরচের সংখ্যা', 'Expense lines'), n(d.entries ?? 0)], [L('মোট খরচ', 'Total'), num('total')],
    [L('অপেক্ষমাণ দাবি', 'Claims waiting'), num('claims_waiting')], [L('দাবির টাকা', 'Claim amount'), num('claims_waiting_amount')],
    [L('অনুমোদনের অপেক্ষায়', 'Awaiting approval'), num('approvals_waiting')], [L('বাতিল খরচ', 'Rejected'), num('rejected')]]
  : d.kind === 'pickup_return' && f.source === 'hk4' ? [
    [L('পিকআপ পার্সেল', 'Pickup parcels'), num('pickup_parcels')], [L('পিকআপ মার্চেন্ট', 'Pickup merchants'), num('pickup_merchants')],
    [L('রিটার্ন পার্সেল', 'Return parcels'), num('return_parcels')], [L('রিটার্ন মার্চেন্ট', 'Return merchants'), num('return_merchants')],
    [L('অনুমোদিত', 'Approved'), num('approved')], [L('অপেক্ষায়', 'Waiting'), num('waiting')], [L('ফেরত', 'Returned'), num('returned')], [L('লেখেননি', 'Did not write'), num('missing')]]
  : d.kind === 'pickup_return' ? [
    [L('পিকআপ', 'Pickup'), num('pickup')], [L('পিকআপ ফেরত', 'Pickup return'), num('pickup_return')],
    [L('অনুমোদিত', 'Approved'), num('approved')], [L('অপেক্ষায়', 'Waiting'), num('waiting')], [L('ফেরত', 'Returned'), num('returned')]]
  : [[L('মোট পেন্ডিং', 'Pending total'), num('pending_total')], [L('ডেলিভারি', 'Delivery'), num('delivery')], [L('ডেলিভারি রিটার্ন', 'Delivery return'), num('delivery_return')],
    [L('অনুমোদিত', 'Approved'), num('approved')], [L('অপেক্ষায়', 'Waiting'), num('waiting')], [L('ফেরত', 'Returned'), num('returned')], [L('অনুমোদিত গণনা নেই', 'No approved count'), num('missing')]]
  return <dl className="reg-figures">{tiles.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
}

type R = Record<string, unknown>
const s = (v: unknown) => v == null || v === '' ? '' : String(v)
const nn = (v: unknown) => v == null ? null : Number(v)

function ReviewBadge({ v }: { v: unknown }) {
  const { L } = usePrefs()
  const x = String(v)
  return x === 'approved' ? <Badge tone="ok">{L('অনুমোদিত', 'Approved')}</Badge>
    : x === 'returned' ? <Badge tone="bad">{L('ফেরত', 'Returned')}</Badge>
    : x === 'missing' ? <Badge tone="bad">{L('লেখেননি', 'Did not write')}</Badge>
    : x === 'leave' ? <Badge tone="neutral">{L('ছুটিতে', 'On leave')}</Badge> : <Badge tone="warn">{L('অপেক্ষায়', 'Waiting')}</Badge>
}
const reviewText = (v: unknown, L: LFn) => v === 'approved' ? L('অনুমোদিত', 'Approved') : v === 'returned' ? L('ফেরত', 'Returned')
  : v === 'missing' ? L('লেখেননি', 'Did not write') : v === 'leave' ? L('ছুটিতে', 'On leave') : L('অপেক্ষায়', 'Waiting')

function DayTables({ d }: { d: DayDetail }) {
  const { L, n, lang } = usePrefs()
  const rows = d.rows as R[]
  const num = (k: string): WCol<R> => ({ key: k, label: '', num: true, cell: r => r[k] == null ? '—' : n(Number(r[k])), text: r => nn(r[k]) })
  const col = (key: string, bn: string, en: string, extra: Partial<WCol<R>> = {}): WCol<R> => ({ ...num(key), label: L(bn, en), ...extra })
  const name: WCol<R> = { key: 'name', label: L('নাম', 'Name'), primary: true, cell: r => s(r.name), text: r => s(r.name) }
  const file = `${d.kind}-${d.date}`
  const title = `${L('খাতার দিন', 'Register day')} ${d.date}`
  let table: ReactNode = null
  const extra = (d.extra ?? {}) as R

  if (d.kind === 'attendance') {
    table = <WmTable<R> rows={rows} rowKey={r => s(r.employee_id)} title={title} file={file} cols={[name,
      { key: 'status', label: L('অবস্থা', 'Status'), cell: r => r.status ? recordLabel(String(r.status), lang) : <Badge tone="neutral">{L('বাকি', 'Not marked')}</Badge>, text: r => r.status ? recordLabel(String(r.status), lang) : '' },
      { key: 'late', label: L('দেরির সময়', 'Late at'), cell: r => s(r.late_time).slice(0, 5) || '—', text: r => s(r.late_time).slice(0, 5) },
      { key: 'app', label: L('আবেদনের তারিখ', 'Applied on'), cell: r => r.application_date ? fmtDay(String(r.application_date), lang) : '—', text: r => s(r.application_date) },
      { key: 'note', label: L('মন্তব্য', 'Note'), cell: r => s(r.note) || '—', text: r => s(r.note) }]} />
  } else if (d.kind === 'delivery_cash') {
    table = <>
      <p className="small muted">{[extra.submitted_by && `${L('জমা দিয়েছেন', 'Submitted by')}: ${s(extra.submitted_by)}`,
        extra.verified_by && `${L('যাচাই করেছেন', 'Verified by')}: ${s(extra.verified_by)}`, extra.verify_note && `“${s(extra.verify_note)}”`].filter(Boolean).join(' · ')}</p>
      <WmTable<R> rows={rows} rowKey={r => s(r.employee_id)} title={title} file={file} cols={[name,
        col('delivery_qty', 'ডেলিভারি', 'Delivery'), col('pickup_qty', 'পিকআপ', 'Pickup'), col('amount', 'টাকা', 'Amount'), col('paid_amount', 'জমা', 'Paid'),
        col('due', 'বাকি', 'Due'), col('mobile_banking', 'মোবাইল ব্যাংকিং', 'Mobile banking'),
        { key: 'remarks', label: L('মন্তব্য', 'Remarks'), cell: r => s(r.remarks) || '—', text: r => s(r.remarks) }]} /></>
  } else if (d.kind === 'hub_expense') {
    const waiting = (extra.claims_waiting as R[] | undefined) ?? []
    table = <>
      <WmTable<R> rows={rows} rowKey={r => s(r.no)} title={title} file={file} cols={[
        { key: 'name', label: L('খরচ', 'Expense'), primary: true, cell: r => s(r.name), text: r => s(r.name) },
        { key: 'category', label: L('খাত', 'Category'), cell: r => s(r.category), text: r => s(r.category) },
        col('amount', 'টাকা', 'Amount'),
        { key: 'bill', label: L('বিল নং', 'Bill no.'), cell: r => s(r.bill_no) || '—', text: r => s(r.bill_no) },
        { key: 'ref', label: L('রেফারেন্স', 'Reference'), cell: r => s(r.reference_no) || '—', text: r => s(r.reference_no) },
        { key: 'who', label: L('কর্মী', 'Staff'), cell: r => s(r.employee) || '—', text: r => s(r.employee) }]} />
      {waiting.length > 0 && <div className="reg-waiting"><h4>{L('অপেক্ষমাণ খরচের দাবি (খাতায় ওঠেনি)', 'Bill claims still waiting (not in the register)')}</h4>
        <ul>{waiting.map(c => <li key={s(c.no)}>{s(c.employee)} — {s(c.name)} · {n(Number(c.amount))}</li>)}</ul></div>}</>
  } else if (d.kind === 'pickup_return') {
    const hk4 = (extra.source as string | undefined) === 'hk4'
    table = <WmTable<R> rows={rows} rowKey={r => s(r.employee_id)} title={title} file={file} cols={[name,
      ...(hk4 ? [col('pickup', 'পিকআপ পার্সেল', 'Pickup parcels'), col('pickup_merchants', 'পিকআপ মার্চেন্ট', 'Pickup merchants'),
        col('pickup_return', 'রিটার্ন পার্সেল', 'Return parcels'), col('return_merchants', 'রিটার্ন মার্চেন্ট', 'Return merchants')]
      : [col('pickup', 'পিকআপ', 'Pickup'), col('pickup_return', 'পিকআপ ফেরত', 'Pickup return')]),
      { key: 'review', label: L('যাচাই', 'Review'), cell: r => <ReviewBadge v={r.review} />, text: r => reviewText(r.review, L) },
      { key: 'note', label: L('মন্তব্য', 'Note'), cell: r => s(r.review_note) || s(r.note) || '—', text: r => s(r.review_note) || s(r.note) }]} />
  } else {
    const returns = (extra.returns as R[] | undefined) ?? []
    table = <>
      <WmTable<R> rows={rows} rowKey={r => s(r.employee_id)} title={`${title} — ${L('পেন্ডিং', 'Pending')}`} file={file} cols={[name,
        col('count', 'পেন্ডিং', 'Pending'),
        { key: 'review', label: L('যাচাই', 'Review'), cell: r => <ReviewBadge v={r.review} />, text: r => reviewText(r.review, L) },
        { key: 'why', label: L('কারণ', 'Reason'), cell: r => s(r.return_reason) || s(r.proxy_reason) || '—', text: r => s(r.return_reason) || s(r.proxy_reason) }]} />
      <WmTable<R> rows={returns} rowKey={r => s(r.employee_id)} title={`${title} — ${L('ডেলিভারি রিটার্ন', 'Delivery return')}`} file={`${file}-return`} cols={[name,
        col('delivery', 'ডেলিভারি', 'Delivery'), col('delivery_return', 'ডেলিভারি রিটার্ন', 'Delivery return'),
        { key: 'review', label: L('যাচাই', 'Review'), cell: r => <ReviewBadge v={r.review} />, text: r => reviewText(r.review, L) }]} /></>
  }
  return <div className="reg-tables">{table}</div>
}
