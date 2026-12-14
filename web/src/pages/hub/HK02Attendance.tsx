// HK-02 — হাজিরা খাতা (writing page). Mobile-first manager page for one hub: today, a month, or an older day.
// Everything runs on the existing att_* functions (migrations 20261122000800_att_final_sheet and 20261124000200_att_versions_windows)
// plus wf_review_return_mark; the database makes every decision (who may write, the lock, who unlocks, what is missing).
// Owner's rules (2026-11-29), HK-02:
//   - Every assigned staff member of the hub is on the register by himself (att_sheet_people) — nobody is added by hand.
//   - The manager can: approve the staff's own mark (হ্যাঁ/না), write a line himself, correct it, and send a staff member's
//     own attendance back with a reason (ফেরত).
//   - ONE button submits the day: it sets att_day_sheets.status = 'submitted', puts every line on the main attendance register
//     and shows as চূড়ান্ত in HK-01 (/app/registers). There is no separate "Final Submit".
//   - The date the person applied for leave in the OUTSIDE company is the existing att_day_lines.absence_app_date.
//     No leave application system is created here.
//   - Daily (this page), monthly (tab), old days (tab → HK-01 archive).
// HK-01 (/app/registers, hk_register_*) is untouched; it reads the same att_day_sheets / att_day_lines.
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AppShell } from '../../components/AppShell'
import { Icon } from '../../components/Icon'
import { useAuth } from '../../auth/AuthProvider'
import { usePrefs } from '../../lib/prefs'
import { addDays, todayDhaka } from '../../lib/dailyAccounts'
import { att, LIVE_SHEET, lineProblem, type HubTimes, type LineInput, type LineValue, type SheetPerson } from '../../lib/attSheet'
import { clockShort } from '../../lib/attClock'
import { useLiveLoad, wfFriendly } from '../../lib/workforce'
import { resolveWorkHub, useWorkHub } from '../../lib/workHub'
import { useRegisterSwitches } from '../../lib/registerSwitches'
import { RegisterComingSoon } from './RegisterSwitch'
import { Badge, useToast } from '../accounts/ui'
import { SteadfastQuestions } from '../workforce/SteadfastQuestions'
import { ChipTabs, Loading, fmtDay, fmtLong, fmtStamp, fmtWeekday, monthStart, useHubList } from '../workforce/shared'
import { ArrivalNote, StatusPicker } from './HK02Status'
import { MonthView } from './HK02Month'
import { TimesView } from './HK02Times'
import '../registers/registers.css'
import './hub-registers.css'

const BOOK_LINK = (hub: string, date?: string) =>
  date ? `/app/registers?book=attendance&hub=${hub}&d=${date}` : `/app/registers?book=attendance&hub=${hub}`

type Tab = 'day' | 'month' | 'old' | 'times'
type Lng = 'bn' | 'en'
type LFn = (bn: string, en: string) => string
const ISO = /^\d{4}-\d{2}-\d{2}$/

