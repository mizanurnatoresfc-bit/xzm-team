// EM-358 — Employee ID & Files Management: the one nested section inside Employment Management.
//   IdFilesHome   — what a person may do here (new ID, applications, approval, files, Format Studio) and their own applications
//   EmployeeFiles — the archive: New ID files written on approval, every employee's papers, and the company-format Excel (zonal only)
// Nothing is copied: the lists are views of hr_record_files, employee_documents and employee_applications. Active / Inactive / Transfer
// keep their existing pages (their own improvements are a later release).
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../auth/AuthProvider'
import { AppShell } from '../../components/AppShell'
import { CompanyFormatDialog } from '../../components/CompanyFormatDialog'
import { Icon } from '../../components/Icon'
import { useConfirm } from '../../components/forms'
import { Combo } from '../../components/inputs'
import { useEmployeeManagement } from '../../lib/employeeManagement'
import { APP_STATUS, DOC_TYPE, EMP_STATUS, dmy, todayDhaka, type CompanyFormatPerson, type EmpDocument, type EmployeeManagementAccess } from '../../lib/hr'
import { lifeFriendly, lifecycle, recordBlob, type RecordFile } from '../../lib/lifecycle'
import { pageLinkAllowed } from '../../lib/navAccess'
import { STATUS } from '../../lib/hrreq'
import { newIdApi, newIdFriendly, type IdRequest, type MyApplication } from '../../lib/newIdApi'
import { usePrefs } from '../../lib/prefs'
import { download } from '../../lib/xlsx'
import { Badge, Field, Modal, useLoad, useToast } from '../accounts/ui'
import { useOrg } from '../hr/common'
import './id-files.css'

const HOME = '/app/employee/id-files'
const SENSITIVE = ['nid_front', 'nid_back', 'birth_certificate']

/** Hands a file to the phone's share sheet (WhatsApp, mail…); where the device has none, the file is downloaded instead. Never a link. */
async function shareFile(blob: Blob, name: string, title: string): Promise<'shared' | 'cancelled' | 'downloaded'> {
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' })
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean }
  if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
    try { await nav.share({ files: [file], title }); return 'shared' } catch (e) { if ((e as Error)?.name === 'AbortError') return 'cancelled' }
  }
  download(blob, name); return 'downloaded'   // no share sheet (the Android app's web view, most desktops): the file is saved instead
}

