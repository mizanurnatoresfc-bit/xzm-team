// EM-358 — New ID Creation, owner's final seven steps (Release 01), phone first:
//   1 NID front & back (or birth certificate) → OCR on this device fills name, NID number, date of birth, address (nidTextParser, PR #362)
//   2 employee photo → 3 personal information (check / correct OCR, fill the rest) → 4 employment (hub, post, Admin/Rider, joining date, reference)
//   5 salary & commission → 6 preview, edit, company 25-column Excel download (permitted users; does NOT submit) and submit → 7 approval & official ID.
// Until step 4 is saved nothing leaves the phone: card and photo images stay in this page's memory, and private answers are never written to
// the browser's storage. Step 4 opens the existing draft application on the server and uploads the photos to the private bucket.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../auth/AuthProvider'
import { AppShell } from '../../components/AppShell'
import { DraftBar, Stepper, focusFirstInvalid, useConfirm, useDraft, useSteps } from '../../components/forms'
import { Icon } from '../../components/Icon'
import { Combo } from '../../components/inputs'
import { readDraft, removeDraft, writeDraft } from '../../lib/draft'
import { useEmployeeManagement } from '../../lib/employeeManagement'
import { APP_STATUS, DOC_TYPE, MISSING, dmy, todayDhaka, type EmpDocument } from '../../lib/hr'
import { APPROVAL_STEP, LAST_FORM_STEP, MOBILE, referenceLine, NEW_ID_STEPS, OPEN_AFTER_STEP, PAY_EXTRAS, STEP, applyOcr, dropOcr, approvalTrack, cleanPhone, firstBadStep, forDevice, missingStep, secretOf, stageOf, stepErrors,
  type Errors, type NewIdForm, type OcrBox, type SecretPart, type StepCtx } from '../../lib/newId'
import { extractNidText } from '../../lib/nidTextParser'
import { OcrError, readImage, stopOcr, warmOcr, type OcrFailure, type OcrStage } from '../../lib/ocr'
import { CompanyFormatDialog } from '../../components/CompanyFormatDialog'
import { PaperCheck, type PaperCheckState } from '../../components/PaperCheck'
import { WARN_TEXT, ocrWarnings } from '../../lib/nidCheck'
import { forOcr, prepareCard, preparePhoto } from '../../lib/paperImage'
import { srcParts, type SheetCol } from '../../lib/companySheet'
import type { CompanyFormatPerson, EmployeeManagementAccess } from '../../lib/hr'
import { isDuplicateNid, mergeForm, newIdApi, newIdFriendly, pickBoxes, type Boxes, type Loaded } from '../../lib/newIdApi'
import { usePrefs } from '../../lib/prefs'
import { shrinkImage } from '../../lib/shrinkImage'
import { customFields } from '../../lib/staffAdmin'
import { duplicates } from '../../lib/validate'
import { Badge, Field, useLoad, useToast } from '../accounts/ui'
import { useOrg } from '../hr/common'
import './id-files.css'

const NID_LANGS = 'ben+eng'   // the card is read in Bangla and English; the engine is warmed with exactly this set
const HOME = '/app/employee/id-files'
const draftKey = (id?: string) => `employee.new-id.${id ?? 'new'}`
// The hub of the last application this person opened on this phone (an id, nothing personal): the next one starts with it chosen.
const hubKey = (me?: string) => `xzm_new_id_hub:${me ?? ''}`
const lastHub = (me?: string) => { try { return (me && localStorage.getItem(hubKey(me))) || '' } catch { return '' } }
const keepHub = (me: string | undefined, hub: string) => { try { if (me && hub) localStorage.setItem(hubKey(me), hub) } catch { /* private window: nothing kept, no harm */ } }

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

  if (access.error || base.error || got.error) return shell(<section className="panel">
    <p className="da-error" role="alert">{newIdFriendly(access.error || base.error || got.error)}</p>
    <button type="button" className="secondary" disabled={access.loading || base.loading || got.loading}
      onClick={() => {
        if (access.error) void access.reload()
        if (base.error) void base.reload()
        if (got.error && !base.error) void got.reload()
      }}>{L('আবার চেষ্টা করুন', 'Try again')}</button>
  </section>)
  if (!access.data || !base.data || (id && (got.loading || got.data?.id !== id))) return shell(<p className="muted" role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>)
  if (id && !data) return shell(<p className="da-error" role="alert">{L('আবেদনটি পাওয়া যায়নি, অথবা দেখার অনুমতি নেই।', 'Application not found, or you may not see it.')}</p>)

  const app = data?.application
  const open = !id || (!!data?.mine && (!app || app.status === 'draft' || app.status === 'returned'))
  if (!open && data) return shell(<StatusView data={data} boxes={base.data.boxes} canDecide={access.data.view === 'zonal' && access.data.can.decide_requests} access={access.data} canNew={access.data.can.request_new}
    onChanged={() => void got.reload()} />)
  if (!access.data.can.request_new) return shell(<p className="da-error" role="alert">{L('নতুন আইডির আবেদন করার অনুমতি আপনার নেই।', 'You may not open a New ID application.')}</p>)
  return shell(<WizardForm key={id ?? 'new'} id={id} loaded={data} allBoxes={base.data.boxes} myEmployee={base.data.myEmployee}
    access={access.data} hubIds={access.data.scope.hubs.map(h => h.id)} onSent={() => void got.reload()} />)
}


