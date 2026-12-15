// EM-358 — rules of the seven-step New ID application (src/lib/newId.ts) and its place in the menu. Run:  npm run test:newid
// Owner's final order: 1 NID front & back (OCR) · 2 photo · 3 personal · 4 employment · 5 salary & commission · 6 preview/download/submit · 7 approval.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { ALT_MOBILE_BOX, BLOOD_BOX, REASON_BOX, REMARKS_BOX, LAST_FORM_STEP, NEW_ID_STEPS, OPEN_AFTER_STEP, PAY_EXTRAS, STEP, amount, applyOcr, approvalTrack, blankForm, cleanPhone, findBox, firstBadStep, missingStep,
  referenceLine, requestData, secretOf, forDevice, NEW_ID_PLACEHOLDER, stageOf, stepErrors } from '../src/lib/newId.ts'
import { hasPageAccess, linkAllowed, pageNeeds, pageState } from '../src/lib/navAccess.ts'

const src = f => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')
const ctx = (over = {}) => ({ admin: false, managers: true, docs: new Set(), blood: true, today: '2026-12-09', minAge: 18, ...over })
const full = (over = {}) => ({ ...blankForm('2026-12-09'), hub: 'h1', position: 'p1', manager: 'm1',
  full_name: 'Test Person', mobile: '01711000001', alt_mobile: '01811000002', blood_group: 'a_pos', date_of_birth: '2000-01-01', permanent_address: 'Village, Upazila',
  ref_name: 'Referrer', ref_code: '1023', nid_number: '1234567890', basic: '0', reason: 'New route', ...over })
const allDocs = new Set(['photo', 'nid_front', 'nid_back'])
const keys = (step, f, c) => Object.keys(stepErrors(step, f, c)).sort()

test('seven steps, the last one is approval and is not a form step', () => {
  assert.equal(NEW_ID_STEPS.length, 7)
  assert.equal(LAST_FORM_STEP, 5)
  assert.deepEqual(NEW_ID_STEPS.map(x => x[1]), ['NID front & back', 'Employee photo', 'Personal information', 'Employment information', 'Salary & commission',
    'Preview, download & submit', 'Approval & official ID'])
  assert.equal(OPEN_AFTER_STEP, STEP.employment, 'the server draft opens when the hub is known (step 4)')
})

test('the wizard covers every column of the company sheet except SL (25 columns, SL is written by the Excel)', () => {
  // the original "New Admin & Rider ID Creat" headings, in the issue's step order (#358)
  const covered = { 1: ['NID Front Picture', 'NID Back Picture', 'NID/ Birth Certificate Number'], 2: ['Employee Picture'],
    3: ['Name', 'Phone Number', 'Alternative Phone Number', 'Blood Group', 'Date Of Birth', 'Permament Address'],
    4: ['Hub Name', 'Designation', 'Gmail Only for Admin', 'Raferance Name & ID'],
    5: ['Basic', 'Phn bill', 'Conveyance', 'Commission', 'Pick & Drop', 'Return', 'Weight Bonus', 'Entry Com.'], 6: ['Reason', 'Remarks'] }
  assert.equal(Object.values(covered).flat().length + 1, 25)
  assert.deepEqual(PAY_EXTRAS.map(x => x.head), ['Phn bill', 'Pick & Drop', 'Return', 'Weight Bonus', 'Entry Com.'])
  const page = src('pages/employee/NewIdWizard.tsx')
  for (const word of ['Hub Name', 'Designation', 'Phone Number', 'Alternative Phone Number', 'Gmail (Only for Admin)', 'Blood Group', 'Date Of Birth', 'Permanent Address',
    'Reference Name', 'NID Number', 'Birth Certificate Number', 'Employee Picture', 'NID Front Picture', 'NID Back Picture', "'Basic'", "'Conveyance'", "'Commission'", 'Reason', 'Remarks']) {
    assert.ok(page.includes(word), `the form asks for ${word}`)
  }
})