export function IdFilesHome() {
  const { L, n } = usePrefs()
  const { can, menu, menuUnavailable, session } = useAuth()
  const o = useOrg()
  const access = useEmployeeManagement()
  // unfinished work comes from the draft applications; what was sent comes from the ID CREATE requests (a sender can always read those)
  const apps = useLoad(() => newIdApi.applications(), [])
  const reqs = useLoad(() => newIdApi.requests(), [])
  const a = access.data
  const open = (to: string) => pageLinkAllowed(to, { can, menu, menuUnavailable })
  const me = session?.user.id
  const [selectedHub, setSelectedHub] = useState('')
  const drafts = (apps.data ?? []).filter(x => x.application.created_by === me && (x.application.status === 'draft' || x.application.status === 'returned'))
  const visible = reqs.data ?? []
  const hubIds = [...new Set([...drafts.map(x => x.employee.hub_id), ...visible.map(x => x.hub_id)]
    .filter((id): id is string => !!id))].sort((left, right) => (o.names.hub[left] ?? left).localeCompare(o.names.hub[right] ?? right))
  const mine = drafts.filter(x => !selectedHub || x.employee.hub_id === selectedHub)
  const [requestFilter, setRequestFilter] = useState<'all' | 'waiting' | 'done' | 'rejected'>('all')
  const requests = visible.filter(x => !selectedHub || x.hub_id === selectedHub)
  const isWaiting = (x: IdRequest) => x.status === 'submitted' || x.status === 'processing'
  const waiting = requests.filter(isWaiting).length
  const approvedCount = requests.filter(x => x.status === 'done').length
  const rejectedCount = requests.filter(x => x.status === 'rejected').length
  const filtered = requests.filter(x => requestFilter === 'all' || (requestFilter === 'waiting' ? isWaiting(x) : x.status === requestFilter))
  const rest = filtered.slice(0, 40)
  const requestsReady = !reqs.loading && !reqs.error && !!reqs.data
  const appsReady = !apps.loading && !apps.error && !!apps.data

  const card = (to: string, icon: string, bn: string, en: string, subBn: string, subEn: string, main = false) =>
    <Link key={to} to={to} className={`idf-card${main ? ' main' : ''}`}><i><Icon name={icon} size={22} /></i><span><b>{L(bn, en)}</b><span className="muted">{L(subBn, subEn)}</span></span></Link>
  const row = (x: MyApplication) => <li key={x.application.id} className="idf-row">
    <div><b>{x.employee.full_name}</b> <Badge tone={APP_STATUS[x.application.status][1]}>{APP_STATUS[x.application.status][0]}</Badge>
      <div className="muted small">{x.employee.hub_id ? o.names.hub[x.employee.hub_id] ?? '' : ''}{x.employee.position_id ? ` · ${o.names.pos[x.employee.position_id] ?? ''}` : ''} · {dmy(x.application.created_at)}</div>
      {x.application.review_note && <div className="small">{L('কারণ:', 'Reason:')} {x.application.review_note}</div>}</div>
    <span className="acts"><Link className="btn-cta" to={`${HOME}/new/${x.employee.id}`}>{L('চালিয়ে যান →', 'Continue →')}</Link></span></li>
  const sent = (x: IdRequest) => <li key={x.id} className="idf-row">
    <div><b>{x.data?.full_name ?? '—'}</b> <Badge tone={STATUS[x.status].tone}>{STATUS[x.status].bn}</Badge>
      <div className="muted small">{x.request_no} · {x.hub_id ? o.names.hub[x.hub_id] ?? '' : ''}{x.data?.position ? ` · ${x.data.position}` : ''} · {dmy(x.created_at)}{x.status === 'done' && x.result ? ` · ID ${x.result}` : ''}</div>
      {x.status === 'rejected' && x.decision_note && <div className="small">{L('কারণ:', 'Reason:')} {x.decision_note}</div>}</div>
    {x.employee_id && <span className="acts"><Link className="btn-ghost" to={`${HOME}/new/${x.employee_id}`}>{L('দেখুন', 'Open')}</Link></span>}</li>

  return <AppShell title={L('কর্মী আইডি ও ফাইল ব্যবস্থাপনা', 'Employee ID & Files Management')} subtitle={L('নতুন আইডি, আবেদন ও অনুমোদন, কর্মীর ফাইল, ফরমেট স্টুডিও — এক জায়গায়', 'New ID, applications & approval, employee files, Format Studio — in one place')}>
    {access.error ? <p className="da-error" role="alert">{newIdFriendly(access.error)}</p> : !a ? <p className="muted" role="status">{L('লোড হচ্ছে…', 'Loading…')}</p> : <>
      <section className="panel" aria-label={L('আবেদনের সারসংক্ষেপ', 'Application overview')}>
        <h2>{L('আবেদনের সারসংক্ষেপ', 'Application overview')}</h2>
        {(hubIds.length > 1 || selectedHub) && <Field label={L('আবেদনের হাব', 'Application hub')}>
          <select style={{ width: '100%', minHeight: 44 }} value={selectedHub} onChange={e => { setSelectedHub(e.target.value); setRequestFilter('all') }}>
            <option value="">{L('সব দৃশ্যমান হাব', 'All visible hubs')}</option>
            {hubIds.map(id => <option key={id} value={id}>{o.names.hub[id] || id}</option>)}
          </select>
        </Field>}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(120px,1fr))', gap: 8 }}>
          {[
            { label: L('আমার খসড়া', 'My drafts'), value: appsReady ? n(mine.filter(x => x.application.status === 'draft').length) : '—' },
            { label: L('আমার ফেরত আবেদন', 'My returned applications'), value: appsReady ? n(mine.filter(x => x.application.status === 'returned').length) : '—' },
            { label: L('অপেক্ষমাণ / চলমান', 'Waiting / processing'), value: requestsReady ? n(waiting) : '—' },
            { label: L('অনুমোদিত / সম্পন্ন', 'Approved / completed'), value: requestsReady ? n(approvedCount) : '—' },
            { label: L('বাতিল (রিজেক্ট)', 'Rejected'), value: requestsReady ? n(rejectedCount) : '—' },
          ].map(x => <div key={x.label} style={{ minWidth: 0, padding: 12, border: '1px solid var(--border)', borderRadius: 12, background: 'var(--surface)' }}>
            <div className="muted small">{x.label}</div><strong style={{ fontSize: '1.5rem' }}>{x.value}</strong>
          </div>)}
        </div>
        <p className="muted small">{L('শুধু আপনার অনুমতিতে দেখা যায় এমন তথ্য; জমা দেওয়া আবেদনের সর্বশেষ সর্বোচ্চ ২০০টির হিসাব, সমগ্র সিস্টেমের মোট নয়।', 'Only data visible to you; counts cover up to the latest 200 visible submitted requests, not system-wide totals.')}</p>
      </section>
      <div className="idf-grid">
        {a.can.request_new && card(`${HOME}/new`, 'userplus', 'নতুন আইডি খুলুন', 'New ID Creation', '৭ ধাপের আবেদন · অটো সেভ', '7-step application · auto save', true)}
        {open('/app/zonal/requests') && card('/app/zonal/requests', 'check', 'আবেদন যাচাই ও অনুমোদন', 'Applications & approval', 'জোনাল ইনবক্স', 'Zonal inbox')}
        {card(`${HOME}/files`, 'file', 'কর্মীর ফাইল', 'Employees Files', 'নতুন আইডির ফাইল, ছবি, NID — দেখা · ডাউনলোড · শেয়ার', 'New ID files, photos, NID — view · download · share')}
        {open('/app/staff/list') && card('/app/staff/list', 'users', 'Active · Inactive · Transfer', 'Active · Inactive · Transfer', 'বিদ্যমান কর্মী তালিকা থেকে', 'From the existing staff list')}
        {open('/app/employee/records') && card('/app/employee/records', 'log', 'সম্পন্ন কাজের রেকর্ড', 'Completed work', 'Active / Inactive / Transfer-এর ফাইল', 'Active / Inactive / Transfer files')}
        {a.can.company_format && open('/app/employee/formats/download') && card('/app/employee/formats/download', 'xls', 'কোম্পানি ফরম্যাট সংগ্রহ', 'Company Format Download', 'মূল কলামের Excel (শুধু জোনাল)', 'Original-column Excel (zonal only)')}
        {a.can.company_format && open('/app/employee/formats') && card('/app/employee/formats', 'form', 'ফরমেট স্টুডিও', 'Format Studio', 'টেমপ্লেট, কলাম ম্যাপিং, ভার্সন', 'Templates, column mapping, versions')}
        {open('/app/manpower') && card('/app/manpower', 'users', 'লোক লাগবে / লোক আছে', 'Staffing needs', 'চাহিদা ও প্রার্থী দেখুন', 'Requests and candidates')}
        {open('/app/employee/requests') && card('/app/employee/requests', 'log', 'আবেদন ও আমার লোক', 'Requests and referrals', 'আবেদনের অবস্থা দেখুন', 'Track requests')}
        {open('/app/employee/referrals') && card('/app/employee/referrals', 'users', 'রেফারেন্সের হিসাব', 'Referral summary', 'কে কাকে এনেছেন', 'Referred employees')}
        {open('/app/references') && card('/app/references', 'users', 'রেফারেন্স তালিকা', 'References', 'নাম বা নম্বর দিয়ে খুঁজুন', 'Search by name or phone')}
      </div>
      {apps.error || reqs.error ? <p className="da-error" role="alert">{newIdFriendly(apps.error || reqs.error)} <button type="button" onClick={() => { void apps.reload(); void reqs.reload() }}>{L('আবার চেষ্টা করুন', 'Retry')}</button></p> : null}
      {mine.length > 0 && <section className="panel"><h2>{L('আমার অসম্পূর্ণ আবেদন', 'My unfinished applications')} <span className="count-pill">{n(mine.length)}</span></h2>
        <ul className="idf-list">{mine.map(row)}</ul></section>}
      <section className="panel"><h2>{L('জমা দেওয়া আবেদন', 'Sent applications')}</h2>
        <Field label={L('আবেদনের অবস্থা', 'Request status')}><select value={requestFilter} onChange={e => setRequestFilter(e.target.value as typeof requestFilter)}>
          <option value="all">{L('সব', 'All')}</option><option value="waiting">{L('অপেক্ষমাণ / চলমান', 'Waiting / processing')}</option>
          <option value="done">{L('অনুমোদিত / সম্পন্ন', 'Approved / completed')}</option><option value="rejected">{L('রিজেক্ট', 'Rejected')}</option>
        </select></Field>
        {reqs.error ? <p className="muted">{L('আবেদনের তালিকা আনা যায়নি।', 'Could not load applications.')}</p>
          : reqs.loading ? <p className="muted" role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
          : !rest.length ? <p className="muted">{L('এই অবস্থায় কোনো আবেদন নেই।', 'No applications match this status.')}</p>
          : <><p className="muted small">{L(n(rest.length) + ' / ' + n(filtered.length) + 'টি দেখানো হচ্ছে', 'Showing ' + rest.length + ' / ' + filtered.length)}</p><ul className="idf-list">{rest.map(sent)}</ul></>}</section>
    </>}
  </AppShell>
}

