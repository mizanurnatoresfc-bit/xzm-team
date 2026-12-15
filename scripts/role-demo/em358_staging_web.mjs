// EM-358 Priority Release 01 — the New ID flow on the STAGING website, DEMO Hub, with the real DEMO accounts.
//   Hub Manager (phone, 390px): the owner's final seven steps — 1 NID front & back (a synthetic card read by OCR on the phone, Bangla + English),
//   2 photo, 3 personal (check / correct), 4 employment (draft opened, three pictures to the private bucket), 5 pay, 6 preview + submit → sent once.
//   Zonal Manager: finds it in the inbox, opens the full application with all three papers, approves it with the next official ID,
//                  finds the joining file in Employees Files by itself, opens the company-format Excel (25 columns, nothing blank
//                  for this person) and downloads it; opens a paper inside the app.
//   Zonal Manager, own application: step 6 company 25-column Excel BEFORE submit — downloading submits nothing (the draft is then removed).
//   Hub Manager again: sees "approved" and the official ID; no company format; of the papers only the photo.
//   Staff: the section does not open.
// What it writes on staging: one DEMO applicant per run (made-up name, phone and NID — no real person), who is approved and then
// taken out again as a wrong entry (hr_remove_wrong_entry), so the DEMO Hub's staff lists stay as they were. The joining file of the
// run stays in the archive as the test joining file. Logs and screenshots show only the made-up person.
//
//   cd web && VITE_SUPABASE_URL=https://mbpjvqeizwjjsvnbjerb.supabase.co VITE_SUPABASE_ANON_KEY=<staging key> npx vite build --outDir dist-staging
//   DEMO_PASSWORD=<staging DEMO password> STAGING_KEY=<staging key> PORT=4299 node scripts/role-demo/em358_staging_web.mjs
import { spawn } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { HUB_CODES, apiLogin, rpc, select } from '../release-tests/lib.mjs'

const WEB = new URL('../../web/', import.meta.url).pathname
const DIST = WEB + 'dist-staging'
const STAGING = 'mbpjvqeizwjjsvnbjerb', PRODUCTION = 'ndgnhvbpmtxrpplgsslz'
const bundle = readdirSync(DIST + '/assets').filter(f => f.endsWith('.js')).map(f => readFileSync(`${DIST}/assets/${f}`, 'utf8')).join('')
if (!bundle.includes(STAGING) || bundle.includes(PRODUCTION)) throw new Error('dist-staging is not a staging-only build')
const PASSWORD = process.env.DEMO_PASSWORD
if (!PASSWORD || !process.env.STAGING_KEY) throw new Error('set DEMO_PASSWORD and STAGING_KEY (staging publishable key)')
const { chromium } = createRequire(WEB)('playwright')
const OUT = process.env.OUT || WEB + 'role-demo-out/em358-staging/'
mkdirSync(OUT, { recursive: true })
const PORT = Number(process.env.PORT || 4299), LOCAL = `http://localhost:${PORT}`
// the test browser answers the staging site's own address from this checkout's staging build (auth-login accepts that origin)
const BASE = 'https://staging.xzmteam.com'
const server = spawn('npx', ['vite', 'preview', '--outDir', DIST, '--port', String(PORT), '--strictPort'], { cwd: WEB, stdio: 'ignore' })
process.on('exit', () => { try { server.kill() } catch { /* gone */ } })
for (let i = 0; i < 40; i++) { try { if ((await fetch(LOCAL)).ok) break } catch { /* not up */ } await new Promise(r => setTimeout(r, 250)) }

