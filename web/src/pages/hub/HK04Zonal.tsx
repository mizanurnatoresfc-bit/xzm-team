// HK-04 — the zonal manager's part: every hub at a glance (a list, not a selector), the report time of each hub, opening a closed day with a reason,
// and the duty list (who is on the register). All times are Bangladesh time. The database decides who may do what; the page only shows or hides buttons.
import { useEffect, useState } from 'react'
import { Icon } from '../../components/Icon'
import { hk04, LIVE, type Overview, type OverviewHub, type StaffList } from '../../lib/hk04'
import { DAY_META, KPIS, reportTimeProblem } from '../../lib/hk04Rules'
import { useLiveLoad, wfFriendly } from '../../lib/workforce'
import { Badge, useToast } from '../accounts/ui'
import { Loading, fmtLong, fmtStamp } from '../workforce/shared'
import type { Fmt, LFn, Lng } from './HK04Rider'

/** Every hub the person may see, one card each: the day's six numbers, its state, its report time. A tap on the name shows that hub's day. */
export function HubsView({ date, today, onDate, onOpenHub, lang, n, L }: {
  date: string; today: string; onDate: (d: string) => void; onOpenHub: (hub: string) => void; lang: Lng; n: Fmt; L: LFn
}) {
  const q = useLiveLoad<Overview>(() => hk04.overview(date), [date], LIVE)
  const { toast, node } = useToast()
  const o = q.data
  return <>
    {node}
    <section className="panel hk4-head">
      <div className="hk4-datebar">
        <label className="hk4-date"><span className="visually-hidden">{L('তারিখ', 'Date')}</span>
          <input type="date" value={date} max={today} onChange={e => onDate(e.target.value || today)} aria-label={L('তারিখ বদলান', 'Change date')} /></label>
        <strong>{fmtLong(date, lang)}</strong>
      </div>
      <p className="muted small">{L('আপনার দেখার মতো সব হাবের পিকআপ ও ফেরতের রিপোর্ট। হাবের নামে চাপ দিলে সেই হাবের দিনের খাতা খুলবে।', 'The pickup and return report of every hub you may see. Tap a hub name to open that hub\'s day.')}</p>
    </section>
    {q.error && !o ? <p className="da-error" role="alert">{wfFriendly(q.error)}</p> : !o ? <Loading />
      : o.hubs.length === 0 ? <p className="notice" role="status">{L('দেখার মতো কোনো হাব নেই।', 'There is no hub you can see.')}</p>
      : <div className="hk4-hubs">{o.hubs.map(h => <HubCard key={h.hub_id} h={h} date={date} lang={lang} n={n} L={L} onOpen={() => onOpenHub(h.hub_id)} onDone={() => q.reload()} toast={toast} />)}</div>}
  </>
}

function HubCard({ h, date, lang, n, L, onOpen, onDone, toast }: {
  h: OverviewHub; date: string; lang: Lng; n: Fmt; L: LFn; onOpen: () => void; onDone: () => Promise<void>; toast: (s: string) => void
}) {
  const [time, setTime] = useState(h.time.time ?? '')
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  const [why, setWhy] = useState(''); const [hours, setHours] = useState(12)
  useEffect(() => { setTime(h.time.time ?? '') }, [h.time.time])
  const meta = DAY_META[h.state]
  const bad = reportTimeProblem(time)
  const run = async (job: () => Promise<void>) => { setBusy(true); setErr(''); try { await job() } catch (e) { setErr(wfFriendly(e)) } finally { setBusy(false) } }
  const saveTime = () => run(async () => {
    const r = await hk04.timeSave(h.hub_id, time.trim()); await onDone()
    toast(r.time ? L(`রিপোর্টের সময় ${r.time} — ${r.effective_from} থেকে কার্যকর`, `Report time ${r.time} — from ${r.effective_from}`) : L('রিপোর্টের সময় সরানো হয়েছে — নিজে থেকে বন্ধ হবে না', 'Report time removed — no automatic close'))
  })
  const reopen = () => run(async () => { await hk04.reopen(h.hub_id, date, why.trim(), hours); setWhy(''); await onDone(); toast(L('সংশোধনের জন্য খোলা হয়েছে', 'Opened for correction')) })
  return <article className="panel hk4-hub">
    <header className="hk4-who">
      <h3><button type="button" className="hk4-link" onClick={onOpen}>{h.name}</button></h3>
      <Badge tone={meta.tone}>{L(meta.bn, meta.en)}</Badge>
    </header>
    <dl className="hk4-mini">{KPIS.map(k => <div key={k.key}><dd>{n(h.counts[k.key])}</dd><dt>{L(k.bn, k.en)}</dt></div>)}</dl>
    <p className="small hk4-clock"><Icon name="clock" size={14} /> {h.day.closed ? L('খাতা বন্ধ', 'Closed') + (h.day.closed_at ? ` · ${fmtStamp(h.day.closed_at, lang)}` : '')
      : h.day.reopened ? L('সংশোধনের জন্য খোলা', 'Opened for correction') : h.time.set ? L(`রিপোর্টের সময় ${h.time.time}`, `Report time ${h.time.time}`) : L('রিপোর্টের সময় ঠিক নেই', 'No report time')}</p>

    {h.can_set_time && <div className="hk4-timebox">
      <label className="hk4-note"><span>{L('রিপোর্টের সময় (বাংলাদেশ সময়) — খালি = নিজে থেকে বন্ধ হবে না', 'Report time (Bangladesh time) — empty = no automatic close')}</span>
        <input type="time" value={time} min="06:00" max="23:59" onChange={e => setTime(e.target.value)} /></label>
      {bad && <p className="hk4-warn" role="status"><Icon name="alert" size={14} /> {L(bad.bn, bad.en)}</p>}
      <button type="button" className="hk4-btn" disabled={busy || !!bad || time === (h.time.time ?? '')} onClick={() => void saveTime()}><Icon name="save" size={16} />{L('সময় সংরক্ষণ', 'Save the time')}</button>
    </div>}
    {h.day.closed && h.can_reopen && <div className="hk4-reopen">
      <label className="hk4-note"><span>{L('খুলতে কারণ লিখুন', 'Why is it opened?')}</span><input type="text" maxLength={500} value={why} onChange={e => setWhy(e.target.value)} /></label>
      <label className="hk4-note"><span>{L('কত ঘণ্টা', 'For how long')}</span>
        <select value={hours} onChange={e => setHours(Number(e.target.value))}>{[3, 6, 12, 24, 48].map(x => <option key={x} value={x}>{x} {L('ঘণ্টা', 'hours')}</option>)}</select></label>
      <button type="button" className="hk4-btn" disabled={busy || why.trim().length < 3} onClick={() => void reopen()}><Icon name="key" size={16} />{L('কারণসহ খুলুন', 'Open with the reason')}</button>
    </div>}
    {err && <p className="da-error" role="alert">{err}</p>}
  </article>
}

