import { useState, type ReactNode } from 'react'
import { usePrefs } from '../../lib/prefs'
import { Modal, useLoad } from '../accounts/ui'
import {
  basicSourceNames, forecastView, ledgerCheck, ledgerEventNames, listTitles, liveTiles, parseOffsets,
  queueDetailNames, queueKindNames, singleBenefitNote, transferKindNames, transferStatusNames, triggerNames,
  type ForecastInfo, type LedgerTotals, type LedgerWorker, type ListKey, type LiveTotals, type Pair,
} from '../../lib/dataEntryPart2'
import { levelNames, type EntryLevel } from '../../lib/dataEntryOps'
import { ActButton, Chip, Field2, Form2, Num, clock, numberOrNull, rpc, text, usePoll } from './part2Shared'
import './data-entry.css'

type DutyRow = { id: string; member_id: string; name: string; title: string; importance: string; impact: string; status: string; due_at: string | null; overdue: boolean }
type QueueRow = { id: string; kind: string; member_id: string | null; name: string | null; details: Record<string, number>; created_at: string }
type Overview = {
  day: string; operating_day: string; running: boolean; smart: boolean; is_owner: boolean
  forecast: ForecastInfo & { source?: string | null }
  actual: { parcels: number; merchants: number; revision: number; verified: boolean } | null
  totals: LiveTotals; identity_ok: boolean
  lists: {
    present: { id: string; name: string; state: string }[]; not_present: { id: string; name: string; state: string }[]
    workers: LedgerWorker[]; duties: DutyRow[]; mismatches: QueueRow[]
    reported: { id: string; name: string; attempted: number; merchants: number | null; reviewed: boolean; returned: boolean }[]
    not_reported: { id: string; name: string; state: string }[]
  }
  round: { slot: number; kind: string; opens_at: string; reason: string } | null
}
type ForecastGet = {
  day: string; smart: boolean; smart_since: string | null
  forecast: ForecastInfo & { days: { date: string; verified_parcels: number | null; merchants: number | null; source: string }[] }
  first_estimate: { parcels: number; merchants: number | null; at: string } | null
  override: { parcels: number; merchants: number | null; reason: string; at: string } | null
  actual: { parcels: number; merchants: number; revision: number; verified: boolean; verified_at: string | null; updated_at: string } | null
  recent: { date: string; parcels: number; merchants: number; verified: boolean; revision: number }[]
  log: { at: string; event: string; before: number | null; after: number; reason: string }[]
}
type TransferRow = {
  id: string; kind: string; parcels: number; from_id: string | null; from: string | null; to_id: string; to: string | null; reason: string; status: string
  requested_at: string; decision_note: string; mine: boolean; can_decide: boolean
}
export type ReportPlan = {
  is_default: boolean; day: string; open_minutes: number; offsets: number[]; report_count: number; plan_count: number; load_time: string | null
  final_lead_minutes: number; extra_enabled: boolean; extra_max: number; extra_min_interval: number
  trigger_parcels_abs: number | null; trigger_parcels_pct: number | null; trigger_remaining: number | null
  reminder_after: number; reminder_max: number; notify_gap: number; day_count: number | null
  rounds: { slot: number; kind: string; opens_at: string; reason: string }[]
}
type History = { day: string; rows: { id: number; at: string; member_id: string; name: string; event: string; before: number | null; after: number; completed: number; remaining: number; reason: string }[] }

const attendanceNames: Record<string, Pair> = {
  present: ['উপস্থিত', 'Present'], late: ['দেরিতে', 'Late'], half_day: ['অর্ধদিবস', 'Half day'], absent: ['অনুপস্থিত', 'Absent'],
  leave: ['ছুটি', 'Leave'], off: ['অফ ডে', 'Off'], pending: ['হাজিরা বাকি', 'Pending'], holiday: ['ছুটির দিন', 'Holiday'], weekly_off: ['সাপ্তাহিক ছুটি', 'Weekly off'],
}

