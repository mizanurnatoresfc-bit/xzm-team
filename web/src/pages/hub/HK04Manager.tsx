// HK-04 — the manager's day: the smart dashboard (six numbers, each opens the names behind it), then one card per person of the register.
// The manager approves, corrects, sends back with a reason, or writes the book for a rider who sent nothing. Approving — or writing and saving —
// is what puts the numbers on the main register: there is NO separate "Final Submit". The database re-checks every action.
import { useEffect, useState } from 'react'
import { Icon } from '../../components/Icon'
import { hk04, LIVE, type HistoryLine, type ManagerDay, type Person } from '../../lib/hk04'
import { DAY_META, FIELDS, FIELD_LABEL, KPIS, boxesOf, numbersOf, problemOf, type Boxes, type KpiKey } from '../../lib/hk04Rules'
import { useLiveLoad, wfFriendly } from '../../lib/workforce'
import { Badge, useToast } from '../accounts/ui'
import { Loading, fmtLong, fmtStamp } from '../workforce/shared'
import { ClockLine, EntryBadge, NumberBoxes, type Fmt, type LFn, type Lng } from './HK04Rider'

export function ManagerDay({ hub, date, today, onDate, lang, n, L, onChanged }: {
  hub: string; date: string; today: string; onDate: (d: string) => void; lang: Lng; n: Fmt; L: LFn; onChanged?: () => void
}) {
  const q = useLiveLoad<ManagerDay>(() => hk04.day(hub, date), [hub, date], LIVE)
  const { toast, node } = useToast()
  const d = q.data
  const [open, setOpen] = useState<KpiKey | null>(null)
  useEffect(() => { setOpen(null) }, [hub, date])
  if (q.error && !d) return <p className="da-error" role="alert">{wfFriendly(q.error)}</p>
  if (!d) return <Loading />
  const meta = DAY_META[d.state]
  const reload = async () => { await q.reload(); onChanged?.() }
  const acting = d.can.review && d.writable

  return <>
    {node}
    <section className="panel hk4-head">
      <div className="hk4-datebar">
        <label className="hk4-date"><span className="visually-hidden">{L('তারিখ', 'Date')}</span>
          <input type="date" value={date} max={today} onChange={e => onDate(e.target.value || today)} aria-label={L('তারিখ বদলান', 'Change date')} /></label>
        <strong>{fmtLong(date, lang)}</strong>
        <Badge tone={meta.tone}>{L(meta.bn, meta.en)}</Badge>
      </div>
      <ClockLine day={d.day} lang={lang} L={L} />
      <p className="muted small">{L('অনুমোদিত বা ম্যানেজারের লেখা এন্ট্রিই মূল খাতায় ওঠে — আলাদা Final Submit নেই।', 'Only approved or manager-written entries reach the main register — there is no separate Final Submit.')}</p>
    </section>

    <section className="hk4-kpis" aria-label={L('আজকের হিসাব', 'The day in numbers')}>
      {KPIS.map(k => <button key={k.key} type="button" className={`hk4-kpi k-${k.key}${open === k.key ? ' on' : ''}`} aria-pressed={open === k.key}
        onClick={() => setOpen(o => o === k.key ? null : k.key)}>
        <b>{n(d.counts[k.key])}</b><span>{L(k.bn, k.en)}</span></button>)}
    </section>
    {open && <section className="panel hk4-names" aria-live="polite">
      <h3>{L(KPIS.find(k => k.key === open)!.bn, KPIS.find(k => k.key === open)!.en)} · {n(d.counts[open])}</h3>
      {d.names[open].length === 0 ? <p className="muted">{L('কেউ নেই', 'Nobody')}</p>
        : <ul className="hk4-namelist">{d.names[open].map(x => <li key={x.employee_id}>{x.name}</li>)}</ul>}
    </section>}
    <p className="muted small hk4-subline">
      {L(`অনুমোদনের অপেক্ষায় ${n(d.counts.waiting)} · ছুটিতে ${n(d.counts.on_leave)}`, `Waiting for approval ${d.counts.waiting} · on leave ${d.counts.on_leave}`)}</p>

    {d.day.closed && <Closed hub={hub} date={date} d={d} lang={lang} L={L} onDone={reload} toast={toast} />}

    <section className="panel hk4-totals" aria-label={L('মূল খাতার মোট', 'Main register totals')}>
      <h3>{L('এই দিনের মূল খাতার মোট (অনুমোদিত)', "This day's main-register totals (approved)")}</h3>
      <dl className="hk4-total-grid">
        {FIELDS.map(f => <div key={f}><dt>{L(FIELD_LABEL[f].bn, FIELD_LABEL[f].en)}</dt><dd>{n(d.totals[f])}</dd></div>)}
      </dl>
    </section>

    {d.people.length === 0 ? <p className="notice" role="status">{L('এই খাতায় কাউকে দায়িত্ব দেওয়া হয়নি। "দায়িত্ব" অংশ থেকে রাইডার যোগ করুন।', 'Nobody is assigned to this register yet. Add riders in the Duty part.')}</p>
      : <div className="hk4-people">
        {d.people.map(p => <PersonCard key={p.employee_id} p={p} hub={hub} date={date} acting={acting} lang={lang} n={n} L={L} onDone={reload} toast={toast} />)}
      </div>}
  </>
}