/** /app/hub-registers/attendance?tab=day|month|old&date=YYYY-MM-DD&month=YYYY-MM — the manager's one-page attendance register. */
export function HK02Attendance() {
  const { L, lang, n } = usePrefs()
  const { session, can } = useAuth()
  const [sp, setSp] = useSearchParams()
  const hubsQ = useHubList()
  const sw = useRegisterSwitches()
  const saved = useWorkHub(session?.user.id ?? '')
  const list = hubsQ.data?.hubs ?? []
  const hub = resolveWorkHub(list, saved, null)
  const today = todayDhaka()
  const askedDate = sp.get('date') ?? ''
  const date = ISO.test(askedDate) && askedDate <= today ? askedDate : today
  const askedMonth = (sp.get('month') ?? '').slice(0, 7)
  const month = /^\d{4}-\d{2}$/.test(askedMonth) && `${askedMonth}-01` <= today ? `${askedMonth}-01` : monthStart(today)
  const asked = sp.get('tab')
  const mayTime = can('hr.attendance.configure')
  const tab: Tab = asked === 'month' || asked === 'old' || (asked === 'times' && mayTime) ? asked : 'day'
  const mayView = can('hr.attendance.view')
  const go = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(sp)
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k) }
    setSp(next, { replace: true })
  }

  if (!sw.ready || !sw.switches.attendance) return <RegisterComingSoon ready={sw.ready} title={L('হাজিরা খাতা', 'Attendance register')} />

  return <AppShell title={L('হাবের হাজিরা রিপোর্ট', 'Hub attendance report')} subtitle={hub?.name}>
    <p className="reg-write-note muted small">
      <Icon name="table" size={15} />
      {L('ম্যানেজার জমা দিলেই দিন চূড়ান্ত ও মূল হাজিরা খাতায় উঠে যায় — আলাদা Final Submit নেই। সব পুরোনো খাতা দেখতে ',
         'Once the manager submits, the day is final and on the main register — there is no separate Final Submit. For the archive of past days, ')}
      <Link to={hub ? BOOK_LINK(hub.id) : '/app/registers'}>{L('মূল খাতা (আর্কাইভ)', 'open the main register archive')}</Link>.
    </p>
    {!mayView ? <p className="notice" role="status">{L('এই পাতা দেখার অনুমতি আপনার নেই।', 'You may not open this page.')}</p>
      : hubsQ.error ? <p className="da-error" role="alert">{wfFriendly(hubsQ.error)}</p>
      : !hubsQ.data ? <Loading />
      : !hub ? <p className="notice" role="status">{list.length
          ? L('হেডার থেকে কাজের হাব বেছে নিন।', 'Choose a working hub in the header.')
          : L('আপনার দেখার মতো কোনো হাব নেই।', 'There is no hub you can see.')}</p>
      : <>
        <ChipTabs<Tab> label={L('হাজিরা খাতার অংশ', 'Parts of the attendance register')} value={tab}
          onChange={t => go({ tab: t === 'day' ? null : t })}
          tabs={[{ key: 'day', label: L('দৈনিক', 'Daily') }, { key: 'month', label: L('মাসিক', 'Monthly') }, { key: 'old', label: L('পুরোনো', 'Older days') },
            ...(mayTime ? [{ key: 'times' as const, label: L('সময়', 'Times') }] : [])]} />
        {tab === 'day' && <Body key={`${hub.id}:${date}`} hub={hub.id} hubName={hub.name} date={date} today={today}
          onDate={d => go({ date: d === today ? null : d })} lang={lang} n={n} L={L} />}
        {tab === 'month' && <MonthView key={`${hub.id}:${month}`} hub={hub.id} month={month} today={today} lang={lang} n={n} L={L}
          onMonth={m => go({ month: m.slice(0, 7) })} onDay={d => go({ tab: null, date: d === today ? null : d })} />}
        {tab === 'times' && <TimesView zone={list.find(h => h.id === hub.id)?.zone_id ?? null} lang={lang} n={n} L={L} />}
        {tab === 'old' && <OldView hub={hub.id} today={today} lang={lang} L={L}
          onDay={d => go({ tab: null, date: d === today ? null : d })} onMonth={m => go({ tab: 'month', month: m.slice(0, 7) })} />}
      </>}
  </AppShell>
}

type BodyProps = {
  hub: string; hubName: string | null; date: string; today: string; onDate: (d: string) => void
  lang: Lng; n: (v: number | string) => string; L: LFn
}

