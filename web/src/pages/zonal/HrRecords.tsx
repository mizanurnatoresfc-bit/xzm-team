// Employee records: every joining / exit / transfer file written on approval, with filters and the Excel download.
import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AppShell } from '../../components/AppShell'
import { DataTable } from '../../components/DataTable'
import { Icon } from '../../components/Icon'
import { Combo } from '../../components/inputs'
import { EMP_STATUS, dmy, todayDhaka, type EmployeeStatus } from '../../lib/hr'
import { RECORD, downloadRecord, downloadRecords, lifeFriendly, lifecycle, type RecordFile, type RecordKind } from '../../lib/lifecycle'
import { usePrefs } from '../../lib/prefs'
import { Badge, Field, Modal, Stat, useLoad } from '../accounts/ui'
import { useOrg } from '../hr/common'
import { SystemEmployeeRecords } from './SystemEmployeeRecords'

export function HrRecords() {
  const [params] = useSearchParams()
  return params.get('view') === 'archive' ? <ArchivedApprovalFiles /> : <SystemEmployeeRecords />
}

function ArchivedApprovalFiles() {
  const { L, n } = usePrefs()
  const [params, setParams] = useSearchParams()
  const recordId = params.get('record')
  function openRecord(id: string | null) {
    const next = new URLSearchParams(params)
    if (id) next.set('record', id); else next.delete('record')
    setParams(next)
  }
  const o = useOrg()
  const [f, setF] = useState({ zone: '', hub: '', kind: '', status: '', from: todayDhaka().slice(0, 8) + '01', to: '' })
  const filterKey = JSON.stringify(f)
  const valid = !f.from || !f.to || f.from <= f.to
  const list = useLoad(async () => ({ key: filterKey, rows: valid ? await lifecycle.records(f) : [] }), [filterKey])
  // useLoad deliberately retains old data on reload/error. Never offer that data as the current archive.
  const rows = valid && !list.loading && !list.error && list.data?.key === filterKey ? list.data.rows : []
  const hubs = useMemo(() => (o.data?.hubs ?? []).filter(h => !f.zone || h.zone_id === f.zone), [o.data, f.zone])
  const hubName = (id: string | null) => (id ? o.names.hub[id] ?? '' : '')
  const where = (r: RecordFile) => (r.kind === 'transfer' ? `${hubName(r.hub_id)} → ${hubName(r.to_hub_id)}` : hubName(r.hub_id))
  const count = (k: RecordKind) => rows.filter(r => r.kind === k).length

  return <AppShell title={L('কর্মী রেকর্ড', 'Employee records')}
    subtitle={L('অনুমোদনের সময় তৈরি হওয়া সব ফাইল — যোগদান, বিদায় (চূড়ান্ত হিসাবসহ) ও বদলি — কোম্পানির ফরম্যাটে।', 'Every file written on approval — joining, exit (with final accounts) and transfer — in the company format.')}
    actions={<><Link to="/app/employee/records" className="btn-ghost">{L('সম্পন্ন কাজের রেকর্ড', 'Completed work')}</Link>
      <button className="secondary" disabled={!rows.length} onClick={() => downloadRecords(rows, `Employee-Records-${f.from || 'all'}${f.to ? `-${f.to}` : ''}.xlsx`)}>
        <Icon name="xls" size={16} />{L('সবগুলো এক ফাইলে নামান', 'Download all in one file')}</button></>}>
    <div className="da-stats">
      <Stat icon="file" label={L('মোট ফাইল', 'Files')} value={n(rows.length)} />
      <Stat icon="userplus" tone="ok" label={L('যোগদান', 'Joining')} value={n(count('joining'))} />
      <Stat icon="userx" tone={count('exit') ? 'bad' : undefined} label={L('বিদায়', 'Exit')} value={n(count('exit'))} />
      <Stat icon="swap" label={L('বদলি', 'Transfer')} value={n(count('transfer'))} />
    </div>
    <section className="da-filters panel no-print">
      {(o.data?.zones.length ?? 0) > 1 && <Field label={L('এরিয়া', 'Area')}><select value={f.zone} onChange={e => setF({ ...f, zone: e.target.value, hub: '' })}>
        <option value="">{L('সব এরিয়া', 'All areas')}</option>{o.data?.zones.map(z => <option key={z.id} value={z.id}>{z.name}</option>)}</select></Field>}
      <Field label={L('হাব', 'Hub')}><Combo value={f.hub} onChange={v => setF({ ...f, hub: v })} placeholder={L('সব হাব', 'All hubs')} options={hubs.map(h => ({ value: h.id, label: h.name }))} /></Field>
      <Field label={L('কাজের ধরন', 'Action')}><select value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })}>
        <option value="">{L('সব', 'All')}</option>{(Object.keys(RECORD) as RecordKind[]).map(k => <option key={k} value={k}>{L(RECORD[k].bn, RECORD[k].en)}</option>)}</select></Field>
      <Field label={L('অবস্থা', 'Status')}><select value={f.status} onChange={e => setF({ ...f, status: e.target.value })}>
        <option value="">{L('সব', 'All')}</option>{(['active', 'resigned', 'terminated'] as EmployeeStatus[]).map(s => <option key={s} value={s}>{EMP_STATUS[s][0]}</option>)}</select></Field>
      <Field label={L('তারিখ থেকে', 'From')}><input type="date" value={f.from} onChange={e => setF({ ...f, from: e.target.value })} /></Field>
      <Field label={L('তারিখ পর্যন্ত', 'To')}><input type="date" value={f.to} onChange={e => setF({ ...f, to: e.target.value })} /></Field>
    </section>
    {!valid && <p role="alert">{L('তারিখের সীমা ঠিক করুন।', 'Choose a valid date range.')}</p>}
    {list.error ? <p role="alert">{lifeFriendly(list.error)} <button type="button" onClick={() => void list.reload()}>{L('আবার চেষ্টা করুন', 'Retry')}</button></p> : null}
    <section className="panel">
      <DataTable<RecordFile> title={L('কর্মী রেকর্ড', 'Employee records')} file="hr-records" rows={rows} rowKey={r => r.id} phoneView="card" canExport={false} canPrint={false}
        empty={<p className="muted">{list.loading ? L('লোড হচ্ছে…', 'Loading…') : L('এই বাছাইয়ে কোনো ফাইল নেই।', 'No files match this selection.')}</p>}
        cols={[
          { key: 'no', label: L('নং', 'No'), value: r => r.record_no },
          { key: 'name', label: L('নাম', 'Name'), primary: true, value: r => r.employee_name },
          { key: 'code', label: L('আইডি', 'ID'), value: r => r.employee_code ?? '', render: r => <strong>{r.employee_code ?? '—'}</strong> },
          { key: 'hub', label: L('হাব', 'Hub'), value: where },
          { key: 'kind', label: L('কাজের ধরন', 'Action'), value: r => L(RECORD[r.kind].bn, RECORD[r.kind].en), render: r => <Badge tone={RECORD[r.kind].tone}>{L(RECORD[r.kind].bn, RECORD[r.kind].en)}</Badge> },
          { key: 'status', label: L('অবস্থা', 'Status'), value: r => EMP_STATUS[r.employee_status as EmployeeStatus]?.[0] ?? r.employee_status },
          { key: 'date', label: L('তারিখ', 'Date'), value: r => dmy(r.action_date) },
          { key: 'reason', label: L('কারণ', 'Reason'), value: r => r.reason ?? '' },
          { key: 'file', label: L('ফাইল', 'File'), noExport: true, render: r => <button type="button" className="sm" onClick={e => { e.stopPropagation(); openRecord(r.id) }}>
              {L('দেখুন / Excel', 'View / Excel')}</button> },
        ]} />
    </section>
    {recordId && <ApprovalFilePreview key={recordId} id={recordId} onClose={() => openRecord(null)} />}
  </AppShell>
}

