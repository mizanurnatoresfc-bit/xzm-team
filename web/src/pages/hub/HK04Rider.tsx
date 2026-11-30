// HK-04 — the rider's panel: four boxes, an optional note, ONE button. Zero is an answer; an empty box is not (it is refused here and again by the database).
// The rider's name comes from the login (hk4_my), never from a box. Once the manager approves, the numbers are on the main register and are read-only.
import { useEffect, useState, type ReactNode } from 'react'
import { Icon } from '../../components/Icon'
import { hk04, LIVE, type DayClock, type Entry, type MyDay } from '../../lib/hk04'
import { EMPTY_BOXES, ENTRY_META, FIELDS, FIELD_LABEL, WHY, boxesOf, numbersOf, problemOf, type Boxes, type Field } from '../../lib/hk04Rules'
import { useLiveLoad, wfFriendly } from '../../lib/workforce'
import { Badge, useToast } from '../accounts/ui'
import { Loading, fmtLong, fmtStamp } from '../workforce/shared'

export type Lng = 'bn' | 'en'
export type LFn = (bn: string, en: string) => string
export type Fmt = (v: number | string) => string

/** The four boxes. Digits only (Bangla digits are read too); `invalid` marks the box the problem is about. */
export function NumberBoxes({ boxes, onChange, disabled, invalid, L, idp }: {
  boxes: Boxes; onChange: (f: Field, v: string) => void; disabled?: boolean; invalid?: Field | null; L: LFn; idp: string
}) {
  return <div className="hk4-boxes">
    {FIELDS.map(f => <label key={f} className={`hk4-box${invalid === f ? ' bad' : ''}`} htmlFor={`${idp}-${f}`}>
      <span>{L(FIELD_LABEL[f].bn, FIELD_LABEL[f].en)}</span>
      <input id={`${idp}-${f}`} type="text" inputMode="numeric" pattern="[0-9০-৯]*" autoComplete="off" maxLength={6} disabled={disabled}
        value={boxes[f]} placeholder="—" aria-invalid={invalid === f} onChange={e => onChange(f, e.target.value)} />
      <small className="muted">{L(FIELD_LABEL[f].hint.bn, FIELD_LABEL[f].hint.en)}</small>
    </label>)}
  </div>
}

/** One line about the day's clock: the report time and when the register closes (all Bangladesh time). */
export function ClockLine({ day, lang, L }: { day: DayClock | undefined; lang: Lng; L: LFn }): ReactNode {
  if (!day) return null
  if (day.closed) return <p className="small hk4-clock closed"><Icon name="clock" size={14} /> {L('খাতা বন্ধ', 'Register closed')}{day.closed_at ? ` · ${fmtStamp(day.closed_at, lang)}` : ''} ({L('বাংলাদেশ সময়', 'Bangladesh time')})</p>
  if (day.reopened) return <p className="small hk4-clock"><Icon name="clock" size={14} /> {L('সংশোধনের জন্য খোলা — বন্ধ হবে', 'Opened for correction — closes')} {fmtStamp(day.reopen_until, lang)}</p>
  return <p className="small hk4-clock"><Icon name="clock" size={14} /> {day.time
    ? L(`রিপোর্টের সময় ${day.time} — তখন দিনের খাতা নিজে থেকে বন্ধ হবে (বাংলাদেশ সময়)`, `Report time ${day.time} — the day's register then closes by itself (Bangladesh time)`)
    : L('রিপোর্টের সময় ঠিক করা নেই — জোনাল ম্যানেজার ঠিক করলে সেই সময়ে খাতা নিজে থেকে বন্ধ হবে।', 'No report time is set yet — once the zonal manager sets it, the register closes by itself then.')}</p>
}

export function EntryBadge({ e, L }: { e: Pick<Entry, 'status'>; L: LFn }) {
  const m = ENTRY_META[e.status]
  return <Badge tone={m.tone}>{L(m.bn, m.en)}</Badge>
}

