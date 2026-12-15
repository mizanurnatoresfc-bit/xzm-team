// SFC হাজিরা রিপোর্ট (#420) — typed calls to migration 20261214120000_sfc_attendance_report.
// Staff only REPORT what they did on SFC (yes / no / leave + SFC application); XZM TEAM takes no second attendance and no
// leave application. The hub manager verifies the actual presence on the final register; every rule is in the database.
import { supabase } from './supabase'
import { HrError } from './hr'
import type { IsoDate } from './workforce'
import type { FinalStatus } from './attSheet'

export type SfcAnswer = 'yes' | 'no' | 'leave'
export type SfcDay = {
  date: IsoDate; answer: SfcAnswer | null; leave_applied: boolean | null; leave_applied_on: IsoDate | null; reported_at: string | null
  kind: 'present' | 'absent' | null; status: 'waiting' | 'approved' | 'rejected' | null; note: string | null; decide_note: string | null
  /** what the hub manager made of the day (submitted register only) */
  final: null | { status: FinalStatus | null; late_time: string | null; late_informed: boolean | null; unauthorized: boolean | null; sfc_verified: boolean | null }
  record: string | null
}
export type SfcMine = { today: IsoDate; today_open?: boolean; employee: null | { id: string; name: string; code: string | null; hub: string | null }; days: SfcDay[] }
export type SfcHubRow = { employee_id: string; answer: SfcAnswer; leave_applied: boolean | null; leave_applied_on: IsoDate | null; reported_at: string | null }

export type SfcCounts = { reported: number; sfc_yes: number; sfc_no: number; sfc_leave: number; leave_not_applied: number; present: number; late: number
  late_uninformed: number; absent: number; unauthorized: number; leave: number }
export type SfcTotals = SfcCounts & { leave_applied: number; verified: number; unverified: number; on_time: number; late_informed: number
  sfc_confirmed_yes: number; sfc_confirmed_no: number; mismatch: number }
export type SfcHubSummary = SfcCounts & { hub_id: string; name: string | null; zone_id: string | null; staff: number; days_submitted: number; days_draft: number; unverified: number }
export type SfcPersonSummary = SfcCounts & { employee_id: string; name: string; code: string | null; position: string | null }
export type SfcExceptionKind = 'late_uninformed' | 'late_informed' | 'unauthorized' | 'sfc_no' | 'leave_no_application' | 'mismatch'
export type SfcException = { date: IsoDate; hub_id: string; hub: string | null; employee_id: string; name: string; code: string | null; kind: SfcExceptionKind
  answer: SfcAnswer | null; final_status: FinalStatus | null; late_time: string | null; leave_applied_on: IsoDate | null; note: string | null }
export type SfcSummary = { from: IsoDate; to: IsoDate; today: IsoDate; totals: SfcTotals; hubs: SfcHubSummary[]; people: SfcPersonSummary[]; exceptions: SfcException[] }

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new HrError(error.message, error.code)
  return data as T
}

export const sfc = {
  report: (answer: SfcAnswer, leaveApplied: boolean | null, leaveAppliedOn: IsoDate | null, note?: string | null, date?: IsoDate | null) =>
    rpc<{ id: string; date: IsoDate; answer: SfcAnswer; changed: boolean }>('att_sfc_report',
      { p_answer: answer, p_leave_applied: answer === 'leave' ? leaveApplied : null, p_leave_applied_on: answer === 'leave' && leaveApplied ? leaveAppliedOn : null,
        p_note: note?.trim() || null, p_date: date ?? null }),
  mine: (days = 31) => rpc<SfcMine>('att_sfc_my', { p_days: days }),
  hubDay: (hub: string, date: IsoDate) => rpc<SfcHubRow[]>('att_sfc_hub_day', { p_hub: hub, p_date: date }),
  summary: (args: { zone?: string | null; hub?: string | null; from: IsoDate; to: IsoDate }) =>
    rpc<SfcSummary>('att_sfc_summary', { p_zone: args.zone || null, p_hub: args.hub || null, p_from: args.from, p_to: args.to }),
}

export const LIVE_SFC = ['attendance_self_marks', 'att_day_sheets', 'att_day_lines']

export const SFC_ANSWER: Record<SfcAnswer, { bn: string; en: string; tone: 'ok' | 'bad' | 'info' }> = {
  yes: { bn: 'SFC হাজিরা দিয়েছেন', en: 'Gave SFC attendance', tone: 'ok' },
  no: { bn: 'SFC হাজিরা দেননি', en: 'No SFC attendance', tone: 'bad' },
  leave: { bn: 'ছুটিতে', en: 'On leave', tone: 'info' },
}
export const SFC_EXCEPTION: Record<SfcExceptionKind, { bn: string; en: string; tone: 'warn' | 'bad' | 'info' }> = {
  late_uninformed: { bn: 'না জানিয়ে দেরি', en: 'Late without telling', tone: 'bad' },
  late_informed: { bn: 'জানিয়ে দেরি', en: 'Late, told beforehand', tone: 'warn' },
  unauthorized: { bn: 'না জানিয়ে অনুপস্থিত', en: 'Absent without telling', tone: 'bad' },
  sfc_no: { bn: 'SFC হাজিরা দেননি', en: 'No SFC attendance', tone: 'warn' },
  leave_no_application: { bn: 'ছুটি — SFC আবেদন নেই', en: 'Leave — no SFC application', tone: 'warn' },
  mismatch: { bn: 'রিপোর্ট ও যাচাই মেলেনি', en: 'Report and verification differ', tone: 'bad' },
}

const BN: Array<[RegExp, string]> = [
  [/already on the register/i, 'এই তারিখের হাজিরা আগেই খাতায় উঠেছে — বদলাতে হাব ম্যানেজারকে বলুন'],
  [/already submitted/i, 'এই তারিখের খাতা জমা হয়ে গেছে — বদলাতে হাব ম্যানেজারকে বলুন'],
  [/already approved/i, 'আগেই অনুমোদিত — শুধু ম্যানেজার সংশোধন করতে পারেন'],
  [/already in an application/i, 'এই তারিখ একটি পুরোনো আবেদনে আছে — আগে আবেদন তুলে নিন'],
  [/No active staff profile/i, 'আপনার লগইনের সাথে সক্রিয় কর্মী প্রোফাইল যুক্ত নেই'],
  [/application date/i, 'SFC আবেদনের তারিখ ঠিক নেই'],
  [/Could not find the function|PGRST202/i, 'SFC রিপোর্ট এখনো সার্ভারে চালু হয়নি — একটু পরে আবার চেষ্টা করুন'],
  [/42501|permission denied|may not/i, 'এই কাজের অনুমতি আপনার নেই'],
]
export const sfcFriendly = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e)
  return BN.find(([re]) => re.test(m))?.[1] ?? m
}
