import { useState, type FormEvent, type ReactNode } from 'react'
import { usePrefs } from '../../lib/prefs'
import { supabase } from '../../lib/supabase'
import {
  canCheckVehicle, canDecideFairness, cappedNames, dutyStatusNames, dutyWhyNames, factorKeys, factorNames, goodStreak, medalFor, medalNames,
  perfSettingsPayload, perfStatusNames, weightMove,
  type DutyStatus, type PerfStatus, type WeightReason,
} from '../../lib/dataEntryOps'
import { useLoad } from '../accounts/ui'
import './data-entry.css'

/** DE-S03 screens. Every number comes from the database (data_entry_perf_* functions); nothing is calculated here. */

type Rule = { factor: string; enabled: boolean; weight: number; reward: number; penalty: number; name_bn: string; name_en: string; sort: number }
type Settings = { enabled?: boolean; enabled_since?: string | null; min_weight: number; max_weight: number; max_daily_step: number; met_pct: number; miss_pct: number; min_reports: number
  need_attendance: boolean; need_duties_approved: boolean; need_vehicle: boolean }
type Member = { member_id: string; name: string; code: string | null; level: string; weight_today: number; duty_days_month: number }
type Component = { state: string; ratio: number; weight: number; delta: number; bn: string; en: string }
type Row = { member_id: string; work_date: string; status: PerfStatus; score: number | null; delta: number; duty_status: DutyStatus; duty_why: string[] | null; pending: string[]; components: Record<string, Component> }
type Weight = { member_id: string; effective_day: string; source_day: string; prior_weight: number; weight: number; capped: string | null; reasons: WeightReason[] }
type Flag = { id: string; work_date: string; member_id: string; name: string; kind: 'over_take' | 'under_assigned'; status: 'open' | 'confirmed' | 'dismissed' | 'info'; detail: Record<string, unknown>; note: string | null; decided_at: string | null; revision: number }
type Check = { work_date: string; member_id: string; kind: 'vehicle_load' | 'vehicle_departure'; done: boolean; note: string }
export type Overview = { hub_id: string; today: string; self_member: string | null; from: string; is_owner: boolean; settings: Settings; rules: Rule[]; members: Member[]; rows: Row[]; weights: Weight[]; flags: Flag[]; checks: Check[] }

async function rpc<T>(name: string, args: Record<string, unknown> = {}) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new Error(error.message)
  return data as T
}
const errorText = (e: unknown) => e instanceof Error ? e.message : String(e)
const overview = (hub: string, days = 14) => rpc<Overview>('data_entry_perf_overview', { p_hub: hub, p_days: days })

function useSend() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const send = async (job: () => Promise<unknown>, done?: () => void | Promise<void>) => {
    setBusy(true); setError('')
    try { await job(); await done?.() } catch (e) { setError(errorText(e)) } finally { setBusy(false) }
  }
  return { busy, error, send }
}