/** A closed book: the zonal manager may open it again, but only with a reason. */
function Closed({ hub, date, d, lang, L, onDone, toast }: { hub: string; date: string; d: ManagerDay; lang: Lng; L: LFn; onDone: () => Promise<void>; toast: (s: string) => void }) {
  const [why, setWhy] = useState(''); const [hours, setHours] = useState(12); const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  const open = async () => {
    setBusy(true); setErr('')
    try { await hk04.reopen(hub, date, why.trim(), hours); setWhy(''); await onDone(); toast(L('সংশোধনের জন্য খোলা হয়েছে', 'Opened for correction')) }
    catch (e) { setErr(wfFriendly(e)) } finally { setBusy(false) }
  }
  return <section className="panel hk4-closed" role="status">
    <p><Icon name="key" size={16} /> {L('এই দিনের খাতা বন্ধ — কেউ আর লিখতে বা অনুমোদন দিতে পারবে না।', "This day's register is closed — nobody can write or approve now.")}
      {d.day.closed_at ? ` (${fmtStamp(d.day.closed_at, lang)})` : ''}</p>
    {d.can.zonal ? <div className="hk4-reopen">
      <label className="hk4-note"><span>{L('খুলতে কারণ লিখুন', 'Why is it opened?')}</span><input type="text" maxLength={500} value={why} onChange={e => setWhy(e.target.value)} /></label>
      <label className="hk4-note"><span>{L('কত ঘণ্টা খোলা থাকবে', 'Open for')}</span>
        <select value={hours} onChange={e => setHours(Number(e.target.value))}>{[3, 6, 12, 24, 48].map(h => <option key={h} value={h}>{h} {L('ঘণ্টা', 'hours')}</option>)}</select></label>
      {err && <p className="da-error" role="alert">{err}</p>}
      <button type="button" className="hk4-btn" disabled={busy || why.trim().length < 3} onClick={() => void open()}><Icon name="key" size={16} />{busy ? L('খুলছি…', 'Opening…') : L('কারণসহ খুলুন', 'Open with the reason')}</button>
    </div> : <p className="muted small">{L('সংশোধন লাগলে জোনাল ম্যানেজারকে বলুন কারণসহ খুলে দিতে।', 'To correct something, ask the zonal manager to open it with a reason.')}</p>}
  </section>
}