// ------------------------------------------------------------------ the day
function Body({ hub, hubName, date, today, onDate, lang, n, L }: BodyProps) {
  const { toast, node } = useToast()
  const q = useLiveLoad(() => att.sheet(hub, date), [hub, date], LIVE_SHEET)
  const data = q.data
  const [draft, setDraft] = useState<Map<string, LineValue>>(new Map())
  const [filter, setFilter] = useState<'all' | 'review' | 'late' | 'unnotified' | 'missing'>('all')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState<'save' | 'submit' | 'unlock' | null>(null)
  const [err, setErr] = useState('')
  const [why, setWhy] = useState('')
  // Reset local edits each time a fresh day (or a reopened sheet) is shown
  useEffect(() => { setDraft(new Map()) }, [hub, date, data?.sheet?.id, data?.sheet?.version])

  if (q.error && !data) return <p className="da-error" role="alert">{wfFriendly(q.error)}</p>
  if (!data) return <Loading />
  const locked = data.sheet?.status === 'submitted'
  const editable = !locked && (data.can?.edit ?? false)
  const update = (emp: string, patch: Partial<LineValue>) => {
    if (!editable) return
    const current = draft.get(emp) ?? data.people.find(p => p.employee_id === emp)!.value
    const next = new Map(draft); next.set(emp, { ...current, ...patch }); setDraft(next)
  }
  const valueOf = (p: SheetPerson): LineValue => draft.get(p.employee_id) ?? p.value
  const linesForWrite = (): LineInput[] => data.people.map(p => ({ employee_id: p.employee_id, ...valueOf(p) }))
  const problems = data.people.map(p => ({ p, why: lineProblem(p, valueOf(p), lang) })).filter(x => x.why)
  const matchesFilter = (p: SheetPerson) => {
    const v = valueOf(p)
    if (filter === 'review') return !!lineProblem(p, v, lang) || !!p.self_pending
    if (filter === 'late') return v.final_status === 'late'
    if (filter === 'unnotified') return (v.final_status === 'late' && v.late_informed === false) || (v.final_status === 'absent' && v.unauthorized)
    if (filter === 'missing') return !p.mark
    return true
  }
  const term = search.trim().toLocaleLowerCase()
  const shownPeople = data.people.filter(p => matchesFilter(p) && (!term || [p.name, p.code, p.position].some(v => v?.toLocaleLowerCase().includes(term))))
  // an error is shown once; the next action clears it
  const run = async (kind: 'save' | 'submit' | 'unlock', job: () => Promise<void>) => {
    setBusy(kind); setErr('')
    try { await job() } catch (e) { setErr(wfFriendly(e)) } finally { setBusy(null) }
  }
  const save = () => run('save', async () => { await att.save(hub, date, linesForWrite()); await q.reload(); toast(L('খসড়া সংরক্ষিত', 'Draft saved')) })
  const submit = () => run('submit', async () => { await att.submit(hub, date, linesForWrite()); await q.reload(); toast(L('খাতা জমা — চূড়ান্ত', 'Register submitted — final')) })
  const unlock = () => run('unlock', async () => { await att.unlock(data.sheet!.id, why.trim()); setWhy(''); await q.reload(); toast(L('সংশোধনের জন্য খোলা হয়েছে', 'Opened for correction')) })
  const returnMark = async (p: SheetPerson, reason: string) => {
    if (!p.mark) return
    await att.returnMark(p.mark.id, p.mark.marked_at, reason.trim()); await q.reload()
    toast(L(`${p.name}-এর হাজিরা ফেরত গেছে`, `${p.name}'s attendance was sent back`))
  }
  const confirmSelf = async (p: SheetPerson) => {
    if (!p.line_id) return
    await att.confirmSelf(p.line_id); await q.reload(); toast(L('ম্যানেজারের নিজের হাজিরা চূড়ান্ত', "The manager's own attendance is final"))
  }

  const counts = data.people.reduce((acc, p) => {
    const s = valueOf(p).final_status
    if (s === 'present' || s === 'late' || s === 'half_day') acc.present++
    else if (s === 'absent') acc.absent++
    else if (s === 'leave' || s === 'holiday' || s === 'weekly_off') acc.off++
    else acc.blank++
    return acc
  }, { present: 0, absent: 0, off: 0, blank: 0 })

  return <>
    {node}
    <section className="panel hk02-head">
      <div className="hk02-datebar">
        <label className="hk02-date">
          <span className="visually-hidden">{L('তারিখ', 'Date')}</span>
          <input type="date" value={date} max={today} onChange={e => onDate(e.target.value || today)} aria-label={L('তারিখ বদলান', 'Change date')} />
        </label>
        <strong>{fmtLong(date, lang)}</strong>
        {locked ? <Badge tone="ok">{L('চূড়ান্ত — জমা হয়ে গেছে', 'Final — submitted')}</Badge>
          : data.sheet?.status === 'draft' ? <Badge tone="warn">{L('খসড়া', 'Draft')}</Badge>
          : <Badge tone="neutral">{L('নতুন দিন', 'New day')}</Badge>}
      </div>
      <p className="muted small">{L('হাব:', 'Hub:')} {hubName ?? data.hub.name ?? '—'}
        {locked && data.sheet && <> · {L('জমা দিয়েছেন:', 'Submitted by:')} {data.sheet.mode === 'auto' ? L('সিস্টেম (সময়সীমা শেষে)', 'the system (at the deadline)') : data.sheet.submitted_by_name ?? '—'} · {fmtStamp(data.sheet.submitted_at, lang)}{data.sheet.version > 1 ? ` · ${L('সংস্করণ', 'version')} ${n(data.sheet.version)}` : ''}</>}
        {!locked && data.due && <> · {L('জমার সময়সীমা:', 'Due:')} {fmtStamp(data.due, lang)}</>}</p>
      <TimesLine times={data.times} L={L} n={n} />
      {data.sheet?.unlock_note && !locked && <p className="small hk02-reopened"><Icon name="alert" size={14} /> {L('সংশোধনের জন্য খোলা:', 'Opened for correction:')} {data.sheet.unlock_note}
        {data.window && <> · {L('শেষ হবে', 'until')} {fmtStamp(data.window.expires_at, lang)}</>}</p>}
      <dl className="hk02-counts" aria-label={L('সারাংশ', 'Counts')}>
        <div><dt>{L('মোট কর্মী', 'Staff')}</dt><dd>{n(data.people.length)}</dd></div>
        <div><dt>{L('উপস্থিত', 'Present')}</dt><dd>{n(counts.present)}</dd></div>
        <div><dt>{L('অনুপস্থিত', 'Absent')}</dt><dd>{n(counts.absent)}</dd></div>
        <div><dt>{L('ছুটি', 'Off/leave')}</dt><dd>{n(counts.off)}</dd></div>
        <div><dt>{L('বাকি', 'Blank')}</dt><dd>{n(counts.blank)}</dd></div>
      </dl>
    </section>

    {locked && <section className="panel hk02-locked" role="status">
      <p>{L('এই দিনটি চূড়ান্ত হিসেবে জমা হয়েছে এবং মূল হাজিরা খাতায় উঠেছে।', 'This day is submitted as final and is on the main attendance register.')}
        {' '}<Link to={BOOK_LINK(hub, date)}>{L('মূল খাতায় দেখুন', 'Open in main register')}</Link></p>
      {data.can.unlock ? <div className="hk02-unlock">
        <label className="hk02-row"><span>{L('সংশোধনের জন্য খুলতে কারণ লিখুন', 'Why is it opened for correction?')}</span>
          <input type="text" maxLength={500} value={why} onChange={e => setWhy(e.target.value)} /></label>
        <button type="button" className="hk02-btn" disabled={busy !== null || !why.trim()} onClick={() => void unlock()}>
          <Icon name="key" size={16} />{busy === 'unlock' ? L('খুলছি…', 'Opening…') : L('সংশোধনের জন্য খুলুন', 'Open for correction')}</button>
      </div> : <p className="muted small">{L('সংশোধন লাগলে জোনাল ম্যানেজারকে বলুন খুলে দিতে।', 'To correct it, ask the zonal manager to open it.')}</p>}
    </section>}
    {!locked && !editable && <p className="notice" role="status">
      {L('এই দিন পরিবর্তনের অনুমতি আপনার রোলে নেই বা দিনটি বন্ধ — শুধু দেখা যাবে।', 'Your role may not edit this day, or it is closed — view only.')}
    </p>}

    {data.people.length > 0 && <section className="panel hk02-head">
      <label className="hk02-row"><span>{L('কর্মী খুঁজুন', 'Find staff')}</span>
        <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={L('নাম / আইডি / পদবী', 'Name / ID / designation')} />
      </label>
      <label className="hk02-row"><span>{L('রিপোর্ট ফিল্টার', 'Report filter')}</span>
        <select value={filter} onChange={e => setFilter(e.target.value as typeof filter)}>
          <option value="all">{L('সব কর্মী', 'All staff')}</option>
          <option value="review">{L('যাচাই বাকি', 'Review due')}</option>
          <option value="late">{L('লেট হাজিরা', 'Late arrivals')}</option>
          <option value="unnotified">{L('না জানিয়ে দেরি / অনুপস্থিত', 'Unnotified late / absent')}</option>
          <option value="missing">{L('নিজস্ব রিপোর্ট নেই', 'No self-report')}</option>
        </select>
      </label>
      <p className="muted small" role="status">{n(shownPeople.length)} / {n(data.people.length)} {L('জন দেখানো হচ্ছে। জমা দেওয়ার সময় সব কর্মীর তথ্য যাচাই হবে।', 'shown. Submission still validates every staff record.')}</p>
    </section>}
    <div className="hk02-list">
      {data.people.length === 0 ? <p className="notice" role="status">
        {L('এই হাবে এখনো কোনো সক্রিয় কর্মী নেই।', 'No active staff at this hub yet.')}
      </p> : !shownPeople.length ? <p className="notice" role="status">{L('এই ফিল্টারে কোনো কর্মী নেই।', 'No staff match this filter.')}</p> : shownPeople.map(p => <PersonCard key={p.employee_id} person={p} value={valueOf(p)} times={data.times} today={today} date={date} editable={editable}
        locked={locked} canConfirm={!!data.can.confirm_self}
        onPatch={patch => update(p.employee_id, patch)} onReturn={reason => returnMark(p, reason)} onConfirm={() => confirmSelf(p)} L={L} lang={lang} />)}
    </div>

    {(err || q.error) && <p className="da-error" role="alert">{err || wfFriendly(q.error)}</p>}
    {problems.length > 0 && !locked && editable && <section className="panel hk02-problems" aria-live="polite">
      <h3>{L('জমা দেওয়ার আগে', 'Before submitting')}</h3>
      <ul>{problems.slice(0, 20).map(({ p, why: w }) =>
        <li key={p.employee_id}><b>{p.name}</b>: {w}</li>)}</ul>
      {problems.length > 20 && <p className="muted small">+{n(problems.length - 20)}</p>}
    </section>}

    {!locked && editable && <div className="hk02-actions no-print">
      <button type="button" className="secondary hk02-btn" onClick={() => void save()} disabled={busy !== null}>
        {busy === 'save' ? L('সংরক্ষণ…', 'Saving…') : L('খসড়া সংরক্ষণ', 'Save draft')}
      </button>
      <button type="button" className="hk02-btn hk02-submit" onClick={() => void submit()} disabled={busy !== null || problems.length > 0}>
        <Icon name="check" size={18} />
        {busy === 'submit' ? L('জমা…', 'Submitting…') : L('জমা দিন — চূড়ান্ত', 'Submit — final')}
      </button>
    </div>}
  </>
}

