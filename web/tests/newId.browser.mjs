// EM-358 — the seven-step New ID application in a real browser at phone width (390px), with the database answers faked.
// Owner's final order: 1 NID front & back (OCR fills name, NID number, date of birth, address) · 2 photo · 3 personal (check / correct)
// · 4 employment (the draft is opened on the server here and the pictures held in memory go to the private bucket) · 5 salary & commission
// · 6 preview, company 25-column Excel (zonal only; does not submit) and submit · 7 approval. OCR is faked (window.Tesseract) with synthetic text
// in the form tests; part 7 (#383) reads synthetic card pictures with the real engine served by this site — nothing faked, no CDN.
// Then: coming back to an unfinished application opens it where the work stopped; the Employees Files page gives the company-format Excel to a zonal manager only.
// Run:  npm run test:newid-ui   (SKIP_BUILD=1 reuses node_modules/.rider-dist; SHOTS=dir keeps screenshots)
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { chromium } = createRequire(import.meta.url)('playwright')

const PORT = 4193, BASE = `http://localhost:${PORT}`, KEY = 'sb-xzmrider-auth-token'
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u3', role: 'authenticated', exp: 4102444800, email: '3@xzm.com' })}.sig`
const user = { id: 'u3', email: '3@xzm.com', user_metadata: { full_name: 'DEMO Manager' }, app_metadata: {}, aud: 'authenticated', role: 'authenticated' }
const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user }
const env = { ...process.env, VITE_SUPABASE_URL: 'https://xzmrider.supabase.co', VITE_SUPABASE_ANON_KEY: 'demo' }
const run = (args) => new Promise((ok, no) => spawn('npx', args, { env, stdio: 'inherit', shell: process.platform === 'win32' }).on('exit', c => c ? no(new Error(args.join(' '))) : ok()))
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const NEW = '11111111-2222-4333-8444-555555555555'
const HOME = '/app/employee/id-files'

const MANAGER = ['hr.employee.view', 'hr.request.view', 'hr.request.create', 'hr.application.create', 'hr.application.view']
const ZONAL = ['hr.employee.view', 'hr.request.view', 'hr.request.approve', 'hr.request.create', 'hr.application.create', 'hr.application.view', 'hr.application.approve', 'hr.company_format.view', 'zonal.dashboard.view']
const accessOf = zonal => ({ employee_id: 'e3', view: zonal ? 'zonal' : 'manager',
  pages: { staff_self: false, manager_staff: !zonal, manager_official: !zonal, zonal_staff: zonal, zonal_official: zonal },
  scope: { hubs: [{ id: 'h1', zone_id: 'z1', code: 'DEMO-HUB', name: 'DEMO Hub' }] },
  can: { view_list: true, see_sensitive: false, edit_profile: false, request_new: true, request_exit: true, decide_requests: zonal, add_new_direct: zonal, issue_id: zonal,
    change_status: zonal, transfer: zonal, delete_wrong_entry: zonal, bring_people: true, company_format: zonal, export_list: false, manage_formats: zonal } })

/** One browser context with its own fake database. `seed` puts rows in before the page opens. */
async function open(browser, path, { zonal = false, seed = {}, failSubmitOnce = false, realOcr = false, device = {}, noEarly = false, twoHubs = false, lastHub = '', slowSubmit = 0, raceRequest = false, ocrDown = false, ocrDelay = 0 } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 860 }, serviceWorkers: 'block', locale: 'bn-BD', timezoneId: 'Asia/Dhaka', ...device })
  await ctx.addInitScript(({ k, v }) => localStorage.setItem(k, v), { k: KEY, v: JSON.stringify(session) })
  if (lastHub) await ctx.addInitScript(h => { if (!localStorage.getItem('xzm_new_id_hub:u3')) localStorage.setItem('xzm_new_id_hub:u3', h) }, lastHub)
  // OCR on the phone, faked: synthetic card text by side (no real person). Records which languages were asked.
  if (!realOcr) await ctx.addInitScript(() => {
    window.__ocr = []
    window.Tesseract = { createWorker: async (langs, _oem, opts) => ({ terminate: async () => {}, recognize: async file => {
      window.__ocr.push(langs.join('+')); opts?.logger?.({ status: 'recognizing text', progress: 0.5 })
      if (/slow/.test(file.name)) await new Promise(r => setTimeout(r, 1500))
      const wait = /wait(\d+)/.exec(file.name); if (wait) await new Promise(r => setTimeout(r, Number(wait[1])))
      const text = /clash/.test(file.name) ? 'NID No: 0987654321\nঠিকানা: অন্য গ্রাম, নাটোর'
        : /front-other/.test(file.name) ? 'গণপ্রজাতন্ত্রী বাংলাদেশ সরকার\nName: Other Sample\nNID No: ১১১২ ২২৩ ৩৩৪'
        : /back-other/.test(file.name) ? 'ঠিকানা: দ্বিতীয় নমুনা পাড়া, বাগাতিপাড়া, নাটোর' : /front/.test(file.name) ? 'গণপ্রজাতন্ত্রী বাংলাদেশ সরকার\nনাম: নমুনা ব্যক্তি\nName: Sample Rider\nপিতা: অন্য ব্যক্তি\nDate of Birth: 02 Jan 1997\nNID No: ১২৩৪ ৫৬৭ ৮৯০'
        : /back/.test(file.name) ? 'ঠিকানা: নমুনা গ্রাম, নাটোর সদর, নাটোর\nরক্তের গ্রুপ: B+' : ''
      return { data: { text, confidence: 80 } }
    } }) }
  })
  // every address the page asks for, so part 7 can show the card is read with files of this site only
  const hosts = new Set()
  ctx.on('request', q => { try { hosts.add(new URL(q.url()).host) } catch { /* data: / blob: */ } })
  await ctx.route(/fonts\.(googleapis|gstatic)|cdn\.jsdelivr\.net|openstreetmap/, r => r.abort())
  const db = { emp: null, app: null, sens: null, values: [], docs: [], comp: [], reqs: [], records: [], sheets: [], ...seed }
  const calls = { start: [], draft: [], patch: [], propose: [], submit: [], request: [], upload: [], sign: 0, writes: [], refused: 0 }
  let failing = failSubmitOnce
  await ctx.route(/xzmrider\.supabase\.co/, async r => {
    const req = r.request(), u = req.url(), m = req.method()
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' }
    const j = (d, status = 200) => r.fulfill({ status, contentType: 'application/json', headers: { ...cors, 'content-range': '0-0/0' }, body: JSON.stringify(d) })
    const body = () => { try { return req.postDataJSON() } catch { return null } }
    if (m === 'OPTIONS') return r.fulfill({ status: 200, headers: cors })
    if (u.includes('/auth/v1/user')) return j(user)
    // ---- storage: private bucket, signed links only
    if (u.includes('/storage/v1/object/sign/') && m === 'POST') { calls.sign++; return j({ signedURL: `/object/sign/employee-docs/x.png?token=t${calls.sign}` }) }
    if (u.includes('/storage/v1/object/public/')) { calls.writes.push('PUBLIC ' + u); return j({}, 400) }
    if (u.includes('/storage/v1/object/')) {
      if (m === 'GET') return r.fulfill({ status: 200, contentType: 'image/png', headers: cors, body: PNG })
      if (db.failUpload) { calls.uploadFailed = (calls.uploadFailed ?? 0) + 1; return j({ statusCode: '500', error: 'DEMO storage down', message: 'DEMO storage down' }, 500) }
      calls.upload.push(u.split('/storage/v1/object/')[1]); return j({ Key: 'k', Id: 'i' })
    }
    // ---- functions
    if (u.includes('rpc/my_permissions')) return j((zonal ? ZONAL : MANAGER).map(permission_code => ({ permission_code, scope_type: zonal ? 'zone' : 'hub', zone_id: 'z1', hub_id: zonal ? null : 'h1', is_super: false })))
    if (u.includes('rpc/my_menu')) return j(null)
    if (u.includes('rpc/my_employee_id')) return j('e3')
    if (u.includes('rpc/employee_mgmt_access')) { if (db.failAccess) return j({ code: 'PGRST000', message: 'DEMO access unavailable' }, 503); const a = accessOf(zonal); if (twoHubs) a.scope.hubs.push({ id: 'h2', zone_id: 'z1', code: 'DEMO-HUB-2', name: 'DEMO Same Zone Hub' }); return j(a) }
    if (u.includes('rpc/hr_document_access')) { const b = body(); (calls.access ??= []).push(b?.p_action); return j(true) }
    if (u.includes('rpc/hr_lookup_employee')) return j(body()?.p_code === '1023' ? [{ id: 'e9', employee_code: '1023', full_name: 'DEMO Referrer', position_name: 'Rider', hub_name: 'DEMO Hub', status: 'active' }] : [])
    if (u.includes('rpc/hr_start_application')) {
      const b = body(); calls.start.push(b)
      db.emp = { id: NEW, employee_code: null, full_name: b.p_full_name, full_name_bn: null, mobile: b.p_mobile, email: null, hub_id: b.p_hub, zone_id: 'z1', position_id: b.p_position, department_id: b.p_department,
        reporting_manager_id: null, emergency_contact_phone: null, reference_info: null, joining_date: null, status: 'applicant', status_since: null, archived_at: null, profile_id: null, created_at: '2026-12-09T04:00:00Z', updated_at: '2026-12-09T04:00:00Z' }
      db.app = { id: 'a1', employee_id: NEW, status: 'draft', submitted_at: null, reviewed_at: null, review_note: null, created_at: '2026-12-09T04:00:00Z', created_by: 'u3' }
      return j(NEW)
    }
    if (u.includes('rpc/hr_new_id_draft')) {   // EM-358: a one-hub preparer's server draft, made when step 1 is saved
      if (noEarly) return j({ code: 'PGRST202', message: 'Could not find the function public.hr_new_id_draft(p_hub) in the schema cache', details: null, hint: null }, 404)   // production today
      const b = body(); calls.draft.push(b)
      db.emp = { id: NEW, employee_code: null, full_name: 'নতুন আবেদন (খসড়া)', full_name_bn: null, mobile: null, email: null, hub_id: b.p_hub, zone_id: 'z1', position_id: null, department_id: null,
        reporting_manager_id: null, emergency_contact_phone: null, reference_info: null, joining_date: null, status: 'applicant', status_since: null, archived_at: null, profile_id: null, created_at: '2026-12-09T04:00:00Z', updated_at: '2026-12-09T04:00:00Z' }
      db.app = { id: 'a1', employee_id: NEW, status: 'draft', submitted_at: null, reviewed_at: null, review_note: null, created_at: '2026-12-09T04:00:00Z', created_by: 'u3' }
      return j(NEW)
    }
    if (u.includes('rpc/hr_application_missing_fields')) return j([...(db.comp.length ? [] : ['basic_salary']), ...['photo', 'nid_front', 'nid_back'].filter(t => !db.docs.some(d => d.doc_type === t)).map(t => 'document:' + t)])
    if (u.includes('rpc/hr_propose_compensation')) { const b = body()
      if (db.comp.length) { calls.refused++; return j({ code: 'P0001', message: 'This employee already has a pending salary proposal.', details: null, hint: null }, 400) }
      calls.propose.push(b)
      db.comp = [{ id: 'c1', effective_from: b.p_effective_from, effective_to: null, basic_salary: b.p_basic, transport_allowance: b.p_transport, commission: b.p_commission, status: 'pending', reason: b.p_reason }]; return j('c1') }
    if (u.includes('rpc/hr_submit_application')) { calls.submit.push(body()); if (slowSubmit) await new Promise(ok => setTimeout(ok, slowSubmit))
      if (failing) { failing = false; return r.abort('internetdisconnected') }   // the network drops exactly here
      db.app.status = 'submitted'; return j(null) }
    if (u.includes('rpc/hr_request_submit')) { const b = body(); calls.request.push(b)
      const raced = raceRequest && calls.request.length === 1   // another phone filed the request first: the database refuses the second
      db.reqs = [{ id: 'r1', request_no: 'REQ-000358', format_id: 'f1', kind: 'id_create', employee_id: b.p_employee, zone_id: 'z1', hub_id: b.p_hub, data: b.p_data, note: b.p_note, status: 'submitted', submitted_by: 'u3',
        decided_at: null, decision_note: null, result: null, ref_name: b.p_ref_name, ref_code: b.p_ref_code, created_at: '2026-12-09T05:00:00Z' }]
      return raced ? j({ code: '23505', message: 'duplicate key value violates unique constraint "hr_requests_one_open_id_create"', details: null, hint: null }, 409) : j('r1') }
    if (u.includes('rpc/hr_reference_request')) return j('rr1')
    if (u.includes('rpc/hr_sheet_people')) { const b = body(); calls.sheet = (calls.sheet ?? 0) + 1
      if (!zonal) return j({ code: '42501', message: 'Company-format files are available to zonal management only.' }, 403)
      const cf = Object.fromEntries(db.values.map(v => [{ cf1: 'alt_mobile', cf2: 'blood_group' }[v.field_id] ?? v.field_id, v.value]))
      const all = { ...db.emp, hub_name: 'DEMO Hub', position_name: 'Rider', ...(db.sens ?? {}), ...Object.fromEntries(Object.entries(cf).map(([k, v]) => ['cf:' + k, v])),
        ...Object.fromEntries(db.docs.map(d => ['doc:' + d.doc_type, true])) }   // a draft has no linked referrer yet: the file takes the typed reference
      return j(Object.fromEntries(b.p_ids.map(id => [id, Object.fromEntries(b.p_fields.filter(f => f in all).map(f => [f, all[f]]))]))) }
    if (u.includes('/rpc/')) return j(null)
    // ---- tables
    const table = /\/rest\/v1\/([a-z_]+)/.exec(u)?.[1]
    if (m !== 'GET' && m !== 'HEAD') calls.writes.push(`${m} ${table}`)
    if (table === 'zones') return j([{ id: 'z1', name: 'DEMO Zone', archived_at: null }])
    if (table === 'hubs') return j([{ id: 'h1', zone_id: 'z1', code: 'DEMO-HUB', name: 'DEMO Hub', archived_at: null }, ...(twoHubs ? [{ id: 'h2', zone_id: 'z1', code: 'DEMO-HUB-2', name: 'DEMO Same Zone Hub', archived_at: null }] : [])])
    if (table === 'departments') return j([{ id: 'd1', organization_id: 'o1', code: 'OPS', name: 'Operations', name_bn: null, status: 'active', archived_at: null }])
    if (table === 'positions') return j([{ id: 'p-rider', employee_category: 'staff', department_id: 'd1', code: 'RIDER', name: 'Rider', name_bn: 'রাইডার', status: 'active', archived_at: null },
      { id: 'p-mgr', employee_category: 'official', department_id: 'd1', code: 'MANAGER', name: 'Hub Manager', name_bn: 'হাব ম্যানেজার', status: 'active', archived_at: null }])
    if (table === 'employee_custom_fields') return j([{ id: 'cf1', section_id: 's1', code: 'alt_mobile', label: 'Alternative phone number', label_bn: null, field_type: 'text', is_required: false, is_visible: true, options: [], sort_order: 1, zone_id: null, archived_at: null },
      { id: 'cf2', section_id: 's1', code: 'blood_group', label: 'Blood group', label_bn: null, field_type: 'dropdown', is_required: true, is_visible: true, options: [{ value: 'a_pos', label: 'A+' }, { value: 'o_pos', label: 'O+' }], sort_order: 2, zone_id: null, archived_at: null }])
    if (table === 'hr_request_formats') return j([{ id: 'f1', code: 'ID_CREATE', kind: 'id_create', name: 'ID CREATE', name_bn: null, fields: [], needs_employee: false, self_service: false, sort_order: 1, archived_at: null }])
    if (table === 'employees') {
      if (m === 'PATCH') { const b = body(); calls.patch.push(b); if (db.failNextSave) { db.failNextSave = false; return j({ code: 'P0001', message: 'DEMO save failed', details: null, hint: null }, 400) } if (db.emp) Object.assign(db.emp, b, { updated_at: new Date(Date.now() + 5000).toISOString() }); return j([]) }   // the server's clock after the device draft, as on staging
      if (/mobile=eq\./.test(u)) return j([])
      if (/status=eq\.active/.test(u)) return j([{ id: 'e3', employee_code: '3003', full_name: 'DEMO Manager', hub_id: 'h1', status: 'active' }, { id: 'e4', employee_code: '3004', full_name: 'DEMO Staff', hub_id: 'h1', status: 'active' }])
      return j(db.emp && (u.includes(NEW) || /hub_id=eq\.h1/.test(u)) ? [db.emp] : [])
    }
    if (table === 'employee_sensitive') { if (m === 'GET' && db.failSensitive) return j({ code: 'PGRST000', message: 'DEMO draft read unavailable' }, 503); if (m === 'POST') {
      // the database's unique key on the identity number: says only that the number is on file, never whose
      if (db.takenNid && body().nid_number === db.takenNid) { calls.dup = (calls.dup ?? 0) + 1; return j({ code: '23505', message: 'duplicate key value violates unique constraint "employee_sensitive_nid_number_key"', details: null, hint: null }, 409) }
      db.sens = { ...(db.sens ?? {}), ...body() }; return j([]) } return j(db.sens ? [db.sens] : []) }
    if (table === 'employee_custom_field_values') { if (m === 'POST') { db.values.push(body()); return j([]) } if (m === 'PATCH') return j([]); return j(db.values) }
    if (table === 'employee_documents') { if (m === 'POST') { db.docs.unshift({ id: 'doc' + db.docs.length, verified_at: null, archived_at: null, created_at: '2026-12-09T04:30:00Z', ...body() }); return j([]) } return j(db.docs) }
    if (table === 'employee_compensation') return j(db.comp)
    if (table === 'employee_applications') return j(db.app ? [db.app] : [])
    if (table === 'hr_requests') return j(db.reqs)
    if (table === 'hr_record_files') return j(db.records)
    if (table === 'company_sheets') return j(db.sheets)
    return j([])
  })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  const engine = []; page.on('response', r => { if (/\/ocr\//.test(r.url())) engine.push(`${r.status()} ${r.url().split('/').pop()}`) })   // every engine file the page or its worker asks for
  if (ocrDelay) await ctx.route('**/ocr/**', async r => { await new Promise(ok => setTimeout(ok, ocrDelay)); await r.continue() })   // a slow connection: every engine file is late
  if (ocrDown) await ctx.route('**/ocr/**', r => r.abort('internetdisconnected'))   // before the page: the engine is asked for as soon as step 1 shows
  await page.goto(BASE + path)
  return { ctx, page, db, calls, errors, hosts, engine }
}

if (!process.env.SKIP_BUILD) await run(['vite', 'build', '--outDir', 'node_modules/.rider-dist'])
const srv = spawn('npx', ['vite', 'preview', '--outDir', 'node_modules/.rider-dist', '--port', String(PORT), '--strictPort'], { env, stdio: 'ignore', shell: process.platform === 'win32' })
for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break } catch { /* starting */ } await new Promise(r => setTimeout(r, 500)) }
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
let passed = 0
const ok = (name) => { passed++; console.log(`ok   ${name}`) }
const shot = async (page, name) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true })
  // SHOT_LOG=1 writes a small JPEG into the log (for a run whose files cannot be downloaded)
  if (process.env.SHOT_LOG) { const s = (await page.screenshot({ type: 'jpeg', quality: 35 })).toString('base64'); for (let i = 0, k = 0; i < s.length; i += 3000, k++) console.log(`SHOT|${name}|${k}|${s.slice(i, i + 3000)}`) }
}
const narrow = async (page, where) => { const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); assert.ok(wide <= 1, `${where}: no sideways scroll at 390px (over by ${wide})`) }
const step = (page, no) => page.locator('.nid-step h2', { hasText: new RegExp(`^${no}\\.`) })
const next = (page) => page.locator('.nid-actions').getByRole('button', { name: /পরের ধাপ/ }).click()
/** EM-358 Phase 2: a picture is shown (tidied, with its problems) before it is kept — press "use" in that dialog. */
const keep = async (page) => { const b = page.locator('.da-modal .da-modal-acts button[data-autofocus]'); await b.waitFor({ timeout: 15000 }); await b.click(); await page.locator('.da-modal').waitFor({ state: 'detached' }) }
const send = (page) => page.locator('.nid-actions').getByRole('button', { name: /আবেদন জমা দিন/ }).click()
const box = (page, label) => page.locator('.nid-step label.da-field', { hasText: label }).locator('input,select,textarea').first()

