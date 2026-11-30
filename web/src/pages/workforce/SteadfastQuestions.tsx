// The manager's questions on one line of the attendance register (HK-02), shared by the writing page and the older register page.
//   present / late / half day : "Did the person give attendance online on Steadfast Courier?"  yes / no — no → the application date
//   absent                    : "Did the person apply online on Steadfast Courier?"  yes → the application date;
//                               no → the application has to be made: the day's date is chosen and the person is asked (and replies)
//   late                      : "Did the person tell beforehand?"  no → the person is asked for the reason and replies
// The answers go to the existing columns (online_marked, absence_app_date, absence_app_ref) and late_informed; nothing here
// is a leave application system.
import { Icon } from '../../components/Icon'
import { usePrefs } from '../../lib/prefs'
import { isPresentLike, onlineAnswer, type LineValue, type SheetPerson } from '../../lib/attSheet'
import '../../steadfast.css'

function YesNo({ value, onPick, label, disabled }: { value: boolean | null; onPick: (b: boolean) => void; label: string; disabled: boolean }) {
  const { L } = usePrefs()
  return <div className="st-yn" role="group" aria-label={label}>
    <button type="button" className={`st-pill tone-ok${value === true ? ' on' : ''}`} aria-pressed={value === true} disabled={disabled} onClick={() => onPick(true)}>{L('হ্যাঁ', 'Yes')}</button>
    <button type="button" className={`st-pill tone-bad${value === false ? ' on' : ''}`} aria-pressed={value === false} disabled={disabled} onClick={() => onPick(false)}>{L('না', 'No')}</button>
  </div>
}

export function SteadfastQuestions({ person, value, today, workDate, edit, onChange, withUnauthorized = true }: {
  person: SheetPerson; value: LineValue; today: string; workDate: string; edit: boolean; onChange: (patch: Partial<LineValue>) => void
  /** the older register page has the "absent without telling" box here; the HK-02 page has it as a button inside "absent" */
  withUnauthorized?: boolean
}) {
  const { L } = usePrefs()
  const status = value.final_status
  const dateField = (label: string, help?: string) => <>
    <label className="st-row"><span>{label}</span>
      <input type="date" max={today} value={value.absence_app_date ?? ''} disabled={!edit} onChange={e => onChange({ absence_app_date: e.target.value || null })} /></label>
    {help && <p className="st-help"><Icon name="alert" size={14} /> {help}</p>}
    <label className="st-row"><span>{L('আবেদন নম্বর (ঐচ্ছিক)', 'Application no. (optional)')}</span>
      <input type="text" maxLength={60} value={value.absence_app_ref ?? ''} disabled={!edit} onChange={e => onChange({ absence_app_ref: e.target.value || null })} /></label>
  </>

  if (isPresentLike(status)) {
    const online = onlineAnswer(person, value)
    return <>
      {status === 'late' && <div className="st-q"><b>{L('আগে জানিয়েছেন?', 'Did they tell beforehand?')}</b>
        <YesNo value={value.late_informed ?? null} disabled={!edit} label={L('আগে জানিয়েছেন কি না', 'Told beforehand or not')} onPick={b => onChange({ late_informed: b })} />
        {value.late_informed === false && <p className="st-help"><Icon name="alert" size={14} /> {L('জমা দিলে কর্মীর কাছে কারণ জিজ্ঞাসা যাবে — কর্মী রিপ্লাই দেবেন।', 'After you submit, the staff member is asked the reason and replies.')}</p>}</div>}
      <div className="st-q"><b>{L('Steadfast Courier-এ অনলাইন হাজিরা দিয়েছেন?', 'Did they give attendance online on Steadfast Courier?')}</b>
        <YesNo value={online} disabled={!edit} label={L('অনলাইন হাজিরা', 'Online attendance')}
          onPick={b => onChange({ online_marked: b, ...(b ? { absence_app_date: null, absence_app_ref: null } : {}) })} />
        {online === false && dateField(L('না দিলে — আবেদনের তারিখ', 'If not — the application date'))}</div>
    </>
  }

  if (status === 'absent') {
    const applied = value.online_marked ?? null
    return <>
      {withUnauthorized && <label className="st-row st-check"><input type="checkbox" disabled={!edit} checked={value.unauthorized}
        onChange={e => onChange({ unauthorized: e.target.checked, ...(e.target.checked ? { online_marked: null, absence_app_date: null, absence_app_ref: null, absence_reason: null } : {}) })} />
        <span>{L('না জানিয়ে অনুপস্থিত (কারণ অজানা)', 'Absent without telling (reason unknown)')}</span></label>}
      {!value.unauthorized && <div className="st-q"><b>{L('Steadfast Courier-এ অনলাইনে আবেদন করেছেন?', 'Did they apply online on Steadfast Courier?')}</b>
        <YesNo value={applied} disabled={!edit} label={L('অনলাইনে আবেদন', 'Online application')}
          onPick={b => onChange({ online_marked: b, absence_app_date: b ? (value.online_marked === false ? null : value.absence_app_date) : (workDate <= today ? workDate : today) })} />
        {applied === true && dateField(L('আবেদনের তারিখ', 'Application date'))}
        {applied === false && dateField(L('সেই দিনের তারিখ', "That day's date"),
          L('আবেদন করতে হবে — জমা দিলে কর্মীর কাছে প্রশ্ন যাবে, কর্মী রিপ্লাই দেবেন।', 'The application has to be made — after you submit, the staff member is asked and replies.'))}</div>}
    </>
  }
  return null
}