function PersonCard({ person, value, times, today, date, editable, locked, canConfirm, onPatch, onReturn, onConfirm, L, lang }: {
  person: SheetPerson; value: LineValue; times?: HubTimes; today: string; date: string; editable: boolean; locked: boolean; canConfirm: boolean
  onPatch: (p: Partial<LineValue>) => void; onReturn: (reason: string) => Promise<void>; onConfirm: () => Promise<void>
  L: LFn; lang: Lng
}) {
  const [returning, setReturning] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const problem = lineProblem(person, value, lang)
  const mark = person.mark
  const needsManagerOk = mark && value.manager_ok === null
  // the person's own attendance can be sent back until it is on the register
  const mayReturn = editable && !!mark && mark.status === 'waiting' && !person.record_status
  const act = async (job: () => Promise<void>) => { setBusy(true); setErr('')
    try { await job() } catch (e) { setErr(wfFriendly(e)) } finally { setBusy(false) } }

  return <article className={`panel hk02-card st-${value.final_status ?? 'blank'}`}>
    <header className="hk02-who">
      <div>
        <h3>{person.name} {person.code && <span className="muted small">· {person.code}</span>}</h3>
        {person.position && <p className="muted small">{person.position}</p>}
      </div>
      {mark && <Badge tone={mark.status === 'rejected' ? 'bad' : mark.kind === 'present' ? 'ok' : 'bad'}>
        {mark.status === 'rejected' ? L('ফেরত দেওয়া হয়েছে', 'Sent back')
          : mark.kind === 'present' ? L('কর্মী: উপস্থিত বলেছেন', 'Staff: said present') : L('কর্মী: অনুপস্থিত বলেছেন', 'Staff: said absent')}
      </Badge>}
      {person.self_pending && <Badge tone="warn">{L('জোনাল ম্যানেজার চূড়ান্ত করবেন', 'The zonal manager makes it final')}</Badge>}
    </header>
    {mark?.note && <p className="muted small">“{mark.note}”</p>}

    {needsManagerOk && editable && <div className="hk02-approve" role="group" aria-label={L('কর্মীর দেওয়া হাজিরা ঠিক?', "Staff's mark correct?")}>
      <strong>{L('কর্মীর দেওয়া হাজিরা ঠিক?', "Is the staff's mark correct?")}</strong>
      <button type="button" className={`hk02-pill tone-ok${value.manager_ok === true ? ' on' : ''}`}
        onClick={() => onPatch({ manager_ok: true })}>{L('হ্যাঁ', 'Yes')}</button>
      <button type="button" className={`hk02-pill tone-bad${value.manager_ok === false ? ' on' : ''}`}
        onClick={() => onPatch({ manager_ok: false })}>{L('না', 'No')}</button>
      {mayReturn && <button type="button" className="hk02-pill" aria-expanded={returning} onClick={() => setReturning(v => !v)}>
        <Icon name="back" size={14} /> {L('ফেরত দিন', 'Send back')}</button>}
    </div>}
    {!needsManagerOk && mayReturn && editable && <div className="hk02-approve">
      <button type="button" className="hk02-pill" aria-expanded={returning} onClick={() => setReturning(v => !v)}>
        <Icon name="back" size={14} /> {L('ফেরত দিন', 'Send back')}</button>
    </div>}
    {returning && mayReturn && <div className="hk02-return">
      <label className="hk02-row"><span>{L('কেন ফেরত দিচ্ছেন? (কর্মী এটা দেখবেন)', 'Why is it sent back? (the staff member sees this)')}</span>
        <input type="text" maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
      <button type="button" className="hk02-btn" disabled={busy || !reason.trim()}
        onClick={() => void act(async () => { await onReturn(reason); setReturning(false); setReason('') })}>
        {busy ? L('পাঠাচ্ছি…', 'Sending…') : L('ফেরত পাঠান', 'Send back')}</button>
    </div>}
    {err && <p className="da-error" role="alert">{err}</p>}

    <h4>{L('বাস্তব উপস্থিতি', 'Actual presence')}</h4>
    <ArrivalNote person={person} value={value} times={times} lang={lang} L={L} />
    <StatusPicker person={person} value={value} editable={editable} today={today} onPatch={onPatch} L={L} />
    <SteadfastQuestions person={person} value={value} today={today} workDate={date} edit={editable} onChange={onPatch} withUnauthorized={false} />
    <details className="hk02-row" open={value.note ? true : undefined}>
      <summary>{L('মন্তব্য (ঐচ্ছিক)', 'Note (optional)')}</summary>
      <label className="hk02-row"><span className="visually-hidden">{L('মন্তব্য', 'Note')}</span>
        <input type="text" maxLength={500} value={value.note ?? ''} disabled={!editable}
          onChange={e => onPatch({ note: e.target.value || null })} />
      </label>
    </details>

    {person.explanations.length > 0 && <ul className="hk02-explain small">
      {person.explanations.map(x => <li key={x.id}>
        <b>{x.reason === 'not_ok' ? L('দেওয়া হাজিরা ঠিক নেই', 'Given attendance not right') : x.reason === 'late' ? L('দেরিতে আসা', 'Came late') : L('না জানিয়ে অনুপস্থিত', 'Absent without telling')}:</b>{' '}
        {x.reply ? `“${x.reply}”` : L('কর্মীর উত্তরের অপেক্ষায়', "waiting for the staff member's answer")}</li>)}
    </ul>}

    {locked && person.self_pending && canConfirm && <button type="button" className="hk02-btn" disabled={busy}
      onClick={() => void act(onConfirm)}><Icon name="check" size={16} />{L('নিজের হাজিরা চূড়ান্ত করুন', "Make the manager's own attendance final")}</button>}
    {problem && editable && <p className="hk02-warn" role="status">
      <Icon name="alert" size={14} /> {problem}
    </p>}
  </article>
}