function Chip({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={'de-chip de-chip-' + tone}>{children}</span>
}
const statusTone = (s: string) => s === 'final' || s === 'completed' || s === 'met' ? 'ok' : s === 'incomplete' || s === 'pending' || s === 'running' ? 'wait'
  : s === 'missed' || s === 'incomplete-duty' ? 'bad' : 'muted'

/* ---------------------------------------------------------------------------------------------------------
 * Team & Settings: the Zonal Manager's performance rules (weights, rewards, penalties, target range, duty rule)
 * ------------------------------------------------------------------------------------------------------- */
export function PerformanceSettings({ zone }: { zone: string }) {
  const { L } = usePrefs()
  const data = useLoad(() => rpc<{ settings: Settings; rules: Rule[] }>('data_entry_perf_settings_get', { p_zone: zone }), [zone])
  const { busy, error, send } = useSend()
  const [saved, setSaved] = useState(false)
  const [invalid, setInvalid] = useState(false)
  if (data.error) return <p className="da-error" role="alert">{errorText(data.error)}</p>
  if (!data.data) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
  const { settings, rules } = data.data

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const f = new FormData(event.currentTarget)
    const get = (k: string) => String(f.get(k) ?? '')
    const payload = perfSettingsPayload({
      settings: { enabled: f.has('enabled'), min_weight: get('min_weight'), max_weight: get('max_weight'), max_daily_step: get('max_daily_step'), met_pct: get('met_pct'),
        miss_pct: get('miss_pct'), min_reports: get('min_reports'), need_attendance: f.has('need_attendance'),
        need_duties_approved: f.has('need_duties_approved'), need_vehicle: f.has('need_vehicle') },
      rules: Object.fromEntries(factorKeys.map(k => [k, { enabled: f.has(k + '_enabled'), weight: get(k + '_weight'), reward: get(k + '_reward'), penalty: get(k + '_penalty') }])),
    })
    setInvalid(payload === null); setSaved(false)
    if (!payload) return
    void send(() => rpc('data_entry_perf_settings_save', { p_zone: zone, p_values: payload }), async () => { setSaved(true); await data.reload() })
  }
  const num = (name: string, label: string, value: number, step = '0.25', max = 300) =>
    <label className="data-entry-field">{label}<input name={name} type="number" step={step} min={0} max={max} defaultValue={value} required /></label>
  return <section className="panel data-entry-panel de-perf-settings" aria-label={L('পারফরম্যান্স নিয়ম', 'Performance rules')}>
    <div>
      <p>{L('এখানে ওজন, পুরস্কার ও শাস্তি (টার্গেট ওয়েটের পয়েন্ট) বদলান। বেসিক টার্গেট স্থায়ী থাকে; শুধু পরের কার্যদিবসের ডেইলি ওয়েট এই সীমার ভেতরে বদলায়।',
        'Change weights, rewards and penalties (in target-weight points). The Basic Target stays permanent; only the next working day’s Daily Weight moves, inside these limits.')}</p>
      <form onSubmit={submit}>
        <fieldset disabled={busy} className="data-entry-action">
          {/* DE-SET-01: the on/off switch is its own block ("Zone Smart Performance Mode"); saving the rules keeps the mode as it is */}
          {settings.enabled === true && <input type="hidden" name="enabled" value="on" />}
          <div className="data-entry-target-fields">
            {num('min_weight', L('সর্বনিম্ন টার্গেট ওয়েট %', 'Minimum target weight %'), settings.min_weight, '1', 100)}
            {num('max_weight', L('সর্বোচ্চ টার্গেট ওয়েট %', 'Maximum target weight %'), settings.max_weight, '1', 300)}
            {num('max_daily_step', L('এক দিনে সর্বোচ্চ পরিবর্তন (পয়েন্ট)', 'Largest change in one day (points)'), settings.max_daily_step, '0.25', 50)}
            {num('met_pct', L('"পূরণ" ধরা হবে (%)', '"Met" from (%)'), settings.met_pct, '1', 100)}
            {num('miss_pct', L('"ঘাটতি" ধরা হবে এর নিচে (%)', '"Missed" below (%)'), settings.miss_pct, '1', 99)}
            {num('min_reports', L('ডিউটি গণনায় ন্যূনতম যাচাইকৃত রিপোর্ট', 'Verified reports needed for a duty day'), settings.min_reports, '1', 3)}
          </div>
          <label className="data-entry-check"><input type="checkbox" name="need_attendance" defaultChecked={settings.need_attendance} /> {L('ডিউটির জন্য হাজিরা লাগবে', 'A duty day needs attendance')}</label>
          <label className="data-entry-check"><input type="checkbox" name="need_duties_approved" defaultChecked={settings.need_duties_approved} /> {L('বরাদ্দ করা সব দায়িত্ব অনুমোদিত হতে হবে', 'Every assigned duty must be approved')}</label>
          <label className="data-entry-check"><input type="checkbox" name="need_vehicle" defaultChecked={settings.need_vehicle} /> {L('সবার জন্য গাড়ি লোড/ছাড়া পর্যন্ত দায়িত্ব যাচাই লাগবে', 'Everyone needs the vehicle load/departure duty verified')}</label>
          <div className="de-rule-grid" role="table" aria-label={L('ফ্যাক্টর', 'Factors')}>
            {rules.map(r => <div className="de-rule" role="row" key={r.factor}>
              <label className="data-entry-check"><input type="checkbox" name={r.factor + '_enabled'} defaultChecked={r.enabled} /> <b>{L(...factorNames[r.factor as keyof typeof factorNames])}</b></label>
              <label className="data-entry-field">{L('ওজন', 'Weight')}<input name={r.factor + '_weight'} type="number" min={0} max={100} step="0.5" defaultValue={r.weight} required /></label>
              <label className="data-entry-field">{L('পুরস্কার', 'Reward')}<input name={r.factor + '_reward'} type="number" min={0} max={20} step="0.25" defaultValue={r.reward} required /></label>
              <label className="data-entry-field">{L('শাস্তি', 'Penalty')}<input name={r.factor + '_penalty'} type="number" min={0} max={20} step="0.25" defaultValue={r.penalty} required /></label>
            </div>)}
          </div>
          <button type="submit">{L('নিয়ম সংরক্ষণ করুন', 'Save rules')}</button>
          {invalid && <p className="da-error" role="alert">{L('সীমার বাইরের মান আছে — সর্বনিম্ন ≤ ১০০ ≤ সর্বোচ্চ, "ঘাটতি" < "পূরণ" হতে হবে।', 'A value is out of range — minimum ≤ 100 ≤ maximum and "missed" must be below "met".')}</p>}
          {error && <p className="da-error" role="alert">{error}</p>}
          {saved && <span role="status"> {L('সংরক্ষিত — আগের দিনগুলো "পুনঃহিসাব" দিলে নতুন নিয়মে হবে।', 'Saved — recompute a day to apply it to earlier days.')}</span>}
        </fieldset>
      </form>
    </div>
  </section>
}

