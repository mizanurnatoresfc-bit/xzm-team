/** DE-S02 (Smart Data Entry 2.0 · Part 02) — types of the Part 02 answers and the PURE rules the screens share.
 *  No React and no database here, so node can test every rule. The database enforces each one; these helpers decide
 *  what to SHOW so a person is never offered a button the server will refuse. */

export type Pair = [string, string]
export type Fmt = (value: number) => string
const plain: Fmt = value => String(value)

// ---------------------------------------------------------------------------------------------- report rounds
export type RoundKind = 'scheduled' | 'extra'
export type Checkpoint = { slot: number; minute: number; at: string; kind?: RoundKind; final?: boolean; reason?: string }
export type RoundRole = 'opening' | 'progress' | 'final' | 'extra'

export const roundNames: Record<RoundRole, Pair> = {
  opening: ['শুরুর রিপোর্ট', 'Opening report'],
  progress: ['অগ্রগতি রিপোর্ট', 'Progress report'],
  final: ['শেষ রিপোর্ট (লোডের আগে)', 'Closing report (before loading)'],
  extra: ['অতিরিক্ত রিপোর্ট', 'Extra report'],
}

/** What a round is called. `index` is the position among ALL points; `points` is the whole list for the day.
 *  An older database sends no kind/final: the first is the opening, the last the closing report, the rest progress. */
export function roundRole(point: Pick<Checkpoint, 'kind' | 'final'>, index: number, points: Pick<Checkpoint, 'kind' | 'final'>[]): RoundRole {
  if (point.kind === 'extra') return 'extra'
  const scheduled = points.filter(p => p.kind !== 'extra')
  const rank = scheduled.indexOf(point as never)
  const position = rank >= 0 ? rank : index
  const isFinal = point.final ?? (position === scheduled.length - 1)
  if (isFinal && scheduled.length > 1) return 'final'
  if (position === 0) return scheduled.length === 1 ? 'final' : 'opening'
  return 'progress'
}
export function roundLabel(point: Checkpoint, index: number, points: Checkpoint[]): Pair {
  return roundNames[roundRole(point, index, points)]
}
/** A fallback name when only the slot number is known (an older database, a slot outside the timeline). */
export function slotName(slot: number): Pair { return [`রিপোর্ট ${slot}`, `Report ${slot}`] }

// ---------------------------------------------------------------------------------------------- cumulative reports
/** Reports are cumulative: 100 → 150 → 200. The change this round is the difference to the previous one. */
export function cumulativeDelta(previous: number | null | undefined, current: number | null | undefined) {
  if (current == null || Number.isNaN(current)) return null
  return current - (previous ?? 0)
}
/** "১০০ → ১৫০ (+৫০)"; a lower figure is flagged instead of shown as a negative gain. */
export function cumulativeText(previous: number | null | undefined, current: number | null | undefined, fmt: Fmt = plain) {
  const delta = cumulativeDelta(previous, current)
  if (delta == null) return ''
  if (previous == null || previous === 0) return `${fmt(current as number)} (+${fmt(delta)})`
  if (delta < 0) return `${fmt(previous)} → ${fmt(current as number)} (${fmt(delta)})`
  return `${fmt(previous)} → ${fmt(current as number)} (+${fmt(delta)})`
}
export type ReportDraft = { attempted?: string | number | null; merchants?: string | number | null; minutes?: string | number | null; note?: string | null }
export type ReportPrevious = { attempted?: number | null; merchants?: number | null; minutes?: number | null }
const toInt = (v: string | number | null | undefined) => v == null || String(v).trim() === '' ? null : Number(v)

/** Form values → the payload `data_entry_shift_action('report')` expects, or the first problem.
 *  Entries are required; merchants are required in a Smart Pickup hub; minutes and the note are always optional. */
