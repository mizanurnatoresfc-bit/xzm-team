/** DE-S01 — pure rules the Data Entry screens share. The database enforces every one of them;
 *  these helpers only decide what to SHOW so a person is not offered a button the server will refuse. */

export type EntryLevel = 'junior' | 'senior' | 'team_leader'
export const entryLevels: EntryLevel[] = ['junior', 'senior', 'team_leader']
export const levelNames: Record<EntryLevel, [string, string]> = {
  junior: ['জুনিয়র', 'Junior'],
  senior: ['সিনিয়র', 'Senior'],
  team_leader: ['টিম লিডার', 'Team leader'],
}

/** States a Head or the Zonal Manager can record for a worker. */
export const decidableStates = ['present', 'late', 'half_day', 'absent', 'leave', 'off'] as const
export type DecidableState = typeof decidableStates[number]

/** Where an attendance came from, as the database reports it. */
export const attendanceSourceNames: Record<string, [string, string]> = {
  self: ['নিজে দিয়েছেন', 'Self'],
  head: ['দায়িত্বপ্রাপ্ত কর্মী', 'Head'],
  zonal: ['জোনাল ম্যানেজার', 'Zonal Manager'],
  legacy: ['আগের হাজিরা খাতা থেকে', 'Carried from the old register'],
}

export const MAX_HEADS_PER_HUB = 2

/** A report may be verified by this viewer: never your own, and a team leader's only by the Zonal Manager.
 *  DE-S02 adds `ownWork` (additive): the viewer's own report gets 'own' and no verify or return button. */
export function reportReviewBlock(opts: { isOwner: boolean; reportLevel?: string | null; ownWork?: boolean }): 'own' | 'leader' | null {
  if (opts.ownWork) return 'own'
  return opts.reportLevel === 'team_leader' && !opts.isOwner ? 'leader' : null
}

export function canAppointAnotherHead(activeHeads: number, alreadyHead: boolean) {
  return alreadyHead || activeHeads < MAX_HEADS_PER_HUB
}

/** Basic Target form values -> the exact payload the RPC expects; null when something is missing or out of range. */
export function basicTargetPayload(raw: Record<string, string>) {
  const num = (k: string) => (raw[k] ?? '').trim() === '' ? NaN : Number(raw[k])
  const working = num('working_minutes'), brk = num('break_minutes')
  const parcels = num('initial_parcels_per_hour'), points = num('initial_points_per_hour')
  if (![working, brk, parcels, points].every(Number.isFinite)) return null
  if (!Number.isInteger(working) || working < 1 || working > 1440) return null
  if (!Number.isInteger(brk) || brk < 0 || brk > working) return null
  if (parcels <= 0 || points <= 0) return null
  return { working_minutes: working, break_minutes: brk, initial_parcels_per_hour: parcels, initial_points_per_hour: points }
}

/** Own attendance button: what the worker's card should say. */
export function attendanceCard(hub: { independent?: boolean; can_attend?: boolean; attendance: string | null; attendance_source?: string | null }) {
  if (!hub.independent) return { kind: 'general' as const }
  if (hub.attendance_source === 'self' || hub.attendance_source === 'head' || hub.attendance_source === 'zonal') return { kind: 'recorded' as const }
  if (hub.can_attend) return { kind: 'open' as const }
  if (hub.attendance_source === 'legacy') return { kind: 'recorded' as const }
  return { kind: 'closed' as const }
}

/* ---------------------------------------------------------------------------------------------------------
 * DE-S03 — Smart Performance. The database computes every number; these helpers only word and group them.
 * ------------------------------------------------------------------------------------------------------- */

/** The four Zonal Manager pages. Old page paths still open (they redirect). */
export const dataEntryTabs = ['live', 'team', 'work', 'performance'] as const
export type DataEntryTab = typeof dataEntryTabs[number]
export const legacyPageTarget: Record<string, DataEntryTab> = { targets: 'team', reports: 'work', updates: 'work' }

export type FactorKey = 'attendance' | 'on_time' | 'assigned_done' | 'daily_duties' | 'big_parcel' | 'team_support'
  | 'vehicle_load' | 'report_accuracy' | 'fair_distribution'
