import { useState } from 'react'
import { askReason } from '../components/ask'
import { referrals } from '../lib/extra'
import { hrFriendly, type Zone } from '../lib/hr'
import { manpowerPool, type Manpower, type PoolPerson } from '../lib/manpower'
import { Badge, Field, useLoad } from './accounts/ui'

export function ManpowerPool({ zones, employeeId, request, canEdit, onChange }: {
  zones: Zone[]
  employeeId?: string
  request?: Manpower
  canEdit: (zone: string) => boolean
  onChange: () => Promise<void>
}) {
  const [selectedZone, setSelectedZone] = useState('')
  const zone = request?.zone_id ?? (zones.find(item => item.id === selectedZone) ?? zones[0])?.id
  if (!zone) return null
  return <section className="panel">
    {!request && zones.length > 1 && <Field label="জোন"><select value={zone} onChange={event => setSelectedZone(event.target.value)}>
      {zones.map(item => <option key={item.id} value={item.id}>{item.name_bn ?? item.name}</option>)}
    </select></Field>}
    <PoolEntries key={zone} zone={zone} request={request} employeeId={employeeId} editable={canEdit(zone)} onChange={onChange} />
  </section>
}

function PoolEntries({ zone, request, employeeId, editable, onChange }: {
  zone: string
  request?: Manpower
  employeeId?: string
  editable: boolean
  onChange: () => Promise<void>
}) {
  const list = useLoad(() => manpowerPool.list(zone), [zone])
  const [adding, setAdding] = useState(false)
  const [source, setSource] = useState<'employee' | 'prospect'>('employee')
  const [code, setCode] = useState('')
  const [prospect, setProspect] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const prospects = useLoad(() => employeeId && adding && source === 'prospect' ? referrals.prospects(employeeId) : Promise.resolve([]),
    [employeeId, adding, source])
  const people = (list.data ?? []).filter(person => !request ||
    person.assigned_request_id === request.id || (person.state === 'available' &&
      (!request.position_id || !person.position_id || person.position_id === request.position_id)))

  async function run(action: () => Promise<unknown>, success: string) {
    if (busy) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await action()
      setMessage(success)
      await Promise.all([list.reload(), onChange()])
    } catch (e) { setError(hrFriendly(e)) }
    finally { setBusy(false) }
  }

  function addPerson() {
    void run(async () => {
      const employee = source === 'employee' ? await referrals.lookup(code.trim()) : null
      if (source === 'employee' && !employee) throw new Error('এই আইডিতে কোনো কর্মী পাওয়া যায়নি।')
      await manpowerPool.add(zone, employee?.id ?? null, source === 'prospect' ? prospect : null)
      setAdding(false)
      setCode('')
      setProspect('')
    }, 'লোক তালিকায় যোগ হয়েছে।')
  }

  async function change(person: PoolPerson, action: 'withdraw' | 'release') {
    const label = action === 'release' ? 'বরাদ্দ ফেরত নিন' : 'তালিকা থেকে সরান'
    const reason = (await askReason(label, { ok: label }))?.trim()
    if (!reason) return
    await run(() => manpowerPool[action](person.id, reason), action === 'release' ? 'বরাদ্দ ফেরত নেওয়া হয়েছে।' : 'লোক তালিকা থেকে সরানো হয়েছে।')
  }

  return <>
    {request && <p><strong>{request.filled.toLocaleString('bn-BD')} / {request.needed.toLocaleString('bn-BD')}</strong> জন বরাদ্দ হয়েছে</p>}
    {!request && editable && <button type="button" className="secondary" disabled={busy} onClick={() => setAdding(!adding)}>{adding ? 'বন্ধ করুন' : 'লোক যোগ করুন'}</button>}
    {adding && !request && editable && <div className="hr-form">
      <Field label="লোকের ধরন"><select value={source} onChange={event => setSource(event.target.value === 'prospect' ? 'prospect' : 'employee')}>
        <option value="employee">বিদ্যমান কর্মী</option>
        {employeeId && <option value="prospect">আমার লোক</option>}
      </select></Field>
      {source === 'employee' ? <Field label="কর্মীর আইডি"><input value={code} onChange={event => setCode(event.target.value)} /></Field> :
        <Field label="আমার লোক"><select value={prospect} disabled={prospects.loading} onChange={event => setProspect(event.target.value)}>
          <option value="">বাছুন</option>{prospects.data?.filter(person => ['available', 'contacted'].includes(person.status))
            .map(person => <option key={person.id} value={person.id}>{person.full_name}</option>)}
        </select></Field>}
      {prospects.error && source === 'prospect' ? <p className="da-error">{hrFriendly(prospects.error)}</p> : null}
      <button type="button" disabled={busy || !(source === 'employee' ? code.trim() : prospect)} onClick={addPerson}>যোগ করুন</button>
    </div>}
    {error && <p className="da-error" role="alert">{error}</p>}
    {message && <p className="da-ok" role="status">{message}</p>}
    {list.error ? <p className="da-error" role="alert">{hrFriendly(list.error)} <button type="button" className="link" onClick={() => void list.reload()}>আবার চেষ্টা করুন</button></p> :
      !list.data ? <p className="muted">লোড হচ্ছে…</p> :
      !people.length ? <p className="muted">তালিকায় দেখানোর মতো কেউ নেই।</p> :
      <ul className="duty-list">{people.map(person => <li className="duty" key={person.id}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <strong>{person.full_name}{person.employee_code ? ` · #${person.employee_code}` : ''}</strong>{' '}
          <Badge tone={person.state === 'assigned' ? 'info' : person.state === 'available' ? 'ok' : 'neutral'}>
            {{ available: 'প্রস্তুত', assigned: 'বরাদ্দ হয়েছে', withdrawn: 'সরানো হয়েছে' }[person.state]}
          </Badge>
          <div className="muted small">{[person.position_name, person.assigned_hub_name ?? person.current_hub_name, person.assigned_request_no].filter(Boolean).join(' · ')}</div>
          {editable && <div className="row-acts">
            {request?.status === 'approved' && request.filled < request.needed && person.state === 'available' &&
              <button type="button" className="sm" disabled={busy} onClick={() => void run(() => manpowerPool.assign(request.id, person.id), 'লোক বরাদ্দ হয়েছে।')}>বরাদ্দ দিন</button>}
            {request?.status === 'approved' && person.assigned_request_id === request.id &&
              <button type="button" className="secondary sm" disabled={busy} onClick={() => void change(person, 'release')}>বরাদ্দ ফেরত নিন</button>}
            {!request && person.state === 'available' &&
              <button type="button" className="secondary sm" disabled={busy} onClick={() => void change(person, 'withdraw')}>সরান</button>}
          </div>}
        </div>
      </li>)}</ul>}
  </>
}
