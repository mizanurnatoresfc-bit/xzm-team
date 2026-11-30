// HK-02 final — the choice of one attendance line as the manager makes it: three main buttons (present / late / absent) and what sits
// inside "absent". Pure functions (type-only imports), so they are tested without a browser or a database.
import type { FinalStatus, LineValue } from './attSheet'

/** HK-02 final: three main buttons — present, late, absent. Absent holds the paid leave, absent without telling, general holiday and weekly off. */
export type MainKind = 'present' | 'late' | 'absent'
export type AbsentSub = 'known' | 'paid_leave' | 'unauthorized' | 'holiday' | 'weekly_off'
export const mainOf = (v: Pick<LineValue, 'final_status'>): MainKind | null =>
  v.final_status === 'present' || v.final_status === 'half_day' ? 'present' : v.final_status === 'late' ? 'late'
    : v.final_status === 'absent' || v.final_status === 'leave' || v.final_status === 'holiday' || v.final_status === 'weekly_off' ? 'absent' : null
export const absentSubOf = (v: Pick<LineValue, 'final_status' | 'unauthorized'>): AbsentSub | null =>
  v.final_status === 'absent' ? (v.unauthorized ? 'unauthorized' : 'known') : v.final_status === 'leave' ? 'paid_leave'
    : v.final_status === 'holiday' ? 'holiday' : v.final_status === 'weekly_off' ? 'weekly_off' : null
export const ABSENT_SUBS: Array<{ key: AbsentSub; bn: string; en: string }> = [
  { key: 'known', bn: 'জানিয়ে অনুপস্থিত', en: 'Absent, told' }, { key: 'paid_leave', bn: 'পেইড ছুটি', en: 'Paid leave' },
  { key: 'unauthorized', bn: 'না জানিয়ে অনুপস্থিতি', en: 'Absent without telling' },
  { key: 'holiday', bn: 'সাধারণ ছুটি', en: 'General holiday' }, { key: 'weekly_off', bn: 'সাপ্তাহিক ছুটি', en: 'Weekly off' },
]
/** A status change clears what no longer applies, so the line is judged by its new choice (the online answers are asked again). */
export function resetFor(s: FinalStatus): Partial<LineValue> {
  return { final_status: s, late_time: null, late_informed: null, online_marked: null, online_reason: null,
    absence_app_date: null, absence_app_ref: null, absence_reason: null, unauthorized: false }
}
/** Tapping one of the three main buttons. "Late" starts with the time of the person's own online mark, when there is one. */
export function patchForMain(kind: MainKind, mark: { kind: string; marked_at: string } | null, hhmm: (iso: string) => string | null): Partial<LineValue> {
  if (kind === 'present') return resetFor('present')
  if (kind === 'late') return { ...resetFor('late'), late_time: mark?.kind === 'present' ? hhmm(mark.marked_at) : null }
  return resetFor('absent')
}
/** Choosing inside "absent". */
export function patchForAbsentSub(sub: AbsentSub): Partial<LineValue> {
  return sub === 'known' ? resetFor('absent') : sub === 'unauthorized' ? { ...resetFor('absent'), unauthorized: true }
    : sub === 'paid_leave' ? resetFor('leave') : sub === 'holiday' ? resetFor('holiday') : resetFor('weekly_off')
}
/** Where the application date applies: a known absence and a paid leave (the date applied for in the outside company). */
export const takesAppDate = (v: Pick<LineValue, 'final_status' | 'unauthorized'>) => v.final_status === 'leave' || (v.final_status === 'absent' && !v.unauthorized)

