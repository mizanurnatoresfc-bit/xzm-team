import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useAuth } from '../../auth/AuthProvider'
import { usePrefs } from '../../lib/prefs'
import { backgroundOk, supabase } from '../../lib/supabase'
import { saveWorkHub, useWorkHub } from '../../lib/workHub'
import { dataEntryHub } from '../../lib/workScope'
import { attendanceCard, attendanceSourceNames, canAppointAnotherHead, decidableStates, levelNames, reportReviewBlock, type EntryLevel } from '../../lib/dataEntryOps'
import { roundLabel, slotName, type Checkpoint } from '../../lib/dataEntryPart2'
import { ForecastRuleSetting, ReportPlanSetting, SmartLive, SmartPickupSetting, useReportPlan } from './SmartLive'
import { DutyBoard } from './Duties'
import { OwnOps, OwnRounds, ReportForm, useOpsMine, usePoints } from './OwnOps'
import { Modal, useLoad } from '../accounts/ui'
import { SettingBlock } from './part2Shared'
import { TargetExplanation, useOwnDataEntryTargets } from './DataEntryTargets'
import { FairnessAndChecks, MyPerformance, PerformanceHistory } from './PerformancePanels'
import { StaffHero } from './StaffHero'
import './data-entry.css'

// DE-SET-01: four pages. Today's activity (live control + the day's reports and checks) · My team (one row per person) ·
// Performance · Settings and modes (standing hub and zone settings). The old Work, Targets, Reports and Updates paths redirect.
export const dataEntryPages = {
  live: ['আজকের কার্যক্রম', 'Today’s activity'],
  team: ['আমার টিম', 'My team'],
  performance: ['পারফরম্যান্স', 'Performance'],
  settings: ['সেটিং ও মোড', 'Settings and modes'],
} as const
// which sections each panel shows (the sections keep the names they always had). `work` is the day's reports panel inside Today's activity.
const pageSections: Record<keyof typeof dataEntryPages | 'work', string[]> = {
  live: ['live'], work: ['reports', 'updates'], team: ['team'], performance: ['performance'], settings: [],
}
export type EntryPage = keyof typeof dataEntryPages
type PanelPage = keyof typeof pageSections

type Choice = { id: string; name: string }
type FieldValue = string | number | boolean | null
type Values = Record<string, FieldValue>
type TeamRow = Choice & { attendance: string | null; attendance_source?: string | null; level?: EntryLevel | null; expected: number | null; remaining: number | null; completed: number | null; limit: number | null }
type Report = { member_id: string; name: string; slot: number; attempted: number; merchants: number | null; entry_minutes: number | null; note: string; correct: number | null; reviewed_at: string | null; level?: EntryLevel | null; returned_at?: string | null; return_note?: string | null; correction_count?: number }
type Duty = { id: string; member_id: string; name: string; kind: string; minutes: number; note: string; completed_at: string | null; approved_at: string | null }
type Update = { id: string; reporter: string; subject: string; kind: string; note: string; read_at: string | null; submitted_at: string }
type Performance = { member_id: string; name: string; accuracy: number | null; attempted: number; correct: number; merchants: number | null; verified_duties: number; verified_reports: number; senior_minutes: number; training_minutes: number; reference_count: number | null; reporting_note: string | null; collaboration_note: string | null; contribution_note: string | null; loading: number; big_parcel: number; assist: number; extra_entry: number }
type Opening = { date: string; parcels: number | null; merchants: number | null }
type Shift = {
  day: string; operating_day: string; running: boolean; can_review: boolean; can_assign: boolean; is_owner: boolean
  forecast: number | null; actual: number | null; unassigned: number | null
  reports?: Report[]; duties?: Duty[]; updates?: Update[]; team: TeamRow[]
  head_choices?: Choice[]; head?: { employee_id: string; verify_reports: boolean; assign_duties: boolean } | null
  heads?: { employee_id: string; name: string; verify_reports: boolean; assign_duties: boolean }[]
  independent?: boolean; shift_opened_at?: string | null; shift_opened_by?: string | null
  schedule?: Values; opening?: Opening[]; performance?: Performance[]
}
type OwnHub = Choice & { day: string; running: boolean; smart?: boolean; attendance: string | null; independent?: boolean; can_attend?: boolean; attendance_source?: string | null; shift_opened_at?: string | null; level?: EntryLevel | null; due_slots: number[]; last_attempted: number | null; last_minutes: number | null; colleagues: Choice[]; duties: Duty[] }
type Own = { hubs: OwnHub[]; heads: Choice[] }
type Action = (name: string, values: Values, date?: string) => Promise<void>
type Timing = {
  day: string; elapsed: number; open_minutes: number; running: boolean; starts_at: string; ends_at: string
  standing_start: string; office_start?: string | null; independent?: boolean; late_grace?: number; opened_at?: string | null; departure: string | null; next_day: string; next_departure: string | null
  checkpoints: Checkpoint[]; smart?: boolean
}

const dutyNames: Record<string, [string, string]> = {
  extra_entry: ['অতিরিক্ত এন্ট্রি', 'Extra entry'], big_parcel: ['বিগ পার্সেল', 'Big parcels'],
  loading: ['গাড়ি লোড', 'Vehicle loading'], assist: ['অন্য কর্মীকে সহযোগিতা', 'Help a colleague'],
  senior: ['সিনিয়র দায়িত্ব', 'Senior duty'], training: ['প্রশিক্ষণ', 'Training'], other: ['অন্যান্য দায়িত্ব', 'Other duty'],
}
const updateNames: Record<string,[string,string]> = {
  attendance: ['উপস্থিতি', 'Attendance'], duty: ['দায়িত্ব', 'Duties'], support: ['সহযোগিতা', 'Support'],
  good_work: ['ভালো কাজ', 'Good work'], issue: ['সমস্যা', 'Issue'],
}
const attendanceNames: Record<string,[string,string]> = {
  present: ['উপস্থিত', 'Present'], late: ['দেরিতে উপস্থিত', 'Late'], half_day: ['অর্ধদিবস', 'Half day'],
  absent: ['অনুপস্থিত', 'Absent'], leave: ['ছুটি', 'Leave'], off: ['অফ ডে', 'Off day'], pending: ['হাজিরা বাকি', 'Attendance pending'],
}
const stages: [string,string][] = [['শুরুর রিপোর্ট', 'Opening report'], ['অগ্রগতি রিপোর্ট', 'Progress report'], ['শেষ রিপোর্ট', 'Closing report']]

async function rpc<T>(name: string, args: Record<string, unknown> = {}) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new Error(error.message)
  return data as T
}

function action(hub: string, day: string, name: string, values: Values) {
  return rpc('data_entry_shift_action', { p_hub: hub, p_day: day, p_action: name, p_values: values })
}
const numberValue = (data: FormData, key: string) => {
  const value = String(data.get(key) ?? '').trim()
  return value ? Number(value) : null
}
const fieldValue = (data: FormData, key: string) => String(data.get(key) ?? '')

