// Format Studio editor (Zonal Manager, mobile first). Nothing about a company layout is in the code:
//  1. give the company's sample Excel → the file is read (title, grouped headings, column order, widths),
//  2. every heading is matched with the ONE employee profile (profile_field_match): found → pointed at it; not found → "not in the profile",
//     and the Zonal Manager picks: create a new profile box (then collect it from staff), type it while making the file, or leave it blank,
//  3. preview, set what it is for (Add New / Active / Inactive / Transfer / Employee list / other) and whether it is the default, save → a new version.
// An older version can be made live again. When the company changes its sheet, give the new file: columns that stayed keep their source.
import { useMemo, useRef, useState } from 'react'
import { Badge, Field, Modal, useLoad } from '../accounts/ui'
import { Icon } from '../../components/Icon'
import { ACTIONS, INPUT_KEY_LABEL, companySheets, guessInput, joinSrc, learnLayout, mergeLearnt, sheetFriendly, srcGroups, srcLabel, srcParts,
  type CompanySheet, type InputType, type SheetAction, type SheetCol, type SrcCtx } from '../../lib/companySheet'
import { fields, makeCode, extraFriendly, type CField } from '../../lib/extra'
import { readWorkbook, type BookSheet } from '../../lib/sheetRead'
import { dmy } from '../../lib/hr'
import { useEmployeeManagement } from '../../lib/employeeManagement'
import { useOrg } from './common'
import '../../components/company-format.css'

type ECol = SheetCol & { sample?: string; state?: 'kept' | 'new' | 'unsure' | 'matched'; matched?: string; newBox?: boolean }
const INPUT_TYPES: Array<[InputType, string]> = [['text', 'লেখা'], ['number', 'সংখ্যা'], ['date', 'তারিখ'], ['dropdown', 'তালিকা থেকে একটি']]
const slug = (s: string) => (s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'field').slice(0, 24)
const guessType = (sample: string): string => (/^\d{4}-\d{2}-\d{2}$|^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(sample) ? 'date' : /^\d+(\.\d+)?$/.test(sample) && sample.length < 9 ? 'number' : 'text')