/** DE-SET-01 Settings: Zone Smart Performance Mode. The same save as the rules form (data_entry_perf_settings_save) with
 *  every rule sent back unchanged — only `enabled` flips. */
export function PerformanceModeSetting({ zone }: { zone: string }) {
  const { L } = usePrefs()
  const data = useLoad(() => rpc<{ settings: Settings; rules: Rule[] }>('data_entry_perf_settings_get', { p_zone: zone }), [zone])
  const { busy, error, send } = useSend()
  if (data.error) return <p className="da-error" role="alert">{errorText(data.error)}</p>
  if (!data.data) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
  const { settings, rules } = data.data
  const on = settings.enabled === true
  function flip() {
    const str = (v: unknown) => String(v ?? '')
    const payload = perfSettingsPayload({
      settings: { enabled: !on, min_weight: str(settings.min_weight), max_weight: str(settings.max_weight), max_daily_step: str(settings.max_daily_step), met_pct: str(settings.met_pct),
        miss_pct: str(settings.miss_pct), min_reports: str(settings.min_reports), need_attendance: settings.need_attendance,
        need_duties_approved: settings.need_duties_approved, need_vehicle: settings.need_vehicle },
      rules: Object.fromEntries(factorKeys.map(k => { const r = rules.find(x => x.factor === k)
        return [k, { enabled: r?.enabled ?? false, weight: str(r?.weight ?? 0), reward: str(r?.reward ?? 0), penalty: str(r?.penalty ?? 0) }] })),
    })
    if (!payload) return
    void send(() => rpc('data_entry_perf_settings_save', { p_zone: zone, p_values: payload }), async () => { await data.reload() })
  }
  return <div className="de-perf-mode">
    <p role="status" data-testid="perf-mode"><Chip tone={on ? 'ok' : 'muted'}>{on ? L('স্মার্ট পারফরম্যান্স চালু', 'Smart Performance on') : L('সাধারণ মোড (স্মার্ট পারফরম্যান্স বন্ধ)', 'Normal mode (Smart Performance off)')}</Chip>{' '}
      {on ? L(`${settings.enabled_since ?? ''} থেকে হিসাব হচ্ছে।`, `Calculating from ${settings.enabled_since ?? ''}.`)
        : L('চালু না করা পর্যন্ত কোনো হিসাব, টার্গেট পরিবর্তন বা নোটিফিকেশন হবে না। চালু করলে সেই দিন থেকে প্রযোজ্য; আগের দিন ধরা হয় না।',
            'Nothing is calculated, no target moves and nobody is notified until it is on. It applies from the switch day; earlier days are not judged.')}</p>
    <button type="button" className={on ? 'secondary' : ''} disabled={busy} onClick={flip}>
      {busy ? L('সংরক্ষণ হচ্ছে…', 'Saving…') : on ? L('স্মার্ট পারফরম্যান্স বন্ধ করুন', 'Switch Smart Performance off') : L('স্মার্ট পারফরম্যান্স চালু করুন', 'Switch Smart Performance on')}</button>
    {error && <p className="da-error" role="alert">{error}</p>}
  </div>
}