function ActionForm({ onSave, children, label, disabled = false }: { onSave: (data: FormData) => Promise<void>; children?: ReactNode; label?: string; disabled?: boolean }) {
  const { L } = usePrefs()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setSending(true)
    setError('')
    setSent(false)
    try { await onSave(data); setSent(true) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setSending(false) }
  }
  return <form onSubmit={submit}><fieldset className="data-entry-action" disabled={sending}>
    {children}
    <button type="submit" disabled={disabled}>{label ?? L('সংরক্ষণ করুন', 'Save')}</button>
    {error && <p className="da-error" role="alert">{error}</p>}
    {sent && <span role="status"> {L('সংরক্ষিত', 'Saved')}</span>}
  </fieldset></form>
}
function Choose({ name, label, choices, value }: { name: string; label: string; choices: Choice[]; value?: string }) {
  return <label className="data-entry-field">{label}
    <select name={name} required defaultValue={value ?? ''}><option value="">—</option>
      {choices.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
}
function Count({ name, label, value, max = 100000, min = 0, optional = false }: {
  name: string; label: string; value?: number | null; max?: number; min?: number; optional?: boolean
}) {
  return <label className="data-entry-field">{label}
    <input type="number" name={name} min={min} max={max} required={!optional} defaultValue={value ?? ''} />
  </label>
}
function Notes({ label, max = 250, required = false }: { label: string; max?: number; required?: boolean }) {
  return <label className="data-entry-field">{label}<textarea name="note" maxLength={max} required={required} rows={2} /></label>
}

export function DataEntryShiftHub({ hubs, page, delegated = false }: { hubs: Choice[]; page: EntryPage; delegated?: boolean }) {
  const { L } = usePrefs()
  const { session } = useAuth()
  // The hub is chosen once, in the app header (working hub). There is no selector on the page itself.
  const { hub, exact } = dataEntryHub(hubs, useWorkHub(session?.user.id ?? ''))
  if (!hub) return <p>{L('এই জোনে সক্রিয় হাব নেই।', 'This zone has no active hubs.')}</p>
  return <section className="panel data-entry-panel">
    <p className="data-entry-scope" role="status">🟡 {L('হাব', 'Hub')}: <b>{hub.name}</b>
      {!exact && <small> · {L('হেডারে বাছাই করা হাব এখানে পাওয়া যায়নি; হেডার থেকে হাব বদলান।', 'The hub picked in the header is not available here; change it in the header.')}</small>}</p>
    <ShiftPanel key={hub.id + page} hub={hub.id} page={page} delegated={delegated} />
    {page === 'live' && !delegated && <details className="de-day-work">
      <summary>📅 {L('দিনের রিপোর্ট, যাচাই ও আপডেট (তারিখ অনুযায়ী)', 'The day’s reports, checks and updates (by date)')}</summary>
      <ShiftPanel key={hub.id + 'work'} hub={hub.id} page="work" delegated={false} />
    </details>}
  </section>
}

/** DE-SET-01 "Settings and modes": the hub and zone pickers on top. The hub is the app header's working hub; picking one here
 *  changes that same working hub (saveWorkHub), so every Data Entry page follows. */
export function DataEntryScopePicker({ zone, hubs }: { zone: Choice; hubs: Choice[] }) {
  const { L } = usePrefs()
  const { session } = useAuth()
  const user = session?.user.id ?? ''
  const { hub } = dataEntryHub(hubs, useWorkHub(user))
  return <section className="panel data-entry-panel de-set-scope" aria-label={L('জোন ও হাব', 'Zone and hub')}>
    <label className="data-entry-field">{L('জোন', 'Zone')}
      <select value={zone.id} disabled aria-describedby="de-set-zone-note"><option value={zone.id}>{zone.name}</option></select></label>
    <label className="data-entry-field">{L('হাব', 'Hub')}
      <select value={hub?.id ?? ''} onChange={e => { saveWorkHub(user, e.currentTarget.value) }}>
        {hubs.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}</select></label>
    <small id="de-set-zone-note" className="data-entry-note">{L('জোনের সেটিং পুরো জোনে, হাবের সেটিং শুধু বাছাই করা হাবে প্রযোজ্য। কোনো সেটিং কোনো একজন কর্মীর নামে বদলায় না।',
      'Zone settings apply to the whole zone, hub settings only to the chosen hub. No setting is changed for one person.')}</small>
  </section>
}

function EntryMetrics({ metrics }: { metrics: { label: string; value: number | null }[] }) {
  const { n } = usePrefs()
  return <dl className="data-entry-metrics">
    {metrics.map(({ label, value }) => <div key={label}>
      <dt>{label}</dt><dd>{value == null ? '—' : n(value)}</dd>
    </div>)}
  </dl>
}

function LiveCharts({ data }: { data: Shift }) {
  const { L, n } = usePrefs()
  const pickups = [
    { label: L('সম্ভাব্য', 'Forecast'), value: data.forecast },
    { label: L('প্রকৃত', 'Actual'), value: data.actual },
  ]
  const pickupScale = Math.max(1, ...pickups.map(item => item.value ?? 0))
  return <div className="data-entry-charts">
    <section className="data-entry-chart">
      <h3>{L('পিকআপ তুলনা', 'Pickup comparison')}</h3>
      <ul>{pickups.map((item, index) => <li key={item.label}>
        <div className="data-entry-chart-label"><span>{item.label}</span><strong>{item.value == null ? '—' : n(item.value)}</strong></div>
        {item.value != null && <div className="data-entry-track" aria-hidden="true">
          <span className={index === 0 ? 'data-entry-forecast' : 'data-entry-verified'} style={{ width: `${item.value / pickupScale * 100}%` }} />
        </div>}
      </li>)}</ul>
      {data.actual == null && <p>{L('প্রকৃত পিকআপের হিসাব এখনও পাওয়া যায়নি।', 'Actual pickup count is pending.')}</p>}
    </section>
    <section className="data-entry-chart">
      <h3>{L('কর্মীভিত্তিক অগ্রগতি', 'Progress by employee')}</h3>
      {data.team.length === 0 && <p>{L('এই হাবে ডাটা এন্ট্রি কর্মী যোগ করা হয়নি।', 'No data entry employees are assigned to this hub.')}</p>}
      <ul>{data.team.map(person => {
        const total = person.completed != null && person.remaining != null ? person.completed + person.remaining : null
        const percent = total && person.completed != null ? person.completed / total * 100 : 0
        const status = person.attendance ?? 'pending'
        const chipClass = `data-entry-chip data-entry-chip-${status === 'half_day' ? 'halfday' : status}`
        return <li key={person.id} className="data-entry-team-row">
          <div className="data-entry-team-head">
            <span className="data-entry-team-name">{person.name}</span>
            <span className={chipClass}>{L(...(attendanceNames[status] ?? ['হাজিরা দেখা যাবে', 'Attendance available']))}</span>
            {person.level && person.level !== 'junior' && <span className="de-chip">{L(...levelNames[person.level])}</span>}
          </div>
          {total != null && total > 0 && <div className="data-entry-track data-entry-remaining" aria-hidden="true">
            <span className="data-entry-verified" style={{ width: `${percent}%` }} />
          </div>}
          <p className="data-entry-team-stats">{L('যাচাইকৃত', 'Verified')} {person.completed == null ? '—' : n(person.completed)}
            {' · '}{L('প্রকৃত বাকি', 'Actual remaining')} {person.remaining == null ? '—' : n(person.remaining)}
            {person.expected != null && <> · {L('সম্ভাব্য টার্গেট', 'Forecast target')} {n(person.expected)}</>}
            {person.limit != null && <> · {L('সীমা', 'Limit')} {n(person.limit)}</>}
          </p>
        </li>
      })}</ul>
    </section>
  </div>
}

/** Shift timing from the vehicle departure time (or the hub's standing start). Refreshes every minute and ticks locally. */
function useShiftTiming(hub: string) {
  const state = useLoad(async () => {
    const timing = await rpc<Timing | null>('data_entry_shift_timing', { p_hub: hub })
    return timing && typeof timing.starts_at === 'string' && Array.isArray(timing.checkpoints) ? timing : null   // older database: no timing yet
  }, [hub])
  const { reload } = state
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => { setNow(Date.now()); if (backgroundOk()) void reload() }, 60_000)   // the timer waits while the tab is hidden or the server is failing (lib/netGuard.ts)
    return () => window.clearInterval(timer)
  }, [reload])
  return { ...state, now }
}
type SlotProgress = { done: number; total: number }
/** Time reached and report submitted are two different facts. `submittedSlots` (staff view) or `progress`
 *  (manager view: reports received vs. workers expected to report) say what was really submitted.
 *  With neither, no ✓ is ever shown: the card only says the checkpoint time has been reached. */
/** `shownElsewhere`: report slots another card already lists (the staff hero's timeline shows every opened round); those are left
 *  out here so the worker still sees the upcoming report times, and no round is listed twice. */