export function reportPayload(slot: number, raw: ReportDraft, opts: { smart: boolean; previous?: ReportPrevious | null }):
  { ok: true; values: Record<string, number | string | null> } | { ok: false; error: 'entries' | 'merchants' | 'minutes' | 'cumulative_entries' | 'cumulative_merchants' } {
  const attempted = toInt(raw.attempted), merchants = toInt(raw.merchants), minutes = toInt(raw.minutes)
  if (attempted == null || !Number.isInteger(attempted) || attempted < 0 || attempted > 100000) return { ok: false, error: 'entries' }
  if (merchants == null ? opts.smart : (!Number.isInteger(merchants) || merchants < 0 || merchants > attempted)) return { ok: false, error: 'merchants' }
  if (minutes != null && (!Number.isInteger(minutes) || minutes < 0 || minutes > 720)) return { ok: false, error: 'minutes' }
  if (opts.previous?.attempted != null && attempted < opts.previous.attempted) return { ok: false, error: 'cumulative_entries' }
  if (opts.previous?.merchants != null && merchants != null && merchants < opts.previous.merchants) return { ok: false, error: 'cumulative_merchants' }
  return { ok: true, values: { slot, attempted, merchants, entry_minutes: minutes, note: (raw.note ?? '').trim() } }
}
export const reportErrorText: Record<string, Pair> = {
  entries: ['মোট এন্ট্রি দিন (০ বা তার বেশি)।', 'Enter the total entries (0 or more).'],
  merchants: ['মোট মার্চেন্ট সংখ্যা দিন; এন্ট্রির চেয়ে বেশি হবে না।', 'Enter the total merchants; not more than the entries.'],
  minutes: ['মিনিট ঐচ্ছিক; দিলে ০–৭২০ এর মধ্যে হতে হবে।', 'Minutes are optional; if given they must be 0–720.'],
  cumulative_entries: ['এই রিপোর্ট আগের রিপোর্টের মোটের চেয়ে কম হতে পারে না (রিপোর্ট ক্রমযোজিত)।', 'Totals are cumulative: this cannot be lower than the previous report.'],
  cumulative_merchants: ['মার্চেন্ট সংখ্যা আগের রিপোর্টের চেয়ে কম হতে পারে না।', 'Merchants cannot be lower than the previous report.'],
}

export type OwnReport = {
  attempted: number; merchants: number | null; entry_minutes: number | null; note: string; submitted_at: string
  reviewed_at: string | null; correct: number | null; returned_at: string | null; return_note: string | null; correction_count: number
}
export type RoundState = 'locked' | 'open' | 'submitted' | 'verified' | 'returned'
/** What the worker's card for one round shows. A returned report is open again for correction; a verified one is final. */
export function roundState(report: Pick<OwnReport, 'reviewed_at' | 'returned_at'> | null | undefined): RoundState {
  if (!report) return 'open'
  if (report.reviewed_at) return 'verified'
  if (report.returned_at) return 'returned'
  return 'submitted'
}
export const canEditRound = (state: RoundState) => state === 'open' || state === 'submitted' || state === 'returned'

// ---------------------------------------------------------------------------------------------- forecast
export type ForecastInfo = { parcels: number | null; merchants?: number | null; source?: string | null; reason?: string | null; samples?: number | null; min_days?: number | null }
export const forecastSourceNames: Record<string, Pair> = {
  manager_override: ['জোনাল ম্যানেজারের পরিবর্তন', 'Zonal Manager change'],
  verified_average: ['গত ৭ দিনের যাচাইকৃত পিকআপের গড়', 'Average of the last 7 verified days'],
  first_estimate: ['জোনাল ম্যানেজারের প্রথম অনুমান', 'Zonal Manager’s first estimate'],
  none: ['কোনো তথ্য নেই', 'No data'],
}
export const noForecastText: Pair = ['পূর্বাভাস নেই — প্রথম সম্ভাব্য মোট পিকআপ দিন', 'No forecast — enter the first expected total pickup']
/** Never shows 0 for "unknown": a missing forecast says so and asks for the first estimate. */
export function forecastView(f: ForecastInfo | null | undefined) {
  if (!f || f.parcels == null) {
    const thin = f?.reason === 'insufficient_history'
    return {
      known: false as const, value: null,
      text: thin ? ['পর্যাপ্ত যাচাইকৃত দিন নেই — প্রথম সম্ভাব্য মোট পিকআপ দিন', 'Not enough verified days — enter the first expected total pickup'] as Pair : noForecastText,
      source: forecastSourceNames.none, needsFirstEstimate: true,
    }
  }
  return { known: true as const, value: f.parcels, text: null, source: forecastSourceNames[f.source ?? ''] ?? forecastSourceNames.verified_average, needsFirstEstimate: false }
}