/** A shared link contains only the archive record ID. The recipient must sign in and pass the existing RLS policy. */
function ApprovalFilePreview({ id, onClose }: { id: string; onClose: () => void }) {
  const { L } = usePrefs()
  const file = useLoad(() => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? lifecycle.record(id) : Promise.resolve(null), [id])
  const r = !file.loading && !file.error ? file.data : null
  const [notice, setNotice] = useState('')
  async function shareLink() {
    if (!r) return
    setNotice('')
    const url = new URL('/app/employee/records', window.location.origin)
    url.searchParams.set('view', 'archive'); url.searchParams.set('record', r.id)
    try {
      if (typeof navigator.share === 'function') await navigator.share({ title: 'XZM TEAM', url: url.href })
      else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(url.href); setNotice(L('অনুমতিনির্ভর লিংক কপি হয়েছে।', 'Access-controlled link copied.')) }
      else setNotice(L('এই ডিভাইসে শেয়ার নেই। Excel ডাউনলোড করুন।', 'Sharing is unavailable on this device. Download the Excel instead.'))
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return
      setNotice(L('শেয়ার করা যায়নি। আবার চেষ্টা করুন।', 'Could not share. Try again.'))
    }
  }
  return <Modal wide title={L('সংরক্ষিত ফাইল', 'Archived file')} onClose={onClose} actions={<button type="button" className="secondary" onClick={onClose}>{L('বন্ধ করুন', 'Close')}</button>}>
    {file.loading ? <p role="status">{L('ফাইল আনা হচ্ছে…', 'Loading file…')}</p> : !r ? <p role="alert">{L('ফাইলটি পাওয়া যায়নি অথবা আপনার অনুমতি নেই।', 'File unavailable or you do not have access.')}</p> : <>
      <h3>{r.title}</h3>
      <p className="muted">{r.file_name} · {dmy(r.action_date)}</p>
      <dl>{r.heads.map((head, i) => <div key={i} style={{ overflowWrap: 'anywhere', marginBottom: 8 }}><dt><b>{head}</b></dt><dd style={{ margin: 0 }}>{String(r.cells[i] ?? '') || '—'}</dd></div>)}</dl>
      <div className="row-acts">
        <button type="button" onClick={() => downloadRecord(r)}><Icon name="xls" size={16} />{L('Excel ডাউনলোড', 'Download Excel')}</button>
        <button type="button" className="secondary" onClick={() => void shareLink()}>{L('নিরাপদ লিংক শেয়ার', 'Share access-controlled link')}</button>
      </div>
      <p className="muted small">{L('শেয়ার করা লিংক শুধু অনুমতিপ্রাপ্ত লগইন করা ব্যবহারকারী খুলতে পারবেন। এটি পাবলিক ফাইল লিংক নয়।', 'Only signed-in users with permission can open the shared link. It is not a public file URL.')}</p>
      {notice && <p role="status">{notice}</p>}
    </>}
  </Modal>
}