function ShiftTimingCard({ timing, now, submittedSlots, progress, shownElsewhere }: { timing: Timing; now: number; submittedSlots?: Set<number>; progress?: Map<number, SlotProgress>; shownElsewhere?: Set<number> }) {
  const { L, n } = usePrefs()
  const clock = (iso: string) => n(new Date(iso).toLocaleTimeString('en-US', { timeZone: 'Asia/Dhaka', hour: 'numeric', minute: '2-digit' }))
  const span = (minutes: number) => {
    const m = Math.max(0, Math.round(minutes)), h = Math.floor(m / 60)
    return (h ? n(h) + ' ' + L('ঘণ্টা', 'h') + ' ' : '') + n(m % 60) + ' ' + L('মিনিট', 'min')
  }
  const start = Date.parse(timing.starts_at)
  const elapsed = Math.floor((now - start) / 60_000)
  const left = timing.open_minutes - elapsed
  const state: 'waiting' | 'running' | 'closed' = elapsed < 0 ? 'waiting' : left > 0 ? 'running' : 'closed'
  const progressPct = state === 'closed' ? 100 : state === 'waiting' ? 0 : Math.max(0, Math.min(100, elapsed / timing.open_minutes * 100))
  const waitAhead = Math.max(1, -elapsed)
  const waitingPct = state === 'waiting' ? Math.max(4, Math.min(100, (1 - waitAhead / (timing.open_minutes + waitAhead)) * 100)) : 0
  const statusLabel = state === 'waiting' ? L('অপেক্ষমাণ', 'Waiting')
    : state === 'running' ? L('চলমান', 'Live')
    : L('শেষ', 'Closed')
  const headline = state === 'waiting' ? L(`শিফট শুরু হতে ${span(-elapsed)} বাকি`, `Shift starts in ${span(-elapsed)}`)
    : state === 'running' ? L(`ঘণ্টা গণনা চলছে — ${span(left)} বাকি`, `Hours are counting — ${span(left)} left`)
    : L('আজকের শিফট শেষ', 'Shift has ended')
  const subline = state === 'waiting' ? L('গাড়ি ছাড়ার সময় হলে ঘণ্টা গণনা শুরু হবে।', 'The clock starts the moment the vehicle departs.')
    : state === 'running' ? L(`${span(elapsed)} পার হয়ে গেছে।`, `${span(elapsed)} elapsed.`)
    : L('সব চেকপয়েন্টের সময় পার হয়ে গেছে।', 'All checkpoints have passed.')
  return <section className={`dst-card dst-${state}`} aria-label={L('শিফটের টাইমিং', 'Shift timing')}>
    <header className="dst-head">
      <div className="dst-title">
        <span className="dst-icon" aria-hidden="true">⏱</span>
        <h3>{L('শিফটের টাইমিং', 'Shift timing')}</h3>
      </div>
      <span className={`dst-status dst-status-${state}`}>
        <span className="dst-dot" aria-hidden="true" />
        {statusLabel}
      </span>
    </header>

    <div className="dst-range">
      <div className="dst-time">
        <span className="dst-time-label">{timing.departure ? L('গাড়ি ছাড়ার সময়', 'Vehicle departure') : L('শিফট শুরু', 'Shift start')}</span>
        <strong className="dst-time-value">{clock(timing.starts_at)}</strong>
      </div>
      <span className="dst-arrow" aria-hidden="true">→</span>
      <div className="dst-time dst-time-end">
        <span className="dst-time-label">{L('শেষ', 'End')}</span>
        <strong className="dst-time-value">{clock(timing.ends_at)}</strong>
      </div>
    </div>

    <div className="dst-headline" role="status">
      <strong>{headline}</strong>
      <span>{subline}</span>
    </div>

    <div className={`dst-progress dst-progress-${state}`} aria-hidden="true">
      <span className="dst-progress-fill" style={{ width: (state === 'waiting' ? waitingPct : progressPct) + '%' }}>
        {state === 'running' && <span className="dst-progress-shine" />}
      </span>
    </div>

    {timing.checkpoints.some(p => !shownElsewhere?.has(p.slot)) && <ol className="dst-timeline">{timing.checkpoints.map((point, idx) => {
      if (shownElsewhere?.has(point.slot)) return null
      const at = Date.parse(point.at)
      const timePassed = now >= at
      const next = !timePassed && timing.checkpoints.slice(0, idx).every(p => Date.parse(p.at) <= now)
      // The green ✓ appears only when the report(s) for that slot were actually submitted — never from the clock alone.
      const counts = progress?.get(point.slot)
      const submitted = submittedSlots ? submittedSlots.has(point.slot) : !!counts && counts.total > 0 && counts.done >= counts.total
      const partial = !submitted && !!counts && counts.done > 0
      const dueNow = timePassed && !submitted && (submittedSlots != null || counts != null)
      const status: 'done' | 'due' | 'next' | 'soon' =
        submitted ? 'done' : dueNow ? 'due' : next ? 'next' : 'soon'
      return <li key={point.slot} className={`dst-step dst-step-${status}${point.kind === 'extra' ? ' dst-step-extra' : ''}`} style={{ animationDelay: (idx * 80) + 'ms' }}>
        <span className="dst-step-marker" aria-hidden="true">{submitted ? '✓' : n(point.slot)}</span>
        <div className="dst-step-body">
          <div className="dst-step-head">
            <span className="dst-step-name">{L(...roundLabel(point, idx, timing.checkpoints))}</span>
            <span className="dst-step-time">{clock(point.at)}</span>
          </div>
          <span className={`dst-step-badge dst-step-badge-${status}`}>
            {submitted ? (counts && counts.total > 1 ? L(`সবার জমা হয়েছে ✓ (${n(counts.done)}/${n(counts.total)})`, `All submitted ✓ (${n(counts.done)}/${n(counts.total)})`) : L('জমা হয়েছে ✓', 'Submitted ✓'))
              : partial ? L(`${n(counts!.done)}/${n(counts!.total)} জমা — বাকি আছে`, `${n(counts!.done)}/${n(counts!.total)} submitted — pending`)
              : dueNow ? (counts ? L(`সময় হয়েছে — জমা পড়েনি (${n(counts.done)}/${n(counts.total)})`, `Time reached — not submitted (${n(counts.done)}/${n(counts.total)})`) : L('এখনই জমা দিন', 'Submit now'))
              : timePassed ? L('সময় হয়েছে', 'Open now')
              : L(`${span((at - now) / 60_000)} পরে`, `in ${span((at - now) / 60_000)}`)}
          </span>
        </div>
      </li>
    })}</ol>}
  </section>
}
function DepartureForm({ hub, timing, onSaved }: { hub: string; timing: Timing; onSaved: () => Promise<void> }) {
  const { L } = usePrefs()
  const set = async (day: string, time: string | null) => { await rpc('data_entry_shift_departure', { p_hub: hub, p_day: day, p_time: time }); await onSaved() }
  const days = [{ day: timing.day, label: L('এই শিফট', 'This shift'), set: timing.departure }, { day: timing.next_day, label: L('পরের শিফট', 'Next shift'), set: timing.next_departure }]
  return <>
    <p>{L('গাড়ি ছাড়ার সময় ঠিক করলে সেই সময় থেকেই শিফটের ঘণ্টা ও তিনটি রিপোর্টের সময় গণনা হবে। কর্মীর প্যানেলেও একই টাইমিং দেখাবে। না দিলে নির্ধারিত শিফট শুরুর সময় চলবে।',
      'Once the vehicle departure time is set, shift hours and the three check-ins count from it, and staff see the same timing. Without one, the standing shift start applies.')}</p>
    <ActionForm key={timing.day + timing.departure + timing.next_departure} label={L('গাড়ি ছাড়ার সময় সংরক্ষণ', 'Save departure time')}
      onSave={form => set(fieldValue(form, 'day'), fieldValue(form, 'time'))}>
      <label className="data-entry-field">{L('কোন শিফটের জন্য', 'For which shift')}
        <select name="day" defaultValue={timing.day}>{days.map(d => <option key={d.day} value={d.day}>{d.label} · {d.day}</option>)}</select></label>
      <label className="data-entry-field">{L('গাড়ি ছাড়ার সময়', 'Vehicle departure time')}
        <input name="time" type="time" min="16:00" max="23:59" defaultValue={timing.departure ?? timing.standing_start} required /></label>
    </ActionForm>
    {days.filter(d => d.set).map(d => <ActionForm key={d.day} label={L(`${d.label}: নির্ধারিত সময়ে ফিরুন (${d.set})`, `${d.label}: back to standing start (${d.set})`)}
      onSave={() => set(d.day, null)} />)}
  </>
}
/** Per-hub office start: attendance given before it does not count for the Data Entry target. Empty = every attendance counts. */
function OfficeStartForm({ hub, current, onSaved }: { hub: string; current: string | null | undefined; onSaved: () => Promise<void> }) {
  const { L, n } = usePrefs()
  return <>
    <p>{L('এই সময়ের আগে দেওয়া উপস্থিতি/দেরি/অর্ধদিবস আজকের টার্গেটে গোনা হবে না। ফাঁকা রাখলে সব হাজিরা গোনা হবে। শুধু এই হাবের জন্য।',
      'Present, late and half-day attendance given before this time does not count for today’s target. Leave it empty and all attendance counts. This hub only.')}</p>
    <p role="status"><b>{current ? L(`এখন: ${n(current)} থেকে গণনা`, `Now: counted from ${current}`) : L('এখন: বন্ধ (সব হাজিরা গোনা হয়)', 'Now: off (all attendance counts)')}</b></p>
    <ActionForm key={current ?? 'off'} label={L('অফিস শুরু সংরক্ষণ', 'Save office start')}
      onSave={async form => { await rpc('data_entry_shift_office_start', { p_hub: hub, p_time: fieldValue(form, 'time') || null }); await onSaved() }}>
      <label className="data-entry-field">{L('অফিস শুরু (হাজিরা গণনা)', 'Office start (attendance counts from)')}
        <input name="time" type="time" min="05:00" max="16:00" defaultValue={current ?? ''} /></label>
    </ActionForm>
  </>
}
function LiveTiming({ hub, progress }: { hub: string; progress?: Map<number, SlotProgress> }) {
  const { L } = usePrefs()
  const timing = useShiftTiming(hub)
  if (!timing.data) return timing.error ? <p className="da-error" role="alert">{String(timing.error)}</p> : timing.loading ? <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p> : null
  // DE-SET-01: the departure time and the office start are set on "Settings and modes"; this card only shows them.
  return <ShiftTimingCard timing={timing.data} now={timing.now} progress={progress} />
}
function OwnShiftTiming({ hub, dueSlots, opened }: { hub: string; dueSlots: number[]; opened?: Set<number> }) {
  const timing = useShiftTiming(hub)
  if (!timing.data) return null
  // Compute submittedSlots: a slot is "submitted" when its checkpoint time has
  // passed AND it is NOT in the staff's own due-slots list (due_slots lists only
  // the slots that are still open and unsubmitted).
  const nowMs = timing.now
  const submitted = new Set<number>()
  for (const point of timing.data.checkpoints) {
    const at = Date.parse(point.at)
    if (nowMs >= at && !dueSlots.includes(point.slot)) submitted.add(point.slot)
  }
  return <ShiftTimingCard timing={timing.data} now={timing.now} submittedSlots={submitted} shownElsewhere={opened} />
}

/** Real submission progress per report slot for the manager's Live Control: reports received vs. workers
 *  marked present/late/half-day. Undefined when this viewer cannot see reports (then no ✓ is shown). */
function slotProgress(data: Shift): Map<number, SlotProgress> | undefined {
  if (!data.can_review || !data.reports) return undefined
  const working = new Set(data.team.filter(p => ['present', 'late', 'half_day'].includes(p.attendance ?? '')).map(p => p.id))
  const map = new Map<number, SlotProgress>()
  if (working.size === 0) return map   // nobody marked present yet: nothing is expected, nothing to tick
  for (let slot = 1; slot <= 12; slot++) {
    const done = new Set(data.reports.filter(r => r.slot === slot && working.has(r.member_id)).map(r => r.member_id)).size
    map.set(slot, { done, total: working.size })
  }
  return map
}