// ---------------------------------------------------------------------------------------------- allocation
export type Basic = { source: 'person' | 'level' | 'default' | null; working_minutes: number | null; break_minutes: number | null; parcels_per_hour: number | null; points_per_hour: number | null; daily_parcels: number | null }
export type LedgerWorker = {
  member_id: string; name: string; level: string; attendance: string | null; basic: Basic | null; planned: number | null
  entitled: number; completed: number; remaining: number; reported: number; excess: number
  pin: number | null; pin_kind: 'override' | 'transfer' | null; pin_reason: string; shortfall_by_others: number; rule_break: boolean; protected: boolean; basic_source?: string | null
}
export type LedgerTotals = { allocated: number; completed: number; remaining: number; excess: number; unassigned: number | null; completed_outside_roster?: number }

/** allocated + unassigned = the real total, and nobody's entitlement is smaller than their verified work (minus a frozen excess). */
export function ledgerCheck(actual: number | null | undefined, totals: Pick<LedgerTotals, 'allocated' | 'unassigned'>, workers: Pick<LedgerWorker, 'entitled' | 'completed' | 'excess'>[] = []) {
  if (actual == null) return { ok: true, gap: 0, reason: 'no_total' as const }
  const unassigned = totals.unassigned ?? actual - totals.allocated
  const gap = actual - (totals.allocated + unassigned)
  if (gap !== 0) return { ok: false, gap, reason: 'identity' as const }
  if (unassigned < 0) return { ok: false, gap: unassigned, reason: 'over_allocated' as const }
  if (workers.some(w => w.entitled + w.excess < w.completed)) return { ok: false, gap: 0, reason: 'lost_work' as const }
  return { ok: true, gap: 0, reason: 'ok' as const }
}
export const basicSourceNames: Record<string, Pair> = {
  person: ['ব্যক্তিগত Basic Target', 'Personal Basic Target'],
  level: ['ধরন (জুনিয়র/সিনিয়র/টিম লিডার) অনুযায়ী Basic Target', 'Basic Target for the level'],
  default: ['সাধারণ নির্ধারিত সক্ষমতা', 'Standard stored capacity'],
}
/** Rank bonus is counted once: it applies only when no person or level Basic Target is set. */
export function rankBonusApplies(source: string | null | undefined) { return source == null || source === 'default' }
export const singleBenefitNote: Pair = [
  'একই সুবিধা দুইবার গোনা হয় না: ব্যক্তিগত বা ধরন অনুযায়ী Basic Target থাকলে র‍্যাঙ্কের বাড়তি ধরা হয় না।',
  'A benefit is never counted twice: when a person or level Basic Target is set, the rank bonus is not added.']