export const factorKeys: FactorKey[] = ['attendance', 'on_time', 'assigned_done', 'daily_duties', 'big_parcel', 'team_support',
  'vehicle_load', 'report_accuracy', 'fair_distribution']

export type PerfStatus = 'running' | 'incomplete' | 'final' | 'excused'
export const perfStatusNames: Record<PerfStatus, [string, string]> = {
  running: ['শিফট চলছে', 'Shift running'],
  incomplete: ['যাচাই বাকি', 'Verification pending'],
  final: ['চূড়ান্ত', 'Final'],
  excused: ['ছুটি/অফ', 'Leave or off'],
}
export type DutyStatus = 'completed' | 'pending' | 'incomplete' | 'excused'
export const dutyStatusNames: Record<DutyStatus, [string, string]> = {
  completed: ['ডিউটি সম্পন্ন', 'Duty completed'],
  pending: ['ডিউটি যাচাই বাকি', 'Duty pending'],
  incomplete: ['ডিউটি অসম্পূর্ণ', 'Duty incomplete'],
  excused: ['ছুটি/অফ', 'Leave or off'],
}
export const dutyWhyNames: Record<string, [string, string]> = {
  shift_running: ['শিফট চলছে', 'the shift is still running'],
  absent: ['অনুপস্থিত', 'absent'],
  attendance_pending: ['হাজিরা নিশ্চিত নয়', 'attendance not confirmed'],
  reports_waiting_verification: ['রিপোর্ট যাচাইয়ের অপেক্ষায়', 'reports waiting for verification'],
  report_missing: ['নির্ধারিত রিপোর্ট জমা/যাচাই হয়নি', 'the required report is missing'],
  duty_waiting_verification: ['দায়িত্ব যাচাইয়ের অপেক্ষায়', 'a duty is waiting for verification'],
  duty_not_done: ['দায়িত্ব সম্পন্ন হয়নি', 'a duty was not done'],
  vehicle_waiting_verification: ['গাড়ি লোড যাচাই বাকি', 'vehicle duty not verified yet'],
  vehicle_not_done: ['গাড়ি লোড/ছাড়া পর্যন্ত দায়িত্ব পালন হয়নি', 'vehicle duty was not done'],
  fairness_waiting_decision: ['বণ্টন বিষয়ে জোনাল ম্যানেজারের সিদ্ধান্ত বাকি', 'waiting for the Zonal Manager on a distribution case'],
  leave_or_off: ['ছুটি বা অফ', 'leave or day off'],
}
export const factorNames: Record<FactorKey, [string, string]> = {
  attendance: ['নিজের ডাটা এন্ট্রি হাজিরা', 'Own data entry attendance'],
  on_time: ['সময়মতো কাজ শুরু', 'Started on time'],
  assigned_done: ['বরাদ্দকৃত কাজ সম্পন্ন', 'Assigned work completed'],
  daily_duties: ['দৈনিক নির্ধারিত দায়িত্ব', 'Daily assigned duties'],
  big_parcel: ['বড় পার্সেলের দায়িত্ব', 'Big parcel duty'],
  team_support: ['অনুমোদিত দলীয় সহযোগিতা', 'Approved team support'],
  vehicle_load: ['গাড়ি লোড পর্যন্ত দায়িত্ব', 'Duty until the vehicle is loaded'],
  report_accuracy: ['রিপোর্টের যথার্থতা', 'Report accuracy'],
  fair_distribution: ['ন্যায্য পার্সেল বণ্টন মেনে চলা', 'Followed fair parcel distribution'],
}

export type WeightReason = { factor: string; delta: number; state?: string; bn: string; en: string }
export type WeightRow = { prior_weight: number; weight: number; capped?: string | null; reasons: WeightReason[]; source_day?: string; effective_day?: string }

/** "100% → 102%" with a direction the screen can colour. */
export function weightMove(row: Pick<WeightRow, 'prior_weight' | 'weight'>) {
  const diff = Math.round((Number(row.weight) - Number(row.prior_weight)) * 100) / 100
  return { diff, dir: diff > 0 ? 'up' as const : diff < 0 ? 'down' as const : 'same' as const }
}
export const cappedNames: Record<string, [string, string]> = {
  daily_step: ['দৈনিক পরিবর্তনের সীমায় আটকেছে', 'held back by the daily step limit'],
  range: ['সর্বনিম্ন/সর্বোচ্চ সীমায় আটকেছে', 'held back by the minimum/maximum range'],
}

