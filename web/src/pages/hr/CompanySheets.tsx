import { Link } from 'react-router-dom'
import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../auth/AuthProvider'
import { refreshShellCounts } from '../../components/AppShell'
import { Icon } from '../../components/Icon'
import { Combo } from '../../components/inputs'
import { DIRECT_KINDS, actionLabel, bandOf, buildSheet, companySheets, downloadSheet, sheetFriendly, srcParts,
  type Built, type CompanySheet } from '../../lib/companySheet'
import { AppShell } from '../../components/AppShell'
import { useEmployeeManagement } from '../../lib/employeeManagement'
import { FormatEditor } from './FormatEditor'
import type { CField } from '../../lib/extra'
import { KINDS, STATUS, fmtName, hrReq, type ReqFormat, type ReqStatus } from '../../lib/hrreq'
import { customFields } from '../../lib/staffAdmin'
import { Field, Modal, useLoad, useToast } from '../accounts/ui'
import { useOrg } from './common'

type Range = 'today' | '7d' | 'month' | 'lastmonth' | 'all' | 'custom'
const RANGES: Record<Range, string> = { today: 'আজ', '7d': '৭ দিন', month: 'এই মাস', lastmonth: 'গত মাস', all: 'সব সময়', custom: 'তারিখ বেছে' }
const STAFF_STATUS: Array<[string, string]> = [['applicant', 'আইডির অপেক্ষায়'], ['active', 'সক্রিয়'], ['inactive', 'নিষ্ক্রিয়'], ['', 'সবাই']]
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' })
const ymd = (d: Date) => d.toLocaleDateString('en-CA')
function rangeDates(range: Range, from: string, to: string): [string | null, string | null] {
  const t = today(); const d = new Date(t + 'T00:00:00')
  switch (range) {
    case 'today': return [t, t]
    case '7d': d.setDate(d.getDate() - 6); return [ymd(d), t]
    case 'month': return [t.slice(0, 8) + '01', t]
    case 'lastmonth': return [ymd(new Date(d.getFullYear(), d.getMonth() - 1, 1)), ymd(new Date(d.getFullYear(), d.getMonth(), 0))]
    case 'custom': return [from || null, to || null]
    default: return [null, null]
  }
}
const sheetName = (s: Pick<CompanySheet, 'name' | 'name_bn'>) => s.name_bn?.trim() || s.name

/** "কোম্পানি শিট": pick the company's layout, see it filled from the system, download it as the company's own Excel. */
export function CompanySheets() {
  const { can } = useAuth()
  const mgmt = useEmployeeManagement().data
  const canConfig = can('hr.request.configure') || mgmt?.can.manage_formats === true
  const { toast, node } = useToast()
  const base = useLoad(async () => {
    const [sheets, formats, custom] = await Promise.all([companySheets.list(), hrReq.formats().catch(() => [] as ReqFormat[]), customFields()])
    return { sheets, formats, custom }
  }, [])
  const [pick, setPick] = useState('')
  const [edit, setEdit] = useState<{ sheet: CompanySheet | null } | null>(null)
  const [drop, setDrop] = useState<CompanySheet | null>(null)
  const [reason, setReason] = useState('')
  const sheets = base.data?.sheets ?? []
  const sheet = sheets.find(s => s.id === pick) ?? sheets[0] ?? null

  if (base.error) return <section className="panel"><p className="da-error">{sheetFriendly(base.error)}</p></section>
  if (!base.data) return <p className="muted">লোড হচ্ছে…</p>
  return <>
    {node}
    <section className="panel">
      <div className="da-bar"><div><strong>কোম্পানির শিট</strong>
        <div className="muted small">কোম্পানি যে ফরম্যাটে ফাইল চায় সেটা বেছে নিন — সিস্টেমের তথ্য নিজে বসে যাবে, তারপর এক্সেল নামান।</div></div>
        {canConfig && <button className="sm" onClick={() => setEdit({ sheet: null })}><Icon name="upload" size={14} />নতুন ফরমেট (নমুনা Excel দিন)</button>}</div>
      {!sheets.length ? <p className="muted">এখনো কোনো শিট নেই।{canConfig ? ' কোম্পানির এক্সেল ফাইলটা দিন — কলামগুলো নিজে চিনে নেবে।' : ' হেড অফিসকে বানিয়ে দিতে বলুন।'}</p> :
        <div className="cs-list" role="tablist" aria-label="কোম্পানির শিট">{sheets.map(s => <button key={s.id} type="button" role="tab" aria-selected={sheet?.id === s.id}
          className={`cs-item${sheet?.id === s.id ? ' on' : ''}`} onClick={() => setPick(s.id)}>
          <span className="qi"><Icon name="xls" size={18} /></span>
          <span className="cs-item-t"><b>{sheetName(s)}</b><small>{actionLabel(s.action)} · {s.columns.length}টি কলাম · সংস্করণ {s.version}{s.is_default ? ' · ডিফল্ট' : ''}{s.zone_id ? ' · জোনের' : ''}</small></span></button>)}</div>}
      {sheet && canConfig && <div className="cs-acts">
        <button className="soft sm" onClick={() => setEdit({ sheet })}><Icon name="edit" size={14} />ফরম্যাট বদলেছে? নতুন ফাইল দিন / কলাম ঠিক করুন</button>
        <button className="danger sm" onClick={() => { setReason(''); setDrop(sheet) }}>সরান</button></div>}
    </section>

    {sheet && <Fill key={sheet.id} sheet={sheet} custom={base.data.custom} formats={base.data.formats} toast={toast} />}

    {edit && <FormatEditor sheet={edit.sheet} custom={base.data.custom} taken={sheets.filter(s => s.id !== edit.sheet?.id).map(s => s.name.toLowerCase())}
      onClose={() => setEdit(null)} onDone={async m => { setEdit(null); toast(m); await base.reload() }} />}
    {drop && <Modal title={`"${sheetName(drop)}" সরাবেন?`} onClose={() => setDrop(null)}
      actions={<><button className="secondary" onClick={() => setDrop(null)}>বাতিল</button>
        <button className="danger" onClick={() => void companySheets.archive(drop.id, reason.trim()).then(async () => { setDrop(null); toast('শিট সরানো হয়েছে'); await base.reload() }).catch(e => toast(sheetFriendly(e)))}>সরান</button></>}>
      <p className="muted small">তালিকা থেকে চলে যাবে। আগে নামানো ফাইল বা রিকুয়েস্টের কিছু বদলাবে না।</p>
      <Field label="কারণ (ঐচ্ছিক)"><input value={reason} onChange={e => setReason(e.target.value)} placeholder="যেমন: কোম্পানি এই ফরম্যাট আর নেয় না" /></Field>
    </Modal>}
  </>
}

