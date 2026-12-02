import { useMemo, useState, type FormEvent } from 'react'
import { AppShell } from '../../components/AppShell'
import { Icon } from '../../components/Icon'
import { useAuth } from '../../auth/AuthProvider'
import { usePrefs } from '../../lib/prefs'
import { sorting } from '../../lib/sorting'
import { resolveWorkHub, useWorkHub } from '../../lib/workHub'
import { useLiveLoad, wf, wfFriendly, type DutyRow, type RegisterKind } from '../../lib/workforce'
import { Field } from '../accounts/ui'
import { useHubList } from '../workforce/shared'
import './hub-registers.css'

/** খাতাভিত্তিক কর্মীর দায়িত্ব নির্ধারণ — hub manager assigns primary + backup staff per খাতা.
 *  The RPC gates on ops.staff_daily.edit for the hub's zone, so only hub manager, zonal reviewer and super admin can edit.
 *  Each section is color-coded by খাতা, shows a count chip, and offers a live-search staff dropdown (no UUID typing). */
const KINDS: ReadonlyArray<[RegisterKind, string, string]> = [
  ['delivery_cash', 'ডেলিভারি ও টাকা খাতা', 'Delivery & cash register'],
  ['pickup_return', 'পিকআপ ও মার্চেন্ট ফেরত খাতা', 'Pickup & merchant return'],
  ['pending_return', 'পেন্ডিং ও রিটার্ন খাতা', 'Pending & return register'],
  ['attendance', 'হাজিরা খাতা', 'Attendance register'],
  ['hub_expense', 'হাবের খরচের খাতা', 'Hub expense register'],
]

type HubStaff = { id: string; employee_code: string | number | null; full_name: string; position_id?: string | null }