export function RiderPanel({ hub, date, today, lang, n, L, fallback, onChanged }: {
  hub: string; date: string; today: string; lang: Lng; n: Fmt; L: LFn; fallback?: ReactNode; onChanged?: () => void
}) {
  const q = useLiveLoad<MyDay>(() => hk04.my(hub, date), [hub, date], LIVE)
  const d = q.data
  const entry = d?.entry ?? null
  const [boxes, setBoxes] = useState<Boxes>(EMPTY_BOXES)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const { toast, node } = useToast()
  // the boxes show what is saved each time a different day or a newer revision arrives
  useEffect(() => { setBoxes(boxesOf(entry)); setNote(entry?.note ?? ''); setErr('') }, [hub, date, entry?.id, entry?.revision])

  if (q.error && !d) return <p className="da-error" role="alert">{wfFriendly(q.error)}</p>
  if (!d) return <Loading />
  if (!d.assigned) return <>{fallback ?? null}</>
  const writable = !!d.can_write
  const problem = problemOf(boxes)
  const numbers = numbersOf(boxes)
  const submit = async () => {
    if (!numbers || busy) return
    setBusy(true); setErr('')
    try {
      await hk04.save(hub, date, numbers, note.trim() || null, null, entry?.revision ?? null)
      await q.reload(); onChanged?.()
      toast(L('জমা হয়েছে — ম্যানেজারের অনুমোদনের অপেক্ষায়', 'Sent — waiting for the manager'))
    } catch (e) { setErr(wfFriendly(e)) } finally { setBusy(false) }
  }

  return <section className="panel hk4-rider" aria-labelledby="hk4-rider-h">
    {node}
    <header className="hk4-rider-head">
      <div>
        <h2 id="hk4-rider-h"><Icon name="box" size={20} /> {L('আমার আজকের পিকআপ ও ফেরত', 'My pickup and return today')}</h2>
        <p className="small"><b>{d.employee?.name}</b>{d.employee?.code ? <span className="muted"> · {d.employee.code}</span> : null} · {fmtLong(date, lang)}{date !== today ? ` (${L('পুরোনো দিন', 'older day')})` : ''}</p>
      </div>
      {entry ? <EntryBadge e={entry} L={L} /> : <Badge tone="neutral">{L('এখনো জমা হয়নি', 'Not sent yet')}</Badge>}
    </header>
    <ClockLine day={d.day} lang={lang} L={L} />
    {d.on_leave && <p className="notice" role="status">{L('আজ আপনার অনুমোদিত ছুটি আছে। তবু কাজ করে থাকলে লিখতে পারেন।', 'You have approved leave today. You may still write if you worked.')}</p>}
    {entry?.status === 'returned' && entry.return_reason && <p className="hk4-returned" role="alert"><Icon name="alert" size={16} /> {L('ম্যানেজার ফেরত দিয়েছেন:', 'The manager sent it back:')} <b>{entry.return_reason}</b></p>}
    {!writable && d.why && WHY[d.why] && <p className="notice" role="status">{L(WHY[d.why].bn, WHY[d.why].en)}</p>}

    <NumberBoxes boxes={boxes} onChange={(f, v) => setBoxes(b => ({ ...b, [f]: v }))} disabled={!writable || busy} invalid={writable && problem?.field && boxes[problem.field] !== '' ? problem.field : null} L={L} idp="hk4-me" />
    <label className="hk4-note"><span>{L('মন্তব্য (ঐচ্ছিক)', 'Note (optional)')}</span>
      <input type="text" maxLength={500} value={note} disabled={!writable || busy} onChange={e => setNote(e.target.value)} /></label>

    {writable && problem && Object.values(boxes).some(v => v !== '') && <p className="hk4-warn" role="status"><Icon name="alert" size={14} /> {L(problem.bn, problem.en)}</p>}
    {writable && !Object.values(boxes).some(v => v !== '') && <p className="muted small">{L('চারটি ঘরই পূরণ করুন। কিছু না থাকলে ০ লিখুন — ঘর খালি রাখা যাবে না।', 'Fill all four boxes. Write 0 if there was none — a box cannot stay empty.')}</p>}
    {err && <p className="da-error" role="alert">{err}</p>}
    {writable && <button type="button" className="hk4-submit" disabled={!numbers || !!problem || busy} onClick={() => void submit()}>
      <Icon name="check" size={18} />{busy ? L('জমা হচ্ছে…', 'Sending…') : entry ? L('আবার জমা দিন', 'Send again') : L('জমা দিন', 'Send')}</button>}

    {d.month && <p className="muted small hk4-month-line">{L(`এই মাসে অনুমোদিত (${n(d.month.days)} দিন): পিকআপ ${n(d.month.pickup_parcels)} পার্সেল / ${n(d.month.pickup_merchants)} মার্চেন্ট · রিটার্ন ${n(d.month.return_parcels)} পার্সেল / ${n(d.month.return_merchants)} মার্চেন্ট`,
      `Approved this month (${d.month.days} days): pickup ${d.month.pickup_parcels} parcels / ${d.month.pickup_merchants} merchants · return ${d.month.return_parcels} parcels / ${d.month.return_merchants} merchants`)}</p>}
    {(d.recent?.length ?? 0) > 0 && <details className="hk4-recent">
      <summary>{L('আমার সাম্প্রতিক এন্ট্রি', 'My recent entries')}</summary>
      <ul>{d.recent!.map(r => <li key={r.id}><b>{fmtLong(r.work_date, lang)}</b> <EntryBadge e={r} L={L} />
        <span className="small"> {L(`পিকআপ ${n(r.pickup_parcels)}/${n(r.pickup_merchants)} · রিটার্ন ${n(r.return_parcels)}/${n(r.return_merchants)}`, `pickup ${r.pickup_parcels}/${r.pickup_merchants} · return ${r.return_parcels}/${r.return_merchants}`)}</span></li>)}</ul>
    </details>}
  </section>
}