// ------------------------------------------------------------------ fill + preview + download
function Fill({ sheet, custom, formats, toast }: { sheet: CompanySheet; custom: CField[]; formats: ReqFormat[]; toast: (m: string) => void }) {
  const { can } = useAuth()
  const o = useOrg()
  const isReq = sheet.source === 'requests'
  const [range, setRange] = useState<Range>('month')
  const [from, setFrom] = useState(''); const [to, setTo] = useState('')
  const [hub, setHub] = useState('')
  const [statuses, setStatuses] = useState<ReqStatus[]>(['submitted', 'processing'])
  const [status, setStatus] = useState('applicant')
  const hasDirect = isReq && DIRECT_KINDS.includes(sheet.kind ?? 'custom')
  const [direct, setDirect] = useState(true)                                  // also what was done straight in the system, with no request
  const [off, setOff] = useState<Set<string>>(new Set())                       // rows left out
  const [typed, setTyped] = useState<Record<string, string>>({})              // hand-typed cells: "rowId|col" → text
  const [cell, setCell] = useState<string | null>(null)
  const [mark, setMark] = useState(false)
  const [busy, setBusy] = useState(false)
  const [d1, d2] = rangeDates(range, from, to)
  const q = useLoad<Built>(() => buildSheet(sheet, isReq ? { from: d1, to: d2, hub: hub || null, statuses, withDirect: hasDirect && direct, custom } : { hub: hub || null, status: status || null, custom }),
    [sheet.id, d1, d2, hub, statuses.join(','), status, direct])
  useEffect(() => { setOff(new Set()) }, [q.data])
  const rows = q.data?.rows ?? []
  const chosen = rows.filter(r => !off.has(r.id))
  const val = (r: { id: string; cells: Array<string | number> }, ci: number) => typed[`${r.id}|${ci}`] ?? r.cells[ci]
  const band = useMemo(() => bandOf(sheet), [sheet])
  const empty = chosen.reduce((n, r) => n + r.cells.filter((_, ci) => val(r, ci) === '').length, 0)
  const emptyCols = sheet.columns.map((c, ci) => (chosen.length && chosen.every(r => val(r, ci) === '') ? c.head : '')).filter(Boolean)
  const waiting = chosen.filter(r => r.status === 'submitted')
  const canDecide = can('hr.request.approve')
  const form = isReq ? formats.find(f => f.id === sheet.format_id) ?? formats.find(f => f.kind === sheet.kind) : undefined
  const toggle = (s: ReqStatus) => setStatuses(l => (l.includes(s) ? l.filter(x => x !== s) : [...l, s]))

  async function go() {
    if (!chosen.length) return
    setBusy(true)
    try {
      const file = downloadSheet(sheet, chosen.map(r => r.cells.map((_, ci) => val(r, ci))))
      let moved = 0
      if (mark && canDecide) {
        for (const r of waiting) { try { await hrReq.update(r.id, 'processing', `কোম্পানিতে পাঠানো হয়েছে — ${sheet.name}`); moved++ } catch { /* another person may have moved it already */ } }
        if (moved) { refreshShellCounts(); await q.reload() }
      }
      toast(`${file} নামানো হয়েছে — ${chosen.length} সারি${moved ? ` · ${moved}টা রিকুয়েস্ট এখন “কাজ চলছে”` : ''}`)
    } catch (e) { toast(sheetFriendly(e)) } finally { setBusy(false) }
  }

  return <section className="panel">
    <div className="da-bar"><h2 style={{ margin: 0 }}>{sheetName(sheet)} <span className="count-pill">{chosen.length}</span></h2>
      <button disabled={busy || !chosen.length} onClick={() => void go()}><Icon name="xls" size={16} />{busy ? 'তৈরি হচ্ছে…' : `এক্সেল নামান (${chosen.length})`}</button></div>
    <div className="cs-filters">
      {isReq && <div className="rp-seg">{(Object.keys(RANGES) as Range[]).map(k => <button key={k} type="button" className={range === k ? 'on' : ''} onClick={() => setRange(k)}>{RANGES[k]}</button>)}</div>}
      <div className="cs-hub"><Combo value={hub} onChange={setHub} placeholder="সব হাব" label="হাব" options={(o.data?.hubs ?? []).map(h => ({ value: h.id, label: h.name }))} /></div>
      {isReq ? (Object.keys(STATUS) as ReqStatus[]).map(k => <label key={k} className={`chip-toggle${statuses.includes(k) ? ' on' : ''}`}>
          <input type="checkbox" checked={statuses.includes(k)} onChange={() => toggle(k)} />{STATUS[k].bn}</label>)
        : STAFF_STATUS.map(([k, l]) => <button key={k} type="button" className={`chip-toggle${status === k ? ' on' : ''}`} aria-pressed={status === k} onClick={() => setStatus(k)}>{l}</button>)}
      {hasDirect && <label className={`chip-toggle cs-direct${direct ? ' on' : ''}`} title="কর্মী তালিকা থেকে সরাসরি যে বদলি / চালু / বন্ধ করা হয়েছে, রিকুয়েস্ট ছাড়াই">
        <input type="checkbox" checked={direct} onChange={e => setDirect(e.target.checked)} />সিস্টেমে সরাসরি করা</label>}
    </div>
    {isReq && range === 'custom' && <div className="rp-dates"><Field label="থেকে"><input type="date" value={from} max={today()} onChange={e => setFrom(e.target.value)} /></Field>
      <Field label="পর্যন্ত"><input type="date" value={to} max={today()} onChange={e => setTo(e.target.value)} /></Field></div>}

    {q.error ? <p className="da-error">{sheetFriendly(q.error)}</p> : !q.data ? <p className="muted">তথ্য আনা হচ্ছে…</p> : !rows.length
      ? <p className="muted">{isReq ? `এই বাছাইয়ে কোনো ${KINDS[sheet.kind ?? 'custom']?.bn ?? ''} রিকুয়েস্ট${hasDirect && direct ? ' বা সিস্টেমে করা বদল' : ''} নেই। তারিখ বা অবস্থা বদলে দেখুন — অথবা “নতুন রিকুয়েস্ট” থেকে আগে জমা দিন।` : 'এই বাছাইয়ে কোনো কর্মী নেই। উপরে “সক্রিয়” বা “সবাই” বেছে দেখুন।'}</p> : <>
      <p className="muted small cs-note">{empty ? <>{empty}টা ঘর খালি{emptyCols.length ? <> — পুরো খালি কলাম: <b>{emptyCols.slice(0, 6).join(', ')}{emptyCols.length > 6 ? ` +${emptyCols.length - 6}` : ''}</b></> : null}। </> : 'সব ঘর ভরা। '}
        যে কোনো ঘরে চাপ দিয়ে হাতে লিখে নিতে পারেন (শুধু এই ফাইলে যাবে)।{q.data.hidden ? ` ${q.data.hidden} জনের তথ্য দেখার অনুমতি নেই, তাঁরা বাদ।` : ''}</p>
      <div className="cs-wrap"><table className="cs-grid no-bn">
        <thead>
          {band.topRows > 0 && <tr className="cs-band"><th />{(() => { const out = []; let c = 0
            while (c < sheet.columns.length) { const t = band.top.find(x => x.c0 === c)
              if (t) { out.push(<th key={c} colSpan={t.c1 - t.c0 + 1}>{t.text}</th>); c = t.c1 + 1 } else { out.push(<th key={c} className="cs-none" />); c++ } }
            return out })()}</tr>}
          <tr><th className="cs-tick"><input type="checkbox" aria-label="সব সারি" checked={chosen.length === rows.length} onChange={e => setOff(e.target.checked ? new Set() : new Set(rows.map(r => r.id)))} /></th>
            {sheet.columns.map((c, i) => <th key={i}>{c.head}</th>)}</tr>
        </thead>
        <tbody>{rows.map(r => { const out = off.has(r.id); const sl = out ? '' : chosen.indexOf(r) + 1
          return <tr key={r.id} className={`${out ? 'cs-out' : ''}${r.direct ? ' cs-direct-row' : ''}`} title={r.direct ? 'সিস্টেমে সরাসরি করা — রিকুয়েস্ট ছাড়া' : undefined}>
            <td className="cs-tick"><input type="checkbox" aria-label={r.label} checked={!out} onChange={() => setOff(s => { const n = new Set(s); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n })} /></td>
            {sheet.columns.map((c, ci) => { const k = `${r.id}|${ci}`; const isSl = srcParts(c.src)[0] === 'sl'; const v = isSl ? sl : val(r, ci)
              return cell === k ? <td key={ci} className="cs-edit"><input autoFocus defaultValue={String(v)} aria-label={`${r.label} — ${c.head}`}
                  onBlur={e => { const t = e.target.value; setTyped(m => { const n = { ...m }; if (t === String(r.cells[ci])) delete n[k]; else n[k] = t; return n }); setCell(null) }}
                  onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setCell(null) }} /></td>
                : <td key={ci} className={`${v === '' ? 'cs-empty' : ''}${k in typed ? ' cs-typed' : ''}`} tabIndex={isSl || out ? undefined : 0}
                    onClick={() => { if (!isSl && !out) setCell(k) }} onKeyDown={e => { if (e.key === 'Enter' && !isSl && !out) setCell(k) }}>{String(v)}</td> })}
          </tr> })}</tbody>
      </table></div>
      {isReq && canDecide && waiting.length > 0 && <label className="da-check cs-mark"><input type="checkbox" style={{ width: 'auto' }} checked={mark} onChange={e => setMark(e.target.checked)} />
        {' '}নামানোর পর “জমা হয়েছে” থাকা {waiting.length}টা রিকুয়েস্টকে “কাজ চলছে” করে দিন (কোম্পানিতে পাঠানো হয়েছে)</label>}
    </>}
    {isReq && form && <p className="muted small">এই শিটের সারি আসে <b>{fmtName(form)}</b> রিকুয়েস্ট থেকে{hasDirect ? ' — আর “সিস্টেমে সরাসরি করা” চালু থাকলে কর্মী তালিকা থেকে সরাসরি করা বদলও (বাঁ পাশে নীল দাগ)' : ''}। ফর্মে যে ঘরগুলো আছে সেগুলো ম্যানেজার জমা দেওয়ার সময় ভরেন; কর্মীর নাম, মোবাইল, এনআইডি, বেতন আসে তাঁর প্রোফাইল থেকে।</p>}
  </section>
}

