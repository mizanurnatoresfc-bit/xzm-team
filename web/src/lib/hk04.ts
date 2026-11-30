// HK-04 — পিকআপ ও মার্চেন্ট রিটার্ন খাতা: typed calls to the database functions of migration 20261130110000_hk04_pickup_return_register.
// Every rule (who may write, the closed day, who opens it, what is on the main register) lives in the database; this file only calls it.
import { supabase } from './supabase'
import { HrError } from './hr'
import type { IsoDate } from './workforce'
import type { DayState, EntryStatus, KpiKey, Numbers } from './hk04Rules'

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new HrError(error.message, error.code)
  return data as T
}

/** The clock of a day (Bangladesh time): closed or open, the report time, when it closes, and how long an opened-again day stays open. */
export type DayClock = { closed: boolean; reopened: boolean; reopen_until: string | null; closed_at: string | null; close_at: string | null; time: string | null }
export type Entry = Numbers & {
  id: string; work_date: IsoDate; status: EntryStatus; revision: number; note: string | null; return_reason: string | null
  written_by: 'rider' | 'manager'; corrected_by_manager: boolean; submitted_at: string; updated_at: string
}
/** `hk4_my` — the rider's own panel. */
export type MyDay = {
  assigned: boolean; date: IsoDate; today: IsoDate
  employee?: { id: string; name: string; code?: string | null }
  hub?: { id: string; name: string | null }
  day?: DayClock; on_leave?: boolean; entry?: Entry | null
  can_write?: boolean; why?: 'ok' | 'closed' | 'too_old' | 'approved' | 'corrected' | 'manager_wrote'
  month?: Numbers & { days: number }; recent?: Entry[]
}
export type Counts = { total_assigned: number; self_written: number; pending: number; manager_wrote: number; approved: number; returned: number; waiting: number; on_leave: number; entries: number }
export type NameRef = { employee_id: string; name: string }
export type Names = Record<KpiKey | 'waiting' | 'on_leave', NameRef[]>
export type Person = {
  employee_id: string; name: string; code: string | null; position: string | null; is_backup: boolean; assigned: boolean; on_leave: boolean; is_self: boolean
  entry: null | (Numbers & { id: string; status: EntryStatus; revision: number; written_by: 'rider' | 'manager'; corrected_by_manager: boolean
    note: string | null; return_reason: string | null; submitted_at: string; updated_at: string; decided_by: string | null; decided_at: string | null })
}
/** `hk4_day` — the manager's day. */
export type ManagerDay = {
  hub: { id: string; name: string | null; zone_id: string | null }; date: IsoDate; today: IsoDate
  day: DayClock; state: DayState; counts: Counts; names: Names; totals: Numbers; writable: boolean
  can: { review: boolean; zonal: boolean }; people: Person[]
}
export type HistoryLine = { revision: number; action: string; from: Partial<Numbers> & { status?: string } | null; to: Partial<Numbers> & { status?: string }; note: string | null; by: string | null; at: string }
export type RangeDay = { date: IsoDate; state: DayState; closed: boolean; counts: Counts; totals: Numbers }
export type RangeStaff = Numbers & { employee_id: string; name: string; code: string | null; days: number; waiting: number; returned: number }
/** `hk4_range` — the main register over dates: every date, every person, the four totals apart (approved rows only). */
export type Range = { hub_id: string; from: IsoDate; to: IsoDate; today: IsoDate; days: RangeDay[]; staff: RangeStaff[]; totals: Numbers & { entries: number; days: number } }
export type MonthRow = Numbers & { month: IsoDate; days: number; waiting: number }
export type OverviewHub = {
  hub_id: string; name: string; zone_id: string | null; zone_name: string | null; can_set_time: boolean; can_reopen: boolean
  time: { set: boolean; time: string | null; since: IsoDate | null }; state: DayState; day: DayClock; counts: Counts; totals: Numbers
}
export type Overview = { today: IsoDate; date: IsoDate; hubs: OverviewHub[] }
export type DutyRow = { id: number; employee_id: string; name: string; code: string | null; position: string | null; is_backup: boolean; note: string | null; assigned_at: string }
export type Candidate = { employee_id: string; name: string; code: string | null; position: string | null }
export type StaffList = { can_edit: boolean; assigned: DutyRow[]; candidates: Candidate[] }

/** The tables are closed to direct reads (everything goes through the functions), so the page refreshes after its own actions, on return to the tab and once a minute — not through a live channel. */
export const LIVE: string[] = []

export const hk04 = {
  my: (hub: string, date?: IsoDate) => rpc<MyDay>('hk4_my', { p_hub: hub, p_date: date ?? null }),
  day: (hub: string, date?: IsoDate) => rpc<ManagerDay>('hk4_day', { p_hub: hub, p_date: date ?? null }),
  save: (hub: string, date: IsoDate, n: Numbers, note: string | null, employee: string | null, revision: number | null) =>
    rpc<Entry>('hk4_save', {
      p_hub: hub, p_date: date, p_pickup_parcels: n.pickup_parcels, p_pickup_merchants: n.pickup_merchants,
      p_return_parcels: n.return_parcels, p_return_merchants: n.return_merchants, p_note: note, p_employee: employee, p_revision: revision,
    }),
  decide: (entry: string, revision: number, approve: boolean, reason?: string) =>
    rpc<Entry>('hk4_decide', { p_entry: entry, p_revision: revision, p_approve: approve, p_reason: reason ?? null }),
  history: (entry: string) => rpc<HistoryLine[]>('hk4_entry_history', { p_entry: entry }),
  range: (hub: string, from: IsoDate, to: IsoDate) => rpc<Range>('hk4_range', { p_hub: hub, p_from: from, p_to: to }),
  months: (hub: string) => rpc<MonthRow[]>('hk4_months', { p_hub: hub }),
  overview: (date?: IsoDate) => rpc<Overview>('hk4_overview', { p_zone: null, p_date: date ?? null }),
  timeSave: (hub: string, time: string) => rpc<{ hub_id: string; time: string | null; effective_from: IsoDate }>('hk4_time_save', { p_hub: hub, p_time: time }),
  reopen: (hub: string, date: IsoDate, reason: string, hours: number) =>
    rpc<{ reopen_until: string }>('hk4_reopen', { p_hub: hub, p_date: date, p_reason: reason, p_hours: hours }),
  staff: (hub: string) => rpc<StaffList>('hk4_staff', { p_hub: hub }),
  dutyAssign: (hub: string, employee: string, backup: boolean, note?: string) =>
    rpc<number>('hk4_duty_assign', { p_hub: hub, p_employee: employee, p_is_backup: backup, p_note: note ?? null }),
  dutyRetire: (duty: number) => rpc<void>('hk4_duty_retire', { p_duty: duty }),
}
