import { useEffect, useState } from 'react'
import { Icon } from '../../components/Icon'
import { usePrefs } from '../../lib/prefs'
import { FINAL_OPTIONS } from '../../lib/attSheet'
import { LIVE_SFC, SFC_ANSWER, sfc, sfcFriendly, type SfcAnswer, type SfcDay } from '../../lib/sfcReport'
import { announceWfChange, useLiveLoad } from '../../lib/workforce'
import { Badge, Field, useToast } from '../accounts/ui'
import { Loading, fmtDay, fmtLong, fmtStamp } from './shared'
import '../../workforce-book.css'
import '../../sfc-report.css'

/**
 * SFC হাজিরা রিপোর্ট — the staff member's / rider's only attendance input in XZM TEAM (#420).
 *   SFC-তে হাজিরা দিয়েছেন?  হ্যাঁ / না / আজ ছুটিতে আছি
 *   ছুটি -> SFC-তে আবেদন করেছেন?  হ্যাঁ (+ আবেদনের তারিখ) / না
 * It is a report, not a second attendance and not a leave application. The hub manager verifies the actual presence;
 * the verified result shows below. Rules (dates, lock after submit, one row per day) are in att_sfc_report.
 */
export function SfcReport() {
  const { L, lang } = usePrefs()
  const { toast, node } = useToast()
  const q = useLiveLoad(() => sfc.mine(31), [], LIVE_SFC)
  const data = q.data
  const todayRow = data?.days.find(d => d.date === data.today) ?? null
  const reported = todayRow?.answer ?? null
  const open = !!data?.today_open

  const [answer, setAnswer] = useState<SfcAnswer | null>(null)
  const [applied, setApplied] = useState<boolean | null>(null)
  const [appliedOn, setAppliedOn] = useState('')
  const [note, setNote] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  // start the form from today's report (or empty) whenever it arrives / changes on the server
  useEffect(() => {
    if (editing) return
    setAnswer(todayRow?.answer ?? null); setApplied(todayRow?.leave_applied ?? null)
    setAppliedOn(todayRow?.leave_applied_on ?? ''); setNote(todayRow?.answer ? todayRow.note ?? '' : '')
  }, [todayRow?.answer, todayRow?.leave_applied, todayRow?.leave_applied_on, todayRow?.note, editing]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) return q.error ? <p className="da-error" role="alert">{sfcFriendly(q.error)}</p> : <Loading />
  if (!data.employee) return <div className="notice" role="status"><b>{L('আপনার লগইনের সাথে কর্মী প্রোফাইল যুক্ত নেই।', 'No staff profile is linked to your login.')}</b></div>

  const showForm = open && (!reported || editing)
  const ready = answer === 'yes' || answer === 'no' || (answer === 'leave' && (applied === false || (applied === true && !!appliedOn)))
  const send = async () => {
    if (!answer || !ready) return
    setBusy(true); setErr('')
    try {
      const r = await sfc.report(answer, applied, appliedOn || null, note)
      setEditing(false); await q.reload(); announceWfChange()
      toast(r.changed ? L('রিপোর্ট জমা হয়েছে — হাব ম্যানেজার যাচাই করবেন', 'Report sent — your hub manager verifies it') : L('রিপোর্ট আগের মতোই আছে', 'The report is unchanged'))
    } catch (e) { setErr(sfcFriendly(e)); void q.reload() } finally { setBusy(false) }
  }
  const choose = (a: SfcAnswer) => { setAnswer(a); setErr(''); if (a !== 'leave') { setApplied(null); setAppliedOn('') } }

  return <div className="wf-bk sfc">
    {node}
    <section className="panel wf-bk-top" aria-labelledby="sfc-today-h">
      <div className="wf-bk-head">
        <div><h2 id="sfc-today-h">{L('আজকের SFC হাজিরা রিপোর্ট', "Today's SFC attendance report")}</h2>
          <p className="muted small">{fmtLong(data.today, lang)}{data.employee.hub ? ` · ${data.employee.hub}` : ''}</p></div>
        {reported ? <Badge tone={SFC_ANSWER[reported].tone}>{L(SFC_ANSWER[reported].bn, SFC_ANSWER[reported].en)}</Badge>
          : <Badge tone="warn">{L('রিপোর্ট বাকি', 'Not reported')}</Badge>}
      </div>
      <p className="muted small">{L('এটি শুধু রিপোর্ট। XZM TEAM-এ আলাদা হাজিরা বা ছুটির আবেদন লাগবে না — হাজিরা ও ছুটির আবেদন SFC-তেই দিন।',
        'This is only a report. XZM TEAM needs no separate attendance or leave application — give those on SFC.')}</p>

      {reported && !showForm && <div className="sfc-done">
        <TodaySummary day={todayRow!} />
        {open ? <button type="button" className="secondary wf-bk-btn" onClick={() => { setEditing(true); setErr('') }}><Icon name="edit" size={16} />{L('রিপোর্ট বদলান', 'Change the report')}</button>
          : <p className="muted small">{L('এই দিনের খাতা ম্যানেজার জমা দিয়েছেন — বদলাতে হাব ম্যানেজারকে বলুন।', 'The manager has submitted this day — ask your hub manager to change it.')}</p>}
      </div>}

      {!reported && !open && <p className="notice" role="status">{L('আজকের খাতা ইতিমধ্যে জমা হয়েছে — রিপোর্ট দিতে হাব ম্যানেজারকে বলুন।', "Today's register is already submitted — ask your hub manager.")}</p>}

      {showForm && <div className="sfc-form">
        <fieldset className="sfc-q">
          <legend><b>{L('আজ SFC-তে হাজিরা দিয়েছেন?', 'Did you give attendance on SFC today?')}</b></legend>
          <div className="wf-opts" role="radiogroup" aria-label={L('SFC হাজিরা', 'SFC attendance')}>
            <button type="button" role="radio" aria-checked={answer === 'yes'} className={`wf-opt yes${answer === 'yes' ? ' on' : ''}`} disabled={busy} onClick={() => choose('yes')}>
              <span className="wf-opt-i"><Icon name="check" size={22} /></span><b>{L('হ্যাঁ', 'Yes')}</b><small>{L('SFC-তে হাজিরা দিয়েছি', 'I gave it on SFC')}</small></button>
            <button type="button" role="radio" aria-checked={answer === 'no'} className={`wf-opt no${answer === 'no' ? ' on' : ''}`} disabled={busy} onClick={() => choose('no')}>
              <span className="wf-opt-i"><Icon name="x" size={22} /></span><b>{L('না', 'No')}</b><small>{L('SFC-তে হাজিরা দেইনি', 'I did not give it')}</small></button>
            <button type="button" role="radio" aria-checked={answer === 'leave'} className={`wf-opt${answer === 'leave' ? ' on' : ''}`} disabled={busy} onClick={() => choose('leave')}>
              <span className="wf-opt-i"><Icon name="cal" size={22} /></span><b>{L('আজ ছুটিতে আছি', 'On leave today')}</b><small>{L('আজ কাজে নেই', 'Not working today')}</small></button>
          </div>
        </fieldset>

        {answer === 'leave' && <fieldset className="sfc-q">
          <legend><b>{L('SFC-তে ছুটির আবেদন করেছেন?', 'Did you apply for the leave on SFC?')}</b></legend>
          <div className="as-yn" role="radiogroup" aria-label={L('SFC আবেদন', 'SFC application')}>
            <button type="button" role="radio" aria-checked={applied === true} className={`wm-chip${applied === true ? ' on ok' : ''}`} disabled={busy} onClick={() => setApplied(true)}>{L('হ্যাঁ, করেছি', 'Yes, I applied')}</button>
            <button type="button" role="radio" aria-checked={applied === false} className={`wm-chip${applied === false ? ' on bad' : ''}`} disabled={busy} onClick={() => { setApplied(false); setAppliedOn('') }}>{L('না, করিনি', 'No')}</button>
          </div>
          {applied === true && <Field label={L('SFC-তে আবেদনের তারিখ', 'SFC application date')}>
            <input type="date" value={appliedOn} max={data.today} onChange={e => setAppliedOn(e.target.value)} required /></Field>}
          {applied === false && <p className="muted small">{L('SFC-তে আবেদন না থাকলে ম্যানেজার এটি বিশেষ তালিকায় দেখবেন।', 'Without an SFC application the manager sees this on the exception list.')}</p>}
        </fieldset>}

        {answer && <Field label={L('মন্তব্য (ঐচ্ছিক)', 'Note (optional)')}>
          <input type="text" maxLength={500} value={note} onChange={e => setNote(e.target.value)} placeholder={answer === 'no' ? L('কেন দেননি (যেমন: ফোন বন্ধ)', 'Why not (e.g. phone off)') : ''} /></Field>}

        {err && <p className="da-error" role="alert">{err}</p>}
        <div className="as-bar">
          {editing && <button type="button" className="secondary" disabled={busy} onClick={() => { setEditing(false); setErr('') }}>{L('বাতিল', 'Cancel')}</button>}
          <button type="button" disabled={busy || !ready} onClick={() => void send()}><Icon name="check" size={16} />{busy ? L('পাঠানো হচ্ছে…', 'Sending…') : L('রিপোর্ট জমা দিন', 'Send the report')}</button>
        </div>
      </div>}
    </section>

    <section className="panel wf-bk-top" aria-labelledby="sfc-hist-h">
      <h2 id="sfc-hist-h">{L('আমার রিপোর্ট ও যাচাই (৩১ দিন)', 'My reports and verification (31 days)')}</h2>
      {data.days.length === 0 ? <p className="muted">{L('এখনো কোনো রিপোর্ট নেই।', 'No reports yet.')}</p>
        : <ul className="sfc-hist">{data.days.map(d => <li key={d.date}><HistoryRow day={d} today={data.today} /></li>)}</ul>}
    </section>
  </div>
}