export function FormatEditor({ sheet, custom, taken, onClose, onDone }: { sheet: CompanySheet | null; custom: CField[]; taken: string[]
  onClose: () => void; onDone: (message: string) => Promise<void> }) {
  const access = useEmployeeManagement().data
  const o = useOrg()
  const zones = (o.data?.zones ?? []).filter(z => access?.scope.global || !access?.scope.zone_ids || access.scope.zone_ids.includes(z.id))
  const global = access?.scope.global === true
  const [name, setName] = useState(sheet?.name ?? ''); const [nameBn, setNameBn] = useState(sheet?.name_bn ?? '')
  const [action, setAction] = useState<SheetAction>(sheet?.action ?? 'employee_list')
  const [isDefault, setIsDefault] = useState(sheet?.is_default ?? false)
  const [zone, setZone] = useState<string>(sheet ? sheet.zone_id ?? '' : global ? '' : zones[0]?.id ?? '')
  // a zonal manager's format always belongs to the zone (the lists above may still be loading when the form opens)
  const zoneVal = global ? zone : (zone || zones[0]?.id || '')
  const [title, setTitle] = useState(sheet?.title ?? ''); const [titleAt, setTitleAt] = useState<[number, number] | null>(sheet?.title_at ?? null)
  const [cols, setCols] = useState<ECol[]>(sheet?.columns ?? [])
  const [fileName, setFileName] = useState(sheet?.file_name ?? '')
  const [book, setBook] = useState<BookSheet[] | null>(null); const [tab, setTab] = useState(0)
  const [dropped, setDropped] = useState<SheetCol[]>([])
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [reading, setReading] = useState(false)
  const [showVers, setShowVers] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const vers = useLoad(() => (sheet && showVers ? companySheets.versions(sheet.id) : Promise.resolve([])), [sheet?.id, showVers])

  const source = sheet?.source ?? 'staff'
  const ctx: SrcCtx = useMemo(() => ({ source: 'staff', fields: [], custom }), [custom])
  const groups = useMemo(() => srcGroups(ctx).filter(g => g.label !== 'ফর্মে নেই?'), [ctx])
  const known = useMemo(() => new Set(groups.flatMap(g => g.items.map(i => i[0]))), [groups])

  /** Reads the sample and matches every unknown heading with the profile. */
  async function apply(sh: BookSheet, keepFrom: SheetCol[]) {
    const learnt = learnLayout(sh)
    const m = mergeLearnt(learnt, keepFrom, ctx)
    setTitle(learnt.title); setTitleAt(learnt.title_at); setDropped(m.dropped)
    const out: ECol[] = m.cols.map(c => ({ ...c }))
    setCols(out)
    // headings the layout guess could not place: ask the profile (standard fields and dynamic boxes, bn/en, no duplicates)
    out.forEach((c, i) => { if (c.state !== 'unsure') return; const g = guessInput(c.head); if (g) out[i] = { ...c, src: g.src, type: g.type, state: 'new' } })
    const todo = out.map((c, i) => ({ c, i })).filter(x => x.c.state === 'unsure')
    const hits = await Promise.all(todo.map(x => companySheets.profileMatch(x.c.head).catch(() => null)))
    todo.forEach((x, k) => { const h = hits[k]
      if (h) out[x.i] = { ...x.c, src: h.kind === 'custom' ? `emp:cf:${h.code}` : `emp:${h.code}`, state: 'matched', matched: h.label } })
    setCols([...out])
  }
  async function onFile(f: File | undefined) {
    if (!f) return
    setErr(''); setReading(true)
    try {
      const b = await readWorkbook(f)
      const usable = b.filter(s => s.rows.some(r => r.filter(Boolean).length > 1))
      if (!usable.length) throw new Error('ফাইলে কোনো শিরোনামের সারি পাওয়া যায়নি')
      setBook(usable); setTab(0); setFileName(f.name)
      if (!name.trim()) setName(f.name.replace(/\.xlsx$/i, '').replace(/^[0-9a-f]{8}-/i, '').replace(/[-_]+/g, ' ').trim())
      await apply(usable[0], sheet?.columns ?? [])
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setReading(false) }
    if (input.current) input.current.value = ''
  }
  const setCol = (i: number, p: Partial<ECol>) => setCols(l => l.map((c, k) => (k === i ? { ...c, ...p } : c)))
  const move = (i: number, d: -1 | 1) => { const j = i + d; if (j < 0 || j >= cols.length) return; setCols(l => { const n = [...l]; [n[i], n[j]] = [n[j], n[i]]; return n }); setTitleAt(null) }
  const setSrc = (i: number, at: 0 | 1, v: string) => {
    const parts = srcParts(cols[i].src)
    if (at === 0) { parts[0] = v; if (v === 'sl' || v === 'blank' || v.startsWith('fixed:') || v.startsWith('input:')) parts.length = 1 }
    else if (v) parts[1] = v; else parts.splice(1, 1)
    const isInput = parts[0]?.startsWith('input:')
    setCol(i, { src: parts[0]?.startsWith('fixed:') ? parts[0] : joinSrc(parts), state: undefined, matched: undefined, newBox: false,
      ...(isInput ? { type: cols[i].type ?? (guessType(cols[i].sample ?? '') as InputType) } : { type: undefined, options: undefined }) })
  }
  /** "Not in the profile" → a new box (created on save, same name, in the zone) the zonal manager can then collect from staff. */
  const makeBox = (i: number) => setCol(i, { newBox: true, state: undefined, src: 'blank' })
  /** "I will type it while making the file": a typed column with its own key. */
  const typeIt = (i: number) => setCol(i, { src: `input:${slug(cols[i].head)}`, state: undefined, type: guessType(cols[i].sample ?? '') as InputType, newBox: false })

  async function save() {
    setErr('')
    const nm = name.trim() || nameBn.trim()
    if (!nm) return setErr('ফরমেটের নাম দিন')
    if (taken.includes(nm.toLowerCase())) return setErr('এই নামে একটা ফরমেট আগেই আছে — অন্য নাম দিন')
    if (!cols.length) return setErr('কোম্পানির নমুনা ফাইলটা দিন, অথবা অন্তত একটা কলাম যোগ করুন')
    if (cols.some(c => !c.head.trim())) return setErr('প্রতিটা কলামের শিরোনাম দিন')
    if (cols.some(c => c.src === 'fixed:')) return setErr('“একই লেখা” বেছেছেন যে কলামে, সেখানে লেখাটা দিন')
    if (cols.some(c => c.src.startsWith('input:') && !c.src.slice(6).trim())) return setErr('টাইপ করার কলামের নাম ঠিক নেই — উৎস আবার বেছে দিন')
    if (cols.some(c => c.type === 'dropdown' && !c.options?.length)) return setErr('“তালিকা থেকে একটি” কলামে বিকল্পগুলো কমা দিয়ে লিখুন')
    setBusy(true)
    try {
      let created = 0
      const sections = cols.some(c => c.newBox) ? await fields.sections() : []
      const out: SheetCol[] = []
      for (const c of cols) {
        let src = c.src
        if (c.newBox) {
          const code = makeCode(c.head.trim())
          await fields.create({ section_id: sections.find(s => s.code === 'other')?.id ?? sections[0]?.id, code, label: c.head.trim(), label_bn: /[ঀ-৿]/.test(c.head) ? c.head.trim() : null,
            field_type: guessType(c.sample ?? ''), zone_id: zoneVal || null, applies_to: ['staff', 'official'], options: [], sort_order: 100 } as unknown as Partial<CField>)
          src = `emp:cf:${code}`; created++
        }
        out.push({ head: c.head.trim(), group: c.group?.trim() || undefined, src, w: c.w, ...(c.type && c.src.startsWith('input:') ? { type: c.type } : {}), ...(c.options?.length && c.type === 'dropdown' ? { options: c.options } : {}) })
      }
      await companySheets.save({ id: sheet?.id, name: nm, name_bn: nameBn.trim() || null, source, kind: sheet?.kind ?? null, format_id: sheet?.format_id ?? null, title: title.trim() || null,
        title_at: titleAt, columns: out, file_name: fileName || null, zone_id: zoneVal || null, action, is_default: isDefault })
      await onDone(`ফরমেট সেভ হয়েছে${created ? ` — প্রোফাইলে ${created}টি নতুন ঘর খোলা হয়েছে (“তথ্য সংগ্রহ” থেকে কর্মীদের কাছে চাইতে পারবেন)` : ''}`)
    } catch (e) { setErr(/[ঀ-৿]/.test(String((e as Error)?.message)) ? String((e as Error).message) : sheetFriendly(e) !== (e as Error)?.message ? sheetFriendly(e) : extraFriendly(e)) } finally { setBusy(false) }
  }

  const unsure = cols.filter(c => c.state === 'unsure' && !c.newBox).length, matched = cols.filter(c => c.state === 'matched').length
  const preview = cols.slice(0, 8)
  return <Modal wide title={sheet ? `${sheet.name_bn?.trim() || sheet.name} — ফরমেট ঠিক করুন` : 'নতুন কোম্পানি ফরমেট'} onClose={onClose}
    actions={<><button className="secondary" onClick={onClose}>বাতিল</button><button disabled={busy || reading} onClick={() => void save()}>{busy ? 'সেভ হচ্ছে…' : sheet ? 'নতুন সংস্করণ সেভ' : 'সেভ করুন'}</button></>}>
    <div className="cs-drop">
      <input ref={input} type="file" accept=".xlsx" hidden onChange={e => void onFile(e.target.files?.[0])} />
      <button type="button" className="soft" disabled={reading} onClick={() => input.current?.click()}><Icon name="upload" size={16} />{reading ? 'ফাইল পড়া হচ্ছে…' : sheet ? 'কোম্পানির নতুন নমুনা দিন' : 'কোম্পানির নমুনা Excel দিন'}</button>
      <span className="muted small">{fileName ? <>ফাইল: <b>{fileName}</b> · </> : null}{sheet ? 'যে কলাম আগের মতোই আছে তার উৎস ঠিক থাকবে; শুধু নতুনগুলো দেখে নিন।' : 'শিরোনামের সারি, উপরের বড় শিরোনাম আর কলামের ক্রম নিজে পড়ে নেবে — কোনো কোডের দরকার নেই।'}</span>
    </div>
    {book && book.length > 1 && <div className="rp-seg cs-tabs">{book.map((b, i) => <button key={i} type="button" className={tab === i ? 'on' : ''}
      onClick={() => { setTab(i); void apply(b, sheet?.columns ?? []).catch(e => setErr(e instanceof Error ? e.message : String(e))) }}>{b.name || `শিট ${i + 1}`}</button>)}</div>}

    <div className="hr-form">
      <Field label="ফরমেটের নাম (ইংরেজি)" required><input value={name} onChange={e => setName(e.target.value)} placeholder="ID Transfer Information" /></Field>
      <Field label="বাংলা নাম"><input value={nameBn} onChange={e => setNameBn(e.target.value)} placeholder="আইডি বদলির ফরমেট" /></Field>
      <Field label="কোন কাজের জন্য" hint="নাম দেখে নয় — এখানে যা বেছে দেবেন সেই কাজেই ফরমেটটি আসবে">
        <select value={action} onChange={e => setAction(e.target.value as SheetAction)}>{ACTIONS.map(([k, bn]) => <option key={k} value={k}>{bn}</option>)}</select></Field>
      <Field label="কার জন্য">
        <select value={zoneVal} disabled={!!sheet && !global} onChange={e => setZone(e.target.value)}>
          {global && <option value="">পুরো কোম্পানি</option>}{zones.map(z => <option key={z.id} value={z.id}>{global ? 'শুধু এরিয়া: ' : ''}{z.name}</option>)}</select></Field>
      <label className="da-check" style={{ gridColumn: '1 / -1' }}><input type="checkbox" style={{ width: 'auto' }} checked={isDefault} onChange={e => setIsDefault(e.target.checked)} /> এই কাজের ডিফল্ট ফরমেট (কর্মী বাছাই করলে সবার আগে এটাই আসবে)</label>
      <Field label="উপরের বড় শিরোনাম" wide><input value={title} onChange={e => setTitle(e.target.value)} placeholder="যেমন: Admin & Rider ID Transfer Format" /></Field>
    </div>

    <h3 className="rq-h3">কলামগুলো ({cols.length})</h3>
    {(unsure > 0 || matched > 0 || dropped.length > 0) && <p className="notice small">
      {matched > 0 && <>{matched}টি কলাম প্রোফাইলের ঘরের সঙ্গে নিজে মিলেছে। </>}
      {unsure > 0 && <><b>{unsure}টি কলামের তথ্য প্রোফাইলে নেই</b> — প্রতিটার নিচে বেছে নিন: নতুন প্রোফাইল ঘর বানাবেন, ফাইল বানানোর সময় টাইপ করবেন, নাকি খালি রাখবেন। </>}
      {dropped.length > 0 && <>নতুন ফাইলে আর নেই: <b>{dropped.map(c => c.head).join(', ')}</b>।</>}</p>}
    {!cols.length ? <p className="muted">এখনো কোনো কলাম নেই — উপরে নমুনা ফাইল দিন।</p> : <ul className="fs-cols">{cols.map((c, i) => {
      const parts = srcParts(c.src); const p0 = parts[0] ?? 'blank'; const fixed = p0.startsWith('fixed:'); const isIn = p0.startsWith('input:')
      const single = p0 === 'sl' || p0 === 'blank' || fixed || isIn
      return <li key={i} className={`fs-col${c.state === 'unsure' && !c.newBox ? ' unsure' : c.state === 'matched' || c.state === 'new' ? ' new' : ''}`}>
        <div className="fs-col-top"><span className="num">{i + 1}</span>
          <span className="row-acts"><button type="button" className="icon-btn" aria-label="উপরে" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
            <button type="button" className="icon-btn" aria-label="নিচে" disabled={i === cols.length - 1} onClick={() => move(i, 1)}>↓</button>
            <button type="button" className="icon-btn" aria-label="কলাম সরান" onClick={() => { setCols(l => l.filter((_, k) => k !== i)); setTitleAt(null) }}><Icon name="trash" size={16} /></button></span></div>
        <div className="row2">
          <input value={c.group ?? ''} aria-label={`কলাম ${i + 1} গ্রুপ শিরোনাম`} placeholder="গ্রুপ শিরোনাম (ঐচ্ছিক)" onChange={e => { setCol(i, { group: e.target.value }); setTitleAt(null) }} />
          <input value={c.head} aria-label={`কলাম ${i + 1} শিরোনাম`} placeholder="কলামের শিরোনাম" onChange={e => setCol(i, { head: e.target.value })} /></div>
        {c.sample ? <small className="muted">ফাইলে যেমন: {c.sample.slice(0, 40)}</small> : null}
        <div className="row2">
          <select value={fixed ? 'fixed:' : isIn ? 'input:custom' : c.newBox ? '__box' : p0} aria-label={`কলাম ${i + 1} তথ্য আসবে`} onChange={e => {
            if (e.target.value === 'input:custom') return typeIt(i); if (e.target.value === '__box') return makeBox(i); setSrc(i, 0, e.target.value) }}>
            {!fixed && !isIn && !c.newBox && !known.has(p0) && <option value={p0}>{srcLabel(p0, ctx)}</option>}
            <option value="__box">➕ প্রোফাইলে নতুন ঘর বানান</option>
            <option value="input:custom">⌨ ফাইল বানানোর সময় টাইপ করব</option>
            {groups.map(g => <optgroup key={g.label} label={g.label}>{g.items.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</optgroup>)}</select>
          {!single && !c.newBox ? <select value={parts[1] ?? ''} aria-label={`কলাম ${i + 1} বিকল্প উৎস`} onChange={e => setSrc(i, 1, e.target.value)}>
            <option value="">না থাকলে: —</option>{parts[1] && !known.has(parts[1]) && <option value={parts[1]}>{srcLabel(parts[1], ctx)}</option>}
            {groups.map(g => <optgroup key={g.label} label={g.label}>{g.items.filter(([v]) => !['sl', 'blank', 'fixed:'].includes(v) && !v.startsWith('input:')).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</optgroup>)}</select> : <span />}</div>
        {fixed && <input value={p0.slice(6)} aria-label={`কলাম ${i + 1} লেখা`} placeholder="যে লেখা বসবে" onChange={e => setCol(i, { src: `fixed:${e.target.value}` })} />}
        {isIn && <div className="row2"><input value={p0.slice(6)} aria-label={`কলাম ${i + 1} টাইপের নাম`} placeholder="নাম (ইংরেজি), যেমন to_hub" onChange={e => setCol(i, { src: `input:${slug(e.target.value) || e.target.value}` })} />
          <select value={c.type ?? 'text'} aria-label={`কলাম ${i + 1} টাইপের ধরন`} onChange={e => setCol(i, { type: e.target.value as InputType })}>{INPUT_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          {c.type === 'dropdown' && <input value={(c.options ?? []).join(', ')} aria-label={`কলাম ${i + 1} বিকল্প`} placeholder="বিকল্প, কমা দিয়ে" onChange={e => setCol(i, { options: e.target.value.split(',').map(x => x.trim()).filter(Boolean) })} />}
          <small className="muted">{INPUT_KEY_LABEL[p0.slice(6)] ?? p0.slice(6)} — ফাইল বানানোর সময় টাইপ হবে, কর্মীর প্রোফাইলে সেভ হবে না।</small></div>}
        {c.newBox && <div className="fs-match"><Badge tone="info">নতুন প্রোফাইল ঘর</Badge>সেভ করলে “{c.head}” নামে ঘর খুলবে (ধরন: {guessType(c.sample ?? '') === 'date' ? 'তারিখ' : guessType(c.sample ?? '') === 'number' ? 'সংখ্যা' : 'লেখা'}); তারপর কর্মীদের কাছে চাইতে পারবেন।</div>}
        {c.state === 'matched' && <div className="fs-match"><Badge tone="ok">প্রোফাইলে মিলেছে</Badge>{c.matched}</div>}
        {c.state === 'unsure' && !c.newBox && <div className="fs-match"><Badge tone="warn">প্রোফাইলে নেই</Badge>
          <button type="button" className="sm" onClick={() => makeBox(i)}>নতুন ঘর বানান</button><button type="button" className="secondary sm" onClick={() => typeIt(i)}>টাইপ করব</button>
          <button type="button" className="secondary sm" onClick={() => setCol(i, { state: undefined })}>খালি থাকুক</button></div>}
        {c.state === 'new' && <div className="fs-match"><Badge tone="info">নতুন কলাম</Badge>নিজে চিনে নেওয়া হয়েছে</div>}
      </li> })}</ul>}
    <button type="button" className="soft sm" onClick={() => setCols(l => [...l, { head: '', src: 'blank' }])}><Icon name="plus" size={14} />কলাম যোগ করুন</button>

    {cols.length > 0 && <><h3 className="rq-h3">প্রিভিউ — ফাইল এমন দেখাবে</h3>
      <div className="cs-wrap"><table className="cs-grid no-bn"><thead>
        {title.trim() && <tr className="cs-band"><th colSpan={Math.max(1, Math.min(preview.length, 8))}>{title}</th></tr>}
        <tr>{preview.map((c, i) => <th key={i}>{c.group ? <small>{c.group}<br /></small> : null}{c.head}</th>)}</tr></thead>
        <tbody><tr>{preview.map((c, i) => <td key={i} className="muted small">{srcParts(c.src)[0] === 'sl' ? '১' : c.sample || srcLabel(srcParts(c.src)[0] ?? 'blank', ctx)}</td>)}</tr></tbody></table></div>
      {cols.length > 8 && <p className="muted small">প্রথম ৮টি কলাম দেখানো হলো — ফাইলে সব {cols.length}টি যাবে।</p>}</>}

    {sheet && <div style={{ marginTop: 12 }}>
      <button type="button" className="secondary sm" aria-expanded={showVers} onClick={() => setShowVers(v => !v)}><Icon name="clock" size={14} />সংস্করণের ইতিহাস (এখন: {sheet.version})</button>
      {showVers && <div className="fs-vers" style={{ marginTop: 8 }}>{vers.loading ? <p className="muted">লোড হচ্ছে…</p> : (vers.data ?? []).map(v => <div key={v.id} className="fs-ver">
        <span><b>সংস্করণ {v.version}</b>{v.version === sheet.version && <> <Badge tone="ok">চলছে</Badge></>}<br /><small className="muted">{dmy(v.created_at.slice(0, 10))}{v.note ? ` · ${v.note}` : ''}{v.snapshot?.columns ? ` · ${v.snapshot.columns.length}টি কলাম` : ''}</small></span>
        {v.version !== sheet.version && <button type="button" className="secondary sm" onClick={() => void companySheets.restore(sheet.id, v.version, 'আগের সংস্করণ ফিরিয়ে আনা').then(() => onDone(`সংস্করণ ${v.version} আবার চালু হয়েছে`)).catch(e => setErr(sheetFriendly(e)))}>এটা চালু করুন</button>}
      </div>)}</div>}</div>}
    {err && <p className="da-error" role="alert">{err}</p>}
  </Modal>
}