// ---------------------------------------------------------------------------------------------- live control tiles
export type LiveTotals = {
  forecast: number | null; actual: number | null; allocated: number | null; completed: number | null; remaining: number | null; unassigned: number | null
  excess: number | null; workers: number; present: number; not_present: number; duties_total: number; duties_done: number; duties_submitted: number
  duties_pending: number; duties_overdue: number; mismatches: number; reported: number; not_reported: number
}
export type ListKey = 'workers' | 'present' | 'not_present' | 'duties_done' | 'duties_pending' | 'duties_overdue' | 'mismatches' | 'reported' | 'not_reported' | 'forecast' | 'actual' | 'unassigned'
export type Tile = { key: ListKey; label: Pair; value: number | null; tone?: 'ok' | 'warn' | 'bad' }
/** The clickable numbers of Smart Live Control, in reading order. Every tile has a list behind it. */
export function liveTiles(t: LiveTotals): Tile[] {
  return [
    { key: 'forecast', label: ['সম্ভাব্য মোট পিকআপ', 'Expected total pickup'], value: t.forecast },
    { key: 'actual', label: ['বাস্তব মোট পিকআপ', 'Real total pickup'], value: t.actual },
    { key: 'workers', label: ['মোট বরাদ্দ', 'Total allocated'], value: t.allocated },
    { key: 'workers', label: ['মোট সম্পন্ন', 'Total completed'], value: t.completed, tone: 'ok' },
    { key: 'workers', label: ['মোট বাকি', 'Total remaining'], value: t.remaining },
    { key: 'unassigned', label: ['বরাদ্দহীন কাজ', 'Unassigned work'], value: t.unassigned, tone: (t.unassigned ?? 0) > 0 ? 'warn' : undefined },
    { key: 'present', label: ['উপস্থিত কর্মী', 'Present workers'], value: t.present, tone: 'ok' },
    { key: 'duties_done', label: ['দায়িত্ব সম্পন্ন', 'Duties done'], value: t.duties_done, tone: 'ok' },
    { key: 'duties_pending', label: ['দায়িত্ব বাকি', 'Duties pending'], value: t.duties_pending + t.duties_submitted },
    { key: 'duties_overdue', label: ['দায়িত্বের সময় পার', 'Duties overdue'], value: t.duties_overdue, tone: t.duties_overdue > 0 ? 'bad' : undefined },
    { key: 'mismatches', label: ['বণ্টন অসামঞ্জস্য', 'Allocation mismatches'], value: t.mismatches, tone: t.mismatches > 0 ? 'bad' : undefined },
    { key: 'reported', label: ['রিপোর্ট দিয়েছেন', 'Reported'], value: t.reported, tone: 'ok' },
    { key: 'not_reported', label: ['রিপোর্ট বাকি', 'Not reported'], value: t.not_reported, tone: t.not_reported > 0 ? 'warn' : undefined },
  ]
}
export const listTitles: Record<ListKey, Pair> = {
  forecast: ['সম্ভাব্য পিকআপের উৎস', 'Where the forecast comes from'], actual: ['বাস্তব মোট পিকআপ', 'Real total pickup'],
  workers: ['কর্মীভিত্তিক বরাদ্দ, সম্পন্ন ও বাকি', 'Allocated, completed and remaining by person'], unassigned: ['বরাদ্দহীন কাজ', 'Unassigned work'],
  present: ['উপস্থিত কর্মী', 'Present workers'], not_present: ['উপস্থিত নন', 'Not present'],
  duties_done: ['যাচাইকৃত দায়িত্ব', 'Verified duties'], duties_pending: ['বাকি দায়িত্ব', 'Pending duties'], duties_overdue: ['সময় পার হওয়া দায়িত্ব', 'Overdue duties'],
  mismatches: ['বণ্টন অসামঞ্জস্য (যাচাই কিউ)', 'Allocation mismatches (verification queue)'], reported: ['যারা রিপোর্ট দিয়েছেন', 'Who has reported'], not_reported: ['যাদের রিপোর্ট বাকি', 'Who has not reported'],
}

// ---------------------------------------------------------------------------------------------- duties
export type DutyStatus = 'open' | 'submitted' | 'verified' | 'returned' | 'cancelled'
export const dutyStatusNames: Record<DutyStatus, Pair> = {
  open: ['করতে হবে', 'To do'], submitted: ['যাচাইয়ের অপেক্ষায়', 'Awaiting verification'], verified: ['যাচাইকৃত', 'Verified'],
  returned: ['সংশোধন করুন', 'Returned for correction'], cancelled: ['বাতিল', 'Cancelled'],
}
export const importanceNames: Record<string, Pair> = { low: ['কম', 'Low'], normal: ['সাধারণ', 'Normal'], high: ['জরুরি', 'High'], critical: ['অত্যন্ত জরুরি', 'Critical'] }
export const impactNames: Record<string, Pair> = { none: ['কোনো প্রভাব নেই', 'No impact'], low: ['কম প্রভাব', 'Low impact'], medium: ['মাঝারি প্রভাব', 'Medium impact'], high: ['বেশি প্রভাব', 'High impact'] }
export const recurrenceNames: Record<string, Pair> = { daily: ['প্রতিদিন', 'Every day'], weekly: ['নির্দিষ্ট বার', 'Chosen weekdays'], once: ['এককালীন', 'One time'] }
/** ISO weekday numbers 1..7 as the database expects. */
export const weekdayNames: [number, Pair][] = [[1, ['সোম', 'Mon']], [2, ['মঙ্গল', 'Tue']], [3, ['বুধ', 'Wed']], [4, ['বৃহ', 'Thu']], [5, ['শুক্র', 'Fri']], [6, ['শনি', 'Sat']], [7, ['রবি', 'Sun']]]