function ShiftPanel({ hub, page, delegated }: { hub: string; page: PanelPage; delegated: boolean }) {
  const { L, n } = usePrefs()
  const sec = (name: string) => pageSections[page].includes(name)
  const [date, setDate] = useState('')
  const state = useLoad(() => rpc<Shift>('data_entry_shift_control', { p_hub: hub, p_day: date || null }), [hub, date])
  const { reload } = state
  useEffect(() => {
    if ((page !== 'live' && !delegated) || date) return
    const timer = window.setInterval(() => { if (backgroundOk()) void reload() }, 60_000)
    return () => window.clearInterval(timer)
  }, [page, delegated, date, reload])
  const data = state.data
  const save: Action = async (name, values, day) => {
    if (!data) return
    await action(hub, day ?? data.day, name, values)
    await reload()
  }
  // DE-S02: who the viewer is as a worker (never offered a button on their own work) and the round names of the day
  const self = useLoad(() => data?.can_review ? rpc<{ hubs: { hub_id: string; mine: { member_id: string } | null }[] }>('data_entry_ops_mine').catch(() => null) : Promise.resolve(null), [hub, data?.can_review])
  const selfMember = self.data?.hubs.find(h => h.hub_id === hub)?.mine?.member_id ?? null
  const timingPoints = useLoad(() => rpc<Timing | null>('data_entry_shift_timing', { p_hub: hub }).then(t => t?.checkpoints ?? []).catch(() => [] as Checkpoint[]), [hub, page])
  const sendBack = async (report: Report, note: string) => {
    if (!data) return
    await rpc('data_entry_report_return', { p_hub: hub, p_day: data.day, p_member: report.member_id, p_slot: report.slot, p_note: note })
    await reload()
  }
  const labels = (x: Record<string,[string,string]>) => Object.entries(x).map(([id,label]) => ({id, name:L(...label)}))
  if (state.error) return <p className="da-error" role="alert">{String(state.error)}</p>
  if (!data) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
  const manager = data.is_owner || data.can_review || data.can_assign
  // Today's unverified reports are on the live part ("Awaiting review"); the day panel lists them only for an earlier date.
  const dayReports = (data.reports ?? []).filter(report => date || report.reviewed_at)
  return <>
    {!delegated && (sec('reports') || sec('updates') || sec('performance')) &&
      <label className="data-entry-field">{L('রিপোর্টের তারিখ', 'Report date')}
        <input type="date" value={date || data.operating_day} max={data.operating_day} onChange={e => setDate(e.target.value)} />
      </label>}
    {sec('live') && <>
      {/* XZM-020 + DE-UI-01 merged: compact de-hub-head stays as the mobile-optimised date+status
          line; the ⏱ section title goes right above LiveTiming to signpost the timing card. */}
      <div className="de-hub-head">
        <span className="de-hub-date">{data.day}</span>
        <span className={'de-hub-status ' + (data.running ? 'on' : 'off')}>
          {data.running ? L('শিফট চলছে', 'Shift active') : L('শিফট বন্ধ', 'Shift closed')}
        </span>
        {data.shift_opened_at && <span className="de-hub-date" data-testid="shift-opened">
          {L('খোলা হয়েছে', 'Opened')} {n(bdClock(data.shift_opened_at))}{data.shift_opened_by === 'auto' ? ' · ' + L('স্বয়ংক্রিয়', 'automatic') : ''}</span>}
      </div>
      <h3 className="data-entry-section-title">⏱ {L('শিফট টাইমিং', 'Shift timing')}</h3>
      <LiveTiming hub={hub} progress={slotProgress(data)} />
      {/* DE-SET-01: one set of numbers. Smart Live Control's tiles open the names behind every number; the older metric
          row and per-person chart are shown only to a viewer without it. */}
      {manager ? <SmartLive hub={hub} owner={data.is_owner} /> : <>
        <h3 className="data-entry-section-title">📊 {L('আজকের সংখ্যা', 'Today’s numbers')}</h3>
        <EntryMetrics metrics={[
          { label: L('সম্ভাব্য পিকআপ', 'Forecast pickups'), value: data.forecast },
          { label: L('প্রকৃত পিকআপ', 'Actual pickups'), value: data.actual },
          { label: L('বরাদ্দ বাকি', 'Unassigned'), value: data.unassigned },
        ]} />
        <LiveCharts data={data} />
      </>}
      {manager && <AttendanceDesk data={data} save={save} />}
      {manager && <VolumeForm data={data} save={save} />}
    </>}
    {(sec('live') || delegated) && data.can_assign && <>
      {data.running && <details><summary>{L('অতিরিক্ত দায়িত্ব দিন', 'Assign an extra duty')}</summary>
        <ExtraDutyForm data={data} save={save} />
      </details>}
      <DutyList duties={data.duties ?? []} onAction={save} />
    </>}
    {sec('live') && !delegated && data.can_review && <section>
      <h3 className="data-entry-section-title">✅ {L('যাচাইয়ের অপেক্ষায়', 'Awaiting review')}</h3>
      <ReportList reports={(data.reports ?? []).filter(report => !report.reviewed_at)} save={save} owner={data.is_owner} points={timingPoints.data ?? []} selfMember={selfMember} onReturn={sendBack}
        empty={L('যাচাইয়ের অপেক্ষায় কোনো রিপোর্ট নেই।', 'No reports are awaiting review.')} />
    </section>}
    {(sec('live') || delegated) && manager && <DutyBoard hub={hub} owner={data.is_owner} />}
    {sec('live') && data.is_owner && !data.independent && <details>
      <summary>{L('সন্ধ্যার শিফটে কর্মীর উপস্থিতি নিশ্চিত করুন', 'Confirm availability for the evening shift')}</summary>
      <ActionForm onSave={form => save('availability',{member_id:fieldValue(form,'member'),state:fieldValue(form,'state'),note:fieldValue(form,'note')})}>
        <Choose name="member" label={L('কর্মী', 'Employee')} choices={data.team} />
        <Choose name="state" label={L('শিফটের উপস্থিতি', 'Shift availability')}
          choices={labels(Object.fromEntries(Object.entries(attendanceNames).filter(([key]) => ['present','absent','late','half_day'].includes(key))))} />
        <Notes label={L('পরিবর্তনের কারণ', 'Reason for change')} required />
      </ActionForm>
    </details>}
    {sec('reports') && <DaySummary data={data} />}
    {(sec('reports') || delegated) && data.can_review && <ReportList reports={delegated ? data.reports ?? [] : dayReports} save={save} owner={data.is_owner} points={timingPoints.data ?? []} selfMember={selfMember} onReturn={sendBack} team={sec('reports') ? data.team : undefined} />}
    {sec('updates') && <div>{!data.updates?.length && <p>{L('এই তারিখে কোনো আপডেট নেই।', 'No updates for this date.')}</p>}
      {data.updates?.map(item => <article key={item.id} className="data-entry-record">
        <b>{item.reporter} → {item.subject}</b> · {L(...updateNames[item.kind])}
        <p>{item.note}</p>
        {!item.read_at && <ActionForm label={L('দেখেছি', 'Mark read')} onSave={() => save('peer_read',{id:item.id})} />}
      </article>)}
    </div>}
    {sec('performance') && <Leaderboard people={data.performance ?? []} />}
    {sec('performance') && <PerformanceHistory hub={hub} />}
    {(sec('reports') || delegated) && (data.is_owner || data.can_assign) && <FairnessAndChecks hub={hub} canAssign={data.can_assign} owner={data.is_owner} />}
  </>
}

/** The extra duty form of a running shift. With `member` the person is fixed (My team: the selected person) and not asked again. */
function ExtraDutyForm({ data, save, member }: { data: Shift; save: Action; member?: string }) {
  const { L } = usePrefs()
  const labels = (x: Record<string,[string,string]>) => Object.entries(x).map(([id,label]) => ({id, name:L(...label)}))
  return <ActionForm onSave={form => save('assign_duty',{member_id:member ?? fieldValue(form,'member'),kind:fieldValue(form,'kind'),entry_minutes:numberValue(form,'minutes'),note:fieldValue(form,'note'),override:form.has('override')})}>
    {!member && <Choose name="member" label={L('কর্মী', 'Employee')} choices={data.team.filter(p => data.is_owner || p.remaining === 0)} />}
    <Choose name="kind" label={L('দায়িত্ব', 'Duty')} choices={labels(dutyNames)} />
    <Count name="minutes" label={L('সময় (মিনিট)', 'Time in minutes')} min={1} max={480} />
    {data.is_owner && <label className="data-entry-check"><input type="checkbox" name="override" />
      {L('বিশেষ প্রয়োজনে মূল টার্গেট বাকি থাকলেও দায়িত্ব দিন', 'Allow an exception when the base quota remains')}</label>}
    <Notes label={L('কারণ বা নির্দেশনা', 'Reason or instruction')} required />
  </ActionForm>
}

/** DE-SET-01 "Settings and modes" for one hub: every standing setting in one place, in the order the Zonal Manager sets them.
 *  Nothing new is saved here — each block calls the same function it always did. Zone settings come in through `zoneParts`. */
export function HubSettings({ hub, zoneParts }: { hub: string; zoneParts: { performanceMode: ReactNode; basicTargets: ReactNode; targetEngine: ReactNode; performanceRules: ReactNode; advanced: ReactNode } }) {
  const { L, n } = usePrefs()
  const state = useLoad(() => rpc<Shift>('data_entry_shift_control', { p_hub: hub, p_day: null }), [hub])
  const timing = useShiftTiming(hub)
  const plan = useReportPlan(hub)
  const data = state.data
  if (state.error) return <p className="da-error" role="alert">{String(state.error)}</p>
  if (!data) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
  const owner = data.is_owner
  const save: Action = async (name, values, day) => { await action(hub, day ?? data.day, name, values); await state.reload() }
  const timingSaved = async () => { await Promise.all([timing.reload(), state.reload(), plan.reload()]) }
  const scheduleSaved: Action = async (name, values) => { await save(name, values); await timingSaved() }
  const onlyOwner = <p className="de2-note">{L('শুধু জোনাল ম্যানেজার বদলাতে পারেন।', 'Only the Zonal Manager can change this.')}</p>
  const sched = data.schedule
  const show = (v: number | null | undefined) => v == null ? '—' : n(v)
  return <div className="de-set-list">
    <SettingBlock id="smart-pickup" title={L('হাব স্মার্ট পিকআপ মোড', 'Hub Smart Pickup mode')}>
      <SmartPickupSetting hub={hub} owner={owner} />
    </SettingBlock>
    <SettingBlock id="smart-performance" title={L('জোন স্মার্ট পারফরম্যান্স মোড', 'Zone Smart Performance mode')}>
      {zoneParts.performanceMode}
    </SettingBlock>
    <SettingBlock id="attendance-source" title={L('হাজিরার উৎস', 'Attendance source')}
      now={data.independent ? L('নিজস্ব হাজিরা', 'Own attendance') : L('সাধারণ হাজিরা খাতা', 'General register')}>
      {owner ? <AttendanceSource data={data} save={save} /> : onlyOwner}
    </SettingBlock>
    <SettingBlock id="office-start" title={L('অফিস শুরুর সময়', 'Office start time')}
      now={timing.data ? (timing.data.office_start ? n(timing.data.office_start) : L('বন্ধ', 'Off')) : undefined}>
      {!timing.data ? <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p> : owner
        ? <OfficeStartForm hub={hub} current={timing.data.office_start} onSaved={timingSaved} /> : onlyOwner}
    </SettingBlock>
    <SettingBlock id="shift" title={L('শিফট ও গাড়ি ছাড়ার সময়', 'Shift and vehicle departure')}
      now={sched ? `${String(sched.start_time).slice(0, 5)} · ${n(Number(sched.open_minutes))} ${L('মিনিট', 'min')}` : undefined}>
      {!owner ? onlyOwner : <>
        {sched && <Schedule settings={sched} save={scheduleSaved} part="shift" />}
        {timing.data && <><h4>{L('গাড়ি ছাড়ার সময়', 'Vehicle departure')}</h4><DepartureForm hub={hub} timing={timing.data} onSaved={timingSaved} /></>}
      </>}
    </SettingBlock>
    <SettingBlock id="reports" title={L('রিপোর্ট সংখ্যা, সময় ও Reminder', 'Report count, times and reminders')}
      now={plan.data ? (plan.data.is_default ? L('স্ট্যান্ডার্ড ৩টি', 'Standard three') : L(`ডায়নামিক · ${n(plan.data.report_count)}টি`, `Dynamic · ${plan.data.report_count}`)) : undefined}>
      {plan.error && !plan.data && sched ? <>
        {/* an older database without the report plan: the three check-ins are the only report times */}
        {owner ? <Schedule settings={sched} save={scheduleSaved} part="checkins" /> : onlyOwner}
      </> : !plan.data ? <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
        : <ReportPlanSetting hub={hub} owner={owner} plan={plan.data} onDone={timingSaved}
            checkins={sched ? <Schedule settings={sched} save={scheduleSaved} part="checkins" /> : null} />}
    </SettingBlock>
    <SettingBlock id="targets" title={L('Forecast ও Target Rules', 'Forecast and target rules')}>
      <h4>{L('পূর্বাভাস (Forecast)', 'Forecast')}</h4>
      <ForecastRuleSetting hub={hub} owner={owner} />
      {zoneParts.basicTargets}
      {zoneParts.targetEngine}
    </SettingBlock>
    <SettingBlock id="performance-rules" title={L('Performance Rules', 'Performance rules')}>
      {zoneParts.performanceRules}
    </SettingBlock>
    <SettingBlock id="advanced" title={L('Advanced Settings', 'Advanced settings')}>
      {owner && <HeadsPanel data={data} save={save} />}
      {owner && <details><summary>{L('আজকের সর্বোচ্চ টার্গেট ঠিক করুন', 'Set today’s maximum quota')}</summary>
        <ActionForm onSave={form => save('limit',{member_id:fieldValue(form,'member'),maximum:numberValue(form,'maximum')})}>
          <Choose name="member" label={L('কর্মী', 'Employee')} choices={data.team} />
          <Count name="maximum" label={L('আজ মোট সর্বোচ্চ এন্ট্রি', 'Maximum total entries today')} />
        </ActionForm>
      </details>}
      {owner && <details><summary>{L('শুরুর ৭ দিনের পিকআপ তথ্য', 'Opening pickup history for the last 7 days')}</summary>
        {(data.opening ?? []).map(item => <details key={item.date}><summary>{item.date} · {show(item.parcels)}</summary>
          <ActionForm onSave={form => save('seed_pickups',{parcels:numberValue(form,'parcels'),merchants:numberValue(form,'merchants')},item.date)}>
            <Count name="parcels" label={L('প্রকৃত পার্সেল', 'Actual parcels')} value={item.parcels} max={1000000} />
            <Count name="merchants" label={L('স্বতন্ত্র মার্চেন্ট', 'Distinct merchants')} value={item.merchants} optional />
          </ActionForm>
        </details>)}
      </details>}
      {zoneParts.advanced}
    </SettingBlock>
  </div>
}