function TodaySummary({ day }: { day: SfcDay }) {
  const { L, lang } = usePrefs()
  if (!day.answer) return null
  return <p className="sfc-sum">
    <b>{L(SFC_ANSWER[day.answer].bn, SFC_ANSWER[day.answer].en)}</b>
    {day.answer === 'leave' && <> · {day.leave_applied ? L(`SFC আবেদন: ${day.leave_applied_on ? fmtDay(day.leave_applied_on, lang) : ''}`, `SFC application: ${day.leave_applied_on ?? ''}`) : L('SFC আবেদন করা হয়নি', 'No SFC application')}</>}
    {day.note && <> · “{day.note}”</>}
    {day.reported_at && <small className="muted"> · {fmtStamp(day.reported_at, lang)}</small>}
  </p>
}

const finalLabel = (s: string | null | undefined, lang: 'bn' | 'en') => {
  const o = FINAL_OPTIONS.find(f => f.key === s); return o ? (lang === 'bn' ? o.bn : o.en) : s ?? '—'
}

function HistoryRow({ day, today }: { day: SfcDay; today: string }) {
  const { L, lang } = usePrefs()
  const f = day.final
  const verdict = f?.status
    ? `${finalLabel(f.status, lang)}${f.status === 'late' && f.late_time ? ` ${f.late_time}` : ''}${f.status === 'late' && f.late_informed === false ? ` · ${L('না জানিয়ে', 'without telling')}` : ''}${f.unauthorized ? ` · ${L('না জানিয়ে অনুপস্থিত', 'absent without telling')}` : ''}`
    : null
  return <div className="sfc-row">
    <span className="sfc-d"><b>{day.date === today ? L('আজ', 'Today') : fmtDay(day.date, lang)}</b></span>
    <span className="sfc-a">{day.answer ? <Badge tone={SFC_ANSWER[day.answer].tone}>{L(SFC_ANSWER[day.answer].bn, SFC_ANSWER[day.answer].en)}</Badge>
      : <Badge tone="neutral">{L('SFC রিপোর্ট নেই', 'No SFC report')}</Badge>}
      {day.answer === 'leave' && <small className="muted"> {day.leave_applied ? `${L('আবেদন', 'applied')} ${day.leave_applied_on ? fmtDay(day.leave_applied_on, lang) : ''}` : L('আবেদন নেই', 'not applied')}</small>}</span>
    <span className="sfc-v">{verdict ? <><Icon name="shield" size={14} /> {L('যাচাই', 'Verified')}: {verdict}{f?.sfc_verified != null ? ` · SFC ${f.sfc_verified ? L('হ্যাঁ', 'yes') : L('না', 'no')}` : ''}</>
      : day.status === 'rejected' ? <span className="neg">{L('ম্যানেজার ফেরত দিয়েছেন', 'Returned by the manager')}{day.decide_note ? `: ${day.decide_note}` : ''}</span>
      : <span className="muted">{L('যাচাই বাকি', 'Not verified yet')}</span>}</span>
  </div>
}