type Tab = 'newid' | 'docs'
export function EmployeeFiles() {
  const { L } = usePrefs()
  const [params, setParams] = useSearchParams()
  const access = useEmployeeManagement()
  const tab: Tab = params.get('tab') === 'docs' || params.get('emp') ? 'docs' : 'newid'
  const go = (t: Tab) => setParams(t === 'docs' ? { tab: 'docs' } : {}, { replace: true })
  const { toast, node } = useToast()
  return <AppShell title={L('কর্মীর ফাইল', 'Employees Files')} subtitle={L('অনুমোদনের সময় ফাইল নিজে থেকেই এখানে জমা হয় — আলাদা করে আপলোড করতে হয় না', 'Files arrive here by themselves on approval — nothing is uploaded twice')}
    actions={<Link className="btn-ghost" to={HOME}>{L('← ফিরে যান', '← Back')}</Link>}>
    {node}
    <nav className="emp-tabs no-print" role="tablist">
      <button role="tab" aria-selected={tab === 'newid'} className={tab === 'newid' ? 'on' : ''} onClick={() => go('newid')}><Icon name="userplus" size={16} />{L('নতুন আইডির ফাইল', 'New ID files')}</button>
      <button role="tab" aria-selected={tab === 'docs'} className={tab === 'docs' ? 'on' : ''} onClick={() => go('docs')}><Icon name="file" size={16} />{L('কর্মীর কাগজপত্র', 'Employee documents')}</button>
      <Link role="tab" aria-selected={false} to="/app/employee/records" className="">{L('অন্য ফাইল →', 'Other files →')}</Link>
    </nav>
    {access.error ? <p className="da-error" role="alert">{newIdFriendly(access.error)}</p> : !access.data ? <p className="muted" role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
      : tab === 'newid' ? <NewIdFiles access={access.data} toast={toast} onPapers={id => setParams({ emp: id }, { replace: true })} />
      : <Papers access={access.data} toast={toast} first={params.get('emp')} />}
  </AppShell>
}

