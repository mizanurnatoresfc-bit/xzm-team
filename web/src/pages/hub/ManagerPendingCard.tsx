import { useState } from 'react'
import { useAuth } from '../../auth/AuthProvider'
import { usePrefs } from '../../lib/prefs'
import { toLatinDigits } from '../../lib/validate'
import { Link } from 'react-router-dom'
import { useLiveLoad, wf, wfFriendly, type PendingHubRow, type QueueListKey, type QueuePerson, type QueueSummary } from '../../lib/workforce'
import { Field } from '../accounts/ui'
import { PendingMonthReport } from './PendingMonthReport'
import { useHubList } from '../workforce/shared'
import { resolveWorkHub, useWorkHub } from '../../lib/workHub'

const ABSENT_STATES = new Set(['absent', 'leave', 'on_leave', 'absent_applied', 'half', 'unknown'])

export function ManagerPendingCard() {
  const { L } = usePrefs()
  const { can, session } = useAuth()
  const [monthly, setMonthly] = useState(false)
  const options = useHubList()
  const [selected, setSelected] = useState('')
  const hubs = options.data?.hubs ?? []
  const saved = useWorkHub(session?.user.id ?? '')
  // starts on the working hub chosen in the header; the person may still look at another hub here
  const hub = hubs.find(item => item.id === selected)?.id ?? resolveWorkHub(hubs, saved, null)?.id ?? ''

  return <div>
    {Boolean(options.error) && <p role="alert">{wfFriendly(options.error)}</p>}
    {hubs.length > 0 && <Field label={L('হাব', 'Hub')}>
      <select value={hub} onChange={event => setSelected(event.target.value)}>
        {hubs.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </Field>}
    {hub && <>
      <button type="button" className="secondary" onClick={() => setMonthly(value => !value)}>
        {monthly ? L('আজকের যাচাই তালিকা', 'Today’s review queue') : L('মাসিক পেন্ডিং রিপোর্ট', 'Monthly pending report')}
      </button>
      {monthly ? <PendingMonthReport key={hub} hub={hub} archive={can('zonal.dashboard.view')} />
        : <PendingQueue key={`${hub}:${session?.user.id ?? ''}`} hub={hub} canUnlock={can('zonal.dashboard.view')} />}
    </>}
  </div>
}

function PendingQueue({ hub, canUnlock }: { hub: string; canUnlock: boolean }) {
  const { L, n } = usePrefs()
  const query = useLiveLoad(() => wf.pendingHubToday(hub), [hub])
  const summary = useLiveLoad(() => wf.pendingQueueSummary(hub), [hub])
  const reviewer = useLiveLoad(async () => ({ employeeId: await wf.myEmployeeId() }), [])
  const [proxy, setProxy] = useState<string | null>(null)
  const [returning, setReturning] = useState<string | null>(null)
  const [unlocking, setUnlocking] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [count, setCount] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [lockReason, setLockReason] = useState('')
  const [checkedBulk, setCheckedBulk] = useState<Record<string, boolean>>({})
  const data = query.data
  const sumRow = summary.data
  const reviewerReady = reviewer.data !== null && !reviewer.error
  const reviewerEmployeeId = reviewer.data?.employeeId

  function resetForm() { setProxy(null); setReturning(null); setUnlocking(null); setReason(''); setCount('') }

  async function save(row: PendingHubRow, mode: 'approve' | 'return' | 'proxy' | 'unlock') {
    if (!data || busy || !reviewerReady || row.employee_id === reviewerEmployeeId) return
    if (mode === 'proxy' && (count === '' || Number(count) > 100000 || !reason.trim())) return
    if ((mode === 'return' || mode === 'unlock') && !reason.trim()) return
    setBusy(true)
    setError('')
    try {
      await wf.savePendingManager(hub, row.employee_id, data.date, row.snapshot,
        mode === 'proxy' ? Number(count) : undefined,
        mode === 'approve' ? undefined : reason,
        mode === 'return', mode === 'unlock')
      resetForm()
    } catch (failure) {
      setError(wfFriendly(failure))
    } finally {
      await query.reload(); await summary.reload()
      setBusy(false)
    }
  }

  async function bulkOnLeave() {
    if (!data || busy || !reviewerReady) return
    const ids = Object.keys(checkedBulk).filter(id => checkedBulk[id] && id !== reviewerEmployeeId)
    if (!ids.length) return
    setBusy(true); setError('')
    try {
      await wf.pendingMarkLeave(hub, data.date, ids, L('ছুটি / অনুপস্থিত', 'Leave / absent'))
      setCheckedBulk({})
    } catch (failure) {
      setError(wfFriendly(failure))
    } finally {
      await query.reload(); await summary.reload()
      setBusy(false)
    }
  }

  async function lockDay() {
    if (!data || busy) return
    setBusy(true); setError('')
    try {
      await wf.dayLockSet(hub, data.date, 'pending_return')
    } catch (failure) {
      setError(wfFriendly(failure))
    } finally {
      await summary.reload()
      setBusy(false)
    }
  }

  async function unlockDay() {
    if (!data || busy || !lockReason.trim()) return
    setBusy(true); setError('')
    try {
      await wf.dayLockRelease(hub, data.date, 'pending_return', lockReason)
      setLockReason('')
    } catch (failure) {
      setError(wfFriendly(failure))
    } finally {
      await summary.reload()
      setBusy(false)
    }
  }

  if (query.error) return <p role="alert">{wfFriendly(query.error)}</p>
  if (!data) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>

  const anyChecked = Object.keys(checkedBulk).some(id => checkedBulk[id] && id !== reviewerEmployeeId)
  const roles = new Map((sumRow?.roles ?? []).map(r => [r.id, r]))
  const rosterSet = sumRow?.roster_set !== false
  // HK-FINAL-01: with a duty roster in place, only roster people are listed; others show only if they already wrote today
  const rows = sumRow?.roles ? data.rows.filter(row => !rosterSet || roles.has(row.employee_id)) : data.rows

  return <div>
    {sumRow && <PendingSummary sum={sumRow} />}

    {data.can_edit && !sumRow?.locked && <div className="hub-pending-actions">
      <button type="button" disabled={busy || !reviewerReady || !anyChecked} onClick={() => void bulkOnLeave()}>
        {L('নির্বাচিতদের ছুটি/অনুপস্থিত হিসেবে ০ জমা দিন', 'Submit selected as 0 (on leave/absent)')}
      </button>
      <button type="button" className="secondary" disabled={busy || sumRow?.roster_set === false || (sumRow?.not_submitted_count ?? 1) + (sumRow?.review_pending ?? 1) + (sumRow?.returned ?? 1) > 0}
        onClick={() => void lockDay()}>{L('খাতা সম্পূর্ণ করে লক করুন', 'Complete and lock day')}</button>
    </div>}
    {sumRow?.locked && canUnlock && <form onSubmit={event => { event.preventDefault(); void unlockDay() }} className="hub-pending-unlock">
      <Field label={L('আনলকের কারণ', 'Unlock reason')}>
        <input maxLength={500} value={lockReason} onChange={e => setLockReason(e.target.value)} />
      </Field>
      <button type="submit" disabled={busy || !lockReason.trim()}>{L('খাতা আনলক করুন', 'Unlock day')}</button>
    </form>}
    {data.can_edit && Boolean(reviewer.error) && <p role="alert">
      {L('যাচাইকারীর পরিচয় লোড হয়নি।', 'Could not load the reviewer’s employee record.')}{' '}
      <button type="button" className="secondary" onClick={() => void reviewer.reloadLoud()}>{L('আবার চেষ্টা করুন', 'Retry')}</button>
    </p>}
    {error && <p role="alert">{error}</p>}

    <ul className="hub-pending-rows">
      {rows.map(row => {
        const ownRow = row.employee_id === reviewerEmployeeId
        const canEditRow = data.can_edit && !sumRow?.locked && reviewerReady && !ownRow
        const absent = row.leave_applied_on || ABSENT_STATES.has(row.attendance)
        const state = row.count === null ? 'none' : row.approved ? 'approved' : row.return_reason ? 'returned' : 'review'
        return <li key={row.employee_id} className={`hub-pending-row st-${state}${absent ? ' absent' : ''}`}>
          <strong>{row.name}</strong>
          {roles.get(row.employee_id)?.role === 'main' && <span className="hub-att-tag">{L('মূল দায়িত্ব', 'Main duty')}</span>}
          {roles.get(row.employee_id)?.role === 'backup' && <span className="hub-att-tag">{L('ব্যাকআপ', 'Backup')}</span>}
          {roles.get(row.employee_id)?.role === 'outside' && <span className="hub-att-tag">{L('দায়িত্বের বাইরে', 'Not on duty')}</span>}
          {roles.get(row.employee_id)?.on_leave && <span className="hub-att-tag">{L('অনুমোদিত ছুটি', 'Approved leave')}</span>}
          {row.attendance !== 'unknown' && <span className="hub-att-tag">{row.attendance}</span>}
          {row.leave_applied_on && <span className="hub-att-tag">{L('ছুটি আবেদন', 'Leave applied')} · {row.leave_applied_on}</span>}
          <p>{row.count === null ? L('জমা হয়নি', 'Not submitted')
            : `${n(row.count)} · ${row.approved ? L('অনুমোদিত ✓', 'Approved ✓')
                                 : row.return_reason ? L('ফেরত দেওয়া হয়েছে', 'Returned') : L('যাচাই বাকি', 'Review due')}`}</p>
          {row.proxy_reason && <p>{L('পক্ষে/ব্যাকআপ জমা', 'Proxy / backup entry')} · {row.proxy_reason}</p>}
          {row.return_reason && <p>{L('ফেরতের কারণ', 'Return reason')} · {row.return_reason}</p>}
          {ownRow && data.can_edit && <p className="muted">{L('আপনার এন্ট্রি অন্য একজন যাচাই করবেন।', 'Another reviewer will review your entry.')}</p>}
          {canEditRow && <div className="hub-pending-row-actions">
            {row.return_reason && rosterSet && roles.get(row.employee_id)?.role !== 'outside' &&
              <button type="button" className="secondary" disabled={busy}
                onClick={() => { resetForm(); setProxy(row.employee_id) }}>{L('পক্ষে নতুন করে লিখুন', 'Rewrite on behalf')}</button>}
            {row.snapshot === null && <>
              <label><input type="checkbox" disabled={busy}
                checked={!!checkedBulk[row.employee_id]}
                onChange={e => setCheckedBulk(s => ({ ...s, [row.employee_id]: e.target.checked }))} />
                {L('নির্বাচন', 'Select')}</label>
              <button type="button" className="secondary" disabled={busy}
                onClick={() => { resetForm(); setProxy(row.employee_id) }}>{L('পক্ষে এন্ট্রি দিন', 'Enter on behalf')}</button>
            </>}
            {row.snapshot && !row.approved && !row.return_reason && <>
              <button type="button" disabled={busy} onClick={() => void save(row, 'approve')}>{L('অনুমোদন', 'Approve')}</button>
              <button type="button" className="secondary" disabled={busy}
                onClick={() => { resetForm(); setReturning(row.employee_id) }}>{L('ফেরত দিন', 'Return')}</button>
            </>}
            {row.snapshot && row.approved && <button type="button" className="secondary" disabled={busy}
              onClick={() => { resetForm(); setUnlocking(row.employee_id); setReason('') }}>{L('আনলক / পুনরায় খুলুন', 'Reopen')}</button>}
          </div>}
          {canEditRow && returning === row.employee_id && row.snapshot && !row.return_reason && !row.approved &&
            <form onSubmit={event => { event.preventDefault(); void save(row, 'return') }}>
              <Field label={L('ফেরতের কারণ', 'Return reason')}>
                <input maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
              </Field>
              <button type="submit" disabled={busy || !reason.trim()}>{L('কারণসহ ফেরত দিন', 'Return with reason')}</button>
            </form>}
          {canEditRow && unlocking === row.employee_id && row.snapshot && row.approved &&
            <form onSubmit={event => { event.preventDefault(); void save(row, 'unlock') }}>
              <Field label={L('পুনরায় খোলার কারণ', 'Reopen reason')}>
                <input maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
              </Field>
              <button type="submit" disabled={busy || !reason.trim()}>{L('পুনরায় খুলুন', 'Reopen')}</button>
            </form>}
          {canEditRow && proxy === row.employee_id && (row.snapshot === null || row.return_reason) && <form onSubmit={event => { event.preventDefault(); void save(row, 'proxy') }}>
            <Field label={L('পেন্ডিং সংখ্যা', 'Pending count')}>
              <input inputMode="numeric" value={count}
                onChange={event => setCount(toLatinDigits(event.target.value).replace(/\D/g, '').slice(0, 6))} />
            </Field>
            <Field label={L('কারণ বা তথ্যের উৎস', 'Reason or source')}>
              <input maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
            </Field>
            <button type="submit" disabled={busy || count === '' || Number(count) > 100000 || !reason.trim()}>
              {L('জমা দিন', 'Submit')}
            </button>
          </form>}
        </li>
      })}
    </ul>
    <PendingHistoryPanel hub={hub} date={data.date} />
  </div>
}

const BUCKETS: { key: QueueListKey; tone: string; bn: string; en: string; value: (s: QueueSummary) => number }[] = [
  { key: 'roster', tone: '', bn: 'দায়িত্বপ্রাপ্ত', en: 'On duty', value: s => s.total_staff },
  { key: 'self', tone: 'info', bn: 'নিজে লিখেছে', en: 'Wrote own', value: s => s.self_written ?? 0 },
  { key: 'manager', tone: 'info', bn: 'ম্যানেজার লিখেছে', en: 'By manager', value: s => s.manager_written ?? 0 },
  { key: 'approved', tone: 'ok', bn: 'অনুমোদিত', en: 'Approved', value: s => s.approved },
  { key: 'review', tone: 'warn', bn: 'যাচাই বাকি', en: 'Review due', value: s => s.review_pending },
  { key: 'returned', tone: 'bad', bn: 'সংশোধন প্রয়োজন', en: 'Needs correction', value: s => s.returned },
  { key: 'missing', tone: 'bad', bn: 'রিপোর্ট বাকি', en: 'Not reported', value: s => s.not_submitted_count },
  { key: 'on_leave', tone: '', bn: 'ছুটিতে', en: 'On leave', value: s => s.on_leave ?? 0 },
]

/** Smart summary: every number opens the names behind it (HK-FINAL-01 / Phase 04). */
function PendingSummary({ sum }: { sum: QueueSummary }) {
  const { L, n } = usePrefs()
  const [open, setOpen] = useState<QueueListKey | null>(null)
  const hasLists = Boolean(sum.lists)
  const people: QueuePerson[] = open ? (open === 'missing' ? sum.lists?.missing ?? sum.not_submitted_people : sum.lists?.[open] ?? []) : []
  const pct = sum.completion ?? null
  return <div className="hub-pending-summary" role="status">
    {sum.roster_set === false && <p className="hub-returned" role="alert">
      {L('এই হাবে আজ পেন্ডিং খাতার কোনো মূল দায়িত্বপ্রাপ্ত কর্মী নেই। খালি তালিকাকে সম্পন্ন খাতা ধরা হবে না, আর দিন লক করা যাবে না।',
         'No main duty staff are set for the pending register today. An empty list is not a finished register and the day cannot be locked.')}
      {' '}<Link to="/app/hub-registers/duties">{L('দায়িত্ব ঠিক করুন', 'Set duties')}</Link>
    </p>}
    <p className="hub-progress-line">
      {L(`দায়িত্বপ্রাপ্ত ${n(sum.total_staff)} জন`, `${sum.total_staff} on duty`)}
      {(sum.backup_count ?? 0) > 0 && <> · {L(`ব্যাকআপ ${n(sum.backup_count ?? 0)}`, `${sum.backup_count} backup`)}</>}
      {sum.locked && <> · <strong className="hub-locked-badge">{L('🔒 লক', '🔒 Locked')}</strong></>}
      {pct !== null && <> · {L(`সম্পন্ন ${n(pct)}%`, `${pct}% done`)}</>}
    </p>
    {pct !== null && <div className="hub-progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
      aria-label={L('সম্পন্নের হার', 'Completion')}><span style={{ width: `${pct}%` }} /></div>}
    <dl className="hub-progress-stats hub-progress-stats-8">
      {BUCKETS.map(b => <div key={b.key} className={`${b.tone}${open === b.key ? ' active' : ''}`}>
        <dd>{hasLists || b.key === 'missing'
          ? <button type="button" className="hub-stat-btn" aria-expanded={open === b.key}
              onClick={() => setOpen(cur => cur === b.key ? null : b.key)}>{n(b.value(sum))}</button>
          : n(b.value(sum))}</dd>
        <dt>{L(b.bn, b.en)}</dt>
      </div>)}
    </dl>
    {open && <div className="hub-stat-names">
      <strong>{L(BUCKETS.find(b => b.key === open)?.bn ?? '', BUCKETS.find(b => b.key === open)?.en ?? '')}</strong>
      {people.length === 0 ? <p className="muted">{L('কেউ নেই', 'Nobody')}</p>
        : <ul>{people.map(p => <li key={p.id}>{p.name}
            {p.role === 'backup' && <span className="hub-att-tag">{L('ব্যাকআপ', 'Backup')}</span>}
            {p.count != null && <span className="muted"> · {n(p.count)}</span>}</li>)}</ul>}
    </div>}
  </div>
}

const OP_WORD: Record<string, [string, string]> = {
  approve: ['অনুমোদন', 'Approved'], return: ['ফেরত', 'Returned'], reopen: ['পুনরায় খোলা', 'Reopened'],
  change: ['পরিবর্তন', 'Changed'], remove: ['সরানো', 'Removed'], backfill: ['পুরোনো সিদ্ধান্ত', 'Earlier decision'],
  lock: ['খাতা লক', 'Day locked'], unlock: ['খাতা আনলক', 'Day unlocked'],
  backfill_lock: ['খাতা লক (পুরোনো)', 'Day locked (earlier)'], backfill_unlock: ['খাতা আনলক (পুরোনো)', 'Day unlocked (earlier)'],
}

/** Append-only history of one hub-day: entries, decisions and lock/unlock (HK-BUG-02). Loads only when opened. */
function PendingHistoryPanel({ hub, date }: { hub: string; date: string }) {
  const { L, n } = usePrefs()
  const [open, setOpen] = useState(false)
  return <details className="hub-pending-missing" onToggle={event => setOpen((event.target as HTMLDetailsElement).open)}>
    <summary>{L('আজকের ইতিহাস (জমা, অনুমোদন, সংশোধন, লক)', 'Today’s history (entries, decisions, locks)')}</summary>
    {open && <HistoryBody hub={hub} date={date} L={L} n={n} />}
  </details>
}

function HistoryBody({ hub, date, L, n }: { hub: string; date: string; L: (bn: string, en: string) => string; n: (v: number) => string }) {
  const query = useLiveLoad(() => wf.pendingHistory(hub, date), [hub, date])
  if (query.error) return <p role="alert">{wfFriendly(query.error)}</p>
  if (!query.data) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
  const time = (at: string) => new Date(at).toLocaleTimeString('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit' })
  const items = [
    ...query.data.entries.map(e => ({ at: e.at, text: `${e.employee} · ${n(e.count)} · ${e.self ? L('নিজে জমা', 'own entry') : `${L('লিখেছেন', 'by')} ${e.by}`}${e.note ? ` · ${e.note}` : ''}` })),
    ...query.data.decisions.map(d => ({ at: d.at, text: `${d.employee} · ${L(...(OP_WORD[d.op] ?? [d.op, d.op]))} · ${d.actor}${d.reason ? ` · ${d.reason}` : ''}` })),
    ...query.data.locks.map(k => ({ at: k.at, text: `${L(...(OP_WORD[k.action] ?? [k.action, k.action]))} · ${k.actor}${k.reason ? ` · ${k.reason}` : ''}` })),
  ].sort((a, b) => a.at.localeCompare(b.at))
  if (!items.length) return <p className="muted">{L('আজ এখনো কিছু হয়নি', 'Nothing yet today')}</p>
  return <ol className="hub-history">{items.map((item, i) => <li key={i}><span className="muted">{time(item.at)}</span> {item.text}</li>)}</ol>
}