export type DutyBoardItem = { id: string; status: DutyStatus; can_decide: boolean; overdue?: boolean; member_id?: string }
/** A verify / return button exists only when the server said so and the duty is waiting. Never one's own, never a leader's for a Head. */
export function canDecideDuty(item: Pick<DutyBoardItem, 'status' | 'can_decide'>) { return item.status === 'submitted' && item.can_decide === true }
/** An item the worker may still work on. */
export const dutyOpenForWork = (status: DutyStatus) => status === 'open' || status === 'returned'
export type DutyForm = {
  title?: string; detail?: string; recurrence?: string; weekdays?: number[]; once_date?: string; due_time?: string; minutes?: string | number
  importance?: string; impact?: string; require_proof?: boolean; all_team?: boolean; hub_ids?: string[]; levels?: string[]; member_ids?: string[]
  starts_on?: string; ends_on?: string; active?: boolean
}
/** Form → `data_entry_duty_save` payload, or the first problem. At least one assignee choice is required. */
export function dutyPayload(f: DutyForm): { ok: true; values: Record<string, unknown> } | { ok: false; error: 'title' | 'recurrence' | 'weekdays' | 'date' | 'minutes' | 'assignee' | 'ends' } {
  const title = (f.title ?? '').trim()
  if (title.length < 2 || title.length > 120) return { ok: false, error: 'title' }
  if (!['daily', 'weekly', 'once'].includes(f.recurrence ?? '')) return { ok: false, error: 'recurrence' }
  if (f.recurrence === 'weekly' && !(f.weekdays?.length)) return { ok: false, error: 'weekdays' }
  if (f.recurrence === 'once' && !f.once_date) return { ok: false, error: 'date' }
  const minutes = f.minutes === '' || f.minutes == null ? 0 : Number(f.minutes)
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 480) return { ok: false, error: 'minutes' }
  if (!f.all_team && !(f.hub_ids?.length) && !(f.levels?.length) && !(f.member_ids?.length)) return { ok: false, error: 'assignee' }
  if (f.ends_on && f.starts_on && f.ends_on < f.starts_on) return { ok: false, error: 'ends' }
  return { ok: true, values: {
    title, detail: (f.detail ?? '').trim(), recurrence: f.recurrence, weekdays: f.recurrence === 'weekly' ? f.weekdays : [],
    once_date: f.recurrence === 'once' ? f.once_date : null, due_time: f.due_time || null, minutes,
    importance: f.importance ?? 'normal', impact: f.impact ?? 'low', require_proof: !!f.require_proof, all_team: !!f.all_team,
    hub_ids: f.hub_ids ?? [], levels: f.levels ?? [], member_ids: f.member_ids ?? [],
    ...(f.starts_on ? { starts_on: f.starts_on } : {}), ends_on: f.ends_on || null, active: f.active ?? true } }
}
export const dutyErrorText: Record<string, Pair> = {
  title: ['দায়িত্বের নাম লিখুন।', 'Write the duty name.'], recurrence: ['প্রতিদিন, নির্দিষ্ট বার বা এককালীন বাছুন।', 'Choose daily, weekdays or one time.'],
  weekdays: ['অন্তত একটি বার বাছুন।', 'Choose at least one weekday.'], date: ['এককালীন দায়িত্বের তারিখ দিন।', 'Give the date of the one-time duty.'],
  minutes: ['সময় ০–৪৮০ মিনিটের মধ্যে দিন।', 'Time must be 0–480 minutes.'], assignee: ['কাকে দেওয়া হবে বাছুন: পুরো টিম, হাব, ধরন বা ব্যক্তি।', 'Choose who gets it: whole team, hubs, levels or persons.'],
  ends: ['শেষ তারিখ শুরুর আগে হতে পারে না।', 'The end date cannot be before the start.'],
}
export function dutySubmitProblem(item: { require_proof: boolean }, report: string, proof: string): 'empty' | 'proof' | null {
  const r = report.trim(), p = proof.trim()
  if (!r && !p) return 'empty'
  if (item.require_proof && !p) return 'proof'
  return null
}

