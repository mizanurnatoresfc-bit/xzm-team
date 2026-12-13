import { AppShell, useMyPhoto } from '../components/AppShell'
import { MyAvatarUpload } from '../components/MyAvatar'
import { Icon } from '../components/Icon'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { useLoad, useToast } from './accounts/ui'
import { usePrefs } from '../lib/prefs'
import { dmy, hr } from '../lib/hr'
import { referrals } from '../lib/extra'
import { supabase } from '../lib/supabase'
import { ExtraFields, ProfileFieldProgress, ReferralPanel, useProfileFields } from './hr/ProfileExtras'
import { EmpBadge, useOrg } from './hr/common'
import { dutiesApi, FREQ, routesApi } from '../lib/hub'
import { Badge } from './accounts/ui'
import { useState } from 'react'
import { TextInput } from '../components/inputs'
import { rollout } from '../lib/rollout'
import { BD_MOBILE, cleanMobile, rules } from '../lib/validate'

/** The signed-in staff member's own profile: own data, extra fields, whom they brought, people in hand. */
export function MyProfile() {
  const { L } = usePrefs()
  const { toast, node } = useToast()
  const o = useOrg()
  const me = useLoad(async () => {
    const id = await referrals.myEmployeeId()
    return id ? await hr.employee(id) : null
  }, [])
  const e = me.data
  const profile = useProfileFields(e)
  const photo = useMyPhoto()
  const { session, can } = useAuth()
  const roles = useLoad(async () => {
    const { data } = await supabase.from('user_roles').select('roles(name)').eq('user_id', session?.user.id ?? '').is('revoked_at', null)
    return ((data ?? []) as unknown as Array<{ roles: { name: string } | null }>).map(r => r.roles?.name).filter(Boolean) as string[]
  }, [session?.user.id])
  const duties = useLoad(() => e ? dutiesApi.mine(e.id).catch(() => []) : Promise.resolve([]), [e?.id])
  const myRoutes = useLoad(() => e ? routesApi.mine().catch(() => []) : Promise.resolve([]), [e?.id])
  return <AppShell title={L('আমার প্রোফাইল', 'My profile')} subtitle={e ? <>{e.employee_code ? <>{L('এমপ্লয়ি আইডি', 'Employee ID')} <strong>{e.employee_code}</strong> · </> : null}<EmpBadge status={e.status} /></> : undefined}>
    {node}
    {me.loading ? <p className="muted">{L('লোড হচ্ছে…', 'Loading…')}</p>
      : !e ? <p className="notice">{L('আপনার লগইন এখনো কোনো কর্মীর প্রোফাইলের সাথে যুক্ত নয়। দায়িত্বপ্রাপ্ত ম্যানেজারকে বলুন যুক্ত করে দিতে।', 'Your login is not linked to an employee profile yet. Ask the employee administrator to link it.')}</p>
      : <>
        <Link to="/app/me/complete" className="sp-cta mpc-cta" style={{ marginBottom: 12 }}><Icon name="edit" size={20} />{L('আমার প্রোফাইল পূর্ণ করুন — নিজেই লিখুন', 'Complete my profile — fill it in yourself')}</Link>
        <div className="p-hero">
          <div className="p-band" />
          <div className="p-body">
            <div className="p-photo"><MyAvatarUpload className="p-av" onDone={toast} /></div>
            <h2>{e.full_name} <EmpBadge status={e.status} /></h2>
            <div className="p-meta">
              {e.employee_code && <span><b>#</b> {e.employee_code}</span>}
              {session?.user.email && <span><Icon name="note" size={15} /> {session.user.email}</span>}
              {e.mobile && <span><Icon name="cc" size={15} /> {e.mobile}</span>}
              {e.position_id && <span><Icon name="org" size={15} /> {o.names.pos[e.position_id]}</span>}
              {e.hub_id && <span><Icon name="hub" size={15} /> {o.names.hub[e.hub_id]}</span>}
            </div>
            {!!roles.data?.length && <div className="p-roles">{roles.data.map(r => <span key={r} className="p-role">{r}</span>)}</div>}
            {can('hr.employee.edit') ? <Link to={`/app/employee/profile/${e.id}`} className="p-edit"><Icon name="edit" size={18} />{L('প্রোফাইল এডিট', 'Edit Profile')}</Link>
              : <p className="muted small">{L('কোনো তথ্য ভুল থাকলে দায়িত্বপ্রাপ্ত ম্যানেজারকে জানান।', 'Tell your manager if anything is wrong.')}</p>}
          </div>
        </div>
        {/* a hint, not a fault: amber like the same line on Home, and tapping it opens the camera / gallery chooser */}
        {photo === null && <button type="button" className="alert-card warn go" onClick={() => document.querySelector<HTMLInputElement>('.p-photo .my-av-cam input')?.click()}>
          <span className="ai"><Icon name="camera" size={20} /></span><span>{L('প্রোফাইলের ছবি নেই — এখানে চাপ দিয়ে নিজেই ছবি দিন', 'No profile photo — tap here to add it yourself')}</span></button>}
        <section className="panel">
          <h2>{L('আমার তথ্য', 'My details')}</h2>
          <dl className="hr-kv">
            <dt>{L('নাম', 'Name')}</dt><dd>{e.full_name}{e.full_name_bn ? ` (${e.full_name_bn})` : ''}</dd>
            <dt>{L('মোবাইল', 'Mobile')}</dt><dd><MyMobile current={e.mobile} onSaved={v => { toast(L(`মোবাইল নম্বর সেভ হয়েছে — এখন ${v} দিয়েও লগইন করা যাবে`, `Mobile saved — you can now sign in with ${v} too`)); void me.reload() }} /></dd>
            <dt>{L('হাব', 'Hub')}</dt><dd>{e.hub_id ? o.names.hub[e.hub_id] ?? '—' : '—'}</dd>
            <dt>{L('পদবি', 'Position')}</dt><dd>{e.position_id ? o.names.pos[e.position_id] ?? '—' : '—'}</dd>
            <dt>{L('যোগদান', 'Joined')}</dt><dd>{dmy(e.joining_date)}</dd>
          </dl>
          <p className="muted small">{L('কোনো তথ্য ভুল থাকলে দায়িত্বপ্রাপ্ত ম্যানেজারকে জানান।', 'Tell your manager if anything is wrong.')}</p>
        </section>
        <section className="panel">
          <h2>{L('আমার দায়িত্ব', 'My duties')}</h2>
          {duties.data?.length ? <ul className="duty-list">{duties.data.map(d => <li key={d.id} className="duty"><div style={{ flex: 1 }}><b>{d.title}</b>{' '}
            <Badge tone="info">{L(FREQ[d.frequency]?.[0] ?? d.frequency, FREQ[d.frequency]?.[1] ?? d.frequency)}</Badge>
            {d.details && <div className="muted small pre-wrap">{d.details}</div>}</div></li>)}</ul>
            : <p className="muted">{L('এখনো কোনো দায়িত্ব লেখা হয়নি।', 'No duties written yet.')}</p>}
          {myRoutes.data && myRoutes.data.length > 0 && <><h3>{L('আমার রুট', 'My routes')}</h3>
            {myRoutes.data.map(r => <div key={r.route_id} style={{ marginBottom: 8 }}><b>{r.hub_routes?.code} · {r.hub_routes?.name}</b>
              <div className="chips">{(r.hub_routes?.areas ?? []).map(a => <span key={a} className="chip">{a}</span>)}</div></div>)}</>}
        </section>
        <ProfileFieldProgress profile={profile} />
        <ExtraFields key={e.id} employee={e.id} profile={profile} self onSaved={m => toast(m)} />
        <ReferralPanel employee={e.id} zoneId={e.zone_id} self onSaved={m => toast(m)} />
      </>}
  </AppShell>
}

/** The person's own mobile number: shown, and changed here by themselves. The number also works as their login. */
function MyMobile({ current, onSaved }: { current: string | null; onSaved: (v: string) => void }) {
  const { L } = usePrefs()
  const [edit, setEdit] = useState(!current)
  const [v, setV] = useState(current ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function save() {
    setErr('')
    if (!BD_MOBILE.test(cleanMobile(v))) return setErr(L('সঠিক মোবাইল নম্বর দিন — ১১ সংখ্যা', 'Enter a valid 11-digit mobile number'))
    setBusy(true)
    try { const saved = await rollout.setMyMobile(v); setEdit(false); onSaved(saved) } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  if (!edit) return <span id="mobile">{current} <button type="button" className="link small" onClick={() => { setV(current ?? ''); setEdit(true) }}>{L('বদলান', 'Change')}</button></span>
  return <span id="mobile" className="my-mobile">
    <TextInput kind="phone" value={v} onChange={setV} rules={[rules.mobile()]} placeholder="01XXXXXXXXX" label={L('মোবাইল নম্বর', 'Mobile number')} />
    <span className="row-acts"><button type="button" className="sm" disabled={busy || !v.trim()} onClick={() => void save()}>{L('সেভ করুন', 'Save')}</button>
      {current && <button type="button" className="secondary sm" onClick={() => { setEdit(false); setErr('') }}>{L('বাতিল', 'Cancel')}</button>}</span>
    <small className="muted">{L('নম্বর দিলে এমপ্লয়ি আইডির পাশাপাশি এই নম্বর দিয়েও লগইন করা যাবে।', 'Once saved you can sign in with this number as well as your Employee ID.')}</small>
    {err && <small className="field-err" role="alert">{err}</small>}
  </span>
}
