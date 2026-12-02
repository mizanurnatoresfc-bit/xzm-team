import { useState } from 'react'
import { addDays, todayDhaka } from '../../lib/dailyAccounts'
import { usePrefs } from '../../lib/prefs'
import { useLiveLoad, wf, wfFriendly, type PendingMonthDay } from '../../lib/workforce'
import { Field } from '../accounts/ui'
import { fmtDay, monthStart, prevMonth, WmTable, type WCol } from '../workforce/shared'

type Row = { date: string; pending?: PendingMonthDay }
type NumKey = Exclude<keyof PendingMonthDay, 'date' | 'state' | 'locked'>

/** HK-FINAL-02: the month is counted against the MAIN duty roster of each day (same roster as the day lock). */
export function PendingMonthReport({ hub, archive }: { hub: string; archive: boolean }) {
  const { L, n, lang } = usePrefs()
  const today = todayDhaka()
  const current = monthStart(today)
  const previous = prevMonth(current)
  const [month, setMonth] = useState(current)
  const query = useLiveLoad(() => wf.pendingMonth(hub, month), [hub, month])
  const records = new Map(query.data?.map(day => [day.date, day]))
  const rows: Row[] = []
  for (let date = month; date <= today && monthStart(date) === month; date = addDays(date, 1)) {
    rows.push({ date, pending: records.get(date) })
  }
  // a database without HK-FINAL-02 sends rows without roster keys: keep the old five columns only
  const dutyBased = !(query.data ?? []).some(day => day.roster === undefined)

  const stateLabel = (day?: PendingMonthDay): string => {
    if (!day) return L('দায়িত্ব নেই', 'No duty')
    switch (day.state) {
      case 'locked': return L('লক', 'Locked')
      case 'complete': return L('সম্পন্ন', 'Complete')
      case 'open': return L('বাকি আছে', 'Open')
      case 'no_roster': return L('দায়িত্ব তালিকা নেই', 'No roster')
      default: return '—'
    }
  }
  const dutyCols: ReadonlyArray<readonly [NumKey, string]> = [
    ['roster', L('দায়িত্বে', 'On duty')],
    ['on_leave', L('ছুটিতে', 'On leave')],
    ['reported', L('জমা দিয়েছেন (দায়িত্ব)', 'Reported (duty)')],
    ['approved_duty', L('অনুমোদিত (দায়িত্ব)', 'Approved (duty)')],
    ['returned_duty', L('সংশোধনে', 'Correction')],
    ['missing', L('জমা বাকি', 'Missing')],
  ]
  const numeric: ReadonlyArray<readonly [NumKey, string]> = [
    ...(dutyBased ? dutyCols : []),
    ['submissions', L('মোট জমা', 'Submitted')],
    ['submitted_count', L('জমা পেন্ডিং', 'Submitted pending')],
    ['approvals', L('অনুমোদিত জমা', 'Approved submissions')],
    ['approved_count', L('অনুমোদিত পেন্ডিং', 'Approved pending')],
    ['returned', L('ফেরত', 'Returned')],
  ]
  const cols: WCol<Row>[] = [
    { key: 'date', label: L('তারিখ', 'Date'), primary: true, cell: row => fmtDay(row.date, lang), text: row => row.date },
    ...(dutyBased ? [{
      key: 'state', label: L('অবস্থা', 'State'),
      cell: (row: Row) => <span className={`hk-mstate hk-mstate-${row.pending?.state ?? 'none'}`}>{stateLabel(row.pending)}</span>,
      text: (row: Row) => stateLabel(row.pending),
    }] : []),
    ...numeric.map(([key, label]): WCol<Row> => ({
      key, label, num: true,
      cell: row => row.pending?.[key] == null ? '—' : n(row.pending[key] as number),
      text: row => (row.pending?.[key] as number | null | undefined) ?? null,
    })),
  ]
  const title = L('মাসিক পেন্ডিং রিপোর্ট', 'Monthly pending report')
  const sum = (key: NumKey) => (query.data ?? []).reduce((total, day) => total + Number(day[key] ?? 0), 0)
  const days = query.data ?? []
  const noRoster = days.filter(day => day.state === 'no_roster').length
  const openDays = days.filter(day => day.state === 'open').length

  return <section className="wm-sec">
    <Field label={L('মাস', 'Month')}>
      {archive ? <input type="month" value={month.slice(0, 7)} max={current.slice(0, 7)}
        onChange={event => {
          const value = event.target.value
          if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value <= current.slice(0, 7)) setMonth(monthStart(value))
        }} /> : <select value={month} onChange={event => setMonth(event.target.value)}>
        <option value={current}>{L('চলতি মাস', 'Current month')}</option>
        <option value={previous}>{L('আগের মাস', 'Previous month')}</option>
      </select>}
    </Field>
    {dutyBased ? <>
      <p className="muted">{L('প্রতিদিনের হিসাব সেই দিনের মূল দায়িত্ব-তালিকা অনুযায়ী (ছুটি বাদ)। প্রত্যেকের সর্বশেষ জমা ধরা হয়েছে।',
        'Each day is counted against that day’s main duty roster (approved leave excused), using each worker’s latest submission.')}</p>
      <div className="hk-mtotals" role="group" aria-label={L('মাসের সারাংশ', 'Month summary')}>
        <span><b>{n(sum('missing'))}</b> {L('জমা বাকি', 'missing')}</span>
        <span><b>{n(sum('returned_duty'))}</b> {L('সংশোধনে', 'in correction')}</span>
        <span><b>{n(openDays)}</b> {L('দিন অসম্পূর্ণ', 'open days')}</span>
        {noRoster > 0 && <span className="hk-mtotals-warn"><b>{n(noRoster)}</b> {L('দিন দায়িত্ব তালিকা ছাড়া', 'days without roster')}</span>}
      </div>
    </> : <p className="muted">{L('প্রতিদিন কর্মীর সর্বশেষ জমা ধরা হয়েছে।', 'Each day uses each worker’s latest submission.')}</p>}
    {query.error ? <p role="alert">{wfFriendly(query.error)}</p>
      : query.loading ? <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
        : <WmTable rows={rows} cols={cols} rowKey={row => row.date} title={title} file={`pending-${month.slice(0, 7)}`} grid />}
  </section>
}