let passed = 0, failed = 0
const results = []
const check = (ok, what, got = '') => { ok ? passed++ : failed++; results.push({ ok: !!ok, what, got: ok ? undefined : String(got) }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${!ok && got !== '' ? `  [${got}]` : ''}`) }
// the page a step was on when it failed: its picture and what the form showed go into the log, so a failure says where it stopped
let current = null
const step = async (what, fn) => {
  current = null
  try { await fn() } catch (e) {
    check(false, what, String(e.message).split('\n')[0])
    if (current && !current.isClosed()) {
      await current.screenshot({ path: `${OUT}FAILED-${what.replace(/[^\w]+/g, '_').slice(0, 60)}.png`, fullPage: true }).catch(() => {})
      const seen = await current.locator('.nid-step').innerText({ timeout: 3000 }).catch(() => '(no form on the page)')
      console.log(`     where it stopped: ${current.url().replace(/^https?:\/\/[^/]+/, '')}\n     ${seen.replace(/\s+/g, ' ').slice(0, 900)}`)
    }
  }
}

const ROLES = { zonal: '2@xzm.com', mgr: '3@xzm.com', staff: '4@xzm.com' }
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
const proxyUrl = process.env.HTTPS_PROXY || process.env.https_proxy
const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
  ...(proxyUrl ? { proxy: { server: proxyUrl, bypass: 'localhost,127.0.0.1' } } : {}) })
const shot = (page, n) => page.screenshot({ path: `${OUT}${n}.png`, fullPage: true }).catch(() => {})
const settle = async page => { await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {}); await page.waitForTimeout(500) }
const noSideScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)

async function newContext() {
  const ctx = await browser.newContext({ ...phone, locale: 'bn-BD', timezoneId: 'Asia/Dhaka', acceptDownloads: true })
  await ctx.route(/fonts\.(googleapis|gstatic)|openstreetmap\.org/, r => r.abort())
  await ctx.route(u => u.origin === BASE, async r => {
    const u = new URL(r.request().url())
    const res = await fetch(LOCAL + u.pathname + u.search)
    return r.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) })
  })
  return ctx
}
async function login(role) {
  const ctx = await newContext()
  const page = await ctx.newPage()
  // a busy staging answers a page's first requests in up to ~20 s (run 48492941230: Employees Files rows came at 18 s); give every wait room
  page.setDefaultTimeout(60000)
  current = page
  const errors = []; page.on('pageerror', e => errors.push(e.message))
  await page.goto(BASE + '/login'); await settle(page)
  await page.getByLabel(/এমপ্লয়ি আইডি, মোবাইল বা ইমেইল|Employee ID, mobile or email/).fill(ROLES[role])
  await page.getByLabel(/^পাসওয়ার্ড$|^Password$/).fill(PASSWORD)
  await page.getByRole('button', { name: /সাইন ইন|Sign in/ }).click()
  // a slow staging /token (20 s+) still signs in: wait for it, and press Sign in again only if the page is still the login form
  try { await page.waitForURL(/\/app/, { timeout: 45000 }) } catch {
    await page.waitForTimeout(70000)
    if (!/\/app/.test(page.url())) {
      await page.getByRole('button', { name: /সাইন ইন|Sign in/ }).click()
      await page.waitForURL(/\/app/, { timeout: 45000 })
    }
  }
  await settle(page)
  return { ctx, page, errors }
}

// ---------- the made-up applicant of this run ----------
const run = String(Date.now()).slice(-8)
const person = { name: `DEMO EM358 ${run}`, mobile: `0179${run.slice(1)}`, alt: `0189${run.slice(1)}`, nid: `9${run}${String(Math.floor(Math.random() * 90000) + 10000).slice(0, 4)}`.slice(0, 13) }
// a synthetic NID side (made-up text only, no real person) for the on-phone OCR: large dark print on white so Tesseract reads it
const card = async (page, lines) => Buffer.from((await page.evaluate(ls => {
  const k = document.createElement('canvas'); k.width = 1000; k.height = 120 + ls.length * 70
  const g = k.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, k.width, k.height); g.fillStyle = '#111'; g.font = '40px sans-serif'
  ls.forEach((l, i) => g.fillText(l, 40, 90 + i * 70))
  return k.toDataURL('image/png').split(',')[1]
}, lines)), 'base64')
// a real picture for the photo upload (a plain colour, 320×240) — nothing personal
const picture = async (page, colour) => Buffer.from((await page.evaluate(c => {
  const k = document.createElement('canvas'); k.width = 320; k.height = 240
  const g = k.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, 320, 240); g.fillStyle = '#fff'; g.font = '20px sans-serif'; g.fillText('DEMO TEST', 100, 125)
  return k.toDataURL('image/png').split(',')[1]
}, colour)), 'base64')
// EM-358: every picture is shown in a check dialog (blur / light / size, crop and turn) before it is kept; press "use"
const keep = async page => {
  const use = page.locator('.da-modal .da-modal-acts button[data-autofocus]')
  await use.waitFor({ timeout: 60000 }); await use.click()
  await page.locator('.da-modal').waitFor({ state: 'detached', timeout: 60000 })
}

const HOME = '/app/employee/id-files'
const head = (page, no) => page.locator('.nid-step h2', { hasText: new RegExp(`^${no}\\.`) })
const box = (page, label) => page.locator('.nid-step label.da-field', { hasText: label }).locator('input,select,textarea').first()
const next = page => page.locator('.nid-actions').getByRole('button', { name: /পরের ধাপ/ }).click()
const zonalApi = await apiLogin('zonal')
const hub = (await select(zonalApi, 'hubs', `select=id,name&code=eq.${HUB_CODES.own}`)).body?.[0]
if (!hub) throw new Error('the DEMO Hub could not be read')
const facts = { person: person.name, hub: hub.name }
let employee = null, request = null, officialId = null

// ---------- 1. Hub Manager: the seven steps ----------
await step('Hub Manager: New ID application, seven steps', async () => {
  const { ctx, page, errors } = await login('mgr')
  await page.goto(BASE + HOME); await page.locator('a.idf-card.main').waitFor({ timeout: 60000 })
  check(await page.locator('a.idf-card[href="/app/employee/formats"]').count() === 0, 'Manager: no Format Studio card')
  await shot(page, '01-manager-home')
  await page.goto(BASE + HOME + '/new'); await head(page, '১').waitFor({ timeout: 60000 })
  // 1. NID front & back: the camera / gallery inputs, OCR on the phone fills the boxes
  check(await page.locator('.nid-paper[data-doc=nid_front] input[capture=environment]').count() === 1, 'step 1: camera button (Android back camera)')
  await page.locator('.nid-paper[data-doc=nid_front] input[type=file]:not([capture])').setInputFiles({ name: 'demo-front.png', mimeType: 'image/png',
    buffer: await card(page, ['Name: DEMO Card Person', `NID No: ${person.nid}`, 'Date of Birth: 01 Jan 2000']) })
  await keep(page)
  await page.locator('.nid-paper[data-doc=nid_back] input[type=file]:not([capture])').setInputFiles({ name: 'demo-back.png', mimeType: 'image/png',
    buffer: await card(page, ['Address: DEMO village, DEMO upazila']) })
  await keep(page)
  // #383: each side ends with its own result line (read / which part failed); the engine is this site's own files
  for (const side of ['front', 'back']) await page.locator(`.nid-scan[data-scan=${side}][data-result]`).waitFor({ timeout: 180000 }).catch(() => {})
  const ocrNid = await box(page, 'এনআইডি নম্বর').inputValue()
  check(ocrNid === person.nid, 'step 1: OCR on the phone read the NID number from the synthetic card', ocrNid)
  if (ocrNid !== person.nid) await box(page, 'এনআইডি নম্বর').fill(person.nid)          // manual correction path
  check(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('xzm_draft:')).map(k => localStorage.getItem(k)).join('|')).then(k => !k.includes(person.nid)),
    'step 1: the NID number is not in the browser storage')
  await shot(page, '02-step1-nid-ocr'); await next(page); await head(page, '২').waitFor({ timeout: 15000 })
  // 2. photo
  await page.locator('.nid-paper[data-doc=photo] input[type=file]:not([capture])').setInputFiles({ name: 'demo-photo.png', mimeType: 'image/png', buffer: await picture(page, '#16a34a') })
  await keep(page)
  await page.locator('.nid-paper[data-doc=photo].has').waitFor({ timeout: 15000 })
  await next(page); await head(page, '৩').waitFor({ timeout: 15000 })
  // 3. personal: check / correct what OCR filled, fill the rest
  const ocrDob = await box(page, 'জন্মতারিখ').inputValue()
  check(ocrDob === '2000-01-01', 'step 3: date of birth filled from the card', ocrDob)
  await box(page, 'নাম (ইংরেজি)').fill(person.name)                                         // manual correction of the OCR name
  await box(page, /^ফোন নম্বর/).fill(person.mobile)
  await box(page, 'বিকল্প ফোন').fill(person.alt)
  await box(page, 'রক্তের গ্রুপ').selectOption({ index: 1 })
  if (ocrDob !== '2000-01-01') await box(page, 'জন্মতারিখ').fill('2000-01-01')
  if ((await box(page, 'স্থায়ী ঠিকানা').inputValue()).trim().length < 5) await box(page, 'স্থায়ী ঠিকানা').fill('DEMO village, DEMO upazila')
  if (await page.locator('.nid-check input').count()) await page.locator('.nid-check input').check()
  check(await noSideScroll(page), 'step 3 at 390px: no sideways scroll')
  await shot(page, '03-step3-personal'); await next(page); await head(page, '৪').waitFor({ timeout: 15000 })
  // 4. employment: the draft is opened here and the three pictures go to the private bucket
  const post = box(page, 'পদবি')
  const riderValue = await post.locator('option', { hasText: /Rider/ }).first().getAttribute('value')
  await post.selectOption(riderValue)
  await page.waitForTimeout(1200)
  await box(page, 'রেফারেন্সের নাম').fill('DEMO Referrer')
  await shot(page, '04-step4-employment'); await next(page)
  await page.waitForURL(/id-files\/new\/[0-9a-f-]{36}/, { timeout: 60000 })
  employee = /new\/([0-9a-f-]{36})/.exec(page.url())[1]
  await head(page, '৫').waitFor({ timeout: 60000 })
  check(true, 'the draft was opened on the server after step 4')
  const kept = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('xzm_draft:')).map(k => localStorage.getItem(k)).join('|'))
  check(!/2000-01-01|DEMO village/.test(kept) && !kept.includes(person.nid), 'NID, date of birth and address are not kept in the browser storage')
  const docsNow = (await select(zonalApi, 'employee_documents', `select=doc_type&employee_id=eq.${employee}&archived_at=is.null`)).body ?? []
  check(['nid_back', 'nid_front', 'photo'].every(t => docsNow.some(d => d.doc_type === t)), 'three pictures went to the private bucket when the draft was opened', JSON.stringify(docsNow))
  await box(page, 'Basic').fill('12000')
  await box(page, 'Phn bill').fill('300')
  await box(page, 'Conveyance').fill('1500')
  await box(page, 'Weight Bonus').fill('0')
  check(await page.locator('.nid-step', { hasText: 'প্রোফাইলে এর ঘর এখনো বানানো হয়নি' }).count() === 0, 'every pay column has its profile box (migration 20261209120000)')
  await next(page); await head(page, '৬').waitFor({ timeout: 15000 })
  await box(page, 'কারণ (Reason)').fill('DEMO release test')
  await box(page, 'মন্তব্য (Remarks)').fill('EM-358 staging run')
  check(await page.locator('.nid-excel').count() === 0, 'step 6: no company Excel for a Hub Manager')
  await shot(page, '05-step6-preview')
  await page.locator('.nid-actions').getByRole('button', { name: /আবেদন জমা দিন/ }).click()
  // one press sends (13 Dec 2026: the preview is the check). A build from before that still asks once more — both are followed.
  const gaps = page.locator('.nid-step .da-error'), yes = page.getByRole('button', { name: /হ্যাঁ, আবেদন জমা দিন/ })
  await Promise.race([head(page, '৭').waitFor({ timeout: 60000 }), yes.waitFor({ timeout: 60000 }), gaps.waitFor({ timeout: 60000 })]).catch(() => {})
  if (await gaps.count()) throw new Error('the database still wants: ' + (await gaps.innerText()).replace(/\s+/g, ' ').slice(0, 200))
  if (await yes.count()) await yes.click()
  await head(page, '৭').waitFor({ timeout: 60000 })
  const end = await page.locator('.nid-step').innerText()
  check(/যাচাইয়ের অপেক্ষায়/.test(end), 'step 7: waiting for review')
  check(/অনুমোদনের সময় বসবে/.test(end), 'no official ID before approval')
  check(await noSideScroll(page), 'step 7 at 390px: no sideways scroll')
  check(errors.length === 0, 'Manager: no script errors', errors.join(' | '))
  await shot(page, '06-step7-sent'); await ctx.close()
})

// ---------- 2. what the database holds after sending (read as the Zonal Manager: real RLS) ----------
await step('database after sending', async () => {
  if (!employee) throw new Error('no application was opened')
  const reqs = (await select(zonalApi, 'hr_requests', `select=id,request_no,status,data&employee_id=eq.${employee}&kind=eq.id_create`)).body ?? []
  check(reqs.length === 1 && reqs[0].status === 'submitted', 'exactly one ID CREATE request, waiting', JSON.stringify(reqs.map(r => r.status)))
  request = reqs[0]; facts.request = request?.request_no
  const app = (await select(zonalApi, 'employee_applications', `select=status&employee_id=eq.${employee}`)).body ?? []
  check(app[0]?.status === 'submitted', 'the application is submitted', app[0]?.status)
  const docs = (await select(zonalApi, 'employee_documents', `select=doc_type&employee_id=eq.${employee}`)).body ?? []
  check(docs.length === 3, 'the Zonal Manager can read all three papers (identity papers included)', docs.map(d => d.doc_type).join(','))
  const inbox = (await rpc(zonalApi, 'hr_request_inbox', { p_zone: null, p_status: 'open' })).body
  const row = (inbox?.rows ?? []).find(r => r.id === request?.id)
  check(!!row && (row.missing ?? []).length === 0, 'the inbox shows it complete (nothing missing)', JSON.stringify(row?.missing))
  facts.nextCode = inbox?.next_code
  const mgrApi = await apiLogin('hub_mgr')
  check((await rpc(mgrApi, 'hr_request_decide', { p_id: request.id, p_approve: true, p_note: 'self', p_opts: {} })).code === '42501', 'the Manager who sent it cannot approve it (42501)')
  const dupPhone = await rpc(mgrApi, 'hr_start_application', { p_full_name: 'DEMO Dup', p_mobile: person.mobile, p_hub: hub.id, p_department: null, p_position: null })
  check(dupPhone.code === '23505', 'the same phone cannot open a second application (23505)', dupPhone.code)
  const staffApi = await apiLogin('staff')
  check(((await select(staffApi, 'employee_documents', `select=id&employee_id=eq.${employee}`)).body ?? []).length === 0, 'Staff reads none of the applicant\'s papers')
  check((await rpc(staffApi, 'hr_request_decide', { p_id: request.id, p_approve: true, p_note: 'x', p_opts: {} })).code === '42501', 'Staff cannot approve (42501)')
})

// ---------- 3. Zonal Manager: review, approve, files, Excel ----------
await step('Zonal Manager: review, approve, Employees Files, company Excel', async () => {
  if (!request) throw new Error('no request to decide')
  const { ctx, page, errors } = await login('zonal')
  await page.goto(`${BASE}${HOME}/new/${employee}`); await head(page, '৭').waitFor({ timeout: 60000 })
  check(await page.locator('.nid-paper').count() === 3, 'the review page shows the three papers to the Zonal Manager')
  await shot(page, '06-zonal-review')
  await page.goto(`${BASE}/app/zonal/requests?id=${request.id}`); await settle(page)
  const card = page.locator(`#rq-${request.id}`)
  await card.waitFor({ timeout: 60000 })
  await card.getByRole('button', { name: /অনুমোদন|Approve/ }).first().click()
  await page.locator('.da-modal').waitFor({ timeout: 10000 })
  officialId = await page.locator('.da-modal input[inputmode=numeric]').inputValue()
  await page.locator('.da-modal').getByRole('button', { name: /অনুমোদন নিশ্চিত|Confirm/ }).click()
  await page.locator('.da-modal').waitFor({ state: 'detached', timeout: 60000 })
  facts.officialId = officialId
  const emp = (await select(zonalApi, 'employees', `select=status,employee_code,profile_id&id=eq.${employee}`)).body?.[0]
  check(emp?.status === 'active' && String(emp?.employee_code) === String(officialId), 'approved: active with the official ID', JSON.stringify(emp))
  check(emp?.profile_id === null, 'approval created no login')
  const again = await rpc(zonalApi, 'hr_request_decide', { p_id: request.id, p_approve: true, p_note: 'again', p_opts: {} })
  check(again.code === 'P0001', 'the same request cannot be approved twice (P0001)', again.code)
  const files = (await select(zonalApi, 'hr_record_files', `select=id,record_no,kind,file_name&employee_id=eq.${employee}`)).body ?? []
  check(files.length === 1 && files[0].kind === 'joining', 'the joining file was written by the approval itself', JSON.stringify(files))
  facts.joiningFile = files[0]?.record_no

  await page.goto(`${BASE}${HOME}/files`); await page.locator('.idf-row').first().waitFor({ timeout: 60000 })
  const row = page.locator('.idf-row', { hasText: person.name })
  check(await row.count() === 1, 'Employees Files lists the new person without any manual upload')
  await shot(page, '07-zonal-files')
  await row.getByRole('button', { name: /Company Format/ }).click()
  await page.locator('.cfd .cfd-card').first().waitFor({ timeout: 60000 })
  const cols = (await page.locator('.cfd .cfd-step').first().innerText()).split('কলাম:')[1] ?? ''
  const heads = cols.split('·').map(s => s.trim()).filter(Boolean)
  check(heads.length === 25, 'the company format has 25 columns', `${heads.length}: ${heads.join(' | ')}`)
  check(heads.join('|') === 'SL|Name|Phone Number|Alternative Phone Number|Hub Name|Designation|Gmail Only for Admin|Blood Group|Date Of Birth|Permament Address|Raferance Name & ID|NID/ Birth Certificate Number|Employee Picture|NID Front Picture|NID Back Picture|Basic|Phn bill|Conveyance|Commission|Pick & Drop|Return|Weight Bonus|Entry Com.|Reason|Remarks',
    'in the company\'s own headings and order', heads.join('|'))
  const cardText = await page.locator('.cfd .cfd-card').first().innerText()
  for (const [what, re] of [['phone', new RegExp(person.mobile)], ['NID number', new RegExp(person.nid)], ['date of birth', /0?1[\/.-]0?1[\/.-]2000|2000-01-01|১ জানুয়ারি ২০০০|1 January 2000/], ['address', /DEMO village/], ['Basic', /12000/],
    ['Phn bill', /300/], ['Conveyance', /1500/], ['Reason', /DEMO release test/], ['Remarks', /EM-358 staging run/]]) check(re.test(cardText), `the Excel preview carries the ${what}`,
    what === 'date of birth' ? JSON.stringify((/Date Of Birth([\s\S]{0,40})/.exec(cardText) ?? [])[1] ?? '') : '')
  await shot(page, '08-zonal-company-format')
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.locator('.da-modal').getByRole('button', { name: /এক্সেল নামান|Download Excel/ }).click()])
  const file = `${OUT}${download.suggestedFilename().replace(/[^\w.\-]+/g, '_')}`
  await download.saveAs(file)
  const xlsx = readFileSync(file).toString('utf8')   // a stored (uncompressed) zip: the sheet's text is readable as it is
  check(xlsx.startsWith('PK') && /\.xlsx$/.test(file), 'an .xlsx file was downloaded', download.suggestedFilename())
  for (const h of ['Raferance Name &amp; ID', 'NID/ Birth Certificate Number', 'Phn bill', 'Entry Com.', 'Remarks']) check(xlsx.includes(h), `the file has the heading "${h.replace('&amp;', '&')}"`)
  check(xlsx.includes(person.name) && xlsx.includes(person.mobile) && xlsx.includes(person.nid) && xlsx.includes('DEMO release test'), 'and this person\'s row')
  check(/0?1\/0?1\/2000|2000-01-01/.test(xlsx), 'with the date of birth')
  check(!xlsx.includes('Birth Certificate Picture'), 'no 26th column')
  const after = (await select(zonalApi, 'employees', `select=status,employee_code&id=eq.${employee}`)).body?.[0]
  check(after?.status === 'active' && String(after?.employee_code) === String(officialId)
    && ((await select(zonalApi, 'hr_requests', `select=id&employee_id=eq.${employee}`)).body ?? []).length === 1, 'downloading the company Excel changed nothing')
  await page.locator('.da-modal').getByRole('button', { name: /^বন্ধ$|^Close$/ }).click()
  // Share: the joining file itself leaves, never a link. First a device with no share sheet (this browser, the Android web view), then one with it.
  const [handed] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), row.getByRole('button', { name: /শেয়ার|Share/ }).click()])
  check(/^Joining-File-.+\.xlsx$/.test(handed.suggestedFilename()), 'Share without a share sheet: the joining file is saved to the device instead', handed.suggestedFilename())
  await page.evaluate(() => {
    window.__shared = null
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true })
    Object.defineProperty(navigator, 'share', { configurable: true, value: async d => { window.__shared = { files: (d.files ?? []).map(f => f.name), url: d.url ?? null, text: d.text ?? null } } })
  })
  await row.getByRole('button', { name: /শেয়ার|Share/ }).click(); await page.waitForTimeout(1000)
  const sheet = await page.evaluate(() => window.__shared)
  check(!!sheet && sheet.files.length === 1 && /^Joining-File-.+\.xlsx$/.test(sheet.files[0]) && !sheet.url && !sheet.text,
    'Share with a share sheet: one .xlsx file is handed over, with no link and no text', JSON.stringify(sheet))

  await page.goto(`${BASE}${HOME}/files?emp=${employee}`); await page.locator('.idf-row').first().waitFor({ timeout: 60000 })
  check(await page.locator('.idf-row').count() === 3, 'the Zonal Manager sees the three papers of the person', await page.locator('.idf-row').count())
  await page.locator('.idf-row', { hasText: /ছবি/ }).last().getByRole('button', { name: /দেখুন|View/ }).click()
  await page.locator('.da-modal img').waitFor({ timeout: 60000 })
  const src = await page.locator('.da-modal img').getAttribute('src')
  check(/\/object\/sign\/employee-docs\/.+token=/.test(src ?? ''), 'a paper opens inside the app through a signed, expiring link (never a public one)')
  check(await noSideScroll(page), 'files page at 390px: no sideways scroll')
  check(errors.length === 0, 'Zonal Manager: no script errors', errors.join(' | '))
  await shot(page, '09-zonal-paper')
  // Format Studio stays connected: the Zonal Manager has its card, and the studio lists the company's New ID sheet
  await page.goto(BASE + HOME); await page.locator('a.idf-card.main').waitFor({ timeout: 60000 })
  check(await page.locator('a.idf-card[href="/app/employee/formats"]').count() === 1, 'Zonal Manager: the Format Studio card is on the section home')
  await page.goto(BASE + '/app/employee/formats'); await page.locator('.cs-list [role="tab"]').first().waitFor({ timeout: 60000 })
  // found by what it is (the Add New action, 25 columns), not by its display name: Format Studio shows the Bangla name when the company set one
  const newIdSheet = page.locator('.cs-list [role="tab"]').filter({ hasText: 'নতুন কর্মী (Add New)' }).filter({ hasText: '25টি কলাম' })
  check(await newIdSheet.count() === 1, 'Format Studio opens and lists the New ID company sheet (Add New, 25 columns)',
    (await page.locator('.cs-list [role="tab"]').allInnerTexts()).map(t => t.replace(/\s+/g, ' ')).join(' | '))
  await shot(page, '09b-zonal-format-studio'); await ctx.close()
})

