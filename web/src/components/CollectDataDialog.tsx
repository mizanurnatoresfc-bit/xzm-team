// Smart data collection: the Zonal Manager asks the zone (or some hubs, posts, or chosen people) for ONE profile box.
// Each person sees the new box in their own profile and as a popup, fills it once, and from then on every format reads it.
// People who already have the value, or for whom the box does not apply, are skipped by the server. Uses the existing Pulse (popup, reminder, notification).
import { useMemo, useState } from 'react'
import { Field, Modal, useLoad } from '../pages/accounts/ui'
import { useOrg } from '../pages/hr/common'
import { fields, UPLOAD_TYPES, TYPE_LABEL, type CField } from '../lib/extra'
import { hr, type Employee } from '../lib/hr'
import { pulse, pulseFriendly } from '../lib/pulse'
import { usePrefs } from '../lib/prefs'
import { Icon } from './Icon'

type Who = 'zone' | 'hubs' | 'posts' | 'people'
export type CollectPerson = { id: string; full_name: string; employee_code?: string | null }

export function CollectDataDialog({ zone, fieldId, field, people, onClose, onDone }: {
  zone: string; fieldId?: string; field?: CField; people?: CollectPerson[]; onClose: () => void; onDone: (message: string) => void }) {
  const { L, lang, n } = usePrefs()
  const o = useOrg()
  const boxes = useLoad(() => fields.all(), [])
  const usable = useMemo(() => (field ? [field] : (boxes.data ?? [])).filter(b => !b.archived_at && !UPLOAD_TYPES.includes(b.field_type) && !b.view_permission && !b.edit_permission
    && (!b.zone_id || b.zone_id === zone)), [boxes.data, field, zone])
  const [pick, setPick] = useState(fieldId ?? field?.id ?? '')
  const box = usable.find(b => b.id === pick)
  const [who, setWho] = useState<Who>(people?.length ? 'people' : 'zone')
  const [hubs, setHubs] = useState<string[]>([]); const [posts, setPosts] = useState<string[]>([])
  const [chosen, setChosen] = useState<CollectPerson[]>(people ?? [])
  const [q, setQ] = useState('')
  const found = useLoad(() => who === 'people' && q.trim().length >= 2 ? hr.employees({ q: q.trim(), limit: 12 }) : Promise.resolve([] as Employee[]), [q, who])
  const [required, setRequired] = useState(false); const [closes, setCloses] = useState('')
  const [title, setTitle] = useState(''); const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  const hubList = (o.data?.hubs ?? []).filter(h => !h.archived_at && h.zone_id === zone)
  const postList = (o.data?.positions ?? []).filter(p => !p.archived_at)
  const label = (b: CField) => (lang === 'bn' && b.label_bn ? b.label_bn : b.label)
  const tog = (l: string[], id: string) => (l.includes(id) ? l.filter(x => x !== id) : [...l, id])

  async function send() {
    setErr('')
    if (!box) return setErr(L('কোন তথ্য চাইবেন বেছে নিন', 'Choose the information to ask for'))
    if (who === 'hubs' && !hubs.length) return setErr(L('অন্তত একটা হাব বাছুন', 'Pick at least one hub'))
    if (who === 'posts' && !posts.length) return setErr(L('অন্তত একটা পদ বাছুন', 'Pick at least one post'))
    if (who === 'people' && !chosen.length) return setErr(L('অন্তত একজনকে বাছুন', 'Pick at least one person'))
    setBusy(true)
    try {
      const id = await pulse.collect({ zone, field: box.id, hubs: who === 'hubs' ? hubs : [], positions: who === 'posts' ? posts : [],
        employees: who === 'people' ? chosen.map(c => c.id) : [], title: title.trim() || null, body: body.trim() || null, closes: closes || null, required })
      const row = (await pulse.list(zone).catch(() => [])).find(r => r.id === id)
      onDone(L(`“${label(box)}” চাওয়া হয়েছে — ${row ? `${n(row.targets)} জনের কাছে` : 'সবার কাছে'} নোটিফিকেশন ও পপআপ গেছে (যাঁর তথ্য আগেই আছে তিনি বাদ)`,
        `Asked for “${label(box)}”${row ? ` — ${row.targets} people` : ''}. People who already have it are skipped.`))
    } catch (e) { setErr(pulseFriendly(e)) } finally { setBusy(false) }
  }

  return <Modal wide title={L('প্রোফাইলের তথ্য সংগ্রহ', 'Collect profile data')} onClose={onClose}
    actions={<><button className="secondary" onClick={onClose}>{L('বাতিল', 'Cancel')}</button><button disabled={busy || !box} onClick={() => void send()}>{busy ? L('পাঠানো হচ্ছে…', 'Sending…') : L('সংগ্রহ শুরু করুন', 'Start collecting')}</button></>}>
    <p className="muted small">{L('যাঁদের কাছে চাইবেন তাঁরা নিজের প্রোফাইলে নতুন ঘরটি দেখবেন, অ্যাপ খুললে পপআপও আসবে। একবার সেভ হলে এই তথ্য সব ফরমেটে নিজে বসবে — আবার চাইতে হবে না।',
      'Each person sees the new box in their own profile and as a popup. Once saved, every format uses it automatically.')}</p>
    <Field label={L('কোন তথ্য', 'Which information')} required>
      <select value={pick} disabled={!!field} onChange={e => { setPick(e.target.value); setErr('') }}>
        <option value="">{boxes.loading ? L('লোড হচ্ছে…', 'Loading…') : L('— বেছে নিন —', '— choose —')}</option>
        {usable.map(b => <option key={b.id} value={b.id}>{label(b)} · {L(...(TYPE_LABEL[b.field_type] ?? ['', b.field_type]))}</option>)}</select></Field>
    {!usable.length && !boxes.loading && <p className="notice small">{L('সংগ্রহ করার মতো ঘর নেই। আগে “প্রোফাইলের ঘর” পাতায় নতুন ঘর বানান। ছবি/ডকুমেন্টের ঘর এখানে চাওয়া যায় না — সেগুলো কর্মী প্রোফাইলে আপলোড করেন।',
      'No box to collect. Create one first. Photo and document boxes are uploaded in the profile, not collected here.')}</p>}

    <h3 className="rq-h3">{L('কার কাছে চাইবেন', 'Whom to ask')}</h3>
    <div className="da-seg" role="group">{([['zone', 'পুরো জোন', 'Whole zone'], ['hubs', 'কিছু হাব', 'Some hubs'], ['posts', 'কিছু পদবি', 'Some posts'], ['people', 'নির্দিষ্ট কর্মী', 'Chosen people']] as const).map(([k, b, e]) =>
      <button key={k} type="button" className={who === k ? 'sm' : 'secondary sm'} aria-pressed={who === k} onClick={() => setWho(k)}>{L(b, e)}</button>)}</div>
    {who === 'hubs' && <div className="pulse-chips">{hubList.map(h => <label key={h.id} className={`chip-toggle${hubs.includes(h.id) ? ' on' : ''}`}>
      <input type="checkbox" checked={hubs.includes(h.id)} onChange={() => setHubs(tog(hubs, h.id))} />{h.name}</label>)}</div>}
    {who === 'posts' && <div className="pulse-chips">{postList.map(p => <label key={p.id} className={`chip-toggle${posts.includes(p.id) ? ' on' : ''}`}>
      <input type="checkbox" checked={posts.includes(p.id)} onChange={() => setPosts(tog(posts, p.id))} />{o.names.pos[p.id] ?? p.name}</label>)}</div>}
    {who === 'people' && <>
      <Field label={L('কর্মী খুঁজুন', 'Find people')} hint={L('নাম, আইডি বা মোবাইল', 'Name, ID or mobile')}><input value={q} onChange={e => setQ(e.target.value)} /></Field>
      {chosen.length > 0 && <div className="focus-pick">{chosen.map(c => <button key={c.id} type="button" className="secondary sm" onClick={() => setChosen(l => l.filter(x => x.id !== c.id))}>{c.full_name} ✕</button>)}</div>}
      <ul className="duty-list">{(found.data ?? []).filter(e => !chosen.some(c => c.id === e.id)).map(e => <li key={e.id} className="duty" style={{ cursor: 'pointer' }}
        onClick={() => setChosen(l => [...l, { id: e.id, full_name: e.full_name, employee_code: e.employee_code }])}>
        <Icon name="plus" size={14} /><div style={{ flex: 1, minWidth: 0 }}><b>{e.full_name}</b> {e.employee_code && <span className="muted">#{e.employee_code}</span>}</div></li>)}</ul></>}

    <div className="hr-form" style={{ gridTemplateColumns: '1fr 1fr', marginTop: 10 }}>
      <Field label={L('শেষ দিন (ইচ্ছা হলে)', 'Last day (optional)')}><input type="date" value={closes} onChange={e => setCloses(e.target.value)} /></Field>
      <label className="da-check" style={{ alignSelf: 'end' }}><input type="checkbox" style={{ width: 'auto' }} checked={required} onChange={e => setRequired(e.target.checked)} /> {L('বাধ্যতামূলক — “পরে দেব” থাকবে না', 'Required — no “later”')}</label>
      <Field label={L('বার্তার শিরোনাম (ঐচ্ছিক)', 'Message title (optional)')} wide><input value={title} onChange={e => setTitle(e.target.value)} placeholder={box ? label(box) : ''} /></Field>
      <Field label={L('বিস্তারিত (ঐচ্ছিক)', 'Details (optional)')} wide><textarea rows={2} value={body} onChange={e => setBody(e.target.value)} /></Field>
    </div>
    {err && <p className="da-error" role="alert">{err}</p>}
  </Modal>
}