/** Smart Live Control: the numbers a Zonal Manager (or a Head) looks at first, each one opens the names behind it. */
export function SmartLive({ hub, owner: ownerHint }: { hub: string; owner: boolean }) {
  const { L, n } = usePrefs()
  const state = useLoad(() => rpc<Overview>('data_entry_live_overview', { p_hub: hub, p_day: null }), [hub])
  const { reload } = state
  usePoll(reload)
  const [open, setOpen] = useState<ListKey | null>(null)
  const o = state.data
  if (state.error && !o) return <p className="da-error" role="alert">{String((state.error as Error).message ?? state.error)}</p>
  if (!o) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
  const owner = o.is_owner || ownerHint
  const tiles = liveTiles(o.totals)
  const show = (v: number | null) => v == null ? '—' : n(v)
  const check = ledgerCheck(o.totals.actual, { allocated: o.totals.allocated ?? 0, unassigned: o.totals.unassigned }, o.lists.workers)
  return <section className="de2" aria-label={L('স্মার্ট লাইভ কন্ট্রোল', 'Smart Live Control')}>
    <h3 className="data-entry-section-title">⚡ {L('স্মার্ট লাইভ কন্ট্রোল', 'Smart Live Control')}
      {' '}<Chip tone={o.smart ? 'ok' : 'neutral'}>{o.smart ? L('স্মার্ট পিকআপ চালু', 'Smart Pickup on') : L('স্মার্ট পিকআপ বন্ধ', 'Smart Pickup off')}</Chip></h3>
    <div className="de2-tiles">{tiles.map(t => <button key={t.label[1]} type="button" className={`de2-tile${t.tone ? ' de2-tile-' + t.tone : ''}`}
      onClick={() => setOpen(t.key)} aria-label={`${L(...t.label)}: ${show(t.value)}`}>
      <span className="lbl">{L(...t.label)}</span><span className="val">{show(t.value)}</span><span className="hint">{L('তালিকা দেখুন', 'Tap for the list')}</span>
    </button>)}</div>
    {!check.ok && <p className="de2-warn" role="alert">⚠ {L('বরাদ্দ + বরাদ্দহীন = মোট পিকআপ মিলছে না। জোনাল ম্যানেজারকে জানান।', 'Allocated + unassigned does not equal the real total. Tell the Zonal Manager.')}</p>}
    {o.round && <p className="de2-note">{L('সর্বশেষ রিপোর্ট রাউন্ড', 'Latest report round')} #{n(o.round.slot)} · {clock(o.round.opens_at)}{o.round.kind === 'extra' ? ' · ' + L('অতিরিক্ত', 'extra') : ''}</p>}
    {open && <Modal title={L(...listTitles[open])} onClose={() => setOpen(null)} wide
      actions={<button type="button" className="secondary" onClick={() => setOpen(null)}>{L('বন্ধ করুন', 'Close')}</button>}>
      <ListBody k={open} o={o} hub={hub} />
    </Modal>}
    {/* DE-SET-01: the Smart Pickup switch, the first estimate, the average rule and the hub report plan are standing settings:
        they live on "Settings and modes". This page keeps the day's work. */}
    <PickupPanel hub={hub} owner={owner} smart={o.smart} onChanged={reload} />
    {o.smart ? <LedgerPanel hub={hub} o={o} owner={owner} onChanged={reload} /> : <ThreeTargets hub={hub} />}
    {o.smart && <TransferPanel hub={hub} workers={o.lists.workers} onChanged={reload} />}
    {owner && <QueuePanel hub={hub} onChanged={reload} />}
    <ReportPlanPanel hub={hub} owner={owner} onChanged={reload} />
  </section>
}

function ListBody({ k, o, hub }: { k: ListKey; o: Overview; hub: string }) {
  const { L, n } = usePrefs()
  const names = (rows: { id: string; name: string; state?: string }[], empty: Pair) => rows.length
    ? <ul className="de2-modal-list">{rows.map(r => <li key={r.id}><b>{r.name}</b>{r.state && <> · {L(...(attendanceNames[r.state] ?? attendanceNames.pending))}</>}</li>)}</ul>
    : <p>{L(...empty)}</p>
  switch (k) {
    case 'present': return names(o.lists.present, ['এখন কেউ উপস্থিত নেই।', 'Nobody is present yet.'])
    case 'not_present': return names(o.lists.not_present, ['সবাই উপস্থিত।', 'Everyone is present.'])
    case 'not_reported': return names(o.lists.not_reported, ['সবাই রিপোর্ট দিয়েছেন।', 'Everyone has reported.'])
    case 'reported': return o.lists.reported.length ? <ul className="de2-modal-list">{o.lists.reported.map(r => <li key={r.id}><b>{r.name}</b> · {L('এন্ট্রি', 'Entries')} {n(r.attempted)}
      {r.merchants != null && <> · {L('মার্চেন্ট', 'Merchants')} {n(r.merchants)}</>} {r.reviewed ? <Chip tone="ok">{L('যাচাইকৃত', 'Verified')}</Chip> : <Chip tone="info">{L('যাচাই বাকি', 'To verify')}</Chip>}</li>)}</ul>
      : <p>{L('এই রাউন্ডে এখনো কেউ রিপোর্ট দেননি।', 'Nobody has reported in this round yet.')}</p>
    case 'duties_done': case 'duties_pending': case 'duties_overdue': {
      const rows = o.lists.duties.filter(d => k === 'duties_done' ? d.status === 'verified' : k === 'duties_overdue' ? d.overdue : d.status !== 'verified')
      return rows.length ? <ul className="de2-modal-list">{rows.map(d => <li key={d.id}><b>{d.name}</b> · {d.title}
        {d.due_at && <> · {L('সময়', 'Due')} {clock(d.due_at)}</>} {d.overdue && <Chip tone="bad">{L('সময় পার', 'Overdue')}</Chip>}</li>)}</ul>
        : <p>{L('কোনো দায়িত্ব নেই।', 'No duties here.')}</p>
    }
    case 'mismatches': return o.lists.mismatches.length ? <ul className="de2-modal-list">{o.lists.mismatches.map(q => <li key={q.id}><b>{q.name ?? '—'}</b> · {L(...(queueKindNames[q.kind] ?? [q.kind, q.kind]))}
      <br /><small>{Object.entries(q.details).map(([key, v]) => `${queueDetailNames[key] ? L(...queueDetailNames[key]) : key}: ${n(Number(v))}`).join(' · ')}</small></li>)}</ul>
      : <p>{L('কোনো অসামঞ্জস্য নেই।', 'No mismatches.')}</p>
    case 'forecast': case 'actual': return <ForecastDetail hub={hub} />
    case 'unassigned': return <>
      <p><b>{o.totals.unassigned == null ? '—' : n(o.totals.unassigned)}</b> {L('পার্সেলের জন্য এখন কারো সক্ষমতা নেই (উপস্থিতি, সময় ও Basic Target অনুযায়ী)।', 'parcels have nobody with capacity right now (by attendance, time and Basic Target).')}</p>
      <p className="de2-note">{L('নতুন কর্মী উপস্থিত হলে বা সক্ষমতা বাড়লে এটি নিজে থেকে বণ্টন হবে।', 'When someone arrives or capacity grows, this is split automatically.')}</p>
    </>
    case 'workers': default: return <WorkerRows workers={o.lists.workers} totals={{ allocated: o.totals.allocated ?? 0, completed: o.totals.completed ?? 0, remaining: o.totals.remaining ?? 0, excess: o.totals.excess ?? 0, unassigned: o.totals.unassigned }} />
  }
}

function WorkerRows({ workers, totals }: { workers: LedgerWorker[]; totals: LedgerTotals }) {
  const { L, n } = usePrefs()
  return <>
    <p><b>{L('মোট', 'Total')}</b>: {L('বরাদ্দ', 'Allocated')} {n(totals.allocated)} · {L('সম্পন্ন', 'Completed')} {n(totals.completed)} · {L('বাকি', 'Remaining')} {n(totals.remaining)}
      {totals.unassigned != null && <> · {L('বরাদ্দহীন', 'Unassigned')} {n(totals.unassigned)}</>}</p>
    <ul className="de2-modal-list">{workers.map(w => <li key={w.member_id}><b>{w.name}</b> · {L('বরাদ্দ', 'Allocated')} {n(w.entitled)} · {L('সম্পন্ন', 'Done')} {n(w.completed)} · {L('বাকি', 'Left')} {n(w.remaining)}
      {w.reported > w.completed && <> · {L('জমা (যাচাই বাকি)', 'Reported (unverified)')} {n(w.reported)}</>}
      {w.excess > 0 && <> <Chip tone="bad">{L('বরাদ্দের বেশি', 'Beyond allocation')} {n(w.excess)}</Chip></>}
      {w.protected && <> <Chip tone="info">{L('সুরক্ষিত — অন্যের কারণে কম', 'Protected — less because of others')}</Chip></>}</li>)}</ul>
  </>
}

function ForecastDetail({ hub }: { hub: string }) {
  const { L, n } = usePrefs()
  const f = useLoad(() => rpc<ForecastGet>('data_entry_forecast_get', { p_hub: hub, p_day: null }), [hub])
  if (!f.data) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
  const v = forecastView(f.data.forecast)
  return <>
    <p>{L('সম্ভাব্য মোট পিকআপ', 'Expected total pickup')}: <b>{v.known ? n(v.value as number) : L(...v.text as Pair)}</b> · {L(...v.source)}</p>
    {f.data.actual && <p>{L('বাস্তব মোট', 'Real total')}: <b>{n(f.data.actual.parcels)}</b> · {L('মার্চেন্ট', 'Merchants')} {n(f.data.actual.merchants)} · {f.data.actual.verified ? L('যাচাইকৃত', 'verified') : L('যাচাই বাকি', 'not verified yet')}</p>}
    {f.data.forecast.days.length > 0 && <ul className="de2-modal-list">{f.data.forecast.days.map(d => <li key={d.date}>{d.date} · {n(d.verified_parcels ?? 0)} {d.source === 'opening_history' ? L('(শুরুর ইতিহাস)', '(opening history)') : ''}</li>)}</ul>}
  </>
}

// ---------------------------------------------------------------------------------------------- switch
/** DE-SET-01 Settings: Hub Smart Pickup Mode with its current state (the switch itself is unchanged). */
export function SmartPickupSetting({ hub, owner }: { hub: string; owner: boolean }) {
  const { L } = usePrefs()
  const f = useLoad(() => rpc<ForecastGet>('data_entry_forecast_get', { p_hub: hub, p_day: null }), [hub])
  if (f.error && !f.data) return <p className="da-error" role="alert">{String((f.error as Error).message ?? f.error)}</p>
  if (!f.data) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
  const on = f.data.smart
  return <div className="de2">
    <p role="status" data-testid="smart-pickup-mode"><Chip tone={on ? 'ok' : 'neutral'}>{on ? L('স্মার্ট পিকআপ চালু', 'Smart Pickup on') : L('সাধারণ মোড (স্মার্ট পিকআপ বন্ধ)', 'Normal mode (Smart Pickup off)')}</Chip>
      {on && f.data.smart_since && <> · {L('চালু হয়েছে', 'on since')} {f.data.smart_since}</>}</p>
    {owner ? <SmartSwitch hub={hub} on={on} onChanged={async () => { await f.reload() }} />
      : <p className="de2-note">{L('শুধু জোনাল ম্যানেজার বদলাতে পারেন।', 'Only the Zonal Manager can change this.')}</p>}
  </div>
}
function SmartSwitch({ hub, on, onChanged }: { hub: string; on: boolean; onChanged: () => Promise<void> }) {
  const { L } = usePrefs()
  return <details className="de2-card"><summary>⚙ {on ? L('স্মার্ট পিকআপ বন্ধ করুন', 'Switch Smart Pickup off') : L('এই হাবে স্মার্ট পিকআপ চালু করুন', 'Switch Smart Pickup on for this hub')}</summary>
    <p>{on
      ? L('বন্ধ করলে হাব আবার আগের পিকআপ খাতা/শুরুর ইতিহাস থেকে সংখ্যা নেবে। বরাদ্দ লেজারের ইতিহাস থেকে যায়।', 'Off: the hub goes back to the pickup register / opening history. The allocation history stays.')
      : L('চালু করলে সম্ভাব্য ও বাস্তব মোট পিকআপ শুধু ডাটা এন্ট্রির নিজস্ব তথ্য থেকে আসবে (পিকআপ খাতা পড়া হবে না)। প্রথমে একটি সম্ভাব্য মোট পিকআপ দিন।',
        'On: the expected and real totals come only from Data Entry’s own records (the pickup register is not read). Enter a first expected total next.')}</p>
    <Form2 label={on ? L('বন্ধ করুন', 'Switch off') : L('চালু করুন', 'Switch on')} tone={on ? 'secondary' : undefined}
      onSave={async () => { await rpc('data_entry_smart_mode_set', { p_hub: hub, p_enabled: !on }); await onChanged() }} />
  </details>
}

// ---------------------------------------------------------------------------------------------- forecast and real total
function PickupPanel({ hub, owner, smart, onChanged }: { hub: string; owner: boolean; smart: boolean; onChanged: () => Promise<void> }) {
  const { L, n } = usePrefs()
  const f = useLoad(() => rpc<ForecastGet>('data_entry_forecast_get', { p_hub: hub, p_day: null }), [hub])
  usePoll(f.reload)
  const d = f.data
  if (!d) return null
  const v = forecastView(d.forecast)
  const after = async () => { await Promise.all([f.reload(), onChanged()]) }
  return <details className="de2-card" open={!v.known || (smart && !d.actual)}>
    <summary>📦 {L('পিকআপ: সম্ভাব্য ও বাস্তব মোট', 'Pickup: expected and real total')}</summary>
    <p>{L('সম্ভাব্য মোট পিকআপ', 'Expected total pickup')}: <b>{v.known ? n(v.value as number) : '—'}</b>
      {' · '}<Chip tone={v.known ? 'info' : 'warn'}>{L(...v.source)}</Chip></p>
    {!v.known && <p className="de2-warn" role="status">{L(...(v.text as Pair))}</p>}
    {d.override && <p className="de2-note">{L('এই দিনের জন্য জোনাল ম্যানেজার বদলেছেন', 'Changed by the Zonal Manager for this day')}: {n(d.override.parcels)} — {d.override.reason}</p>}
    {!smart && <p className="de2-note">{L('এই হাব স্মার্ট পিকআপে নেই: নিচের সংখ্যা ব্যবহার হবে না। আগের পিকআপ খাতা/ইতিহাস চলছে।', 'This hub is not on Smart Pickup: the figures below are not used yet. The old pickup register / history still runs.')}</p>}
    {d.forecast.days.length > 0 && <p className="de2-note">{L('গত ৭ দিনের যাচাইকৃত দিন', 'Verified days of the last 7')}: {n(d.forecast.samples ?? 0)} / {n(d.forecast.min_days ?? 3)} {L('লাগবে', 'needed')}</p>}
    <h4>{L('আজকের বাস্তব মোট পিকআপ', 'Today’s real total pickup')}</h4>
    {d.actual ? <p>{L('এখন', 'Now')}: <b>{n(d.actual.parcels)}</b> {L('পার্সেল', 'parcels')} · {n(d.actual.merchants)} {L('মার্চেন্ট', 'merchants')} · {d.actual.verified ? <Chip tone="ok">{L('যাচাইকৃত', 'Verified')}</Chip> : <Chip tone="warn">{L('যাচাই বাকি', 'Not verified')}</Chip>}</p>
      : <p className="de2-note">{L('এখনো দেওয়া হয়নি।', 'Not entered yet.')}</p>}
    {smart && <Form2 label={L('মোট পিকআপ আপডেট', 'Update the total')} key={`${d.actual?.revision ?? 0}`}
      onSave={async form => { await rpc('data_entry_pickup_update', { p_hub: hub, p_day: d.day, p_parcels: numberOrNull(form, 'parcels'), p_merchants: numberOrNull(form, 'merchants'), p_revision: d.actual?.revision ?? null, p_reason: text(form, 'reason') }); await after() }}>
      <Num name="parcels" label={L('মোট পার্সেল (এখন পর্যন্ত)', 'Total parcels (so far)')} value={d.actual?.parcels ?? null} />
      <Num name="merchants" label={L('মোট মার্চেন্ট', 'Total merchants')} value={d.actual?.merchants ?? null} />
      <Field2 label={L('কারণ (ঐচ্ছিক)', 'Reason (optional)')}><input name="reason" maxLength={250} /></Field2>
    </Form2>}
    {smart && d.actual && !d.actual.verified && <div className="de2-actions"><ActButton tone="secondary" onClick={async () => { await rpc('data_entry_pickup_verify', { p_hub: hub, p_day: d.day }); await after() }}>
      ✓ {L('এই মোট যাচাই করুন', 'Verify this total')}</ActButton></div>}
    {smart && d.actual && !d.actual.verified && <p className="de2-note">{L('নিজের দেওয়া সংখ্যা অন্য কেউ যাচাই করবেন (জোনাল ম্যানেজারেরটা সাথে সাথে যাচাইকৃত)।', 'Someone else verifies a total you entered (the Zonal Manager’s counts as verified at once).')}</p>}
    {d.recent.length > 0 && <details><summary>{L('শেষ ৮ দিনের মোট', 'Totals of the last 8 days')}</summary><ul className="de2-list">{d.recent.map(r => <li key={r.date}>{r.date} · {n(r.parcels)} · {n(r.merchants)} {r.verified ? <Chip tone="ok">{L('যাচাইকৃত', 'Verified')}</Chip> : <Chip tone="warn">{L('যাচাই বাকি', 'Not verified')}</Chip>}
      {smart && !r.verified && r.date !== d.day && <ActButton tone="secondary" onClick={async () => { await rpc('data_entry_pickup_verify', { p_hub: hub, p_day: r.date }); await after() }}>{L('যাচাই', 'Verify')}</ActButton>}</li>)}</ul></details>}
    {d.log.length > 0 && <details><summary>{L('পরিবর্তনের ইতিহাস', 'Change history')}</summary><ul className="de2-list">{d.log.map((l, i) => <li key={i}>{clock(l.at)} · {l.before == null ? '' : n(l.before) + ' → '}{n(l.after)} · {l.event}{l.reason ? ' · ' + l.reason : ''}</li>)}</ul></details>}
    {owner && <>
      <h4>{L('এই দিনের পূর্বাভাস (জোনাল ম্যানেজার)', 'This day’s forecast (Zonal Manager)')}</h4>
      <details><summary>{L('এই দিনের পূর্বাভাস বদলান (কারণসহ)', 'Change this day’s forecast (with a reason)')}</summary>
        <Form2 label={L('পূর্বাভাস বদলান', 'Change the forecast')}
          onSave={async form => { await rpc('data_entry_forecast_set', { p_hub: hub, p_kind: 'override', p_day: d.day, p_parcels: numberOrNull(form, 'parcels'), p_merchants: numberOrNull(form, 'merchants'), p_reason: text(form, 'reason') }); await after() }}>
          <Num name="parcels" label={L('সম্ভাব্য মোট পার্সেল', 'Expected total parcels')} />
          <Num name="merchants" label={L('সম্ভাব্য মার্চেন্ট (ঐচ্ছিক)', 'Expected merchants (optional)')} optional />
          <Field2 label={L('কারণ', 'Reason')}><input name="reason" required minLength={3} maxLength={250} /></Field2>
        </Form2>
        {d.override && <ActButton tone="secondary" onClick={async () => { await rpc('data_entry_forecast_set', { p_hub: hub, p_kind: 'clear_override', p_day: d.day, p_parcels: null, p_merchants: null, p_reason: '' }); await after() }}>
          {L('পরিবর্তন তুলে নিন (গড়ে ফিরুন)', 'Remove the change (back to the average)')}</ActButton>}
      </details>
    </>}
  </details>
}

/** DE-SET-01 Settings: the standing forecast rules of a hub — the first estimate (used until enough verified days exist)
 *  and how many verified days the 7-day average needs. Same calls as before (data_entry_forecast_set 'first' / 'min_days'). */
export function ForecastRuleSetting({ hub, owner }: { hub: string; owner: boolean }) {
  const { L, n } = usePrefs()
  const f = useLoad(() => rpc<ForecastGet>('data_entry_forecast_get', { p_hub: hub, p_day: null }), [hub])
  const d = f.data
  if (f.error && !d) return <p className="da-error" role="alert">{String((f.error as Error).message ?? f.error)}</p>
  if (!d) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
  const v = forecastView(d.forecast)
  const after = async () => { await f.reload() }
  return <div className="de2">
    <p>{L('এখন সম্ভাব্য মোট পিকআপ', 'Expected total pickup now')}: <b>{v.known ? n(v.value as number) : '—'}</b> · <Chip tone={v.known ? 'info' : 'warn'}>{L(...v.source)}</Chip>
      {' · '}{L('গড়ের জন্য যাচাইকৃত দিন', 'Verified days for the average')} <b>{n(d.forecast.samples ?? 0)}/{n(d.forecast.min_days ?? 3)}</b></p>
    {owner ? <>
      <h4>{L('প্রথম সম্ভাব্য পিকআপ', 'First expected pickup')}</h4>
      <Form2 label={L('প্রথম অনুমান সংরক্ষণ', 'Save the first estimate')} key={'first' + (d.first_estimate?.parcels ?? '')}
        onSave={async form => { await rpc('data_entry_forecast_set', { p_hub: hub, p_kind: 'first', p_day: null, p_parcels: numberOrNull(form, 'parcels'), p_merchants: numberOrNull(form, 'merchants'), p_reason: '' }); await after() }}>
        <p className="de2-note">{L('যাচাইকৃত দিন যথেষ্ট না হওয়া পর্যন্ত এটি ব্যবহার হয়; তারপর গত ৭ দিনের গড় নিজে থেকে আসে।', 'Used until enough verified days exist; then the 7-day average takes over by itself.')}</p>
        <Num name="parcels" label={L('প্রথম সম্ভাব্য মোট পার্সেল', 'First expected total parcels')} value={d.first_estimate?.parcels ?? null} />
        <Num name="merchants" label={L('সম্ভাব্য মার্চেন্ট (ঐচ্ছিক)', 'Expected merchants (optional)')} value={d.first_estimate?.merchants ?? null} optional />
      </Form2>
      <h4>{L('গড়ের জন্য কত যাচাইকৃত দিন লাগবে', 'How many verified days the average needs')}</h4>
        <Form2 label={L('সংরক্ষণ', 'Save')} onSave={async form => { await rpc('data_entry_forecast_set', { p_hub: hub, p_kind: 'min_days', p_day: null, p_parcels: numberOrNull(form, 'days'), p_merchants: null, p_reason: '' }); await after() }}>
          <Num name="days" label={L('দিন (১–৭)', 'Days (1–7)')} value={d.forecast.min_days ?? 3} min={1} max={7} />
        </Form2>
    </> : <p className="de2-note">{L('শুধু জোনাল ম্যানেজার বদলাতে পারেন।', 'Only the Zonal Manager can change this.')}</p>}
  </div>
}

// ---------------------------------------------------------------------------------------------- ledger
function LedgerPanel({ hub, o, owner, onChanged }: { hub: string; o: Overview; owner: boolean; onChanged: () => Promise<void> }) {
  const { L, n } = usePrefs()
  const [history, setHistory] = useState<{ member: string | null } | null>(null)
  const workers = o.lists.workers
  return <details className="de2-card" open>
    <summary>⚖ {L('কর্মীভিত্তিক বণ্টন (Basic · দৈনিক পরিকল্পিত · লাইভ)', 'Allocation by person (Basic · Daily planned · Live)')}</summary>
    <p className="de2-note">{L('তিনটি টার্গেট আলাদা: Basic Target (ব্যক্তি/ধরন অনুযায়ী সক্ষমতা), দৈনিক পরিকল্পিত (সম্ভাব্য পিকআপ থেকে), লাইভ (বাস্তব পিকআপ থেকে বাকি কাজ)।',
      'Three separate targets: Basic (capacity by person/level), Daily planned (from the expected pickup), Live (the work left from the real pickup).')}</p>
    <p className="de2-note">{L(...singleBenefitNote)}</p>
    {!workers.length && <p>{L('এই হাবে কর্মী নেই।', 'No workers in this hub.')}</p>}
    {workers.map(w => <article key={w.member_id} className="de2-card">
      <div className="de2-row"><b>{w.name}</b>
        <span>{w.level && w.level !== 'junior' && <Chip tone="info">{L(...levelNames[w.level as EntryLevel])}</Chip>} <Chip tone={['present', 'late', 'half_day'].includes(w.attendance ?? '') ? 'ok' : 'neutral'}>{L(...(attendanceNames[w.attendance ?? 'pending'] ?? attendanceNames.pending))}</Chip></span></div>
      <TargetBoxes w={w} />
      <p>
        {w.reported > w.completed && <><Chip tone="info">{L('জমা, যাচাই বাকি', 'Reported, to verify')} {n(w.reported)}</Chip>{' '}</>}
        {w.excess > 0 && <><Chip tone="bad">{L('বরাদ্দের বেশি', 'Beyond allocation')} {n(w.excess)}</Chip>{' '}</>}
        {w.protected && <><Chip tone="info">{L('সুরক্ষিত: অন্যের কারণে কম পার্সেল', 'Protected: fewer parcels because of others')}{w.shortfall_by_others > 0 ? ` (${n(w.shortfall_by_others)})` : ''}</Chip>{' '}</>}
        {w.pin != null && <><Chip tone="warn">{w.pin_kind === 'transfer' ? L('ট্রান্সফার', 'Transfer') : L('ম্যানুয়াল ওভাররাইড', 'Manual override')}: {n(w.pin)}</Chip>{' '}</>}
        {w.rule_break && <Chip tone="bad">{L('অননুমোদিত বলে চিহ্নিত', 'Marked unauthorized')}</Chip>}
      </p>
      <div className="de2-actions">
        <button type="button" className="secondary" onClick={() => setHistory({ member: w.member_id })}>{L('ইতিহাস', 'History')}</button>
      </div>
      {owner && <details><summary>{L('ম্যানুয়াল ওভাররাইড (কারণসহ)', 'Manual override (with a reason)')}</summary>
        <Form2 label={L('ওভাররাইড করুন', 'Apply override')} onSave={async form => { await rpc('data_entry_alloc_override', { p_hub: hub, p_day: o.operating_day, p_member: w.member_id, p_remaining: numberOrNull(form, 'remaining'), p_reason: text(form, 'reason') }); await onChanged() }}>
          <Num name="remaining" label={L('এই কর্মীর বাকি পার্সেল', 'Remaining parcels for this person')} value={w.pin ?? w.remaining} />
          <Field2 label={L('কারণ (বাধ্যতামূলক)', 'Reason (required)')}><input name="reason" required minLength={3} maxLength={250} /></Field2>
        </Form2>
        {w.pin != null && <ActButton tone="secondary" onClick={async () => { await rpc('data_entry_alloc_override', { p_hub: hub, p_day: o.operating_day, p_member: w.member_id, p_remaining: null, p_reason: 'released' }); await onChanged() }}>
          {L('ওভাররাইড তুলে নিন', 'Release the override')}</ActButton>}
      </details>}
    </article>)}
    <div className="de2-actions"><button type="button" className="secondary" onClick={() => setHistory({ member: null })}>{L('পুরো হাবের বণ্টন ইতিহাস', 'Whole-hub allocation history')}</button></div>
    {history && <HistoryModal hub={hub} member={history.member} onClose={() => setHistory(null)} />}
  </details>
}


/** Basic Target, Daily planned target and Live allocation of one person — three separate numbers, never added together. */
function TargetBoxes({ w }: { w: LedgerWorker }) {
  const { L, n } = usePrefs()
  return <>
    <div className="de2-grid3">
      <div className="de2-box de2-box-basic"><span className="t">{L('Basic Target', 'Basic Target')}</span><span className="v">{w.basic?.daily_parcels == null ? '—' : n(w.basic.daily_parcels)}</span>
        <span className="s">{w.basic?.source ? L(...basicSourceNames[w.basic.source]) : '—'}</span></div>
      <div className="de2-box de2-box-plan"><span className="t">{L('দৈনিক পরিকল্পিত', 'Daily planned')}</span><span className="v">{w.planned == null ? '—' : n(w.planned)}</span>
        <span className="s">{L('সম্ভাব্য পিকআপ থেকে', 'from the expected pickup')}</span></div>
      <div className="de2-box de2-box-live"><span className="t">{L('লাইভ বরাদ্দ', 'Live allocation')}</span><span className="v">{n(w.entitled)}</span>
        <span className="s">{L('সম্পন্ন', 'done')} {n(w.completed)} · {L('বাকি', 'left')} {n(w.remaining)}</span></div>
    </div>
  </>
}

/** Targets page: every person's three targets apart, from the live ledger (works for hubs that are not on Smart Pickup too). */
export function ThreeTargets({ hub }: { hub: string }) {
  const { L } = usePrefs()
  const v = useLoad(() => rpc<{ workers: LedgerWorker[]; actual: number | null; smart: boolean }>('data_entry_alloc_view', { p_hub: hub, p_day: null }), [hub])
  usePoll(v.reload)
  if (v.error && !v.data) return null          // an older database: the page keeps its old list
  if (!v.data) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
  return <section className="de2" aria-label={L('তিনটি আলাদা টার্গেট', 'Three separate targets')}>
    <h3 className="data-entry-section-title">🎯 {L('তিনটি আলাদা টার্গেট', 'Three separate targets')}</h3>
    <p className="de2-note">{L('Basic Target = ব্যক্তি/ধরন অনুযায়ী সক্ষমতা। দৈনিক পরিকল্পিত = সম্ভাব্য পিকআপ থেকে। লাইভ = বাস্তব পিকআপ থেকে বরাদ্দ। তিনটি আলাদা থাকে, যোগ হয় না।',
      'Basic Target = capacity by person/level. Daily planned = from the expected pickup. Live = allocation from the real pickup. They stay separate and are never added.')}</p>
    <p className="de2-note">{L(...singleBenefitNote)}</p>
    {v.data.workers.map(w => <article key={w.member_id} className="de2-card"><div className="de2-row"><b>{w.name}</b>
      {w.level && w.level !== 'junior' && <Chip tone="info">{L(...levelNames[w.level as EntryLevel])}</Chip>}</div><TargetBoxes w={w} /></article>)}
  </section>
}

/** DE-SET-01 My team: one person's Basic, Daily planned and Live targets on a hub, with that person's allocation history. */
export function MemberTargets({ hub, member }: { hub: string; member: string }) {
  const { L } = usePrefs()
  const v = useLoad(() => rpc<{ workers: LedgerWorker[]; actual: number | null; smart: boolean }>('data_entry_alloc_view', { p_hub: hub, p_day: null }), [hub])
  const [history, setHistory] = useState(false)
  if (v.error && !v.data) return null
  if (!v.data) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
  const w = v.data.workers.find(x => x.member_id === member)
  return <div className="de2">
    {w ? <TargetBoxes w={w} /> : <p className="de2-note">{L('এই হাবে আজ এই কর্মীর কোনো বরাদ্দ নেই।', 'No allocation for this person in this hub today.')}</p>}
    <div className="de2-actions"><button type="button" className="secondary" onClick={() => setHistory(true)}>{L('বণ্টন ইতিহাস', 'Allocation history')}</button></div>
    {history && <HistoryModal hub={hub} member={member} onClose={() => setHistory(false)} />}
  </div>
}

function HistoryModal({ hub, member, onClose }: { hub: string; member: string | null; onClose: () => void }) {
  const { L, n } = usePrefs()
  const h = useLoad(() => rpc<History>('data_entry_alloc_history', { p_hub: hub, p_day: null, p_member: member }), [hub, member])
  return <Modal title={L('বণ্টন পরিবর্তনের ইতিহাস', 'Allocation change history')} onClose={onClose} wide
    actions={<button type="button" className="secondary" onClick={onClose}>{L('বন্ধ করুন', 'Close')}</button>}>
    {!h.data ? <p role="status">{h.error ? String((h.error as Error).message) : L('লোড হচ্ছে…', 'Loading…')}</p> : !h.data.rows.length ? <p>{L('এখনো কোনো পরিবর্তন নেই।', 'No changes yet.')}</p>
      : <ul className="de2-modal-list">{h.data.rows.map(r => <li key={r.id}>{clock(r.at)} · <b>{r.name}</b> · {L(...(ledgerEventNames[r.event] ?? [r.event, r.event]))}
        {' · '}{r.before == null ? '' : n(r.before) + ' → '}{n(r.after)} {L('(সম্পন্ন', '(done')} {n(r.completed)}, {L('বাকি', 'left')} {n(r.remaining)}){r.reason ? ' · ' + r.reason : ''}</li>)}</ul>}
  </Modal>
}

