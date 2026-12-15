// Company-format preview and export. System employee changes use their own workflow.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Field, Modal, useLoad } from '../pages/accounts/ui'
import { useOrg } from '../pages/hr/common'
import { Icon } from './Icon'
import { Combo } from './inputs'
import { BoxInput } from './BoxInput'
import { CollectDataDialog } from './CollectDataDialog'
import { ACTIONS, INPUT_KEY_LABEL, asPeopleSheet, buildSheet, colNeed, colProfileCode, companySheets, downloadSheet, inputKeys, pickSheet, sheetFriendly, srcParts,
  type Built, type CompanySheet, type SheetAction, type SheetCol } from '../lib/companySheet'
import { customFields } from '../lib/staffAdmin'
import { dmy, todayDhaka, type CompanyFormatPerson, type EmployeeManagementAccess } from '../lib/hr'
import { download } from '../lib/xlsx'
import { usePrefs } from '../lib/prefs'
import './company-format.css'

const sheetTitle = (s: Pick<CompanySheet, 'name' | 'name_bn'>) => s.name_bn?.trim() || s.name

// All company-format exports must use the existing zonal capability, not the New ID submit permission.
// Keep the check outside the inner component so denied callers never load format data.
export function CompanyFormatDialog(props: Parameters<typeof AuthorizedCompanyFormatDialog>[0]) {
  if (props.access.view !== 'zonal' || !props.access.can.company_format) return null
  if (!props.access.scope.global && props.people.some(p => !props.access.scope.hubs.some(h => h.id === p.hub_id))) return null
  return <AuthorizedCompanyFormatDialog {...props} />
}