function NewIdFiles({ access, toast, onPapers }: { access: EmployeeManagementAccess; toast: (m: string) => void; onPapers: (id: string) => void }) {
  const { L, n } = usePrefs()
  const o = useOrg()
  const today = todayDhaka()
  const [f, setF] = useState({ hub: '', from: today.slice(0, 8) + '01', to: today })
  // the joining files the approval wrote (row security: Company Format holders who may approve). Each answer is kept with the filter it belongs to,
  // so a changed filter or a failed read never shows the previous list as if it were the new one.
  const key = `${f.hub}|${f.from}|${f.to}`
  const valid = !!f.from && !!f.to && f.from <= f.to
  const files = useLoad(async () => ({ key, rows: valid ? await lifecycle.records({ kind: 'joining', hub: f.hub || null, from: f.from, to: f.to }) : [] }), [key])
  const reqs = useLoad(() => newIdApi.requests(), [])
  const [sheet, setSheet] = useState<CompanyFormatPerson[] | null>(null)
  const [err, setErr] = useState('')
  const [pdfBusy, setPdfBusy] = useState(false)
  const pdfConfirm = useConfirm()
  const ready = valid && !files.loading && !files.error && files.data?.key === key && !reqs.error && !!reqs.data
  const rows = ready ? files.data!.rows : []
  // approved requests whose joining file this viewer may not read (a hub manager): the person and the papers are still reachable
  const day = (iso: string | null) => (iso ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date(iso)) : '')
  const approved = useMemo(() => (!ready ? [] : (reqs.data ?? []).filter(x => x.status === 'done' && !!x.employee_id && (!f.hub || x.hub_id === f.hub)
    && day(x.decided_at) >= f.from && day(x.decided_at) <= f.to && !rows.some(r => r.employee_id === x.employee_id))), [ready, reqs.data, rows, f.hub, f.from, f.to])
  const hubName = (id: string | null) => (id ? o.names.hub[id] ?? '' : '')

  async function company(ids: string[]) {
    setErr('')
    try {
      const people = (await Promise.all(ids.map(id => newIdApi.person(id)))).filter((p): p is CompanyFormatPerson => !!p)
      if (!people.length) throw new Error(L('কর্মীর তথ্য পাওয়া যায়নি', 'Employee not found'))
      setSheet(people)
    } catch (x) { setErr(lifeFriendly(x)) }
  }
  async function pdf(r: RecordFile) {
    if (!access.can.company_format || !ready || !rows.some(x => x.id === r.id) || pdfBusy) return
    setErr(''); setPdfBusy(true)
    try {
      const yes = await pdfConfirm.ask({ title: L('ব্যক্তিগত PDF ডাউনলোড', 'Private PDF download'),
        message: L('এই ফাইলে ব্যক্তিগত তথ্য থাকতে পারে। অনুমোদিত অফিসের কাজেই ব্যবহার করুন। ডাউনলোডের পর ফাইলটি সিস্টেমের নিয়ন্ত্রণের বাইরে থাকবে।', 'This file may contain private data. Use it only for approved office work. Once downloaded it is outside system control.'),
        ok: L('ডাউনলোড', 'Download'), cancel: L('না', 'Cancel') })
      if (!yes) return
      const { approvedJoiningPdf } = await import('../../lib/approvedJoiningPdf')
      download(await approvedJoiningPdf(r), 'XZM-approved-new-id.pdf')
      toast(L('PDF তৈরি হয়েছে', 'PDF generated'))
    } catch (x) { setErr(lifeFriendly(x)) } finally { setPdfBusy(false) }
  }
  async function share(r: RecordFile) {
    const how = await shareFile(recordBlob(r), r.file_name, r.title)
    if (how === 'downloaded') toast(L('এই ডিভাইসে শেয়ার নেই — ফাইলটি ডাউনলোড হয়েছে', 'No share sheet here — the file was downloaded'))
  }
  return <>
    {pdfConfirm.node}
    <section className="da-filters panel">
      <Field label={L('হাব', 'Hub')}><Combo value={f.hub} onChange={hub => setF({ ...f, hub })} options={access.scope.hubs.map(h => ({ value: h.id, label: o.names.hub[h.id] ?? h.name }))} placeholder={L('সব হাব', 'All hubs')} /></Field>
      <Field label={L('তারিখ থেকে', 'From')}><input type="date" value={f.from} max={f.to || today} onChange={e => setF({ ...f, from: e.target.value })} /></Field>
      <Field label={L('তারিখ পর্যন্ত', 'To')}><input type="date" value={f.to} min={f.from} max={today} onChange={e => setF({ ...f, to: e.target.value })} /></Field>
    </section>
    {err && <p className="da-error" role="alert">{err}</p>}
    <section className="panel">
      <div className="da-bar"><h2 style={{ margin: 0 }}>{L('অনুমোদিত নতুন আইডি', 'Approved New IDs')} <span className="count-pill">{n(rows.length + approved.length)}</span></h2>
        {access.can.company_format && rows.length > 0 && <button type="button" className="secondary" onClick={() => void company(rows.map(r => r.employee_id))}>
          <Icon name="xls" size={16} />{L('সবার Company Format Excel', 'Company Format Excel for all')}</button>}</div>
      {!valid ? <p className="da-error" role="alert">{L('তারিখের সীমা ঠিক করুন।', 'Choose a valid date range.')}</p>
        : files.error || reqs.error ? <p className="da-error" role="alert">{lifeFriendly(files.error || reqs.error)} <button type="button" onClick={() => { void files.reload(); void reqs.reload() }}>{L('আবার চেষ্টা করুন', 'Retry')}</button></p>
        : !ready ? <p className="muted" role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
        : !rows.length && !approved.length ? <p className="muted">{L('এই সময়ে কোনো অনুমোদিত নতুন আইডি নেই।', 'No approved New ID in this period.')}</p>
        : <ul className="idf-list">
          {rows.map(r => <li key={r.id} className="idf-row">
            <div><b>{r.employee_name}</b>{r.employee_code && <span className="muted"> · ID {r.employee_code}</span>}
              <div className="muted small">{r.record_no} · {hubName(r.hub_id)} · {dmy(r.action_date)} · {L('অবস্থা:', 'Status:')} {EMP_STATUS[r.employee_status as keyof typeof EMP_STATUS]?.[0] ?? r.employee_status}</div></div>
            <span className="acts">
              <button type="button" className="secondary sm" onClick={() => download(recordBlob(r), r.file_name)}><Icon name="save" size={14} />{L('ফাইল', 'File')}</button>
              <button type="button" className="secondary sm" onClick={() => void share(r)}><Icon name="out" size={14} />{L('শেয়ার', 'Share')}</button>
              {access.can.company_format && <button type="button" className="sm" onClick={() => void company([r.employee_id])}><Icon name="xls" size={14} />Company Format</button>}
              {access.can.company_format && <button type="button" className="secondary sm" disabled={pdfBusy} onClick={() => void pdf(r)}><Icon name="save" size={14} />{L('PDF ডাউনলোড', 'PDF Download')}</button>}
              <button type="button" className="secondary sm" onClick={() => onPapers(r.employee_id)}><Icon name="file" size={14} />{L('কাগজপত্র', 'Papers')}</button>
            </span></li>)}
          {approved.map(x => <li key={x.id} className="idf-row">
            <div><b>{x.data?.full_name ?? '—'}</b>{x.result && <span className="muted"> · ID {x.result}</span>}
              <div className="muted small">{x.request_no} · {hubName(x.hub_id)} · {dmy(x.decided_at ?? x.created_at)}</div></div>
            <span className="acts">
              <Link className="btn-ghost" to={`${HOME}/new/${x.employee_id}`}>{L('আবেদন', 'Application')}</Link>
              <button type="button" className="secondary sm" onClick={() => onPapers(x.employee_id!)}><Icon name="file" size={14} />{L('কাগজপত্র', 'Papers')}</button>
            </span></li>)}
        </ul>}
      {!access.can.company_format && <p className="muted small">{L('কোম্পানি ফরম্যাটের Excel শুধু জোনাল ম্যানেজমেন্ট নামাতে পারেন।', 'The company-format Excel is for zonal management only.')}</p>}
    </section>
    {sheet && <CompanyFormatDialog people={sheet} action="add_new" title={L('নতুন আইডি — Company Format Excel', 'New ID — Company Format Excel')} access={access} onClose={() => setSheet(null)} downloadOnly />}
  </>
}