/* ---------------------------------------------------------------------------------------------------------
 * Performance & History
 * ------------------------------------------------------------------------------------------------------- */
function ReasonList({ reasons }: { reasons: WeightReason[] }) {
  const { L } = usePrefs()
  return <ul className="de-reasons">{reasons.map((r, i) => <li key={i} className={r.delta > 0 ? 'up' : r.delta < 0 ? 'down' : ''}>
    {r.delta !== 0 && <b>{r.delta > 0 ? '+' : ''}{r.delta} </b>}{L(r.bn, r.en)}</li>)}</ul>
}

export function PerformanceHistory({ hub, member }: { hub: string; member?: string }) {
  const { L, n } = usePrefs()
  const data = useLoad(() => overview(hub, 14), [hub])
  const { busy, error, send } = useSend()
  if (data.error) return <p className="da-error" role="alert">{errorText(data.error)}</p>
  if (!data.data) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
  // DE-SET-01 My team: the same history narrowed to one person (no recompute button there; that stays on the Performance page)
  const o = member ? { ...data.data, members: data.data.members.filter(m => m.member_id === member), rows: data.data.rows.filter(r => r.member_id === member), is_owner: false } : data.data
  const byMember = (id: string) => o.rows.filter(r => r.member_id === id)
  const days = [...new Set(o.rows.map(r => r.work_date))].sort().reverse()
  return <section className="panel data-entry-panel de-perf" aria-label={L('পারফরম্যান্স ও ইতিহাস', 'Performance and history')}>
    <h2>{L('📈 দৈনিক পারফরম্যান্স ও ইতিহাস', '📈 Daily performance and history')}</h2>
    {o.settings.enabled !== true && <p className="data-entry-setup-banner" role="status">{L('স্মার্ট পারফরম্যান্স এই জোনে বন্ধ আছে। "সেটিং ও মোড" → "জোন স্মার্ট পারফরম্যান্স মোড" থেকে জোনাল ম্যানেজার চালু করবেন।',
      'Smart Performance is off for this zone. The Zonal Manager switches it on under "Settings and modes" → "Zone Smart Performance mode".')}</p>}
    <p>{L('চূড়ান্ত স্কোর শুধু যাচাইকৃত তথ্য থেকে। যাচাই বাকি থাকলে দিনটি "যাচাই বাকি" থাকে — তাতে কোনো শাস্তি বা টার্গেট পরিবর্তন হয় না।',
      'A final score uses verified facts only. While anything awaits verification the day stays "Verification pending" — no penalty and no target change.')}</p>
    <ul className="data-entry-rows de-perf-members">
      {o.members.map(m => {
        const mine = byMember(m.member_id)
        const { medal, average } = medalFor(mine)
        const w = o.weights.filter(x => x.member_id === m.member_id).sort((a, b) => b.effective_day.localeCompare(a.effective_day))[0]
        return <li key={m.member_id}>
          <div className="de-perf-head">
            <b>{m.name}</b> {m.code && <small>{m.code}</small>}
            <Chip tone={medal === 'none' ? 'muted' : medal}>{L(...medalNames[medal])}{average != null && ' · ' + n(average)}</Chip>
            <Chip tone="muted">{L('ডেইলি ওয়েট', 'Daily weight')} {n(m.weight_today)}%</Chip>
            <Chip tone="muted">{L('এ মাসে ডিউটি', 'Duty days this month')} {n(m.duty_days_month)}</Chip>
          </div>
          <div className="de-bars" aria-label={L('সাম্প্রতিক স্কোর', 'Recent scores')}>
            {days.slice(0, 14).reverse().map(d => {
              const r = mine.find(x => x.work_date === d)
              return <span key={d} title={`${d} · ${r ? L(...perfStatusNames[r.status]) : '—'}${r?.score != null ? ' · ' + r.score : ''}`}
                className={'de-bar de-bar-' + (r?.status ?? 'none')} style={{ height: Math.max(6, Math.round((r?.score ?? 0) * 0.5)) + 'px' }} />
            })}
          </div>
          {w && <details><summary>{L('পরবর্তী কার্যদিবসের টার্গেট কেন বদলেছে', 'Why the next working day’s target changed')}: {n(w.prior_weight)}% → {n(w.weight)}%
            {w.capped && <small> · {L(...cappedNames[w.capped])}</small>}</summary><ReasonList reasons={w.reasons} /></details>}
        </li>
      })}
    </ul>
    <div className="de-table-wrap"><table className="de-table">
      <thead><tr><th>{L('তারিখ', 'Date')}</th><th>{L('কর্মী', 'Worker')}</th><th>{L('অবস্থা', 'Status')}</th><th>{L('স্কোর', 'Score')}</th>
        <th>{L('ডিউটি', 'Duty')}</th><th>{L('টার্গেট পরিবর্তন', 'Target change')}</th></tr></thead>
      <tbody>{o.rows.map(r => {
        const m = o.members.find(x => x.member_id === r.member_id)
        return <tr key={r.member_id + r.work_date}>
          <td>{r.work_date}</td><td>{m?.name}</td>
          <td><Chip tone={statusTone(r.status)}>{L(...perfStatusNames[r.status])}</Chip></td>
          <td>{r.score == null ? '—' : n(r.score)}</td>
          <td><Chip tone={r.duty_status === 'incomplete' ? 'bad' : statusTone(r.duty_status)}>{L(...dutyStatusNames[r.duty_status])}</Chip>
            {r.duty_why?.map(w => <small key={w} className="de-why"> {dutyWhyNames[w] ? L(...dutyWhyNames[w]) : w}</small>)}</td>
          <td>{r.status === 'final' ? (r.delta > 0 ? '+' : '') + n(r.delta) : '—'}</td>
        </tr>
      })}</tbody>
    </table></div>
    {o.is_owner && <div className="data-entry-actions">
      <label className="data-entry-field">{L('ভুল সংশোধনের পর দিনটি পুনঃহিসাব করুন', 'Recompute a day after a correction')}
        <select id="de-recompute-day" defaultValue={days[0] ?? ''}>{days.map(d => <option key={d} value={d}>{d}</option>)}</select></label>
      <button type="button" disabled={busy} onClick={() => {
        const day = (document.getElementById('de-recompute-day') as HTMLSelectElement | null)?.value
        if (day) void send(() => rpc('data_entry_perf_refresh', { p_hub: hub, p_day: day }), () => data.reload().then(() => undefined))
      }}>{L('পুনঃহিসাব', 'Recompute')}</button>
      {error && <p className="da-error" role="alert">{error}</p>}
    </div>}
  </section>
}