test('step 1: NID front + back (or a birth certificate) and a valid number', () => {
  assert.deepEqual(keys(STEP.identity, full(), ctx()), ['nid_back', 'nid_front'])
  assert.deepEqual(keys(STEP.identity, full(), ctx({ docs: allDocs })), [])
  assert.deepEqual(keys(STEP.identity, full({ identity: 'birth' }), ctx({ docs: allDocs })), ['birth_certificate', 'nid_number'], 'birth certificate: its own picture, 17 digits')
  assert.deepEqual(keys(STEP.identity, full({ identity: 'birth', nid_number: '12345678901234567' }), ctx({ docs: new Set(['birth_certificate']) })), [])
  assert.deepEqual(keys(STEP.identity, full({ nid_number: '12345' }), ctx({ docs: allDocs })), ['nid_number'])
  for (const n of ['1234567890', '1234567890123', '12345678901234567', '১২৩৪৫৬৭৮৯০']) assert.deepEqual(keys(STEP.identity, full({ nid_number: n }), ctx({ docs: allDocs })), [], n)
})

test('step 2: the employee photo', () => {
  assert.deepEqual(keys(STEP.photo, full(), ctx()), ['photo'])
  assert.deepEqual(keys(STEP.photo, full(), ctx({ docs: new Set(['photo']) })), [])
})

test('step 3: personal details; the alternative number must differ; age follows the company rule; OCR boxes must be confirmed', () => {
  assert.deepEqual(keys(STEP.personal, full(), ctx()), [])
  for (const alt_mobile of ['', '   ']) assert.deepEqual(keys(STEP.personal, full({ alt_mobile }), ctx()), [])
  assert.deepEqual(keys(STEP.personal, full({ alt_mobile: '123' }), ctx()), ['alt_mobile'])
  assert.deepEqual(keys(STEP.personal, full({ mobile: '', alt_mobile: '' }), ctx()), ['mobile'])
  assert.deepEqual(keys(STEP.personal, full({ alt_mobile: '01711000001' }), ctx()), ['alt_mobile'])
  assert.deepEqual(keys(STEP.personal, full({ date_of_birth: '2012-01-01' }), ctx()), ['date_of_birth'])
  assert.deepEqual(keys(STEP.personal, full({ date_of_birth: '2027-01-01' }), ctx()), ['date_of_birth'])
  assert.deepEqual(keys(STEP.personal, full({ blood_group: '' }), ctx({ blood: false })), [], 'no blood-group box in the profile: not asked')
  assert.deepEqual(keys(STEP.personal, full(), ctx({ ocr: true })), ['verified'], 'OCR filled something: the preparer confirms it was checked')
  assert.deepEqual(keys(STEP.personal, full({ verified: true }), ctx({ ocr: true })), [])
  assert.equal(cleanPhone('+880 1711-000001'), '01711000001')
  assert.equal(cleanPhone('০১৭১১০০০০০১'), '01711000001')
})

test('step 4: hub, post, joining date, reference; Gmail only for an Admin post; a reporting manager only when there is one to choose', () => {
  assert.deepEqual(keys(STEP.employment, blankForm(), ctx()), ['hub', 'joining_date', 'manager', 'position', 'ref_name'])
  assert.deepEqual(keys(STEP.employment, full(), ctx()), [])
  assert.deepEqual(keys(STEP.employment, full(), ctx({ askDepartment: true })), ['department'])
  assert.deepEqual(keys(STEP.employment, full({ manager: '' }), ctx({ managers: false })), [])
  assert.deepEqual(keys(STEP.employment, full(), ctx({ admin: true })), ['email'])
  assert.deepEqual(keys(STEP.employment, full({ email: 'someone@yahoo.com' }), ctx({ admin: true })), ['email'])
  assert.deepEqual(keys(STEP.employment, full({ email: 'someone@gmail.com' }), ctx({ admin: true })), [])
  assert.deepEqual(keys(STEP.employment, full({ ref_name: '', ref_id: '' }), ctx()), ['ref_name'])
  assert.deepEqual(keys(STEP.employment, full({ ref_name: '', ref_id: 'e9' }), ctx()), [])
  assert.equal(referenceLine({ ref_name: 'Karim', ref_code: 'sfc-12' }), 'Karim (ID: SFC-12)')
})

