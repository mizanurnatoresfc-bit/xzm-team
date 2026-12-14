import { useMemo, useState } from 'react'
import { Icon } from '../../components/Icon'
import { todayDhaka } from '../../lib/dailyAccounts'
import { usePrefs } from '../../lib/prefs'
import { LIVE_SFC, SFC_ANSWER, SFC_EXCEPTION, sfc, sfcFriendly, type SfcExceptionKind, type SfcSummary as Summary } from '../../lib/sfcReport'
import { monthOf, useLiveLoad, type IsoDate } from '../../lib/workforce'
import { Badge, Field, Stat } from '../accounts/ui'
import { Empty, Loading, Section, Who, exportRows, fmtDay } from './shared'
import '../../sfc-report.css'

/**
 * SFC হাজিরা রিপোর্ট — daily or monthly, for one hub (hub manager) or every hub the caller may see (zonal manager).
 * Staff answers (SFC yes / no / leave + SFC application) and the manager-verified actual presence are counted separately:
 * only lines of SUBMITTED registers count as verified; the rest is "যাচাই বাকি". Numbers come from att_sfc_summary.
 */
type Mode = 'day' | 'month'
const lastDay = (month: IsoDate) => { const d = new Date(`${month.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10) }

export function SfcSummaryTab({ zone, hub, onOpenHub }: { zone?: string | null; hub?: string | null; onOpenHub?: (hub: string, date: IsoDate) => void }) {
  const { L, n, lang } = usePrefs()
  const today = todayDhaka()
  const [mode, setMode] = useState<Mode>('day')
  const [day, setDay] = useState<IsoDate>(today)
  const [month, setMonth] = useState<IsoDate>(monthOf(today))
  const from = mode === 'day' ? day : month
  const to = mode === 'day' ? day : (lastDay(month) < today ? lastDay(month) : today)
  const q = useLiveLoad<Summary>(() => sfc.summary({ zone, hub, from, to }), [zone, hub, from, to], LIVE_SFC)
  const s = q.data && q.data.from === from && q.data.to === to ? q.data : null
  const [kind, setKind] = useState<SfcExceptionKind | 'all'>('all')
  const kinds = useMemo(() => {
    const m = new Map<SfcExceptionKind, number>(); for (const x of s?.exceptions ?? []) m.set(x.kind, (m.get(x.kind) ?? 0) + 1); return m
  }, [s])
  const shownEx = (s?.exceptions ?? []).filter(x => kind === 'all' || x.kind === kind)
  const title = hub ? L('হাবের SFC হাজিরা রিপোর্ট', 'Hub SFC attendance report') : L('হাব অনুযায়ী SFC হাজিরা রিপোর্ট', 'SFC attendance report by hub')
  const period = mode === 'day' ? fmtDay(day, lang) : `${month.slice(0, 7)}`

  const doExport = () => {
    if (!s) return
    const heads = hub
      ? ['কর্মী', 'আইডি', 'পদবী', 'SFC দিয়েছেন', 'SFC দেননি', 'ছুটি', 'উপস্থিত', 'দেরি', 'না জানিয়ে দেরি', 'অনুপস্থিত', 'না জানিয়ে অনুপস্থিত', 'অনুমোদিত ছুটি']
      : ['হাব', 'কর্মী', 'রিপোর্ট', 'SFC দিয়েছেন', 'SFC দেননি', 'ছুটি', 'ছুটি — আবেদন নেই', 'উপস্থিত', 'দেরি', 'না জানিয়ে দেরি', 'অনুপস্থিত', 'না জানিয়ে অনুপস্থিত', 'যাচাই বাকি']
    const rows = hub
      ? s.people.map(p => [p.name, p.code, p.position, p.sfc_yes, p.sfc_no, p.sfc_leave, p.present, p.late, p.late_uninformed, p.absent, p.unauthorized, p.leave])
      : s.hubs.map(h => [h.name, h.staff, h.reported, h.sfc_yes, h.sfc_no, h.sfc_leave, h.leave_not_applied, h.present, h.late, h.late_uninformed, h.absent, h.unauthorized, h.unverified])
    const ex = s.exceptions.map(x => [x.date, x.hub, x.name, x.code, SFC_EXCEPTION[x.kind].bn, x.late_time, x.note])
    exportRows(title, `${period}`, heads, [...rows, [], ['বিশেষ তালিকা'], ['তারিখ', 'হাব', 'কর্মী', 'আইডি', 'ধরন', 'আসার সময়', 'মন্তব্য'], ...ex], `SFC-${period}`)
  }

  return <Section title={title}
    hint={L('কর্মীর SFC রিপোর্ট আর ম্যানেজারের যাচাই করা বাস্তব উপস্থিতি আলাদা গোনা হয়। খাতা সাবমিট না হওয়া পর্যন্ত উপস্থিতি “যাচাই বাকি”।',
      'Staff SFC reports and the manager-verified actual presence are counted separately. Until the register is submitted, presence is “not verified”.')}
    tools={<>
      <div className="as-yn" role="group" aria-label={L('দৈনিক / মাসিক', 'Daily / monthly')}>
        <button type="button" className={`wm-chip${mode === 'day' ? ' on' : ''}`} aria-pressed={mode === 'day'} onClick={() => setMode('day')}>{L('দৈনিক', 'Daily')}</button>
        <button type="button" className={`wm-chip${mode === 'month' ? ' on' : ''}`} aria-pressed={mode === 'month'} onClick={() => setMode('month')}>{L('মাসিক', 'Monthly')}</button>
      </div>
      {mode === 'day'
        ? <Field label={L('তারিখ', 'Date')}><input type="date" value={day} max={today} onChange={e => e.target.value && setDay(e.target.value)} /></Field>
        : <Field label={L('মাস', 'Month')}><input type="month" value={month.slice(0, 7)} max={today.slice(0, 7)} onChange={e => e.target.value && setMonth(`${e.target.value}-01`)} /></Field>}
      <button type="button" className="secondary sm" disabled={!s} onClick={doExport}><Icon name="xls" size={15} />Excel</button>
    </>}>
    {q.error && !s ? <p className="da-error" role="alert">{sfcFriendly(q.error)}</p> : null}
    {!s && !q.error ? <Loading /> : null}
    {s && <>
      <h3 className="wm-sub">{L('কর্মীর SFC রিপোর্ট', 'Staff SFC reports')}</h3>
      <div className="sfc-stats">
        <Stat label={L('SFC হাজিরা দিয়েছেন', 'Gave SFC attendance')} value={n(s.totals.sfc_yes)} tone="ok" icon="check" />
        <Stat label={L('SFC হাজিরা দেননি', 'No SFC attendance')} value={n(s.totals.sfc_no)} tone={s.totals.sfc_no ? 'bad' : undefined} icon="x" />
        <Stat label={L('ছুটিতে', 'On leave')} value={n(s.totals.sfc_leave)} sub={L(`আবেদন নেই ${n(s.totals.leave_not_applied)}`, `no application ${s.totals.leave_not_applied}`)} tone={s.totals.leave_not_applied ? 'warn' : undefined} icon="cal" />
      </div>
      <h3 className="wm-sub">{L('ম্যানেজারের যাচাই — বাস্তব উপস্থিতি', 'Manager verification — actual presence')}</h3>
      <div className="sfc-stats">
        <Stat label={L('উপস্থিত', 'Present')} value={n(s.totals.present)} sub={L(`সময়মতো ${n(s.totals.on_time)}`, `on time ${s.totals.on_time}`)} tone="ok" icon="users" />
        <Stat label={L('লেট হাজিরা', 'Late')} value={n(s.totals.late)} sub={L(`না জানিয়ে ${n(s.totals.late_uninformed)}`, `without telling ${s.totals.late_uninformed}`)} tone={s.totals.late_uninformed ? 'bad' : s.totals.late ? 'warn' : undefined} icon="clock" />
        <Stat label={L('অনুপস্থিত', 'Absent')} value={n(s.totals.absent)} sub={L(`না জানিয়ে ${n(s.totals.unauthorized)}`, `without telling ${s.totals.unauthorized}`)} tone={s.totals.unauthorized ? 'bad' : undefined} icon="alert" />
        <Stat label={L('যাচাই বাকি', 'Not verified')} value={n(s.totals.unverified)} tone={s.totals.unverified ? 'warn' : undefined} icon="shield" />
        <Stat label={L('রিপোর্ট ও যাচাই মেলেনি', 'Report ≠ verification')} value={n(s.totals.mismatch)} tone={s.totals.mismatch ? 'bad' : undefined} icon="alert" />
      </div>

      {!hub && <>
        <h3 className="wm-sub">{L('হাব অনুযায়ী', 'By hub')}</h3>
        {s.hubs.length === 0 ? <Empty>{L('দেখার মতো কোনো হাব নেই।', 'No hub to show.')}</Empty> :
        <div className="wm-scroll" tabIndex={0} role="region" aria-label={L('হাব অনুযায়ী SFC রিপোর্ট', 'SFC report by hub')}>
          <table className="wm-tbl sfc-tbl">
            <thead><tr><th scope="col" className="pri">{L('হাব', 'Hub')}</th><th scope="col" className="num">{L('কর্মী', 'Staff')}</th>
              <th scope="col" className="num">{L('SFC দিয়েছেন', 'SFC yes')}</th><th scope="col" className="num">{L('SFC দেননি', 'SFC no')}</th><th scope="col" className="num">{L('ছুটি', 'Leave')}</th>
              <th scope="col" className="num">{L('উপস্থিত', 'Present')}</th><th scope="col" className="num">{L('দেরি', 'Late')}</th><th scope="col" className="num">{L('না জানিয়ে দেরি', 'Late, untold')}</th>
              <th scope="col" className="num">{L('অনুপস্থিত', 'Absent')}</th><th scope="col" className="num">{L('না জানিয়ে অনুপস্থিত', 'Absent, untold')}</th>
              <th scope="col" className="num">{L('যাচাই বাকি', 'Unverified')}</th>{mode === 'month' && <th scope="col" className="num">{L('জমা দিন', 'Days submitted')}</th>}</tr></thead>
            <tbody>{s.hubs.map(h => <tr key={h.hub_id}>
              <th scope="row" className="pri">{onOpenHub && mode === 'day' ? <button type="button" className="link" onClick={() => onOpenHub(h.hub_id, day)}>{h.name}</button> : h.name}</th>
              <td className="num">{n(h.staff)}</td><td className="num">{n(h.sfc_yes)}</td><td className={`num${h.sfc_no ? ' warn' : ''}`}>{n(h.sfc_no)}</td>
              <td className="num">{n(h.sfc_leave)}{h.leave_not_applied ? <small className="muted"> ({n(h.leave_not_applied)})</small> : null}</td>
              <td className="num">{n(h.present)}</td><td className="num">{n(h.late)}</td><td className={`num${h.late_uninformed ? ' bad' : ''}`}>{n(h.late_uninformed)}</td>
              <td className="num">{n(h.absent)}</td><td className={`num${h.unauthorized ? ' bad' : ''}`}>{n(h.unauthorized)}</td>
              <td className={`num${h.unverified ? ' warn' : ''}`}>{n(h.unverified)}</td>{mode === 'month' && <td className="num">{n(h.days_submitted)}</td>}</tr>)}</tbody>
          </table>
        </div>}
      </>}

      {hub && <>
        <h3 className="wm-sub">{L('কর্মী অনুযায়ী', 'By person')}</h3>
        {s.people.length === 0 ? <Empty>{L('এই সময়ে কোনো রিপোর্ট বা খাতা নেই।', 'No reports or registers in this period.')}</Empty> :
        <div className="wm-scroll" tabIndex={0} role="region" aria-label={L('কর্মী অনুযায়ী SFC রিপোর্ট', 'SFC report by person')}>
          <table className="wm-tbl sfc-tbl">
            <thead><tr><th scope="col" className="pri">{L('কর্মী', 'Person')}</th>
              <th scope="col" className="num">{L('SFC দিয়েছেন', 'SFC yes')}</th><th scope="col" className="num">{L('SFC দেননি', 'SFC no')}</th><th scope="col" className="num">{L('ছুটি', 'Leave')}</th>
              <th scope="col" className="num">{L('উপস্থিত', 'Present')}</th><th scope="col" className="num">{L('দেরি', 'Late')}</th><th scope="col" className="num">{L('না জানিয়ে দেরি', 'Late, untold')}</th>
              <th scope="col" className="num">{L('অনুপস্থিত', 'Absent')}</th><th scope="col" className="num">{L('না জানিয়ে অনুপস্থিত', 'Absent, untold')}</th></tr></thead>
            <tbody>{s.people.map(p => <tr key={p.employee_id}><th scope="row" className="pri"><Who name={p.name} code={p.code} position={p.position} /></th>
              <td className="num">{n(p.sfc_yes)}</td><td className={`num${p.sfc_no ? ' warn' : ''}`}>{n(p.sfc_no)}</td><td className="num">{n(p.sfc_leave)}</td>
              <td className="num">{n(p.present)}</td><td className="num">{n(p.late)}</td><td className={`num${p.late_uninformed ? ' bad' : ''}`}>{n(p.late_uninformed)}</td>
              <td className="num">{n(p.absent)}</td><td className={`num${p.unauthorized ? ' bad' : ''}`}>{n(p.unauthorized)}</td></tr>)}</tbody>
          </table>
        </div>}
      </>}

      <h3 className="wm-sub">{L('বিশেষ তালিকা — দেরি, না জানিয়ে আসা ও অনুপস্থিতি', 'Exception list — late, untold and absent')}</h3>
      <div className="wm-chips" role="group" aria-label={L('ধরন', 'Kind')}>
        <button type="button" className={`wm-chip${kind === 'all' ? ' on' : ''}`} aria-pressed={kind === 'all'} onClick={() => setKind('all')}>{L('সব', 'All')}<b className="plain">{n(s.exceptions.length)}</b></button>
        {(Object.keys(SFC_EXCEPTION) as SfcExceptionKind[]).map(k => <button key={k} type="button" className={`wm-chip${kind === k ? ' on' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}>
          {L(SFC_EXCEPTION[k].bn, SFC_EXCEPTION[k].en)}<b className="plain">{n(kinds.get(k) ?? 0)}</b></button>)}
      </div>
      {shownEx.length === 0 ? <Empty>{L('এই তালিকায় কেউ নেই।', 'Nobody on this list.')}</Empty> :
      <div className="wm-scroll" tabIndex={0} role="region" aria-label={L('বিশেষ তালিকা', 'Exception list')}>
        <table className="wm-tbl sfc-tbl">
          <thead><tr><th scope="col">{L('তারিখ', 'Date')}</th>{!hub && <th scope="col">{L('হাব', 'Hub')}</th>}<th scope="col" className="pri">{L('কর্মী', 'Person')}</th>
            <th scope="col">{L('ধরন', 'Kind')}</th><th scope="col">{L('কর্মীর রিপোর্ট', 'Staff report')}</th><th scope="col">{L('আসার সময় / মন্তব্য', 'Arrival / note')}</th></tr></thead>
          <tbody>{shownEx.map((x, i) => <tr key={`${x.employee_id}-${x.date}-${x.kind}-${i}`}>
            <td>{fmtDay(x.date, lang)}</td>{!hub && <td>{x.hub}</td>}<th scope="row" className="pri"><Who name={x.name} code={x.code} /></th>
            <td><Badge tone={SFC_EXCEPTION[x.kind].tone}>{L(SFC_EXCEPTION[x.kind].bn, SFC_EXCEPTION[x.kind].en)}</Badge></td>
            <td>{x.answer ? L(SFC_ANSWER[x.answer].bn, SFC_ANSWER[x.answer].en) : <span className="muted">{L('রিপোর্ট নেই', 'none')}</span>}</td>
            <td className="wm-wrap">{[x.late_time, x.note].filter(Boolean).join(' · ') || '—'}</td></tr>)}</tbody>
        </table>
      </div>}
    </>}
  </Section>
}