/** DE-SET-01 My team: what one person can be given on their hub's running shift — Data Entry Head with its permissions, and an
 *  extra duty of today — with the person fixed. Same calls as the hub panels (appoint_head / revoke_head / assign_duty). */
export function MemberShiftControls({ hub, member, employee }: { hub: string; member: string; employee: string }) {
  const { L } = usePrefs()
  const state = useLoad(() => rpc<Shift>('data_entry_shift_control', { p_hub: hub, p_day: null }), [hub])
  const data = state.data
  if (state.error) return <p className="da-error" role="alert">{String(state.error)}</p>
  if (!data) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
  const save: Action = async (name, values) => { await action(hub, data.day, name, values); await state.reload() }
  const person = data.team.find(p => p.id === member)
  const extraAllowed = !!person && (data.is_owner || person.remaining === 0)
  const mine = (data.duties ?? []).filter(d => d.member_id === member)
  return <>
    {data.is_owner && <HeadsPanel data={data} save={save} fixed={employee} />}
    {data.can_assign && <section className="de-member-sub">
      <h4>{L('অতিরিক্ত দায়িত্ব (আজকের শিফট)', 'Extra duty (today’s shift)')}</h4>
      {!data.running ? <p className="de2-note">{L('শিফট চলাকালে অতিরিক্ত দায়িত্ব দেওয়া যায়।', 'An extra duty can be given while the shift runs.')}</p>
        : !extraAllowed ? <p className="de2-note">{L('এই কর্মীর মূল টার্গেট এখনো বাকি; শুধু জোনাল ম্যানেজার ব্যতিক্রম দিতে পারেন।', 'This person’s base quota is not finished; only the Zonal Manager can make an exception.')}</p>
        : <details><summary>{L('অতিরিক্ত দায়িত্ব দিন', 'Assign an extra duty')}</summary><ExtraDutyForm data={data} save={save} member={member} /></details>}
      {mine.length > 0 ? <DutyList duties={mine} onAction={save} /> : <p className="de2-note">{L('আজ কোনো অতিরিক্ত দায়িত্ব নেই।', 'No extra duty today.')}</p>}
    </section>}
  </>
}

const bdClock = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { timeZone: 'Asia/Dhaka', hour: 'numeric', minute: '2-digit' })
const chipFor = (state: string) => `data-entry-chip data-entry-chip-${state === 'half_day' ? 'halfday' : state}`

/** Live Control: the hub's own attendance (Data Entry's own, independent of the general register), and the mode switch. */
function AttendanceDesk({ data, save }: { data: Shift; save: Action }) {
  const { L } = usePrefs()
  const states = decidableStates.map(id => ({ id, name: L(...attendanceNames[id]) }))
  return <section aria-label={L('হাজিরা', 'Attendance')}>
    <h3 className="data-entry-section-title">👥 {L('ডাটা এন্ট্রির নিজস্ব হাজিরা', 'Data Entry’s own attendance')}</h3>
    <p role="status" data-testid="attendance-mode">{data.independent
      ? L('এই হাব নিজস্ব হাজিরায় চলছে: সাধারণ হাজিরা খাতা, ছুটি ও পিকআপ খাতা এখানে গোনা হয় না।',
          'This hub runs on its own attendance: the general register, leave and the pickup register are not counted here.')
      : L('এই হাব এখনও সাধারণ হাজিরা খাতা থেকে হাজিরা নিচ্ছে।', 'This hub still takes attendance from the general register.')}</p>
    {data.independent && <ul className="data-entry-rows">{data.team.map(person => {
      const state = person.attendance ?? 'pending'
      return <li key={person.id}><b>{person.name}</b>{' '}
        <span className={chipFor(state)}>{L(...(attendanceNames[state] ?? attendanceNames.pending))}</span>
        {person.attendance_source && attendanceSourceNames[person.attendance_source] && <small> · {L(...attendanceSourceNames[person.attendance_source])}</small>}
        {person.level && person.level !== 'junior' && <> <span className="de-chip">{L(...levelNames[person.level])}</span></>}
      </li>
    })}</ul>}
    {data.independent && <details>
      <summary>{L('হাজিরা দিন বা বদলান', 'Record or change attendance')}</summary>
      <ActionForm onSave={form => save('mark_attendance', { member_id: fieldValue(form, 'member'), state: fieldValue(form, 'state'), note: fieldValue(form, 'note') })}>
        <Choose name="member" label={L('কর্মী', 'Employee')} choices={data.team} />
        <Choose name="state" label={L('হাজিরা', 'Attendance')} choices={states} />
        <Notes label={L('নোট (ঐচ্ছিক)', 'Note (optional)')} />
      </ActionForm>
    </details>}
  </section>
}

/** DE-SET-01 Settings: where the hub's attendance comes from (the same `attendance_mode` action as before). */
function AttendanceSource({ data, save }: { data: Shift; save: Action }) {
  const { L } = usePrefs()
  return <>
    <ActionForm key={String(data.independent)} label={data.independent ? L('সাধারণ হাজিরা খাতায় ফিরুন', 'Go back to the general register') : L('নিজস্ব হাজিরা চালু করুন', 'Switch on own attendance')}
      onSave={() => save('attendance_mode', { independent: !data.independent })}>
      <p>{data.independent
        ? L('আগের অবস্থায় ফিরলে হাজিরা আবার সাধারণ হাজিরা খাতা ও ছুটি থেকে আসবে। ডাটা এন্ট্রির নিজস্ব হাজিরা সংরক্ষিত থাকবে।', 'Going back reads the general register and leave again. The own attendance already recorded is kept.')
        : L('চালু করলে আজ পর্যন্ত যা দেখা যাচ্ছে (গত ৩০ দিন) নিজস্ব হাজিরায় তুলে নেওয়া হবে, তারপর শুধু কর্মীর নিজের দেওয়া হাজিরা, Head ও আপনার সিদ্ধান্ত গোনা হবে।',
            'Switching on carries over what is shown today (last 30 days). From then only a worker’s own attendance and Head and Zonal Manager decisions count.')}</p>
    </ActionForm>
  </>
}

/** The Zonal Manager or a Head enters the hub's own pickup volume; it is used before the pickup register. */
function VolumeForm({ data, save }: { data: Shift; save: Action }) {
  const { L } = usePrefs()
  return <details>
    <summary>📦 {L('আজকের পিকআপ সংখ্যা দিন', 'Enter today’s pickup volume')}</summary>
    <p>{L('এখানে দেওয়া সংখ্যা পিকআপ খাতার আগে ব্যবহার হবে। না দিলে পিকআপ খাতার সংখ্যা চলবে।', 'A volume entered here is used before the pickup register. If nothing is entered, the register count is used.')}</p>
    <ActionForm onSave={form => save('volume', { parcels: numberValue(form, 'parcels'), merchants: numberValue(form, 'merchants') }, data.operating_day)}>
      <Count name="parcels" label={L('মোট পার্সেল', 'Total parcels')} max={1000000} />
      <Count name="merchants" label={L('স্বতন্ত্র মার্চেন্ট', 'Distinct merchants')} max={1000000} />
    </ActionForm>
  </details>
}