test('OCR suggestions fill empty boxes, refresh their own earlier guesses, and never overwrite what a person typed', () => {
  const s = { full_name: { value: 'Sample Person' }, nid_number: { value: '1234567890' }, date_of_birth: { value: '1997-01-02' } }
  const a = applyOcr(blankForm(), s, new Set())
  assert.deepEqual([a.form.full_name, a.form.nid_number, a.form.date_of_birth], ['Sample Person', '1234567890', '1997-01-02'])
  assert.deepEqual([...a.filled].sort(), ['date_of_birth', 'full_name', 'nid_number'])
  const typed = applyOcr({ ...blankForm(), full_name: 'Typed Name', verified: true }, s, new Set())
  assert.equal(typed.form.full_name, 'Typed Name', 'a typed name is kept')
  assert.equal(typed.filled.has('full_name'), false)
  assert.equal(typed.form.verified, false, 'new OCR values must be checked again')
  const again = applyOcr(a.form, { full_name: { value: 'Sample Persen' } }, a.filled)
  assert.equal(again.form.full_name, 'Sample Persen', 'a box OCR filled may take a newer reading')
})

test('step 5: zero is an answer, empty is "not known"; Basic must be answered', () => {
  assert.equal(amount(''), null)
  assert.equal(amount('0'), 0)
  assert.equal(amount('১২,৫০০'), 12500)
  assert.ok(Number.isNaN(amount('12k')))
  assert.deepEqual(keys(STEP.pay, full({ basic: '' }), ctx()), ['basic'])
  assert.deepEqual(keys(STEP.pay, full({ basic: '0' }), ctx()), [])
  assert.deepEqual(keys(STEP.pay, full({ commission: 'x', extras: { return: 'abc' } }), ctx()), ['commission', 'extras.return'])
  const data = requestData(full({ extras: { phn_bill: '0', pick_drop: '', weight_bonus: '500' }, remarks: 'ok' }), { position: 'Rider', hub: 'DEMO-HUB' })
  assert.equal(data.phn_bill, '0', 'a typed zero travels with the request')
  assert.equal('pick_drop' in data, false, 'an empty box is left out, not turned into 0')
  assert.equal(data.weight_bonus, '500')
  assert.deepEqual([data.full_name, data.mobile, data.position, data.reason, data.remarks], ['Test Person', '01711000001', 'Rider', 'New route', 'ok'])
})

test('step 6 and the whole form: the first unfinished step is found; the database\'s gaps point to their step', () => {
  assert.deepEqual(keys(STEP.preview, full({ reason: '' }), ctx()), ['reason'])
  assert.equal(firstBadStep(full(), ctx({ docs: allDocs })), -1)
  assert.equal(firstBadStep(full(), ctx()), STEP.identity)
  assert.equal(firstBadStep(full(), ctx({ docs: new Set(['nid_front', 'nid_back']) })), STEP.photo)
  assert.equal(firstBadStep(full({ hub: '' }), ctx({ docs: allDocs })), STEP.employment)
  assert.deepEqual(['hub', 'reporting_manager', 'email', 'field:blood_group', 'emergency_contact', 'reference', 'nid_number', 'document:nid_back', 'document:photo', 'basic_salary', 'reason'].map(missingStep),
    [3, 3, 3, 2, 2, 3, 0, 0, 1, 4, 5])
})