/* ---------------------------------------------------------------------------------------------------------
 * Work & Verification: fairness flags (Zonal Manager) and vehicle duty checks
 * ------------------------------------------------------------------------------------------------------- */
export function FairnessAndChecks({ hub, canAssign, owner }: { hub: string; canAssign: boolean; owner: boolean }) {
  const { L, n } = usePrefs()
  const data = useLoad(() => overview(hub, 7), [hub])
  const { busy, error, send } = useSend()
  if (data.error) return <p className="da-error" role="alert">{errorText(data.error)}</p>
  if (!data.data) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
  const o = data.data
  const flags = o.flags.filter(f => f.kind === 'over_take')
  const open = flags.filter(f => f.status === 'open')
  const waiting = o.rows.filter(r => r.status === 'incomplete' || r.duty_status === 'pending')
  const reload = () => data.reload().then(() => undefined)
  return <section className="panel data-entry-panel de-verify" aria-label={L('কাজ ও যাচাই', 'Work and verification')}>
    <h2>{L('⚖ বণ্টনের যাচাই ও দায়িত্ব নিশ্চিতকরণ', '⚖ Distribution checks and duty verification')}</h2>
    <p role="status"><b>{n(open.length)}</b> {L('বণ্টন বিষয়ে সিদ্ধান্ত বাকি', 'distribution cases waiting')} · <b>{n(waiting.length)}</b> {L('দিন যাচাইয়ের অপেক্ষায়', 'days waiting for verification')}</p>
    {!flags.length && <p>{L('কোনো সন্দেহজনক বণ্টন নেই। বেশি এন্ট্রি করা একা কাউকে দায়ী করে না।', 'No suspicious distribution. Entering more alone never blames anyone.')}</p>}
    {flags.map(f => <article key={f.id} className="data-entry-record de-flag">
      <b>{f.name}</b> · {f.work_date} <Chip tone={f.status === 'open' ? 'wait' : f.status === 'confirmed' ? 'bad' : 'muted'}>
        {f.status === 'open' ? L('সিদ্ধান্ত বাকি', 'Undecided') : f.status === 'confirmed' ? L('অননুমোদিত গ্রহণ নিশ্চিত', 'Confirmed') : L('সমস্যা নেই', 'Dismissed')}</Chip>
      <p>{L('এন্ট্রি', 'Entered')} {n(Number(f.detail.entered ?? 0))} · {L('বরাদ্দ', 'Assigned')} {n(Number(f.detail.assigned ?? 0))}</p>
      {f.note && <p><i>{f.note}</i></p>}
      {canDecideFairness(owner) ? <form onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault()
          const form = new FormData(e.currentTarget)
          const decision = String((e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') ?? '')
          void send(() => rpc('data_entry_fairness_decide', { p_flag: f.id, p_decision: decision, p_note: String(form.get('note') ?? ''), p_revision: f.revision }), reload)
        }}>
          <label className="data-entry-field">{L('সিদ্ধান্তের কারণ (বাধ্যতামূলক)', 'Reason for the decision (required)')}
            <input name="note" required minLength={3} maxLength={500} /></label>
          <button type="submit" value="confirmed" disabled={busy}>{L('অননুমোদিত গ্রহণ নিশ্চিত', 'Confirm: taken without approval')}</button>
          <button type="submit" value="dismissed" className="secondary" disabled={busy}>{L('সমস্যা নেই', 'Dismiss')}</button>
        </form>
        : <small>{L('শুধু জোনাল ম্যানেজার সিদ্ধান্ত দেন।', 'Only the Zonal Manager decides.')}</small>}
    </article>)}
    {error && <p className="da-error" role="alert">{error}</p>}

    <h3>{L('🚚 গাড়ি লোড ও ছাড়া পর্যন্ত দায়িত্ব', '🚚 Vehicle load and departure duty')}</h3>
    {o.settings.enabled !== true ? <p>{L('স্মার্ট পারফরম্যান্স চালু হলে এখানে গাড়ি লোডের দায়িত্ব যাচাই করা যাবে।', 'Vehicle duty checks open here once Smart Performance is switched on.')}</p>
    : !(owner || canAssign) ? <p>{L('যাচাইয়ের অনুমতি নেই।', 'You cannot verify this duty.')}</p> : <ul className="data-entry-rows">
      {o.members.map(m => {
        const day = o.today
        const allowed = canCheckVehicle({ isOwner: owner, canAssign, selfMember: o.self_member, target: m.member_id, targetIsLeader: m.level === 'team_leader' })
        const state = (kind: 'vehicle_load' | 'vehicle_departure') => o.checks.find(c => c.member_id === m.member_id && c.work_date === day && c.kind === kind)
        return <li key={m.member_id}><b>{m.name}</b>
          {(['vehicle_load', 'vehicle_departure'] as const).map(kind => {
            const c = state(kind)
            return <span key={kind} className="de-check">
              <small>{kind === 'vehicle_load' ? L('লোড', 'Load') : L('ছাড়া', 'Departure')}: {c ? <Chip tone={c.done ? 'ok' : 'bad'}>{c.done ? L('সম্পন্ন', 'Done') : L('হয়নি', 'Not done')}</Chip> : <Chip tone="wait">{L('যাচাই বাকি', 'Pending')}</Chip>}</small>
              {allowed && <>
                <button type="button" disabled={busy} onClick={() => void send(() => rpc('data_entry_duty_check', { p_hub: hub, p_day: day, p_member: m.member_id, p_kind: kind, p_done: true, p_note: '' }), reload)}>✔</button>
                <button type="button" className="secondary" disabled={busy} onClick={() => void send(() => rpc('data_entry_duty_check', { p_hub: hub, p_day: day, p_member: m.member_id, p_kind: kind, p_done: false, p_note: '' }), reload)}>✖</button>
              </>}
            </span>
          })}
          {!allowed && <small> · {m.member_id === o.self_member ? L('নিজের কাজ নিজে যাচাই করা যায় না', 'You cannot verify your own work') : L('টিম লিডারের কাজ শুধু জোনাল ম্যানেজার যাচাই করেন', 'Only the Zonal Manager verifies a team leader')}</small>}
        </li>
      })}
    </ul>}
  </section>
}

