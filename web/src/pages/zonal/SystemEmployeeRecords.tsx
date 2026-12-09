import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AppShell } from '../../components/AppShell'
import { DataTable } from '../../components/DataTable'
import { Icon } from '../../components/Icon'
import { Combo } from '../../components/inputs'
import { EMP_STATUS, dmy, todayDhaka, type EmployeeStatus } from '../../lib/hr'
import { lifeFriendly, lifecycle, type SystemFile, type SystemFileAction } from '../../lib/lifecycle'
import { usePrefs } from '../../lib/prefs'
import { download, xlsxBlob } from '../../lib/xlsx'
import { Field, useLoad } from '../accounts/ui'
import { useOrg } from '../hr/common'

const ACTION: Record<SystemFileAction, [string, string]> = {
  add_new: ['আইডি খোলা', 'New ID'],
  active: ['Active', 'Active'],
  inactive: ['Inactive', 'Inactive'],
  transfer: ['Transfer', 'Transfer'],
}
const status = (value: EmployeeStatus | null) => value ? EMP_STATUS[value]?.[0] ?? value : ''
const completedDay = (r: SystemFile) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date(r.completed_at))

function downloadSystemFile(r: SystemFile) {
  const columns = ['Action', 'Employee ID', 'Employee Name', 'From Hub', 'To Hub', 'From Status', 'To Status', 'Effective Date', 'Reason', 'Completed By', 'Completed At (UTC)']
  const values = [ACTION[r.action][1], r.employee_code ?? '', r.employee_name, r.from_hub ?? '', r.to_hub ?? '',
    r.from_status ?? '', r.to_status ?? '', r.effective_date, r.reason ?? '', r.completed_by ?? '', new Date(r.completed_at).toISOString()]
  download(xlsxBlob('XZM TEAM · System Employee Record', r.id, columns, [values]), `System-${r.action}-${completedDay(r)}-${r.id}.xlsx`)
}

export function SystemEmployeeRecords() {
  const { L } = usePrefs()
  const o = useOrg()
  const today = todayDhaka()
  const [range, setRange] = useState({ zone: '', hub: '', from: today.slice(0, 8) + '01', to: today })
  const [action, setAction] = useState<SystemFileAction | ''>('')
  const valid = !!range.from && !!range.to && range.from <= range.to
  const list = useLoad(() => valid ? lifecycle.systemFiles(range) : Promise.resolve([]), [range.zone, range.hub, range.from, range.to])
  const hubs = (o.data?.hubs ?? []).filter(h => !range.zone || h.zone_id === range.zone)
  const rows = valid && !list.loading && !list.error ? (list.data ?? []).filter(r => !action || r.action === action) : []

  return <AppShell title={L('সম্পন্ন কাজের রেকর্ড', 'Completed employee work')}
    actions={<><Link className="btn-ghost" to="/app/zonal/requests">{L('অনুরোধ ইনবক্স', 'Request inbox')}</Link>
      <Link className="btn-ghost" to="/app/employee/records?view=archive">{L('সংরক্ষিত অনুমোদনের ফাইল', 'Archived approval files')}</Link></>}>
    <section className="da-filters panel">
      {(o.data?.zones.length ?? 0) > 1 && <Field label={L('জোন', 'Zone')}><select value={range.zone}
        onChange={e => setRange({ ...range, zone: e.target.value, hub: '' })}>
        <option value="">{L('সব জোন', 'All zones')}</option>{o.data?.zones.map(z => <option key={z.id} value={z.id}>{z.name}</option>)}
      </select></Field>}
      <Field label={L('হাব', 'Hub')}><Combo value={range.hub} onChange={hub => setRange({ ...range, hub })}
        options={hubs.map(h => ({ value: h.id, label: h.name }))} placeholder={L('সব হাব', 'All hubs')} /></Field>
      <Field label={L('কাজের ধরন', 'Action')}><select value={action} onChange={e => setAction(e.target.value as typeof action)}>
        <option value="">{L('সব কাজ', 'All actions')}</option>
        {(Object.keys(ACTION) as SystemFileAction[]).map(key => <option key={key} value={key}>{L(...ACTION[key])}</option>)}
      </select></Field>
      <Field label={L('সম্পন্নের তারিখ থেকে', 'Completed from')}><input type="date" value={range.from} max={range.to} onChange={e => setRange({ ...range, from: e.target.value })} /></Field>
      <Field label={L('সম্পন্নের তারিখ পর্যন্ত', 'Completed to')}><input type="date" value={range.to} min={range.from} max={today} onChange={e => setRange({ ...range, to: e.target.value })} /></Field>
    </section>
    {!valid && <p role="alert">{L('তারিখের সীমা ঠিক করুন।', 'Choose a valid date range.')}</p>}
    {list.error ? <p role="alert">{lifeFriendly(list.error)} <button type="button" onClick={() => void list.reload()}>{L('আবার চেষ্টা করুন', 'Retry')}</button></p> : null}
    <section className="panel">
      <DataTable<SystemFile> title={L('সম্পন্ন কাজ', 'Completed actions')} file="System-Employee-Records" rows={rows} rowKey={r => r.id}
        empty={<p className="muted">{list.loading ? L('রেকর্ড আনা হচ্ছে…', 'Loading records…') : L('এই বাছাইয়ে কোনো রেকর্ড নেই।', 'No records match this selection.')}</p>}
        cols={[
          { key: 'name', label: L('কর্মী', 'Employee'), primary: true, value: r => r.employee_name },
          { key: 'id', label: L('আইডি', 'ID'), value: r => r.employee_code ?? '' },
          { key: 'action', label: L('কাজ', 'Action'), value: r => L(...ACTION[r.action]) },
          { key: 'hub', label: L('হাব', 'Hub'), value: r => [r.from_hub, r.to_hub].filter(Boolean).join(' → ') },
          { key: 'change', label: L('অবস্থা', 'Status'), value: r => [status(r.from_status), status(r.to_status)].filter(Boolean).join(' → ') },
          { key: 'effective', label: L('কার্যকর তারিখ', 'Effective date'), value: r => dmy(r.effective_date) },
          { key: 'completed', label: L('সম্পন্নের তারিখ', 'Completed date'), value: r => dmy(completedDay(r)) },
          { key: 'reason', label: L('কারণ', 'Reason'), value: r => r.reason ?? '' },
          { key: 'actor', label: L('যিনি করেছেন', 'Completed by'), value: r => r.completed_by ?? '' },
          { key: 'file', label: L('ফাইল', 'File'), noExport: true, render: r => <button type="button" className="sm" onClick={() => downloadSystemFile(r)}>
            <Icon name="xls" size={14} />{L('সিস্টেম Excel', 'System Excel')}</button> },
        ]} />
    </section>
  </AppShell>
}