test('profile boxes are found by code or label, in English or Bangla; archived boxes are not used', () => {
  const boxes = [{ id: '1', code: 'alt_mobile', label: 'Alternative phone number', field_type: 'text' }, { id: '2', code: 'blood_group', label: 'Blood group', field_type: 'dropdown' },
    { id: '3', code: 'x1', label: 'Pick & Drop', field_type: 'number' }, { id: '4', code: 'entry_com', label: 'এন্ট্রি', field_type: 'number' },
    { id: '5', code: 'phone_bill', label: 'Phn bill', field_type: 'number', archived_at: '2026-01-01' }, { id: '6', code: 'return_policy', label: 'Return policy read', field_type: 'checkbox' }]
  assert.equal(findBox(boxes, ALT_MOBILE_BOX)?.id, '1')
  assert.equal(findBox(boxes, BLOOD_BOX)?.id, '2')
  const by = k => findBox(boxes, PAY_EXTRAS.find(x => x.key === k).match)?.id
  assert.deepEqual([by('pick_drop'), by('entry_com'), by('phn_bill'), by('return'), by('weight_bonus')], ['3', '4', undefined, undefined, undefined])
  // the seven boxes of migration 20261209120000, by their own codes and labels
  const made = [['phn_bill', 'Phn bill'], ['pick_drop', 'Pick & Drop'], ['return_com', 'Return'], ['weight_bonus', 'Weight Bonus'], ['entry_com', 'Entry Com.']]
    .map(([code, label], i) => ({ id: 'm' + i, code, label, field_type: 'number' }))
  assert.deepEqual(PAY_EXTRAS.map(x => findBox(made, x.match)?.code), ['phn_bill', 'pick_drop', 'return_com', 'weight_bonus', 'entry_com'])
  const words = [{ id: 'w1', code: 'new_id_reason', label: 'Reason', field_type: 'text' }, { id: 'w2', code: 'new_id_remarks', label: 'Remarks', field_type: 'text' }]
  assert.deepEqual([findBox(words, REASON_BOX)?.code, findBox(words, REMARKS_BOX)?.code], ['new_id_reason', 'new_id_remarks'])
})

test('private answers never go to the device: identity, date of birth, address, pay, name, phones and reference are stripped from the local draft', () => {
  const f = full({ extras: { weight_bonus: '500' }, conveyance: '300' })
  const kept = JSON.stringify(forDevice(f))
  for (const secret of ['1234567890', '2000-01-01', 'Village, Upazila', '500', '300', 'Test Person', '01711000001', 'New route'])
    assert.equal(kept.includes(secret), false, `${secret} is not kept on the device`)
  assert.ok(kept.includes(f.hub) && kept.includes(f.position), 'the choices are kept on the device; the answers come back from the server draft')
  // the server draft is made from the first step, so an unfinished form comes back from the server, not from the phone
  // (a frontend-only release goes out before that migration: the check runs once the migration is in the tree)
  const draftFile = new URL('../../supabase/migrations/20261211140000_em358_secure_early_draft.sql', import.meta.url)
  if (existsSync(draftFile)) assert.ok(readFileSync(draftFile, 'utf8').includes(`select '${NEW_ID_PLACEHOLDER}'::text`), 'the page and the server agree on the early draft name, so it is never shown as a name')
  assert.deepEqual({ ...forDevice(f), ...secretOf(f) }, f, 'the two parts make the whole form again')
  const api = src('lib/newIdApi.ts'), page = src('pages/employee/NewIdWizard.tsx')
  assert.equal(/writeDraft\([^)]*, f\)/.test(page), false, 'the whole form is never written to the device')
  assert.ok(api.indexOf('await newIdApi.ensureRequest(id, f, names)') < api.indexOf('await hr.submitApplication(id)'), 'the request is made before the draft is closed, so a retry starts from the open form')
})