try {
  { // Independent regression: temporary access API failure never grants access or writes a draft.
    const { ctx, page, db, calls, errors } = await open(browser, HOME + '/new', { seed: { failAccess: true } })
    try {
      const retry = page.getByRole('button', { name: /আবার চেষ্টা করুন|Try again/ })
      await retry.waitFor({ timeout: 15000 })
      assert.equal(await page.locator('.nid-step').count(), 0, 'no form while access is unavailable')
      db.failAccess = false
      await retry.click()
      await step(page, '১').waitFor({ timeout: 15000 })
      assert.deepEqual([calls.start.length, calls.draft.length, calls.submit.length, calls.request.length], [0, 0, 0, 0])
      assert.deepEqual(errors, [])
      ok('temporary access failure: retry opens the allowed wizard, without creating an application')
    } finally { await ctx.close() }
  }
  { // 1. the section's home: the manager gets "new ID", not the zonal tools
    const { ctx, page, errors } = await open(browser, HOME)
    await page.locator('a.idf-card.main').waitFor({ timeout: 15000 })
    assert.match(await page.locator('a.idf-card.main').innerText(), /নতুন আইডি খুলুন/)
    assert.equal(await page.locator('a.idf-card[href="/app/employee/formats"]').count(), 0, 'no Format Studio for a manager')
    assert.equal(await page.locator('a.idf-card[href="/app/zonal/requests"]').count(), 0, 'no approval inbox for a manager')
    await page.locator('a.nl[href="/app/employee/id-files"]').waitFor({ state: 'attached', timeout: 10000 })
    await narrow(page, 'home'); assert.deepEqual(errors, [])
    await shot(page, '0-home-manager'); await ctx.close()
    ok('home: a manager sees New ID and the files, not the zonal tools; the menu has the section') }

  { // Dashboard: visible requests are counted before filtering; filtering is read-only at phone width.
    const req = (id, name, status) => ({ id, request_no: 'DEMO-' + id, kind: 'id_create', employee_id: null, hub_id: 'h1',
      data: { full_name: name }, status, submitted_by: 'u3', created_at: '2026-12-09T05:00:00Z',
      decided_at: null, decision_note: null, result: null })
    const { ctx, page, calls, errors } = await open(browser, HOME, { seed: { reqs: [
      req('wait', 'DEMO Waiting', 'submitted'), req('work', 'DEMO Processing', 'processing'),
      req('done', 'DEMO Approved', 'done'), req('no', 'DEMO Rejected', 'rejected'),
    ] } })
    try {
      const overview = page.getByRole('region', { name: 'আবেদনের সারসংক্ষেপ' })
      const list = page.locator('section.panel').filter({ has: page.getByRole('heading', { name: 'জমা দেওয়া আবেদন', exact: true }) })
      await list.getByText('DEMO Waiting', { exact: true }).waitFor({ timeout: 15000 })
      const count = label => overview.getByText(label, { exact: true }).locator('..').locator('strong').innerText()
      assert.match(await count('অপেক্ষমাণ / চলমান'), /^(2|২)$/)
      assert.match(await count('অনুমোদিত / সম্পন্ন'), /^(1|১)$/)
      assert.match(await count('বাতিল (রিজেক্ট)'), /^(1|১)$/)
      assert.equal(await list.locator('.idf-row').count(), 4)
      const before = calls.writes.length
      await list.locator('select').selectOption('waiting')
      await page.waitForFunction(() => document.querySelectorAll('section.panel .idf-row').length === 2)
      assert.match(await list.innerText(), /DEMO Waiting/)
      assert.match(await list.innerText(), /DEMO Processing/)
      assert.doesNotMatch(await list.innerText(), /DEMO Approved|DEMO Rejected/)
      await list.locator('select').selectOption('done')
      await list.getByText('DEMO Approved', { exact: true }).waitFor()
      assert.equal(await list.locator('.idf-row').count(), 1)
      await list.locator('select').selectOption('rejected')
      await list.getByText('DEMO Rejected', { exact: true }).waitFor()
      assert.equal(await list.locator('.idf-row').count(), 1)
      await list.locator('select').selectOption('all')
      await list.getByText('DEMO Waiting', { exact: true }).waitFor()
      assert.equal(await list.locator('.idf-row').count(), 4)
      assert.equal(calls.writes.length, before, 'changing the dashboard filter does not write data')
      await narrow(page, 'status dashboard'); assert.deepEqual(errors, [])
      await shot(page, '0b-dashboard-status')
      ok('dashboard: scoped counts, waiting/done/rejected/all filters and no writes')
    } finally { await ctx.close() }
  }

  { // 2. all seven steps in the owner's order
    const { ctx, page, db, calls, errors } = await open(browser, `${HOME}/new`)
    await step(page, '১').waitFor({ timeout: 15000 })
    await next(page)                                                 // nothing given yet
    const t1 = await page.locator('.nid-step').innerText()
    assert.match(t1, /এনআইডির সামনের ছবি দিন/); assert.match(t1, /এনআইডি নম্বর ১০, ১৩ বা ১৭ অঙ্কের হবে/)
    assert.equal(await page.locator('.nid-paper[data-doc=nid_front] input[capture=environment]').count(), 1, 'camera button (Android back camera)')
    assert.equal(await page.locator('.nid-paper[data-doc=nid_front] input[type=file]:not([capture])').count(), 1, 'gallery button')
    await page.locator('.nid-paper[data-doc=nid_front] input[type=file]:not([capture])').setInputFiles({ name: 'nid-front.png', mimeType: 'image/png', buffer: PNG })
    await page.locator('.da-modal .paper-check img').waitFor({ timeout: 15000 })
    assert.match(await page.locator('.da-modal').innerText(), /ছবি খুব ছোট/, 'a tiny picture is named before it is kept')
    assert.equal(await page.locator('.da-modal input[capture=environment]').count(), 1, 'retake with the camera from the check')
    assert.equal(calls.upload.length, 0, 'nothing is kept before "use"')
    await shot(page, '1a-picture-check')
    await keep(page)
    await page.waitForFunction(() => [...document.querySelectorAll('.nid-step input')].some(i => i.value === '1234567890'), null, { timeout: 15000 })
    await page.locator('.nid-paper[data-doc=nid_back] input[capture=environment]').setInputFiles({ name: 'nid-back.png', mimeType: 'image/png', buffer: PNG })
    await keep(page)
    await page.locator('.nid-scan[data-scan=back][data-result=ok]').waitFor({ timeout: 15000 })
    assert.match(await page.locator('.nid-scan[data-scan=front]').innerText(), /৫টি তথ্য পাওয়া গেছে/, 'what was read from the front is listed (names, father, date of birth, number)')
    assert.deepEqual(await page.evaluate(() => window.__ocr), ['ben+eng', 'ben+eng'], 'Bangla + English, read on the phone')
    assert.equal(calls.upload.length + calls.start.length + calls.draft.length, 0, 'nothing leaves the phone before step 1 is saved')
    await narrow(page, 'step 1'); await shot(page, '1-nid-ocr')
    await next(page)
    // a one-hub preparer: step 1 opens the server draft (secure auto save), the card pictures and what OCR read go to it
    await page.waitForURL(new RegExp(`${HOME}/new/${NEW}`))
    await step(page, '২').waitFor({ timeout: 15000 })
    assert.deepEqual([calls.draft.length, calls.draft[0].p_hub, calls.start.length], [1, 'h1', 0], 'the draft is opened once, at step 1, for the hub')
    assert.deepEqual(db.docs.map(d => d.doc_type).sort(), ['nid_back', 'nid_front'], 'the card pictures went up with the draft')
    assert.deepEqual([db.sens?.nid_number, db.emp.full_name], ['1234567890', 'Sample Rider'], 'what OCR read is in the server draft, not on the phone')
    await next(page)
    assert.match(await page.locator('.nid-papers').innerText(), /কর্মীর ছবি দিন/, 'the photo is required')
    await page.locator('.nid-paper[data-doc=photo] input[type=file]:not([capture])').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: PNG })
    await keep(page)
    await page.locator('.nid-paper[data-doc=photo].has').waitFor()
    await narrow(page, 'step 2'); await shot(page, '2-photo')
    await next(page)
    await step(page, '৩').waitFor()
    assert.equal(await box(page, 'নাম (ইংরেজি)').inputValue(), 'Sample Rider', 'English name from the card')
    assert.equal(await box(page, 'নাম (বাংলা)').inputValue(), 'নমুনা ব্যক্তি', 'Bangla name from the card')
    assert.equal(await box(page, 'পিতার নাম').inputValue(), 'অন্য ব্যক্তি', "father's name from the card, in its own box")
    assert.equal(await box(page, 'মাতার নাম').inputValue(), '', 'a name the card did not give is left empty, and is not required')
    assert.equal(await box(page, 'জন্মতারিখ').inputValue(), '1997-01-02')
    assert.equal(await box(page, 'স্থায়ী ঠিকানা').inputValue(), 'নমুনা গ্রাম, নাটোর সদর, নাটোর', 'address from the back')
    await box(page, 'নাম (ইংরেজি)').fill('Sample Rider Uddin')     // a manual correction
    await box(page, /^ফোন নম্বর/).fill('01799000003')
    await box(page, 'বিকল্প ফোন').fill('01799000003')
    await box(page, 'রক্তের গ্রুপ').selectOption('a_pos')
    await next(page)
    const t3 = await page.locator('.nid-step').innerText()
    assert.match(t3, /মূল নম্বর থেকে আলাদা/, 'the alternative number must differ')
    assert.match(t3, /কার্ডের সাথে মিলিয়ে দেখে টিক দিন/, 'OCR values must be confirmed by a person')
    await box(page, 'বিকল্প ফোন').fill('01899000003')
    await page.locator('.nid-check input').check()
    await narrow(page, 'step 3'); await shot(page, '3-personal-verified')
    await page.waitForTimeout(1100)                                  // the auto save of the device draft
    const kept = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('xzm_draft:')).map(k => localStorage.getItem(k)).join('|'))
    assert.ok(kept.includes('h1'), 'the choices are saved on the device while the form is open')
    assert.equal(/Sample Rider|01799000003|01899000003|1234567890|1997-01-02|নমুনা|গণপ্রজাতন্ত্রী/.test(kept), false, 'name, phones, NID number, date of birth, address and card text are not kept on the device')
    await next(page)
    await step(page, '৪').waitFor()
    assert.equal(calls.start.length + calls.draft.length, 1, 'no second draft while the form goes on')
    await box(page, 'পদবি').selectOption('p-rider')
    assert.match(await page.locator('.nid-kind').innerText(), /Rider \/ Staff/)
    assert.equal(await page.locator('.nid-step label.da-field', { hasText: 'Gmail' }).count(), 0, 'no Gmail box for a rider post')
    await page.waitForFunction(() => [...document.querySelectorAll('.nid-step select')].some(s => s.value === 'e3'), null, { timeout: 10000 })
    await box(page, 'রেফারেন্সের আইডি').fill('1023')
    await page.locator('.nid-find button').click()
    await page.waitForFunction(() => [...document.querySelectorAll('.nid-step input')].some(i => i.value === 'DEMO Referrer'), null, { timeout: 10000 })
    await narrow(page, 'step 4'); await shot(page, '4-employment')
    await next(page)
    await step(page, '৫').waitFor({ timeout: 15000 })
    assert.deepEqual([calls.draft.length, calls.start.length], [1, 0], 'still the one draft')
    assert.deepEqual([db.emp.full_name, db.emp.mobile, db.emp.hub_id, db.emp.position_id, db.emp.department_id], ['Sample Rider Uddin', '01799000003', 'h1', 'p-rider', 'd1'], 'the manual correction reached the draft')
    assert.deepEqual([db.emp.full_name_bn, db.emp.emergency_contact_phone, db.emp.reporting_manager_id, db.emp.reference_info], ['নমুনা ব্যক্তি', '01899000003', 'e3', 'DEMO Referrer (ID: 1023)'])
    assert.deepEqual([db.sens.nid_number, db.sens.date_of_birth, db.sens.permanent_address], ['1234567890', '1997-01-02', 'নমুনা গ্রাম, নাটোর সদর, নাটোর'])
    assert.deepEqual([db.sens.father_name, db.sens.mother_name], ['অন্য ব্যক্তি', null], 'the parents are kept with the private details (employee_sensitive)')
    assert.equal(await page.evaluate(() => localStorage.getItem('xzm_new_id_hub:u3')), 'h1', 'the hub is remembered for the next application (an id, nothing personal)')
    assert.deepEqual(db.docs.map(d => d.doc_type).sort(), ['nid_back', 'nid_front', 'photo'], 'the three pictures are in the draft')
    assert.ok(calls.upload.every(p => p.startsWith(`employee-docs/employee/${NEW}/`)), 'pictures go to the private bucket, under the applicant')
    await next(page)
    assert.match(await page.locator('.nid-step').innerText(), /Basic লিখুন/, 'Basic must be answered (0 is an answer)')
    await box(page, 'Basic').fill('0')
    await box(page, 'Weight Bonus').fill('500')
    await narrow(page, 'step 5'); await shot(page, '5-pay')
    await next(page)
    await step(page, '৬').waitFor()
    assert.equal(calls.propose.length, 0, 'the salary proposal is not written while the form is open')
    const t6 = await page.locator('.nid-step').innerText()
    assert.match(t6, /Sample Rider Uddin/); assert.match(t6, /1234567890/); assert.match(t6, /Weight Bonus 500/)
    assert.equal(await page.locator('.nid-excel').count(), 0, 'no company Excel for a hub manager (zonal permission)')
    // A failed save must not navigate away, whichever backward control was used.
    const backButton = page.locator('.nid-actions').getByRole('button', { name: /আগের ধাপ/ })
    const editButton = page.locator('.nid-sum > div', { hasText: 'হাব ও পদবি' }).getByRole('button', { name: 'বদলান' })   // the employment row's own Edit
    for (const control of [backButton, editButton]) {
      db.failNextSave = true
      await control.click()
      await page.locator('.nid-step .da-error').waitFor({ timeout: 10000 })
      await step(page, '৬').waitFor()
      assert.match(await page.locator('.nid-step').innerText(), /Sample Rider Uddin/)
      await control.waitFor({ state: 'visible' })
    }
    await editButton.click()   // retry: back to step 4 from the preview
    await step(page, '৪').waitFor()
    await page.locator('.nid-stepper, .stepper').first().waitFor()
    for (let i = 0; i < 2; i++) await next(page)
    await step(page, '৬').waitFor()
    await box(page, 'কারণ (Reason)').fill('DEMO new route')
    await box(page, 'মন্তব্য (Remarks)').fill('DEMO remark')
    assert.match(await page.locator('[data-submit-note]').innerText(), /একবার চাপুন/, 'the preview says one press sends it')
    await narrow(page, 'step 6'); await shot(page, '6-preview')
    await send(page)                                                 // one press: the preview is the check, no second dialog
    await step(page, '৭').waitFor({ timeout: 15000 })
    assert.equal(await page.locator('.da-modal').count(), 0, 'no confirmation dialog stands between the preview and sending')
    const end = await page.locator('.nid-step').innerText()
    assert.match(end, /REQ-000358/); assert.match(end, /যাচাইয়ের অপেক্ষায়/); assert.match(end, /অনুমোদনের সময় বসবে/, 'no official ID before approval')
    assert.deepEqual([calls.draft.length + calls.start.length, calls.propose.length, calls.submit.length, calls.request.length], [1, 1, 1, 1], 'one draft, one salary proposal, one application, one request')
    assert.equal(calls.propose[0].p_basic, 0, 'a typed zero is sent as zero')
    const sent = calls.request[0]
    assert.deepEqual([sent.p_employee, sent.p_hub, sent.p_data.full_name, sent.p_data.reason, sent.p_data.remarks, sent.p_data.weight_bonus, sent.p_ref_name, sent.p_ref_code],
      [NEW, 'h1', 'Sample Rider Uddin', 'DEMO new route', 'DEMO remark', '500', 'DEMO Referrer', '1023'])
    assert.equal('phn_bill' in sent.p_data, false, 'a box left empty is not sent as 0')
    assert.equal(calls.writes.some(w => /^PUBLIC/.test(w)), false, 'no public link was asked for')
    assert.deepEqual([...new Set(calls.writes.map(w => w.split(' ')[1]).filter(t => /^(employee|hr_|company)/.test(t ?? '')))].sort(),
      ['employee_custom_field_values', 'employee_documents', 'employee_sensitive', 'employees'], 'of the employee tables, only the draft\'s own rows are written')
    assert.equal(await page.locator('.nid-actions').getByRole('button', { name: /আবেদন জমা দিন/ }).count(), 0, 'a sent application cannot be sent again')
    assert.equal(await page.locator('.nid-actions a[data-another]').getAttribute('href'), `${HOME}/new`, 'Create another ID is one tap away')
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('xzm_draft:')).length), 0, 'nothing of the form is left on the device after sending')
    await narrow(page, 'step 7'); assert.deepEqual(errors, [])
    await shot(page, '7-approval-status'); await ctx.close()
    ok('seven steps: OCR fills from the card, secure server draft from step 1, manual correction, nothing personal on the device, sent exactly once') }

  { // 6b. #383 audit: a replaced side takes its old values back; front and back that disagree leave the box empty; a typed value stays;
    //     a reading that is no longer wanted (start over) writes nothing; the other side waits while one is read
    const { ctx, page, errors } = await open(browser, `${HOME}/new`)
    await step(page, '১').waitFor({ timeout: 15000 })
    const pick = async (side, name) => { await page.locator(`.nid-paper[data-doc=nid_${side}] input[type=file]:not([capture])`).setInputFiles({ name, mimeType: 'image/png', buffer: PNG }); await keep(page) }
    const done = (side, want) => page.locator(`.nid-scan[data-scan=${side}][data-result=${want}]`).waitFor({ timeout: 15000 })
    const number = () => box(page, 'এনআইডি নম্বর').inputValue()
    await pick('front', 'nid-front.png'); await done('front', 'ok')
    assert.equal(await number(), '1234567890')
    await pick('back', 'nid-back-clash.png'); await done('back', 'ok')              // the back carries another number
    assert.equal(await number(), '', 'two sides that disagree: the number an earlier reading put in is taken back')
    assert.match(await page.locator('.nid-step').innerText(), /মেলেনি: এনআইডি নম্বর/, 'the page says which box did not match')
    await box(page, 'এনআইডি নম্বর').fill('5555555555')                                // typed by the person
    await pick('front', 'nid-empty.png'); await done('front', 'nothing')             // the front is replaced by a picture with no text
    assert.doesNotMatch(await page.locator('.nid-step').innerText(), /Sample Rider|নমুনা ব্যক্তি/, 'what the old front gave is no longer shown')
    assert.equal(await number(), '5555555555', 'a typed number survives the replacement')
    await page.locator('.nid-paper[data-doc=nid_back] input[type=file]:not([capture])').setInputFiles({ name: 'nid-back.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') })
    await done('back', 'image')
    assert.doesNotMatch(await page.locator('.nid-step').innerText(), /অন্য গ্রাম/, 'a PDF in place of the back takes the old address back')
    // the engine reads one side at a time, but nothing on the page waits for it; "start over" in the middle leaves an empty form
    await box(page, 'এনআইডি নম্বর').fill('')
    await pick('front', 'nid-front-slow.png')
    await page.locator('.nid-scan[data-scan=front] progress').waitFor({ timeout: 5000 })
    assert.equal(await page.locator('.nid-paper[data-doc=nid_back] input[type=file]:not([disabled])').count(), 2, 'the other side can be given while one side is read')
    await page.getByRole('button', { name: 'নতুন করে শুরু' }).click()
    await page.waitForTimeout(2500)                                                 // the slow reading ends after the form was emptied
    assert.equal(await number(), '', 'a reading that ended after "start over" fills nothing')
    assert.equal(await page.locator('.nid-scan').count(), 0, 'and shows no result')
    assert.deepEqual(errors, [])
    await ctx.close()
    ok('#383 audit: replaced side and conflict take stale values back, typed value kept, obsolete reading ignored, the other side stays open') }

  // 6c. #384: a replaced card picture, side by side, in an open draft (synthetic sample text, no real card).
  //     A new picture that is saved takes back what the old one filled (typed boxes stay); a new picture whose upload fails is not read,
  //     so no reading of it can sit next to the old picture that is still saved.
  const halfDraft = (...have) => ({ emp: { id: NEW, employee_code: null, full_name: '', full_name_bn: null, mobile: '01799000007', email: null, hub_id: 'h1', zone_id: 'z1', position_id: 'p-rider', department_id: 'd1',
      reporting_manager_id: 'e3', emergency_contact_phone: null, reference_info: null, joining_date: null, status: 'applicant', archived_at: null, profile_id: null, created_at: '2026-12-08T04:00:00Z', updated_at: '2026-12-08T04:00:00Z' },
    app: { id: 'a1', employee_id: NEW, status: 'draft', submitted_at: null, reviewed_at: null, review_note: null, created_at: '2026-12-08T04:00:00Z', created_by: 'u3' },
    docs: have.map(t => ({ id: 'd-' + t, doc_type: t, title: null, storage_path: `employee/${NEW}/${t}.png`, file_name: `${t}.png`, mime_type: 'image/png', size_bytes: 68, verified_at: null, archived_at: null, created_at: '2026-12-08T04:30:00Z' })) })
  const giveCard = async (page, side, name) => { await page.locator(`.nid-paper[data-doc=nid_${side}] input[type=file]:not([capture])`).setInputFiles({ name, mimeType: 'image/png', buffer: PNG }); await keep(page) }
  const readDone = (page, side, want = 'ok') => page.locator(`.nid-scan[data-scan=${side}][data-result=${want}]`).waitFor({ timeout: 15000 })
  const readings = page => page.evaluate(() => window.__ocr.length)
  /** a new reading has run and ended (the result of the earlier picture stays on screen while the new one uploads) */
  const readNew = async (page, side, n) => { await page.waitForFunction(k => window.__ocr.length > k && !document.querySelector('.nid-scan progress'), n, { timeout: 15000 }); await readDone(page, side) }
  const failed = page => page.locator('.nid-step .da-error[role=alert]').waitFor({ timeout: 15000 })
  const back = page => page.locator('.nid-actions').getByRole('button', { name: /আগের ধাপ/ }).click()
  /** step 1 → step 3 (personal), read the boxes the card fills, and come back to step 1 */
  const personal = async page => {
    await next(page); await step(page, '২').waitFor({ timeout: 15000 }); await next(page); await step(page, '৩').waitFor({ timeout: 15000 })
    const v = {}; for (const [k, l] of [['name', 'নাম (ইংরেজি)'], ['bn', 'নাম (বাংলা)'], ['dob', 'জন্মতারিখ'], ['address', 'স্থায়ী ঠিকানা']]) v[k] = await box(page, l).inputValue()
    return v
  }
  const toCard = async page => { await back(page); await step(page, '২').waitFor({ timeout: 15000 }); await back(page); await step(page, '১').waitFor({ timeout: 15000 }) }

  { // A failed sensitive read must not expose an editable draft with empty private values.
    const { ctx, page, db, calls, errors } = await open(browser, `${HOME}/new/${NEW}?step=1`, {
      seed: { ...halfDraft('nid_front', 'nid_back', 'photo'), sens: { nid_number: '1234567890', date_of_birth: '1997-01-02', permanent_address: 'DEMO saved address', father_name: 'DEMO parent' }, failSensitive: true }
    })
    try {
      const retry = page.getByRole('button', { name: /আবার চেষ্টা করুন|Try again/ })
      await retry.waitFor({ timeout: 15000 })
      assert.equal(await page.locator('.nid-step').count(), 0, 'no editing after a failed draft read')
      assert.deepEqual(calls.writes, [], 'no writes before recovery')
      db.failSensitive = false
      await retry.click()
      await step(page, '১').waitFor({ timeout: 15000 })
      assert.equal(await box(page, 'এনআইডি নম্বর').inputValue(), '1234567890', 'saved number survives retry')
      assert.deepEqual(calls.writes, [], 'no writes during read retry')
      assert.deepEqual(errors, [])
      ok('editable draft recovery: private answers survive a temporary read failure')
    } finally { await ctx.close() }
  }

  { // 6c-front
    const { ctx, page, db, calls, errors } = await open(browser, `${HOME}/new/${NEW}?step=1`, { seed: halfDraft('photo', 'nid_back') })
    await step(page, '১').waitFor({ timeout: 15000 })
    const number = () => box(page, 'এনআইডি নম্বর').inputValue()
    await giveCard(page, 'front', 'nid-front.png'); await readDone(page, 'front')
    assert.equal(await number(), '1234567890')
    let v = await personal(page)
    assert.deepEqual([v.name, v.bn, v.dob], ['Sample Rider', 'নমুনা ব্যক্তি', '1997-01-02'], 'the first front fills its boxes')
    await box(page, 'নাম (বাংলা)').fill('হাতে লেখা নাম')                                  // corrected by the person
    await toCard(page)
    // the new front cannot be saved: nothing of it is read; the saved front and its values stay as they were
    db.failUpload = true
    const before = await readings(page), saved = calls.upload.length
    await giveCard(page, 'front', 'nid-front-other.png'); await failed(page)
    await page.waitForTimeout(800)
    assert.equal(calls.uploadFailed, 1, 'the upload was tried and failed')
    assert.equal(await readings(page), before, 'a picture that was not saved is not read')
    assert.match(await page.locator('.nid-step .da-error').innerText(), /নতুন ছবি সেভ হয়নি/, 'the page says the new picture was not saved')
    assert.doesNotMatch(await page.locator('.nid-step .da-error').innerText(), /বয়স/, 'a storage error is not shown as an age error ("storage" holds "age")')
    assert.equal(await number(), '1234567890', 'the number of the saved front stays')
    assert.doesNotMatch(await page.locator('.nid-step').innerText(), /Other Sample|1112223334/, 'nothing of the failed picture is shown')
    await shot(page, '6c-front-upload-failed')
    db.failUpload = false
    v = await personal(page)
    assert.deepEqual([v.name, v.bn, v.dob], ['Sample Rider', 'হাতে লেখা নাম', '1997-01-02'], 'after a failed upload the values still belong to the saved front')
    await toCard(page)
    // the same new front, saved this time: its values replace the old reading; a box it does not give is emptied; the typed name stays
    await giveCard(page, 'front', 'nid-front-other.png'); await readNew(page, 'front', before)
    assert.equal(calls.upload.length, saved + 1, 'the new front was saved')
    assert.equal(await number(), '1112223334', 'the new number is read')
    await shot(page, '6c-front-replaced')
    v = await personal(page)
    assert.deepEqual([v.name, v.bn, v.dob], ['Other Sample', 'হাতে লেখা নাম', ''], 'new reading in, the old date of birth taken back, the corrected Bangla name kept')
    assert.deepEqual(errors, [])
    await ctx.close()
    ok('#384 front: a failed upload is not read and leaves the saved values; a saved replacement takes old OCR values back, typed box kept') }

  { // 6c-back
    const { ctx, page, db, calls, errors } = await open(browser, `${HOME}/new/${NEW}?step=1`, { seed: halfDraft('photo', 'nid_front') })
    await step(page, '১').waitFor({ timeout: 15000 })
    await box(page, 'এনআইডি নম্বর').fill('5555555555')                                   // typed by the person, from the front of the card
    await giveCard(page, 'back', 'nid-back.png'); await readDone(page, 'back')
    let v = await personal(page)
    assert.match(v.address, /নমুনা গ্রাম/, 'the first back fills the address')
    await toCard(page)
    db.failUpload = true
    const before = await readings(page), saved = calls.upload.length
    await giveCard(page, 'back', 'nid-back-other.png'); await failed(page)
    await page.waitForTimeout(800)
    assert.equal(calls.uploadFailed, 1, 'the upload was tried and failed')
    assert.equal(await readings(page), before, 'a picture that was not saved is not read')
    assert.match(await page.locator('.nid-step .da-error').innerText(), /নতুন ছবি সেভ হয়নি/, 'the page says the new picture was not saved')
    assert.doesNotMatch(await page.locator('.nid-step .da-error').innerText(), /বয়স/, 'a storage error is not shown as an age error ("storage" holds "age")')
    assert.doesNotMatch(await page.locator('.nid-step').innerText(), /দ্বিতীয় নমুনা পাড়া/, 'nothing of the failed picture is shown')
    await shot(page, '6c-back-upload-failed')
    db.failUpload = false
    v = await personal(page)
    assert.match(v.address, /নমুনা গ্রাম, নাটোর সদর/, 'after a failed upload the address still belongs to the saved back')
    await toCard(page)
    await giveCard(page, 'back', 'nid-back-other.png'); await readNew(page, 'back', before)
    assert.equal(calls.upload.length, saved + 1, 'the new back was saved')
    v = await personal(page)
    assert.match(v.address, /দ্বিতীয় নমুনা পাড়া/, 'a saved new back replaces the address the old back gave')
    assert.doesNotMatch(v.address, /নমুনা গ্রাম, নাটোর সদর/, 'the old address is gone')
    // a typed address is the person's: a further new back does not change it
    await box(page, 'স্থায়ী ঠিকানা').fill('হাতে লেখা ঠিকানা, নাটোর')
    await toCard(page)
    const once = await readings(page)
    await giveCard(page, 'back', 'nid-back.png'); await readNew(page, 'back', once)
    assert.equal(await box(page, 'এনআইডি নম্বর').inputValue(), '5555555555', 'the front box typed by the person is untouched by back pictures')
    await shot(page, '6c-back-replaced')
    v = await personal(page)
    assert.equal(v.address, 'হাতে লেখা ঠিকানা, নাটোর', 'a typed address survives a new back')
    assert.deepEqual(errors, [])
    await ctx.close()
    ok('#384 back: a failed upload is not read and leaves the saved address; a saved replacement takes the old address back, typed address kept') }

  // ---- 6d–6h. Owner request 13 Dec 2026 (New ID fast): nothing waits for the card reading, one press sends once, the hub is remembered,
  //      a number already on file is corrected where it was given, and the first try's draft is used again (synthetic text only)
  const pickFile = async (page, doc, name) => { await page.locator(`.nid-paper[data-doc=${doc}] input[type=file]:not([capture])`).setInputFiles({ name, mimeType: 'image/png', buffer: PNG }); await keep(page) }
  const typed = (page, value) => page.waitForFunction(v => [...document.querySelectorAll('.nid-step input, .nid-step textarea')].some(i => i.value.includes(v)), value, { timeout: 20000 })

  { // 6d. the other side, the photo and the next steps go on while the card is read; what the reading gives fills the empty boxes only
    const { ctx, page, db, calls, errors } = await open(browser, `${HOME}/new`)
    await step(page, '১').waitFor({ timeout: 15000 })
    await pickFile(page, 'nid_front', 'nid-front-wait8000.png')                     // a slow phone: the front takes eight seconds
    await page.locator('.nid-scan[data-scan=front] progress').waitFor({ timeout: 5000 })
    await pickFile(page, 'nid_back', 'nid-back.png')                                // given while the front is still being read
    assert.equal(await page.locator('.nid-scan[data-scan=back][data-reading=wait]').count(), 1, 'the back waits its turn in the engine, not on the page')
    assert.match(await page.locator('[data-ocr-go]').innerText(), /অপেক্ষা করতে হবে না/)
    assert.equal(await box(page, 'এনআইডি নম্বর').inputValue(), '', 'the number is not there yet')
    await next(page)                                                                // the number is not asked for while its card is being read
    await step(page, '২').waitFor({ timeout: 5000 })
    assert.equal(calls.draft.length + calls.start.length, 0, 'the server draft waits for the reading, so the page never starts again under it')
    assert.match(await page.locator('[data-ocr-bg]').innerText(), /এখনো পড়া হচ্ছে/, 'the later step says the card is still being read')
    await pickFile(page, 'photo', 'photo.png')                                      // the employee photo, during the reading
    await page.locator('.nid-paper[data-doc=photo].has').waitFor()
    await next(page)
    await step(page, '৩').waitFor()
    assert.equal(await page.locator('[data-ocr-bg]').count(), 1, 'still reading when the person starts to type')
    await box(page, 'নাম (ইংরেজি)').fill('Typed By Hand')
    await box(page, /^ফোন নম্বর/).fill('01799000013')
    await box(page, 'বিকল্প ফোন').fill('01899000013')
    await box(page, 'রক্তের গ্রুপ').selectOption('a_pos')
    await typed(page, 'নমুনা ব্যক্তি'); await typed(page, 'নমুনা গ্রাম')              // both readings ended: the empty boxes filled by themselves
    await page.locator('[data-ocr-bg]').waitFor({ state: 'detached', timeout: 20000 })
    assert.equal(await box(page, 'নাম (ইংরেজি)').inputValue(), 'Typed By Hand', 'what the person typed during the reading is not overwritten')
    assert.equal(await box(page, 'পিতার নাম').inputValue(), 'অন্য ব্যক্তি')
    assert.equal(await box(page, 'জন্মতারিখ').inputValue(), '1997-01-02')
    await next(page)
    assert.match(await page.locator('.nid-step').innerText(), /কার্ডের সাথে মিলিয়ে দেখে টিক দিন/, 'what the reading filled must still be checked by a person')
    await page.locator('.nid-check input').check()
    await shot(page, '16-filled-while-working')
    await next(page)
    await page.waitForURL(new RegExp(`${HOME}/new/${NEW}`)); await step(page, '৪').waitFor({ timeout: 15000 })
    assert.deepEqual([calls.draft.length, calls.start.length, db.sens?.nid_number, db.emp.full_name, db.emp.full_name_bn], [1, 0, '1234567890', 'Typed By Hand', 'নমুনা ব্যক্তি'], 'one draft, made once the reading had ended, with everything')
    assert.deepEqual(db.docs.map(d => d.doc_type).sort(), ['nid_back', 'nid_front', 'photo'])
    assert.deepEqual(errors, []); await ctx.close()
    ok('fast: the other side, the photo and the typing go on while the card is read; typed boxes kept; the check tick still asked') }

  { // 6e. a reading that ends without the number: the person is taken back to the number's own step before the work goes further
    const { ctx, page, calls, errors } = await open(browser, `${HOME}/new`)
    await step(page, '১').waitFor({ timeout: 15000 })
    await pickFile(page, 'nid_front', 'card-nothing-wait1500.png')                  // no text at all (read twice: the second time turned round)
    await pickFile(page, 'nid_back', 'nid-back.png')
    await next(page)
    await step(page, '২').waitFor({ timeout: 5000 })
    await pickFile(page, 'photo', 'photo.png')
    await page.locator('[data-ocr-bg]').waitFor({ state: 'detached', timeout: 20000 })
    await next(page)
    await step(page, '১').waitFor({ timeout: 5000 })
    assert.match(await page.locator('.nid-step').innerText(), /এনআইডি নম্বর ১০, ১৩ বা ১৭ অঙ্কের হবে/, 'the number the card did not give is asked for')
    assert.equal(calls.draft.length + calls.start.length, 0)
    await box(page, 'এনআইডি নম্বর').fill('২২৩৩৪৪৫৫৬৬')                               // typed in Bangla digits
    await next(page)
    await page.waitForURL(new RegExp(`${HOME}/new/${NEW}`)); await step(page, '২').waitFor({ timeout: 15000 })
    assert.equal(calls.draft.length, 1)
    assert.deepEqual(errors, []); await ctx.close()
    ok('fast: a card that gave no number sends the person back to step 1 before anything is saved') }

  { // 6f. production today (no hr_new_id_draft): the draft opens at step 4. A number that is already on file is refused there by the
    //     database's own unique key — the page goes back to step 1, and the corrected try uses the SAME draft (no second applicant)
    const { ctx, page, db, calls, errors } = await open(browser, `${HOME}/new`, { noEarly: true, seed: { takenNid: '1234567890' } })
    await step(page, '১').waitFor({ timeout: 15000 })
    await pickFile(page, 'nid_front', 'nid-front.png'); await pickFile(page, 'nid_back', 'nid-back.png')
    await page.locator('.nid-scan[data-scan=back][data-result=ok]').waitFor({ timeout: 15000 })
    await next(page); await step(page, '২').waitFor()
    await pickFile(page, 'photo', 'photo.png'); await page.locator('.nid-paper[data-doc=photo].has').waitFor()
    await next(page); await step(page, '৩').waitFor()
    await box(page, /^ফোন নম্বর/).fill('01799000014'); await box(page, 'বিকল্প ফোন').fill('01899000014'); await box(page, 'রক্তের গ্রুপ').selectOption('o_pos')
    await page.locator('.nid-check input').check()
    await next(page); await step(page, '৪').waitFor()
    assert.equal(calls.start.length + calls.draft.length + calls.upload.length, 0, 'nothing has left the phone before step 4 on a server without the early draft')
    await box(page, 'পদবি').selectOption('p-rider')
    await page.waitForFunction(() => [...document.querySelectorAll('.nid-step select')].some(x => x.value === 'e3'), null, { timeout: 10000 })
    await box(page, 'রেফারেন্সের নাম').fill('DEMO Referrer')
    await next(page)
    await step(page, '১').waitFor({ timeout: 15000 })
    const said = await page.locator('.nid-step .da-error').innerText()
    assert.match(said, /এই এনআইডি \/ জন্ম নিবন্ধন নম্বরে আগে থেকেই একটি আবেদন বা কর্মী আছে/, 'the duplicate is named on the number\'s own step')
    assert.doesNotMatch(said, /Sample|DEMO|0179|hub/i, 'the message never says whose number it is')
    assert.deepEqual([calls.start.length, calls.dup], [1, 1])
    await shot(page, '17-duplicate-nid-step1')
    await box(page, 'এনআইডি নম্বর').fill('১২৩৪৫৬৭৮৯১')                               // corrected, in Bangla digits
    await next(page)
    await page.waitForURL(new RegExp(`${HOME}/new/${NEW}`)); await step(page, '২').waitFor({ timeout: 15000 })
    assert.equal(calls.start.length, 1, 'the draft made by the first try is used again — no second applicant, no "mobile already used"')
    assert.equal(db.sens.nid_number, '1234567891', 'Bangla digits are kept as the same number, not dropped')
    assert.deepEqual(db.docs.map(d => d.doc_type).sort(), ['nid_back', 'nid_front', 'photo'], 'the pictures held in memory went up with the corrected try')
    assert.deepEqual(errors, []); await ctx.close()
    ok('fast: duplicate NID is refused by the database, corrected on step 1, and the same draft goes on (server without the early draft)') }

  { // 6g. a preparer with several hubs: the hub used last time on this phone is chosen, so the secure draft can open at step 1
    const a = await open(browser, `${HOME}/new`, { twoHubs: true, lastHub: 'h2' })
    await step(a.page, '১').waitFor({ timeout: 15000 })
    await pickFile(a.page, 'nid_front', 'nid-front.png'); await pickFile(a.page, 'nid_back', 'nid-back.png')
    await a.page.locator('.nid-scan[data-scan=back][data-result=ok]').waitFor({ timeout: 15000 })
    await next(a.page)
    await a.page.waitForURL(new RegExp(`${HOME}/new/${NEW}`)); await step(a.page, '২').waitFor({ timeout: 15000 })
    assert.deepEqual([a.calls.draft.length, a.calls.draft[0].p_hub], [1, 'h2'], 'the remembered hub opened the draft')
    assert.deepEqual(a.errors, []); await a.ctx.close()
    const b = await open(browser, `${HOME}/new`, { twoHubs: true, lastHub: 'h9' })   // a hub this person may no longer use is never chosen
    await step(b.page, '১').waitFor({ timeout: 15000 })
    await pickFile(b.page, 'nid_front', 'nid-front.png'); await pickFile(b.page, 'nid_back', 'nid-back.png')
    await b.page.locator('.nid-scan[data-scan=back][data-result=ok]').waitFor({ timeout: 15000 })
    await next(b.page); await step(b.page, '২').waitFor({ timeout: 5000 })
    assert.equal(b.calls.draft.length + b.calls.start.length, 0, 'no hub chosen: the draft waits for step 4, as before')
    assert.deepEqual(b.errors, []); await b.ctx.close()
    ok('fast: the last hub is remembered (only when the person may still use it)') }

  { // 6h. two presses on a slow network send one application
    const paper = t => ({ id: 'd-' + t, doc_type: t, title: null, storage_path: `employee/${NEW}/${t}.png`, file_name: `${t}.png`, mime_type: 'image/png', size_bytes: 68, verified_at: null, archived_at: null, created_at: '2026-12-08T04:30:00Z' })
    const emp = { id: NEW, employee_code: null, full_name: 'EM358 Double Tap', full_name_bn: null, mobile: '01799000015', email: null, hub_id: 'h1', zone_id: 'z1', position_id: 'p-rider', department_id: 'd1',
      reporting_manager_id: 'e3', emergency_contact_phone: '01899000015', reference_info: 'DEMO Referrer (ID: 1023)', joining_date: '2026-12-09', status: 'applicant', archived_at: null, profile_id: null, created_at: '2026-12-08T04:00:00Z', updated_at: '2026-12-08T04:00:00Z' }
    const seed = { emp, app: { id: 'a1', employee_id: NEW, status: 'draft', submitted_at: null, reviewed_at: null, review_note: null, created_at: '2026-12-08T04:00:00Z', created_by: 'u3' },
      sens: { employee_id: NEW, nid_number: '9912345671', date_of_birth: '2000-01-01', permanent_address: 'DEMO village, DEMO upazila' },
      values: [{ field_id: 'cf1', value: '01899000015' }, { field_id: 'cf2', value: 'o_pos' }], docs: ['photo', 'nid_front', 'nid_back'].map(paper) }
    const { ctx, page, calls, errors } = await open(browser, `${HOME}/new/${NEW}`, { seed, slowSubmit: 1200 })
    await step(page, '৫').waitFor({ timeout: 15000 })
    await box(page, 'Basic').fill('9000'); await next(page)
    await step(page, '৬').waitFor()
    await box(page, 'কারণ (Reason)').fill('DEMO double tap')
    await page.evaluate(() => { const b = [...document.querySelectorAll('.nid-actions button')].find(x => /আবেদন জমা দিন/.test(x.textContent)); b.click(); b.click(); b.click() })
    await step(page, '৭').waitFor({ timeout: 15000 })
    assert.deepEqual([calls.propose.length, calls.request.length, calls.submit.length], [1, 1, 1], 'three presses: one salary proposal, one request, one application')
    assert.deepEqual(errors, []); await ctx.close()
    ok('fast: one press sends; a double tap on a slow network sends once') }

  { // 6i. the request was filed from another phone a moment earlier: the database refuses a second one and the application still goes through
    const paper = t => ({ id: 'd-' + t, doc_type: t, title: null, storage_path: `employee/${NEW}/${t}.png`, file_name: `${t}.png`, mime_type: 'image/png', size_bytes: 68, verified_at: null, archived_at: null, created_at: '2026-12-08T04:30:00Z' })
    const emp = { id: NEW, employee_code: null, full_name: 'EM358 Two Phones', full_name_bn: null, mobile: '01799000016', email: null, hub_id: 'h1', zone_id: 'z1', position_id: 'p-rider', department_id: 'd1',
      reporting_manager_id: 'e3', emergency_contact_phone: '01899000016', reference_info: 'DEMO Referrer (ID: 1023)', joining_date: '2026-12-09', status: 'applicant', archived_at: null, profile_id: null, created_at: '2026-12-08T04:00:00Z', updated_at: '2026-12-08T04:00:00Z' }
    const seed = { emp, app: { id: 'a1', employee_id: NEW, status: 'draft', submitted_at: null, reviewed_at: null, review_note: null, created_at: '2026-12-08T04:00:00Z', created_by: 'u3' },
      sens: { employee_id: NEW, nid_number: '9912345672', date_of_birth: '2000-01-01', permanent_address: 'DEMO village, DEMO upazila' },
      values: [{ field_id: 'cf1', value: '01899000016' }, { field_id: 'cf2', value: 'o_pos' }], docs: ['photo', 'nid_front', 'nid_back'].map(paper) }
    const { ctx, page, calls, errors } = await open(browser, `${HOME}/new/${NEW}`, { seed, raceRequest: true })
    await step(page, '৫').waitFor({ timeout: 15000 })
    await box(page, 'Basic').fill('9000'); await next(page)
    await step(page, '৬').waitFor()
    await box(page, 'কারণ (Reason)').fill('DEMO two phones')
    await page.locator('.nid-actions button', { hasText: 'আবেদন জমা দিন' }).click()
    await step(page, '৭').waitFor({ timeout: 15000 })
    assert.deepEqual([calls.request.length, calls.submit.length], [1, 1], 'the refused second request is not repeated; the application is sent once')
    assert.match(await page.locator('main').innerText(), /REQ-000358/, 'the open request is the one shown')
    assert.deepEqual(errors.filter(e => !/409/.test(e)), []); await ctx.close()
    ok('one open request per applicant: a refused second request falls back to the open one') }

  // ---- 7. #383: the real engine (this site's own files, no CDN, nothing faked) on synthetic card pictures
  const card = name => { const png = name.endsWith('.png'); return { name: `nid-${name}`, mimeType: png ? 'image/png' : 'image/jpeg', buffer: readFileSync(new URL(`./fixtures/nid/${name}`, import.meta.url)) } }
  const give = async (page, side, name, camera = false) => {
    await page.locator(`.nid-paper[data-doc=nid_${side}] input[type=file]${camera ? '[capture]' : ':not([capture])'}`).setInputFiles(card(name)); await keep(page) }
  const result = (page, side) => page.locator(`.nid-scan[data-scan=${side}][data-result]`)
  const read = async (page, side, want = 'ok') => { await result(page, side).waitFor({ timeout: 180000 }); assert.equal(await result(page, side).getAttribute('data-result'), want, `${side}: ${await result(page, side).innerText()}`) }
  // the page's own addresses: this site, its (faked) database, and the web font's style sheet (a GET with no data, blocked here)
  const OWN = [`localhost:${PORT}`, 'xzmrider.supabase.co', 'fonts.googleapis.com', 'fonts.gstatic.com']
  const ownFilesOnly = (hosts, where) => assert.deepEqual([...hosts].filter(h => !OWN.includes(h)), [], `${where}: no CDN and no OCR service is asked for anything`)
  const PHONE = { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true }
  const CHROME_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
  const WEBVIEW_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UQ1A.240205.004; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36'

  { // 7a. Mobile Chrome, smart card photographed on a table: the scan starts by itself, shows progress, fills five boxes; a correction is kept
    const { ctx, page, calls, errors, hosts, engine } = await open(browser, `${HOME}/new`, { realOcr: true, device: { ...PHONE, userAgent: CHROME_UA } })
    await step(page, '১').waitFor({ timeout: 15000 })
    for (let i = 0; i < 150 && !engine.some(x => /traineddata/.test(x)); i++) await page.waitForTimeout(200)
    assert.ok(engine.some(x => x.endsWith('worker.min.js')) && engine.some(x => /traineddata/.test(x)), `the engine and its models are asked for before any picture is given (${engine.length} files)`)
    await give(page, 'front', 'smart-front.jpg', true)
    await page.locator('.nid-scan[data-scan=front] progress').waitFor({ timeout: 15000 })     // no button pressed: the reading began with the picture
    await shot(page, '11-real-ocr-progress')
    await read(page, 'front')
    const front = await result(page, 'front').innerText()
    for (const v of ['মোঃ নমুনা রহমান', 'MD NOMUNA RAHMAN', '1234567890', '১৫ মার্চ ১৯৯২', 'মোঃ কল্পিত আলী', 'মোছাঃ কল্পিতা বেগম']) assert.ok(front.includes(v), `front shows ${v}: ${front}`)
    assert.equal(await box(page, 'এনআইডি নম্বর').inputValue(), '1234567890')
    assert.deepEqual(engine.filter(x => !x.startsWith('200 ')), [], 'every engine file answered 200')
    for (const f of ['worker.min.js', 'ben.traineddata.gz', 'eng.traineddata.gz']) assert.ok(engine.some(x => x.endsWith(f)), `${f} came from this site`)
    assert.ok(engine.some(x => /tesseract-core(-simd)?-lstm\.wasm\.js$/.test(x)), 'the WASM core came from this site')
    // the person corrects the number, then gives the back: reading the back must not put the card's number over the correction
    await box(page, 'এনআইডি নম্বর').fill('9876543210')
    await give(page, 'back', 'smart-back.jpg', true)
    await read(page, 'back')
    assert.match(await result(page, 'back').innerText(), /নমুনা পাড়া, ডাকঘর: নাটোর - ৬৪০০, নাটোর সদর, নাটোর/, 'the printed address is shown, both of its lines')
    assert.equal(await box(page, 'এনআইডি নম্বর').inputValue(), '9876543210', 'a corrected box is not changed by a later reading')
    assert.equal(calls.upload.length + calls.draft.length, 0, 'nothing left the phone while reading')
    await narrow(page, 'real OCR, step 1'); await shot(page, '12-real-ocr-smart-mobile-chrome')
    await next(page)
    await page.waitForURL(new RegExp(`${HOME}/new/${NEW}`)); await step(page, '২').waitFor({ timeout: 15000 })
    ownFilesOnly(hosts, 'mobile Chrome'); assert.deepEqual(errors, [])
    await ctx.close()
    ok('#383 real engine, mobile Chrome, smart NID photo: auto scan, progress, 7 boxes filled (with father and mother), correction kept, own files only') }

  { // 7b. Web (desktop width), old laminated card: a PNG scan of the front, a phone photo of the back; then a PDF says why it is not read
    const { ctx, page, errors, hosts } = await open(browser, `${HOME}/new`, { realOcr: true, device: { viewport: { width: 1280, height: 900 } } })
    await step(page, '১').waitFor({ timeout: 15000 })
    await give(page, 'front', 'old-front.png'); await read(page, 'front')
    await give(page, 'back', 'old-back.jpg'); await read(page, 'back')
    const [front, back] = [await result(page, 'front').innerText(), await result(page, 'back').innerText()]
    for (const v of ['মোছাঃ নমুনা খাতুন', 'MST. NOMUNA KHATUN', '19856912345678901', '২ জানুয়ারি ১৯৮৫']) assert.ok(front.includes(v), `front shows ${v}: ${front}`)
    assert.match(back, /গ্রাম\/রাস্তা.*নমুনাপুর.*নাটোর/s)
    await shot(page, '13-real-ocr-laminated-web')
    await page.locator('.nid-paper[data-doc=nid_back] input[type=file]:not([capture])').setInputFiles({ name: 'nid-back.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') })
    await read(page, 'back', 'image')
    assert.match(await result(page, 'back').innerText(), /পিডিএফ/, 'a PDF is not read on the phone, and the page says so')
    assert.equal(await result(page, 'back').locator('input[capture=environment]').count(), 1, 'retake photo is offered')
    ownFilesOnly(hosts, 'web'); assert.deepEqual(errors, [])
    await ctx.close()
    ok('#383 real engine, web, laminated NID (PNG + JPEG): 17-digit number, names, date of birth, address; a PDF is explained') }

  { // 7c. Android app (WebView): the engine files do not arrive → the page says which part failed; Retry scan reads it; an empty picture offers Retake
    const { ctx, page, errors, hosts } = await open(browser, `${HOME}/new`, { realOcr: true, ocrDown: true, device: { ...PHONE, userAgent: WEBVIEW_UA } })
    await step(page, '১').waitFor({ timeout: 15000 })
    assert.equal(await page.locator('.nid-scan').count(), 0, 'the engine failing to load ahead of the picture shows nothing')
    await give(page, 'front', 'smart-front.jpg', true)
    await read(page, 'front', 'engine')
    assert.match(await result(page, 'front').innerText(), /OCR টুল লোড হয়নি/)
    assert.equal(await box(page, 'এনআইডি নম্বর').inputValue(), '', 'a failed reading fills nothing')
    await shot(page, '14-real-ocr-engine-failed-android')
    await ctx.unroute('**/ocr/**')
    await result(page, 'front').getByRole('button', { name: 'আবার স্ক্যান করুন' }).click()
    await read(page, 'front')
    assert.equal(await box(page, 'এনআইডি নম্বর').inputValue(), '1234567890', 'Retry scan read the same picture')
    await give(page, 'back', 'blank.jpg', true)
    await read(page, 'back', 'nothing')
    assert.equal(await result(page, 'back').getByRole('button', { name: 'আবার স্ক্যান করুন' }).count(), 1)
    await result(page, 'back').locator('input[capture=environment]').setInputFiles(card('old-back.jpg')); await keep(page)    // Retake photo
    await read(page, 'back')
    assert.match(await result(page, 'back').innerText(), /নমুনাপুর/)
    await narrow(page, 'real OCR after retry'); await shot(page, '15-real-ocr-retry-retake-android')
    await give(page, 'front', 'blank.jpg', true)                                    // the front is replaced by a card with nothing printed
    await read(page, 'front', 'nothing')
    assert.equal(await box(page, 'এনআইডি নম্বর').inputValue(), '', 'the number read from the earlier front is taken back')
    ownFilesOnly(hosts, 'Android WebView'); assert.deepEqual(errors, [])
    await ctx.close()
    ok('#383 real engine, Android WebView: engine failure is named, Retry scan and Retake photo both recover') }

  { // 7e. slow internet: the engine's files load while the card is being photographed, so the reading does not start from zero
    const DELAY = 2500
    const { ctx, page, errors, engine } = await open(browser, `${HOME}/new`, { realOcr: true, ocrDelay: DELAY, device: { ...PHONE, userAgent: CHROME_UA } })
    await step(page, '১').waitFor({ timeout: 15000 })
    await page.waitForTimeout(9000)                                   // the person finds the card and takes the picture
    const before = engine.length
    const t0 = Date.now()
    await give(page, 'front', 'smart-front.jpg', true)
    await read(page, 'front')
    const ms = Date.now() - t0
    console.log(`TIME new-id slow engine files (+${DELAY} ms each): ${before} of them were already in before the picture; read ${(ms / 1000).toFixed(1)} s after the picture`)
    assert.ok(before >= 4, `worker, core and both models arrived during the 9 s before the picture (${before})`)
    assert.equal(engine.length, before, 'the reading asked for no engine file again: it used the engine that was already loaded')
    assert.equal(await box(page, 'এনআইডি নম্বর').inputValue(), '1234567890')
    assert.deepEqual(errors, []); await ctx.close()
    ok(`slow internet: engine loaded ahead of the picture, card read ${(ms / 1000).toFixed(1)} s after it`) }

  { // 7d. the whole application once on a phone-size screen with the real engine, working while the card is read: how long the page itself
    //     needs (reading, tidying the pictures, saving). The typing is done by this script, so a person's own typing time is NOT in it.
    const { ctx, page, db, calls, errors } = await open(browser, `${HOME}/new`, { realOcr: true, device: { ...PHONE, userAgent: CHROME_UA } })
    await step(page, '১').waitFor({ timeout: 15000 })
    const t0 = Date.now()
    await give(page, 'front', 'smart-front.jpg', true)
    await give(page, 'back', 'smart-back.jpg', true)                                // while the front is being read
    await next(page); await step(page, '২').waitFor({ timeout: 5000 })
    await page.locator('.nid-paper[data-doc=photo] input[type=file]:not([capture])').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: PNG }); await keep(page)
    await page.locator('.nid-paper[data-doc=photo].has').waitFor()
    await next(page); await step(page, '৩').waitFor()
    await box(page, /^ফোন নম্বর/).fill('01799000016'); await box(page, 'রক্তের গ্রুপ').selectOption('a_pos')   // no second phone: it is optional
    await page.locator('.nid-scan, [data-ocr-bg]').first().waitFor({ state: 'detached', timeout: 180000 }).catch(() => {})
    await page.waitForFunction(() => !document.querySelector('[data-ocr-bg]'), null, { timeout: 180000 })
    const tRead = Date.now() - t0
    assert.equal(await box(page, 'নাম (ইংরেজি)').inputValue(), 'MD NOMUNA RAHMAN'); assert.equal(await box(page, 'পিতার নাম').inputValue(), 'মোঃ কল্পিত আলী'); assert.equal(await box(page, 'মাতার নাম').inputValue(), 'মোছাঃ কল্পিতা বেগম')
    await shot(page, '18-real-ocr-parents-step3')
    await page.locator('.nid-check input').check()
    await next(page)
    await page.waitForURL(new RegExp(`${HOME}/new/${NEW}`)); await step(page, '৪').waitFor({ timeout: 15000 })
    await box(page, 'পদবি').selectOption('p-rider')
    await page.waitForFunction(() => [...document.querySelectorAll('.nid-step select')].some(x => x.value === 'e3'), null, { timeout: 10000 })
    await box(page, 'রেফারেন্সের নাম').fill('DEMO Referrer')
    await next(page); await step(page, '৫').waitFor({ timeout: 15000 })
    await box(page, 'Basic').fill('9000')
    await next(page); await step(page, '৬').waitFor()
    await box(page, 'কারণ (Reason)').fill('DEMO timing run')
    await send(page)
    await step(page, '৭').waitFor({ timeout: 15000 })
    const ms = Date.now() - t0
    console.log(`TIME new-id real OCR, both sides read after ${(tRead / 1000).toFixed(1)} s; application sent after ${(ms / 1000).toFixed(1)} s (script typing; 90 s goal)`)
    assert.ok(ms < 90000, `the page's own time stays under the 90 second goal (${ms} ms)`)
    assert.deepEqual([db.sens.nid_number, db.sens.date_of_birth, db.sens.father_name, db.sens.mother_name], ['1234567890', '1992-03-15', 'মোঃ কল্পিত আলী', 'মোছাঃ কল্পিতা বেগম'], 'number, date of birth and both parents reached the private draft')
    assert.match(db.sens.permanent_address, /নমুনা পাড়া.*নাটোর/)
    assert.deepEqual([db.emp.full_name, db.emp.full_name_bn], ['MD NOMUNA RAHMAN', 'মোঃ নমুনা রহমান'])
    assert.deepEqual([calls.draft.length, calls.request.length, calls.submit.length], [1, 1, 1])
    assert.equal(db.emp.emergency_contact_phone ?? null, null, 'sent without a second phone (#393: optional)'); assert.ok(!db.values.some(v => v.field_id === 'cf1' && v.value), 'no second phone is stored')
    assert.deepEqual(errors, []); await ctx.close()
    ok(`fast: whole application with the real engine in ${(ms / 1000).toFixed(1)} s of page time (reading ${(tRead / 1000).toFixed(1)} s, done while the person works)`) }

  { // 3. an unfinished application opens where the work stopped, with what was typed
    const emp = { id: NEW, employee_code: null, full_name: 'EM358 Half Done', full_name_bn: null, mobile: '01799000005', email: null, hub_id: 'h1', zone_id: 'z1', position_id: 'p-rider', department_id: 'd1',
      reporting_manager_id: 'e3', emergency_contact_phone: '01899000005', reference_info: 'DEMO Referrer (ID: 1023)', joining_date: '2026-12-09', status: 'applicant', archived_at: null, profile_id: null, created_at: '2026-12-08T04:00:00Z', updated_at: '2026-12-08T04:00:00Z' }
    const seed = { emp, app: { id: 'a1', employee_id: NEW, status: 'returned', submitted_at: null, reviewed_at: null, review_note: 'NID-এর ছবি অস্পষ্ট', created_at: '2026-12-08T04:00:00Z', created_by: 'u3' },
      sens: { employee_id: NEW, nid_number: '9912345678', date_of_birth: '2000-01-01', permanent_address: 'DEMO village, DEMO upazila' },
      values: [{ field_id: 'cf1', value: '01899000005' }, { field_id: 'cf2', value: 'o_pos' }] }
    const { ctx, page, calls, errors } = await open(browser, `${HOME}/new/${NEW}`, { seed })
    await step(page, '১').waitFor({ timeout: 15000 })                // the card pictures are missing: it opens at step 1
    assert.match(await page.locator('.nid .notice').first().innerText(), /NID-এর ছবি অস্পষ্ট/, 'the reason it was sent back stays visible')
    assert.equal(await box(page, 'এনআইডি নম্বর').inputValue(), '9912345678', 'the saved number comes back from the server')
    await page.locator('.nid-paper[data-doc=nid_front] input[type=file]:not([capture])').setInputFiles({ name: 'nid-front.png', mimeType: 'image/png', buffer: PNG })
    await keep(page)
    await page.locator('.nid-paper[data-doc=nid_front].has').waitFor()
    assert.equal(calls.upload.length, 1, 'an open draft uploads the picture at once')
    assert.equal(await box(page, 'এনআইডি নম্বর').inputValue(), '9912345678', 'OCR never overwrites a number already on file')
    assert.equal(calls.start.length + calls.draft.length, 0, 'coming back opens no second draft')
    assert.deepEqual(errors, [])
    await shot(page, '8-resume-returned'); await ctx.close()
    ok('resume: a returned draft opens at the first unfinished step, with its reason and its answers') }

  { // 4. the network drops while sending: pressing submit again finishes the rest and repeats nothing
    const paper = t => ({ id: 'd-' + t, doc_type: t, title: null, storage_path: `employee/${NEW}/${t}.png`, file_name: `${t}.png`, mime_type: 'image/png', size_bytes: 68, verified_at: null, archived_at: null, created_at: '2026-12-08T04:30:00Z' })
    const emp = { id: NEW, employee_code: null, full_name: 'EM358 Retry', full_name_bn: null, mobile: '01799000006', email: null, hub_id: 'h1', zone_id: 'z1', position_id: 'p-rider', department_id: 'd1',
      reporting_manager_id: 'e3', emergency_contact_phone: '01899000006', reference_info: 'DEMO Referrer (ID: 1023)', joining_date: '2026-12-09', status: 'applicant', archived_at: null, profile_id: null, created_at: '2026-12-08T04:00:00Z', updated_at: '2026-12-08T04:00:00Z' }
    const seed = { emp, app: { id: 'a1', employee_id: NEW, status: 'draft', submitted_at: null, reviewed_at: null, review_note: null, created_at: '2026-12-08T04:00:00Z', created_by: 'u3' },
      sens: { employee_id: NEW, nid_number: '9912345679', date_of_birth: '2000-01-01', permanent_address: 'DEMO village, DEMO upazila' },
      values: [{ field_id: 'cf1', value: '01899000006' }, { field_id: 'cf2', value: 'o_pos' }], docs: ['photo', 'nid_front', 'nid_back'].map(paper) }
    const { ctx, page, calls, errors } = await open(browser, `${HOME}/new/${NEW}`, { seed, failSubmitOnce: true })
    await step(page, '৫').waitFor({ timeout: 15000 })                // everything but pay is on the server; pay is never kept on the device
    await box(page, 'Basic').fill('12000')
    await next(page)
    await step(page, '৬').waitFor()
    await box(page, 'কারণ (Reason)').fill('DEMO retry')
    await send(page)
    await page.locator('.nid-step .da-error').waitFor({ timeout: 10000 })
    assert.deepEqual([calls.propose.length, calls.request.length, calls.submit.length], [1, 1, 1], 'the first try got as far as sending the application')
    assert.equal(await box(page, 'কারণ (Reason)').inputValue(), 'DEMO retry', 'the form is still open with what was typed')
    await send(page)
    await step(page, '৭').waitFor({ timeout: 15000 })
    assert.deepEqual([calls.propose.length, calls.request.length, calls.submit.length], [1, 1, 2], 'the retry made no second salary proposal and no second request')
    assert.match(await page.locator('.nid-step').innerText(), /REQ-000358/)
    assert.deepEqual(errors, [])
    await ctx.close()
    ok('a dropped network while sending: the retry finishes it, with one proposal and one request') }

  { // 5. Employees Files: the joining file for the zonal manager, with the company format; not for a manager
    const record = { id: 'f1', record_no: 'HRF-0001', request_id: 'r1', employee_id: NEW, kind: 'joining', employee_status: 'active', employee_name: 'EM358 Demo Rider', employee_code: '990709', zone_id: 'z1', hub_id: 'h1', to_hub_id: null,
      action_date: '2026-12-09', reason: null, title: 'Joining File', file_name: 'Joining-File-990709-20261209.xlsx', heads: ['SL', 'Employee ID', 'Name'], cells: [1, '990709', 'EM358 Demo Rider'], accounts: null, created_at: '2026-12-09T06:00:00Z' }
    const z = await open(browser, `${HOME}/files`, { zonal: true, seed: { records: [record], reqs: [] } })
    await z.page.locator('.idf-row').first().waitFor({ timeout: 15000 })
    const row = await z.page.locator('.idf-row').first().innerText()
    assert.match(row, /EM358 Demo Rider/); assert.match(row, /Company Format/); assert.match(row, /শেয়ার/)
    await narrow(z.page, 'files (zonal)'); assert.deepEqual(z.errors, [])
    await shot(z.page, '9-files-zonal'); await z.ctx.close()
    const done = { id: 'r1', request_no: 'REQ-000358', kind: 'id_create', employee_id: NEW, hub_id: 'h1', data: { full_name: 'EM358 Demo Rider', position: 'Rider' }, status: 'done', submitted_by: 'u3',
      created_at: new Date().toISOString(), decided_at: new Date().toISOString(), decision_note: null, result: '990709' }
    const mgr = await open(browser, `${HOME}/files`, { seed: { reqs: [done] } })
    await mgr.page.locator('.idf-row').first().waitFor({ timeout: 15000 })
    const text = await mgr.page.locator('main, body').first().innerText()
    assert.match(text, /EM358 Demo Rider/); assert.match(text, /ID 990709/)
    assert.equal(await mgr.page.getByRole('button', { name: /Company Format/ }).count(), 0, 'no company format for a manager')
    assert.match(text, /শুধু জোনাল ম্যানেজমেন্ট/)
    await shot(mgr.page, '10-files-manager'); await mgr.ctx.close()
    ok('files: joining file + company format for zonal; a manager sees the approved ID and papers, no company format') }

  { // 6. step 6 for a zonal manager: the company's 25-column Excel before submit — downloading does not submit
    // the order of the company's sheet as it is on staging ("New Admin & Rider ID Creat Information", 25 columns)
    const heads = [['SL', 'sl'], ['Name', 'emp:full_name'], ['Phone Number', 'emp:mobile'], ['Alternative Phone Number', 'emp:cf:alt_mobile'], ['Hub Name', 'emp:hub_name'],
      ['Designation', 'emp:position_name'], ['Gmail Only for Admin', 'emp:email'], ['Blood Group', 'emp:cf:blood_group'], ['Date Of Birth', 'emp:date_of_birth'],
      ['Permament Address', 'emp:permanent_address'], ['Raferance Name & ID', 'ref'], ['NID/ Birth Certificate Number', 'emp:nid_number'], ['Employee Picture', 'doc:photo'],
      ['NID Front Picture', 'doc:nid_front|doc:birth_certificate'], ['NID Back Picture', 'doc:nid_back'], ['Basic', 'emp:basic_salary'], ['Phn bill', 'emp:cf:phn_bill'],
      ['Conveyance', 'emp:transport_allowance'], ['Commission', 'emp:commission'], ['Pick & Drop', 'emp:cf:pick_drop'], ['Return', 'emp:cf:return_com'], ['Weight Bonus', 'emp:cf:weight_bonus'],
      ['Entry Com.', 'emp:cf:entry_com'], ['Reason', 'emp:cf:new_id_reason'], ['Remarks', 'emp:cf:new_id_remarks']]
    assert.equal(heads.length, 25)
    const sheet = { id: 's1', name: 'New Admin & Rider ID Creat Information', name_bn: null, source: 'staff', kind: null, format_id: null, title: null, title_at: null,
      columns: heads.map(([head, src]) => ({ head, src })), file_name: 'New ID.xlsx', sort_order: 1, archived_at: null, zone_id: null, action: 'add_new', is_default: true, version: 3 }
    const paper = t => ({ id: 'd-' + t, doc_type: t, title: null, storage_path: `employee/${NEW}/${t}.png`, file_name: `${t}.png`, mime_type: 'image/png', size_bytes: 68, verified_at: null, archived_at: null, created_at: '2026-12-08T04:30:00Z' })
    const emp = { id: NEW, employee_code: null, full_name: 'EM358 Zonal Draft', full_name_bn: null, mobile: '01799000007', email: null, hub_id: 'h1', zone_id: 'z1', position_id: 'p-rider', department_id: 'd1',
      reporting_manager_id: 'e3', emergency_contact_phone: '01899000007', reference_info: 'DEMO Referrer (ID: 1023)', joining_date: '2026-12-09', status: 'applicant', archived_at: null, profile_id: null, created_at: '2026-12-08T04:00:00Z', updated_at: '2026-12-08T04:00:00Z' }
    const seed = { emp, sheets: [sheet], app: { id: 'a1', employee_id: NEW, status: 'draft', submitted_at: null, reviewed_at: null, review_note: null, created_at: '2026-12-08T04:00:00Z', created_by: 'u3' },
      sens: { employee_id: NEW, nid_number: '9912345670', date_of_birth: '2000-01-01', permanent_address: 'DEMO village, DEMO upazila' },
      values: [{ field_id: 'cf1', value: '01899000007' }, { field_id: 'cf2', value: 'o_pos' }], docs: ['photo', 'nid_front', 'nid_back'].map(paper) }
    const { ctx, page, db, calls, errors } = await open(browser, `${HOME}/new/${NEW}`, { zonal: true, seed })
    await step(page, '৫').waitFor({ timeout: 15000 })
    await box(page, 'Basic').fill('15000'); await box(page, 'Conveyance').fill('1200')
    await next(page)
    await step(page, '৬').waitFor()
    await box(page, 'কারণ (Reason)').fill('DEMO zonal opening')
    await page.locator('.nid-excel').getByRole('button', { name: /কোম্পানির ২৫ কলামের Excel ডাউনলোড|Download company 25-column Excel/ }).click()
    await page.getByRole('button', { name: /এক্সেল নামান/ }).waitFor({ timeout: 15000 })
    await page.waitForFunction(() => !document.querySelector('.cfd')?.innerText.includes('তথ্য আনা হচ্ছে'), null, { timeout: 15000 })
    await shot(page, '11-excel-before-submit')
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /এক্সেল নামান/ }).click()])
    const dir = mkdtempSync(join(tmpdir(), 'em358-')), file = join(dir, 'new-id.xlsx')
    await dl.saveAs(file)
    const xml = execFileSync('unzip', ['-p', file], { encoding: 'utf8', maxBuffer: 1 << 24 })
    for (const [h] of heads) assert.ok(xml.includes(h.replace(/&/g, '&amp;')), `the file has the column "${h}"`)
    // the sheet read cell by cell: the head row is exactly the 25 columns in the company's order; the person's row under it
    const sheetXml = execFileSync('unzip', ['-p', file, 'xl/worksheets/sheet1.xml'], { encoding: 'utf8', maxBuffer: 1 << 24 })
    const unx = t => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    const colNo = c => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0)
    const rows = [...sheetXml.matchAll(/<row[^>]*>(.*?)<\/row>/gs)].map(([, r]) => {
      const out = []; for (const [, ref, inner] of r.matchAll(/<c r="([A-Z]+)\d+"[^>]*?(?:\/>|>(.*?)<\/c>)/gs)) out[colNo(ref) - 1] = unx((/<t[^>]*>(.*?)<\/t>|<v>(.*?)<\/v>/s.exec(inner ?? '') ?? []).slice(1).find(x => x !== undefined) ?? '')
      return Array.from(out, x => x ?? '') })
    const at = rows.findIndex(r => r[0] === 'SL')
    assert.deepEqual(rows[at], heads.map(([h]) => h), 'the head row is the 25 columns, in the company\'s order')
    const person = Object.fromEntries(heads.map(([h], i) => [h, rows[at + 1][i] ?? '']))
    assert.deepEqual([person.Name, person['NID/ Birth Certificate Number'], person.Basic, person.Conveyance, person['Hub Name'], person.Designation], ['EM358 Zonal Draft', '9912345670', '15000', '1200', 'DEMO Hub', 'Rider'])
    // the pictures are not put in the file: the three picture columns only say whether the picture is on file
    assert.deepEqual([person['Employee Picture'], person['NID Front Picture'], person['NID Back Picture']], ['Yes', 'Yes', 'Yes'], 'picture columns carry Yes, not the picture')
    const parts = execFileSync('unzip', ['-Z1', file], { encoding: 'utf8' }).split('\n')
    assert.ok(!parts.some(n => /^xl\/(media|drawings)\//.test(n)), `no picture is embedded in the file: ${parts.join(', ')}`)
    for (const v of ['EM358 Zonal Draft', '9912345670', '15000', '1200', 'DEMO Hub', 'DEMO Referrer (ID: 1023)']) assert.ok(xml.includes(v), `the file carries ${v}`)
    assert.deepEqual([calls.propose.length, calls.request.length, calls.submit.length], [0, 0, 0], 'downloading the Excel submits nothing, proposes no salary, sends no request')
    assert.deepEqual([db.app.status, db.comp.length, db.reqs.length], ['draft', 0, 0], 'the draft stays a draft: no salary row, no request')
    await page.getByRole('button', { name: /^বন্ধ$/ }).click()
    assert.equal(await page.locator('.nid-actions').getByRole('button', { name: /আবেদন জমা দিন/ }).count(), 1, 'the application is still open to submit')
    assert.equal(await box(page, 'কারণ (Reason)').inputValue(), 'DEMO zonal opening', 'what was typed is still on the form')
    writeFileSync(join(dir, 'ok'), '1'); assert.deepEqual(errors, [])
    await ctx.close()
    // the same draft opened by a Hub Manager: step 6 offers no company Excel, and the company sheet is never asked for
    const mgr = await open(browser, `${HOME}/new/${NEW}`, { seed: { ...seed, comp: [], reqs: [] } })
    await step(mgr.page, '৫').waitFor({ timeout: 15000 })
    await box(mgr.page, 'Basic').fill('15000'); await next(mgr.page)
    await step(mgr.page, '৬').waitFor()
    assert.equal(await mgr.page.locator('.nid-excel').count(), 0, 'no company Excel box for a Hub Manager')
    assert.equal(await mgr.page.getByRole('button', { name: /25-column|২৫ কলামের/ }).count(), 0, 'no company Excel button for a Hub Manager')
    assert.equal(mgr.calls.sheet ?? 0, 0, 'the company sheet is not asked for')
    await shot(mgr.page, '11b-no-excel-hub-manager')
    assert.deepEqual(mgr.errors, []); await mgr.ctx.close()
    ok('step 6: a zonal manager downloads the company 25-column Excel (exact order, picture columns Yes only) before submit; the draft stays; a Hub Manager gets none') }
} finally { await browser.close(); srv.kill() }
console.log(`\n${passed} passed`)
