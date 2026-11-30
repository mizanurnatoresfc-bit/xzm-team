// HK-02 final — the attendance time of each hub. The zonal manager sets the start and the extra minutes still allowed;
// a person's own online mark after start + extra minutes is late (Asia/Dhaka). A change counts from today; older days keep their time.
import { useState } from 'react'
import { Icon } from '../../components/Icon'
import { att, LIVE_TIMES, type HubTimeRow } from '../../lib/attSheet'
import { clockShort } from '../../lib/attClock'
import { useLiveLoad, wfFriendly } from '../../lib/workforce'
import { Badge, useToast } from '../accounts/ui'
import { fmtDay, Loading } from '../workforce/shared'

type LFn = (bn: string, en: string) => string
type Lng = 'bn' | 'en'

export function TimesView({ zone, lang, n, L }: { zone: string | null; lang: Lng; n: (v: number | string) => string; L: LFn }) {
  const q = useLiveLoad(() => att.hubTimes(zone), [zone], LIVE_TIMES)
  const { toast, node } = useToast()
  if (q.error && !q.data) return <p className="da-error" role="alert">{wfFriendly(q.error)}</p>
  if (!q.data) return <Loading />
  return <>
    {node}
    <section className="panel hk02-head">
      <h3>{L('হাজিরার সময়', 'Attendance time')}</h3>
      <p className="muted small">{L('কর্মী অনলাইনে হাজিরা দিলে সিস্টেম বাংলাদেশ সময়ে মেলায়: শুরুর সময় + অতিরিক্ত মিনিটের মধ্যে হলে উপস্থিত, পরে হলে দেরিতে। সময় বদলালে আজ থেকে চলবে — পুরোনো দিনের হিসাব বদলাবে না।',
        "When staff give attendance online the system compares it with Bangladesh time: within the start + extra minutes is present, later is late. A change counts from today — older days are not recalculated.")}</p>
    </section>
    {q.data.hubs.length === 0 ? <p className="notice" role="status">{L('দেখার মতো কোনো হাব নেই।', 'No hub to show.')}</p>
      : <div className="hk02-list">{q.data.hubs.map(h => <TimeCard key={h.hub_id} row={h} lang={lang} n={n} L={L}
        onSaved={() => { void q.reload(); toast(L('সময় সংরক্ষিত — আজ থেকে চালু', 'Time saved — in force from today')) }} />)}</div>}
  </>
}

function TimeCard({ row, lang, n, L, onSaved }: { row: HubTimeRow; lang: Lng; n: (v: number | string) => string; L: LFn; onSaved: () => void }) {
  const [start, setStart] = useState(row.start ?? '')
  const [grace, setGrace] = useState(String(row.grace ?? 0))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const g = Number(grace)
  const bad = !start || !Number.isInteger(g) || g < 0 || g > 180
  const unchanged = row.set && start === row.start && g === row.grace
  const save = async () => {
    setBusy(true); setErr('')
    try { await att.hubTimeSave(row.hub_id, start, g); onSaved() } catch (e) { setErr(wfFriendly(e)) } finally { setBusy(false) }
  }
  const earlier = row.set && row.gap_min !== null && row.gap_min < 0
  return <article className="panel hk02-card">
    <header className="hk02-who"><div><h3>{row.name ?? '—'}</h3>
      <p className="muted small">{row.set
        ? L(`বর্তমান: ${clockShort(row.start, 'bn')} · অতিরিক্ত ${n(row.grace ?? 0)} মিনিট · দেরির সীমা ${clockShort(row.limit, 'bn')}${row.since ? ` (${fmtDay(row.since, lang)} থেকে)` : ''}`,
            `Now: ${clockShort(row.start, 'en')} · ${row.grace} extra minutes · late after ${clockShort(row.limit, 'en')}${row.since ? ` (since ${fmtDay(row.since, lang)})` : ''}`)
        : L('সময় সেট করা নেই — কোনো কর্মীর হাজিরা অটো দেরি ধরা হচ্ছে না।', 'No time set — nobody is marked late automatically.')}</p></div>
      {row.set ? <Badge tone="ok">{L('সেট করা', 'Set')}</Badge> : <Badge tone="neutral">{L('সেট নেই', 'Not set')}</Badge>}</header>

    <p className="small hk02-two"><Icon name="clock" size={14} /> {L(`সকালের কাট-অফ (অন্য জিনিস): ${clockShort(row.morning_cutoff, 'bn')} + ${n(row.morning_extra)} মিনিট = ${clockShort(row.morning_end, 'bn')}`,
      `Morning cut-off (a different thing): ${clockShort(row.morning_cutoff, 'en')} + ${row.morning_extra} min = ${clockShort(row.morning_end, 'en')}`)}
      {row.set && row.gap_min !== null && <> · {L(`দেরির সীমা তার ${n(Math.abs(row.gap_min))} মিনিট ${row.gap_min >= 0 ? 'পরে' : 'আগে'}`, `late limit is ${Math.abs(row.gap_min)} min ${row.gap_min >= 0 ? 'after' : 'before'} it`)}</>}</p>
    {earlier && <p className="hk02-warn" role="status"><Icon name="alert" size={14} /> {L('দেরির সীমা সকালের কাট-অফের আগে — কাট-অফের সময়ে কে দেরি করেছে তা তখনও জানা নাও থাকতে পারে।', 'The late limit is before the morning cut-off — who is late may not be known yet at the cut-off.')}</p>}

    {row.can_edit ? <>
      <label className="hk02-row"><span>{L('হাজিরার শুরুর সময় (০৫:০০–১৬:০০)', 'Attendance start (05:00–16:00)')}</span>
        <input type="time" min="05:00" max="16:00" value={start} onChange={e => setStart(e.target.value)} /></label>
      <label className="hk02-row"><span>{L('অতিরিক্ত অনুমোদিত মিনিট (০–১৮০)', 'Extra minutes allowed (0–180)')}</span>
        <input type="number" inputMode="numeric" min={0} max={180} step={1} value={grace} onChange={e => setGrace(e.target.value)} /></label>
      {!bad && start && <p className="muted small">{L('তাহলে দেরির সীমা:', 'So the late limit is:')} <b>{(() => { const [h, m] = start.split(':').map(Number); const t = h * 60 + m + g; return clockShort(`${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`, lang) })()}</b></p>}
      {err && <p className="da-error" role="alert">{err}</p>}
      <button type="button" className="hk02-btn" disabled={busy || bad || unchanged} onClick={() => void save()}>
        <Icon name="check" size={16} />{busy ? L('সংরক্ষণ…', 'Saving…') : L('সংরক্ষণ — আজ থেকে চালু', 'Save — in force from today')}</button>
    </> : <p className="muted small">{L('সময় ঠিক করেন জোনাল ম্যানেজার।', 'The zonal manager sets the time.')}</p>}

    {row.history.length > 1 && <details className="small"><summary>{L('আগের সময়গুলো', 'Earlier settings')}</summary>
      <ul>{row.history.map(h => <li key={h.from}>{fmtDay(h.from, lang)} → {clockShort(h.start, lang)} + {n(h.grace)} {L('মিনিট', 'min')}</li>)}</ul></details>}
  </article>
}
