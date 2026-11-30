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