/** One or two responsible workers (Heads) per hub, each with their own permission flags. */
function HeadsPanel({ data, save, fixed }: { data: Shift; save: Action; fixed?: string }) {
  const { L } = usePrefs()
  const [picked, setPick] = useState('')
  const pick = fixed ?? picked
  const heads = data.heads ?? (data.head ? [{ employee_id: data.head.employee_id, name: '', verify_reports: data.head.verify_reports, assign_duties: data.head.assign_duties }] : [])
  const full = !canAppointAnotherHead(heads.length, heads.some(h => h.employee_id === pick))
  const current = heads.find(h => h.employee_id === pick)
  // My team (DE-SET-01): one person's Head access on their hub, the person fixed — no second picker.
  if (fixed) return <section className="de-member-sub" aria-label="Data Entry Head">
    <h4>{L('Data Entry Head ও অনুমতি', 'Data Entry Head and permissions')}</h4>
    <p role="status">{current ? <>{L('এই হাবে Head', 'Head on this hub')}{current.verify_reports ? ' · ' + L('রিপোর্ট যাচাই', 'Verify reports') : ''}{current.assign_duties ? ' · ' + L('দায়িত্ব', 'Duties') : ''}</> : L('Head নন', 'Not a Head')}</p>
    {current && <ActionForm label={L('Head-এর অনুমতি প্রত্যাহার', 'Revoke Head access')} onSave={() => save('revoke_head', { employee_id: fixed })} />}
    {!current && !(data.head_choices ?? []).some(c => c.id === fixed)
      ? <p className="de2-note">{L('এই কর্মীকে এই হাবে Head করা যায় না।', 'This person cannot be made a Head on this hub.')}</p>
      : <ActionForm key={String(current?.verify_reports) + String(current?.assign_duties) + heads.length} disabled={full}
          label={current ? L('অনুমতি সংরক্ষণ', 'Save permissions') : L('Head করুন', 'Make Head')}
          onSave={form => save('appoint_head', { employee_id: fixed, verify_reports: form.has('verify'), assign_duties: form.has('assign') })}>
        <label className="data-entry-check"><input name="verify" type="checkbox" defaultChecked={current?.verify_reports} />{L('রিপোর্ট যাচাই', 'Verify reports')}</label>
        <label className="data-entry-check"><input name="assign" type="checkbox" defaultChecked={current?.assign_duties} />{L('দায়িত্ব দেওয়া ও যাচাই', 'Assign and verify duties')}</label>
        {full && <p role="status">{L('এই হাবে ইতিমধ্যে ২ জন Head আছেন। আগে একজনকে সরান।', 'This hub already has two Heads. Remove one first.')}</p>}
      </ActionForm>}
  </section>
  return <details>
    <summary>{L('Data Entry Head (১–২ জন) ও অনুমতি', 'Data Entry Heads (1–2) and permissions')}</summary>
    <p>{L('প্রতি হাবে সর্বোচ্চ ২ জন দায়িত্বপ্রাপ্ত কর্মী। টিম লিডারের কাজ শুধু জোনাল ম্যানেজার যাচাই করবেন; কেউ নিজের কাজ নিজে যাচাই করতে পারেন না।',
      'At most two responsible workers per hub. A team leader’s work is verified only by the Zonal Manager; nobody verifies their own work.')}</p>
    <ul className="data-entry-rows">{heads.map(h => <li key={h.employee_id}>
      <b>{h.name || data.head_choices?.find(c => c.id === h.employee_id)?.name}</b>
      {' · '}{h.verify_reports ? L('রিপোর্ট যাচাই', 'Verify reports') : ''}{h.verify_reports && h.assign_duties ? ' · ' : ''}{h.assign_duties ? L('দায়িত্ব', 'Duties') : ''}
      <ActionForm label={L('Head-এর অনুমতি প্রত্যাহার', 'Revoke Head access')} onSave={() => save('revoke_head', { employee_id: h.employee_id })} />
    </li>)}</ul>
    <ActionForm key={pick + heads.length} disabled={full} onSave={form => save('appoint_head', { employee_id: pick, verify_reports: form.has('verify'), assign_duties: form.has('assign') })}>
      <label className="data-entry-field">{L('হাব ম্যানেজার বা ডাটা এন্ট্রি কর্মী', 'Hub Manager or Data Entry employee')}
        <select value={pick} required onChange={e => setPick(e.currentTarget.value)}><option value="">—</option>
          {(data.head_choices ?? []).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label className="data-entry-check"><input name="verify" type="checkbox" defaultChecked={current?.verify_reports} />{L('রিপোর্ট যাচাই', 'Verify reports')}</label>
      <label className="data-entry-check"><input name="assign" type="checkbox" defaultChecked={current?.assign_duties} />{L('দায়িত্ব দেওয়া ও যাচাই', 'Assign and verify duties')}</label>
      {full && <p role="status">{L('এই হাবে ইতিমধ্যে ২ জন Head আছেন। আগে একজনকে সরান।', 'This hub already has two Heads. Remove one first.')}</p>}
    </ActionForm>
  </details>
}

/** The worker's own attendance: one tap, present or late by the hub's rule. Shown only for hubs on own attendance. */
function OwnAttendance({ hub, onAttend }: { hub: OwnHub; onAttend: () => Promise<void> }) {
  const { L, n } = usePrefs()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const card = attendanceCard(hub)
  if (card.kind === 'general') return null
  const state = hub.attendance ?? 'pending'
  async function tap() {
    setBusy(true); setError('')
    try { await onAttend() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return <section className="data-entry-chart" aria-label={L('আমার হাজিরা', 'My attendance')}>
    <h3>{L('আমার হাজিরা', 'My attendance')}</h3>
    <p role="status"><span className={chipFor(state)}>{L(...(attendanceNames[state] ?? attendanceNames.pending))}</span>
      {hub.attendance_source && attendanceSourceNames[hub.attendance_source] && <small> · {L(...attendanceSourceNames[hub.attendance_source])}</small>}
      {hub.shift_opened_at && <small> · {L('শিফট খোলা', 'Shift opened')} {n(bdClock(hub.shift_opened_at))}</small>}</p>
    {card.kind === 'open' && <button type="button" disabled={busy} onClick={() => void tap()}>{L('আমি উপস্থিত', 'I am here')}</button>}
    {card.kind === 'closed' && <p>{L('এখন হাজিরা দেওয়ার সময় নয়। অফিস শুরু বা শিফট শুরু হলে বোতাম আসবে।', 'It is not time to give attendance yet. The button appears from the office start or the shift start.')}</p>}
    {error && <p className="da-error" role="alert">{error}</p>}
  </section>
}
function Schedule({ settings, save, part }: { settings: Values; save: Action; part: 'shift' | 'checkins' }) {
  const { L } = usePrefs()
  // DE-SET-01: the shift half and the three check-in minutes are shown in two settings blocks. Every field is still sent
  // (the other half hidden, as saved) so saving one half never clears the other.
  const shift = part === 'shift'
  const keep = (name: string, value: FieldValue) => <input type="hidden" name={name} value={String(value ?? '')} />
  return <ActionForm key={JSON.stringify(settings)} onSave={form => save('schedule',{
    start_time:fieldValue(form,'start_time'),open_minutes:numberValue(form,'open_minutes'),first_minute:numberValue(form,'first_minute'),
    second_minute:numberValue(form,'second_minute'),third_minute:numberValue(form,'third_minute'),pickup_only:form.has('pickup_only'),
    late_grace:numberValue(form,'late_grace'),
  })}>
    <p>{shift ? L('সময় বাংলাদেশ অনুযায়ী (Asia/Dhaka)।', 'Times use Asia/Dhaka.') : L('রিপোর্টের মিনিটগুলো শিফট শুরুর পর থেকে গণনা হবে।', 'Report offsets are minutes after the shift starts.')}</p>
    {shift ? <>
      <label className="data-entry-field">{L('শিফট শুরু (গাড়ি ছাড়ার সময় না দিলে)', 'Shift starts (when no departure time is set)')}
        <input name="start_time" type="time" min="16:00" max="23:59" defaultValue={String(settings.start_time).slice(0,5)} required />
      </label>
      <Count name="open_minutes" label={L('শিফট মোট মিনিট', 'Shift length in minutes')} value={Number(settings.open_minutes)} min={180} max={720} />
      <Count name="late_grace" label={L('দেরি গণনা শুরু (শিফট শুরুর কত মিনিট পর)', 'Late counts after (minutes after shift start)')} value={Number(settings.late_grace ?? 15)} min={0} max={240} />
      <label className="data-entry-check"><input type="checkbox" name="pickup_only" defaultChecked={Boolean(settings.pickup_only)} />
        {L('প্রকৃত পিকআপ অনুমোদনের পর রিপোর্ট দেখান', 'Prompt only after actual pickups are approved')}</label>
      {keep('first_minute', settings.first_minute)}{keep('second_minute', settings.second_minute)}{keep('third_minute', settings.third_minute)}
    </> : <>
      {['first_minute','second_minute','third_minute'].map((key,index) =>
        <Count key={key} name={key} label={L(...stages[index])} value={Number(settings[key])} max={719} />)}
      {keep('start_time', String(settings.start_time).slice(0,5))}{keep('open_minutes', settings.open_minutes)}{keep('late_grace', settings.late_grace ?? 15)}
      {Boolean(settings.pickup_only) && keep('pickup_only', 'on')}
    </>}
  </ActionForm>
}
function DaySummary({ data }: { data: Shift }) {
  const { L, n } = usePrefs()
  const show = (v: number | null | undefined) => v == null ? '—' : n(v)
  const reports = data.reports ?? []
  const submitted = new Set(reports.map(r => r.member_id))
  const verified = reports.filter(r => r.reviewed_at).length
  const pending = reports.length - verified
  return <section className="panel data-entry-panel" aria-label={L('দিনের সারাংশ', 'Day summary')}>
    <h3>{L('এই তারিখের সারাংশ', 'Summary for this date')}</h3>
    <p>{data.day} · {data.running ? L('শিফট চলছে', 'Shift active') : L('শিফট বন্ধ', 'Shift closed')}
      {' · '}{L('সম্ভাব্য পিকআপ', 'Forecast pickups')} <b>{show(data.forecast)}</b>
      {' · '}{L('প্রকৃত পিকআপ', 'Actual pickups')} <b>{show(data.actual)}</b>
      {data.unassigned != null && <> · {L('বরাদ্দ বাকি', 'Unassigned')} <b>{show(data.unassigned)}</b></>}
      {' · '}{L('জমা স্লট', 'Submitted slots')} <b>{n(reports.length)}</b>
      {' · '}{L('যাচাইকৃত', 'Verified')} <b>{n(verified)}</b>
      {pending > 0 && <> · {L('যাচাই বাকি', 'Pending review')} <b>{n(pending)}</b></>}
    </p>
    {data.team.length === 0 && <p>{L('এই হাবে কোনো টিম সদস্য যোগ করা হয়নি।', 'No team members assigned to this hub.')}</p>}
    {data.team.length > 0 && <ul className="data-entry-rows">
      {data.team.map(person => {
        const mine = reports.filter(r => r.member_id === person.id)
        const slots = mine.length
        const vok = mine.filter(r => r.reviewed_at).length
        const working = ['present','late','half_day'].includes(person.attendance ?? '')
        return <li key={person.id}>
          <b>{person.name}</b>
          {' · '}{L(...(attendanceNames[person.attendance ?? 'pending'] ?? ['হাজিরা দেখা যাবে', 'Attendance available']))}
          {' · '}{L('সম্ভাব্য', 'Forecast')} {show(person.expected)}
          {' · '}{L('যাচাইকৃত', 'Verified')} {show(person.completed)}
          {person.remaining != null && <> · {L('প্রকৃত কাজ বাকি', 'Actual remaining')} {show(person.remaining)}</>}
          {' · '}{L('রিপোর্ট স্লট', 'Report slots')} <b>{n(slots)}/{n(Math.max(3, ...reports.map(r => r.slot)))}</b>
          {slots > 0 && <> · {L('যাচাই', 'Reviewed')} {n(vok)}/{n(slots)}</>}
          {!submitted.has(person.id) && working
            && <> · <span className="data-entry-chip data-entry-chip-pending">{L('রিপোর্ট জমা পড়েনি', 'No report submitted')}</span></>}
        </li>
      })}
    </ul>}
  </section>
}
function ReportList({ reports, save, empty, team, owner = false, points = [], selfMember = null, onReturn }: {
  reports: Report[]; save: Action; empty?: string; team?: TeamRow[]; owner?: boolean; points?: Checkpoint[]; selfMember?: string | null
  onReturn?: (report: Report, note: string) => Promise<void>
}) {
  const { L, n } = usePrefs()
  const roundName = (slot: number): [string, string] => {
    const point = points.find(p => p.slot === slot)
    return point ? roundLabel(point, points.indexOf(point), points) : slot <= 3 && !points.length ? stages[slot - 1] : slotName(slot)
  }
  return <div>{reports.length > 0 && team && <h3>{L('জমা রিপোর্টের বিস্তারিত', 'Submitted report details')}</h3>}
    {!reports.length && <p>{empty ?? (team
      ? L('এই তারিখে কোনো কর্মী কোনো রিপোর্ট জমা দেননি। উপরের সারাংশে প্রতিটি কর্মীর হাজিরা ও যাচাইকৃত কাজ দেখুন।',
          'No worker submitted a report for this date. The summary above shows every worker’s attendance and verified work.')
      : L('এই শিফটের কোনো রিপোর্ট জমা পড়েনি।', 'No reports submitted for this shift.'))}</p>}
    {reports.map(r => {
      const block = reportReviewBlock({ isOwner: owner, reportLevel: r.level, ownWork: selfMember != null && r.member_id === selfMember })
      return <article className="data-entry-record" key={r.member_id + ':' + r.slot}>
      <b>{r.name} · {L(...roundName(r.slot))}</b>
      <p>{L('জমা এন্ট্রি', 'Reported entries')} {n(r.attempted)}
        {r.merchants != null && <> · {L('মার্চেন্ট', 'Merchants')} {n(r.merchants)}</>}
        {r.entry_minutes != null && <> · {L('এন্ট্রি মিনিট', 'Entry minutes')} {n(r.entry_minutes)}</>}
        {!!r.correction_count && <> · <span className="de-chip">{L('সংশোধিত', 'Corrected')} {n(r.correction_count)}×</span></>}</p>
      {r.note && <p>{r.note}</p>}
      {r.level === 'team_leader' && <p><span className="de-chip">{L(...levelNames.team_leader)}</span></p>}
      {r.reviewed_at ? <p>{L('যাচাইকৃত সঠিক', 'Verified correct')} {n(r.correct ?? 0)}</p>
        : r.returned_at ? <p className="de2-warn" role="status">{L('সংশোধনে ফেরত — কর্মীর নতুন রিপোর্টের অপেক্ষায়', 'Sent back — waiting for the worker’s correction')}: {r.return_note}</p>
        : block === 'own' ? <p role="status">{L('নিজের কাজ নিজে যাচাই করা যায় না।', 'You cannot verify your own work.')}</p>
        : block === 'leader'
        ? <p role="status">{L('টিম লিডারের কাজ জোনাল ম্যানেজার যাচাই করবেন।', 'A team leader’s work is verified by the Zonal Manager.')}</p> : <>
        <ActionForm label={L('যাচাই করুন', 'Verify')} onSave={form => save('review',{member_id:r.member_id,slot:r.slot,correct:numberValue(form,'correct')})}>
          <Count name="correct" label={L('যাচাইকৃত সঠিক এন্ট্রি', 'Verified correct entries')} max={r.attempted} />
        </ActionForm>
        {onReturn && <details><summary>{L('ভুল হলে সংশোধনে ফেরত পাঠান', 'Send back for correction')}</summary>
          <ActionForm label={L('ফেরত পাঠান', 'Send back')} onSave={form => onReturn(r, fieldValue(form, 'note'))}>
            <label className="data-entry-field">{L('কী ঠিক করতে হবে', 'What to correct')}<input name="note" required minLength={3} maxLength={250} /></label>
          </ActionForm></details>}
      </>}
    </article>})}
  </div>
}
function DutyList({ duties, onAction, own = false }: { duties: Duty[]; onAction: Action; own?: boolean }) {
  const { L, n } = usePrefs()
  return <ul className="data-entry-rows">{duties.map(duty => <li key={duty.id}>
    {!own && <><b>{duty.name}</b> · </>}{L(...dutyNames[duty.kind])} · {n(duty.minutes)} {L('মিনিট', 'minutes')}
    <p>{duty.note}</p>
    {duty.approved_at ? L('যাচাইকৃত', 'Verified') : duty.completed_at
      ? own ? L('যাচাই বাকি', 'Awaiting verification') : <ActionForm label={L('দায়িত্ব যাচাই', 'Verify duty')} onSave={() => onAction('approve_duty',{id:duty.id})} />
      : own ? <ActionForm label={L('কাজ শেষ করেছি', 'Mark completed')} onSave={() => onAction('complete_duty',{id:duty.id})} /> : L('কাজ চলছে', 'In progress')}
  </li>)}</ul>
}
function Leaderboard({ people }: { people: Performance[] }) {
  const { L, n } = usePrefs()
  const ranks = [...new Set(people.map(p => p.accuracy).filter((a): a is number => a != null))]
  return <>
    <p>{L('গত ৭ দিনের যাচাইকৃত নির্ভুলতার ভিত্তিতে স্থান। অন্তত ২০টি যাচাইকৃত এন্ট্রি প্রয়োজন। কম বরাদ্দ বা কম কাজ পাওয়ার জন্য কোনো স্কোর কাটা হয় না।',
      'Ranks use verified accuracy over seven days, with a minimum of 20 reviewed entries. Receiving less work does not deduct points.')}</p>
    <div>{people.map(p => <article className="data-entry-record" key={p.member_id}>
      <h3>{p.name} · {p.accuracy == null ? L('নমুনা কম', 'Insufficient sample') : n(ranks.indexOf(p.accuracy)+1) + ' · ' + n(p.accuracy) + '%'}</h3>
      <p>{L('সঠিক এন্ট্রি', 'Correct entries')} {n(p.correct)} / {n(p.attempted)}
        {' · '}{L('দৈনিক মার্চেন্টের যোগফল', 'Sum of daily merchant counts')} {p.merchants == null ? '—' : n(p.merchants)}
        {' · '}{L('যাচাইকৃত রিপোর্ট', 'Verified reports')} {n(p.verified_reports)}</p>
      <p>{L('যাচাইকৃত অতিরিক্ত দায়িত্ব', 'Verified extra duties')} {n(p.verified_duties)}
        {' · '}{L('সিনিয়র দায়িত্বের মিনিট', 'Senior duty minutes')} {n(p.senior_minutes)}
        {' · '}{L('প্রশিক্ষণ মিনিট', 'Training minutes')} {n(p.training_minutes)}
        {' · '}{L('রেফারেন্স', 'Referrals')} {p.reference_count == null ? '—' : n(p.reference_count)}</p>
      <p>{L('অতিরিক্ত এন্ট্রি', 'Extra entry')} {n(p.extra_entry)} · {L('বিগ পার্সেল', 'Big parcels')} {n(p.big_parcel)}
        {' · '}{L('গাড়ি লোড', 'Loading')} {n(p.loading)} · {L('সহযোগিতা', 'Support')} {n(p.assist)}</p>
      {[p.reporting_note,p.collaboration_note,p.contribution_note].filter(Boolean).map((note,index) => <p key={index}>{note}</p>)}
    </article>)}</div>
  </>
}
export function MyDataEntryShift({ children }: { children: ReactNode }) {
  const { session, viewAs } = useAuth()
  if (!session || viewAs) return <>{children}</>
  return <OwnShift key={session.user.id}>{children}</OwnShift>
}
function OwnShift({ children }: { children: ReactNode }) {
  const { L } = usePrefs()
  const state = useLoad(() => rpc<Own>('data_entry_shift_mine'), [])
  const { reload } = state
  const targets = useOwnDataEntryTargets()
  const reloadTargets = targets.reload
  const part2 = useOpsMine()
  const reloadPart2 = part2.reload
  const [dismissed, setDismissed] = useState<string[]>([])
  const [manual, setManual] = useState<{ hub: string; day: string; slot: number } | null>(null)
  useEffect(() => {
    const timer = window.setInterval(() => { if (backgroundOk()) { void reload(); void reloadTargets() } }, 60_000)
    return () => window.clearInterval(timer)
  }, [reload, reloadTargets])
  const hubKey = (h: OwnHub, slot: number) => [h.id,h.day,slot].join(':')
  const opsHub = (h: OwnHub) => part2.ops?.hubs.find(item => item.hub_id === h.id && item.day === h.day) ?? null
  // A worker whose attendance is not recorded yet ('pending') is offered the due report too: the server accepts it
  // and the report itself confirms them as present. Absent and leave are not offered a report.
  const due = (state.data?.hubs ?? []).flatMap(hub => ['present','late','half_day','pending'].includes(hub.attendance ?? '')
    ? hub.due_slots.map(slot => ({ hub, slot })) : [])
  // DE-SET-01: one report pop-up for every entry point — the automatic due round, a "Submit" button, a correction.
  // An open correction belongs to the original operating day, even when a poll rolls the hub to a new day.
  const manualHub = manual ? state.data?.hubs.find(h => h.id === manual.hub && h.day === manual.day) : undefined
  const popup = manualHub && manual ? { hub: manualHub, slot: manual.slot } : due.find(({hub,slot}) => !dismissed.includes(hubKey(hub,slot)))
  const openReport = (hub: OwnHub, slot: number) => { setDismissed(items => items.filter(k => k !== hubKey(hub,slot))); setManual({ hub: hub.id, day: hub.day, slot }) }
  const unmatched = (targets.data ?? []).filter(report =>
    !state.data?.hubs.some(hub => hub.id === report.hub_id && hub.day === report.date))
  if (state.loading && !state.data && !state.error) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
  const retryShift = state.error ? <div className="panel" role="alert">
    <p>{L('শিফটের সর্বশেষ তথ্য আনা যায়নি।', 'Could not refresh shift details.')}</p>
    <button type="button" disabled={state.loading} onClick={() => void reload()}>{L('শিফট আবার আনুন', 'Retry shift')}</button>
  </div> : null
  if (!state.data?.hubs.length && !state.data?.heads.length && !unmatched.length) return <>{retryShift}{children}</>
  const save = (hub: OwnHub): Action => async (name,values) => { await action(hub.id,hub.day,name,values); await Promise.all([reload(), reloadTargets(), reloadPart2()]) }
  const refreshAll = async () => { await Promise.all([reload(), reloadTargets(), reloadPart2()]) }
  return <>
  {retryShift}
  <section className="panel data-entry-panel de-staff">
    <h2>{L('আজকের ডাটা এন্ট্রি', 'Today’s data entry')}</h2>
    {targets.error ? <p role="status">{L('সর্বশেষ টার্গেট লোড হয়নি।', 'Could not refresh the target.')}</p> : null}
    {unmatched.map(report => <TargetExplanation key={report.hub_id} report={report} />)}
    {state.data?.hubs.map(hub => {
      const report = targets.data?.find(item => item.hub_id === hub.id && item.date === hub.day)
      const worker = report?.worker
      const remaining = worker?.actual_remaining?.parcels ?? null
      const target = remaining == null || worker == null ? null : remaining + worker.completed
      const ops = opsHub(hub)
      const dueHere = due.filter(item => item.hub.id === hub.id)
      return <article className="data-entry-record" key={hub.id}>
      {/* DE-SET-01 staff dashboard: the hero is the one place for avatar, progress, today's target / done / left, duties,
          extra work (only when there is some) and the report timeline. Nothing below repeats those numbers. */}
      <StaffHero hub={hub} ops={ops}
        duties={(part2.duties?.items ?? []).filter(duty => duty.hub_id === hub.id && duty.date === hub.day)} />
      {!ops && <EntryMetrics metrics={[
        { label: target == null ? L('সম্ভাব্য টার্গেট', 'Forecast target') : L('আজকের বরাদ্দ', 'Today’s allocation'), value: target ?? worker?.forecast?.parcels ?? null },
        { label: L('যাচাইকৃত সম্পন্ন', 'Verified complete'), value: worker?.completed ?? null },
        { label: L('প্রকৃত কাজ বাকি', 'Actual remaining'), value: remaining },
      ]} />}
      {dueHere.length > 0 && <div className="data-entry-actions de-staff-due">
        {dueHere.map(({slot}) => <button type="button" key={slot} onClick={() => openReport(hub, slot)}>
          {L(...(slot <= 3 ? stages[slot - 1] : slotName(slot)))} · {L('জমা দিন', 'Submit')}
        </button>)}
      </div>}
      <OwnShiftTiming hub={hub.id} dueSlots={hub.due_slots} opened={ops ? new Set(ops.rounds.map(r => r.slot)) : undefined} />
      <OwnAttendance hub={hub} onAttend={async () => { await save(hub)('attend', {}) }} />
      {ops && <OwnOps ops={ops} duties={part2.duties?.items ?? []} colleagues={hub.colleagues} reload={refreshAll} compact />}
      {hub.duties.length > 0 && <section className="data-entry-chart" aria-label={L('অতিরিক্ত দায়িত্ব', 'Extra duties')}>
        <h3>{L('অতিরিক্ত দায়িত্ব', 'Extra duties')}</h3>
        <DutyList duties={hub.duties} onAction={save(hub)} own />
      </section>}
      <details className="data-entry-chart de-staff-more">
        <summary>{L('রিপোর্টের অবস্থা ও ইতিহাস', 'Report status and history')}</summary>
        {ops ? <OwnRounds ops={ops} onChanged={refreshAll} onOpen={slot => openReport(hub, slot)} /> : <ol>{hub.due_slots.length ? hub.due_slots.map(slot => <li key={slot}>
          <div className="data-entry-chart-label"><span>{L(...(slot <= 3 ? stages[slot - 1] : slotName(slot)))}</span><strong>{L('এখন জমা দিন', 'Due now')}</strong></div>
          <button type="button" onClick={() => openReport(hub, slot)}>{L('রিপোর্ট খুলুন', 'Open report')}</button>
        </li>) : <li>{L('এখন জমা দেওয়ার প্রয়োজন নেই', 'Not currently due')}</li>}</ol>}
        <StaffWeek hubId={hub.id} />
        {report && <TargetExplanation report={report} compact />}
      </details>
      {!!hub.colleagues.length && <details><summary>{L('জোনাল ম্যানেজারকে আপডেট দিন', 'Update the Zonal Manager')}</summary>
        <ActionForm label={L('আপডেট পাঠান', 'Send update')}
          onSave={form => save(hub)('peer',{member_id:fieldValue(form,'member'),kind:fieldValue(form,'kind'),note:fieldValue(form,'note')})}>
          <Choose name="member" label={L('সহকর্মী', 'Colleague')} choices={hub.colleagues} />
          <Choose name="kind" label={L('আপডেটের ধরন', 'Update type')}
            choices={Object.entries(updateNames).map(([id,label]) => ({id,name:L(...label)}))} />
          <Notes label={L('কি হয়েছে?', 'What happened?')} max={500} required />
        </ActionForm>
      </details>}
    </article>
    })}
    <MyPerformance />
    {!!state.data?.heads.length && <details><summary>Data Entry Head</summary>
      <DataEntryShiftHub hubs={state.data.heads} page="live" delegated />
    </details>}
    {popup && <ReportPopup key={hubKey(popup.hub,popup.slot)} hub={popup.hub} slot={popup.slot} ops={opsHub(popup.hub)}
      onClose={() => { setManual(null); setDismissed(items => [...items,hubKey(popup.hub,popup.slot)]) }} onDone={refreshAll} />}
  </section>
  {/* The rest of the staff panel (attendance, accounts, bills, route, complaints) stays for Data Entry staff too. */}
  {children}
  </>
}

/** The pop-up report form. Any number of rounds; cumulative; one report per round (a resend is harmless). The same ReportForm as
 *  everywhere; its one Submit button stays above the phone keyboard and the Android navigation bar (data-entry.css .rp-submit). */
function ReportPopup({ hub, slot, ops, onClose, onDone }: { hub: OwnHub; slot: number; ops: Parameters<typeof OwnRounds>[0]['ops'] | null; onClose: () => void; onDone: () => Promise<void> }) {
  const { L } = usePrefs()
  const points = usePoints(hub.id)
  const point = points.find(p => p.slot === slot)
  const name = point ? roundLabel(point, points.indexOf(point), points) : slot <= 3 && !points.length ? stages[slot - 1] : slotName(slot)
  const round = ops?.rounds.find(r => r.slot === slot)
  const prev = ops ? [...ops.rounds].filter(r => r.slot < slot && r.report).pop()?.report ?? null : null
  const existing = round?.report ?? null
  return <Modal title={hub.name + ' · ' + L(...name)} onClose={onClose} actions={null}>
    {/* This pop-up opens by itself. Focus lands here, not in the number box: on a phone that box would open the keyboard at once,
        cover the form and hide the bottom bar. The worker taps the box to type. */}
    <div data-autofocus tabIndex={-1} className="rp-focus">
    <ReportForm hub={hub.id} day={hub.day} slot={slot} smart={!!(ops?.smart ?? hub.smart)} existing={existing}
      title={name} at={point?.at ?? round?.opens_at ?? null} onLater={onClose}
      previous={prev ? { attempted: prev.attempted, merchants: prev.merchants } : !existing && hub.last_attempted != null ? { attempted: hub.last_attempted, merchants: null } : null}
      onDone={async () => { await onDone(); onClose() }} />
    </div>
  </Modal>
}

function StaffWeek({ hubId }: { hubId: string }) {
  const { L } = usePrefs()
  const [week, setWeek] = useState<{rows: {work_date: string; hub_id: string; target: number | null; assigned: number | null; submitted: number | null; verified: number | null}[]} | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    supabase.rpc('data_entry_staff_week', {p_days: 7}).then(({data,error}) => {
      if (!active) return
      if (error || !data || !Array.isArray(data.rows)) setFailed(true)
      else setWeek(data)
    })
    return () => { active = false }
  }, [])
  const rows = (week?.rows ?? []).filter(row => row.hub_id === hubId).sort((a,b) => a.work_date.localeCompare(b.work_date))
  const max = Math.max(1, ...rows.flatMap(row => [row.target ?? 0,row.assigned ?? 0,row.submitted ?? 0,row.verified ?? 0]))
  return <section className="data-entry-chart">
    <h3>{L('আমার গত ৭ দিনের কাজ', 'My last seven days')}</h3>
    {failed ? <p role="status">{L('ইতিহাস এখন পাওয়া যাচ্ছে না।', 'History is currently unavailable.')}</p> : !week ? <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p> : !rows.length ? <p>{L('এই হাবে কাজের ইতিহাস নেই।', 'No work history for this hub.')}</p> : rows.map(row => <div key={row.work_date}>
      <strong>{row.work_date}</strong>
      {([{label:L('টার্গেট','Target'),value:row.target},{label:L('বরাদ্দ','Assigned'),value:row.assigned},{label:L('জমা','Submitted'),value:row.submitted},{label:L('যাচাইকৃত','Verified'),value:row.verified}]).map(item => <div key={item.label}>
        <div className="data-entry-chart-label"><span>{item.label}</span><strong>{item.value ?? '—'}</strong></div>
        {item.value != null && <div className="data-entry-track data-entry-remaining" aria-hidden="true"><span className="data-entry-verified" style={{width:Math.max(0,Math.min(100,item.value/max*100))+'%'}} /></div>}
      </div>)}
    </div>)}
  </section>
}
