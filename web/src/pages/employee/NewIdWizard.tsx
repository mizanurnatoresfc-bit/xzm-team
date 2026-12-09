// EM-358 — New ID Creation: the company's "New Admin & Rider ID" sheet asked in seven short steps, phone first.
// Steps 1–2 are kept on this device while typed; when step 2 is done the application is opened on the server (the existing
// draft application), and from then every step is saved there, so it can be finished later or on another device.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../auth/AuthProvider'
import { AppShell } from '../../components/AppShell'
import { DraftBar, Stepper, focusFirstInvalid, useConfirm, useDraft, useSteps } from '../../components/forms'
import { Icon } from '../../components/Icon'
import { Combo } from '../../components/inputs'
import { readDraft, removeDraft, writeDraft } from '../../lib/draft'
import { useEmployeeManagement } from '../../lib/employeeManagement'
import { APP_STATUS, DOC_TYPE, MISSING, dmy, todayDhaka, type EmpDocument } from '../../lib/hr'
import { APPROVAL_STEP, LAST_FORM_STEP, NEW_ID_STEPS, PAY_EXTRAS, approvalTrack, cleanPhone, firstBadStep, forDevice, missingStep, secretOf, stageOf, stepErrors,
  type Errors, type NewIdForm, type SecretPart, type StepCtx } from '../../lib/newId'
import { mergeForm, newIdApi, newIdFriendly, pickBoxes, type Boxes, type Loaded } from '../../lib/newIdApi'
import { usePrefs } from '../../lib/prefs'
import { shrinkImage } from '../../lib/shrinkImage'
import { customFields } from '../../lib/staffAdmin'
import { duplicates } from '../../lib/validate'
import { Badge, Field, useLoad, useToast } from '../accounts/ui'
import { useOrg } from '../hr/common'
import './id-files.css'

const HOME = '/app/employee/id-files'
const draftKey = (id?: string) => `employee.new-id.${id ?? 'new'}`

export function NewIdWizard() {
  const { id } = useParams()
  const { L } = usePrefs()
  const { session } = useAuth()
  const me = session?.user.id
  const access = useEmployeeManagement()
  const base = useLoad(async () => ({ boxes: await customFields(), myEmployee: await newIdApi.myEmployeeId() }), [])
  // the answer is kept with the id it belongs to, so a page opened for another application never shows the previous one
  const got = useLoad(async () => {
    const value = id && base.data ? await newIdApi.load(id, me, zone => pickBoxes(base.data!.boxes, zone)) : null
    // what this device kept from before the last save on the server is stale (the work may have gone on elsewhere): the server's copy wins
    if (value && me) { const k = `${me}:${draftKey(id)}`, kept = readDraft<NewIdForm>(k); if (kept && kept.at < Date.parse(value.employee.updated_at)) removeDraft(k) }
    return { id, value }
  }, [id, me, !!base.data])
  const data = got.data?.id === id ? got.data?.value ?? null : null
  const title = L('নতুন আইডি খোলা', 'New ID creation')
  const shell = (body: ReactNode) => <AppShell title={title} subtitle={L('কর্মী আইডি ও ফাইল ব্যবস্থাপনা', 'Employee ID & Files Management')}
    actions={<Link className="btn-ghost" to={HOME}>{L('← ফিরে যান', '← Back')}</Link>}>{body}</AppShell>

  if (access.error || base.error || got.error) return shell(<p className="da-error" role="alert">{newIdFriendly(access.error || base.error || got.error)}</p>)
  if (!access.data || !base.data || (id && (got.loading || got.data?.id !== id))) return shell(<p className="muted" role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>)
  if (id && !data) return shell(<p className="da-error" role="alert">{L('আবেদনটি পাওয়া যায়নি, অথবা দেখার অনুমতি নেই।', 'Application not found, or you may not see it.')}</p>)

  const app = data?.application
  const open = !id || (!!data?.mine && (!app || app.status === 'draft' || app.status === 'returned'))
  if (!open && data) return shell(<StatusView data={data} boxes={base.data.boxes} canDecide={access.data.can.decide_requests} canFormat={access.data.can.company_format}
    onChanged={() => void got.reload()} />)
  if (!access.data.can.request_new) return shell(<p className="da-error" role="alert">{L('নতুন আইডির আবেদন করার অনুমতি আপনার নেই।', 'You may not open a New ID application.')}</p>)
  return shell(<WizardForm key={id ?? 'new'} id={id} loaded={data} allBoxes={base.data.boxes} myEmployee={base.data.myEmployee}
    hubIds={access.data.scope.hubs.map(h => h.id)} onSent={() => void got.reload()} />)
}