/** Consecutive latest days that ended final with a good score. A pending or running day neither adds nor breaks it. */
export function goodStreak(rows: { work_date: string; status: PerfStatus; score: number | null }[], minScore = 70) {
  const days = new Map<string, { status: PerfStatus; score: number | null }>()
  for (const r of rows) {
    const cur = days.get(r.work_date)
    if (!cur || (cur.score ?? -1) < (r.score ?? -1)) days.set(r.work_date, r)
  }
  let n = 0
  for (const [, d] of [...days].sort((a, b) => b[0].localeCompare(a[0]))) {
    if (d.status === 'running' || d.status === 'incomplete' || d.status === 'excused') continue
    if (d.status === 'final' && (d.score ?? 0) >= minScore) n++
    else break
  }
  return n
}
export type Medal = 'gold' | 'silver' | 'bronze' | 'none'
export const medalNames: Record<Medal, [string, string]> = {
  gold: ['স্বর্ণ', 'Gold'], silver: ['রৌপ্য', 'Silver'], bronze: ['ব্রোঞ্জ', 'Bronze'], none: ['শুরু হয়নি', 'Not started'],
}
/** Average of the FINAL scores only: unfinished days never lower or raise a medal. */
export function medalFor(rows: { status: PerfStatus; score: number | null }[]): { medal: Medal; average: number | null } {
  const done = rows.filter(r => r.status === 'final' && r.score != null).map(r => Number(r.score))
  if (!done.length) return { medal: 'none', average: null }
  const average = Math.round(done.reduce((a, b) => a + b, 0) / done.length * 10) / 10
  return { medal: average >= 90 ? 'gold' : average >= 75 ? 'silver' : 'bronze', average }
}

/** Only the Zonal Manager decides a fairness case; a team leader or a Head never does. */
export const canDecideFairness = (isOwner: boolean) => isOwner
/** Vehicle duty checks: the Zonal Manager or a responsible worker with the duty permission; never for oneself. */
export function canCheckVehicle(opts: { isOwner: boolean; canAssign: boolean; selfMember?: string | null; target: string; targetIsLeader: boolean }) {
  if (opts.selfMember && opts.selfMember === opts.target) return false
  if (opts.targetIsLeader && !opts.isOwner) return false
  return opts.isOwner || opts.canAssign
}

/** Settings form values -> the exact payload data_entry_perf_settings_save expects; null when something is out of range. */
export function perfSettingsPayload(raw: { settings: Record<string, string | boolean>; rules: Record<string, Record<string, string | boolean>> }) {
  const num = (v: string | boolean | undefined) => typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  const s = raw.settings
  const min = num(s.min_weight), max = num(s.max_weight), step = num(s.max_daily_step), met = num(s.met_pct), miss = num(s.miss_pct), reports = num(s.min_reports)
  if (![min, max, step, met, miss, reports].every(Number.isFinite)) return null
  if (min < 10 || min > 100 || max < 100 || max > 300 || min > max) return null
  if (step < 0 || step > 50 || met < 1 || met > 100 || miss < 0 || miss > 99 || miss >= met) return null
  if (!Number.isInteger(reports) || reports < 0 || reports > 3) return null
  const rules: Record<string, unknown>[] = []
  for (const factor of factorKeys) {
    const r = raw.rules[factor]
    if (!r) continue
    const weight = num(r.weight), reward = num(r.reward), penalty = num(r.penalty)
    if (![weight, reward, penalty].every(Number.isFinite) || weight < 0 || weight > 100 || reward < 0 || reward > 20 || penalty < 0 || penalty > 20) return null
    rules.push({ factor, enabled: r.enabled !== false, weight, reward, penalty })
  }
  return {
    settings: { enabled: s.enabled === true, min_weight: min, max_weight: max, max_daily_step: step, met_pct: met, miss_pct: miss, min_reports: reports,
      need_attendance: s.need_attendance !== false, need_duties_approved: s.need_duties_approved !== false, need_vehicle: s.need_vehicle === true },
    rules,
  }
}
