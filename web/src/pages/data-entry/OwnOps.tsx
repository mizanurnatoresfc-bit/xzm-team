import { useRef, useState } from 'react'
import { usePrefs } from '../../lib/prefs'
import { useLoad } from '../accounts/ui'
import {
  basicSourceNames, canEditRound, cumulativeText, dutyOpenForWork, dutySubmitProblem, dutyStatusNames, forecastView, impactNames, importanceNames,
  reportErrorText, reportPayload, roundLabel, roundState, singleBenefitNote, slotName, transferKindNames, transferStatusNames,
  type Checkpoint, type LedgerTotals, type LedgerWorker, type OwnReport, type Pair,
} from '../../lib/dataEntryPart2'
import { ActButton, Chip, Field2, Form2, clock, errorText, rpc, text, usePoll } from './part2Shared'
import './data-entry.css'

type Choice = { id: string; name: string }
export type OpsRound = { slot: number; kind: 'scheduled' | 'extra'; opens_at: string; reason: string; report: OwnReport | null }
export type OpsTransfer = { id: string; kind: string; parcels: number; status: string; from_id: string | null; to_id: string; reason: string; mine: boolean }
export type OpsHub = {
  hub_id: string; hub: string; day: string; running: boolean; smart: boolean
  forecast: { parcels: number | null; source: string | null }; actual: number | null
  mine: (LedgerWorker & { member_id: string }) | null; totals: LedgerTotals; rounds: OpsRound[]; transfers: OpsTransfer[]
}
export type DutyMine = {
  id: string; hub_id: string; hub: string; date: string; title: string; detail: string; importance: string; impact: string; minutes: number
  due_at: string | null; status: 'open' | 'submitted' | 'verified' | 'returned' | 'cancelled'; report: string; proof: string; require_proof: boolean
  decision_note: string; return_count: number; overdue: boolean
}

/** The worker's Part 02 data. An older database has neither function: the answer is then simply empty and the old screen stays. */
export function useOpsMine() {
  const ops = useLoad(() => rpc<{ hubs: OpsHub[] }>('data_entry_ops_mine').catch(() => null), [])
  const duties = useLoad(() => rpc<{ items: DutyMine[] }>('data_entry_duty_mine').catch(() => null), [])
  const reload = async () => { await Promise.all([ops.reload(), duties.reload()]) }
  usePoll(reload)
  return { ops: ops.data, duties: duties.data, reload }
}

/** One cumulative report. Entries (and merchants in a Smart hub) are required, the note never; minutes are not asked any more
 *  (DE-SET-01) — a minutes figure already on the report is sent back unchanged. A returned or not yet verified report is
 *  corrected here; the same figures sent twice make one report, and a second tap while sending does nothing.
 *  Compact: report number and time, the previous totals, the two current totals, the new entries worked out, one Submit. */