function WizardForm({ id, loaded, allBoxes, myEmployee, hubIds, onSent }: { id?: string; loaded: Loaded | null; allBoxes: Awaited<ReturnType<typeof customFields>>
  myEmployee: string | null; hubIds: string[]; onSent: () => void }) {
  const { L, n } = usePrefs()
  const { session } = useAuth()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const o = useOrg()
  const today = todayDhaka()
  const { toast, node } = useToast()
  const confirm = useConfirm()
  const [first] = useState(() => mergeForm(today, loaded?.form ?? (hubIds.length === 1 ? { hub: hubIds[0] } : {})))
  // the device keeps only what is not private; identity, date of birth, address and pay stay in memory until the step is saved on the server
  const draft = useDraft<NewIdForm>(draftKey(id), forDevice(first))
  const [secret, setSecret] = useState<SecretPart>(() => secretOf(first))
  const f = useMemo<NewIdForm>(() => ({ ...draft.value, ...secret }), [draft.value, secret])
  const update = (fn: (p: NewIdForm) => NewIdForm) => { const to = fn(f); setSecret(secretOf(to)); draft.setValue(forDevice(to)) }
  const set = <K extends keyof NewIdForm>(k: K, v: NewIdForm[K]) => update(p => ({ ...p, [k]: v }))
  const steps = useSteps(NEW_ID_STEPS.length)
  const body = useRef<HTMLDivElement>(null)
  const [tried, setTried] = useState<Set<number>>(new Set())
  const [busy, setBusy] = useState(''); const [err, setErr] = useState('')
  const [gaps, setGaps] = useState<string[]>([])
  const [papers, setPapers] = useState<EmpDocument[]>(loaded?.documents ?? [])
  const values = useRef(loaded?.values ?? [])

  const hubs = (o.data?.hubs ?? []).filter(h => hubIds.includes(h.id))
  const zone = hubs.find(h => h.id === f.hub)?.zone_id ?? null
  const boxes: Boxes = useMemo(() => pickBoxes(allBoxes, zone), [allBoxes, zone])
  const position = o.data?.positions.find(p => p.id === f.position)
  const admin = position?.employee_category === 'official'
  const managers = useLoad(() => newIdApi.managers(f.hub).catch(() => []), [f.hub])
  const dups = useLoad(async () => (/^01[3-9][0-9]{8}$/.test(cleanPhone(f.mobile)) ? (await duplicates.employeeByMobile(f.mobile)).filter(d => d.id !== id && d.status !== 'rejected') : []), [cleanPhone(f.mobile), id])
  const departments = o.data?.departments ?? []
  const askDepartment = !!position && !position.department_id && departments.length > 0
  const ctx: StepCtx = { admin, managers: (managers.data?.length ?? 0) > 0, askDepartment, docs: new Set(papers.map(p => p.doc_type)), blood: !!boxes.blood, today }
  const errors: Errors = { ...stepErrors(steps.step, f, ctx), ...(steps.step === 1 && dups.data?.length ? { mobile: L('এই মোবাইল নম্বরে আগে থেকেই একজন কর্মী বা আবেদন আছে', 'A person or application already uses this number') } : {}) }
  const show = tried.has(steps.step)
  const E = (k: string) => (show ? errors[k] ?? null : null)

  // a new person usually reports to whoever opens the application
  useEffect(() => {
    if (!f.manager && myEmployee && managers.data?.some(m => m.id === myEmployee)) set('manager', myEmployee)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [managers.data, myEmployee])
  // coming back to an unfinished application: open it where the work stopped
  const placed = useRef(false)
  useEffect(() => {
    if (placed.current || !o.data) return
    placed.current = true
    const asked = Number(params.get('step'))
    const bad = firstBadStep(f, ctx)
    const to = asked >= 1 && asked <= LAST_FORM_STEP + 1 ? asked - 1 : id ? (bad < 0 ? LAST_FORM_STEP : bad) : 0
    for (let i = 0; i <= Math.min(to, id ? LAST_FORM_STEP : 1); i++) steps.go(i)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.data])
  useEffect(() => { body.current?.scrollIntoView({ block: 'start' }) }, [steps.step])

  const names = { position: position?.name ?? '', hub: (o.data?.hubs ?? []).find(h => h.id === f.hub)?.name ?? '' }
  const department = position?.department_id || f.department || (departments.length === 1 ? departments[0].id : null)

  async function persist(): Promise<string | null> {
    if (id) { await newIdApi.save(id, f, department, boxes, values.current); return id }
    if (steps.step < 1) return null
    const made = await newIdApi.open(f, department)
    if (session) { writeDraft(`${session.user.id}:${draftKey(made)}`, forDevice(f)); removeDraft(`${session.user.id}:${draftKey()}`) }
    await newIdApi.save(made, f, department, boxes, [])
    return made
  }

  async function next() {
    setErr(''); setTried(t => new Set(t).add(steps.step))
    if (Object.keys(errors).length) { window.setTimeout(() => focusFirstInvalid(body.current), 30); return }
    setBusy('save')
    try {
      const saved = await persist()
      if (saved && !id) { draft.clear(); nav(`${HOME}/new/${saved}?step=${steps.step + 2}`, { replace: true }); return }
      steps.next()
    } catch (x) { setErr(newIdFriendly(x)) } finally { setBusy('') }
  }
  async function back() {
    setErr('')
    if (id) { setBusy('save'); try { await newIdApi.save(id, f, department, boxes, values.current) } catch { /* the typing stays in the draft on this device */ } finally { setBusy('') } }
    steps.back()
  }

  async function upload(type: string, file: File | undefined) {
    if (!file || !id) return
    setErr(''); setBusy(type)
    try {
      await newIdApi.uploadPaper(id, type, await shrinkImage(file))
      setPapers(await newIdApi.papers(id))
      toast(L(`${DOC_TYPE[type] ?? type} সেভ হয়েছে`, 'Saved'))
    } catch (x) { setErr(newIdFriendly(x)) } finally { setBusy('') }
  }

  async function submit() {
    setErr(''); setGaps([]); setTried(new Set([0, 1, 2, 3, 4, 5]))
    const bad = firstBadStep(f, ctx)
    if (bad >= 0) { steps.go(bad); window.setTimeout(() => focusFirstInvalid(body.current), 60); return }
    if (!id) return
    setBusy('submit')
    try {
      await newIdApi.save(id, f, department, boxes, values.current)
      // the database's own list of what an ID needs; the salary line is written in the next call
      const missing = (await newIdApi.missing(id)).filter(x => x !== 'basic_salary')
      if (missing.length) { setGaps(missing); return }
      const yes = await confirm.ask({ title: L('জমা দেওয়ার আগে দেখে নিন', 'Check before sending'), ok: L('হ্যাঁ, আবেদন জমা দিন', 'Yes, send'),
        message: L('জমা দিলে আবেদনটি জোনাল ম্যানেজারের কাছে যাবে। অনুমোদন না হওয়া পর্যন্ত আইডি চালু হবে না।', 'The application goes to the zonal manager. No ID is active until it is approved.'),
        rows: [[L('নাম', 'Name'), f.full_name], [L('মোবাইল', 'Mobile'), cleanPhone(f.mobile)], [L('হাব', 'Hub'), names.hub], [L('পদবি', 'Post'), names.position],
          ['Basic', f.basic], [L('কারণ', 'Reason'), f.reason]] })
      if (!yes) return
      const done = await newIdApi.submit(id, f, names, loaded?.salary ?? null)
      draft.clear()
      toast(L(`আবেদন জমা হয়েছে · ${done.request.request_no}`, `Sent · ${done.request.request_no}`))
      onSent()
    } catch (x) { setErr(newIdFriendly(x)) } finally { setBusy('') }
  }

  const gapLabel = (x: string) => (x.startsWith('document:') ? DOC_TYPE[x.slice(9)] ?? x : x === 'reporting_manager' ? 'রিপোর্টিং ম্যানেজার' : MISSING[x] ?? x.replace(/^field:/, ''))
  const paper = (type: string) => papers.find(p => p.doc_type === type)
  const money = (k: 'basic' | 'conveyance' | 'commission', label: string, required = false) =>
    <Field label={label} required={required} error={E(k)} hint={required ? L('জানা না থাকলে ফাঁকা নয় — 0 লিখুন', 'Type 0 when there is none') : L('জানা না থাকলে ফাঁকা রাখুন', 'Leave empty when not known')}>
      <input inputMode="decimal" value={f[k]} disabled={!!loaded?.salary} onChange={e => set(k, e.target.value)} placeholder="0" /></Field>
  const returned = loaded?.application?.status === 'returned' ? loaded.application.review_note : null

  return <div className="nid">
    {node}
    {returned && <p className="notice" role="status"><b>{L('সংশোধনের জন্য ফেরত এসেছে:', 'Sent back for correction:')}</b> {returned}</p>}
    <Stepper titles={NEW_ID_STEPS.map(s => L(s[0], s[1]))} step={steps.step} reached={Math.min(steps.reached, LAST_FORM_STEP)}
      onGo={i => { if (i < steps.step) steps.go(i) }} />
    <section className="panel nid-step" ref={body} key={steps.step}>
      <h2>{n(steps.step + 1)}. {L(...NEW_ID_STEPS[steps.step])}</h2>

      {steps.step === 0 && <div className="hr-form nid-form">
        <Field label={L('হাবের নাম', 'Hub Name')} required error={E('hub')}><Combo value={f.hub} onChange={v => update(p => ({ ...p, hub: v, manager: '' }))}
          options={hubs.map(h => ({ value: h.id, label: h.name }))} placeholder={L('হাব বেছে নিন', 'Choose a hub')} /></Field>
        <Field label={L('পদবি (Designation)', 'Designation')} required error={E('position')}><Combo value={f.position} onChange={v => set('position', v)}
          options={(o.data?.positions ?? []).filter(p => !p.archived_at).map(p => ({ value: p.id, label: p.name, sub: p.employee_category === 'official' ? 'Admin' : 'Rider / Staff' }))}
          placeholder={L('পদবি বেছে নিন', 'Choose a post')} /></Field>
        {position && <p className="nid-kind"><Badge tone={admin ? 'info' : 'ok'}>{admin ? 'Admin' : 'Rider / Staff'}</Badge>
          <span className="muted small">{admin ? L('অ্যাডমিন পদ — পরের ধাপে Gmail লাগবে', 'Admin post — Gmail is asked next') : L('রাইডার / স্টাফ পদ — Gmail লাগবে না', 'Rider / staff post — no Gmail')}</span></p>}
        {askDepartment && <Field label={L('বিভাগ', 'Department')} required error={E('department')}><select value={f.department} onChange={e => set('department', e.target.value)}>
          <option value="">—</option>{departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>}
        <Field label={L('যোগদানের তারিখ', 'Joining date')} required error={E('joining_date')}><input type="date" value={f.joining_date} onChange={e => set('joining_date', e.target.value)} /></Field>
        {(managers.data?.length ?? 0) > 0 && <Field label={L('রিপোর্টিং ম্যানেজার', 'Reporting manager')} required error={E('manager')}><Combo value={f.manager} onChange={v => set('manager', v)}
          options={(managers.data ?? []).map(m => ({ value: m.id, label: m.full_name, sub: m.employee_code ? `#${m.employee_code}` : undefined }))} placeholder={L('বেছে নিন', 'Choose')} /></Field>}
      </div>}

      {steps.step === 1 && <div className="hr-form nid-form">
        <Field label={L('নাম (Name)', 'Name')} required error={E('full_name')}><input autoComplete="off" value={f.full_name} onChange={e => set('full_name', e.target.value)} placeholder="Md. Rahim Uddin" /></Field>
        <Field label={L('ফোন নম্বর', 'Phone Number')} required error={E('mobile')}><input type="tel" inputMode="numeric" autoComplete="off" value={f.mobile} onChange={e => set('mobile', e.target.value)} placeholder="01XXXXXXXXX" /></Field>
        <Field label={L('বিকল্প ফোন নম্বর', 'Alternative Phone Number')} required error={E('alt_mobile')}><input type="tel" inputMode="numeric" autoComplete="off" value={f.alt_mobile} onChange={e => set('alt_mobile', e.target.value)} placeholder="01XXXXXXXXX" /></Field>
        {(admin || f.email) && <Field label="Gmail (Only for Admin)" required={admin} error={E('email')}><input type="email" inputMode="email" autoComplete="off" value={f.email} onChange={e => set('email', e.target.value)} placeholder="name@gmail.com" /></Field>}
        {boxes.blood && <Field label={L('রক্তের গ্রুপ', 'Blood Group')} required error={E('blood_group')}><select value={f.blood_group} onChange={e => set('blood_group', e.target.value)}>
          <option value="">—</option>{boxes.blood.options.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}</select></Field>}
        <Field label={L('জন্মতারিখ', 'Date Of Birth')} required error={E('date_of_birth')}><input type="date" max={today} value={f.date_of_birth} onChange={e => set('date_of_birth', e.target.value)} /></Field>
        <Field wide label={L('স্থায়ী ঠিকানা', 'Permanent Address')} required error={E('permanent_address')}><textarea rows={3} value={f.permanent_address} onChange={e => set('permanent_address', e.target.value)} /></Field>
      </div>}

      {steps.step === 2 && <div className="hr-form nid-form">
        <RefPicker f={f} set={update} error={E('ref_name')} />
        <div className="da-field wide"><span>{L('পরিচয়পত্র', 'Identity paper')}</span>
          <div className="nid-pills" role="group">{(['nid', 'birth'] as const).map(k => <button key={k} type="button" className={`chip-toggle${f.identity === k ? ' on' : ''}`} aria-pressed={f.identity === k}
            onClick={() => set('identity', k)}>{k === 'nid' ? 'NID' : L('জন্ম নিবন্ধন', 'Birth Certificate')}</button>)}</div></div>
        <Field label={f.identity === 'nid' ? L('এনআইডি নম্বর', 'NID Number') : L('জন্ম নিবন্ধন নম্বর', 'Birth Certificate Number')} required error={E('nid_number')}
          hint={L('একই নম্বরে আরেকটি আবেদন থাকলে সেভ হবে না', 'A number that is already on file is refused')}>
          <input inputMode="numeric" autoComplete="off" value={f.nid_number} onChange={e => set('nid_number', e.target.value.replace(/[^0-9০-৯]/g, ''))} /></Field>
      </div>}

      {steps.step === 3 && <>
        <p className="muted small">{L('ছবিগুলো ব্যক্তিগত ভান্ডারে থাকে; অনুমতি থাকা ব্যক্তিই অল্প সময়ের লিংকে দেখতে পারেন।', 'Photos stay in private storage; only allowed people open them, through short-lived links.')}</p>
        <div className="nid-papers">
          <PaperTile type="photo" label={L('কর্মীর ছবি', 'Employee Picture')} doc={paper('photo')} busy={busy === 'photo'} error={E('photo')} onPick={x => void upload('photo', x)} />
          {f.identity === 'nid' ? <>
            <PaperTile type="nid_front" label={L('এনআইডি — সামনে', 'NID Front Picture')} doc={paper('nid_front')} busy={busy === 'nid_front'} error={E('nid_front')} onPick={x => void upload('nid_front', x)} />
            <PaperTile type="nid_back" label={L('এনআইডি — পেছনে', 'NID Back Picture')} doc={paper('nid_back')} busy={busy === 'nid_back'} error={E('nid_back')} onPick={x => void upload('nid_back', x)} />
          </> : <PaperTile type="birth_certificate" label={L('জন্ম নিবন্ধনের ছবি', 'Birth Certificate Picture')} doc={paper('birth_certificate')} busy={busy === 'birth_certificate'}
            error={E('birth_certificate')} onPick={x => void upload('birth_certificate', x)} />}
        </div></>}

      {steps.step === 4 && <>
        {loaded?.salary && <p className="notice">{L('বেতনের প্রস্তাব আগেই সেভ হয়েছে — বদলাতে হলে অনুমোদনকারীকে জানান।', 'The salary proposal is already saved — ask the approver to change it.')}</p>}
        <div className="hr-form nid-form nid-pay">
          {money('basic', 'Basic', true)}
          <PayExtra x={PAY_EXTRAS[0]} f={f} set={update} error={E('extras.phn_bill')} box={!!boxes.extras.phn_bill} />
          {money('conveyance', 'Conveyance')}
          {money('commission', 'Commission')}
          {PAY_EXTRAS.slice(1).map(x => <PayExtra key={x.key} x={x} f={f} set={update} error={E(`extras.${x.key}`)} box={!!boxes.extras[x.key]} />)}
        </div>
        <p className="muted small">{L('ফাঁকা = এখনো জানা নেই; 0 = নেই। পদ অনুযায়ী যেটা প্রযোজ্য সেটাই লিখুন। বেতনের ঘর জমা দেওয়ার সময় সেভ হয় — মাঝপথে পাতা বন্ধ করলে এই ধাপ আবার লিখতে হবে।',
          'Empty = not known yet; 0 = none. Pay is saved when the application is sent — if the page is closed before that, this step is typed again.')}</p></>}

      {steps.step === 5 && <>
        <div className="hr-form nid-form">
          <Field wide label={L('কারণ (Reason)', 'Reason')} required error={E('reason')}><textarea rows={2} value={f.reason} onChange={e => set('reason', e.target.value)} placeholder={L('যেমন: নতুন রুটে রাইডার দরকার', 'e.g. a rider is needed for a new route')} /></Field>
          <Field wide label={L('মন্তব্য (Remarks)', 'Remarks')}><textarea rows={2} value={f.remarks} onChange={e => set('remarks', e.target.value)} /></Field>
        </div>
        <h3>{L('সারসংক্ষেপ', 'Summary')}</h3>
        <dl className="nid-sum">
          {([[0, L('হাব ও পদবি', 'Hub & post'), `${names.hub} · ${names.position}${position ? ` (${admin ? 'Admin' : 'Rider / Staff'})` : ''}`],
            [1, L('ব্যক্তি', 'Person'), `${f.full_name} · ${cleanPhone(f.mobile)} · ${cleanPhone(f.alt_mobile)}${f.email ? ` · ${f.email}` : ''} · ${dmy(f.date_of_birth)}`],
            [1, L('ঠিকানা', 'Address'), f.permanent_address],
            [2, L('রেফারেন্স ও পরিচয়', 'Reference & identity'), `${f.ref_name}${f.ref_code ? ` (ID: ${f.ref_code})` : ''} · ${f.identity === 'nid' ? 'NID' : 'Birth Certificate'} ${f.nid_number}`],
            [3, L('ছবি ও কাগজ', 'Photos'), papers.length ? [...new Set(papers.map(p => DOC_TYPE[p.doc_type] ?? p.doc_type))].join(', ') : '—'],
            [4, L('বেতন', 'Pay'), [`Basic ${f.basic || '—'}`, `Conveyance ${f.conveyance || '—'}`, `Commission ${f.commission || '—'}`,
              ...PAY_EXTRAS.map(x => `${x.head} ${f.extras[x.key] || '—'}`)].join(' · ')],
          ] as Array<[number, string, string]>).map(([step, k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd>
            <button type="button" className="link" onClick={() => steps.go(step)}>{L('বদলান', 'Edit')}</button></div>)}
        </dl>
        {gaps.length > 0 && <div className="da-error" role="alert"><b>{L('জমা দিতে আরও লাগবে:', 'Still needed:')}</b>
          <ul>{gaps.map(g => <li key={g}>{gapLabel(g)}{g === 'department' && !departments.length ? L(' — এই পদের বিভাগ ঠিক করা নেই; “প্রতিষ্ঠান” পাতায় পদবির বিভাগ বসাতে হবে', ' — this post has no department; set it on the Organisation page') : ''} <button type="button" className="link" onClick={() => steps.go(missingStep(g))}>{L(`ধাপ ${n(missingStep(g) + 1)}-এ যান`, `Go to step ${missingStep(g) + 1}`)}</button></li>)}</ul></div>}
      </>}
      {err && <p className="da-error" role="alert">{err}</p>}
    </section>
    <DraftBar draft={{ ...draft, discard: () => { draft.discard(); setSecret(secretOf(first)); setTried(new Set()); if (!id) steps.go(0) } }} />
    {id && <p className="muted small nid-saved" role="status">{L('✓ প্রতিটি ধাপ সার্ভারে সেভ হয় — পরে বা অন্য ফোন থেকেও শেষ করা যাবে। পরিচয় নম্বর, ঠিকানা ও বেতনের ঘর এই ফোনে জমা থাকে না।', '✓ Each step is saved on the server — finish later or from another device. Identity, address and pay are never kept on this phone.')}</p>}
    <div className="nid-actions">
      {steps.first ? <Link className="btn-ghost" to={HOME}>{L('বাতিল', 'Cancel')}</Link>
        : <button type="button" className="secondary" disabled={!!busy} onClick={() => void back()}>{L('← আগের ধাপ', '← Back')}</button>}
      {steps.step < LAST_FORM_STEP
        ? <button type="button" disabled={!!busy} onClick={() => void next()}>{busy === 'save' ? L('সেভ হচ্ছে…', 'Saving…') : L('সেভ করে পরের ধাপ →', 'Save & next →')}</button>
        : <button type="button" disabled={!!busy} onClick={() => void submit()}><Icon name="check" size={16} />{busy === 'submit' ? L('জমা হচ্ছে…', 'Sending…') : L('আবেদন জমা দিন', 'Submit application')}</button>}
    </div>
    {confirm.node}
  </div>
}

function RefPicker({ f, set, error }: { f: NewIdForm; set: (fn: (p: NewIdForm) => NewIdForm) => void; error: string | null }) {
  const { L } = usePrefs()
  const [busy, setBusy] = useState(false); const [note, setNote] = useState('')
  async function find() {
    const code = f.ref_code.trim(); if (!code) return
    setBusy(true); setNote('')
    try {
      const hit = await newIdApi.lookupReference(code)
      if (hit) set(p => ({ ...p, ref_id: hit.id, ref_name: hit.full_name, ref_code: hit.employee_code }))
      else { set(p => ({ ...p, ref_id: '' })); setNote(L('এই আইডিতে কাউকে পাওয়া যায়নি — নাম হাতে লিখুন।', 'Nobody has this ID — type the name.')) }
    } catch (x) { setNote(newIdFriendly(x)) } finally { setBusy(false) }
  }
  return <>
    <Field label={L('রেফারেন্সের আইডি', 'Reference ID')} hint={note || L('আইডি লিখে “খুঁজুন” চাপলে নাম নিজে বসবে', 'Type the ID and press Find')}>
      <span className="nid-find"><input inputMode="numeric" autoComplete="off" value={f.ref_code} onChange={e => set(p => ({ ...p, ref_code: e.target.value, ref_id: '' }))} />
        <button type="button" className="secondary" disabled={busy || !f.ref_code.trim()} onClick={() => void find()}>{busy ? '…' : L('খুঁজুন', 'Find')}</button></span></Field>
    <Field label={L('রেফারেন্সের নাম', 'Reference Name')} required error={error} note={f.ref_id ? L('(তালিকা থেকে মিলেছে)', '(matched)') : undefined}>
      <input autoComplete="off" value={f.ref_name} readOnly={!!f.ref_id} onChange={e => set(p => ({ ...p, ref_name: e.target.value }))} /></Field>
  </>
}

function PayExtra({ x, f, set, error, box }: { x: (typeof PAY_EXTRAS)[number]; f: NewIdForm; set: (fn: (p: NewIdForm) => NewIdForm) => void; error: string | null; box: boolean }) {
  const { L } = usePrefs()
  return <Field label={x.head} error={error} hint={box ? undefined : L('আবেদনের সাথে যাবে (প্রোফাইলে এর ঘর এখনো বানানো হয়নি)', 'Sent with the application (the profile has no box for it yet)')}>
    <input inputMode="decimal" value={f.extras[x.key] ?? ''} onChange={e => { const v = e.target.value; set(p => ({ ...p, extras: { ...p.extras, [x.key]: v } })) }} placeholder="0" /></Field>
}

/** One paper: a private preview (a link that lasts two minutes, asked only when the tile is shown) and a button to take or change the photo. */
function PaperTile({ type, label, doc, busy, error, onPick }: { type: string; label: string; doc?: EmpDocument; busy?: boolean; error?: string | null; onPick?: (f: File | undefined) => void }) {
  const { L } = usePrefs()
  const url = useLoad(async () => (doc && doc.mime_type.startsWith('image/') ? newIdApi.paperUrl(doc.storage_path).catch(() => null) : null), [doc?.storage_path])
  return <div className={`nid-paper${error ? ' bad' : ''}${doc ? ' has' : ''}`}>
    <div className="nid-paper-img">{url.data ? <img src={url.data} alt={label} /> : doc ? <Icon name="file" size={28} /> : <Icon name={type === 'photo' ? 'user' : 'file'} size={28} />}</div>
    <b>{label}</b>
    {doc ? <span className="small ok-text">✓ {L('জমা আছে', 'On file')}</span> : <span className="small muted">{L('এখনো দেওয়া হয়নি', 'Not given yet')}</span>}
    {onPick && <label className={`btn-file${busy ? ' busy' : ''}`}>
      <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={busy} onChange={e => { onPick(e.target.files?.[0]); e.target.value = '' }} />
      <Icon name="upload" size={16} />{busy ? L('আপলোড হচ্ছে…', 'Uploading…') : doc ? L('বদলান', 'Change') : L('ছবি তুলুন / বাছুন', 'Take / choose photo')}</label>}
    {error && <small className="field-err" role="alert">{error}</small>}
  </div>
}

/** Step 7 and the reviewer's view: what was sent, the papers the viewer is allowed to open, and where the application stands. */
function StatusView({ data, boxes, canDecide, canFormat, onChanged }: { data: Loaded; boxes: Awaited<ReturnType<typeof customFields>>; canDecide: boolean; canFormat: boolean; onChanged: () => void }) {
  const { L, n } = usePrefs()
  const o = useOrg()
  const today = todayDhaka()
  const { employee: e, application: app, request } = data
  const f = mergeForm(today, data.form)
  const stage = stageOf(app?.status, request?.status, e.status)
  const track = approvalTrack(stage, !!request, e.employee_code)
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  const blood = pickBoxes(boxes, e.zone_id).blood?.options.find(x => x.value === f.blood_group)?.label ?? f.blood_group
  const names = { position: o.names.posEn[e.position_id ?? ''] ?? '', hub: o.names.hub[e.hub_id ?? ''] ?? '' }
  async function resend() {
    setBusy(true); setErr('')
    try { await newIdApi.ensureRequest(e.id, f, names); onChanged() } catch (x) { setErr(newIdFriendly(x)) } finally { setBusy(false) }
  }
  const types = [...new Set(data.documents.map(d => d.doc_type))]
  return <div className="nid">
    <Stepper titles={NEW_ID_STEPS.map(s => L(s[0], s[1]))} step={APPROVAL_STEP} reached={APPROVAL_STEP} onGo={() => undefined} />
    <section className="panel nid-step">
      <h2>{n(APPROVAL_STEP + 1)}. {L(...NEW_ID_STEPS[APPROVAL_STEP])} <Badge tone={APP_STATUS[stage][1]}>{APP_STATUS[stage][0]}</Badge></h2>
      <ol className="nid-track">{track.map(t => <li key={t.key} className={t.state}><i aria-hidden="true">{t.state === 'done' ? '✓' : t.state === 'bad' ? '✕' : ''}</i>{L(t.bn, t.en)}</li>)}</ol>
      <dl className="nid-sum">
        <div><dt>{L('আবেদন নম্বর', 'Application no.')}</dt><dd>{request?.request_no ?? L('এখনো ইনবক্সে যায়নি', 'not in the inbox yet')}</dd></div>
        <div><dt>{L('অফিসিয়াল আইডি', 'Official ID')}</dt><dd>{e.employee_code ?? L('অনুমোদনের সময় বসবে', 'set on approval')}</dd></div>
        <div><dt>{L('নাম', 'Name')}</dt><dd>{e.full_name} · {e.mobile}</dd></div>
        <div><dt>{L('হাব ও পদবি', 'Hub & post')}</dt><dd>{names.hub} · {o.names.pos[e.position_id ?? ''] ?? ''}</dd></div>
        {f.alt_mobile && <div><dt>{L('বিকল্প ফোন', 'Alternative phone')}</dt><dd>{f.alt_mobile}{blood ? ` · ${blood}` : ''}</dd></div>}
        {(f.ref_name || request?.ref_name) && <div><dt>{L('রেফারেন্স', 'Reference')}</dt><dd>{request?.ref_name ?? f.ref_name}{request?.ref_code ?? f.ref_code ? ` (ID: ${request?.ref_code ?? f.ref_code})` : ''}</dd></div>}
        {data.salary && <div><dt>{L('বেতন', 'Pay')}</dt><dd>Basic {data.salary.basic_salary} · Conveyance {data.salary.transport_allowance} · Commission {data.salary.commission}
          {PAY_EXTRAS.filter(x => f.extras[x.key]).map(x => ` · ${x.head} ${f.extras[x.key]}`).join('')}</dd></div>}
        {f.reason && <div><dt>{L('কারণ', 'Reason')}</dt><dd>{f.reason}{f.remarks ? ` — ${f.remarks}` : ''}</dd></div>}
        {(app?.review_note || request?.decision_note) && <div><dt>{L('সিদ্ধান্তের নোট', 'Decision note')}</dt><dd>{request?.decision_note ?? app?.review_note}</dd></div>}
      </dl>
      {types.length > 0 ? <div className="nid-papers">{types.map(t => <PaperTile key={t} type={t} label={DOC_TYPE[t] ?? t} doc={data.documents.find(d => d.doc_type === t)} />)}</div>
        : <p className="muted small">{L('আপনার অনুমতিতে দেখার মতো কোনো কাগজ নেই (পরিচয়পত্রের ছবি দেখতে আলাদা অনুমতি লাগে)।', 'No papers you may open (identity photos need their own permission).')}</p>}
      {stage === 'submitted' && !request && data.mine && <p className="notice">{L('আবেদন জমা হয়েছে কিন্তু জোনাল ইনবক্সে পৌঁছায়নি (সম্ভবত নেটওয়ার্ক কেটে গিয়েছিল)।', 'Sent, but it did not reach the zonal inbox (the network probably dropped).')}{' '}
        <button type="button" disabled={busy} onClick={() => void resend()}>{L('আবার পাঠান', 'Send again')}</button></p>}
      {stage === 'approved' && <p className="muted small">{L('অনুমোদন মানেই লগইন নয়: রোল দেন সুপার অ্যাডমিন, আর অ্যাকাউন্ট চালু হয় বিদ্যমান নিরাপদ পদ্ধতিতে। কোম্পানির Excel নামানো কোনো আইডি চালু করে না।',
        'Approval is not a login: Super Admin gives the role and the account is claimed through the existing secure flow. Downloading the company Excel activates nothing.')}</p>}
      {err && <p className="da-error" role="alert">{err}</p>}
      <div className="nid-actions">
        <Link className="btn-ghost" to={HOME}>{L('সব আবেদন', 'All applications')}</Link>
        {canDecide && stage === 'submitted' && request && <Link className="btn-cta" to={`/app/zonal/requests?id=${request.id}`}>{L('যাচাই করে সিদ্ধান্ত দিন', 'Review & decide')}</Link>}
        {stage === 'approved' && canFormat && <Link className="btn-cta" to={`${HOME}/files?emp=${e.id}`}>{L('ফাইল ও Excel', 'Files & Excel')}</Link>}
      </div>
    </section>
  </div>
}