// ---------------------------------------------------------------------------------------------- report plan
/** "0, 90, 180" → [0, 90, 180]; null when not strictly increasing or outside the shift. */
export function parseOffsets(text: string, openMinutes: number): number[] | null {
  const parts = text.split(/[\s,]+/).filter(Boolean).map(Number)
  if (parts.length < 1 || parts.length > 8 || parts.some(p => !Number.isInteger(p) || p < 0)) return null
  for (let i = 1; i < parts.length; i++) if (parts[i] <= parts[i - 1]) return null
  return parts[parts.length - 1] < openMinutes ? parts : null
}
export const triggerNames: Record<string, Pair> = {
  'trigger:parcels_up': ['বাস্তব পার্সেল বেড়েছে', 'Real parcels went up'], 'trigger:work_left': ['বাকি কাজ বেশি', 'A lot of work is left'],
}
export const transferKindNames: Record<string, Pair> = { handover: ['কাজ হস্তান্তর', 'Hand over work'], assist: ['সহযোগিতা', 'Help'], excess_approval: ['অতিরিক্ত কাজ অনুমোদন', 'Approve extra work'] }
export const transferStatusNames: Record<string, Pair> = { pending: ['অপেক্ষায়', 'Pending'], approved: ['অনুমোদিত', 'Approved'], rejected: ['বাতিল', 'Rejected'], cancelled: ['তুলে নেওয়া', 'Cancelled'] }
export const queueKindNames: Record<string, Pair> = {
  allocation_excess: ['বরাদ্দের বেশি যাচাইকৃত কাজ', 'Verified work beyond the allocation'], total_below_completed: ['মোট পিকআপ সম্পন্ন কাজের চেয়ে কম', 'Total below the completed work'],
  report_mismatch: ['রিপোর্ট অমিল', 'Report mismatch'], duty_overdue: ['দায়িত্বের সময় পার', 'Duty overdue'], pickup_unverified: ['পিকআপ যাচাই বাকি', 'Pickup not verified'],
}
export const queueDetailNames: Record<string, Pair> = {
  entitled: ['বরাদ্দ', 'Allocated'], completed: ['যাচাইকৃত সম্পন্ন', 'Verified done'], reported: ['জমা দেওয়া', 'Reported'], excess: ['বরাদ্দের বেশি', 'Beyond allocation'],
  total: ['মোট পিকআপ', 'Real total'],
}
export const ledgerEventNames: Record<string, Pair> = {
  pickup_updated: ['মোট পিকআপ বদলেছে', 'Real total changed'], volume_entered: ['মোট পিকআপ দেওয়া হয়েছে', 'Total entered'], attendance_updated: ['হাজিরা বদলেছে', 'Attendance changed'],
  shift_report_verified: ['রিপোর্ট যাচাই হয়েছে', 'Report verified'], manual_override: ['জোনাল ম্যানেজারের ওভাররাইড', 'Manual override'], override_released: ['ওভাররাইড তুলে নেওয়া', 'Override released'],
  transfer_approved: ['ট্রান্সফার অনুমোদিত', 'Transfer approved'], transfer_in: ['কাজ পেয়েছেন', 'Work received'], transfer_out: ['কাজ দিয়েছেন', 'Work handed over'],
  extra_work_approved: ['অতিরিক্ত কাজ অনুমোদিত', 'Extra work approved'], schedule: ['স্বয়ংক্রিয় পুনর্বণ্টন', 'Automatic re-split'], smart_mode: ['স্মার্ট পিকআপ চালু', 'Smart Pickup switched on'],
  forecast_updated: ['পূর্বাভাস বদলেছে', 'Forecast changed'], duty_saved: ['দায়িত্ব বদলেছে', 'Duty changed'], first_calculation: ['প্রথম বণ্টন', 'First split'],
}