export function ReportForm({ hub, day, slot, previous, existing, smart, onDone, title, at, onLater }: {
  hub: string; day: string; slot: number; previous: { attempted: number | null; merchants: number | null } | null; existing?: OwnReport | null; smart: boolean; onDone: () => Promise<void>
  title?: Pair; at?: string | null; onLater?: () => void
}) {
  const { L, n } = usePrefs()
  const [attempted, setAttempted] = useState(String(existing?.attempted ?? ''))
  const [merchants, setMerchants] = useState(existing?.merchants == null ? '' : String(existing.merchants))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const lock = useRef(false)
  async function submit(form: FormData) {
    if (lock.current) return                       // duplicate submission: a second tap while the first is travelling does nothing
    const payload = reportPayload(slot, { attempted: text(form, 'attempted'), merchants: text(form, 'merchants'), minutes: text(form, 'minutes'), note: text(form, 'note') }, { smart, previous })
    if (!payload.ok) { setError(L(...reportErrorText[payload.error])); return }
    lock.current = true; setBusy(true); setError(''); setSaved(false)
    try {
      await rpc('data_entry_shift_action', { p_hub: hub, p_day: day, p_action: 'report', p_values: payload.values })
      setSaved(true); await onDone()
    } catch (e) { setError(errorText(e)) } finally { setBusy(false); lock.current = false }
  }
  const prevA = previous?.attempted ?? null, prevM = previous?.merchants ?? null
  const gain = (now: string, before: number | null) => now.trim() === '' || Number.isNaN(Number(now)) ? null : Number(now) - (before ?? 0)
  const addA = gain(attempted, prevA), addM = gain(merchants, prevM)
  const sign = (v: number) => (v > 0 ? '+' : '') + n(v)
  return <form className="de2-form rp-form" onSubmit={e => { e.preventDefault(); void submit(new FormData(e.currentTarget)) }}>
    <fieldset className="data-entry-action" disabled={busy}>
      {(title || at) && <div className="rp-head"><b>{L('রিপোর্ট', 'Report')} #{n(slot)}{title ? ' · ' + L(...title) : ''}</b>{at && <span>{clock(at)}</span>}</div>}
      <p className="rp-prev">{L('আগের মোট (ক্রমযোজিত)', 'Previous totals (cumulative)')}: <b>{prevA == null ? '—' : n(prevA)}</b> {L('পার্সেল', 'parcels')}
        {' · '}<b>{prevM == null ? '—' : n(prevM)}</b> {L('মার্চেন্ট', 'merchants')}</p>
      <div className="rp-grid">
        <Field2 label={L('বর্তমান মোট পার্সেল', 'Total parcels now')}>
          <input type="number" inputMode="numeric" enterKeyHint="next" name="attempted" min={prevA ?? 0} max={100000} required value={attempted} onChange={e => setAttempted(e.currentTarget.value)} /></Field2>
        <Field2 label={smart ? L('বর্তমান মোট মার্চেন্ট', 'Total merchants now') : L('বর্তমান মোট মার্চেন্ট (ঐচ্ছিক)', 'Total merchants now (optional)')}>
          <input type="number" inputMode="numeric" enterKeyHint="done" name="merchants" min={prevM ?? 0} max={100000} required={smart} value={merchants} onChange={e => setMerchants(e.currentTarget.value)} /></Field2>
      </div>
      <p className={'rp-delta' + ((addA ?? 0) < 0 || (addM ?? 0) < 0 ? ' rp-delta-bad' : '')} role="status" aria-live="polite">{L('নতুন এন্ট্রি', 'New this round')}:{' '}
        <b>{addA == null ? '—' : sign(addA)}</b> {L('পার্সেল', 'parcels')}{' · '}<b>{addM == null ? '—' : sign(addM)}</b> {L('মার্চেন্ট', 'merchants')}</p>
      {existing?.entry_minutes != null && <input type="hidden" name="minutes" value={existing.entry_minutes} />}
      <details className="rp-note" open={!!existing?.note}>
        <summary>{L('মন্তব্য (ঐচ্ছিক)', 'Note (optional)')}</summary>
        <textarea name="note" rows={2} maxLength={250} defaultValue={existing?.note ?? ''} aria-label={L('মন্তব্য (ঐচ্ছিক)', 'Note (optional)')} />
      </details>
      {error && <p className="da-error" role="alert">{error}</p>}
      {saved && !error && <span role="status" className="de2-saved"> ✓ {L('জমা হয়েছে', 'Submitted')}</span>}
      <div className="rp-submit">
        <button type="submit" disabled={busy}>{busy ? L('পাঠানো হচ্ছে…', 'Sending…') : existing ? L('সংশোধন করে পাঠান', 'Correct and send') : L('রিপোর্ট জমা দিন', 'Submit report')}</button>
        {onLater && <button type="button" className="secondary rp-later" onClick={onLater}>{L('পরে জমা দেব', 'Submit later')}</button>}
      </div>
    </fieldset>
  </form>
}

export function usePoints(hub: string) {
  const t = useLoad(() => rpc<{ checkpoints: Checkpoint[] }>('data_entry_shift_timing', { p_hub: hub }).catch(() => null), [hub])
  usePoll(t.reload)
  return t.data?.checkpoints ?? []
}

const stateTone = { open: 'warn', submitted: 'info', verified: 'ok', returned: 'bad', locked: 'neutral' } as const
const stateName: Record<string, Pair> = {
  open: ['এখন জমা দিন', 'Submit now'], submitted: ['জমা হয়েছে — যাচাই বাকি', 'Submitted — to be verified'], verified: ['যাচাইকৃত', 'Verified'],
  returned: ['সংশোধন করুন', 'Correct it'], locked: ['', ''],
}

/** My report rounds: any number, extra rounds included. Each shows what was reported and what this round added. */
export function OwnRounds({ ops, onChanged, onOpen }: { ops: OpsHub; onChanged: () => Promise<void>; onOpen?: (slot: number) => void }) {
  const { L, n } = usePrefs()
  const points = usePoints(ops.hub_id)
  const [openSlot, setOpenSlot] = useState<number | null>(null)
  const rounds = ops.rounds
  if (!rounds.length) return <p className="de2-note">{L('এখনো কোনো রিপোর্টের সময় হয়নি।', 'No report round has opened yet.')}</p>
  return <ul className="de2-list">{rounds.map((r, i) => {
    const point = points.find(p => p.slot === r.slot)
    const label = point ? roundLabel(point, points.indexOf(point), points) : r.kind === 'extra' ? roundLabel({ slot: r.slot, minute: 0, at: r.opens_at, kind: 'extra' }, i, []) : slotName(r.slot)
    const state = roundState(r.report)
    const prev = [...rounds].filter(x => x.slot < r.slot && x.report).pop()?.report ?? null
    const editing = openSlot === r.slot
    return <li key={r.slot}>
      <div className="de2-row"><b>{L(...label)}</b><span>{clock(r.opens_at)} <Chip tone={stateTone[state]}>{L(...stateName[state])}</Chip></span></div>
      {r.kind === 'extra' && r.reason && <p className="de2-note">{L('কারণ', 'Why')}: {r.reason}</p>}
      {r.report && <p>{L('এন্ট্রি', 'Entries')} {cumulativeText(prev?.attempted ?? null, r.report.attempted, n)}
        {r.report.merchants != null && <> · {L('মার্চেন্ট', 'Merchants')} {n(r.report.merchants)}</>}
        {r.report.entry_minutes != null && <> · {n(r.report.entry_minutes)} {L('মিনিট', 'min')}</>}
        {r.report.reviewed_at && <> · {L('যাচাইকৃত সঠিক', 'Verified correct')} <b>{n(r.report.correct ?? 0)}</b></>}
        {r.report.correction_count > 0 && <> · {L('সংশোধন', 'Corrected')} {n(r.report.correction_count)}×</>}</p>}
      {state === 'returned' && <p className="de2-warn" role="alert">{L('ফেরত এসেছে', 'Sent back')}: {r.report?.return_note}</p>}
      {onOpen && canEditRound(state) && <div className="de2-actions"><button type="button" className={state === 'submitted' ? 'secondary' : ''} onClick={() => onOpen(r.slot)}>
        {state === 'submitted' ? L('ভুল হলে সংশোধন করুন', 'Correct a mistake') : state === 'returned' ? L('সংশোধন করুন', 'Correct it') : L('রিপোর্ট জমা দিন', 'Submit report')}</button></div>}
      {!onOpen && canEditRound(state) && (state === 'open' || state === 'returned' || editing) &&
        <ReportForm key={r.slot + ':' + (r.report?.attempted ?? '') + (r.report?.returned_at ?? '')} hub={ops.hub_id} day={ops.day} slot={r.slot} smart={ops.smart}
          previous={prev ? { attempted: prev.attempted, merchants: prev.merchants } : null} existing={r.report} onDone={async () => { setOpenSlot(null); await onChanged() }} />}
      {!onOpen && state === 'submitted' && !editing && <div className="de2-actions"><button type="button" className="secondary" onClick={() => setOpenSlot(r.slot)}>{L('ভুল হলে সংশোধন করুন', 'Correct a mistake')}</button></div>}
    </li>
  })}</ul>
}

/** The three targets apart, and the entitlement with what is done and left. Nothing here is a score. */
export function OwnAllocation({ ops, compact = false }: { ops: OpsHub; compact?: boolean }) {
  const { L, n } = usePrefs()
  const m = ops.mine
  const f = forecastView({ parcels: ops.forecast.parcels, source: ops.forecast.source })
  if (!m) return null
  const pct = m.entitled > 0 ? Math.round(Math.min(100, m.completed / m.entitled * 100)) : 0
  return <section className="de2-card" aria-label={L('আমার তিন টার্গেট', 'My three targets')}>
    <h4>🎯 {L('আমার টার্গেট (তিনটি আলাদা)', 'My targets (three, kept apart)')}</h4>
    <div className="de2-grid3">
      <div className="de2-box de2-box-basic"><span className="t">{L('Basic Target', 'Basic Target')}</span><span className="v">{m.basic?.daily_parcels == null ? '—' : n(m.basic.daily_parcels)}</span>
        <span className="s">{m.basic?.source ? L(...basicSourceNames[m.basic.source]) : '—'}</span></div>
      <div className="de2-box de2-box-plan"><span className="t">{L('আজকের পরিকল্পিত', 'Daily planned')}</span><span className="v">{m.planned == null ? '—' : n(m.planned)}</span>
        <span className="s">{f.known ? L(...f.source) : L('পূর্বাভাস নেই', 'no forecast yet')}</span></div>
      <div className="de2-box de2-box-live"><span className="t">{L('লাইভ বরাদ্দ', 'Live allocation')}</span><span className="v">{ops.actual == null ? '—' : n(m.entitled)}</span>
        <span className="s">{ops.actual == null ? L('বাস্তব মোট এখনো আসেনি', 'real total not in yet') : L('বাস্তব পিকআপ থেকে', 'from the real pickup')}</span></div>
    </div>
    {/* compact (staff dashboard): done / left and the bar are already in the hero on top — not shown twice */}
    {ops.actual != null && !compact && <>
      <p>{L('সম্পন্ন (যাচাইকৃত)', 'Completed (verified)')} <b>{n(m.completed)}</b> · {L('বাকি', 'Left')} <b>{n(m.remaining)}</b>
        {m.reported > m.completed && <> · {L('জমা, যাচাই বাকি', 'Reported, to verify')} {n(m.reported)}</>}</p>
      <div className="de2-bar" aria-hidden="true"><span style={{ width: pct + '%' }} /></div></>}
    {m.pin != null && <p className="de2-note">{m.pin_kind === 'transfer' ? L('একটি অনুমোদিত ট্রান্সফার আপনার বাকি কাজ ঠিক করেছে।', 'An approved transfer set your remaining work.') : L('জোনাল ম্যানেজার আপনার বাকি কাজ ঠিক করেছেন।', 'The Zonal Manager set your remaining work.')} {m.pin_reason}</p>}
    {m.excess > 0 && <p className="de2-warn" role="status">{L('আপনার যাচাইকৃত কাজ বরাদ্দের চেয়ে বেশি। জোনাল ম্যানেজার দেখবেন — এটি নিজে থেকে নিয়ম ভঙ্গ নয়।', 'Your verified work is above your allocation. The Zonal Manager will look at it — this alone is not a rule break.')}</p>}
    {(m.protected || m.shortfall_by_others > 0) && <p className="de2-ok" role="status">{L('অন্যের কারণে কম পার্সেল পেলে আপনাকে দায়ী করা হয় না।', 'You are not held responsible when fewer parcels reach you because of others.')}</p>}
    <p className="de2-note">{L(...singleBenefitNote)}</p>
  </section>
}

/** My duties from the Zonal Manager: do the work, hand in a report and/or proof, correct what was sent back. */
export function OwnDuties({ hubId, items, onChanged }: { hubId: string; items: DutyMine[]; onChanged: () => Promise<void> }) {
  const { L, n } = usePrefs()
  const mine = items.filter(i => i.hub_id === hubId)
  if (!mine.length) return null
  return <section className="de2-card" aria-label={L('আমার দায়িত্ব', 'My duties')}>
    <h4>📋 {L('আমার দায়িত্ব', 'My duties')}</h4>
    <ul className="de2-list">{mine.map(d => <li key={d.id}>
      <div className="de2-row"><b>{d.title}</b><Chip tone={d.status === 'verified' ? 'ok' : d.status === 'returned' ? 'bad' : d.status === 'submitted' ? 'info' : 'warn'}>{L(...dutyStatusNames[d.status])}</Chip></div>
      <p className="de2-note">{L(...importanceNames[d.importance])} · {L(...impactNames[d.impact])}{d.minutes ? ` · ${n(d.minutes)} ${L('মিনিট', 'min')}` : ''}
        {d.due_at && <> · {L('সময়', 'by')} {clock(d.due_at)}</>} {d.overdue && <Chip tone="bad">{L('সময় পার', 'Overdue')}</Chip>}</p>
      {d.detail && <p>{d.detail}</p>}
      {d.status === 'returned' && <p className="de2-warn" role="alert">{L('ফেরত এসেছে', 'Sent back')}: {d.decision_note}</p>}
      {d.status === 'submitted' && <p className="de2-note">{d.report}{d.proof ? ` · ${L('প্রমাণ', 'Proof')}: ${d.proof}` : ''}</p>}
      {dutyOpenForWork(d.status) && <DutySubmit item={d} onChanged={onChanged} />}
    </li>)}</ul>
  </section>
}
function DutySubmit({ item, onChanged }: { item: DutyMine; onChanged: () => Promise<void> }) {
  const { L } = usePrefs()
  return <Form2 label={item.status === 'returned' ? L('সংশোধন করে পাঠান', 'Correct and send') : L('কাজ শেষ — জমা দিন', 'Done — hand in')}
    onSave={async form => {
      const problem = dutySubmitProblem(item, text(form, 'report'), text(form, 'proof'))
      if (problem) throw new Error(problem === 'proof' ? L('এই দায়িত্বে প্রমাণ দিতে হবে।', 'This duty needs a proof.') : L('রিপোর্ট লিখুন বা প্রমাণ দিন।', 'Write a report or give a proof.'))
      await rpc('data_entry_duty_submit', { p_item: item.id, p_report: text(form, 'report'), p_proof: text(form, 'proof') }); await onChanged()
    }}>
    <Field2 label={L('কাজের রিপোর্ট', 'Report on the work')}><textarea name="report" rows={2} maxLength={1000} defaultValue={item.report} /></Field2>
    <Field2 label={item.require_proof ? L('প্রমাণ (বাধ্যতামূলক): নোট, নম্বর বা লিংক', 'Proof (required): note, number or link') : L('প্রমাণ (ঐচ্ছিক): নোট, নম্বর বা লিংক', 'Proof (optional): note, number or link')}>
      <input name="proof" maxLength={500} required={item.require_proof} defaultValue={item.proof} /></Field2>
  </Form2>
}

/** Ask for a transfer: give my remaining work to a colleague, or ask to take a colleague's. Someone else approves it. */
export function OwnTransfer({ ops, colleagues, onChanged }: { ops: OpsHub; colleagues: Choice[]; onChanged: () => Promise<void> }) {
  const { L, n } = usePrefs()
  const me = ops.mine?.member_id
  const name = (id: string | null) => id == null ? '—' : id === me ? L('আমি', 'Me') : colleagues.find(c => c.id === id)?.name ?? '—'
  if (!ops.smart || !me) return null
  return <details className="de2-card"><summary>🔁 {L('কাজ হস্তান্তর / সহযোগিতা', 'Hand over / help')}</summary>
    <p className="de2-note">{L('অনুমোদন পেলে তবেই বৈধ। অনুমোদন ছাড়া অন্যের কাজ করবেন না।', 'Valid only once approved. Do not do someone else’s allocation without approval.')}</p>
    {ops.transfers.length > 0 && <ul className="de2-list">{ops.transfers.map(t => <li key={t.id}>
      {L(...(transferKindNames[t.kind] ?? [t.kind, t.kind]))} · {name(t.from_id)} → {name(t.to_id)} · {n(t.parcels)} · <Chip tone={t.status === 'approved' ? 'ok' : t.status === 'pending' ? 'warn' : 'neutral'}>{L(...transferStatusNames[t.status])}</Chip>
      {t.status === 'pending' && t.mine && <ActButton tone="secondary" onClick={async () => { await rpc('data_entry_transfer_decide', { p_id: t.id, p_decision: 'cancel', p_note: '' }); await onChanged() }}>{L('তুলে নিন', 'Withdraw')}</ActButton>}
    </li>)}</ul>}
    {colleagues.length > 0 && <Form2 label={L('অনুরোধ পাঠান', 'Send request')} reset onSave={async form => {
      const give = text(form, 'dir') === 'give', other = text(form, 'other')
      await rpc('data_entry_transfer_request', { p_hub: ops.hub_id, p_day: ops.day, p_kind: text(form, 'kind'), p_from: give ? me : other, p_to: give ? other : me,
        p_parcels: Number(text(form, 'parcels')), p_reason: text(form, 'reason') })
      await onChanged() }}>
      <Field2 label={L('কী চান', 'What')}><select name="dir"><option value="give">{L('আমার বাকি কাজ সহকর্মীকে দিতে', 'Give my remaining work to a colleague')}</option>
        <option value="take">{L('সহকর্মীর বাকি কাজ নিতে', 'Take a colleague’s remaining work')}</option></select></Field2>
      <Field2 label={L('ধরন', 'Kind')}><select name="kind"><option value="handover">{L(...transferKindNames.handover)}</option><option value="assist">{L(...transferKindNames.assist)}</option></select></Field2>
      <Field2 label={L('সহকর্মী', 'Colleague')}><select name="other" required><option value="">—</option>{colleagues.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field2>
      <Field2 label={L('পার্সেল', 'Parcels')}><input type="number" inputMode="numeric" name="parcels" min={1} max={100000} required /></Field2>
      <Field2 label={L('কারণ', 'Reason')}><input name="reason" required minLength={3} maxLength={250} /></Field2>
    </Form2>}
  </details>
}

/** All of the worker's Part 02 cards for one hub. */
export function OwnOps({ ops, duties, colleagues, reload, compact = false }: { ops: OpsHub; duties: DutyMine[]; colleagues: Choice[]; reload: () => Promise<void>; compact?: boolean }) {
  return <div className="de2">
    <OwnAllocation ops={ops} compact={compact} />
    <OwnDuties hubId={ops.hub_id} items={duties} onChanged={reload} />
    <OwnTransfer ops={ops} colleagues={colleagues} onChanged={reload} />
  </div>
}