/** The hub's attendance time, said in one line (set by the zonal manager; none = nothing is marked late automatically). */
function TimesLine({ times, L, n }: { times?: HubTimes; L: LFn; n: (v: number | string) => string }) {
  if (!times) return null
  return <p className="small hk02-times"><Icon name="clock" size={14} /> {times.set
    ? L(`হাজিরার সময় ${clockShort(times.start, 'bn')} · অতিরিক্ত ${n(times.grace)} মিনিট · দেরির সীমা ${clockShort(times.limit, 'bn')} (বাংলাদেশ সময়)`,
        `Attendance time ${clockShort(times.start, 'en')} · ${times.grace} extra minutes · late after ${clockShort(times.limit, 'en')} (Bangladesh time)`)
    : L('হাজিরার সময় সেট করা নেই — জোনাল ম্যানেজার সেট করলে অনলাইন হাজিরা অনুযায়ী দেরি অটো ধরা হবে।', 'No attendance time is set — once the zonal manager sets it, late is marked automatically from the online attendance.')}
</p>
}

// ------------------------------------------------------------------ older days
function OldView({ hub, today, onDay, onMonth, lang, L }: {
  hub: string; today: string; onDay: (d: string) => void; onMonth: (m: string) => void; lang: Lng; L: LFn
}) {
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, -i))
  return <>
    <section className="panel hk02-head">
      <h3>{L('গত ১৪ দিন', 'The last 14 days')}</h3>
      <p className="muted small">{L('একটি দিন বেছে সেদিনের খাতা খুলুন। জমা হওয়া দিন শুধু দেখা যায়; সংশোধন লাগলে জোনাল ম্যানেজার খুলে দেবেন।', 'Pick a day to open its register. A submitted day is view only; the zonal manager opens it for correction.')}</p>
      <ul className="hk02-olddays">
        {days.map(d => <li key={d}><button type="button" className="hk02-pill" onClick={() => onDay(d)}>
          {fmtDay(d, lang)} <small className="muted">{fmtWeekday(d, lang)}</small></button></li>)}
      </ul>
    </section>
    <section className="panel hk02-head">
      <h3>{L('আরও পুরোনো', 'Older than that')}</h3>
      <label className="hk02-row"><span>{L('মাস বেছে মাসিক খাতা দেখুন', 'Pick a month for the monthly register')}</span>
        <input type="month" max={today.slice(0, 7)} onChange={e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) onMonth(`${e.target.value}-01`) }} /></label>
      <p><Link className="reg-open" to={BOOK_LINK(hub)}>{L('বছর → মাস → তারিখ অনুযায়ী সব পুরোনো খাতা (আর্কাইভ)', 'The whole archive: year → month → date')}</Link></p>
    </section>
  </>
}