function AuthorizedCompanyFormatDialog({
  people, action: first = 'employee_list', title, access, onClose, downloadOnly, fill, onDownloaded,
}: {
  people: CompanyFormatPerson[]; action?: SheetAction; title: string; access: EmployeeManagementAccess
  onClose: () => void; downloadOnly?: boolean
  /** A value for a cell the database left empty (e.g. pay typed in a form that is not sent yet). Goes in the file only, like a typed cell. */
  fill?: (col: SheetCol) => string | number | undefined
  /** Told after the Excel was made. Downloading never sends, approves or saves anything. */
  onDownloaded?: () => void
}) {
  const { L, n } = usePrefs()
  const o = useOrg()
  const [action, setAction] = useState<SheetAction>(first)
  const [pick, setPick] = useState('')
  const [common, setCommon] = useState<Record<string, string>>({ effective_date: todayDhaka(), reason: '' })
  const [inputs, setInputs] = useState<Record<string, Record<string, string>>>({})
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [off, setOff] = useState<Set<string>>(new Set())
  const [cell, setCell] = useState<string | null>(null)
  const [onlyMissing, setOnlyMissing] = useState(false)
  const [err, setErr] = useState(''); const [done, setDone] = useState('')
  const [collect, setCollect] = useState<{ code: string; ids: string[] } | null>(null)
  const [pdf, setPdf] = useState<{ heads: string[]; rows: Array<Array<string | number>> } | null>(null)

  const base = useLoad(async () => ({ sheets: await companySheets.list(), custom: await customFields() }), [])
  const zone = people.find(p => p.zone_id)?.zone_id ?? access.scope.hubs[0]?.zone_id ?? null
  const sheets = base.data?.sheets ?? []
  const picked = sheets.find(s => s.id === pick) ?? pickSheet(sheets, action, zone)
  const sheet = picked ? asPeopleSheet(picked) : undefined
  const forAction = sheets.filter(s => s.action === action && (!s.zone_id || s.zone_id === zone))

  // read once per format and people; the typed extras are laid over the result below (so typing never re-reads the database)
  const built = useLoad<Built | null>(async () => {
    if (!sheet || !base.data) return null
    return buildSheet(sheet, { ids: people.map(p => p.id), custom: base.data.custom })
  }, [sheet?.id, sheet?.version, people.map(p => p.id).join(','), !!base.data])

  const cols = sheet?.columns ?? []
  const keys = useMemo(() => inputKeys(cols), [cols])
  const destinationColumn = action === 'transfer' ? cols.findIndex(c => srcParts(c.src).includes('input:to_hub')) : -1
  const hubName = (id: string) => o.names.hub[id] ?? ''
  const rows = built.data?.rows ?? []
  const shown = rows.filter(r => !off.has(r.id))

  const shownInput = (k: string, v: string) => (k === 'to_hub' ? hubName(v) || v : /date/.test(k) ? (v ? dmy(v) : '') : v)
  const inputOf = (rid: string, ci: number) => {
    for (const p of srcParts(cols[ci].src)) if (p.startsWith('input:')) { const k = p.slice(6); const v = inputs[rid]?.[k] ?? common[k] ?? ''; if (v) return shownInput(k, v) }
    return ''
  }
  const val = (r: { id: string; cells: Array<string | number> }, ci: number): string | number => {
    const t = typed[`${r.id}|${ci}`]; if (t !== undefined) return t
    if (r.cells[ci] !== '') return r.cells[ci]
    const filled = fill?.(cols[ci])
    return filled !== undefined && filled !== '' ? filled : inputOf(r.id, ci)
  }
  const need = (ci: number) => colNeed(cols[ci])
  const gap = (r: { id: string; cells: Array<string | number> }, ci: number) => (need(ci) !== 'none' && val(r, ci) === '' ? need(ci) : null)
  const gaps = useMemo(() => {
    const byCol = new Map<number, string[]>(); let total = 0; const people2 = new Set<string>()
    for (const r of shown) cols.forEach((_, ci) => { if (gap(r, ci) === 'auto') { total++; people2.add(r.id); byCol.set(ci, [...(byCol.get(ci) ?? []), r.id]) } })
    return { total, byCol, people: people2 }
  }, [shown, cols, typed, inputs, common]) // eslint-disable-line react-hooks/exhaustive-deps
  const inputGaps = shown.reduce((c, r) => c + cols.filter((_, ci) => gap(r, ci) === 'input').length, 0)
  const list = onlyMissing ? shown.filter(r => gaps.people.has(r.id)) : rows

  useEffect(() => { setOff(new Set()); setTyped({}) }, [built.data])
  useEffect(() => {
    if (!pdf) return
    const hide = () => setPdf(null)
    window.addEventListener('afterprint', hide, { once: true })
    const f = window.requestAnimationFrame(() => window.print())
    return () => { window.removeEventListener('afterprint', hide); window.cancelAnimationFrame(f) }
  }, [pdf])

  const matrix = () => shown.map(r => cols.map((_, ci) => val(r, ci)))
  const heads = cols.map(c => c.head)

  function output(kind: 'excel' | 'text' | 'pdf') {
    setErr(''); setDone('')
    if (!sheet) return
    if (downloadOnly && destinationColumn >= 0 && shown.some(r => !val(r, destinationColumn))) {
      return setErr(L('নতুন হাব বেছে নিন।', 'Choose the destination hub.'))
    }
    const data = matrix()
    if (!data.length) return setErr(L('ফাইলে দেওয়ার মতো কোনো সারি নেই', 'No rows for the file'))
    const body = data.map((r, i) => r.map((v, ci) => (srcParts(cols[ci].src)[0] === 'sl' ? i + 1 : v)))
    if (kind === 'excel') {
      downloadSheet(sheet, body)
      setDone(L('Excel তৈরি হয়েছে।', 'Excel file created.'))
      onDownloaded?.()
      return
    }
    if (kind === 'text') {
      const text = [heads, ...body].map(r => r.map(v => String(v ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\r\n')
      return download(new Blob(['﻿', text], { type: 'text/plain;charset=utf-8' }), `${(sheet.file_name || sheet.name).replace(/\.xlsx$/i, '')} ${todayDhaka()}.txt`)
    }
    setPdf({ heads, rows: body })
  }

  const setInput = (rid: string | null, k: string, v: string) => rid ? setInputs(m => ({ ...m, [rid]: { ...m[rid], [k]: v } })) : setCommon(m => ({ ...m, [k]: v }))
  const colInput = (k: string): SheetCol | undefined => cols.find(c => srcParts(c.src).includes(`input:${k}`))
  const allKeys = keys.map(x => x.key)
  const hubOptions = (downloadOnly ? access.scope.hubs.filter(h => !people.some(p => p.hub_id === h.id))
    : (o.data?.hubs ?? []).filter(h => !h.archived_at)).map(h => ({ value: h.id, label: h.name }))

  return <Modal wide title={title} onClose={onClose}
    actions={<><button className="secondary" onClick={onClose}>{L('বন্ধ', 'Close')}</button>
      {!downloadOnly && <><button className="secondary" disabled={built.loading || !!built.error || !shown.length || !sheet} onClick={() => output('text')}>{L('টেক্সট', 'Text')}</button>
        <button className="secondary" disabled={built.loading || !!built.error || !shown.length || !sheet} onClick={() => output('pdf')}>PDF</button></>}
      <button disabled={built.loading || !!built.error || !shown.length || !sheet} onClick={() => output('excel')}>{L('এক্সেল নামান', 'Download Excel')}</button></>}>
    <div className="cfd">
      <section className="cfd-step">
        <h3 className="rq-h3">{L('১. কী ফাইল চাই', '1. What file')}</h3>
        {!downloadOnly && <div className="cfd-pills" role="group" aria-label={L('কাজের ধরন', 'Action')}>{ACTIONS.map(([k, bn, en]) =>
          <button key={k} type="button" className={`chip-toggle${action === k ? ' on' : ''}`} aria-pressed={action === k}
            onClick={() => { setAction(k); setPick(''); setErr(''); setDone('') }}>{L(bn, en)}</button>)}</div>}
        {base.loading && !base.data ? <p className="muted">{L('ফরমেট আনা হচ্ছে…', 'Loading formats…')}</p> : !sheet ? <p className="notice small">
          {L('এই কাজের জন্য কোনো কোম্পানি ফরমেট নেই। কোম্পানির নমুনা Excel দিয়ে ফরমেট বানাতে হবে — ', 'No company format for this action yet. ')}
          {access.can.manage_formats ? <Link to="/app/employee/formats">{L('ফরমেট স্টুডিও খুলুন', 'Open Format Studio')}</Link> : L('জোনাল ম্যানেজারকে জানান।', 'Ask the zonal manager.')}</p> : <>
          <Field label={L('কোম্পানি ফরমেট', 'Company format')} hint={sheet.version ? `${L('সংস্করণ', 'Version')} ${sheet.version}` : undefined}>
            <select value={sheet.id} onChange={e => setPick(e.target.value)}>
              {(forAction.length ? forAction : sheets).map(s => <option key={s.id} value={s.id}>{sheetTitle(s)}{s.is_default ? L(' (ডিফল্ট)', ' (default)') : ''}{s.zone_id ? L(' · জোন', ' · zone') : ''}</option>)}</select></Field>
          <p className="muted small">{L('কলাম:', 'Columns:')} {cols.map(c => c.head).join(' · ')}</p></>}
      </section>

      {sheet && <section className="cfd-step">
        <h3 className="rq-h3">২. {L('টাইপ করে দেওয়ার তথ্য', 'Typed information')}</h3>
        {!allKeys.length ? <p className="muted small">{L('এই ফরমেটে হাতে টাইপ করার মতো কিছু নেই — সব তথ্য প্রোফাইল থেকে আসবে।', 'Nothing to type for this format — all data comes from the profile.')}</p> :
          <div className="hr-form" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))' }}>{allKeys.map(k => {
            const c = colInput(k)
            return <Field key={k} label={INPUT_KEY_LABEL[k] ?? c?.head ?? k} required={downloadOnly && k === 'to_hub' && destinationColumn >= 0}
              hint={k === 'reason' || k === 'effective_date' || k === 'to_hub' ? L('সবার জন্য। কারও আলাদা হলে নিচের কার্ডে বদলান।', 'For everyone; change one person below.') : undefined}>
              {k === 'to_hub' ? <Combo value={common.to_hub ?? ''} onChange={v => setInput(null, k, v)} placeholder="—" options={hubOptions} />
                : <BoxInput box={{ type: k === 'effective_date' || c?.type === 'date' ? 'date' : c?.type === 'dropdown' ? 'dropdown' : c?.type === 'number' ? 'number' : 'text',
                  options: c?.options?.map(x => ({ value: x, label: x })) }} value={common[k] ?? ''} onChange={v => setInput(null, k, v)} label={INPUT_KEY_LABEL[k] ?? k} />}</Field> })}</div>}
      </section>}

      {sheet && <section className="cfd-step">
        <h3 className="rq-h3">৩. {L('প্রিভিউ', 'Preview')} <span className="count-pill">{n(shown.length)}</span></h3>
        {built.error ? <p className="da-error">{sheetFriendly(built.error)}</p> : built.loading ? <p className="muted">{L('তথ্য আনা হচ্ছে…', 'Loading…')}</p> : <>
          <div className="cfd-sum">
            {gaps.total > 0 ? <Badge tone="warn">{L(`${n(gaps.total)}টি ঘরে তথ্য নেই — ${n(gaps.people.size)} জনের`, `${gaps.total} cells missing`)}</Badge> : <Badge tone="ok">{L('সব তথ্য আছে', 'All data present')}</Badge>}
            {inputGaps > 0 && <Badge tone="info">{L(`${n(inputGaps)}টি ঘর টাইপ করার বাকি`, `${inputGaps} to type`)}</Badge>}
            {built.data?.hidden ? <Badge tone="neutral">{L(`${n(built.data.hidden)} জনের তথ্য দেখার অনুমতি নেই`, `${built.data.hidden} not visible`)}</Badge> : null}
            {gaps.total > 0 && <button type="button" className={`chip-toggle${onlyMissing ? ' on' : ''}`} aria-pressed={onlyMissing} onClick={() => setOnlyMissing(v => !v)}>{L('শুধু যাদের তথ্য নেই', 'Only missing')}</button>}</div>
          {gaps.total > 0 && <div className="cfd-miss">{[...gaps.byCol].map(([ci, ids]) => { const code = colProfileCode(cols[ci])
            return <span key={ci} className="cfd-miss-i"><b>{cols[ci].head}</b> — {L(`${n(ids.length)} জনের নেই`, `${ids.length} missing`)}
              {!downloadOnly && code && access.can.collect_data && zone && <button type="button" className="link" onClick={() => setCollect({ code, ids })}>{L('এই তথ্য সংগ্রহ করুন', 'Collect it')}</button>}</span> })}</div>}
          <p className="muted small">{L('যে কোনো ঘরে চাপ দিয়ে হাতে লিখুন — শুধু এই ফাইলে যাবে, কর্মীর প্রোফাইল বদলাবে না।', 'Tap a cell to type — it goes in this file only; the profile is not changed.')}</p>
          <ul className="cfd-cards">{list.map(r => { const out = off.has(r.id)
            return <li key={r.id} className={`cfd-card${out ? ' out' : ''}`}>
              <label className="cfd-head"><input type="checkbox" checked={!out} onChange={() => setOff(s => { const x = new Set(s); if (x.has(r.id)) x.delete(r.id); else x.add(r.id); return x })} aria-label={r.label} />
                <b>{r.label}</b>{gaps.people.has(r.id) && <Badge tone="warn">{L('তথ্য নেই', 'missing')}</Badge>}</label>
              <dl>{cols.map((c, ci) => { if (srcParts(c.src)[0] === 'sl') return null
                const k = `${r.id}|${ci}`; const g = gap(r, ci); const v = val(r, ci); const isTo = srcParts(c.src).includes('input:to_hub')
                return <div key={ci} className={`cfd-row${g ? ` gap-${g}` : ''}${k in typed ? ' typed' : ''}`}>
                  <dt>{c.group ? `${c.group} — ` : ''}{c.head}</dt>
                  <dd>{cell === k ? (isTo ? <Combo value={inputs[r.id]?.to_hub ?? common.to_hub ?? ''} onChange={x => { setInput(r.id, 'to_hub', x); setCell(null) }} placeholder="—" options={hubOptions} />
                      : <input autoFocus defaultValue={String(v)} aria-label={`${r.label} — ${c.head}`} onBlur={e => { const t = e.target.value; setTyped(m => { const x = { ...m }; if (t === String(r.cells[ci])) delete x[k]; else x[k] = t; return x }); setCell(null) }}
                          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setCell(null) }} />)
                    : <button type="button" className="cfd-val" onClick={() => setCell(k)}>{v === '' ? <span className="cfd-none">{g === 'input' ? L('টাইপ করুন', 'type') : g ? L('তথ্য নেই', 'missing') : '—'}</span> : String(v)}</button>}</dd></div> })}</dl></li> })}</ul></>}
      </section>}
      {done && <p className="da-ok" role="status">{done}</p>}
      {err && <p className="da-error" role="alert">{err}</p>}
      <p className="muted small"><Icon name="info" size={13} /> {L('শুধু যাঁদের দেখার অনুমতি আপনার আছে তাঁরাই ফাইলে আসবেন। এনআইডি/বেতনের মতো গোপন ঘর অনুমতি ছাড়া ফাঁকা থাকবে।', 'Only people you may see are included; private boxes stay blank without permission.')}</p>
    </div>
    {collect && zone && <CollectDataDialog zone={zone} field={base.data?.custom.find(c => c.code === collect.code)} people={collect.ids.map(id => ({ id, full_name: rows.find(r => r.id === id)?.label ?? '' }))}
      onClose={() => setCollect(null)} onDone={m => { setCollect(null); setDone(m) }} />}
    {pdf && <div className="em-print"><h1>{title}</h1><table><thead><tr>{pdf.heads.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
      <tbody>{pdf.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody></table></div>}
  </Modal>
}