// ---------- 3b. Zonal Manager, own draft: the company Excel before submit (download only) ----------
let zonalDraft = null
/** A Combo is a plain select below 8 choices and a search box from 8: pick by label text (or the first real choice) either way.
 *  The field and its choices are waited for; when the wanted choice is not there, the error names the choices that are. */
async function choose(page, label, text) {
  const field = page.locator('.nid-step label.da-field', { hasText: label })
  await field.first().waitFor({ timeout: 15000 }).catch(() => { throw new Error(`no "${label}" box on step ${page.url()}`) })
  if (await field.count() !== 1) throw new Error(`"${label}" names ${await field.count()} boxes`)
  const sel = field.locator('select')
  if (await sel.count()) {
    const wanted = text ? sel.locator('option', { hasText: text }) : sel.locator('option:not([value=""])')
    try { await wanted.first().waitFor({ state: 'attached', timeout: 15000 }) } catch {
      const seen = (await sel.locator('option').allInnerTexts()).map(t => t.trim())
      throw new Error(`"${label}": no choice ${text ? `"${text}"` : 'to pick'}; the box offers [${seen.join(' | ')}]`)
    }
    return sel.selectOption(await wanted.first().getAttribute('value'))
  }
  const input = field.locator('input[role=combobox]')
  await input.click(); if (text) await input.fill(text instanceof RegExp ? text.source.replace(/\\/g, '') : text)
  const first = page.locator('.cb-list [role=option]').first()
  try { await first.waitFor({ timeout: 15000 }) } catch {
    throw new Error(`"${label}": the search box offers nothing for ${text ? `"${text}"` : 'an empty search'} (${await page.locator('.cb-list').innerText().catch(() => 'no list')})`)
  }
  await first.click()
}
await step('Zonal Manager: company 25-column Excel before submit', async () => {
  const { ctx, page, errors } = await login('zonal')
  const z = { name: `DEMO EM358 PRE ${run}`, mobile: `0178${run.slice(1)}`, alt: `0188${run.slice(1)}`, nid: `8${run}${run.slice(0, 4)}`.slice(0, 13) }
  await page.goto(BASE + HOME + '/new'); await head(page, '১').waitFor({ timeout: 60000 })
  await page.locator('.nid-paper[data-doc=nid_front] input[type=file]:not([capture])').setInputFiles({ name: 'pre-front.png', mimeType: 'image/png', buffer: await picture(page, '#64748b') })
  await keep(page)
  await page.locator('.nid-paper[data-doc=nid_back] input[type=file]:not([capture])').setInputFiles({ name: 'pre-back.png', mimeType: 'image/png', buffer: await picture(page, '#475569') })
  await keep(page)
  await page.waitForFunction(() => !/কার্ড পড়া হচ্ছে/.test(document.querySelector('.nid-step')?.innerText ?? ''), null, { timeout: 120000 }).catch(() => {})
  await box(page, 'এনআইডি নম্বর').fill(z.nid)                 // a plain picture: nothing to read, the number is typed (manual path)
  await next(page); await head(page, '২').waitFor({ timeout: 15000 })
  await page.locator('.nid-paper[data-doc=photo] input[type=file]:not([capture])').setInputFiles({ name: 'pre-photo.png', mimeType: 'image/png', buffer: await picture(page, '#0f766e') })
  await keep(page)
  await page.locator('.nid-paper[data-doc=photo].has').waitFor({ timeout: 15000 })
  await next(page); await head(page, '৩').waitFor({ timeout: 15000 })
  await box(page, 'নাম (ইংরেজি)').fill(z.name)
  await box(page, /^ফোন নম্বর/).fill(z.mobile)
  await box(page, 'বিকল্প ফোন').fill(z.alt)
  await box(page, 'রক্তের গ্রুপ').selectOption({ index: 1 })
  await box(page, 'জন্মতারিখ').fill('1999-05-05')
  await box(page, 'স্থায়ী ঠিকানা').fill('DEMO village, DEMO upazila')
  if (await page.locator('.nid-check input').count()) await page.locator('.nid-check input').check()
  await next(page); await head(page, '৪').waitFor({ timeout: 15000 })
  // choosing the hub loads that hub's people (the reporting-manager box appears only when there are some): wait for that answer, not a fixed time
  const hubBox = page.locator('.nid-step label.da-field', { hasText: 'হাবের নাম' }).locator('select')
  const already = (await hubBox.count()) && (await hubBox.inputValue()) === hub.id
  const people = already ? null : page.waitForResponse(r => /\/rest\/v1\/employees\?/.test(r.url()) && r.url().includes(`hub_id=eq.${hub.id}`) && /status=eq\.active/.test(r.url()), { timeout: 60000 })
  await choose(page, 'হাবের নাম', hub.name)
  if (people) await people
  await choose(page, 'পদবি', 'Rider')
  if (await page.locator('.nid-step label.da-field', { hasText: 'রিপোর্টিং ম্যানেজার' }).count()) await choose(page, 'রিপোর্টিং ম্যানেজার')
  await box(page, 'রেফারেন্সের নাম').fill('DEMO Referrer')
  await next(page)
  await page.waitForURL(/id-files\/new\/[0-9a-f-]{36}/, { timeout: 60000 })
  zonalDraft = /new\/([0-9a-f-]{36})/.exec(page.url())[1]
  await head(page, '৫').waitFor({ timeout: 60000 })
  await box(page, 'Basic').fill('9100'); await box(page, 'Conveyance').fill('700')
  await next(page); await head(page, '৬').waitFor({ timeout: 15000 })
  await box(page, 'কারণ (Reason)').fill('DEMO pre-submit Excel')
  check(await page.locator('.nid-excel').count() === 1, 'step 6: the Zonal Manager is offered the company Excel before submit')
  await page.locator('.nid-excel').getByRole('button', { name: /কোম্পানির ২৫ কলামের Excel ডাউনলোড|Download company 25-column Excel/ }).click()
  await page.locator('.cfd .cfd-card').first().waitFor({ timeout: 60000 })
  await shot(page, '08b-zonal-excel-before-submit')
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.locator('.da-modal').getByRole('button', { name: /এক্সেল নামান|Download Excel/ }).click()])
  const file = `${OUT}pre-submit-${dl.suggestedFilename().replace(/[^\w.\-]+/g, '_')}`
  await dl.saveAs(file)
  const xlsx = readFileSync(file).toString('utf8')
  check(xlsx.startsWith('PK') && /\.xlsx$/.test(file), 'step 6: an .xlsx file was downloaded before submit', dl.suggestedFilename())
  for (const h of ['Raferance Name &amp; ID', 'NID/ Birth Certificate Number', 'Phn bill', 'Entry Com.', 'Remarks']) check(xlsx.includes(h), `pre-submit file has the heading "${h.replace('&amp;', '&')}"`)
  // the 25 headings as whole cells, in the company's order (the file is stored, not compressed, by this site's writer: its text is readable)
  const ORDER = ['SL', 'Name', 'Phone Number', 'Alternative Phone Number', 'Hub Name', 'Designation', 'Gmail Only for Admin', 'Blood Group', 'Date Of Birth', 'Permament Address',
    'Raferance Name &amp; ID', 'NID/ Birth Certificate Number', 'Employee Picture', 'NID Front Picture', 'NID Back Picture', 'Basic', 'Phn bill', 'Conveyance', 'Commission',
    'Pick &amp; Drop', 'Return', 'Weight Bonus', 'Entry Com.', 'Reason', 'Remarks']
  const at = ORDER.map(h => xlsx.indexOf(`>${h}</t>`))
  check(at.every((x, i) => x > 0 && (i === 0 || x > at[i - 1])), 'pre-submit file: the 25 headings, in the company\'s order', ORDER.filter((h, i) => !(at[i] > 0 && (i === 0 || at[i] > at[i - 1]))).join(', '))
  check(!/xl\/media\/|xl\/drawings\//.test(xlsx), 'pre-submit file: no picture is embedded (picture columns say Yes only)')
  check(xlsx.includes(z.name) && xlsx.includes(z.nid) && xlsx.includes('9100') && xlsx.includes('700') && xlsx.includes('DEMO Referrer'), 'pre-submit file carries the person, the NID, the reference and the pay typed in step 5 (not saved yet)')
  await page.locator('.da-modal').getByRole('button', { name: /^বন্ধ$|^Close$/ }).click()
  const reqs = (await select(zonalApi, 'hr_requests', `select=id&employee_id=eq.${zonalDraft}`)).body ?? []
  const app = (await select(zonalApi, 'employee_applications', `select=status&employee_id=eq.${zonalDraft}`)).body?.[0]
  const comp = (await select(zonalApi, 'employee_compensation', `select=id&employee_id=eq.${zonalDraft}`)).body ?? []
  check(reqs.length === 0 && app?.status === 'draft' && comp.length === 0, 'downloading did not submit: no request, no salary proposal, the application is still a draft',
    JSON.stringify({ reqs: reqs.length, app: app?.status, comp: comp.length }))
  check(await page.locator('.nid-actions').getByRole('button', { name: /আবেদন জমা দিন/ }).count() === 1, 'the Submit button is still there')
  check(errors.length === 0, 'Zonal Manager (own draft): no script errors', errors.join(' | '))
  await ctx.close()
})
await step('tidy up the pre-submit draft', async () => {
  if (!zonalDraft) return
  const r = await rpc(zonalApi, 'hr_remove_wrong_entry', { p_employee: zonalDraft, p_reason: 'EM-358 staging pre-submit Excel test (made up)' })
  check(r.status < 300, 'the pre-submit test draft was removed again', JSON.stringify(r.body))
})

