// HK-02 — হাজিরা খাতা (writing page). Mobile-first manager page for one hub, one date.
// Uses the EXISTING att_* RPCs shipped in migration 20261122000800_att_final_sheet.sql — no new backend.
// Owner's rules (2026-11-29):
//   - All assigned staff of the hub auto-appear (att_sheet_people already does this).
//   - Manager can: approve the staff's own mark, write themselves, correct, and (via unlock) return.
//   - "ম্যানেজার জমা দিলেই মূল হাজিরা খাতায় তথ্য উঠবে — আলাদা Final Submit থাকবে না" — the single
//     SUBMIT button here already sets att_day_sheets.status='submitted', which the HK-01 archive shows
//     as "চূড়ান্ত" (final). There is no second-stage submit.
//   - "বাইরের কোম্পানিতে ছুটির আবেদন করার তারিখ" is the existing att_day_lines.absence_app_date column;
//     this page exposes it as a plain date input for an absent line. No new Leave system is introduced.
// HK-01 (/app/registers) stays untouched; it reads the same att_day_sheets/att_day_lines as its source.
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AppShell } from '../../components/AppShell'
import { Icon } from '../../components/Icon'
import { useAuth } from '../../auth/AuthProvider'
import { usePrefs } from '../../lib/prefs'
import { todayDhaka } from '../../lib/dailyAccounts'
import { att, FINAL_OPTIONS, lineProblem, type DaySheet, type LineInput, type LineValue, type SheetPerson, type FinalStatus } from '../../lib/attSheet'
import { useLiveLoad, wfFriendly } from '../../lib/workforce'
import { resolveWorkHub, useWorkHub } from '../../lib/workHub'
import { Badge, useToast } from '../accounts/ui'
import { Loading, useHubList, fmtDay, fmtLong } from '../workforce/shared'
import '../registers/registers.css'
import './hub-registers.css'

const BOOK_LINK = (hub: string, date?: string) =>
  date ? `/app/registers?book=attendance&hub=${hub}&d=${date}` : `/app/registers?book=attendance&hub=${hub}`

/** /app/hub-registers/attendance?date=YYYY-MM-DD — the manager's one-page attendance writing.
 *  Mobile-first by default; all tap targets ≥ 44px. */
export function HK02Attendance() {
  const { L, lang, n } = usePrefs()
  const { session, can } = useAuth()
  const [sp, setSp] = useSearchParams()
  const hubsQ = useHubList()
  const saved = useWorkHub(session?.user.id ?? '')
  const list = hubsQ.data?.hubs ?? []
  const hub = resolveWorkHub(list, saved, null)
  const today = todayDhaka()
  const askedDate = sp.get('date') ?? ''
  const date = /^\d{4}-\d{2}-\d{2}$/.test(askedDate) && askedDate <= today ? askedDate : today
  const mayView = can('hr.attendance.view')

  return <AppShell title={L('হাজিরা খাতা লেখা', 'Write attendance register')} subtitle={hub?.name}>
    <p className="reg-write-note muted small">
      <Icon name="table" size={15} />
      {L('ম্যানেজার জমা দিলেই দিন চূড়ান্ত — আলাদা Final Submit নেই। সব পুরোনো খাতা দেখতে ',
         'Once the manager submits, the day is final — there is no separate Final Submit. For the archive of past days, ')}
      <Link to={hub ? BOOK_LINK(hub.id) : '/app/registers'}>{L('মূল খাতা (আর্কাইভ)', 'open the main register archive')}</Link>.
    </p>
    {!mayView ? <p className="notice" role="status">{L('এই পাতা দেখার অনুমতি আপনার নেই।', 'You may not open this page.')}</p>
      : hubsQ.error ? <p className="da-error" role="alert">{wfFriendly(hubsQ.error)}</p>
      : !hubsQ.data ? <Loading />
      : !hub ? <p className="notice" role="status">{list.length
          ? L('হেডার থেকে কাজের হাব বেছে নিন।', 'Choose a working hub in the header.')
          : L('আপনার দেখার মতো কোনো হাব নেই।', 'There is no hub you can see.')}</p>
      : <Body key={`${hub.id}:${date}`} hub={hub.id} hubName={hub.name} date={date} today={today}
          onDate={d => { const next = new URLSearchParams(sp); if (d === today) next.delete('date'); else next.set('date', d); setSp(next, { replace: true }) }}
          lang={lang} n={n} L={L} />}
  </AppShell>
}

type Lng = 'bn' | 'en'
type Body = {
  hub: string; hubName: string | null; date: string; today: string; onDate: (d: string) => void
  lang: Lng; n: (v: number) => string; L: (bn: string, en: string) => string
}

