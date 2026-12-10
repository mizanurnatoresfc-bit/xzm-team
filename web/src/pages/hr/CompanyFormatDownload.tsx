import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AppShell } from '../../components/AppShell'
import { CompanyFormatDialog } from '../../components/CompanyFormatDialog'
import { Combo } from '../../components/inputs'
import { useEmployeeManagement } from '../../lib/employeeManagement'
import { EMP_STATUS, hr, hrFriendly, type EmployeeManagementAccess, type EmployeeStatus } from '../../lib/hr'
import { usePrefs } from '../../lib/prefs'
import { Field, useLoad } from '../accounts/ui'
import { useOrg } from './common'

const ACTIONS = [
  ['add_new', 'আইডি খোলা', 'New ID', ['applicant']],
  ['active', 'Active', 'Active', ['inactive', 'resigned', 'terminated']],
  ['inactive', 'Inactive', 'Inactive', ['active']],
  ['transfer', 'Transfer', 'Transfer', ['active']],
] as const satisfies ReadonlyArray<readonly [string, string, string, readonly EmployeeStatus[]]>
type Action = (typeof ACTIONS)[number]

export function CompanyFormatDownload() {
  const access = useEmployeeManagement()
  const { L } = usePrefs()
  return <AppShell title={L('কোম্পানি ফরম্যাট সংগ্রহ', 'Company format download')}
    actions={access.data?.can.manage_formats ? <Link className="btn-ghost" to="/app/employee/formats">{L('ফরম্যাট স্টুডিও', 'Format Studio')}</Link> : undefined}>
    {access.error ? <p role="alert">{hrFriendly(access.error)} <button type="button" onClick={() => void access.reload()}>{L('আবার চেষ্টা করুন', 'Retry')}</button></p>
      : !access.data ? <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
      : !access.data.can.company_format ? <p role="alert">{L('এই পেজ ব্যবহারের অনুমতি নেই।', 'You do not have access to this page.')}</p>
      : <DownloadPicker access={access.data} />}
  </AppShell>
}

function DownloadPicker({ access }: { access: EmployeeManagementAccess }) {
  const { L } = usePrefs()
  const org = useOrg()
  const [action, setAction] = useState<Action>(ACTIONS[0])
  const [zone, setZone] = useState('')
  const [hub, setHub] = useState('')
  const zones = [...new Set(access.scope.hubs.map(h => h.zone_id))].filter(Boolean)
  const currentZone = zone || (zones.length === 1 ? zones[0] : '')
  const hubs = access.scope.hubs.filter(h => h.zone_id === currentZone)
  const selectedHub = hubs.find(h => h.id === hub)

  return <>
    <section className="panel">
      <div className="cfd-pills" role="group" aria-label={L('কাজের ধরন', 'Action')}>
        {ACTIONS.map(item => <button key={item[0]} type="button" className={`chip-toggle${action === item ? ' on' : ''}`}
          aria-pressed={action === item} onClick={() => setAction(item)}>{L(item[1], item[2])}</button>)}
      </div>
      <div className="hr-form">
        <Field label={L('জোন', 'Zone')}><select value={currentZone} onChange={e => { setZone(e.target.value); setHub('') }}>
          <option value="">{L('জোন বেছে নিন', 'Choose a zone')}</option>
          {zones.map(id => <option key={id} value={id}>{org.names.zone[id] ?? id}</option>)}
        </select></Field>
        <Field label={L('হাব', 'Hub')}><Combo value={selectedHub?.id ?? ''} onChange={setHub}
          options={hubs.map(h => ({ value: h.id, label: h.name }))} placeholder={L('হাব বেছে নিন', 'Choose a hub')} /></Field>
      </div>
    </section>
    {selectedHub && <PeoplePicker key={`${action[0]}:${selectedHub.id}`} action={action} hub={selectedHub.id} access={access} />}
  </>
}

function PeoplePicker({ action, hub, access }: { action: Action; hub: string; access: EmployeeManagementAccess }) {
  const { L, n } = usePrefs()
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [preview, setPreview] = useState(false)
  const people = useLoad(() => hr.formatPeople(hub, action[3]), [hub, action])
  const entries = people.data ?? []
  const query = search.trim().toLowerCase()
  const shown = entries.filter(e => `${e.full_name} ${e.full_name_bn ?? ''} ${e.employee_code ?? ''} ${e.mobile ?? ''}`.toLowerCase().includes(query))
  const picked = entries.filter(e => selected.has(e.id))
  return <section className="panel">
    <Field label={L('কর্মী খুঁজুন', 'Find employees')}><input type="search" value={search} onChange={e => setSearch(e.target.value)}
      placeholder={L('নাম, আইডি বা মোবাইল', 'Name, ID or phone')} /></Field>
    {people.loading ? <p role="status">{L('কর্মী তালিকা আনা হচ্ছে…', 'Loading employees…')}</p>
      : people.error ? <p role="alert">{hrFriendly(people.error)} <button type="button" onClick={() => void people.reload()}>{L('আবার চেষ্টা করুন', 'Retry')}</button></p>
      : !shown.length ? <p className="muted">{L('এই বাছাইয়ে কোনো কর্মী পাওয়া যায়নি।', 'No employees match this selection.')}</p>
      : <ul className="duty-list">{shown.map(person => <li key={person.id}>
        <label className="duty"><input type="checkbox" style={{ width: 'auto' }} checked={selected.has(person.id)}
          onChange={event => { const checked = event.target.checked; setSelected(current => {
            const next = new Set(current)
            if (checked) next.add(person.id)
            else next.delete(person.id)
            return next
          }) }} />
          <span><b>{person.full_name}</b> {person.employee_code && <span className="muted"> · {person.employee_code}</span>}
            <span className="muted"> · {EMP_STATUS[person.status][0]}</span></span>
        </label>
      </li>)}</ul>}
    <button type="button" disabled={!picked.length || people.loading || !!people.error} onClick={() => setPreview(true)}>
      {L('Excel প্রিভিউ', 'Preview Excel')} ({n(picked.length)})
    </button>
    {preview && <CompanyFormatDialog downloadOnly people={picked} action={action[0]} access={access}
      title={L(`${action[1]} · Excel প্রিভিউ`, `${action[2]} · Excel preview`)} onClose={() => setPreview(false)} />}
  </section>
}
