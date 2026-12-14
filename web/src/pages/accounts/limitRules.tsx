// খরচের সীমা — who may write how much on a sheet without an approver. Above the limit the expense waits (approval_status
// 'pending') and the approvers of the zone (da.sheet.approve) decide it in the approval centre. The most exact rule wins:
// position + hub, then hub, then position + zone, then zone, then the whole company. No rule = no limit (as before).
// Saving goes through da_approval_rule_save (da.settings.configure for the rule's scope); the database checks it again.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { da, num, type ApprovalRule } from '../../lib/dailyAccounts'
import { org } from '../../lib/hr'
import { supabase } from '../../lib/supabase'
import { Badge, ErrorNote, Field, useLoad } from './ui'

type Draft = { id?: string; scope: 'all' | 'zone' | 'hub'; zone: string; hub: string; position: string; limit: string; note: string; active: boolean }
const blank: Draft = { scope: 'hub', zone: '', hub: '', position: '', limit: '', note: '', active: true }

export function LimitRulesCard({ onSaved }: { onSaved: (msg: string) => void }) {
  const rules = useLoad(async () => {
    const r = await supabase.from('da_approval_rules').select('id, zone_id, hub_id, user_id, position_id, self_limit, note, status, updated_at')
      .order('status').order('updated_at', { ascending: false }).limit(200)
    if (r.error) throw r.error
    return (r.data ?? []) as ApprovalRule[]
  }, [])
  const hubs = useLoad(() => org.hubs().catch(() => []), [])
  const zones = useLoad(() => org.zones().catch(() => []), [])
  const positions = useLoad(() => org.positions().catch(() => []), [])
  const [d, setD] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const name = (list: Array<{ id: string; name: string }> | null | undefined, id: string | null) => (id ? list?.find(x => x.id === id)?.name ?? '—' : null)
  const scopeOf = (r: ApprovalRule) => name(hubs.data, r.hub_id) ? `হাব: ${name(hubs.data, r.hub_id)}` : r.zone_id ? `জোন: ${name(zones.data, r.zone_id)}` : 'সব হাব'

  async function save() {
    if (!d) return
    setBusy(true); setErr(null)
    try {
      await da.approvalRuleSave({ id: d.id ?? null, limit: Number(d.limit), position: d.position || null,
        zone: d.scope === 'zone' ? d.zone || null : null, hub: d.scope === 'hub' ? d.hub || null : null,
        note: d.note || null, status: d.active ? 'active' : 'inactive' })
      setD(null); await rules.reload(); onSaved('খরচের সীমা সংরক্ষিত')
    } catch (e) { setErr(e) } finally { setBusy(false) }
  }
  const ready = d && d.limit !== '' && Number(d.limit) >= 0 && (d.scope === 'all' || (d.scope === 'zone' ? d.zone : d.hub))
  const list = rules.data ?? []

  return <section className="panel" data-card="limits">
    <div className="da-bar"><h2>খরচের সীমা (এর বেশি হলে অনুমোদন লাগবে)</h2>
      <button type="button" onClick={() => { setErr(null); setD({ ...blank }) }}>＋ সীমা</button></div>
    <p className="muted small">সীমার বেশি খরচ খাতায় লেখা হলে সেটি <b>অপেক্ষায়</b> থাকে; জোনের অনুমোদনকারী (হিসাব যাচাইয়ের অনুমতি — da.sheet.approve)
      <Link to="/app/approvals"> অনুমোদন কেন্দ্রে</Link> অনুমোদন বা কারণসহ ফেরত দেন। কোনো সীমা না থাকলে আগের মতো সব খরচ সরাসরি ওঠে।</p>
    <ErrorNote error={rules.error} />
    <div className="da-table-wrap"><table className="da-table">
      <thead><tr><th>কোথায়</th><th>পদবি</th><th className="r">সীমা</th><th>অবস্থা</th><th>নোট</th><th className="no-print" /></tr></thead>
      <tbody>{list.map(r => <tr key={r.id}>
        <td data-l="কোথায়">{scopeOf(r)}</td>
        <td data-l="পদবি">{r.user_id ? 'একজন ব্যক্তি' : name(positions.data, r.position_id) ?? 'সবাই'}</td>
        <td data-l="সীমা" className="r">৳ {num(r.self_limit)}</td>
        <td data-l="অবস্থা"><Badge tone={r.status === 'active' ? 'ok' : 'neutral'}>{r.status === 'active' ? 'চালু' : 'বন্ধ'}</Badge></td>
        <td data-l="নোট">{r.note ?? ''}</td>
        <td className="no-print">{!r.user_id && <button type="button" className="secondary sm" onClick={() => { setErr(null); setD({ id: r.id,
          scope: r.hub_id ? 'hub' : r.zone_id ? 'zone' : 'all', zone: r.zone_id ?? '', hub: r.hub_id ?? '', position: r.position_id ?? '',
          limit: String(r.self_limit), note: r.note ?? '', active: r.status === 'active' }) }}>এডিট</button>}</td>
      </tr>)}
        {!rules.loading && list.length === 0 && <tr><td colSpan={6} className="muted">কোনো সীমা নেই — সব খরচ অনুমোদন ছাড়াই ওঠে।</td></tr>}</tbody>
    </table></div>

    {d && <div className="da-grid3" style={{ marginTop: 12 }}>
      <Field label="কোথায়"><select value={d.scope} onChange={e => setD({ ...d, scope: e.target.value as Draft['scope'] })}>
        <option value="hub">একটি হাব</option><option value="zone">একটি জোন</option><option value="all">সব হাব</option></select></Field>
      {d.scope === 'hub' && <Field label="হাব *"><select value={d.hub} onChange={e => setD({ ...d, hub: e.target.value })}>
        <option value="">— বেছে নিন —</option>{(hubs.data ?? []).map(h => <option key={h.id} value={h.id}>{h.name}</option>)}</select></Field>}
      {d.scope === 'zone' && <Field label="জোন *"><select value={d.zone} onChange={e => setD({ ...d, zone: e.target.value })}>
        <option value="">— বেছে নিন —</option>{(zones.data ?? []).map(z => <option key={z.id} value={z.id}>{z.name}</option>)}</select></Field>}
      <Field label="পদবি (খালি = সবাই)"><select value={d.position} onChange={e => setD({ ...d, position: e.target.value })}>
        <option value="">সবাই</option>{(positions.data ?? []).map(p => <option key={p.id} value={p.id}>{p.name_bn ?? p.name}</option>)}</select></Field>
      <Field label="সীমা (টাকা) *"><input type="number" min={0} inputMode="numeric" value={d.limit} onChange={e => setD({ ...d, limit: e.target.value })} /></Field>
      <Field label="নোট"><input value={d.note} onChange={e => setD({ ...d, note: e.target.value })} /></Field>
      <Field label="অবস্থা"><label className="row"><input type="checkbox" checked={d.active} onChange={e => setD({ ...d, active: e.target.checked })} /> চালু</label></Field>
      <div className="row" style={{ gridColumn: '1 / -1' }}>
        <button type="button" className="secondary" onClick={() => setD(null)}>বাতিল</button>
        <button type="button" disabled={busy || !ready} onClick={() => void save()}>{busy ? 'সংরক্ষণ হচ্ছে…' : 'সংরক্ষণ'}</button>
      </div>
      <div style={{ gridColumn: '1 / -1' }}><ErrorNote error={err} /></div>
    </div>}
  </section>
}
