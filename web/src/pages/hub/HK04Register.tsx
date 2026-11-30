// HK-04 — the main register: the month (per person and per date, the four totals apart) and the older days.
// A month's merchant number is the SUM of the daily merchant numbers. Only approved / manager-written rows are counted; waiting rows are shown aside.
import { Icon } from '../../components/Icon'
import { addDays } from '../../lib/dailyAccounts'
import { hk04, LIVE, type MonthRow, type Range } from '../../lib/hk04'
import { DAY_META, FIELDS, FIELD_LABEL, monthSpan } from '../../lib/hk04Rules'
import { useLiveLoad, wfFriendly } from '../../lib/workforce'
import { Badge } from '../accounts/ui'
import { Loading, fmtDay, fmtWeekday, monthName, monthStart, prevMonth } from '../workforce/shared'
import type { Fmt, LFn, Lng } from './HK04Rider'

export function MonthView({ hub, month, today, onMonth, onDay, lang, n, L }: {
  hub: string; month: string; today: string; onMonth: (m: string) => void; onDay: (d: string) => void; lang: Lng; n: Fmt; L: LFn
}) {
  const { from, to } = monthSpan(month, today)
  const q = useLiveLoad<Range>(() => hk04.range(hub, from, to), [hub, from, to], LIVE)
  const r = q.data
  const isNow = month.slice(0, 7) === today.slice(0, 7)
  const next = (() => { const d = new Date(`${month.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 10) })()
  return <>
    <section className="panel hk4-head">
      <div className="hk4-datebar">
        <button type="button" className="hk4-btn" aria-label={L('আগের মাস', 'Previous month')} onClick={() => onMonth(prevMonth(month))}><Icon name="back" size={16} /></button>
        <label className="hk4-date"><span className="visually-hidden">{L('মাস', 'Month')}</span>
          <input type="month" value={month.slice(0, 7)} max={today.slice(0, 7)} onChange={e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) onMonth(`${e.target.value}-01`) }} /></label>
        <strong>{monthName(month, lang)}</strong>
        <button type="button" className="hk4-btn" disabled={isNow} aria-label={L('পরের মাস', 'Next month')} onClick={() => onMonth(monthStart(next))}><Icon name="chev" size={16} /></button>
      </div>
      <p className="muted small">{L('মাসের মার্চেন্ট সংখ্যা = প্রতিদিনের মার্চেন্ট সংখ্যার যোগফল। শুধু অনুমোদিত বা ম্যানেজারের লেখা এন্ট্রি গোনা হয়।', "A month's merchant number is the sum of the daily merchant numbers. Only approved or manager-written entries count.")}</p>
    </section>
    {q.error && !r ? <p className="da-error" role="alert">{wfFriendly(q.error)}</p> : !r ? <Loading /> : <>
      <section className="panel hk4-totals">
        <h3>{L('মাসের মোট', 'Month totals')} · {n(r.totals.entries)} {L('এন্ট্রি', 'entries')} · {n(r.totals.days)} {L('দিন', 'days')}</h3>
        <dl className="hk4-total-grid">{FIELDS.map(f => <div key={f}><dt>{L(FIELD_LABEL[f].bn, FIELD_LABEL[f].en)}</dt><dd>{n(r.totals[f])}</dd></div>)}</dl>
      </section>

      <section className="panel hk4-tablecard">
        <h3>{L('কর্মীভিত্তিক হিসাব', 'Per person')}</h3>
        {r.staff.length === 0 ? <p className="muted">{L('এই মাসে কোনো এন্ট্রি নেই।', 'No entries this month.')}</p>
          : <div className="hk4-scroll"><table className="hk4-table">
            <thead><tr><th>{L('নাম', 'Name')}</th><th>{L('দিন', 'Days')}</th>{FIELDS.map(f => <th key={f}>{L(FIELD_LABEL[f].bn, FIELD_LABEL[f].en)}</th>)}<th>{L('বাকি', 'Open')}</th></tr></thead>
            <tbody>{r.staff.map(s => <tr key={s.employee_id}><th scope="row">{s.name}</th><td>{n(s.days)}</td>{FIELDS.map(f => <td key={f}>{n(s[f])}</td>)}
              <td>{s.waiting + s.returned > 0 ? <Badge tone="warn">{n(s.waiting + s.returned)}</Badge> : '—'}</td></tr>)}</tbody>
            <tfoot><tr><th scope="row">{L('মোট', 'Total')}</th><td>{n(r.totals.entries)}</td>{FIELDS.map(f => <td key={f}>{n(r.totals[f])}</td>)}<td /></tr></tfoot>
          </table></div>}
      </section>

      <section className="panel hk4-tablecard">
        <h3>{L('তারিখভিত্তিক হিসাব', 'Per date')}</h3>
        <div className="hk4-scroll"><table className="hk4-table">
          <thead><tr><th>{L('তারিখ', 'Date')}</th><th>{L('অবস্থা', 'State')}</th>{FIELDS.map(f => <th key={f}>{L(FIELD_LABEL[f].bn, FIELD_LABEL[f].en)}</th>)}</tr></thead>
          <tbody>{r.days.map(d => <tr key={d.date}>
            <th scope="row"><button type="button" className="hk4-link" onClick={() => onDay(d.date)}>{fmtDay(d.date, lang)} <small className="muted">{fmtWeekday(d.date, lang)}</small></button></th>
            <td><Badge tone={DAY_META[d.state].tone}>{L(DAY_META[d.state].bn, DAY_META[d.state].en)}</Badge></td>
            {FIELDS.map(f => <td key={f}>{d.counts.approved > 0 ? n(d.totals[f]) : '—'}</td>)}</tr>)}</tbody>
        </table></div>
      </section>
    </>}
  </>
}

/** Older days: the last fourteen, and every month that holds anything. */
export function OldView({ hub, today, onDay, onMonth, lang, n, L }: {
  hub: string; today: string; onDay: (d: string) => void; onMonth: (m: string) => void; lang: Lng; n: Fmt; L: LFn
}) {
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, -i))
  const q = useLiveLoad<MonthRow[]>(() => hk04.months(hub), [hub], LIVE)
  return <>
    <section className="panel hk4-head">
      <h3>{L('গত ১৪ দিন', 'The last 14 days')}</h3>
      <p className="muted small">{L('একটি দিন বেছে সেদিনের খাতা খুলুন। বন্ধ হয়ে যাওয়া দিন শুধু দেখা যায়; সংশোধন লাগলে জোনাল ম্যানেজার কারণসহ খুলে দেবেন।', 'Pick a day to open its register. A closed day is view only; the zonal manager opens it with a reason.')}</p>
      <ul className="hk4-olddays">{days.map(d => <li key={d}><button type="button" className="hk4-pill" onClick={() => onDay(d)}>{fmtDay(d, lang)} <small className="muted">{fmtWeekday(d, lang)}</small></button></li>)}</ul>
    </section>
    <section className="panel hk4-head">
      <h3>{L('সব মাসের খাতা', 'Every month')}</h3>
      {q.error && !q.data ? <p className="da-error" role="alert">{wfFriendly(q.error)}</p> : !q.data ? <Loading />
        : q.data.length === 0 ? <p className="muted">{L('এখনো কোনো মাসে এন্ট্রি নেই।', 'No month holds an entry yet.')}</p>
        : <ul className="hk4-months">{q.data.map(m => <li key={m.month}><button type="button" className="hk4-month" onClick={() => onMonth(m.month)}>
          <b>{monthName(m.month, lang)}</b>
          <span className="small">{L(`${n(m.days)} দিন · পিকআপ ${n(m.pickup_parcels)}/${n(m.pickup_merchants)} · রিটার্ন ${n(m.return_parcels)}/${n(m.return_merchants)}`, `${m.days} days · pickup ${m.pickup_parcels}/${m.pickup_merchants} · return ${m.return_parcels}/${m.return_merchants}`)}</span>
          {m.waiting > 0 && <Badge tone="warn">{L(`${n(m.waiting)}টি বাকি`, `${m.waiting} open`)}</Badge>}</button></li>)}</ul>}
    </section>
  </>
}