// ---------- 4. Hub Manager afterwards, and Staff ----------
await step('Hub Manager afterwards; Staff', async () => {
  if (!employee) throw new Error('no application')
  const { ctx, page } = await login('mgr')
  await page.goto(`${BASE}${HOME}/new/${employee}`); await head(page, '৭').waitFor({ timeout: 60000 })
  const text = await page.locator('.nid-step').innerText()
  check(/অনুমোদিত/.test(text) && (!officialId || text.includes(String(officialId))), 'the Manager sees it approved, with the official ID')
  check(await page.locator('.nid-paper').count() === 1, 'of the papers the Manager now sees the photo only', await page.locator('.nid-paper').count())
  await page.goto(`${BASE}${HOME}/files`); await settle(page); await page.waitForTimeout(1500)
  check(await page.getByRole('button', { name: /Company Format/ }).count() === 0, 'the Manager gets no company format')
  await shot(page, '10-manager-files'); await ctx.close()
  const staff = await login('staff')
  await staff.page.goto(BASE + HOME + '/new'); await settle(staff.page); await staff.page.waitForTimeout(1500)
  check(await staff.page.locator('.nid-step').count() === 0, 'Staff: the New ID page does not open')
  await shot(staff.page, '11-staff-refused'); await staff.ctx.close()
})

