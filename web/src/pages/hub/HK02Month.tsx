// HK-02 final — the monthly attendance register: a total for every kind of attendance and leave, the hub's colour calendar,
// and every person's days in colour. Only submitted (final) days count. Reads att_month_sheet; writes nothing.
import { addDays } from '../../lib/dailyAccounts'
import { att, LIVE_MONTH, type MonthKind, type MonthTotals } from '../../lib/attSheet'
import { useLiveLoad, wfFriendly } from '../../lib/workforce'
import { fmtDay, fmtWeekday, Loading, monthEnd, monthName, monthStart, prevMonth } from '../workforce/shared'

type LFn = (bn: string, en: string) => string
type Lng = 'bn' | 'en'

/** One look for every kind of day: the letter, the colour class and the words. */
export const KIND: Record<Exclude<MonthKind, 'pending_leave'>, { cls: string; ch: string; bn: string; en: string }> = {
  '': { cls: 'blank', ch: '·', bn: 'খাতা নেই', en: 'no register' },
  present: { cls: 'p', ch: 'উ', bn: 'উপস্থিত', en: 'present' },
  late: { cls: 'l', ch: 'দে', bn: 'দেরিতে', en: 'late' },
  half_day: { cls: 'h', ch: 'অ', bn: 'অর্ধদিবস', en: 'half day' },
  absent: { cls: 'a', ch: 'অনু', bn: 'অনুপস্থিত', en: 'absent' },
  unauthorized: { cls: 'u', ch: 'না', bn: 'না জানিয়ে অনুপস্থিত', en: 'absent without telling' },
  leave: { cls: 'v', ch: 'ছু', bn: 'পেইড ছুটি', en: 'paid leave' },
  holiday: { cls: 'g', ch: 'সা', bn: 'সাধারণ ছুটি', en: 'general holiday' },
  weekly_off: { cls: 'w', ch: 'সাপ্ত', bn: 'সাপ্তাহিক ছুটি', en: 'weekly off' },
  unchecked: { cls: 'q', ch: '?', bn: 'যাচাই বাকি', en: 'not checked' },
}
const KEY_ORDER = ['present', 'late', 'half_day', 'absent', 'unauthorized', 'leave', 'holiday', 'weekly_off', 'unchecked'] as const
const kindOf = (k: MonthKind) => KIND[k === 'pending_leave' ? 'unchecked' : k] ?? KIND['']

