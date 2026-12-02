// HK-02 final — the three main buttons of an attendance line (present / late / absent), what sits inside "absent",
// and the line that says when the person came. The rules stay in the database; this only shapes the choice.
import { Icon } from '../../components/Icon'
import { arrivalWords, clockShort, dhakaHHMM } from '../../lib/attClock'
import type { HubTimes, LineValue, SheetPerson } from '../../lib/attSheet'
import { ABSENT_SUBS, absentSubOf, mainOf, patchForAbsentSub, patchForMain, takesAppDate, type MainKind } from '../../lib/attLine'

type LFn = (bn: string, en: string) => string
type Lng = 'bn' | 'en'

const MAIN: Array<{ key: MainKind; bn: string; en: string; tone: string }> = [
  { key: 'present', bn: 'উপস্থিত', en: 'Present', tone: 'ok' }, { key: 'late', bn: 'দেরিতে', en: 'Late', tone: 'warn' }, { key: 'absent', bn: 'অনুপস্থিত', en: 'Absent', tone: 'bad' },
]

/** "হাবে এসেছেন — সকাল ৯:০২ মিনিটে" from the person's own online mark, and what the hub's time made of it. */
export function ArrivalNote({ person, value, times, lang, L }: { person: SheetPerson; value: LineValue; times?: HubTimes; lang: Lng; L: LFn }) {
  const mark = person.mark
  if (!mark) {
    if (value.final_status === 'leave' || value.final_status === 'holiday' || value.final_status === 'weekly_off') return null
    return <p className="hk02-arrive none"><Icon name="clock" size={14} /> {L('অনলাইনে হাজিরা দেননি', 'No online attendance')}</p>
  }
  if (mark.kind !== 'present') return null
  const when = arrivalWords(mark.marked_at, lang)
  const auto = value.auto_status
  return <p className={`hk02-arrive ${auto === 'late' ? 'late' : 'ok'}`}>
    <Icon name="clock" size={14} /> <span>{L('হাবে এসেছেন —', 'Came to the hub —')} <b>{when ?? '—'}</b></span>
    {times?.set && auto && <small>{auto === 'late'
      ? L(` · অটো: দেরিতে (সীমা ${clockShort(times.limit, 'bn')})`, ` · auto: late (limit ${clockShort(times.limit, 'en')})`)
      : L(' · অটো: উপস্থিত', ' · auto: present')}</small>}
  </p>
}

/** The three main buttons; inside "absent": the five kinds; the late time and the application date where they apply. */
export function StatusPicker({ person, value, editable, today, onPatch, L }: {
  person: SheetPerson; value: LineValue; editable: boolean; today: string; onPatch: (p: Partial<LineValue>) => void; L: LFn
}) {
  const main = mainOf(value)
  const sub = absentSubOf(value)
  const half = value.final_status === 'half_day'
  return <>
    <fieldset className="hk02-main" disabled={!editable}>
      <legend className="visually-hidden">{L('হাজিরা', 'Attendance')}</legend>
      {MAIN.map(o => <button key={o.key} type="button" aria-pressed={main === o.key}
        className={`hk02-pill hk02-bigpill tone-${o.tone}${main === o.key ? ' on' : ''}`}
        onClick={() => onPatch(patchForMain(o.key, person.mark, dhakaHHMM))}>{L(o.bn, o.en)}</button>)}
    </fieldset>

    {main === 'present' && <label className="hk02-row hk02-check"><input type="checkbox" disabled={!editable} checked={half}
      onChange={e => onPatch({ final_status: e.target.checked ? 'half_day' : 'present' })} /><span>{L('অর্ধদিবস', 'Half day')}</span></label>}

    {value.final_status === 'late' && <label className="hk02-row">
      <span>{L('আসার সময়', 'Arrival time')}</span>
      <input type="time" value={value.late_time ?? ''} disabled={!editable} onChange={e => onPatch({ late_time: e.target.value || null })} />
    </label>}

    {main === 'absent' && <fieldset className="hk02-sub" disabled={!editable}>
      <legend className="small muted">{L('অনুপস্থিতির ধরন', 'Kind of absence')}</legend>
      {ABSENT_SUBS.map(o => <button key={o.key} type="button" aria-pressed={sub === o.key}
        className={`hk02-pill tone-${o.key === 'unauthorized' ? 'bad' : o.key === 'paid_leave' ? 'info' : 'neutral'}${sub === o.key ? ' on' : ''}`}
        onClick={() => onPatch(patchForAbsentSub(o.key))}>{L(o.bn, o.en)}</button>)}
    </fieldset>}

    {/* a paid leave (no approved leave in the system): the date the person applied for it in the outside company */}
    {value.final_status === 'leave' && !value.leave_ref && <>
      <label className="hk02-row"><span>{L('কোম্পানিতে ছুটির আবেদনের তারিখ (প্রযোজ্য হলে)', 'Date applied for the leave in the company (if any)')}</span>
        <input type="date" max={today} value={value.absence_app_date ?? ''} disabled={!editable} onChange={e => onPatch({ absence_app_date: e.target.value || null })} /></label>
      <label className="hk02-row"><span>{L('আবেদন নম্বর (ঐচ্ছিক)', 'Application no. (optional)')}</span>
        <input type="text" maxLength={60} value={value.absence_app_ref ?? ''} disabled={!editable} onChange={e => onPatch({ absence_app_ref: e.target.value || null })} /></label>
    </>}
    {value.final_status === 'leave' && value.leave_ref && <p className="muted small">{L('অনুমোদিত ছুটি', 'Approved leave')}: {value.leave_ref}</p>}
    {!takesAppDate(value) && value.final_status === 'absent' && <p className="muted small">{L('না জানিয়ে অনুপস্থিত — কর্মীকে কারণ জিজ্ঞাসা করা হবে।', 'Absent without telling — the staff member is asked why.')}</p>}
  </>
}