/** ফরমেট স্টুডিও: the Zonal Manager's own page for the company's formats (Add New / Active / Inactive / Transfer / list / any other). */
export function FormatStudio() {
  const access = useEmployeeManagement()
  if (access.error) return <AppShell title="কোম্পানি ফরমেট"><p role="alert">অনুমতি আনা যায়নি।</p><button onClick={() => void access.reload()}>আবার চেষ্টা করুন</button></AppShell>
  if (!access.data) return <AppShell title="কোম্পানি ফরমেট"><p role="status">লোড হচ্ছে…</p></AppShell>
  if (!access.data.can.company_format && !access.data.can.manage_formats) return <AppShell title="কোম্পানি ফরমেট"><p role="alert">এই পেজ ব্যবহারের অনুমতি নেই।</p></AppShell>
  return <AppShell title="কোম্পানি ফরমেট" subtitle="কোম্পানি যে Excel ফরমেট চায় তার নমুনা দিন — কলাম আর ঘর মিলিয়ে নিন, আর কর্মীর তথ্য নিজে বসবে। নতুন ফরমেটের জন্য কোডিং, মাইগ্রেশন বা অ্যাপ আপডেট লাগে না।">
    <div className="da-bar"><Link className="btn-ghost" to="/app/employee/formats/download">কোম্পানি ফরম্যাট সংগ্রহ</Link></div>
    <CompanySheets />
  </AppShell>
}