export function RegisterDuties() {
  const { L } = usePrefs()
  const { session } = useAuth()
  const hubs = useHubList()
  const saved = useWorkHub(session?.user.id ?? '')
  const [selected, setSelected] = useState('')
  const list = hubs.data?.hubs ?? []
  // starts on the working hub chosen in the header; the person may still pick another hub here
  const hub = list.find(h => h.id === selected)?.id ?? resolveWorkHub(list, saved, null)?.id ?? ''
  const duties = useLiveLoad(() => hub ? wf.dutyList(hub) : Promise.resolve([] as DutyRow[]), [hub])
  const staff = useLiveLoad<HubStaff[]>(() => hub ? sorting.employeesByHub(hub) as Promise<HubStaff[]> : Promise.resolve([]), [hub])
  const rows = duties.data ?? []
  const byKind: Record<RegisterKind, DutyRow[]> = {
    delivery_cash: [], pickup_return: [], pending_return: [], attendance: [], hub_expense: [],
  }
  for (const r of rows) byKind[r.kind]?.push(r)
  return <AppShell title={L('খাতার দায়িত্ব', 'Register duties')}>
    {list.length > 0 && <Field label={L('হাব', 'Hub')}>
      <select value={hub} onChange={e => setSelected(e.target.value)}>
        {list.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
      </select>
    </Field>}
    {hub && KINDS.map(([kind, bn, en]) => <DutySection key={kind} hub={hub} kind={kind}
      title={L(bn, en)} rows={byKind[kind]} staff={staff.data ?? []} staffLoading={!staff.data && !staff.error}
      staffError={staff.error ? wfFriendly(staff.error) : ''}
      onChange={() => void duties.reload()} />)}
    {Boolean(duties.error) && <p role="alert">{wfFriendly(duties.error)}</p>}
  </AppShell>
}

function DutySection({ hub, kind, title, rows, staff, staffLoading, staffError, onChange }: {
  hub: string; kind: RegisterKind; title: string; rows: DutyRow[]
  staff: HubStaff[]; staffLoading: boolean; staffError: string; onChange: () => void
}) {
  const { L } = usePrefs()
  const [employee, setEmployee] = useState('')
  const [isBackup, setIsBackup] = useState(false)
  const [note, setNote] = useState('')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [adding, setAdding] = useState(false)
  const primary = rows.filter(r => !r.is_backup)
  const backup = rows.filter(r => r.is_backup)
  // Someone already on this খাতা at the SAME role (primary / backup) is dropped from the dropdown.
  const taken = useMemo(() => new Set(rows.filter(r => r.is_backup === isBackup).map(r => r.employee_id)), [rows, isBackup])
  const q = search.trim().toLowerCase()
  const options = useMemo(() => staff
    .filter(s => !taken.has(s.id))
    .filter(s => !q || s.full_name.toLowerCase().includes(q) || String(s.employee_code ?? '').toLowerCase().includes(q))
  , [staff, taken, q])
  // A pick that the search or the primary/backup toggle has since hidden from the dropdown must not be submitted.
  const chosen = options.some(s => s.id === employee) ? employee : ''

  async function add(event: FormEvent) {
    event.preventDefault()
    if (!chosen || busy) return
    setBusy(true); setErr('')
    try {
      await wf.dutyAssign(hub, kind, chosen, isBackup, note.trim() || undefined)
      setEmployee(''); setNote(''); setIsBackup(false); setSearch(''); setAdding(false)
      onChange()
    } catch (e) { setErr(wfFriendly(e)) }
    finally { setBusy(false) }
  }

  async function retire(id: string) {
    setBusy(true); setErr('')
    try { await wf.dutyRetire(id); onChange() }
    catch (e) { setErr(wfFriendly(e)) }
    finally { setBusy(false) }
  }

  return <section className={`panel hub-duty-section k-${kind}`}>
    <h3>{title}
      <span className="hub-duty-count" aria-label={L('দায়িত্বপ্রাপ্ত সংখ্যা', 'Duty count')}>
        {primary.length}{backup.length > 0 ? `+${backup.length}` : ''}
      </span>
    </h3>
    {kind === 'pending_return' && <>
      {/* HK-FINAL-01/02: this list decides who owes a count, when the day can be locked and the month report */}
      <p className="muted small hub-duty-rule">{L(
        'শুধু মূল দায়িত্বের কর্মীদের গণনা দিয়ে দিন সম্পন্ন, লক ও মাসিক হিসাব হয় (অনুমোদিত ছুটি বাদ)। ব্যাকআপ শুধু মূল দায়িত্বের কারো হয়ে লিখতে পারেন। কাউকে আপনা-আপনি যোগ করা হয় না।',
        'Only the primary duty people owe a count: they decide when the day is complete, can be locked, and the month report (approved leave excused). A backup can write only for a primary person. Nobody is added automatically.')}</p>
      {primary.length === 0 && <p role="status" className="hub-duty-empty-warn">{L(
        'মূল দায়িত্বে কেউ নেই — এই হাবের পেন্ডিং খাতা কখনো সম্পন্ন বা লক হবে না।',
        'No primary duty person — this hub’s pending register can never be complete or locked.')}</p>}
    </>}
    <div className="hub-duty-list">
      <DutyPeople title={L('মূল দায়িত্ব', 'Primary duty')} empty={L('কেউ নির্ধারিত নেই', 'No one assigned')} rows={primary} busy={busy} onRetire={retire} />
      <DutyPeople title={L('ব্যাকআপ', 'Backup')} empty={L('ব্যাকআপ কেউ নেই', 'No backup')} rows={backup} busy={busy} onRetire={retire} />
    </div>
    <details className="hub-duty-addbox" open={adding} onToggle={event => setAdding(event.currentTarget.open)}>
      <summary><Icon name="plus" size={16} />{L('কর্মী যোগ করুন', 'Add a person')}</summary>
      <form onSubmit={add} className="hub-duty-add">
        {staff.length > 8 && <div className="hub-duty-search">
          <input type="search" value={search} onChange={e => setSearch(e.target.value)}
            placeholder={L('নাম বা কোড দিয়ে খুঁজুন', 'Search by name or code')} aria-label={L('কর্মী খুঁজুন', 'Search staff')} />
        </div>}
        <Field label={L('কর্মী', 'Staff')}>
          {staffLoading
            ? <p className="muted">{L('তালিকা আসছে…', 'Loading…')}</p>
            : staffError
              ? <p role="alert">{staffError}</p>
              : options.length === 0
                ? <p className="muted">{q
                    ? L('এই খোঁজায় কেউ মেলেনি', 'No match for this search')
                    : L('যোগ করার মতো আর কেউ বাকি নেই', 'No one left to add')}</p>
                : <select value={chosen} onChange={e => setEmployee(e.target.value)} required>
                    <option value="">{L('— বাছুন —', '— choose —')}</option>
                    {options.map(s => <option key={s.id} value={s.id}>
                      {s.full_name}{s.employee_code ? ` · ${s.employee_code}` : ''}
                    </option>)}
                  </select>}
        </Field>
        <Field label={L('নোট (ঐচ্ছিক)', 'Note (optional)')}>
          <input maxLength={200} value={note} onChange={e => setNote(e.target.value)} />
        </Field>
        <label className="hub-duty-backup"><input type="checkbox" checked={isBackup}
          onChange={e => setIsBackup(e.target.checked)} /> {L('ব্যাকআপ হিসেবে', 'As backup')}</label>
        <button type="submit" className="hub-duty-submit" disabled={busy || !chosen}>{L('যোগ করুন', 'Add')}</button>
      </form>
    </details>
    {err && <p role="alert">{err}</p>}
  </section>
}

function DutyPeople({ title, empty, rows, busy, onRetire }: {
  title: string; empty: string; rows: DutyRow[]; busy: boolean; onRetire: (id: string) => void
}) {
  const { L } = usePrefs()
  return <div>
    <h4>{title}</h4>
    {rows.length === 0 ? <p className="muted">{empty}</p>
      : <ul>{rows.map(r => <li key={r.id}>
          <span>{r.name}{r.note && <> · <em>{r.note}</em></>}</span>
          <button type="button" className="secondary" disabled={busy}
            aria-label={`${L('সরান', 'Remove')} — ${r.name}`}
            onClick={() => { if (window.confirm(L(`${r.name} — দায়িত্ব থেকে সরাবেন?`, `Remove ${r.name} from this duty?`))) onRetire(r.id) }}>{L('সরান', 'Remove')}</button>
        </li>)}</ul>}
  </div>
}