// ---------- 5. tidy up: the made-up person leaves the staff lists; the joining file stays as the test file ----------
await step('tidy up', async () => {
  if (!employee) return
  const emp = (await select(zonalApi, 'employees', `select=status,archived_at&id=eq.${employee}`)).body?.[0]
  if (!emp || emp.archived_at) return
  if (emp.status === 'applicant') {      // the run stopped before approval: reject the request so nothing waits in the inbox
    if (request) await rpc(zonalApi, 'hr_request_decide', { p_id: request.id, p_approve: false, p_note: 'EM-358 staging test stopped early', p_opts: {} })
    return
  }
  const r = await rpc(zonalApi, 'hr_remove_wrong_entry', { p_employee: employee, p_reason: 'EM-358 staging test person (made up)' })
  check(r.status < 300, 'the test person was taken out of the staff lists again', JSON.stringify(r.body))
  const kept = (await select(zonalApi, 'hr_record_files', `select=id&employee_id=eq.${employee}`)).body ?? []
  check(kept.length === 1, 'the joining file stays in the archive as the test joining file')
})

await browser.close(); server.kill()
writeFileSync(OUT + 'report.json', JSON.stringify({ at: new Date().toISOString(), passed, failed, facts, results }, null, 2))
console.log(`\nEM-358 staging: ${passed} passed, ${failed} failed · ${JSON.stringify(facts)}`)
process.exit(failed ? 1 : 0)