function Papers({ access, toast, first }: { access: EmployeeManagementAccess; toast: (m: string) => void; first: string | null }) {
  const { L } = usePrefs()
  const o = useOrg()
  const [hub, setHub] = useState(access.scope.hubs.length === 1 ? access.scope.hubs[0].id : '')
  const [emp, setEmp] = useState(first ?? '')
  const [busy, setBusy] = useState(''); const [err, setErr] = useState('')
  const one = useLoad(async () => (first ? newIdApi.person(first) : null), [first])
  useEffect(() => { if (one.data?.hub_id) { setHub(one.data.hub_id); setEmp(one.data.id) } }, [one.data])
  const people = useLoad(() => (hub ? newIdApi.hubPeople(hub) : Promise.resolve([] as CompanyFormatPerson[])), [hub])
  const papers = useLoad(async () => ({ emp, list: emp ? await newIdApi.papers(emp) : [] as EmpDocument[] }), [emp])
  const list = papers.data?.emp === emp ? papers.data.list : []
  const who = (people.data ?? []).find(p => p.id === emp) ?? (one.data?.id === emp ? one.data : null)

  async function blobOf(d: EmpDocument, what: 'download' | 'share'): Promise<Blob> {
    const res = await fetch(await newIdApi.paperUrl(d.storage_path, what))
    if (!res.ok) throw new Error(L('ফাইলটি খোলা গেল না', 'Could not open the file'))
    return res.blob()
  }
  const [view, setView] = useState<{ doc: EmpDocument; url: string } | null>(null)
  const confirm = useConfirm()
  async function act(d: EmpDocument, what: 'view' | 'download' | 'share') {
    setErr(''); setBusy(d.id + what)
    try {
      // shown inside the app (a new window after a wait is blocked on phones); the link lasts two minutes
      if (what === 'view') { setView({ doc: d, url: await newIdApi.paperUrl(d.storage_path) }); return }
      // an identity paper leaves the app only after the person says so, knowing it will sit outside the system's control
      if (SENSITIVE.includes(d.doc_type) && !(await confirm.ask({ title: L('পরিচয়পত্রের ছবি বাইরে যাচ্ছে', 'An identity paper is leaving the app'), danger: true,
        message: L('এটি গোপনীয় কাগজ। ডাউনলোড বা শেয়ার করলে ফাইলটি এই সিস্টেমের নিয়ন্ত্রণের বাইরে চলে যাবে। শুধু অফিসের অনুমোদিত কাজে ব্যবহার করুন।',
          'This paper is private. Once downloaded or shared, the file is outside this system\'s control. Use it for approved office work only.'),
        rows: [[L('কর্মী', 'Employee'), who?.full_name ?? ''], [L('কাগজ', 'Paper'), DOC_TYPE[d.doc_type] ?? d.doc_type]],
        ok: what === 'share' ? L('হ্যাঁ, শেয়ার করুন', 'Yes, share') : L('হ্যাঁ, ডাউনলোড করুন', 'Yes, download'), cancel: L('না', 'No') }))) return
      const blob = await blobOf(d, what)
      const name = `${who?.employee_code ?? who?.full_name ?? 'employee'}-${d.doc_type}-${d.file_name}`.replace(/[^\w.\-]+/g, '_')
      if (what === 'download') download(blob, name)
      else if (await shareFile(blob, name, DOC_TYPE[d.doc_type] ?? d.doc_type) === 'downloaded') toast(L('এই ডিভাইসে শেয়ার নেই — ফাইলটি ডাউনলোড হয়েছে', 'No share sheet here — the file was downloaded'))
    } catch (x) { setErr(newIdFriendly(x)) } finally { setBusy('') }
  }
  return <>
    <section className="da-filters panel">
      <Field label={L('হাব', 'Hub')}><Combo value={hub} onChange={v => { setHub(v); setEmp('') }} options={access.scope.hubs.map(h => ({ value: h.id, label: o.names.hub[h.id] ?? h.name }))} placeholder={L('হাব বেছে নিন', 'Choose a hub')} /></Field>
      <Field label={L('কর্মী', 'Employee')}><Combo value={emp} onChange={setEmp} placeholder={hub ? L('নাম, আইডি বা মোবাইল', 'Name, ID or phone') : L('আগে হাব বাছুন', 'Choose a hub first')}
        options={(people.data ?? []).map(p => ({ value: p.id, label: p.full_name, sub: [p.employee_code ? `#${p.employee_code}` : '', EMP_STATUS[p.status]?.[0] ?? ''].filter(Boolean).join(' · '), keywords: p.mobile ?? '' }))} /></Field>
    </section>
    {err && <p className="da-error" role="alert">{err}</p>}
    {emp && <section className="panel">
      <div className="da-bar"><h2 style={{ margin: 0 }}>{who?.full_name ?? ''} {who?.employee_code && <span className="muted">· ID {who.employee_code}</span>}</h2>
        <Link className="btn-ghost" to={`/app/employee/profile/${emp}`}>{L('প্রোফাইল', 'Profile')}</Link></div>
      {papers.loading ? <p className="muted" role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
        : papers.error ? <p className="da-error" role="alert">{newIdFriendly(papers.error)}</p>
        : !list.length ? <p className="muted">{L('এই কর্মীর কোনো কাগজ নেই, অথবা দেখার অনুমতি নেই (পরিচয়পত্রের ছবি দেখতে আলাদা অনুমতি লাগে)।', 'No papers for this person, or none you may open (identity photos need their own permission).')}</p>
        : <ul className="idf-list">{list.map((d, i) => { const older = list.slice(0, i).some(x => x.doc_type === d.doc_type)
          return <li key={d.id} className="idf-row">
            <div><b>{DOC_TYPE[d.doc_type] ?? d.doc_type}</b> {SENSITIVE.includes(d.doc_type) && <Badge tone="warn">{L('গোপনীয়', 'Private')}</Badge>} {older && <Badge tone="neutral">{L('আগের সংস্করণ', 'Older version')}</Badge>}
              <div className="muted small">{d.file_name} · {dmy(d.created_at)} · {Math.max(1, Math.round(d.size_bytes / 1024))} KB</div></div>
            <span className="acts">
              <button type="button" className="secondary sm" disabled={!!busy} onClick={() => void act(d, 'view')}><Icon name="eye" size={14} />{L('দেখুন', 'View')}</button>
              <button type="button" className="secondary sm" disabled={!!busy} onClick={() => void act(d, 'download')}><Icon name="save" size={14} />{L('ডাউনলোড', 'Download')}</button>
              <button type="button" className="secondary sm" disabled={!!busy} onClick={() => void act(d, 'share')}><Icon name="out" size={14} />{L('শেয়ার', 'Share')}</button>
            </span></li> })}</ul>}
      {view && <Modal title={DOC_TYPE[view.doc.doc_type] ?? view.doc.doc_type} onClose={() => setView(null)} wide
        actions={<button type="button" className="secondary" onClick={() => setView(null)}>{L('বন্ধ করুন', 'Close')}</button>}>
        {view.doc.mime_type.startsWith('image/') ? <img src={view.url} alt={DOC_TYPE[view.doc.doc_type] ?? ''} style={{ maxWidth: '100%', borderRadius: 12 }} />
          : <p><a href={view.url} target="_blank" rel="noopener noreferrer">{L('PDF খুলুন', 'Open the PDF')}</a></p>}
      </Modal>}
      {confirm.node}
      <p className="muted small">{L('লিংক ২ মিনিট পর নিজে থেকেই বন্ধ হয়ে যায়; কোনো ফাইলের পাবলিক লিংক তৈরি হয় না।', 'Links stop working after 2 minutes; no public link is ever made.')}</p>
    </section>}
  </>
}
