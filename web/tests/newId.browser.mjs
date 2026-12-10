// EM-358 — the seven-step New ID application in a real browser at phone width (390px), with the database answers faked.
// A hub manager walks all steps: the draft is opened on the server after step 2, each step is saved, three photos go to the
// private bucket, the application is sent once, and the request reaches the inbox once. Then: coming back to an unfinished
// application opens it where the work stopped; the Employees Files page gives the company-format Excel to a zonal manager only.
// Run:  npm run test:newid-ui   (SKIP_BUILD=1 reuses node_modules/.rider-dist; SHOTS=dir keeps screenshots)
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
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
async function open(browser, path, { zonal = false, seed = {}, failSubmitOnce = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 860 }, serviceWorkers: 'block', locale: 'bn-BD', timezoneId: 'Asia/Dhaka' })
  await ctx.addInitScript(({ k, v }) => localStorage.setItem(k, v), { k: KEY, v: JSON.stringify(session) })
  await ctx.route(/fonts\.(googleapis|gstatic)|cdn\.jsdelivr\.net|openstreetmap/, r => r.abort())
  const db = { emp: null, app: null, sens: null, values: [], docs: [], comp: [], reqs: [], records: [], ...seed }
  const calls = { start: [], patch: [], propose: [], submit: [], request: [], upload: [], sign: 0, writes: [], refused: 0 }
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
      calls.upload.push(u.split('/storage/v1/object/')[1]); return j({ Key: 'k', Id: 'i' })
    }
    // ---- functions
    if (u.includes('rpc/my_permissions')) return j((zonal ? ZONAL : MANAGER).map(permission_code => ({ permission_code, scope_type: zonal ? 'zone' : 'hub', zone_id: 'z1', hub_id: zonal ? null : 'h1', is_super: false })))
    if (u.includes('rpc/my_menu')) return j(null)
    if (u.includes('rpc/my_employee_id')) return j('e3')
    if (u.includes('rpc/employee_mgmt_access')) return j(accessOf(zonal))
    if (u.includes('rpc/hr_lookup_employee')) return j(body()?.p_code === '1023' ? [{ id: 'e9', employee_code: '1023', full_name: 'DEMO Referrer', position_name: 'Rider', hub_name: 'DEMO Hub', status: 'active' }] : [])
    if (u.includes('rpc/hr_start_application')) {
      const b = body(); calls.start.push(b)
      db.emp = { id: NEW, employee_code: null, full_name: b.p_full_name, full_name_bn: null, mobile: b.p_mobile, email: null, hub_id: b.p_hub, zone_id: 'z1', position_id: b.p_position, department_id: b.p_department,
        reporting_manager_id: null, emergency_contact_phone: null, reference_info: null, joining_date: null, status: 'applicant', status_since: null, archived_at: null, profile_id: null, created_at: '2026-12-09T04:00:00Z', updated_at: '2026-12-09T04:00:00Z' }
      db.app = { id: 'a1', employee_id: NEW, status: 'draft', submitted_at: null, reviewed_at: null, review_note: null, created_at: '2026-12-09T04:00:00Z', created_by: 'u3' }
      return j(NEW)
    }
    if (u.includes('rpc/hr_application_missing_fields')) return j([...(db.comp.length ? [] : ['basic_salary']), ...['photo', 'nid_front', 'nid_back'].filter(t => !db.docs.some(d => d.doc_type === t)).map(t => 'document:' + t)])
    if (u.includes('rpc/hr_propose_compensation')) { const b = body()
      if (db.comp.length) { calls.refused++; return j({ code: 'P0001', message: 'This employee already has a pending salary proposal.', details: null, hint: null }, 400) }
      calls.propose.push(b)
      db.comp = [{ id: 'c1', effective_from: b.p_effective_from, effective_to: null, basic_salary: b.p_basic, transport_allowance: b.p_transport, commission: b.p_commission, status: 'pending', reason: b.p_reason }]; return j('c1') }
    if (u.includes('rpc/hr_submit_application')) { calls.submit.push(body())
      if (failing) { failing = false; return r.abort('internetdisconnected') }   // the network drops exactly here
      db.app.status = 'submitted'; return j(null) }
    if (u.includes('rpc/hr_request_submit')) { const b = body(); calls.request.push(b)
      db.reqs = [{ id: 'r1', request_no: 'REQ-000358', format_id: 'f1', kind: 'id_create', employee_id: b.p_employee, zone_id: 'z1', hub_id: b.p_hub, data: b.p_data, note: b.p_note, status: 'submitted', submitted_by: 'u3',
        decided_at: null, decision_note: null, result: null, ref_name: b.p_ref_name, ref_code: b.p_ref_code, created_at: '2026-12-09T05:00:00Z' }]; return j('r1') }
    if (u.includes('rpc/hr_reference_request')) return j('rr1')
    if (u.includes('/rpc/')) return j(null)
    // ---- tables
    const table = /\/rest\/v1\/([a-z_]+)/.exec(u)?.[1]
    if (m !== 'GET' && m !== 'HEAD') calls.writes.push(`${m} ${table}`)
    if (table === 'zones') return j([{ id: 'z1', name: 'DEMO Zone', archived_at: null }])
    if (table === 'hubs') return j([{ id: 'h1', zone_id: 'z1', code: 'DEMO-HUB', name: 'DEMO Hub', archived_at: null }])
    if (table === 'departments') return j([{ id: 'd1', organization_id: 'o1', code: 'OPS', name: 'Operations', name_bn: null, status: 'active', archived_at: null }])
    if (table === 'positions') return j([{ id: 'p-rider', employee_category: 'staff', department_id: 'd1', code: 'RIDER', name: 'Rider', name_bn: 'রাইডার', status: 'active', archived_at: null },
      { id: 'p-mgr', employee_category: 'official', department_id: 'd1', code: 'MANAGER', name: 'Hub Manager', name_bn: 'হাব ম্যানেজার', status: 'active', archived_at: null }])
    if (table === 'employee_custom_fields') return j([{ id: 'cf1', section_id: 's1', code: 'alt_mobile', label: 'Alternative phone number', label_bn: null, field_type: 'text', is_required: true, is_visible: true, options: [], sort_order: 1, zone_id: null, archived_at: null },
      { id: 'cf2', section_id: 's1', code: 'blood_group', label: 'Blood group', label_bn: null, field_type: 'dropdown', is_required: true, is_visible: true, options: [{ value: 'a_pos', label: 'A+' }, { value: 'o_pos', label: 'O+' }], sort_order: 2, zone_id: null, archived_at: null }])
    if (table === 'hr_request_formats') return j([{ id: 'f1', code: 'ID_CREATE', kind: 'id_create', name: 'ID CREATE', name_bn: null, fields: [], needs_employee: false, self_service: false, sort_order: 1, archived_at: null }])
    if (table === 'employees') {
      if (m === 'PATCH') { const b = body(); calls.patch.push(b); if (db.emp) Object.assign(db.emp, b); return j([]) }
      if (/mobile=eq\./.test(u)) return j([])
      if (/status=eq\.active/.test(u)) return j([{ id: 'e3', employee_code: '3003', full_name: 'DEMO Manager', hub_id: 'h1', status: 'active' }, { id: 'e4', employee_code: '3004', full_name: 'DEMO Staff', hub_id: 'h1', status: 'active' }])
      return j(db.emp && (u.includes(NEW) || /hub_id=eq\.h1/.test(u)) ? [db.emp] : [])
    }
    if (table === 'employee_sensitive') { if (m === 'POST') { db.sens = { ...(db.sens ?? {}), ...body() }; return j([]) } return j(db.sens ? [db.sens] : []) }
    if (table === 'employee_custom_field_values') { if (m === 'POST') { db.values.push(body()); return j([]) } if (m === 'PATCH') return j([]); return j(db.values) }
    if (table === 'employee_documents') { if (m === 'POST') { db.docs.unshift({ id: 'doc' + db.docs.length, verified_at: null, archived_at: null, created_at: '2026-12-09T04:30:00Z', ...body() }); return j([]) } return j(db.docs) }
    if (table === 'employee_compensation') return j(db.comp)
    if (table === 'employee_applications') return j(db.app ? [db.app] : [])
    if (table === 'hr_requests') return j(db.reqs)
    if (table === 'hr_record_files') return j(db.records)
    if (table === 'company_sheets') return j([])
    return j([])
  })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.goto(BASE + path)
  return { ctx, page, db, calls, errors }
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
const send = (page) => page.locator('.nid-actions').getByRole('button', { name: /আবেদন জমা দিন/ }).click()
const box = (page, label) => page.locator('.nid-step label.da-field', { hasText: label }).locator('input,select,textarea').first()