function Body({ hub, hubName, date, today, onDate, lang, n, L }: Body) {
  const { toast, node } = useToast()
  const q = useLiveLoad(() => att.sheet(hub, date), [hub, date])
  const data = q.data
  const [draft, setDraft] = useState<Map<string, LineValue>>(new Map())
  const [busy, setBusy] = useState<'save' | 'submit' | null>(null)
  const [err, setErr] = useState('')
  // Reset local draft each time the sheet reloads for a fresh day
  useEffect(() => { setDraft(new Map()) }, [hub, date, data?.sheet?.id])

  if (q.error) return <p className="da-error" role="alert">{wfFriendly(q.error)}</p>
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

  async function save() { setBusy('save'); setErr('')
    try { await att.save(hub, date, linesForWrite()); await q.reload(); toast(L('খসড়া সংরক্ষিত', 'Draft saved')) }
    catch (e) { setErr(wfFriendly(e)) } finally { setBusy(null) } }
  async function submit() { setBusy('submit'); setErr('')
    try { await att.submit(hub, date, linesForWrite()); await q.reload()
          toast(L('খাতা জমা — চূড়ান্ত', 'Register submitted — final')) }
    catch (e) { setErr(wfFriendly(e)) } finally { setBusy(null) } }

  const counts = data.people.reduce((acc, p) => {
    const v = valueOf(p); const s = v.final_status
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
      <p className="muted small">{L('হাব:', 'Hub:')} {hubName ?? data.hub.name ?? '—'}</p>
      <dl className="hk02-counts" aria-label={L('সারাংশ', 'Counts')}>
        <div><dt>{L('মোট কর্মী', 'Staff')}</dt><dd>{n(data.people.length)}</dd></div>
        <div><dt>{L('উপস্থিত', 'Present')}</dt><dd>{n(counts.present)}</dd></div>
        <div><dt>{L('অনুপস্থিত', 'Absent')}</dt><dd>{n(counts.absent)}</dd></div>
        <div><dt>{L('ছুটি', 'Off/leave')}</dt><dd>{n(counts.off)}</dd></div>
        <div><dt>{L('বাকি', 'Blank')}</dt><dd>{n(counts.blank)}</dd></div>
      </dl>
    </section>

    {locked && <p className="notice" role="status">
      {L('এই দিনটি চূড়ান্ত হিসেবে জমা হয়েছে। সংশোধনের জন্য জোনাল ম্যানেজারকে বলুন "আনলক" করতে।',
         'This day is submitted as final. Ask the zonal manager to unlock it for corrections.')}
      {' '}<Link to={BOOK_LINK(hub, date)}>{L('মূল খাতায় দেখুন', 'Open in main register')}</Link>
    </p>}
    {!locked && !editable && <p className="notice" role="status">
      {L('এই দিন পরিবর্তনের অনুমতি আপনার রোলে নেই — শুধু দেখা যাবে।', 'Your role may not edit this day — view only.')}
    </p>}

    <div className="hk02-list">
      {data.people.length === 0 ? <p className="notice" role="status">
        {L('এই হাবে এখনো কোনো সক্রিয় কর্মী নেই।', 'No active staff at this hub yet.')}
      </p> : data.people.map(p => <PersonCard key={p.employee_id} person={p} value={valueOf(p)}
        editable={editable} onPatch={patch => update(p.employee_id, patch)} L={L} lang={lang} />)}
    </div>

    {err && <p className="da-error" role="alert">{err}</p>}
    {problems.length > 0 && !locked && <section className="panel hk02-problems" aria-live="polite">
      <h3>{L('জমা দেওয়ার আগে', 'Before submitting')}</h3>
      <ul>{problems.slice(0, 20).map(({ p, why }) =>
        <li key={p.employee_id}><b>{p.name}</b>: {why}</li>)}</ul>
      {problems.length > 20 && <p className="muted small">+{n(problems.length - 20)}</p>}
    </section>}

    {!locked && editable && <div className="hk02-actions no-print">
      <button type="button" className="secondary hk02-btn" onClick={save} disabled={busy !== null}>
        {busy === 'save' ? L('সংরক্ষণ…', 'Saving…') : L('খসড়া সংরক্ষণ', 'Save draft')}
      </button>
      <button type="button" className="hk02-btn hk02-submit" onClick={submit} disabled={busy !== null || problems.length > 0}>
        <Icon name="check" size={18} />
        {busy === 'submit' ? L('জমা…', 'Submitting…') : L('জমা দিন — চূড়ান্ত', 'Submit — final')}
      </button>
    </div>}
  </>
}

function PersonCard({ person, value, editable, onPatch, L, lang }: {
  person: SheetPerson; value: LineValue; editable: boolean; onPatch: (p: Partial<LineValue>) => void
  L: (bn: string, en: string) => string; lang: Lng
}) {
  const problem = lineProblem(person, value, lang)
  const needsManagerOk = person.mark && value.manager_ok === null
  return <article className={`panel hk02-card st-${value.final_status ?? 'blank'}`}>
    <header className="hk02-who">
      <div>
        <h3>{person.name} {person.code && <span className="muted small">· {person.code}</span>}</h3>
        {person.position && <p className="muted small">{person.position}</p>}
      </div>
      {person.mark && <Badge tone={person.mark.kind === 'present' ? 'ok' : 'bad'}>
        {person.mark.kind === 'present' ? L('কর্মী: উপস্থিত বলেছেন', 'Staff: said present') : L('কর্মী: অনুপস্থিত বলেছেন', 'Staff: said absent')}
      </Badge>}
    </header>

    {needsManagerOk && editable && <div className="hk02-approve" role="group" aria-label={L('কর্মীর দেওয়া হাজিরা ঠিক?', "Staff's mark correct?")}>
      <strong>{L('কর্মীর দেওয়া হাজিরা ঠিক?', "Is the staff's mark correct?")}</strong>
      <button type="button" className={`hk02-pill tone-ok${value.manager_ok === true ? ' on' : ''}`}
        onClick={() => onPatch({ manager_ok: true })}>{L('হ্যাঁ', 'Yes')}</button>
      <button type="button" className={`hk02-pill tone-bad${value.manager_ok === false ? ' on' : ''}`}
        onClick={() => onPatch({ manager_ok: false })}>{L('না', 'No')}</button>
    </div>}

    <fieldset className="hk02-status" disabled={!editable}>
      <legend className="visually-hidden">{L('হাজিরা', 'Status')}</legend>
      {FINAL_OPTIONS.map(o => <button key={o.key} type="button"
        className={`hk02-pill tone-${toneOf(o.key)}${value.final_status === o.key ? ' on' : ''}`}
        onClick={() => onPatch(resetFor(o.key, value))}>{L(o.bn, o.en)}</button>)}
    </fieldset>

    {value.final_status === 'late' && <label className="hk02-row">
      <span>{L('আসার সময়', 'Arrival time')}</span>
      <input type="time" value={value.late_time ?? ''} disabled={!editable}
        onChange={e => onPatch({ late_time: e.target.value || null })} />
    </label>}

    {value.final_status === 'absent' && <>
      <label className="hk02-row"><span>{L('বাইরের কোম্পানিতে আবেদনের তারিখ', 'Application date (outside company)')}</span>
        <input type="date" value={value.absence_app_date ?? ''} disabled={!editable || value.unauthorized}
          onChange={e => onPatch({ absence_app_date: e.target.value || null })} />
      </label>
      <label className="hk02-row"><span>{L('রেফারেন্স (ঐচ্ছিক)', 'Reference (optional)')}</span>
        <input type="text" maxLength={60} value={value.absence_app_ref ?? ''} disabled={!editable || value.unauthorized}
          onChange={e => onPatch({ absence_app_ref: e.target.value || null })} />
      </label>
      <label className="hk02-row hk02-check"><input type="checkbox" disabled={!editable}
        checked={value.unauthorized}
        onChange={e => onPatch({ unauthorized: e.target.checked, absence_app_date: e.target.checked ? null : value.absence_app_date, absence_app_ref: e.target.checked ? null : value.absence_app_ref })} />
        <span>{L('না জানিয়ে অনুপস্থিত', 'Absent without telling')}</span>
      </label>
    </>}

    {(value.final_status === 'present' || value.final_status === 'late' || value.final_status === 'half_day') && <>
      <label className="hk02-row hk02-check"><input type="checkbox" disabled={!editable}
        checked={value.online_marked === true}
        onChange={e => onPatch({ online_marked: e.target.checked ? true : false, online_reason: e.target.checked ? null : value.online_reason })} />
        <span>{L('অনলাইনে হাজিরা দিয়েছেন', 'Marked attendance online')}</span>
      </label>
      {value.online_marked === false && <label className="hk02-row"><span>{L('অনলাইনে না দেওয়ার কারণ', 'Why no online mark')}</span>
        <input type="text" maxLength={500} value={value.online_reason ?? ''} disabled={!editable}
          onChange={e => onPatch({ online_reason: e.target.value || null })} /></label>}
    </>}

    <label className="hk02-row"><span>{L('মন্তব্য (ঐচ্ছিক)', 'Note (optional)')}</span>
      <input type="text" maxLength={500} value={value.note ?? ''} disabled={!editable}
        onChange={e => onPatch({ note: e.target.value || null })} />
    </label>

    {problem && editable && <p className="hk02-warn" role="status">
      <Icon name="alert" size={14} /> {problem}
    </p>}
  </article>
}

function toneOf(s: FinalStatus): string {
  return s === 'present' ? 'ok' : s === 'late' ? 'warn' : s === 'half_day' ? 'warn'
    : s === 'absent' ? 'bad' : s === 'leave' ? 'info' : 'neutral'
}

/** When a status changes, clear fields that no longer apply so lineProblem reflects the new choice. */
function resetFor(s: FinalStatus, v: LineValue): Partial<LineValue> {
  const base: Partial<LineValue> = { final_status: s }
  if (s !== 'late') base.late_time = null
  if (s !== 'absent') { base.absence_app_date = null; base.absence_app_ref = null; base.unauthorized = false }
  if (s !== 'present' && s !== 'late' && s !== 'half_day') { base.online_marked = null; base.online_reason = null }
  return base
}