export function MonthView({ hub, month, today, onMonth, onDay, lang, n, L }: {
  hub: string; month: string; today: string; onMonth: (m: string) => void; onDay: (d: string) => void
  lang: Lng; n: (v: number | string) => string; L: LFn
}) {
  const q = useLiveLoad(() => att.month(hub, month), [hub, month], LIVE_MONTH)
  const data = q.data
  const current = monthStart(today)
  const next = monthStart(addDays(monthEnd(month), 1))
  const submitted = new Set((data?.days ?? []).filter(d => d.status === 'submitted').map(d => d.date))
  const drafts = (data?.days ?? []).filter(d => d.status === 'draft').length
  const total = (t: Partial<MonthTotals> | undefined, k: typeof KEY_ORDER[number]) => (t as Record<string, number> | undefined)?.[k] ?? 0

  return <>
    <section className="panel hk02-head">
      <div className="hk02-datebar">
        <button type="button" className="secondary hk02-btn hk02-step" aria-label={L('আগের মাস', 'Previous month')} onClick={() => onMonth(prevMonth(month))}>‹</button>
        <label className="hk02-date">
          <span className="visually-hidden">{L('মাস', 'Month')}</span>
          <input type="month" value={month.slice(0, 7)} max={current.slice(0, 7)}
            onChange={e => { if (/^\d{4}-\d{2}$/.test(e.target.value) && `${e.target.value}-01` <= current) onMonth(`${e.target.value}-01`) }} aria-label={L('মাস বদলান', 'Change month')} />
        </label>
        <button type="button" className="secondary hk02-btn hk02-step" aria-label={L('পরের মাস', 'Next month')} disabled={next > current} onClick={() => onMonth(next)}>›</button>
        <strong className="hk02-monthname">{monthName(month, lang)}</strong>
      </div>
      <p className="muted small">{L('শুধু জমা দেওয়া (চূড়ান্ত) দিনগুলো মাসিক খাতায় গোনা হয়।', 'Only submitted (final) days count in the monthly register.')}
        {data && <> {L(`চূড়ান্ত ${n(submitted.size)} দিন`, `${submitted.size} final days`)}{drafts > 0 ? ` · ${L(`খসড়া ${n(drafts)} দিন`, `${drafts} draft days`)}` : ''}</>}</p>
      <ul className="hk02-key small" aria-label={L('রঙের মানে', 'Colour key')}>
        {KEY_ORDER.map(k => <li key={k}><span className={`hk02-cell ${KIND[k].cls}`} aria-hidden="true">{KIND[k].ch}</span>{L(KIND[k].bn, KIND[k].en)}</li>)}
      </ul>
    </section>

    {q.error && !data ? <p className="da-error" role="alert">{wfFriendly(q.error)}</p> : !data ? <Loading /> : <>
      {data.summary && <section className="panel hk02-head" aria-label={L('মাসের মোট', 'Month totals')}>
        <h3>{L('এই মাসে হাবের মোট', 'The hub this month')}</h3>
        <dl className="hk02-totals">
          {KEY_ORDER.map(k => <div key={k} className={`hk02-total ${KIND[k].cls}${total(data.summary, k) === 0 ? ' zero' : ''}`}>
            <dt>{L(KIND[k].bn, KIND[k].en)}</dt><dd>{n(total(data.summary, k))}</dd></div>)}
        </dl>
      </section>}

      {data.by_date && data.by_date.length > 0 && <section className="panel hk02-head">
        <h3>{L('তারিখ অনুযায়ী ক্যালেন্ডার', 'Calendar by date')}</h3>
        <ol className="hk02-cal" aria-label={L('মাসের দিনগুলো', 'Days of the month')}>
          {Array.from({ length: new Date(`${data.by_date[0].date}T00:00:00Z`).getUTCDay() }, (_, i) => <li key={`pad${i}`} className="pad" aria-hidden="true" />)}
          {data.by_date.map(d => {
            const fin = d.status === 'submitted'
            return <li key={d.date}><button type="button" className={`hk02-day${fin ? ' final' : d.status === 'draft' ? ' draft' : ' none'}`}
              aria-label={`${fmtDay(d.date, lang)} ${fmtWeekday(d.date, lang)}: ${fin
                ? L(`উপস্থিত ${d.present}, দেরিতে ${d.late}, অনুপস্থিত ${d.absent + d.unauthorized}, ছুটি ${d.off}`, `present ${d.present}, late ${d.late}, absent ${d.absent + d.unauthorized}, off ${d.off}`)
                : d.status === 'draft' ? L('খসড়া', 'draft') : L('খাতা নেই', 'no register')}`}
              onClick={() => onDay(d.date)}>
              <small>{n(Number(d.date.slice(8)))}</small>
              {fin && <span className="hk02-dots" aria-hidden="true">
                {d.present + d.half_day > 0 && <i className="p">{n(d.present + d.half_day)}</i>}
                {d.late > 0 && <i className="l">{n(d.late)}</i>}
                {d.absent + d.unauthorized > 0 && <i className="a">{n(d.absent + d.unauthorized)}</i>}
                {d.off > 0 && <i className="v">{n(d.off)}</i>}
              </span>}
            </button></li>
          })}
        </ol>
      </section>}

      {data.people.length === 0 ? <p className="notice" role="status">{L('এই মাসে খাতায় কোনো কর্মী নেই।', 'No staff on the register this month.')}</p>
        : <div className="hk02-list hk02-month-list">
          {data.people.map(p => <article key={p.employee_id} className="panel hk02-card">
            <header className="hk02-who"><div><h3>{p.name} {p.code && <span className="muted small">· {p.code}</span>}</h3>
              {p.position && <p className="muted small">{p.position}</p>}</div>
              <p className="small hk02-tally"><b>{n(p.totals?.attended ?? p.present)}</b> {L('হাজির', 'attended')}
                {p.de_duty_days != null && p.de_duty_days > 0 && <> · <b data-testid="de-duty-days">{n(p.de_duty_days)}</b> {L('ডাটা এন্ট্রি ডিউটির দিন', 'data entry duty days')}</>}</p></header>
            {p.totals && <dl className="hk02-totals compact">
              {KEY_ORDER.map(k => <div key={k} className={`hk02-total ${KIND[k].cls}${total(p.totals, k) === 0 ? ' zero' : ''}`}>
                <dt>{L(KIND[k].bn, KIND[k].en)}</dt><dd>{n(total(p.totals, k))}</dd></div>)}
            </dl>}
            <div className="hk02-days" role="group" aria-label={L('দিনভিত্তিক হাজিরা', 'Day by day')}>
              {data.dates.map((d, i) => {
                const k = (p.marks?.[i] ?? '') as MonthKind
                const m = kindOf(k)
                return <button key={d} type="button" className={`hk02-cell ${m.cls}${submitted.has(d) ? '' : ' open'}`}
                  aria-label={`${fmtDay(d, lang)} ${fmtWeekday(d, lang)}: ${L(m.bn, m.en)}`} title={`${fmtDay(d, lang)} — ${L(m.bn, m.en)}`}
                  onClick={() => onDay(d)}><small>{n(Number(d.slice(8)))}</small><b>{m.ch}</b></button>
              })}
            </div>
          </article>)}
        </div>}
    </>}
  </>
}
