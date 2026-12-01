// RP-SUPER-03 R01 — Digital Route Profile: pure numbers from imported parcel PDFs (no network, no guesses).
// Input: the import history the PDF screens keep (one entry per PDF: day, rider, parcel ids with an area or null) and,
// when the central migration is on, the database's area history. Output: per-area history (7/30/90 days), trend,
// a demand forecast, old-parcel pressure, heat levels and the foundation for a dynamic rider count.
// Anything without data stays null: an unknown area or a missing distance is never filled in by estimate.

export type ImportFile = { id: string; name: string; day: string; rider: string; rows: Array<{ id: number; area: string | null }>
  check?: { declared: number | null; declaredNew: number | null; declaredOld: number | null } }

export type DayArea = Map<string, Map<string, number>>   // day → area id ('' = unknown) → unique parcels

/** Each parcel once per day across every PDF (the same de-duplication the database does). */
export function dayAreas(files: ImportFile[]): DayArea {
  const seen = new Map<string, string>()            // day:parcel → area
  for (const f of files) for (const r of f.rows) {
    const k = f.day + ':' + r.id
    const had = seen.get(k)
    if (had === undefined || (had === '' && r.area)) seen.set(k, r.area ?? '')
  }
  const out: DayArea = new Map()
  for (const [k, area] of seen) {
    const day = k.slice(0, 10)
    const m = out.get(day) ?? new Map<string, number>()
    m.set(area, (m.get(area) ?? 0) + 1); out.set(day, m)
  }
  return out
}

const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
export const todayDhaka = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date())

export type AreaStat = { area: string; d7: number; d30: number; d90: number; days: number; perDay: number | null
  trend: 'up' | 'down' | 'flat' | null; forecast: number | null; heat: 0 | 1 | 2 | 3 | 4 }

/** Per-area history and forecast as of `today`. Forecast = 60 % same-weekday mean (last 4) + 40 % last-7-days mean,
 *  only when the area has at least 3 days of data; otherwise null. */
export function areaStats(da: DayArea, today: string): AreaStat[] {
  const areas = new Set<string>()
  for (const m of da.values()) for (const a of m.keys()) areas.add(a)
  const val = (day: string, a: string) => da.get(day)?.get(a) ?? 0
  const sum = (a: string, from: number, to: number) => { let s = 0; for (let i = from; i < to; i++) s += val(addDays(today, -i), a); return s }
  const stats = [...areas].map(a => {
    const days = [...da.entries()].filter(([d, m]) => (m.get(a) ?? 0) > 0 && d > addDays(today, -91) && d <= today).length
    const d7 = sum(a, 0, 7), d30 = sum(a, 0, 30), d90 = sum(a, 0, 90), prev7 = sum(a, 7, 14)
    const trend = days < 3 ? null : d7 > prev7 * 1.15 ? 'up' : d7 < prev7 * 0.85 ? 'down' : 'flat'
    const sameDay = [7, 14, 21, 28].map(k => val(addDays(today, -k + 1), a))   // the weekday of tomorrow, the last 4 weeks
    const forecast = days < 3 ? null : Math.round(0.6 * (sameDay.reduce((x, y) => x + y, 0) / 4) + 0.4 * (d7 / 7))
    return { area: a, d7, d30, d90, days, perDay: days ? Math.round(d90 / days) : null, trend, forecast, heat: 0 as AreaStat['heat'] } as AreaStat
  })
  const peak = Math.max(1, ...stats.filter(s => s.area).map(s => s.d30))
  for (const s of stats) s.heat = (s.d30 === 0 ? 0 : Math.min(4, 1 + Math.floor(3 * s.d30 / peak))) as AreaStat['heat']
  return stats.sort((x, y) => y.d30 - x.d30)
}

/** Old-parcel pressure: the share of old parcels in the delivery lists of the last `days` days (declared in the PDF header). */
export function oldPressure(files: ImportFile[], today: string, days = 7): number | null {
  let old = 0, all = 0
  for (const f of files) if (f.day > addDays(today, -days) && f.day <= today && f.check?.declaredOld != null && f.check.declared) {
    old += f.check.declaredOld; all += f.check.declared
  }
  return all ? Math.round(100 * old / all) : null
}

export type RouteLoad = { route: string; areas: number; d7: number; forecast: number | null; parcelsPerStop: number | null; minutes: number | null }
/** Route demand from its stop areas. Minutes only from a recorded road time (route.road_minutes); never estimated here. */
export function routeLoads(routes: Array<{ id: string; stops: Array<{ place_id?: string | null }>; road_minutes?: number | null }>,
  stats: AreaStat[]): RouteLoad[] {
  const by = new Map(stats.map(s => [s.area, s]))
  return routes.map(r => {
    const ids = [...new Set(r.stops.map(s => s.place_id).filter((x): x is string => !!x))]
    const own = ids.map(i => by.get(i)).filter((x): x is AreaStat => !!x)
    const d7 = own.reduce((s, a) => s + a.d7, 0)
    const fc = own.length && own.every(a => a.forecast !== null) ? own.reduce((s, a) => s + (a.forecast ?? 0), 0) : null
    return { route: r.id, areas: ids.length, d7, forecast: fc, parcelsPerStop: ids.length ? Math.round(d7 / 7 / ids.length * 10) / 10 : null, minutes: r.road_minutes ?? null }
  })
}

/** Foundation for the dynamic rider count (next release): riders needed for a forecast at a verified per-rider capacity.
 *  Without a capacity (no verified history) it answers null instead of guessing. */
export const ridersNeeded = (forecast: number | null, capacity: number | null) =>
  forecast === null || !capacity || capacity <= 0 ? null : Math.max(1, Math.ceil(forecast / capacity))