function WizardForm({ id, loaded, allBoxes, myEmployee, access, hubIds, onSent }: { id?: string; loaded: Loaded | null; allBoxes: Awaited<ReturnType<typeof customFields>>
  myEmployee: string | null; access: EmployeeManagementAccess; hubIds: string[]; onSent: () => void }) {
  const { L, n } = usePrefs()
  const { session } = useAuth()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const o = useOrg()
  const today = todayDhaka()
  const { toast, node } = useToast()
  const confirm = useConfirm()
  // what OCR filled and the preparer's check of it move with the page to the server draft's address (the device draft older than the server's
  // save is dropped there, so the tick would otherwise be lost while the boxes still ask for it)
  const moved = useLocation().state as { auto?: OcrBox[]; verified?: boolean } | null
  // one hub: it is chosen. Several hubs: the one this person used last time on this phone is chosen (it can be changed on step 4)
  const [first] = useState(() => { const last = lastHub(session?.user.id)
    return mergeForm(today, { ...(loaded?.form ?? (hubIds.length === 1 ? { hub: hubIds[0] } : hubIds.includes(last) ? { hub: last } : {})), ...(moved?.verified ? { verified: true } : {}) }) })
  // the device keeps only what is not private; identity, date of birth, address and pay stay in memory until the step is saved on the server
  const draft = useDraft<NewIdForm>(draftKey(id), forDevice(first))
  const [secret, setSecret] = useState<SecretPart>(() => secretOf(first))
  const f = useMemo<NewIdForm>(() => ({ ...draft.value, ...secret }), [draft.value, secret])
  const latest = useRef(f); latest.current = f
  const put = (to: NewIdForm) => { latest.current = to; setSecret(secretOf(to)); draft.setValue(forDevice(to)) }
  const update = (fn: (p: NewIdForm) => NewIdForm) => put(fn(latest.current))
  const set = <K extends keyof NewIdForm>(k: K, v: NewIdForm[K]) => update(p => ({ ...p, [k]: v }))
  const steps = useSteps(NEW_ID_STEPS.length)
  const body = useRef<HTMLDivElement>(null)
  const [tried, setTried] = useState<Set<number>>(new Set())
  const [busy, setBusy] = useState(''); const [err, setErr] = useState('')
  const [gaps, setGaps] = useState<string[]>([])
  const [papers, setPapers] = useState<EmpDocument[]>(loaded?.documents ?? [])
  // before the draft exists, chosen pictures are held here (memory only) and uploaded when step 4 opens the draft
  const [pending, setPending] = useState<Record<string, File>>({})
  const values = useRef(loaded?.values ?? [])
  // OCR: the recognized text of each side lives only in this ref (never state, storage or logs); only the parsed suggestions reach the form
  const ocrText = useRef<{ front: string; back: string }>({ front: '', back: '' })
  // which boxes OCR filled (names only, no values) survive the move to the server draft's address, so the person still confirms them
  const carried = moved?.auto
  const [auto, setAutoState] = useState<Set<OcrBox>>(() => new Set(carried ?? []))
  const autoRef = useRef(auto)
  const setAuto = (fn: Set<OcrBox> | ((a: Set<OcrBox>) => Set<OcrBox>)) => { const to = typeof fn === 'function' ? fn(autoRef.current) : fn; autoRef.current = to; setAutoState(to) }
  // the sides being read now (the engine reads one at a time; the other waits its turn). Nothing on the page waits for a reading:
  // the other side, the photo and the next steps go on meanwhile, and what the reading gives is laid over the form when it ends.
  const [ocr, setOcr] = useState<Partial<Record<Side, { p: number; stage: OcrStage | 'wait' }>>>({})
  const reading = !!(ocr.front || ocr.back)
  const reads = useRef(new Set<Promise<void>>())
  const doneRead = (side: Side) => setOcr(o => { if (!o[side]) return o; const x = { ...o }; delete x[side]; return x })
  // a draft made on the server whose first save did not finish (dropped network, a number already on file): the next try goes on with it
  const opened = useRef<string | null>(null)
  const sending = useRef(false)
  const [ocrNote, setOcrNote] = useState('')
  // the last reading that ended (a count, never its text): told on whichever step the person has moved on to
  const [readDone, setReadDone] = useState<{ n: number; side: Side; found: number }>({ n: 0, side: 'front', found: 0 })
  // #383: how the reading of each side ended (which boxes it gave, or which part failed), and the picture itself (memory only) for "scan again"
  const [scan, setScan] = useState<Partial<Record<Side, { found: OcrBox[]; fail?: OcrFailure | 'nothing' }>>>({})
  const cardFile = useRef<Partial<Record<Side, File>>>({})
  // each reading of a side has a number; a result that is no longer the newest (the picture was replaced, or the form started over) is dropped
  const scanNo = useRef<Record<Side, number>>({ front: 0, back: 0 })
  const [excel, setExcel] = useState<CompanyFormatPerson | null>(null)
  // a picture just taken, shown (tidied, with its problems) before it is kept; memory only
  const [check, setCheck] = useState<PaperCheckState | null>(null)

  const hubs = (o.data?.hubs ?? []).filter(h => hubIds.includes(h.id))
  const zone = hubs.find(h => h.id === f.hub)?.zone_id ?? null
  const boxes: Boxes = useMemo(() => pickBoxes(allBoxes, zone), [allBoxes, zone])
  const position = o.data?.positions.find(p => p.id === f.position)
  const admin = position?.employee_category === 'official'
  const managers = useLoad(() => newIdApi.managers(f.hub).catch(() => []), [f.hub])
  const dups = useLoad(async () => (MOBILE.test(cleanPhone(f.mobile)) ? (await duplicates.employeeByMobile(f.mobile)).filter(d => d.id !== id && d.status !== 'rejected') : []), [cleanPhone(f.mobile), id])
  const departments = o.data?.departments ?? []
  const askDepartment = !!position && !position.department_id && departments.length > 0
  const docs = new Set([...papers.map(p => p.doc_type), ...Object.keys(pending)])
  const ctx: StepCtx = { admin, managers: (managers.data?.length ?? 0) > 0, askDepartment, docs, blood: !!boxes.blood, today, ocr: auto.size > 0, reading: !!ocr.front }
  const errors: Errors = { ...stepErrors(steps.step, f, ctx), ...(steps.step === STEP.personal && dups.data?.length ? { mobile: L('এই মোবাইল নম্বরে আগে থেকেই একজন কর্মী বা আবেদন আছে', 'A person or application already uses this number') } : {}) }
  const show = tried.has(steps.step)
  const E = (k: string) => (show ? errors[k] ?? null : null)

  // a new person usually reports to whoever opens the application
  useEffect(() => {
    if (!f.manager && myEmployee && managers.data?.some(m => m.id === myEmployee)) set('manager', myEmployee)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [managers.data, myEmployee])
  // coming back to an unfinished application: open it where the work stopped (a new one always starts at the card: its pictures were in memory)
  const placed = useRef(false)
  useEffect(() => {
    if (placed.current || !o.data) return
    placed.current = true
    const asked = Number(params.get('step'))
    const bad = firstBadStep(f, ctx)
    const to = asked >= 1 && asked <= LAST_FORM_STEP + 1 ? asked - 1 : id ? (bad < 0 ? LAST_FORM_STEP : bad) : 0
    for (let i = 0; i <= (id ? to : 0); i++) steps.go(i)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.data])
  useEffect(() => { body.current?.scrollIntoView({ block: 'start' }) }, [steps.step])
  // the engine's files start loading when the card step is on screen, not when the first picture arrives
  useEffect(() => { if (steps.step === STEP.identity && f.identity === 'nid' && !ocrText.current.front) warmOcr(NID_LANGS) }, [steps.step, f.identity])
  // nothing read from a card outlives the page
  useEffect(() => () => { ocrText.current = { front: '', back: '' }; cardFile.current = {}; scanNo.current.front++; scanNo.current.back++; stopOcr() }, [])

  // the card finished reading while the person was already on a later step: say so there (a count only — never what was read)
  useEffect(() => {
    if (!readDone.n || steps.step === STEP.identity) return
    const name = L(...SIDE[readDone.side])
    toast(readDone.found ? L(`${name} পড়া শেষ — ${n(readDone.found)}টি তথ্য বসানো হয়েছে, মিলিয়ে দেখুন`, `${name} read — ${readDone.found} details filled, check them`)
      : L(`${name} থেকে লেখা পড়া যায়নি — ধাপ ১-এ আবার স্ক্যান করুন বা হাতে লিখুন`, `${name} could not be read — scan again on step 1 or type the details`))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readDone.n])

  const names = { position: position?.name ?? '', hub: (o.data?.hubs ?? []).find(h => h.id === f.hub)?.name ?? '' }
  const department = position?.department_id || f.department || (departments.length === 1 ? departments[0].id : null)

  /** Uploads what was held in memory; returns the paper types that could not be sent. */
  async function sendPending(to: string): Promise<string[]> {
    const left: string[] = []
    for (const [type, file] of Object.entries(pending)) {
      try { await newIdApi.uploadPaper(to, type, file) } catch { left.push(type) }
    }
    return left
  }

  async function persist(): Promise<string | null> {
    if (id) { await newIdApi.save(id, f, department, boxes, values.current); keepHub(session?.user.id, f.hub); return id }
    // one hub known from the start (a hub's own manager): the server draft is made now, so nothing typed lives only on this phone.
    // The hub is picked later (several hubs): the draft is made when the employment step is saved, as before.
    const early = steps.step < OPEN_AFTER_STEP
    // the page moves to the draft's own address once it is made, which starts the page again: while a card is still being read the early
    // draft waits for the next step, so the reading is never dropped
    if (early && (!f.hub || reads.current.size > 0)) return null
    const made = opened.current ?? (early ? await newIdApi.draft(f.hub) : await newIdApi.open(f, department))
    if (!made) return null
    opened.current = made
    keepHub(session?.user.id, f.hub)
    if (session) { writeDraft(`${session.user.id}:${draftKey(made)}`, forDevice(f)); removeDraft(`${session.user.id}:${draftKey()}`) }
    await newIdApi.save(made, f, department, boxes, [])
    const left = await sendPending(made)
    setPending({})
    if (left.length) { nav(`${HOME}/new/${made}?step=${(left.includes('photo') && left.length === 1 ? STEP.photo : STEP.identity) + 1}`, { replace: true }); return null }
    return made
  }

  /** An earlier step may have been left while its card was still being read. What the reading did not give (the number), or gave and nobody
   *  has checked yet, is asked for on its own step before the work goes further. Returns true when the page went back. */
  function goBackIfOwed(form: NewIdForm, c: StepCtx): boolean {
    const owed = firstBadStep(form, c, steps.step)
    if (owed < 0) return false
    setTried(t => new Set(t).add(owed)); steps.go(owed)
    window.setTimeout(() => focusFirstInvalid(body.current), 60)
    return true
  }
  async function next() {
    setErr(''); setTried(t => new Set(t).add(steps.step))
    if (Object.keys(errors).length) { window.setTimeout(() => focusFirstInvalid(body.current), 30); return }
    if (goBackIfOwed(f, ctx)) return
    setBusy('save')
    try {
      // the step that opens the server draft moves the page to the draft's address: a reading still in flight is allowed to end first,
      // and what it gave is looked at before anything is sent
      if (!id && steps.step >= OPEN_AFTER_STEP && reads.current.size) {
        await Promise.allSettled([...reads.current])
        if (goBackIfOwed(latest.current, { ...ctx, reading: false, ocr: autoRef.current.size > 0 })) return
      }
      const saved = await persist()
      if (saved && !id) { draft.clear(); nav(`${HOME}/new/${saved}?step=${steps.step + 2}`, { replace: true, state: { auto: [...autoRef.current], verified: latest.current.verified } }); return }
      if (!saved && !id && steps.step >= OPEN_AFTER_STEP) return
      steps.next()
    } catch (x) {
      setErr(newIdFriendly(x))
      // a number that is already on file is corrected where it was given
      if (isDuplicateNid(x) && steps.step !== STEP.identity) steps.go(STEP.identity)
    } finally { setBusy('') }
  }
  async function goBackTo(target: number) {
    if (busy || target < 0 || target >= steps.step) return
    setErr('')
    if (id) {
      setBusy('save')
      try { await newIdApi.save(id, f, department, boxes, values.current) }
      catch (x) { setErr(newIdFriendly(x)); return }
      finally { setBusy('') }
    }
    steps.go(target)
  }
  const back = () => goBackTo(steps.step - 1)

  /** Reads a card side on this phone (Tesseract, Bangla + English) and lays the parsed suggestions over the form. Never sent anywhere.
   *  Starts by itself when a card picture is kept; "scan again" calls it with the same picture. */
  async function readCard(side: Side, file: File) {
    if (!file.type.startsWith('image/')) return
    // counted as "in flight" from this very call until it ends, whatever way it ends (the step that opens the server draft waits for it)
    let ended = () => {}
    const run = new Promise<void>(ok => { ended = ok })
    reads.current.add(run)
    const no = forget(side), stale = () => no !== scanNo.current[side]
    cardFile.current[side] = file
    const progress = (p: number, stage: OcrStage) => { if (!stale()) setOcr(o => ({ ...o, [side]: { p, stage } })) }
    setOcr(o => ({ ...o, [side]: { p: 0, stage: 'wait' } }))
    try {
      // a grey, contrast-stretched copy reads better; it is made in memory and dropped after reading
      let read = await readImage(await forOcr(file).catch(() => file), NID_LANGS, progress)
      const only = (text: string) => extractNidText(side === 'front' ? text : '', side === 'back' ? text : '', today)
      let mine = only(read.text)
      // a card photographed upside down gives nothing to use: read it once more turned round, and keep the better reading
      if (!Object.keys(mine.suggestions).length || (side === 'front' && !mine.suggestions.nid_number)) {
        if (stale()) return
        const turned = await readImage(await forOcr(file, 2).catch(() => file), NID_LANGS, progress)
        const again = only(turned.text)
        if (Object.keys(again.suggestions).length > Object.keys(mine.suggestions).length) { read = turned; mine = again }
      }
      if (stale()) return
      ocrText.current = { ...ocrText.current, [side]: read.text }
      const got = extractNidText(ocrText.current.front, ocrText.current.back, today)
      const warn = ocrWarnings(got.suggestions, { today, confidence: read.confidence, side: ocrText.current.front ? 'both' : side })
      // laid over the newest form (the person may have typed while the card was read); a typed box is never overwritten
      // where the two sides disagree, the value an earlier reading put in is taken back: the person types it from the card
      const kept = dropOcr(latest.current, autoRef.current, got.conflicts as OcrBox[])
      const { form, filled } = applyOcr(kept.form, got.suggestions, kept.filled)
      put(form); setAuto(filled)
      const found = Object.keys(mine.suggestions) as OcrBox[]
      setScan(x => ({ ...x, [side]: found.length ? { found } : { found, fail: 'nothing' } }))
      setReadDone(d => ({ n: d.n + 1, side, found: found.length }))
      setOcrNote([...got.conflicts.map(c => L(`মেলেনি: ${OCR_BOX[c][0]} — হাতে লিখুন`, `Did not match: ${OCR_BOX[c][1]} — type it`)), ...warn.map(w => `⚠ ${L(...WARN_TEXT[w])}`)].join(' · '))
    } catch (x) {
      if (!stale()) { setScan(s => ({ ...s, [side]: { found: [], fail: x instanceof OcrError ? x.kind : 'image' } })); setReadDone(d => ({ n: d.n + 1, side, found: 0 })) }
    } finally { reads.current.delete(run); ended(); if (!stale()) doneRead(side) }
  }

  /** A side whose picture is replaced (or read again) starts clean: its earlier text, its result line and the boxes that reading had
   *  filled are taken back — a box the person typed or corrected stays. Returns the number of the reading that may now write. */
  function forget(side: Side): number {
    ocrText.current = { ...ocrText.current, [side]: '' }
    const { form, filled } = dropOcr(latest.current, autoRef.current, SIDE_BOXES[side])
    if (filled.size !== autoRef.current.size) { put(form); setAuto(filled) }
    setOcrNote(''); setScan(x => ({ ...x, [side]: undefined }))
    return ++scanNo.current[side]
  }

  const CARD_TYPES = ['nid_front', 'nid_back', 'birth_certificate']
  /** A picture is tidied on this phone (card cut out and laid flat / passport-size photo, made small) and shown with its problems before it is kept. */
  async function look(type: string, label: string, file: File | undefined, turns = 0, crop = true) {
    if (!file) return
    if (!file.type.startsWith('image/') || (type !== 'photo' && !CARD_TYPES.includes(type))) { void upload(type, file); return }
    setErr(''); setBusy(type)
    try {
      const prepared = type === 'photo' ? await preparePhoto(file, turns) : await prepareCard(file, turns, crop)
      setCheck({ type, label, original: file, prepared, turns: prepared.turned, crop, photo: type === 'photo' })
    } catch { void upload(type, file) } finally { setBusy('') }   // a phone that cannot tidy the picture keeps the old way
  }

  async function upload(type: string, file: File | undefined, ready = false) {
    if (!file) return
    setErr(''); setBusy(type)
    let small = file, kept = false
    try {
      small = ready ? file : await shrinkImage(file)
      if (id) {
        await newIdApi.uploadPaper(id, type, small)
        kept = true
        setPapers(await newIdApi.papers(id))
        toast(L(`${DOC_TYPE[type] ?? type} সেভ হয়েছে`, 'Saved'))
      } else { setPending(p => ({ ...p, [type]: small })); kept = true }
    } catch (x) {
      // the new picture was not kept: the saved picture stays, and so do the values read from it — the new picture is not read,
      // so nothing on the form can come from a picture the application does not have
      const card = type === 'nid_front' || type === 'nid_back'
      setErr(newIdFriendly(x) + (card && !kept ? L(' — নতুন ছবি সেভ হয়নি; আগের ছবি ও তার তথ্যই রইল। আবার ছবি দিন।', ' — the new picture was not saved; the earlier picture and its details stay. Give the picture again.') : ''))
    } finally { setBusy('') }
    if (!kept) return
    // the card is read as soon as its picture is kept (no button to press); a PDF cannot be read on the phone and says so
    if ((type === 'nid_front' || type === 'nid_back') && f.identity === 'nid') {
      const side: Side = type === 'nid_front' ? 'front' : 'back'
      if (small.type.startsWith('image/')) void readCard(side, small)
      else { forget(side); delete cardFile.current[side]; doneRead(side); setScan(x => ({ ...x, [side]: { found: [], fail: 'image' } })) }
    }
  }

  async function openExcel() {
    if (!id || access.view !== 'zonal' || !access.can.company_format || busy) return
    setErr(''); setBusy('excel')
    try {
      await newIdApi.save(id, f, department, boxes, values.current)
      const person = await newIdApi.person(id)
      if (!person) throw new Error(L('আবেদনটি পাওয়া যায়নি', 'Application not found'))
      setExcel(person)
    } catch (x) { setErr(newIdFriendly(x)) } finally { setBusy('') }
  }
  async function openPdf() {
    if (!id || access.view !== 'zonal' || !access.can.company_format || busy) return
    setErr(''); setBusy('pdf')
    try {
      const yes = await confirm.ask({ title: L('গোপনীয় PDF ডাউনলোড', 'Confidential PDF download'),
        message: L('এই খসড়ায় ব্যক্তিগত তথ্য ও বেতন আছে। পরিচয় নম্বর আংশিক ঢাকা থাকবে। শুধু অনুমোদিত অফিসের কাজে ব্যবহার করুন। এতে আবেদন জমা হবে না।', 'This draft includes private details and pay. The identity number is masked. Use for authorized office work only. This does not submit the application.'),
        ok: L('PDF ডাউনলোড', 'Download PDF') })
      if (!yes) return
      const { downloadApplicationPdf } = await import('../../lib/newIdPdf')
      await downloadApplicationPdf(f, { ...names, department: departments.find(d => d.id === department)?.name ?? '',
        manager: managers.data?.find(m => m.id === f.manager)?.full_name ?? '',
        blood: boxes.blood?.options.find(x => x.value === f.blood_group)?.label ?? '',
        category: position ? (admin ? 'Admin' : 'Rider / Staff') : '' })
    } catch (x) { setErr(newIdFriendly(x)) } finally { setBusy('') }
  }

  // pay is written to the database only on submit: until then the file takes it from the form (in the file only, nothing is saved)
  const payCell = (col: SheetCol): string | undefined => {
    const parts = srcParts(col.src)
    // the reference is linked to the person only on approval (existing reference request): until then the file takes the typed line
    const v = parts.some(x => x.endsWith('basic_salary')) ? f.basic : parts.some(x => x.endsWith('transport_allowance')) ? f.conveyance : parts.some(x => x.endsWith(':commission')) ? f.commission
      : parts.includes('ref') ? referenceLine(f) : undefined
    return v?.trim() ? v.trim() : undefined
  }

  /** One press sends the application: the preview above is the check. A second press (a double tap, a slow network) does nothing while
   *  the first is still going; after a dropped network the same button finishes what is left without doing anything twice. */
  async function submit() {
    if (sending.current) return
    setErr(''); setGaps([]); setTried(new Set([0, 1, 2, 3, 4, 5]))
    // everything is asked for before sending — also the number of a card that is still being read
    const bad = firstBadStep(f, { ...ctx, reading: false })
    if (bad >= 0) { steps.go(bad); window.setTimeout(() => focusFirstInvalid(body.current), 60); return }
    if (!id) return
    sending.current = true
    setBusy('submit')
    try {
      await newIdApi.save(id, f, department, boxes, values.current)
      // the database's own list of what an ID needs; the salary line is written in the next call
      const missing = (await newIdApi.missing(id)).filter(x => x !== 'basic_salary')
      if (missing.length) { setGaps(missing); return }
      const done = await newIdApi.submit(id, f, names, loaded?.salary ?? null)
      draft.clear()
      toast(L(`আবেদন জমা হয়েছে · ${done.request.request_no}`, `Sent · ${done.request.request_no}`))
      onSent()
    } catch (x) {
      setErr(newIdFriendly(x))
      if (isDuplicateNid(x)) steps.go(STEP.identity)
    } finally { sending.current = false; setBusy('') }
  }

  const gapLabel = (x: string) => (x.startsWith('document:') ? DOC_TYPE[x.slice(9)] ?? x : x === 'reporting_manager' ? 'রিপোর্টিং ম্যানেজার' : MISSING[x] ?? x.replace(/^field:/, ''))
  const paper = (type: string) => papers.find(p => p.doc_type === type)
  const tile = (type: string, label: string) => <PaperTile type={type} label={label} doc={paper(type)} local={pending[type]} busy={busy === type}
    error={E(type)} onPick={x => void look(type, label, x)} />
  const money = (k: 'basic' | 'conveyance' | 'commission', label: string, required = false) =>
    <Field label={label} required={required} error={E(k)} hint={required ? L('জানা না থাকলে ফাঁকা নয় — 0 লিখুন', 'Type 0 when there is none') : L('জানা না থাকলে ফাঁকা রাখুন', 'Leave empty when not known')}>
      <input inputMode="decimal" value={f[k]} disabled={!!loaded?.salary} onChange={e => set(k, e.target.value)} placeholder="0" /></Field>
  const returned = loaded?.application?.status === 'returned' ? loaded.application.review_note : null
  const fromCard = (k: OcrBox) => (auto.has(k) ? L('(কার্ড থেকে — মিলিয়ে দেখুন)', '(from the card — check it)') : undefined)
  const typed = (k: OcrBox, v: string) => { setAuto(a => { if (!a.has(k)) return a; const x = new Set(a); x.delete(k); return x }); set(k, v) }
  const stepNames = NEW_ID_STEPS.map(s => L(s[0], s[1]))

  return <div className="nid">
    {node}
    {returned && <p className="notice" role="status"><b>{L('সংশোধনের জন্য ফেরত এসেছে:', 'Sent back for correction:')}</b> {returned}</p>}
    <Stepper titles={stepNames} step={steps.step} reached={Math.min(steps.reached, LAST_FORM_STEP)}
      onGo={i => { void goBackTo(i) }} />
    <section className="panel nid-step" ref={body} key={steps.step}>
      <h2>{n(steps.step + 1)}. {stepNames[steps.step]}</h2>

      {steps.step === STEP.identity && <>
        <div className="da-field wide"><span>{L('পরিচয়পত্র', 'Identity paper')}</span>
          <div className="nid-pills" role="group">{(['nid', 'birth'] as const).map(k => <button key={k} type="button" className={`chip-toggle${f.identity === k ? ' on' : ''}`} aria-pressed={f.identity === k}
            onClick={() => set('identity', k)}>{k === 'nid' ? 'NID' : L('জন্ম নিবন্ধন (বিকল্প)', 'Birth Certificate (alternative)')}</button>)}</div></div>
        <p className="muted small">{f.identity === 'nid'
          ? L('কার্ডের সামনে ও পেছনের ছবি তুলুন বা গ্যালারি থেকে দিন। এই ফোনেই বাংলা ও ইংরেজি লেখা পড়ে নাম, এনআইডি নম্বর, জন্মতারিখ ও ঠিকানা বসানো হবে — OCR এই ফোনেই হয়; আবেদন সেভ করলে ছবি ও প্রয়োজনীয় তথ্য ব্যক্তিগত সার্ভারে জমা হবে।',
            'Take or choose both sides. Bangla and English text is read on this phone to fill name, NID number, date of birth and address — OCR runs on this device; pictures and required details are sent to private storage when the application is saved.')
          : L('জন্ম নিবন্ধনের ছবি দিন এবং তথ্য হাতে লিখুন।', 'Add the birth certificate picture and type the details.')}</p>
        <div className="nid-papers">
          {f.identity === 'nid' ? <>{tile('nid_front', L('এনআইডি — সামনে', 'NID Front Picture'))}{tile('nid_back', L('এনআইডি — পেছনে', 'NID Back Picture'))}</>
            : tile('birth_certificate', L('জন্ম নিবন্ধনের ছবি', 'Birth Certificate Picture'))}
        </div>
        {(['front', 'back'] as const).map(side => { const now = ocr[side]; return now && <div key={side} className="nid-scan" role="status" data-scan={side} data-reading={now.stage}>
          <span className="small">{L(...SIDE[side])} — {now.stage === 'wait' ? L('অপেক্ষায় — অন্য দিকটি পড়া শেষ হলেই শুরু হবে…', 'Waiting — starts when the other side is read…')
            : now.stage === 'engine' ? L('OCR টুল তৈরি হচ্ছে (প্রথমবার একটু সময় লাগে)…', 'Getting the reader ready (the first time takes a little)…') : L('লেখা পড়া হচ্ছে…', 'Reading the text…')} {now.stage === 'wait' ? '' : `${n(Math.round(now.p * 100))}%`}</span>
          <progress max={100} value={Math.round((now.stage === 'wait' ? 0 : now.stage === 'engine' ? now.p * 0.5 : 0.5 + now.p * 0.5) * 100)} /></div> })}
        {reading && <p className="muted small" role="note" data-ocr-go>{L('পড়া শেষ হওয়ার অপেক্ষা করতে হবে না — অন্য দিকের ছবি দিন বা “সেভ করে পরের ধাপ” চেপে কর্মীর ছবি তুলুন; পড়া শেষ হলে তথ্য নিজে বসে যাবে।',
          'No need to wait — add the other side or press Save & next and take the employee photo; the details fill in by themselves when the reading ends.')}</p>}
        {f.identity === 'nid' && (['front', 'back'] as const).map(side => {
          const r = scan[side]; if (!r || ocr[side]) return null
          const type = side === 'front' ? 'nid_front' : 'nid_back', name = L(...SIDE[side])
          const missing = SIDE_NEEDED[side].filter(k => !r.found.includes(k) && !f[k].trim())
          const again = !!r.fail || missing.length > 0
          return <div key={side} className={`nid-scan ${r.fail ? 'bad' : 'ok'}`} role="status" data-scan={side} data-result={r.fail ?? 'ok'}>
            {r.fail
              ? <b className="small">✗ {name}: {L(...SCAN_FAIL[r.fail])}</b>
              : <><b className="small">✓ {name}: {L(`${n(r.found.length)}টি তথ্য পাওয়া গেছে — মিলিয়ে দেখুন`, `${r.found.length} details read — check them`)}</b>
                <ul>{r.found.map(k => <li key={k} className="small"><span className="muted">{L(...OCR_BOX[k])}:</span> {f[k]}</li>)}</ul></>}
            {!r.fail && missing.length > 0 && <span className="small muted">{L('পড়া যায়নি', 'Not read')}: {missing.map(k => L(...OCR_BOX[k])).join(', ')}</span>}
            {again && <span className="nid-paper-btns">
              {cardFile.current[side] && <button type="button" className="secondary small" disabled={!!busy} onClick={() => void readCard(side, cardFile.current[side]!)}>{L('আবার স্ক্যান করুন', 'Retry scan')}</button>}
              <label className="btn-file"><input type="file" accept="image/*" capture="environment" disabled={!!busy} aria-label={`${name} — retake`}
                onChange={e => { void look(type, L(...DOC_SIDE[side]), e.target.files?.[0]); e.target.value = '' }} /><Icon name="camera" size={16} />{L('আবার ছবি তুলুন', 'Retake photo')}</label></span>}
          </div> })}
        {ocrNote && !reading && <p className="notice small" role="status">{ocrNote}</p>}
        <div className="hr-form nid-form">
          <Field label={f.identity === 'nid' ? L('এনআইডি নম্বর', 'NID Number') : L('জন্ম নিবন্ধন নম্বর', 'Birth Certificate Number')} required error={E('nid_number')} note={fromCard('nid_number')}
            hint={L('একই নম্বরে আরেকটি আবেদন বা কর্মী থাকলে সেভ হবে না', 'A number that is already on file is refused')}>
            <input inputMode="numeric" autoComplete="off" value={f.nid_number} onChange={e => typed('nid_number', e.target.value.replace(/[^0-9০-৯]/g, ''))} /></Field>
        </div></>}

      {steps.step === STEP.photo && <>
        <p className="muted small">{L('ছবিগুলো ব্যক্তিগত ভান্ডারে থাকে; অনুমতি থাকা ব্যক্তিই অল্প সময়ের লিংকে দেখতে পারেন।', 'Photos stay in private storage; only allowed people open them, through short-lived links.')}</p>
        <div className="nid-papers">{tile('photo', L('কর্মীর ছবি', 'Employee Picture'))}</div></>}

      {steps.step !== STEP.identity && reading && <p className="notice small" role="status" data-ocr-bg>{L('কার্ডের লেখা এখনো পড়া হচ্ছে — কাজ চালিয়ে যান; শেষ হলে ফাঁকা ঘরগুলো নিজে পূরণ হবে (আপনার লেখা কিছু বদলাবে না)।',
        'The card is still being read — carry on; empty boxes fill in when it ends (nothing you typed is changed).')}</p>}
      {steps.step === STEP.personal && <div className="hr-form nid-form">
        {auto.size > 0 && <p className="notice small wide">{L('“কার্ড থেকে” লেখা ঘরগুলো কার্ড পড়ে বসানো — কার্ডের সাথে মিলিয়ে ভুল থাকলে ঠিক করুন।', 'Boxes marked "from the card" were filled by OCR — check them against the card and correct any mistake.')}</p>}
        <Field label={L('নাম (ইংরেজি)', 'Name')} required error={E('full_name')} note={fromCard('full_name')}><input autoComplete="off" value={f.full_name} onChange={e => typed('full_name', e.target.value)} placeholder="Md. Rahim Uddin" /></Field>
        <Field label={L('নাম (বাংলা)', 'Name (Bangla)')} note={fromCard('full_name_bn')}><input autoComplete="off" value={f.full_name_bn} onChange={e => typed('full_name_bn', e.target.value)} /></Field>
        <Field label={L('পিতার নাম', "Father's name")} note={fromCard('father_name')}><input autoComplete="off" value={f.father_name} onChange={e => typed('father_name', e.target.value)} /></Field>
        <Field label={L('মাতার নাম', "Mother's name")} note={fromCard('mother_name')}><input autoComplete="off" value={f.mother_name} onChange={e => typed('mother_name', e.target.value)} /></Field>
        <Field label={L('ফোন নম্বর', 'Phone Number')} required error={E('mobile')}><input type="tel" inputMode="numeric" autoComplete="off" value={f.mobile} onChange={e => set('mobile', e.target.value)} placeholder="01XXXXXXXXX" /></Field>
        <Field label={L('বিকল্প ফোন নম্বর (ঐচ্ছিক)', 'Alternative Phone Number (optional)')} error={E('alt_mobile')}><input type="tel" inputMode="numeric" autoComplete="off" value={f.alt_mobile} onChange={e => set('alt_mobile', e.target.value)} placeholder="01XXXXXXXXX" /></Field>
        {boxes.blood && <Field label={L('রক্তের গ্রুপ', 'Blood Group')} required error={E('blood_group')}><select value={f.blood_group} onChange={e => set('blood_group', e.target.value)}>
          <option value="">—</option>{boxes.blood.options.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}</select></Field>}
        <Field label={L('জন্মতারিখ', 'Date Of Birth')} required error={E('date_of_birth')} note={fromCard('date_of_birth')}><input type="date" max={today} value={f.date_of_birth} onChange={e => typed('date_of_birth', e.target.value)} /></Field>
        <Field wide label={L('স্থায়ী ঠিকানা', 'Permanent Address')} required error={E('permanent_address')} note={fromCard('permanent_address')}><textarea rows={3} value={f.permanent_address} onChange={e => typed('permanent_address', e.target.value)} /></Field>
        {auto.size > 0 && <label className={`nid-check wide${E('verified') ? ' bad' : ''}`}><input type="checkbox" checked={f.verified} aria-invalid={!!E('verified')} onChange={e => set('verified', e.target.checked)} />
          {L('কার্ড থেকে বসানো তথ্য আমি কার্ডের সাথে মিলিয়ে দেখেছি', 'I have checked the details filled from the card against the card')}
          {E('verified') && <small className="field-err" role="alert">{E('verified')}</small>}</label>}
      </div>}

      {steps.step === STEP.employment && <div className="hr-form nid-form">
        <Field label={L('হাবের নাম', 'Hub Name')} required error={E('hub')}><Combo value={f.hub} onChange={v => update(p => ({ ...p, hub: v, manager: '' }))}
          options={hubs.map(h => ({ value: h.id, label: h.name }))} placeholder={L('হাব বেছে নিন', 'Choose a hub')} /></Field>
        <Field label={L('পদবি (Designation)', 'Designation')} required error={E('position')}><Combo value={f.position} onChange={v => set('position', v)}
          options={(o.data?.positions ?? []).filter(p => !p.archived_at).map(p => ({ value: p.id, label: p.name, sub: p.employee_category === 'official' ? 'Admin' : 'Rider / Staff' }))}
          placeholder={L('পদবি বেছে নিন', 'Choose a post')} /></Field>
        {position && <p className="nid-kind"><Badge tone={admin ? 'info' : 'ok'}>{admin ? 'Admin' : 'Rider / Staff'}</Badge>
          <span className="muted small">{admin ? L('অ্যাডমিন পদ — Gmail লাগবে', 'Admin post — Gmail is needed') : L('রাইডার / স্টাফ পদ — Gmail লাগবে না', 'Rider / staff post — no Gmail')}</span></p>}
        {(admin || f.email) && <Field label="Gmail (Only for Admin)" required={admin} error={E('email')}><input type="email" inputMode="email" autoComplete="off" value={f.email} onChange={e => set('email', e.target.value)} placeholder="name@gmail.com" /></Field>}
        {askDepartment && <Field label={L('বিভাগ', 'Department')} required error={E('department')}><select value={f.department} onChange={e => set('department', e.target.value)}>
          <option value="">—</option>{departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>}
        <Field label={L('যোগদানের তারিখ', 'Joining date')} required error={E('joining_date')}><input type="date" value={f.joining_date} onChange={e => set('joining_date', e.target.value)} /></Field>
        {(managers.data?.length ?? 0) > 0 && <Field label={L('রিপোর্টিং ম্যানেজার', 'Reporting manager')} required error={E('manager')}><Combo value={f.manager} onChange={v => set('manager', v)}
          options={(managers.data ?? []).map(m => ({ value: m.id, label: m.full_name, sub: m.employee_code ? `#${m.employee_code}` : undefined }))} placeholder={L('বেছে নিন', 'Choose')} /></Field>}
        <RefPicker f={f} set={update} error={E('ref_name')} />
        {!id && <p className="muted small wide">{L('“সেভ করে পরের ধাপ” চাপলে আবেদনটি সার্ভারে খোলা হবে এবং ছবিগুলো ব্যক্তিগত ভান্ডারে যাবে — তারপর পরে বা অন্য ফোন থেকেও শেষ করা যাবে।',
          'Save & next opens the application on the server and puts the pictures in private storage — after that it can be finished later or on another device.')}</p>}
      </div>}

      {steps.step === STEP.pay && <>
        {loaded?.salary && <p className="notice">{L('বেতনের প্রস্তাব আগেই সেভ হয়েছে — বদলাতে হলে অনুমোদনকারীকে জানান।', 'The salary proposal is already saved — ask the approver to change it.')}</p>}
        <div className="hr-form nid-form nid-pay">
          {money('basic', 'Basic', true)}
          <PayExtra x={PAY_EXTRAS[0]} f={f} set={update} error={E('extras.phn_bill')} box={!!boxes.extras.phn_bill} />
          {money('conveyance', 'Conveyance')}
          {money('commission', 'Commission')}
          {PAY_EXTRAS.slice(1).map(x => <PayExtra key={x.key} x={x} f={f} set={update} error={E(`extras.${x.key}`)} box={!!boxes.extras[x.key]} />)}
        </div>
        <p className="muted small">{L('কোম্পানির ফরমেটের ঘর: Basic, Phn bill, Conveyance, Commission, Pick & Drop, Return, Weight Bonus, Entry Com.। ফাঁকা = এখনো জানা নেই; 0 = নেই। বেতনের প্রস্তাব জমা দেওয়ার সময় সেভ হয় — মাঝপথে পাতা বন্ধ করলে এই ধাপ আবার লিখতে হবে।',
          'Company format boxes. Empty = not known yet; 0 = none. The salary proposal is saved on submit — if the page is closed before that, this step is typed again.')}</p></>}

      {steps.step === STEP.preview && <>
        <h3>{L('সম্পূর্ণ তথ্য', 'Everything at a glance')}</h3>
        <dl className="nid-sum">
          {([[STEP.identity, L('পরিচয়পত্র', 'Identity'), `${f.identity === 'nid' ? 'NID' : 'Birth Certificate'} ${f.nid_number}`],
            [STEP.photo, L('ছবি ও কাগজ', 'Pictures'), docs.size ? [...docs].map(t => DOC_TYPE[t] ?? t).join(', ') : '—'],
            [STEP.personal, L('ব্যক্তি', 'Person'), `${f.full_name}${f.full_name_bn ? ` (${f.full_name_bn})` : ''} · ${cleanPhone(f.mobile)}${f.alt_mobile.trim() ? ` · ${cleanPhone(f.alt_mobile)}` : ''} · ${dmy(f.date_of_birth)}${f.blood_group ? ` · ${boxes.blood?.options.find(x => x.value === f.blood_group)?.label ?? f.blood_group}` : ''}`],
            [STEP.personal, L('ঠিকানা', 'Address'), f.permanent_address],
            ...(f.father_name.trim() || f.mother_name.trim() ? [[STEP.personal, L('পিতা ও মাতা', 'Parents'), [f.father_name.trim(), f.mother_name.trim()].filter(Boolean).join(' · ')] as [number, string, string]] : []),
            [STEP.employment, L('হাব ও পদবি', 'Hub & post'), `${names.hub} · ${names.position}${position ? ` (${admin ? 'Admin' : 'Rider / Staff'})` : ''} · ${L('যোগদান', 'joins')} ${dmy(f.joining_date)}${f.email ? ` · ${f.email}` : ''}`],
            [STEP.employment, L('রেফারেন্স', 'Reference'), `${f.ref_name}${f.ref_code ? ` (ID: ${f.ref_code})` : ''}`],
            [STEP.pay, L('বেতন ও কমিশন', 'Salary & commission'), [`Basic ${f.basic || '—'}`, `Conveyance ${f.conveyance || '—'}`, `Commission ${f.commission || '—'}`,
              ...PAY_EXTRAS.map(x => `${x.head} ${f.extras[x.key] || '—'}`)].join(' · ')],
          ] as Array<[number, string, string]>).map(([step, k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd>
            <button type="button" className="link" disabled={!!busy} onClick={() => void goBackTo(step)}>{L('বদলান', 'Edit')}</button></div>)}
        </dl>
        <div className="hr-form nid-form">
          <Field wide label={L('কারণ (Reason)', 'Reason')} required error={E('reason')}><textarea rows={2} value={f.reason} onChange={e => set('reason', e.target.value)} placeholder={L('যেমন: নতুন রুটে রাইডার দরকার', 'e.g. a rider is needed for a new route')} /></Field>
          <Field wide label={L('মন্তব্য (Remarks)', 'Remarks')}><textarea rows={2} value={f.remarks} onChange={e => set('remarks', e.target.value)} /></Field>
        </div>
        {access.view === 'zonal' && access.can.company_format && id && <div className="nid-excel">
          <button type="button" className="secondary" disabled={!!busy} onClick={() => void openExcel()}><Icon name="xls" size={16} />{busy === 'excel' ? L('তৈরি হচ্ছে…', 'Preparing…') : L('কোম্পানির ২৫ কলামের Excel ডাউনলোড', 'Download company 25-column Excel')}</button>
          <button type="button" className="secondary" disabled={!!busy || reading} onClick={() => void openPdf()}><Icon name="file" size={16} />{busy === 'pdf' ? L('তৈরি হচ্ছে…', 'Preparing…') : L('খসড়া আবেদন PDF ডাউনলোড', 'Download draft application PDF')}</button>
          <span className="muted small">{L('শুধু ডাউনলোড — এতে আবেদন জমা হয় না। PDF-এ পরিচয় নম্বর আংশিক ঢাকা এবং মূল ছবি সংযুক্ত নয়।', 'Download only — this does not submit the application. PDF masks the identity number and excludes original images.')}</span></div>}
        {gaps.length > 0 && <div className="da-error" role="alert"><b>{L('জমা দিতে আরও লাগবে:', 'Still needed:')}</b>
          <ul>{gaps.map(g => <li key={g}>{gapLabel(g)}{g === 'department' && !departments.length ? L(' — এই পদের বিভাগ ঠিক করা নেই; “প্রতিষ্ঠান” পাতায় পদবির বিভাগ বসাতে হবে', ' — this post has no department; set it on the Organisation page') : ''} <button type="button" className="link" disabled={!!busy} onClick={() => void goBackTo(missingStep(g))}>{L(`ধাপ ${n(missingStep(g) + 1)}-এ যান`, `Go to step ${missingStep(g) + 1}`)}</button></li>)}</ul></div>}
      </>}
      {err && <p className="da-error" role="alert">{err}</p>}
    </section>
    <DraftBar draft={{ ...draft, discard: () => { draft.discard(); setSecret(secretOf(first)); setPending({}); setAuto(new Set()); ocrText.current = { front: '', back: '' }; cardFile.current = {}; scanNo.current.front++; scanNo.current.back++; setOcr({}); setScan({}); opened.current = null; setOcrNote(''); setTried(new Set()); if (!id) steps.go(0) } }} />
    <p className="muted small nid-saved" role="status">{id ? L('সফলভাবে সেভ করা ধাপ পরে বা অন্য ফোন থেকেও চালু করা যাবে। সংবেদনশীল তথ্য এই ফোনের স্থায়ী ড্রাফটে রাখা হয় না।', 'Successfully saved steps can be resumed later or on another device. Sensitive details are not kept in the persistent device draft.')
      : L('ধাপ ৪ সেভ না হওয়া পর্যন্ত ছবি ও পরিচয়ের তথ্য শুধু এই পাতায় থাকে — পাতা বন্ধ করলে আবার দিতে হবে।', 'Until step 4 is saved, pictures and identity details stay on this page only — closing it means adding them again.')}</p>
    {steps.step === LAST_FORM_STEP && <p className="muted small nid-saved" role="note" data-submit-note>{L('উপরের তথ্য মিলিয়ে দেখে “আবেদন জমা দিন” একবার চাপুন — আবেদনটি জোনাল ম্যানেজারের কাছে যাবে। অনুমোদন না হওয়া পর্যন্ত আইডি চালু হবে না।',
      'Check the details above, then press Submit once — the application goes to the zonal manager. No ID is active until it is approved.')}</p>}
    <div className="nid-actions">
      {steps.first ? <Link className="btn-ghost" to={HOME}>{L('বাতিল', 'Cancel')}</Link>
        : <button type="button" className="secondary" disabled={!!busy} onClick={() => void back()}>{L('← আগের ধাপ', '← Back')}</button>}
      {steps.step < LAST_FORM_STEP
        ? <button type="button" disabled={!!busy} onClick={() => void next()}>{busy === 'save' ? L('সেভ হচ্ছে…', 'Saving…') : L('সেভ করে পরের ধাপ →', 'Save & next →')}</button>
        : <button type="button" disabled={!!busy} onClick={() => void submit()}><Icon name="check" size={16} />{busy === 'submit' ? L('জমা হচ্ছে…', 'Sending…') : L('আবেদন জমা দিন', 'Submit application')}</button>}
    </div>
    {confirm.node}
    {check && <PaperCheck s={check} busy={busy === check.type} onClose={() => setCheck(null)}
      onUse={() => { const c = check; setCheck(null); void upload(c.type, c.prepared.file, true) }}
      onTurn={() => void look(check.type, check.label, check.original, check.turns + 1, check.crop)}
      onUncut={() => void look(check.type, check.label, check.original, check.turns, false)}
      onRetake={x => { if (x) void look(check.type, check.label, x) }} />}
    {excel && access.view === 'zonal' && access.can.company_format && <CompanyFormatDialog people={[excel]} action="add_new" downloadOnly access={access} fill={payCell}
      title={L('নতুন আইডি — কোম্পানি ফরমেট (জমার আগে)', 'New ID — company format (before submit)')} onClose={() => setExcel(null)}
      onDownloaded={() => toast(L('Excel নামানো হয়েছে — আবেদন এখনো জমা হয়নি', 'Excel downloaded — the application is not submitted yet'))} />}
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

/** One paper: a private preview (a link that lasts two minutes, asked only when the tile is shown, or the picture still in memory) and two
 *  buttons — camera (Android opens the back camera) and gallery / files. */
type Side = 'front' | 'back'
const SIDE: Record<Side, readonly [string, string]> = { front: ['সামনের দিক', 'Front'], back: ['পেছনের দিক', 'Back'] }
const DOC_SIDE: Record<Side, readonly [string, string]> = { front: ['এনআইডি — সামনে', 'NID Front Picture'], back: ['এনআইডি — পেছনে', 'NID Back Picture'] }
const OCR_BOX: Record<OcrBox, readonly [string, string]> = { full_name_bn: ['নাম (বাংলা)', 'Name (Bangla)'], full_name: ['নাম (ইংরেজি)', 'Name (English)'], nid_number: ['এনআইডি নম্বর', 'NID number'],
  father_name: ['পিতার নাম', "Father's name"], mother_name: ['মাতার নাম', "Mother's name"],
  date_of_birth: ['জন্মতারিখ', 'Date of birth'], permanent_address: ['স্থায়ী ঠিকানা', 'Permanent address'] }
/** What each side of the card is expected to give; a box still empty after the reading offers "scan again" and "retake". */
const SIDE_BOXES: Record<Side, OcrBox[]> = { front: ['full_name_bn', 'full_name', 'father_name', 'mother_name', 'nid_number', 'date_of_birth'], back: ['permanent_address'] }
/** The boxes a side must give for the form to go on; the parents' names are filled when the card shows them, and never asked for again. */
const SIDE_NEEDED: Record<Side, OcrBox[]> = { front: ['full_name_bn', 'full_name', 'nid_number', 'date_of_birth'], back: ['permanent_address'] }
const SCAN_FAIL: Record<OcrFailure | 'nothing', readonly [string, string]> = {
  engine: ['OCR টুল লোড হয়নি — ইন্টারনেট দেখে আবার স্ক্যান করুন, অথবা তথ্য হাতে লিখুন', 'The reader did not load — check the internet and scan again, or type the details'],
  timeout: ['পড়তে বেশি সময় লাগছে — আবার স্ক্যান করুন, অথবা তথ্য হাতে লিখুন', 'Reading took too long — scan again, or type the details'],
  image: ['এই ছবিটি পড়া যায় না (পিডিএফ বা নষ্ট ছবি) — ছবি তুলে দিন, অথবা তথ্য হাতে লিখুন', 'This file cannot be read (PDF or broken picture) — take a photo, or type the details'],
  nothing: ['ছবি থেকে লেখা পড়া যায়নি — আলোতে, কাছ থেকে, সোজা করে আবার ছবি তুলুন, অথবা তথ্য হাতে লিখুন', 'No text could be read — retake it in good light, close and straight, or type the details'],
}

function PaperTile({ type, label, doc, local, busy, error, onPick }: { type: string; label: string; doc?: EmpDocument; local?: File; busy?: boolean; error?: string | null; onPick?: (f: File | undefined) => void }) {
  const { L } = usePrefs()
  const url = useLoad(async () => (!local && doc && doc.mime_type.startsWith('image/') ? newIdApi.paperUrl(doc.storage_path).catch(() => null) : null), [doc?.storage_path, !!local])
  const [mem, setMem] = useState<string | null>(null)
  useEffect(() => {
    if (!local || !local.type.startsWith('image/')) { setMem(null); return }
    const u = URL.createObjectURL(local); setMem(u)
    return () => URL.revokeObjectURL(u)
  }, [local])
  const src = mem ?? url.data
  const has = !!doc || !!local
  const pick = (camera: boolean) => <label className={`btn-file${busy ? ' busy' : ''}${camera ? '' : ' ghost'}`}>
    <input type="file" accept={camera ? 'image/*' : 'image/jpeg,image/png,image/webp,application/pdf'} {...(camera ? { capture: 'environment' as const } : {})} disabled={busy}
      onChange={e => { onPick?.(e.target.files?.[0]); e.target.value = '' }} aria-label={`${label} — ${camera ? 'camera' : 'gallery'}`} />
    <Icon name={camera ? 'camera' : 'upload'} size={16} />{camera ? L('ক্যামেরা', 'Camera') : L('গ্যালারি', 'Gallery')}</label>
  return <div className={`nid-paper${error ? ' bad' : ''}${has ? ' has' : ''}`} data-doc={type}>
    <div className="nid-paper-img">{src ? <img src={src} alt={label} /> : has ? <Icon name="file" size={28} /> : <Icon name={type === 'photo' ? 'user' : 'file'} size={28} />}</div>
    <b>{label}</b>
    {doc ? <span className="small ok-text">✓ {L('জমা আছে', 'On file')}</span> : local ? <span className="small ok-text">✓ {L('নেওয়া হয়েছে (ধাপ ৪-এ সেভ হবে)', 'Taken (saved at step 4)')}</span>
      : <span className="small muted">{L('এখনো দেওয়া হয়নি', 'Not given yet')}</span>}
    {onPick && (busy ? <span className="small muted" role="status">{L('কাজ চলছে…', 'Working…')}</span> : <span className="nid-paper-btns">{pick(true)}{pick(false)}</span>)}
    {error && <small className="field-err" role="alert">{error}</small>}
  </div>
}

/** Step 7 and the reviewer's view: what was sent, the papers the viewer is allowed to open, and where the application stands. */
function StatusView({ data, boxes, canDecide, access, canNew, onChanged }: { data: Loaded; boxes: Awaited<ReturnType<typeof customFields>>; canDecide: boolean; access: EmployeeManagementAccess; canNew: boolean; onChanged: () => void }) {
  const { L, n } = usePrefs()
  const o = useOrg()
  const today = todayDhaka()
  const { employee: e, application: app, request } = data
  const f = mergeForm(today, data.form)
  const stage = stageOf(app?.status, request?.status, e.status)
  const track = approvalTrack(stage, !!request, e.employee_code)
  const canFormat = access.view === 'zonal' && access.can.company_format && (access.scope.global || access.scope.hubs.some(h => h.id === e.hub_id))
  const [excel, setExcel] = useState<CompanyFormatPerson | null>(null)
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  const blood = pickBoxes(boxes, e.zone_id).blood?.options.find(x => x.value === f.blood_group)?.label ?? f.blood_group
  const names = { position: o.names.posEn[e.position_id ?? ''] ?? '', hub: o.names.hub[e.hub_id ?? ''] ?? '' }
  async function resend() {
    setBusy(true); setErr('')
    try { await newIdApi.ensureRequest(e.id, f, names); onChanged() } catch (x) { setErr(newIdFriendly(x)) } finally { setBusy(false) }
  }
  async function openSubmittedExcel() {
    if (!canFormat || stage !== 'submitted' || busy) return
    setBusy(true); setErr('')
    try {
      const person = await newIdApi.person(e.id)
      if (!person) throw new Error(L('আবেদনটি পাওয়া যায়নি', 'Application not found'))
      setExcel(person)
    } catch (x) { setErr(newIdFriendly(x)) } finally { setBusy(false) }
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
        {(f.alt_mobile || blood) && <div><dt>{L('বিকল্প ফোন', 'Alternative phone')}</dt><dd>{f.alt_mobile || '—'}{blood ? ` · ${blood}` : ''}</dd></div>}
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
        {canNew && data.mine && stage !== 'draft' && <Link className="btn-cta" to={`${HOME}/new`} data-another>{L('+ আরেকটি নতুন আইডি', '+ Create another ID')}</Link>}
        {canDecide && stage === 'submitted' && request && <Link className="btn-cta" to={`/app/zonal/requests?id=${request.id}`}>{L('যাচাই করে সিদ্ধান্ত দিন', 'Review & decide')}</Link>}
        {stage === 'submitted' && canFormat && <button type="button" className="secondary" disabled={busy} onClick={() => void openSubmittedExcel()}>{L('কোম্পানির Excel ডাউনলোড', 'Download company Excel')}</button>}
        {stage === 'approved' && canFormat && <Link className="btn-cta" to={`${HOME}/files?emp=${e.id}`}>{L('ফাইল ও Excel', 'Files & Excel')}</Link>}
      </div>
    </section>
    {excel && canFormat && stage === 'submitted' && <CompanyFormatDialog people={[excel]} action="add_new" downloadOnly access={access}
      title={L('জমা দেওয়া আবেদন — কোম্পানির Excel', 'Submitted application — company Excel')} onClose={() => setExcel(null)} />}
  </div>
}