// ---------------------------------------------------------------------------------------------- transfers
function TransferPanel({ hub, workers, onChanged }: { hub: string; workers: LedgerWorker[]; onChanged: () => Promise<void> }) {
  const { L, n } = usePrefs()
  const t = useLoad(() => rpc<{ rows: TransferRow[] }>('data_entry_transfer_list', { p_hub: hub, p_day: null }), [hub])
  const after = async () => { await Promise.all([t.reload(), onChanged()]) }
  const rows = t.data?.rows ?? []
  const choices = workers.map(w => ({ id: w.member_id, name: w.name }))
  return <details className="de2-card">
    <summary>🔁 {L('ট্রান্সফার ও সহযোগিতা', 'Transfers and help')} {rows.some(r => r.status === 'pending') && <Chip tone="warn">{n(rows.filter(r => r.status === 'pending').length)} {L('অপেক্ষায়', 'pending')}</Chip>}</summary>
    <p className="de2-note">{L('অনুমোদিত ট্রান্সফার ও সহযোগিতা বৈধ। অনুমোদন ছাড়া অন্যের বরাদ্দের কাজ করলে তা যাচাই কিউতে যায়।', 'Approved transfers and help are legitimate. Doing someone else’s allocation without approval goes to the verification queue.')}</p>
    {rows.length > 0 && <ul className="de2-list">{rows.map(r => <li key={r.id}>
      <b>{L(...(transferKindNames[r.kind] ?? [r.kind, r.kind]))}</b> · {r.from ?? '—'} → {r.to} · {n(r.parcels)} · <Chip tone={r.status === 'approved' ? 'ok' : r.status === 'pending' ? 'warn' : 'neutral'}>{L(...transferStatusNames[r.status])}</Chip>
      <br /><small>{r.reason}{r.decision_note ? ' · ' + r.decision_note : ''}</small>
      {r.status === 'pending' && <div className="de2-actions">
        {r.can_decide && <ActButton onClick={async () => { await rpc('data_entry_transfer_decide', { p_id: r.id, p_decision: 'approve', p_note: '' }); await after() }}>✓ {L('অনুমোদন', 'Approve')}</ActButton>}
        {r.can_decide && <ActButton tone="secondary" onClick={async () => { await rpc('data_entry_transfer_decide', { p_id: r.id, p_decision: 'reject', p_note: '' }); await after() }}>{L('বাতিল', 'Reject')}</ActButton>}
        {r.mine && <ActButton tone="secondary" onClick={async () => { await rpc('data_entry_transfer_decide', { p_id: r.id, p_decision: 'cancel', p_note: '' }); await after() }}>{L('অনুরোধ তুলে নিন', 'Withdraw')}</ActButton>}
      </div>}
    </li>)}</ul>}
    <details><summary>{L('নতুন ট্রান্সফার/সহযোগিতার অনুরোধ', 'New transfer / help request')}</summary>
      <Form2 label={L('অনুরোধ পাঠান', 'Send request')} reset onSave={async form => {
        await rpc('data_entry_transfer_request', { p_hub: hub, p_day: null, p_kind: text(form, 'kind'), p_from: text(form, 'from'), p_to: text(form, 'to'), p_parcels: numberOrNull(form, 'parcels'), p_reason: text(form, 'reason') }); await after() }}>
        <Field2 label={L('ধরন', 'Kind')}><select name="kind" required><option value="handover">{L(...transferKindNames.handover)}</option><option value="assist">{L(...transferKindNames.assist)}</option></select></Field2>
        <Field2 label={L('যিনি কাজ দিচ্ছেন', 'From')}><select name="from" required><option value="">—</option>{choices.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field2>
        <Field2 label={L('যিনি কাজ নিচ্ছেন', 'To')}><select name="to" required><option value="">—</option>{choices.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field2>
        <Num name="parcels" label={L('পার্সেল', 'Parcels')} min={1} />
        <Field2 label={L('কারণ', 'Reason')}><input name="reason" required minLength={3} maxLength={250} /></Field2>
      </Form2>
    </details>
  </details>
}

// ---------------------------------------------------------------------------------------------- Zonal Manager Verification Queue
function QueuePanel({ hub, onChanged }: { hub: string; onChanged: () => Promise<void> }) {
  const { L, n } = usePrefs()
  const q = useLoad(() => rpc<{ rows: { id: string; day: string; kind: string; name: string | null; details: Record<string, number>; status: string }[] }>('data_entry_queue_list', { p_hub: hub, p_status: 'open' }), [hub])
  usePoll(q.reload)
  const rows = q.data?.rows ?? []
  const after = async () => { await Promise.all([q.reload(), onChanged()]) }
  return <details className="de2-card" open={rows.length > 0}>
    <summary>🧾 {L('জোনাল ম্যানেজার যাচাই কিউ', 'Zonal Manager Verification Queue')} <Chip tone={rows.length ? 'bad' : 'ok'}>{n(rows.length)}</Chip></summary>
    {!rows.length && <p>{L('যাচাইয়ের জন্য কিছু নেই।', 'Nothing to verify.')}</p>}
    {rows.map(r => <article key={r.id} className="de2-card">
      <p><b>{r.name ?? '—'}</b> · {r.day} · {L(...(queueKindNames[r.kind] ?? [r.kind, r.kind]))}</p>
      <p className="de2-note">{Object.entries(r.details).map(([k, v]) => `${queueDetailNames[k] ? L(...queueDetailNames[k]) : k}: ${n(Number(v))}`).join(' · ')}</p>
      <p className="de2-note">{L('অনেক এন্ট্রি হলেই নিয়ম ভঙ্গ নয়। বরাদ্দ, অনুমোদিত ট্রান্সফার, রিপোর্ট ও যাচাই দেখে সিদ্ধান্ত নিন।', 'A high count alone is not a violation. Decide from the allocation, approved transfers, reports and verified work.')}</p>
      <QueueDecide id={r.id} kind={r.kind} onDone={after} />
    </article>)}
  </details>
}
function QueueDecide({ id, kind, onDone }: { id: string; kind: string; onDone: () => Promise<void> }) {
  const { L } = usePrefs()
  const [note, setNote] = useState('')
  const run = (resolution: 'approve' | 'reject' | 'dismiss') => async () => { await rpc('data_entry_queue_resolve', { p_id: id, p_resolution: resolution, p_note: note }); await onDone() }
  return <>
    <Field2 label={L('নোট (অনুমোদন ছাড়া বাধ্যতামূলক)', 'Note (required except for approve)')}><input value={note} onChange={e => setNote(e.currentTarget.value)} maxLength={250} /></Field2>
    <div className="de2-actions">
      {kind === 'allocation_excess' && <ActButton onClick={run('approve')}>✓ {L('অতিরিক্ত কাজ বৈধ', 'Extra work is authorised')}</ActButton>}
      {kind === 'allocation_excess' && <ActButton tone="danger" disabled={note.trim().length < 3} onClick={run('reject')}>{L('অননুমোদিত', 'Not authorised')}</ActButton>}
      <ActButton tone="secondary" disabled={note.trim().length < 3} onClick={run('dismiss')}>{L('কিছু নয় (বন্ধ)', 'Dismiss')}</ActButton>
    </div>
  </>
}

// ---------------------------------------------------------------------------------------------- dynamic reports
function ReportPlanPanel({ hub, owner, onChanged }: { hub: string; owner: boolean; onChanged: () => Promise<void> }) {
  const { L, n } = usePrefs()
  const p = useLoad(() => rpc<ReportPlan>('data_entry_report_plan_get', { p_hub: hub }), [hub])
  const plan = p.data
  if (!plan) return null
  const after = async () => { await Promise.all([p.reload(), onChanged()]) }
  const extras = plan.rounds.filter(r => r.kind === 'extra').length
  return <details className="de2-card">
    <summary>📝 {L('রিপোর্টের সংখ্যা ও সময়', 'Report count and times')} · {n(plan.report_count)} {L('টি', 'reports')}{extras > 0 && <> · +{n(extras)} {L('অতিরিক্ত', 'extra')}</>}</summary>
    <p>{L('আজকের রিপোর্ট (শিফট শুরুর পর মিনিট)', 'Today’s reports (minutes after the shift start)')}: <b>{plan.offsets.map(o => n(o)).join(' · ')}</b>
      {plan.load_time && <> · {L('গাড়ি লোড', 'Vehicle loading')} {plan.load_time} ({L('শেষ রিপোর্ট', 'last report')} {n(plan.final_lead_minutes)} {L('মিনিট আগে', 'min before')})</>}
      {plan.is_default && <> · <Chip tone="neutral">{L('আগের তিনটি স্ট্যান্ডার্ড সময়', 'the old three standard times')}</Chip></>}</p>
    <p className="de2-note">{L('রিপোর্ট ক্রমযোজিত: ১০০ → ১৫০ → ২০০। মিনিট দেওয়া বাধ্যতামূলক নয়; মন্তব্য ঐচ্ছিক।', 'Reports are cumulative: 100 → 150 → 200. Minutes are not required; the note is optional.')}</p>
    <ExtraRequest hub={hub} onDone={after} />
    {owner && <>
      <details><summary>{L('আজকের রিপোর্ট কমান / লোডের সময় দিন', 'Reduce today’s reports / set the loading time')}</summary>
        <Form2 label={L('আজকের জন্য সংরক্ষণ', 'Save for today')} onSave={async form => { await rpc('data_entry_report_plan_day', { p_hub: hub, p_day: plan.day, p_count: numberOrNull(form, 'count'), p_load_time: text(form, 'load') || null, p_reason: text(form, 'reason') }); await after() }}>
          <Num name="count" label={L('আজ কয়টি রিপোর্ট (খালি = প্ল্যান অনুযায়ী)', 'Reports today (empty = as planned)')} value={plan.day_count} min={1} max={plan.plan_count} optional />
          <Field2 label={L('গাড়ি লোডের সময় (ঐচ্ছিক)', 'Vehicle loading time (optional)')}><input type="time" name="load" defaultValue={plan.load_time ?? ''} /></Field2>
          <Field2 label={L('কারণ', 'Reason')}><input name="reason" maxLength={250} /></Field2>
        </Form2>
      </details>
      <p className="de2-note">{L('স্থায়ী রিপোর্ট প্ল্যান ও Reminder: "সেটিং ও মোড" পাতায়।', 'The standing report plan and reminders are on “Settings and modes”.')}</p>
    </>}
  </details>
}
/** DE-SET-01 Settings: report count, times and reminders. Two working systems, shown by mode:
 *  - no hub plan (is_default): the shift's three standard check-in minutes are the report times (`checkins` edits them);
 *  - a hub plan: its own times, extra rounds and reminders; the three check-in minutes are then not used (kept, not deleted). */
export function useReportPlan(hub: string) {
  return useLoad(() => rpc<ReportPlan>('data_entry_report_plan_get', { p_hub: hub }), [hub])
}
export function ReportPlanSetting({ hub, owner, plan, checkins, onDone }: { hub: string; owner: boolean; plan: ReportPlan; checkins: ReactNode; onDone: () => Promise<void> }) {
  const { L, n } = usePrefs()
  const [dynamic, setDynamic] = useState(false)
  return <div className="de2">
    <p role="status" data-testid="report-mode">{plan.is_default
      ? <><Chip tone="neutral">{L('স্ট্যান্ডার্ড ৩টি চেক-ইন', 'Standard three check-ins')}</Chip> · {L('শিফট শুরুর পর', 'after the shift start')} <b>{plan.offsets.map(o => n(o)).join(' · ')}</b> {L('মিনিট', 'min')}</>
      : <><Chip tone="ok">{L('ডায়নামিক রিপোর্ট প্ল্যান চালু', 'Dynamic report plan on')}</Chip> · {n(plan.report_count)} {L('টি রিপোর্ট', 'reports')} · <b>{plan.offsets.map(o => n(o)).join(' · ')}</b> {L('মিনিট', 'min')}</>}</p>
    {!owner ? <p className="de2-note">{L('শুধু জোনাল ম্যানেজার বদলাতে পারেন।', 'Only the Zonal Manager can change this.')}</p>
      : plan.is_default && !dynamic ? <>
        <p className="de2-note">{L('এখন শিফটের তিনটি স্ট্যান্ডার্ড চেক-ইন সময়েই রিপোর্ট চাওয়া হয়। এখানে সেগুলো বদলান। বেশি রিপোর্ট, গাড়ি লোডের সময় বা Reminder লাগলে ডায়নামিক প্ল্যান চালু করুন।',
          'Reports are asked at the shift’s three standard check-in times. Change them here. For more reports, a loading time or reminders, switch on the dynamic plan.')}</p>
        {checkins}
        <div className="de2-actions"><button type="button" className="secondary" onClick={() => setDynamic(true)}>{L('ডায়নামিক রিপোর্ট প্ল্যান চালু করুন', 'Switch on the dynamic report plan')}</button></div>
      </> : <>
        {plan.is_default
          ? <p className="de2-note">{L('সংরক্ষণ করলে এই প্ল্যান চালু হবে এবং তিনটি স্ট্যান্ডার্ড চেক-ইন আর ব্যবহার হবে না (মুছে যাবে না)।', 'Saving switches this plan on; the three standard check-ins stop being used (they are kept).')}</p>
          : <p className="de2-note">{L('ডায়নামিক প্ল্যান চালু থাকায় শিফটের তিনটি স্ট্যান্ডার্ড চেক-ইন সময় এখন ব্যবহার হচ্ছে না। "আগের তিনটি সময়ে ফিরুন" দিলে আবার সেগুলো চলবে।',
            'With the dynamic plan on, the shift’s three standard check-in times are not used. “Back to the three standard times” brings them back.')}</p>}
        <PlanForm hub={hub} plan={plan} onDone={async () => { setDynamic(false); await onDone() }} />
        {plan.is_default && <div className="de2-actions"><button type="button" className="secondary" onClick={() => setDynamic(false)}>{L('বাতিল', 'Cancel')}</button></div>}
      </>}
  </div>
}
function ExtraRequest({ hub, onDone }: { hub: string; onDone: () => Promise<void> }) {
  const { L } = usePrefs()
  return <details><summary>{L('অতিরিক্ত রিপোর্ট চান', 'Ask for an extra report')}</summary>
    <p className="de2-note">{L('বাস্তব পার্সেল, কাজের চাপ বা বাকি কাজ বেশি হলে। প্ল্যানের সীমা ও ন্যূনতম বিরতি মানা হয়; বারবার নোটিফিকেশন যায় না।', 'When real parcels, workload or work left is high. The plan’s limit and minimum interval apply; notifications are not repeated.')}</p>
    <Form2 label={L('এখনই অতিরিক্ত রিপোর্ট চান', 'Ask now')} reset onSave={async form => { await rpc('data_entry_report_request', { p_hub: hub, p_reason: text(form, 'reason') }); await onDone() }}>
      <Field2 label={L('কারণ', 'Reason')}><input name="reason" maxLength={250} /></Field2>
    </Form2>
  </details>
}
function PlanForm({ hub, plan, onDone }: { hub: string; plan: ReportPlan; onDone: () => Promise<void> }) {
  const { L } = usePrefs()
  return <>
    <Form2 label={L('প্ল্যান সংরক্ষণ', 'Save the plan')} onSave={async form => {
      const offsets = parseOffsets(text(form, 'offsets'), plan.open_minutes)
      if (!offsets) throw new Error(L('সময়গুলো ক্রমবর্ধমান ও শিফটের ভেতরে হতে হবে (১–৮টি)।', 'Times must increase and stay inside the shift (1–8).'))
      await rpc('data_entry_report_plan_save', { p_hub: hub, p: {
        offsets, report_count: offsets.length, load_time: text(form, 'load') || null, final_lead_minutes: numberOrNull(form, 'lead') ?? 20,
        extra_enabled: form.has('extra'), extra_max: numberOrNull(form, 'extra_max') ?? 3, extra_min_interval: numberOrNull(form, 'interval') ?? 30,
        trigger_parcels_abs: numberOrNull(form, 'abs'), trigger_parcels_pct: numberOrNull(form, 'pct'), trigger_remaining: numberOrNull(form, 'left'),
        reminder_after: numberOrNull(form, 'rem_after') ?? 10, reminder_max: numberOrNull(form, 'rem_max') ?? 1, notify_gap: numberOrNull(form, 'gap') ?? 15 } })
      await onDone()
    }}>
      <Field2 label={L('রিপোর্টের সময় (শিফট শুরুর পর মিনিট, কমা দিয়ে)', 'Report times (minutes after shift start, comma separated)')}>
        <input name="offsets" defaultValue={plan.offsets.join(', ')} required inputMode="numeric" /></Field2>
      <Field2 label={L('গাড়ি লোডের সময় (শেষ রিপোর্ট এর আগে)', 'Vehicle loading time (last report before it)')}><input type="time" name="load" defaultValue={plan.load_time ?? ''} /></Field2>
      <Num name="lead" label={L('লোডের কত মিনিট আগে শেষ রিপোর্ট', 'Last report minutes before loading')} value={plan.final_lead_minutes} min={5} max={180} />
      <label className="data-entry-check"><input type="checkbox" name="extra" defaultChecked={plan.extra_enabled} />{L('শর্ত পূরণ হলে স্বয়ংক্রিয় অতিরিক্ত রিপোর্ট', 'Automatic extra report when a trigger is met')}</label>
      <Num name="extra_max" label={L('দিনে সর্বোচ্চ অতিরিক্ত রিপোর্ট', 'Most extra reports per shift')} value={plan.extra_max} min={0} max={4} />
      <Num name="interval" label={L('দুই রিপোর্টের ন্যূনতম বিরতি (মিনিট)', 'Minimum minutes between rounds')} value={plan.extra_min_interval} min={10} max={240} />
      <Num name="abs" label={L('ট্রিগার: বাস্তব পার্সেল এত বাড়লে', 'Trigger: real parcels up by')} value={plan.trigger_parcels_abs} optional />
      <Num name="pct" label={L('ট্রিগার: বাস্তব পার্সেল এত % বাড়লে', 'Trigger: real parcels up by %')} value={plan.trigger_parcels_pct} optional max={1000} />
      <Num name="left" label={L('ট্রিগার: বাকি কাজ এত হলে', 'Trigger: work left at least')} value={plan.trigger_remaining} optional />
      <Num name="rem_after" label={L('রিমাইন্ডার কত মিনিট পর', 'Reminder after (minutes)')} value={plan.reminder_after} min={3} max={120} />
      <Num name="rem_max" label={L('সর্বোচ্চ রিমাইন্ডার', 'Most reminders')} value={plan.reminder_max} min={0} max={3} />
      <Num name="gap" label={L('একজনকে দুই নোটিফিকেশনের মধ্যে ন্যূনতম বিরতি (মিনিট)', 'Quiet minutes between two notices to one person')} value={plan.notify_gap} min={1} max={240} />
    </Form2>
    {!plan.is_default && <ActButton tone="secondary" onClick={async () => { await rpc('data_entry_report_plan_save', { p_hub: hub, p: { reset: true } }); await onDone() }}>{L('আগের তিনটি সময়ে ফিরুন', 'Back to the three standard times')}</ActButton>}
    <p className="de2-note">{plan.rounds.map(r => `#${r.slot} ${clock(r.opens_at)}${r.kind === 'extra' ? ' (' + (triggerNames[r.reason.split(' ')[0]] ? L(...triggerNames[r.reason.split(' ')[0]]) : L('অতিরিক্ত', 'extra')) + ')' : ''}`).join(' · ')}</p>
  </>
}