/* ---------------------------------------------------------------------------------------------------------
 * Staff panel: my target weight and why, my last seven days, my duty days
 * ------------------------------------------------------------------------------------------------------- */
type Mine = {
  member_id: string | null; today: string; weight_today: number
  weight: { prior_weight: number; weight: number; capped: string | null; reasons: WeightReason[]; source_day: string; effective_day: string } | null
  history: { effective_day: string; prior_weight: number; weight: number; capped: string | null; reasons: WeightReason[]; revision: number }[]
  rows: { work_date: string; hub_id: string; hub_name: string; status: PerfStatus; score: number | null; duty_status: DutyStatus; duty_why: string[] | null; pending: string[] }[]
  duty_days_month: number; flags_open: number
}
export function MyPerformance() {
  const { L, n } = usePrefs()
  const data = useLoad(() => rpc<Mine>('data_entry_perf_mine', { p_days: 7 }), [])
  if (data.error || !data.data?.member_id) return null
  const m = data.data
  const rows = m.rows
  const { medal, average } = medalFor(rows)
  const streak = goodStreak(rows)
  const today = rows.find(r => r.work_date === m.today)
  const w = m.weight
  const move = w ? weightMove(w) : null
  const days = [...new Set(rows.map(r => r.work_date))].sort()
  return <section className="data-entry-chart de-mine" aria-label={L('আমার পারফরম্যান্স', 'My performance')}>
    <h3>🎮 {L('আমার পারফরম্যান্স ও টার্গেট', 'My performance and target')}</h3>
    <div className="de-mine-top">
      <div className={'de-medal de-medal-' + medal}><b>{L(...medalNames[medal])}</b><small>{average != null ? n(average) : '—'}</small></div>
      <div><small>{L('টানা ভালো দিন', 'Good-day streak')}</small><b>🔥 {n(streak)}</b></div>
      <div><small>{L('এ মাসে ডিউটির দিন', 'Duty days this month')}</small><b>{n(m.duty_days_month)}</b></div>
      <div><small>{L('আজকের টার্গেট ওয়েট', 'Today’s target weight')}</small><b>{n(m.weight_today)}%</b></div>
    </div>
    {today && <p><Chip tone={today.duty_status === 'incomplete' ? 'bad' : statusTone(today.duty_status)}>{L(...dutyStatusNames[today.duty_status])}</Chip>
      {today.duty_why?.map(x => <small key={x} className="de-why"> {dutyWhyNames[x] ? L(...dutyWhyNames[x]) : x}</small>)}</p>}
    {m.flags_open > 0 && <p role="status">{L('একটি বণ্টন বিষয়ে জোনাল ম্যানেজারের সিদ্ধান্ত বাকি — তাই সংশ্লিষ্ট দিনের স্কোর চূড়ান্ত হয়নি।', 'A distribution case is waiting for the Zonal Manager, so that day’s score is not final yet.')}</p>}
    <div className="de-bars" aria-label={L('গত ৭ দিনের স্কোর', 'Score, last 7 days')}>
      {days.map(d => {
        const r = rows.filter(x => x.work_date === d).sort((a, b) => (b.score ?? -1) - (a.score ?? -1))[0]
        return <span key={d} className="de-bar-col"><span title={`${d} · ${L(...perfStatusNames[r.status])}${r.score != null ? ' · ' + r.score : ''}`}
          className={'de-bar de-bar-' + r.status} style={{ height: Math.max(6, Math.round((r.score ?? 0) * 0.6)) + 'px' }} /><small>{d.slice(8)}</small></span>
      })}
      {!days.length && <small>{L('এখনো কোনো দিনের হিসাব নেই।', 'No day has been calculated yet.')}</small>}
    </div>
    {w && move && <details open={move.dir !== 'same'}>
      <summary>{L('পরবর্তী কার্যদিবসের টার্গেট', 'Next working day’s target')}: {n(w.prior_weight)}% → <b className={'de-move-' + move.dir}>{n(w.weight)}%</b>
        {w.capped && <small> · {L(...cappedNames[w.capped])}</small>}</summary>
      <ReasonList reasons={w.reasons} />
      <small>{L('বেসিক টার্গেট অপরিবর্তিত; এটি শুধু ডেইলি ওয়েট।', 'Your Basic Target is unchanged; this is only the Daily Weight.')}</small>
    </details>}
    {!w && <p><small>{L('আজ ডেইলি ওয়েট ১০০% — যাচাই সম্পূর্ণ হলে পরবর্তী কার্যদিবসের জন্য বদলাবে।', 'Your Daily Weight is 100% — it moves for the next working day once verification completes.')}</small></p>}
  </section>
}