function PersonCard({ p, hub, date, acting, lang, n, L, onDone, toast }: {
  p: Person; hub: string; date: string; acting: boolean; lang: Lng; n: Fmt; L: LFn; onDone: () => Promise<void>; toast: (s: string) => void
}) {
  const e = p.entry
  const [mode, setMode] = useState<null | 'edit' | 'return' | 'history'>(null)
  const [boxes, setBoxes] = useState<Boxes>(boxesOf(e))
  const [note, setNote] = useState(e?.note ?? '')
  const [why, setWhy] = useState('')
  const [hist, setHist] = useState<HistoryLine[] | null>(null)
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  useEffect(() => { setBoxes(boxesOf(e)); setNote(e?.note ?? ''); setMode(null); setErr('') }, [e?.id, e?.revision, date])
  const act = async (job: () => Promise<void>) => { setBusy(true); setErr(''); try { await job() } catch (x) { setErr(wfFriendly(x)) } finally { setBusy(false) } }
  const mayAct = acting && !p.is_self
  const problem = problemOf(boxes)
  const numbers = numbersOf(boxes)
  const approve = () => act(async () => { await hk04.decide(e!.id, e!.revision, true); await onDone(); toast(L(`${p.name}-এর এন্ট্রি অনুমোদিত — মূল খাতায় উঠেছে`, `${p.name}'s entry approved — on the main register`)) })
  const sendBack = () => act(async () => { await hk04.decide(e!.id, e!.revision, false, why.trim()); setWhy(''); await onDone(); toast(L(`${p.name}-কে ফেরত পাঠানো হয়েছে`, `Sent back to ${p.name}`)) })
  const write = () => act(async () => {
    await hk04.save(hub, date, numbers!, note.trim() || null, p.employee_id, e?.revision ?? null); await onDone()
    toast(e ? L('সংশোধিত — মূল খাতায় সংরক্ষিত', 'Corrected — saved on the main register') : L('লেখা হয়েছে — মূল খাতায় সংরক্ষিত', 'Written — saved on the main register'))
  })
  const showHistory = async () => {
    if (mode === 'history') { setMode(null); return }
    setMode('history'); setHist(null)
    try { setHist(await hk04.history(e!.id)) } catch (x) { setErr(wfFriendly(x)) }
  }
  const who = e ? (e.written_by === 'manager' ? L('ম্যানেজার লিখেছেন', 'Written by the manager') : e.corrected_by_manager ? L('কর্মী লিখেছেন, ম্যানেজার সংশোধন করেছেন', 'Written by the rider, corrected by the manager') : L('কর্মী নিজে লিখেছেন', 'Written by the rider')) : ''

  return <article className={`panel hk4-card st-${e?.status ?? (p.on_leave ? 'leave' : 'none')}`}>
    <header className="hk4-who">
      <div>
        <h3>{p.name} {p.code && <span className="muted small">· {p.code}</span>}</h3>
        <p className="muted small">{[p.position, p.is_backup ? L('ব্যাকআপ', 'Backup') : null, p.assigned ? null : L('দায়িত্ব নেই', 'no longer assigned'), p.is_self ? L('আপনি', 'you') : null].filter(Boolean).join(' · ')}</p>
      </div>
      {e ? <EntryBadge e={e} L={L} /> : p.on_leave ? <Badge tone="info">{L('ছুটিতে', 'On leave')}</Badge> : <Badge tone="neutral">{L('জমা বাকি', 'Not sent')}</Badge>}
    </header>

    {e && <dl className="hk4-nums">
      {FIELDS.map(f => <div key={f}><dt>{L(FIELD_LABEL[f].bn, FIELD_LABEL[f].en)}</dt><dd>{n(e[f])}</dd></div>)}
    </dl>}
    {e && <p className="muted small">{who} · {fmtStamp(e.updated_at, lang)}{e.decided_by && e.status === 'approved' ? ` · ${L('অনুমোদন:', 'by')} ${e.decided_by}` : ''}</p>}
    {e?.note && <p className="small">“{e.note}”</p>}
    {e?.status === 'returned' && e.return_reason && <p className="hk4-returned"><Icon name="alert" size={14} /> {L('ফেরতের কারণ:', 'Reason:')} {e.return_reason}</p>}
    {p.is_self && <p className="muted small">{L('নিজের এন্ট্রি উপরের "আমার" প্যানেল থেকে লিখুন; অনুমোদন অন্য কেউ দেবেন।', 'Write your own entry in the "My" panel above; someone else approves it.')}</p>}

    {mayAct && mode !== 'edit' && mode !== 'return' && <div className="hk4-actions">
      {e?.status === 'submitted' && <button type="button" className="hk4-btn ok" disabled={busy} onClick={() => void approve()}><Icon name="check" size={16} />{L('অনুমোদন', 'Approve')}</button>}
      <button type="button" className="hk4-btn" disabled={busy} onClick={() => setMode('edit')}><Icon name="edit" size={16} />{e ? L('সংশোধন', 'Correct') : L('ওর পক্ষে লিখুন', 'Write for them')}</button>
      {e && e.written_by === 'rider' && e.status !== 'returned' && <button type="button" className="hk4-btn" disabled={busy} onClick={() => setMode('return')}><Icon name="back" size={16} />{L('ফেরত', 'Send back')}</button>}
    </div>}
    {e && <button type="button" className="hk4-link" aria-expanded={mode === 'history'} onClick={() => void showHistory()}>{L('কে কী বদলেছে', 'Who changed what')}</button>}

    {mode === 'edit' && <div className="hk4-editor">
      <NumberBoxes boxes={boxes} onChange={(f, v) => setBoxes(b => ({ ...b, [f]: v }))} disabled={busy} invalid={problem?.field && boxes[problem.field] !== '' ? problem.field : null} L={L} idp={`hk4-${p.employee_id}`} />
      <label className="hk4-note"><span>{L('মন্তব্য (ঐচ্ছিক)', 'Note (optional)')}</span><input type="text" maxLength={500} value={note} onChange={e2 => setNote(e2.target.value)} /></label>
      {problem && Object.values(boxes).some(v => v !== '') && <p className="hk4-warn" role="status"><Icon name="alert" size={14} /> {L(problem.bn, problem.en)}</p>}
      <p className="muted small">{L('সংরক্ষণ করলেই সংখ্যাগুলো অনুমোদিত হয়ে মূল খাতায় উঠবে।', 'Saving approves the numbers and puts them on the main register.')}</p>
      <div className="hk4-actions">
        <button type="button" className="hk4-btn ok" disabled={busy || !numbers || !!problem} onClick={() => void write()}><Icon name="save" size={16} />{busy ? L('সংরক্ষণ…', 'Saving…') : L('সংরক্ষণ — মূল খাতায়', 'Save to the main register')}</button>
        <button type="button" className="hk4-btn" disabled={busy} onClick={() => { setMode(null); setBoxes(boxesOf(e)); setNote(e?.note ?? '') }}>{L('বাতিল', 'Cancel')}</button>
      </div>
    </div>}
    {mode === 'return' && <div className="hk4-editor">
      <label className="hk4-note"><span>{L('কেন ফেরত দিচ্ছেন? (কর্মী এটা দেখবেন)', 'Why is it sent back? (the rider sees this)')}</span><input type="text" maxLength={500} value={why} onChange={e2 => setWhy(e2.target.value)} /></label>
      <div className="hk4-actions">
        <button type="button" className="hk4-btn" disabled={busy || why.trim().length < 3} onClick={() => void sendBack()}>{busy ? L('পাঠাচ্ছি…', 'Sending…') : L('ফেরত পাঠান', 'Send back')}</button>
        <button type="button" className="hk4-btn" disabled={busy} onClick={() => setMode(null)}>{L('বাতিল', 'Cancel')}</button>
      </div>
    </div>}
    {mode === 'history' && (hist === null ? <p className="muted small">{L('লোড হচ্ছে…', 'Loading…')}</p>
      : <ul className="hk4-history small">{hist.map((h, i) => <li key={i}><b>{ACTION[h.action]?.[lang === 'bn' ? 0 : 1] ?? h.action}</b> · {h.by ?? '—'} · {fmtStamp(h.at, lang)}
        {h.to && 'pickup_parcels' in h.to ? <> — {FIELDS.map(f => n(h.to[f] ?? 0)).join(' / ')}</> : null}{h.note ? <> — “{h.note}”</> : null}</li>)}</ul>)}
    {err && <p className="da-error" role="alert">{err}</p>}
  </article>
}

const ACTION: Record<string, [string, string]> = {
  submitted: ['জমা দিয়েছেন', 'Sent'], edited: ['বদলেছেন', 'Changed'], resubmitted: ['আবার জমা দিয়েছেন', 'Sent again'],
  approved: ['অনুমোদন', 'Approved'], returned: ['ফেরত', 'Sent back'], written: ['ম্যানেজার লিখেছেন', 'Manager wrote'], corrected: ['ম্যানেজার সংশোধন', 'Manager corrected'],
}
