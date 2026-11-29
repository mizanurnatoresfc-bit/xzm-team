// HK-01 — calls of the main register archive (read-only). The book list, permissions and addresses are in registerBooks.ts.
import { supabase } from './supabase'
import { HrError } from './hr'
import type { BookKind, DayState, MonthRow, Overview } from './registerBooks'

export type { BookKind, DayState, MonthRow, Overview }
export type IsoDate = string

export type DayRow = { date: IsoDate; state: DayState; entries: number; figures: Record<string, number | string | null>; closed_at: string | null }

export type DayDetail = {
  kind: BookKind; date: IsoDate; exists: boolean; hub_name?: string
  state: DayState | null; entries?: number; figures?: Record<string, number | string | null>; closed_at?: string | null
  rows: Array<Record<string, unknown>>; extra?: Record<string, unknown>
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new HrError(error.message, error.code)
  return data as T
}

export type DashKpi = 'total_assigned' | 'submitted' | 'pending' | 'manager_wrote' | 'approved' | 'returned'
export type DashName = { employee_id: string; name: string; is_backup?: boolean }
export type DashBook = {
  kind: BookKind
  can_view: boolean
  counts: Record<DashKpi, number | null>
  names: Record<DashKpi, DashName[]>
}
export type Dashboard = { hub_id: string; work_date: IsoDate; books: DashBook[] }

export const hk = {
  overview: (hub: string) => rpc<Overview[]>('hk_register_overview', { p_hub: hub }),
  months: (hub: string, kind: BookKind) => rpc<MonthRow[]>('hk_register_months', { p_hub: hub, p_kind: kind }),
  days: (hub: string, kind: BookKind, month: IsoDate) => rpc<DayRow[]>('hk_register_days', { p_hub: hub, p_kind: kind, p_month: month }),
  day: (hub: string, kind: BookKind, date: IsoDate) => rpc<DayDetail>('hk_register_day', { p_hub: hub, p_kind: kind, p_date: date }),
  dashboard: (hub: string, date: IsoDate, kind?: BookKind | null) =>
    rpc<Dashboard>('hk_register_dashboard', { p_hub: hub, p_date: date, p_kind: kind ?? null }),
}