test('step 7 keeps the application number, the approval and the official ID apart', () => {
  const s = (...a) => approvalTrack(...a).map(x => x.state).join(' ')
  assert.equal(s('draft', false, null), 'now wait wait wait')
  assert.equal(s('submitted', false, null), 'done now wait wait', 'sent, but not yet in the inbox')
  assert.equal(s('submitted', true, null), 'done done now wait')
  assert.equal(s('approved', true, '1055'), 'done done done done')
  assert.equal(s('approved', true, null), 'done done done wait', 'approved is not the same as an official ID')
  assert.equal(s('rejected', true, null), 'done done bad wait')
  // a sender who may no longer read the application row still sees the right stage, from the request
  assert.deepEqual([stageOf('returned', 'submitted', 'applicant'), stageOf(null, 'submitted', 'applicant'), stageOf(null, 'done', 'active'), stageOf(null, 'rejected', 'rejected'),
    stageOf(null, null, 'applicant'), stageOf(undefined, undefined, 'active')], ['returned', 'submitted', 'approved', 'rejected', 'draft', 'approved'])
})

test('the section opens for whoever may apply, decide or take the company file — and for nobody else', () => {
  const can = (...p) => x => p.includes(x)
  const page = '/app/employee/id-files'
  assert.deepEqual(pageNeeds(page), pageNeeds(`${page}/new/123e4567-e89b-12d3-a456-426614174000`))
  assert.equal(hasPageAccess(page, can('hr.application.create')), true, 'hub manager')
  assert.equal(hasPageAccess(`${page}/files`, can('hr.request.approve')), true, 'zonal manager')
  assert.equal(hasPageAccess(`${page}/new`, can('hr.employee.view', 'hr.attendance.self')), false, 'staff / rider')
  // a role limited to a page list gets the section only when Super Admin put it on the list (like every other page)
  const manager = { can: can('hr.application.create', 'hr.employee.view'), menu: ['/app/staff/list/staff', page] }
  assert.equal(linkAllowed(page, manager, ['hr.application.create', 'hr.request.approve', 'hr.company_format.view']), true)
  assert.equal(pageState(`${page}/new`, manager), 'open')
  assert.equal(pageState(`${page}/new`, { ...manager, menu: ['/app/staff/list/staff'] }), 'not-listed')
  assert.equal(pageState(`${page}/new`, { ...manager, menu: null }), 'open', 'no page list: the permission decides')
  assert.equal(pageState(`${page}/files`, { can: can('hr.employee.view'), menu: [page] }), 'no-permission')
})