/** Who is on the register of this hub: add (primary or backup) and remove. Everyone listed appears on the day by himself. */
export function DutyView({ hub, lang, L }: { hub: string; lang: Lng; L: LFn }) {
  const q = useLiveLoad<StaffList>(() => hk04.staff(hub), [hub], LIVE)
  const { toast, node } = useToast()
  const [emp, setEmp] = useState(''); const [backup, setBackup] = useState(false)
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  const d = q.data
  if (q.error && !d) return <p className="da-error" role="alert">{wfFriendly(q.error)}</p>
  if (!d) return <Loading />
  const run = async (job: () => Promise<void>) => { setBusy(true); setErr(''); try { await job() } catch (e) { setErr(wfFriendly(e)) } finally { setBusy(false) } }
  return <>
    {node}
    <section className="panel hk4-head">
      <h3>{L('এই খাতার দায়িত্বপ্রাপ্ত রাইডার', 'Riders on this register')}</h3>
      <p className="muted small">{L('যাদের নাম এখানে আছে তারা প্রতিদিন নিজে থেকে খাতায় আসবে। ব্যাকআপ রাইডারও অন্যদের মতোই গোনা হয়।', 'Everyone listed appears on the day by himself. A backup rider is counted like the others.')}</p>
      {d.assigned.length === 0 ? <p className="muted">{L('কাউকে দায়িত্ব দেওয়া হয়নি।', 'Nobody is assigned.')}</p>
        : <ul className="hk4-duty">{d.assigned.map(r => <li key={r.id}>
          <span><b>{r.name}</b>{r.code ? <span className="muted small"> · {r.code}</span> : null}{r.position ? <span className="muted small"> · {r.position}</span> : null}
            {r.is_backup ? <> <Badge tone="info">{L('ব্যাকআপ', 'Backup')}</Badge></> : null}
            <small className="muted"> · {fmtStamp(r.assigned_at, lang)}</small></span>
          {d.can_edit && <button type="button" className="hk4-btn" disabled={busy} onClick={() => void run(async () => { await hk04.dutyRetire(r.id); await q.reload(); toast(L('দায়িত্ব সরানো হয়েছে', 'Duty removed')) })}>
            <Icon name="trash" size={14} />{L('সরান', 'Remove')}</button>}</li>)}</ul>}
    </section>
    {d.can_edit ? <section className="panel hk4-head">
      <h3>{L('দায়িত্ব দিন', 'Assign a rider')}</h3>
      {d.candidates.length === 0 ? <p className="muted">{L('এই হাবে আর কোনো সক্রিয় কর্মী বাকি নেই।', 'No other active staff left at this hub.')}</p>
        : <form className="hk4-assign" onSubmit={ev => { ev.preventDefault(); if (!emp) return
            void run(async () => { await hk04.dutyAssign(hub, emp, backup); setEmp(''); setBackup(false); await q.reload(); toast(L('দায়িত্ব দেওয়া হয়েছে', 'Assigned')) }) }}>
          <label className="hk4-note"><span>{L('কর্মী', 'Staff member')}</span>
            <select value={emp} onChange={e => setEmp(e.target.value)}><option value="">{L('— বাছুন —', '— choose —')}</option>
              {d.candidates.map(c => <option key={c.employee_id} value={c.employee_id}>{c.name}{c.code ? ` · ${c.code}` : ''}</option>)}</select></label>
          <label className="hk4-check"><input type="checkbox" checked={backup} onChange={e => setBackup(e.target.checked)} /> {L('ব্যাকআপ হিসেবে', 'As backup')}</label>
          <button type="submit" className="hk4-btn ok" disabled={busy || !emp}><Icon name="plus" size={16} />{L('যোগ করুন', 'Add')}</button>
        </form>}
      {err && <p className="da-error" role="alert">{err}</p>}
    </section> : <p className="muted small">{L('দায়িত্ব বদলাতে ম্যানেজার বা জোনাল ম্যানেজারের অনুমতি লাগে।', 'Changing duties needs the hub or zonal manager.')}</p>}
  </>
}