try {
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

  { // 2. all seven steps
    const { ctx, page, db, calls, errors } = await open(browser, `${HOME}/new`)
    await step(page, '১').waitFor({ timeout: 15000 })
    await next(page)                                                 // nothing chosen yet
    assert.match(await page.locator('.nid-step').innerText(), /পদবি বেছে নিন/, 'step 1 names what is missing')
    await box(page, 'পদবি').selectOption('p-rider')
    assert.match(await page.locator('.nid-kind').innerText(), /Rider \/ Staff/)
    await page.waitForFunction(() => [...document.querySelectorAll('.nid-step select')].some(s => s.value === 'e3'), null, { timeout: 10000 })   // reports to the preparer by default
    await narrow(page, 'step 1'); await shot(page, '1-hub-post')
    await next(page)
    await step(page, '২').waitFor()
    assert.equal(calls.start.length, 0, 'nothing is opened on the server before step 2 is done')
    assert.equal(await page.locator('.nid-step label.da-field', { hasText: 'Gmail' }).count(), 0, 'no Gmail box for a rider post')
    await box(page, 'নাম (Name)').fill('EM358 Demo Rider')
    await box(page, /^ফোন নম্বর/).fill('01799000003')
    await box(page, 'বিকল্প ফোন').fill('01799000003')
    await box(page, 'রক্তের গ্রুপ').selectOption('a_pos')
    await box(page, 'জন্মতারিখ').fill('2000-01-01')
    await box(page, 'স্থায়ী ঠিকানা').fill('DEMO village, DEMO upazila')
    await next(page)
    assert.match(await page.locator('.nid-step').innerText(), /মূল নম্বর থেকে আলাদা/, 'the alternative number must differ')
    await box(page, 'বিকল্প ফোন').fill('01899000003')
    await narrow(page, 'step 2'); await shot(page, '2-personal')
    await page.waitForTimeout(1100)                                  // the auto save of the device draft
    const kept2 = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('xzm_draft:')).map(k => localStorage.getItem(k)).join('|'))
    assert.ok(kept2.includes('EM358 Demo Rider'), 'what is typed is saved on the device while the form is open')
    assert.equal(/2000-01-01|DEMO village/.test(kept2), false, 'date of birth and address are not kept on the device')
    await next(page)
    await page.waitForURL(new RegExp(`${HOME}/new/${NEW}`))
    await step(page, '৩').waitFor()
    assert.equal(calls.start.length, 1, 'the draft is opened once')
    assert.deepEqual([calls.start[0].p_full_name, calls.start[0].p_mobile, calls.start[0].p_hub, calls.start[0].p_position, calls.start[0].p_department], ['EM358 Demo Rider', '01799000003', 'h1', 'p-rider', 'd1'])
    assert.equal(db.emp.emergency_contact_phone, '01899000003'); assert.equal(db.emp.reporting_manager_id, 'e3')
    assert.equal(db.sens.date_of_birth, '2000-01-01'); assert.equal(db.values.length, 2, 'alternative phone and blood group go to their profile boxes')

    await box(page, 'রেফারেন্সের আইডি').fill('1023')
    await page.locator('.nid-find button').click()
    await page.waitForFunction(() => [...document.querySelectorAll('.nid-step input')].some(i => i.value === 'DEMO Referrer'), null, { timeout: 10000 })
    await box(page, 'এনআইডি নম্বর').fill('9912345678')
    await narrow(page, 'step 3'); await shot(page, '3-reference-identity')
    await page.waitForTimeout(1100)
    const kept3 = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('xzm_draft:')).map(k => localStorage.getItem(k)).join('|'))
    assert.equal(/9912345678|2000-01-01|DEMO village/.test(kept3), false, 'the identity number is not kept on the device')
    await next(page)
    await step(page, '৪').waitFor()
    assert.equal(db.sens.nid_number, '9912345678'); assert.equal(db.emp.reference_info, 'DEMO Referrer (ID: 1023)')
    await next(page)
    assert.match(await page.locator('.nid-papers').innerText(), /কর্মীর ছবি দিন/, 'step 4 cannot be left without the photos')
    for (let i = 0; i < 3; i++) {
      await page.locator('.nid-paper input[type=file]').nth(i).setInputFiles({ name: `paper${i}.png`, mimeType: 'image/png', buffer: PNG })
      await page.waitForFunction(k => document.querySelectorAll('.nid-paper.has').length === k, i + 1, { timeout: 10000 })
    }
    assert.deepEqual(db.docs.map(d => d.doc_type).sort(), ['nid_back', 'nid_front', 'photo'])
    assert.ok(calls.upload.every(p => p.startsWith(`employee-docs/employee/${NEW}/`)), 'photos go to the private bucket, under the applicant')
    await narrow(page, 'step 4'); await shot(page, '4-photos')
    await next(page)
    await step(page, '৫').waitFor()
    await next(page)
    assert.match(await page.locator('.nid-step').innerText(), /Basic লিখুন/, 'Basic must be answered (0 is an answer)')
    await box(page, 'Basic').fill('0')
    await box(page, 'Weight Bonus').fill('500')
    await narrow(page, 'step 5'); await shot(page, '5-pay')
    await next(page)
    await step(page, '৬').waitFor()
    assert.equal(calls.propose.length, 0, 'the salary proposal is not written while the form is open')
    await box(page, 'কারণ (Reason)').fill('DEMO new route')
    await box(page, 'মন্তব্য (Remarks)').fill('DEMO remark')
    await narrow(page, 'step 6'); await shot(page, '6-summary')
    await send(page)
    await page.getByRole('button', { name: /হ্যাঁ, আবেদন জমা দিন/ }).click()
    await step(page, '৭').waitFor({ timeout: 15000 })
    const end = await page.locator('.nid-step').innerText()
    assert.match(end, /REQ-000358/); assert.match(end, /যাচাইয়ের অপেক্ষায়/); assert.match(end, /অনুমোদনের সময় বসবে/, 'no official ID before approval')
    assert.deepEqual([calls.start.length, calls.propose.length, calls.submit.length, calls.request.length], [1, 1, 1, 1], 'one draft, one salary proposal, one application, one request')
    assert.equal(calls.propose[0].p_basic, 0, 'a typed zero is sent as zero')
    const sent = calls.request[0]
    assert.deepEqual([sent.p_employee, sent.p_hub, sent.p_data.full_name, sent.p_data.reason, sent.p_data.remarks, sent.p_data.weight_bonus, sent.p_ref_name, sent.p_ref_code],
      [NEW, 'h1', 'EM358 Demo Rider', 'DEMO new route', 'DEMO remark', '500', 'DEMO Referrer', '1023'])
    assert.equal('phn_bill' in sent.p_data, false, 'a box left empty is not sent as 0')
    assert.equal(calls.writes.some(w => /^PUBLIC/.test(w)), false, 'no public link was asked for')
    assert.deepEqual([...new Set(calls.writes.map(w => w.split(' ')[1]).filter(t => /^(employee|hr_|company)/.test(t ?? '')))].sort(),
      ['employee_custom_field_values', 'employee_documents', 'employee_sensitive', 'employees'], 'of the employee tables, only the draft\'s own rows are written')
    assert.equal(await page.locator('.nid-actions').getByRole('button', { name: /আবেদন জমা দিন/ }).count(), 0, 'a sent application cannot be sent again')
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('xzm_draft:')).length), 0, 'nothing of the form is left on the device after sending')
    await narrow(page, 'step 7'); assert.deepEqual(errors, [])
    await shot(page, '7-approval-status'); await ctx.close()
    ok('seven steps: draft after step 2, saved each step, three photos, sent exactly once') }

  { // 3. an unfinished application opens where the work stopped, with what was typed
    const emp = { id: NEW, employee_code: null, full_name: 'EM358 Half Done', full_name_bn: null, mobile: '01799000005', email: null, hub_id: 'h1', zone_id: 'z1', position_id: 'p-rider', department_id: 'd1',
      reporting_manager_id: 'e3', emergency_contact_phone: '01899000005', reference_info: 'DEMO Referrer (ID: 1023)', joining_date: '2026-12-09', status: 'applicant', archived_at: null, profile_id: null, created_at: '2026-12-08T04:00:00Z', updated_at: '2026-12-08T04:00:00Z' }
    const seed = { emp, app: { id: 'a1', employee_id: NEW, status: 'returned', submitted_at: null, reviewed_at: null, review_note: 'NID-এর ছবি অস্পষ্ট', created_at: '2026-12-08T04:00:00Z', created_by: 'u3' },
      sens: { employee_id: NEW, nid_number: '9912345678', date_of_birth: '2000-01-01', permanent_address: 'DEMO village, DEMO upazila' },
      values: [{ field_id: 'cf1', value: '01899000005' }, { field_id: 'cf2', value: 'o_pos' }] }
    const { ctx, page, calls, errors } = await open(browser, `${HOME}/new/${NEW}`, { seed })
    await step(page, '৪').waitFor({ timeout: 15000 })                // steps 1–3 are complete, the photos are not
    assert.match(await page.locator('.nid .notice').first().innerText(), /NID-এর ছবি অস্পষ্ট/, 'the reason it was sent back stays visible')
    await page.locator('.nid-actions').getByRole('button', { name: /আগের ধাপ/ }).click()
    await step(page, '৩').waitFor()
    assert.equal(await box(page, 'এনআইডি নম্বর').inputValue(), '9912345678')
    assert.equal(calls.start.length, 0, 'coming back opens no second draft')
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
    await page.getByRole('button', { name: /হ্যাঁ, আবেদন জমা দিন/ }).click()
    await page.locator('.nid-step .da-error').waitFor({ timeout: 10000 })
    assert.deepEqual([calls.propose.length, calls.request.length, calls.submit.length], [1, 1, 1], 'the first try got as far as sending the application')
    assert.equal(await box(page, 'কারণ (Reason)').inputValue(), 'DEMO retry', 'the form is still open with what was typed')
    await send(page)
    await page.getByRole('button', { name: /হ্যাঁ, আবেদন জমা দিন/ }).click()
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
} finally { await browser.close(); srv.kill() }
console.log(`\n${passed} passed`)