test('the wizard writes only through paths that existed before it; the company Excel is never a write', () => {
  const api = src('lib/newIdApi.ts')
  const rpcs = [...api.matchAll(/\.rpc\('([^']+)'/g)].map(m => m[1])
  assert.deepEqual(rpcs, [], 'no database function is called directly: every call goes through the existing hr / hrReq / docs / pay / fields helpers')
  const writes = [...api.matchAll(/from\('([^']+)'\)\s*\.(insert|update|upsert|delete)/g)].map(m => m[1])
  assert.deepEqual(writes, [], 'no table is written directly')
  const files = src('pages/employee/IdFiles.tsx')
  assert.ok(/<CompanyFormatDialog [^\n]*action="add_new"[^\n]*downloadOnly \/>/.test(files), 'the company format opens for the New ID action, in download-only mode')
  const wiz = src('pages/employee/NewIdWizard.tsx')
  assert.ok(/<CompanyFormatDialog people=\{\[excel\]\} action="add_new" downloadOnly/.test(wiz), 'step 6: the same Format Studio sheet, download only, before submit')
  assert.ok(/access\.can\.company_format && id && <div className="nid-excel">/.test(wiz), 'the pre-submit Excel is offered only to users allowed the company format')
  const openExcel = wiz.slice(wiz.indexOf('async function openExcel'), wiz.indexOf('const payCell'))
  assert.equal(/\.submit\(|submitApplication|ensureRequest|proposeSalary/.test(openExcel), false, 'downloading never submits, sends a request or writes the salary')
  assert.equal(/getPublicUrl/.test(api + files + src('pages/employee/NewIdWizard.tsx')), false, 'no public link to a paper is ever made')
})

test('OCR stays on the phone: recognized text is never stored, logged or sent', () => {
  const wiz = src('pages/employee/NewIdWizard.tsx')
  assert.ok(wiz.includes("const NID_LANGS = 'ben+eng'") && wiz.includes('readImage(await forOcr(file).catch(() => file), NID_LANGS'), 'Bangla + English, on the device (existing Tesseract helper), on a tidied in-memory copy')
  assert.ok(wiz.includes('warmOcr(NID_LANGS)'), 'the engine is warmed with the same languages as the reading (another set would load a second engine)')
  const reader = wiz.slice(wiz.indexOf('async function readCard'), wiz.indexOf('const CARD_TYPES'))
  assert.ok(reader.includes('extractNidText(ocrText.current.front, ocrText.current.back, today)') && reader.includes("extractNidText(side === 'front' ? text : '', side === 'back' ? text : '', today)"), 'PR #362 parser is the only reader of the text')
  assert.equal((reader.match(/\.text\b/g) ?? []).length, 3, 'the text goes to the parser and to the in-memory ref, nowhere else')
  // #383: the engine, worker, WASM core and language models are this site's own files; no CDN and no OCR service
  const ocr = src('lib/ocr.ts')
  assert.equal(/https?:\/\/|jsdelivr|unpkg|cdnjs|fetch\(|XMLHttpRequest|sendBeacon/.test(ocr), false, 'the OCR helper names no other site and sends nothing')
  assert.ok(ocr.includes('workerPath: `${OCR_DIR}/worker.min.js`, corePath: OCR_DIR, langPath: OCR_DIR'), 'worker, core and models come from this site')
  assert.equal(/ocrText|readImage|extractNidText/.test(src('lib/paperImage.ts') + src('lib/nidCheck.ts')), false, 'the picture and warning helpers never see the text')
  assert.equal(/console\.|localStorage|sessionStorage|writeDraft\([^)]*ocr/i.test(wiz.slice(wiz.indexOf('async function readCard'), wiz.indexOf('async function upload'))), false)
  assert.equal(/ocrText/.test(src('lib/newIdApi.ts')), false, 'nothing from the recognized text reaches the API layer')
})

// ---- Owner request 13 Dec 2026 (New ID fast): the card is read while the person works
test('a card still being read does not hold the form: its number is asked for when the reading ends, and always before sending', () => {
  const blankNo = full({ nid_number: '' })
  assert.deepEqual(keys(STEP.identity, blankNo, ctx({ docs: allDocs, reading: true })), [], 'step 1 may be left while the front is being read')
  assert.deepEqual(keys(STEP.identity, blankNo, ctx({ docs: allDocs })), ['nid_number'], 'the reading ended without a number: it is asked for')
  assert.deepEqual(keys(STEP.identity, full({ nid_number: '12345' }), ctx({ docs: allDocs, reading: true })), ['nid_number'], 'a wrong number typed by hand is never excused')
  assert.deepEqual(keys(STEP.identity, blankNo, ctx({ docs: new Set(['nid_back']), reading: true })), ['nid_front'], 'the pictures themselves are always needed')
  assert.deepEqual(keys(STEP.identity, full({ identity: 'birth', nid_number: '' }), ctx({ docs: new Set(['birth_certificate']), reading: true })), ['nid_number'], 'a birth certificate is typed, not read')
  // looking back from a later step: only the steps before it, and nothing is excused once the reading has ended
  assert.equal(firstBadStep(blankNo, ctx({ docs: allDocs, reading: true }), STEP.personal), -1)
  assert.equal(firstBadStep(blankNo, ctx({ docs: allDocs }), STEP.personal), STEP.identity)
  assert.equal(firstBadStep(full({ verified: false }), ctx({ docs: allDocs, ocr: true }), STEP.pay), STEP.personal, 'what a late reading filled is checked by a person before the work goes on')
  assert.equal(firstBadStep(full({ hub: '' }), ctx({ docs: allDocs }), STEP.employment), -1, 'the step the person is on is not "an earlier step"')
  const wiz = src('pages/employee/NewIdWizard.tsx')
  assert.ok(wiz.includes('firstBadStep(f, { ...ctx, reading: false })'), 'sending never excuses a missing number')
  assert.ok(wiz.includes('if (sending.current) return'), 'a second press while the first is going does nothing')
  assert.equal(/জমা দেওয়ার আগে দেখে নিন/.test(wiz), false, 'one press sends: the preview is the check')
})

test("parents' names: private like the other card details, optional, taken back with their card side", async () => {
  const f = full({ father_name: 'নমুনা পিতা', mother_name: 'নমুনা মাতা' })
  assert.equal(/নমুনা পিতা|নমুনা মাতা/.test(JSON.stringify(forDevice(f))), false, 'never written to the browser storage')
  assert.deepEqual([secretOf(f).father_name, secretOf(f).mother_name], ['নমুনা পিতা', 'নমুনা মাতা'])
  assert.deepEqual(keys(STEP.personal, full(), ctx()), [], 'not required')
  const got = applyOcr(blankForm(), { father_name: { value: 'নমুনা পিতা' }, mother_name: { value: 'নমুনা মাতা' } }, new Set())
  assert.deepEqual([got.form.father_name, got.form.mother_name, [...got.filled].sort()], ['নমুনা পিতা', 'নমুনা মাতা', ['father_name', 'mother_name']])
  const kept = applyOcr({ ...blankForm(), father_name: 'হাতে লেখা' }, { father_name: { value: 'নমুনা পিতা' } }, new Set())
  assert.equal(kept.form.father_name, 'হাতে লেখা', 'a typed name is never overwritten')
  const { idDigits } = await import('../src/lib/newId.ts')
  assert.deepEqual(['১২৩৪৫৬৭৮৯০', '123 456 7890', '1234-567-890'].map(idDigits), ['1234567890', '1234567890', '1234567890'], 'Bangla digits are the same number, not dropped')
  const api = src('lib/newIdApi.ts')
  assert.ok(api.includes('father_name: n(f.father_name), mother_name: n(f.mother_name)') && api.includes('nid_number: n(idDigits(f.nid_number))'), 'saved with the private details (employee_sensitive), through the existing row security')
})

test('a draft made on the server is used again after a failed first save; the last hub is an id only', () => {
  const wiz = src('pages/employee/NewIdWizard.tsx')
  assert.ok(wiz.includes('const made = opened.current ?? (early ? await newIdApi.draft(f.hub) : await newIdApi.open(f, department))'), 'no second applicant for the same person')
  assert.ok(wiz.includes('if (early && (!f.hub || reads.current.size > 0)) return null'), 'the page never moves to the draft address under a reading in flight')
  const hub = wiz.slice(wiz.indexOf('const hubKey'), wiz.indexOf('export function NewIdWizard'))
  assert.ok(/localStorage\.setItem\(hubKey\(me\), hub\)/.test(hub) && !/full_name|mobile|nid/.test(hub), 'only the hub id is remembered on the device')
})

test('New ID submit capability does not grant company-format exports; submitted applications allow scoped zonal exports', () => {
  const wizard = src('pages/employee/NewIdWizard.tsx')
  const dialog = src('components/CompanyFormatDialog.tsx')
  assert.ok(wizard.includes("access.view !== 'zonal' || !access.can.company_format || busy"))
  assert.ok(wizard.includes("stage === 'submitted' && canFormat"))
  const guard = dialog.slice(dialog.indexOf('export function CompanyFormatDialog'), dialog.indexOf('function AuthorizedCompanyFormatDialog'))
  assert.ok(guard.includes("props.access.view !== 'zonal' || !props.access.can.company_format"))
  assert.ok(guard.includes('props.access.scope.hubs.some(h => h.id === p.hub_id)'))
  assert.ok(guard.indexOf('return null') < guard.indexOf('<AuthorizedCompanyFormatDialog'))
  assert.ok(!guard.includes('request_new'), 'submit permission never unlocks export')
})
