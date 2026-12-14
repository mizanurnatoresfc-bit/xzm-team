// সহজ অনুমোদন কেন্দ্র (/app/approvals) in a real browser with the database answers faked (in memory).
// Hub Manager: sees rider money + staff bills from every khata in one list, opens the proof and the details, approves one,
// returns one with a reason, picks the rest and confirms the total before approving — each call goes to the existing function.
// Zonal: hub-wise waiting with the current hub in yellow, managers' sheets to verify. Staff: puts up an expense, sees
// Pending / Approved / Returned with the reason, fixes and puts a returned one up again exactly once. Report tab: day & hub totals.
// Phone widths 320–430 px: no sideways scroll, decision buttons ≥ 48 px.
// Run:  npm run test:approvals-ui   (SKIP_BUILD=1 to reuse the build, SHOTS=dir for screenshots)
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)('playwright')

const PORT = 4191, BASE = `http://127.0.0.1:${PORT}`, KEY = 'sb-xzmapc-auth-token'
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const person = (id, name) => {
  const user = { id, email: `${id}@xzm.com`, user_metadata: { full_name: name }, app_metadata: {}, aud: 'authenticated', role: 'authenticated' }
  const access_token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: id, role: 'authenticated', exp: 4102444800, email: user.email })}.sig`
  return { user, session: { access_token, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user } }
}
const env = { ...process.env, VITE_SUPABASE_URL: 'https://xzmapc.supabase.co', VITE_SUPABASE_ANON_KEY: 'demo' }
const run = (args) => new Promise((ok, no) => spawn('npx', args, { env, stdio: 'inherit' }).on('exit', c => c ? no(new Error(args.join(' '))) : ok()))
const today = new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 10)
const at = (h) => new Date(Date.parse(`${today}T0${h}:00:00+06:00`)).toISOString()

const CATS = [{ code: 'conveyance', bn: 'যাতায়াত ভাড়া', en: 'Conveyance' }, { code: 'snacks', bn: 'আপ্যায়ন', en: 'Snacks' }, { code: 'stationery', bn: 'স্টেশনারি', en: 'Stationery' }]
const ROLES = {
  manager: { ...person('m1', 'DEMO Manager'), emp: 'e3', perms: ['da.sheet.create', 'da.sheet.view'],
    hubs: [{ hub_id: 'h1', code: '80', name: 'DEMO Hub', name_bn: null, zone_id: 'z1', zone_name: 'DEMO Zone', can_view: true, can_submit: true, can_verify: false }] },
  zonal: { ...person('z9', 'DEMO Zonal'), emp: 'e9', perms: ['da.sheet.create', 'da.sheet.view', 'da.sheet.approve', 'zonal.dashboard.view'],
    hubs: [
      { hub_id: 'h1', code: '80', name: 'DEMO Hub', name_bn: null, zone_id: 'z1', zone_name: 'DEMO Zone', can_view: true, can_submit: true, can_verify: true },
      { hub_id: 'h2', code: '81', name: 'DEMO Hub 2', name_bn: null, zone_id: 'z1', zone_name: 'DEMO Zone', can_view: true, can_submit: true, can_verify: true }] },
  staff: { ...person('s5', 'DEMO Staff'), emp: 'e5', perms: ['hr.attendance.self'], hubs: [] },
}

function freshDb() {
  return {
    riders: [
      { id: 'r1', session_id: 's1', hub_id: 'h1', rider_name: 'রহিম রাইডার', employee_code: '5005', pickup_qty: 3, delivery_qty: 21, amount: 4200, seq: 1, office_deposit: false, created_at: at(1), remarks: null, created_by: 'm1', state: 'wait' },
      { id: 'r2', session_id: 's1', hub_id: 'h1', rider_name: 'করিম রাইডার', employee_code: '5006', pickup_qty: 0, delivery_qty: 14, amount: 2750, seq: 2, office_deposit: true, created_at: at(2), remarks: 'বাকি কাল', created_by: 'm1', state: 'wait' },
    ],
    claims: [
      { id: 'c1', no: 11, hub_id: 'h1', employee_id: 'e5', employee_code: '5010', employee_name: 'সালমা স্টাফ', kind: 'transport', expense_name: 'রিকশা হাব → মার্চেন্ট', category: 'conveyance', amount: 80, bill_date: today, bill_no: null, attachment_path: 'claims/e5/aa-memo.jpg', remarks: null, reference_name: null, created_at: at(3), status: 'submitted', review_note: null, reviewed_at: null },
      { id: 'c2', no: 12, hub_id: 'h1', employee_id: 'e7', employee_code: '5011', employee_name: 'জামাল স্টাফ', kind: 'employee', expense_name: 'চা-বিস্কুট', category: 'snacks', amount: 150, bill_date: today, bill_no: 'B-7', attachment_path: null, remarks: 'মিটিং', reference_name: null, created_at: at(4), status: 'submitted', review_note: null, reviewed_at: null },
      { id: 'c3', no: 13, hub_id: 'h2', employee_id: 'e8', employee_code: '5020', employee_name: 'নাসির স্টাফ', kind: 'employee', expense_name: 'খাতা কলম', category: 'stationery', amount: 240, bill_date: today, bill_no: null, attachment_path: null, remarks: null, reference_name: null, created_at: at(5), status: 'submitted', review_note: null, reviewed_at: null },
      // the staff person's own history
      { id: 'c4', no: 9, hub_id: 'h1', employee_id: 'e5', employee_code: '5010', employee_name: 'সালমা স্টাফ', kind: 'employee', expense_name: 'প্রিন্ট', category: 'stationery', amount: 60, bill_date: '2026-12-10', bill_no: null, attachment_path: 'claims/e5/old.jpg', remarks: null, reference_name: null, created_at: '2026-12-10T05:00:00Z', status: 'rejected', review_note: 'মেমোর ছবি পরিষ্কার না', reviewed_at: '2026-12-10T09:00:00Z' },
      { id: 'c5', no: 8, hub_id: 'h1', employee_id: 'e5', employee_code: '5010', employee_name: 'সালমা স্টাফ', kind: 'transport', expense_name: 'বাস ভাড়া', category: 'conveyance', amount: 120, bill_date: '2026-12-09', bill_no: null, attachment_path: null, remarks: null, reference_name: null, created_at: '2026-12-09T05:00:00Z', status: 'added', review_note: null, reviewed_at: '2026-12-09T09:00:00Z' },
    ],
    sessions: [
      { id: 's1', no: 1, hub_id: 'h1', hub_name: 'DEMO Hub', zone_id: 'z1', zone_name: 'DEMO Zone', account_date: today, status: 'open', started_by_name: 'DEMO Manager', started_at: at(1), submitted_by_name: null, submitted_at: null, verified_by_name: null, verified_at: null, riders: 2, delivery: 35, pickup: 3, amount: 6950, due: 0, mobile_banking: 0, merchant_cash: 0, expense: 0 },
      { id: 's2', no: 2, hub_id: 'h2', hub_name: 'DEMO Hub 2', zone_id: 'z1', zone_name: 'DEMO Zone', account_date: today, status: 'submitted', started_by_name: 'Hub2 Manager', started_at: at(1), submitted_by_name: 'Hub2 Manager', submitted_at: at(6), verified_by_name: null, verified_at: null, riders: 5, delivery: 80, pickup: 9, amount: 15400, due: 0, mobile_banking: 0, merchant_cash: 0, expense: 610 },
    ],
    // over-limit expenses written into a hub khata, waiting for someone with da.sheet.approve in the zone
    limits: [
      { id: 'x1', session_id: 's2', date: today, hub_id: 'h2', hub: 'DEMO Hub 2', name: 'জেনারেটর তেল', category: 'fuel', amount: 1800, by: 'u2', by_name: 'Hub2 Manager', by_code: '6001', employee: null, limit: 500, reference: null, remarks: 'বিদ্যুৎ ছিল না', bill: 'F-12', attachment_path: null, claim_file: 'claims/e8/fuel.jpg', voucher: null, breakdown: null, created_at: at(5), mine: false, state: 'pending' },
      { id: 'x2', session_id: 's1', date: today, hub_id: 'h1', hub: 'DEMO Hub', name: 'ভ্যান ভাড়া', category: 'conveyance', amount: 900, by: 'z9', by_name: 'DEMO Zonal', by_code: '9001', employee: null, limit: 500, reference: null, remarks: null, bill: null, attachment_path: null, claim_file: null, voucher: null, breakdown: null, created_at: at(6), mine: true, state: 'pending' },
    ],
    calls: [],
  }
}

async function open(browser, viewport, role, db, path) {
  const R = ROLES[role]
  const ctx = await browser.newContext({ viewport, serviceWorkers: 'block', locale: 'bn-BD', timezoneId: 'Asia/Dhaka', hasTouch: viewport.width < 600, isMobile: viewport.width < 600 })
  await ctx.addInitScript(({ k, v, wk }) => { localStorage.setItem(k, v); localStorage.setItem(wk, 'h1') }, { k: KEY, v: JSON.stringify(R.session), wk: 'xzm_work_hub:' + R.user.id })
  await ctx.route(/fonts\.(googleapis|gstatic)|cdn\.jsdelivr\.net|openstreetmap/, r => r.abort())
  await ctx.route(/xzmapc\.supabase\.co/, async r => {
    const req = r.request(), u = req.url(), url = new URL(u), q = url.searchParams, method = req.method()
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' }
    const j = (d, h = {}) => r.fulfill({ status: 200, contentType: 'application/json', headers: { ...cors, 'content-range': '0-0/0', ...h }, body: JSON.stringify(d) })
    if (method === 'OPTIONS') return r.fulfill({ status: 200, headers: cors })
    const body = () => { try { return req.postDataJSON() } catch { return null } }
    const rpc = url.pathname.startsWith('/rest/v1/rpc/') ? url.pathname.slice('/rest/v1/rpc/'.length) : null
    if (rpc && !['my_permissions', 'my_menu', 'my_employee_id'].includes(rpc)) db.calls.push([rpc, body()])
    if (u.includes('/auth/v1/user')) return j(R.user)
    if (rpc === 'my_permissions') return j(R.perms.map(p => ({ permission_code: p, scope_type: 'hub', zone_id: 'z1', hub_id: 'h1', is_super: false })))
    if (rpc === 'my_menu') return j(null)
    if (rpc === 'my_employee_id') return j(R.emp)
    if (rpc === 'da_my_hubs') return j(R.hubs)
    if (rpc === 'da_settings') return j({ 'da.expense_categories': CATS })
    if (rpc === 'da_my_claims') return j(db.claims.filter(c => c.employee_id === R.emp).sort((a, b) => b.created_at.localeCompare(a.created_at)))
    if (rpc === 'da_claim_save') {
      const p = body()
      assert.equal(p.p_claim, null, 'a returned claim is put up as a new one, never overwritten')
      const id = 'n' + db.claims.length
      db.claims.push({ id, no: 50 + db.claims.length, hub_id: 'h1', employee_id: R.emp, employee_code: '5010', employee_name: 'সালমা স্টাফ', kind: p.p_kind, expense_name: p.p_expense_name, category: p.p_category, amount: p.p_amount, bill_date: p.p_bill_date, bill_no: null, attachment_path: p.p_attachment_path, remarks: p.p_remarks, reference_name: null, created_at: new Date().toISOString(), status: 'submitted', review_note: null, reviewed_at: null })
      return j(id)
    }
    if (rpc === 'da_claim_add') {
      const { p_claim, p_session } = body(); const c = db.claims.find(x => x.id === p_claim)
      assert.ok(c && c.status === 'submitted', 'only a waiting claim is taken in')
      assert.equal(db.sessions.find(s => s.id === p_session)?.hub_id ?? (p_session === 'snew' ? 'h2' : null), c.hub_id, 'into the khata of its own hub')
      c.status = 'added'; c.reviewed_at = new Date().toISOString(); return j('x' + p_claim)
    }
    if (rpc === 'da_claim_reject') {
      const { p_claim, p_note } = body(); const c = db.claims.find(x => x.id === p_claim)
      assert.ok(p_note && p_note.trim()); c.status = 'rejected'; c.review_note = p_note; c.reviewed_at = new Date().toISOString(); return j(null)
    }
    if (rpc === 'da_rider_accept') {
      const { p_line, p_accept, p_note } = body(); const l = db.riders.find(x => x.id === p_line)
      assert.ok(l && l.state === 'wait')
      if (!p_accept) assert.ok(p_note && p_note.trim(), 'a return carries its reason')
      l.state = p_accept ? 'acc' : 'back'; l[p_accept ? 'accepted_at' : 'removed_at'] = new Date().toISOString(); return j(null)
    }
    if (rpc === 'da_pending_approvals') {
      assert.ok(R.perms.includes('da.sheet.approve'), 'only an approver asks for over-limit expenses')
      return j(db.limits.filter(x => x.state === 'pending'))
    }
    if (rpc === 'da_expense_approve') {
      const { p_expense, p_approve, p_note } = body(); const x = db.limits.find(e => e.id === p_expense)
      assert.ok(x && x.state === 'pending' && !x.mine, 'never your own over-limit expense')
      if (!p_approve) assert.ok(p_note && p_note.trim(), 'a return carries its reason')
      x.state = p_approve ? 'approved' : 'rejected'; return j(null)
    }
    if (rpc === 'da_start_session') return j('snew')
    if (rpc === 'da_list_sessions') {
      const p = body(); return j(db.sessions.filter(s => (!p.p_status || s.status === p.p_status) && (!p.p_hub || s.hub_id === p.p_hub)))
    }
    if (url.pathname === '/rest/v1/da_rider_lines') {
      if (q.get('or')) return j(db.riders.filter(l => l.state !== 'wait').map(l => ({ amount: l.amount, accepted_at: l.accepted_at ?? null, removed_at: l.removed_at ?? null })))
      assert.equal(q.get('created_by'), 'eq.' + R.user.id, 'only the lines sent into my own khata')
      return j(R.hubs.some(h => h.can_submit) ? db.riders.filter(l => l.state === 'wait') : [])
    }
    if (url.pathname === '/rest/v1/da_expense_claims') {
      const st = q.get('status'), hubs = new Set(R.hubs.map(h => h.hub_id))
      const mine = db.claims.filter(c => hubs.has(c.hub_id))     // RLS: only the person's hubs
      if (st === 'eq.submitted') return j(mine.filter(c => c.status === 'submitted'))
      return j(mine.filter(c => ['added', 'rejected'].includes(c.status)).map(c => ({ status: c.status, amount: c.amount, reviewed_at: c.reviewed_at })))
    }
    if (url.pathname === '/rest/v1/da_sessions') {
      const hub = (q.get('hub_id') ?? '').replace('eq.', ''); const s = db.sessions.find(x => x.hub_id === hub && x.account_date === today && x.status === 'open')
      return j(s ? { id: s.id } : null)
    }
    if (url.pathname.startsWith('/storage/v1/object/sign/')) return j({ signedURL: '/object/sign/da-evidence/x.png?token=t' })
    if (url.pathname.startsWith('/storage/v1/object/')) return r.fulfill({ status: 200, contentType: 'image/png', headers: cors, body: PNG })
    if (u.includes('/rest/v1/notifications')) return j([], { 'content-range': '*/0' })
    if (rpc) return j(null)
    return j([])
  })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.goto(BASE + path)
  try { await page.locator('.apc').waitFor({ timeout: 15000 }) } catch (e) {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/debug-${role}.png` })
    throw new Error(`${e.message}\nURL ${page.url()}\nerrors ${errors.join(' | ')}`)
  }
  return { ctx, page, errors }
}
// a tiny green PNG as the "memo photo"
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

const shot = async (page, name, full = false) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: full }) }
const noSideways = async (page, width) => {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(wide <= 1, `no sideways scroll at ${width}px (over by ${wide})`)
}

if (!process.env.SKIP_BUILD) await run(['vite', 'build', '--outDir', 'node_modules/.apc-dist'])
const srv = spawn('npx', ['vite', 'preview', '--outDir', 'node_modules/.apc-dist', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { env, stdio: 'ignore' })
for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break } catch { /* starting */ } await new Promise(r => setTimeout(r, 500)) }
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
let passed = 0
const ok = (name) => { passed++; console.log(`ok   ${name}`) }
try {
  // ---------------- Hub Manager ----------------
  {
    const db = freshDb()
    const { ctx, page, errors } = await open(browser, { width: 390, height: 844 }, 'manager', db, '/app/approvals')
    const list = page.locator('.apc-list > li')
    await list.first().waitFor()
    assert.equal(await list.count(), 4, 'two rider lines + two staff bills of DEMO Hub (DEMO Hub 2 is not his)')
    const kpi = await page.locator('.apc-kpis').innerText()
    assert.match(kpi, /অপেক্ষায়/); assert.match(kpi, /৪/); assert.match(kpi, /৭,১৮০/)  // 4200+2750+80+150
    await shot(page, '01-manager-home')
    // proof + details on the same screen
    const bill = list.filter({ hasText: 'সালমা স্টাফ' })
    await bill.getByRole('button', { name: /প্রমাণ দেখুন/ }).click()
    await bill.locator('img.apc-img').waitFor()
    await bill.getByRole('button', { name: /বিস্তারিত/ }).click()
    assert.match(await bill.locator('.apc-detail').innerText(), /যাতায়াত/)
    await shot(page, '02-manager-proof-details')
    // approve one bill → goes into today's khata s1 of its hub
    await bill.getByRole('button', { name: 'অনুমোদন', exact: true }).click()
    await page.locator('.apc-done').waitFor()
    assert.deepEqual(db.calls.filter(c => c[0] === 'da_claim_add').map(c => c[1]), [{ p_claim: 'c1', p_session: 's1', p_note: null }])
    await list.filter({ hasText: 'সালমা স্টাফ' }).waitFor({ state: 'detached' })
    // return one rider line with a reason
    const r2 = list.filter({ hasText: 'করিম রাইডার' })
    await r2.getByRole('button', { name: 'ফেরত', exact: true }).click()
    const send = r2.getByRole('button', { name: 'ফেরত দিন' })
    assert.equal(await send.isDisabled(), true, 'no return without a reason')
    await r2.locator('input').last().fill('টাকার হিসাব মেলেনি')
    await shot(page, '03-manager-return-reason')
    await send.click()
    await list.filter({ hasText: 'করিম রাইডার' }).waitFor({ state: 'detached' })
    assert.equal(db.riders.find(x => x.id === 'r2').state, 'back')
    // select the remaining two → see the total → confirm
    await page.locator('.apc-selall input').check()
    const bar = page.locator('.apc-bar')
    assert.match(await bar.innerText(), /২টি/); assert.match(await bar.innerText(), /৪,৩৫০/)   // 4200 + 150
    await bar.getByRole('button', { name: 'অনুমোদন', exact: true }).click()
    assert.match(await bar.innerText(), /অনুমোদনের আগে যাচাই করুন/)
    assert.match(await bar.innerText(), /রহিম রাইডার/); assert.match(await bar.innerText(), /জামাল স্টাফ/)
    await shot(page, '04-manager-bulk-confirm')
    const heights = await page.locator('.apc-big').evaluateAll(bs => bs.map(b => b.getBoundingClientRect().height))
    assert.ok(heights.every(h => h >= 48), `big buttons ≥ 48px (${heights})`)
    await bar.getByRole('button', { name: /হ্যাঁ, অনুমোদন/ }).click()
    await page.locator('.apc-clear').waitFor()
    assert.equal(db.riders.find(x => x.id === 'r1').state, 'acc'); assert.equal(db.claims.find(x => x.id === 'c2').status, 'added')
    const kpi2 = await page.locator('.apc-kpis').innerText()
    assert.match(kpi2, /আজ অনুমোদিত\s*\S*\s*৳৪,৪৩০/, 'approved today: 80 + 4200 + 150')
    assert.match(kpi2, /৳২,৭৫০/, 'returned today: 2750')
    await shot(page, '05-manager-all-clear')
    await noSideways(page, 390)
    assert.deepEqual(errors, [])
    await ctx.close()
    ok('Hub Manager: one list from every khata, proof, details, approve, return with reason, select-many with total')
  }

  // ---------------- Zonal Manager ----------------
  {
    const db = freshDb()
    const { ctx, page, errors } = await open(browser, { width: 390, height: 844 }, 'zonal', db, '/app/approvals')
    await page.locator('.apc-list > li').first().waitFor()
    const hubs = page.locator('.apc-hubs button')
    assert.equal(await hubs.count(), 3, 'All + two hubs')
    assert.match(await page.locator('.apc-hubs button.is-current').innerText(), /DEMO Hub/, 'current hub marked')
    const bg = await page.locator('.apc-hubs button.is-current').evaluate(e => getComputedStyle(e).backgroundColor)
    assert.equal(bg, 'rgb(254, 240, 138)', 'yellow marker')
    assert.match(await page.locator('.apc-sheets').innerText(), /DEMO Hub 2/, 'manager sheet to verify')
    // over-limit expenses come into the same list
    const lim = page.locator('.apc-list > li[data-kind=limit]')
    assert.equal(await lim.count(), 2, 'both over-limit expenses listed')
    const own = lim.filter({ hasText: 'ভ্যান ভাড়া' })
    assert.equal(await own.getByRole('button', { name: 'অনুমোদন', exact: true }).count(), 0, 'no decision on your own over-limit expense')
    assert.equal(await own.locator('input[type=checkbox]').count(), 0, 'and it cannot be picked')
    assert.match(await own.innerText(), /আপনার নিজের লেখা/)
    await shot(page, '06-zonal-hubwise')
    const fuel = lim.filter({ hasText: 'জেনারেটর তেল' })
    assert.match(await fuel.innerText(), /১,৮০০/)
    await fuel.getByRole('button', { name: 'ফেরত', exact: true }).click()
    await fuel.locator('input').last().fill('মেমো লাগবে')
    await shot(page, '06b-zonal-over-limit-return')
    await fuel.getByRole('button', { name: 'ফেরত দিন' }).click()
    await lim.filter({ hasText: 'জেনারেটর তেল' }).waitFor({ state: 'detached' })
    assert.deepEqual(db.calls.filter(c => c[0] === 'da_expense_approve').map(c => c[1]), [{ p_expense: 'x1', p_approve: false, p_note: 'মেমো লাগবে' }])
    await hubs.filter({ hasText: 'DEMO Hub 2' }).click()
    assert.equal(await page.locator('.apc-list > li').count(), 1)
    await page.locator('.apc-list > li').first().getByRole('button', { name: 'অনুমোদন', exact: true }).click()
    await page.locator('.apc-list > li').first().waitFor({ state: 'detached' })
    assert.deepEqual(db.calls.filter(c => c[0] === 'da_start_session').map(c => c[1].p_hub), ['h2'], 'DEMO Hub 2 had no open khata today: opened first')
    await page.goto(BASE + '/app/approvals?tab=report')
    await page.locator('.apc-sec').first().waitFor()
    const rep = await page.locator('.apc').innerText()
    assert.match(rep, /হাবভিত্তিক/); assert.match(rep, /দৈনিক/); assert.match(rep, /২২,৩৫০/)   // 6950 + 15400
    await shot(page, '07-zonal-report', true)
    await noSideways(page, 390)
    assert.deepEqual(errors, [])
    await ctx.close()
    ok('Zonal Manager: hub-wise waiting, yellow current hub, sheets to verify, opens the hub khata, daily/monthly/hub report')
  }

  // ---------------- Rider / Staff ----------------
  for (const width of [320, 360, 390, 430]) {
    const db = freshDb()
    const { ctx, page, errors } = await open(browser, { width, height: 844 }, 'staff', db, '/app/approvals')
    await page.locator('.apc-buckets').waitFor()
    assert.equal(await page.locator('.apc-tabs').count(), 0, 'no manager tabs for staff')
    const b = await page.locator('.apc-buckets').innerText()
    assert.match(b, /অপেক্ষায়/); assert.match(b, /অনুমোদিত/); assert.match(b, /ফেরত/)
    // one waiting (the memo bill), one approved, one returned: open the returned list and read why
    await page.locator('.apc-mine li').first().waitFor()
    assert.match(await page.locator('.apc-buckets button.on').innerText(), /১\s*অপেক্ষায়/)
    await page.locator('.apc-buckets button').filter({ hasText: 'ফেরত' }).click()
    await page.locator('.apc-why').waitFor()
    assert.match(await page.locator('.apc-why').innerText(), /মেমোর ছবি পরিষ্কার না/)
    if (width === 390) await shot(page, '08-staff-returned')
    await page.getByRole('button', { name: 'ঠিক করে আবার জমা দিন' }).click()
    const form = page.locator('.apc-form')
    assert.equal(await form.locator('select').inputValue(), 'stationery'); assert.equal(await form.locator('input[type=number]').inputValue(), '60')
    if (width === 390) await shot(page, '09-staff-resubmit-form')
    await form.getByRole('button', { name: 'জমা দিন' }).click()
    await page.locator('.apc-done').waitFor()
    const saved = db.calls.filter(c => c[0] === 'da_claim_save').map(c => c[1])
    assert.equal(saved.length, 1); assert.equal(saved[0].p_attachment_path, 'claims/e5/old.jpg', 'the earlier photo goes with it'); assert.equal(saved[0].p_amount, 60)
    await page.locator('.apc-buckets button.on').filter({ hasText: /২\s*অপেক্ষায়/ }).waitFor({ timeout: 5000 })
    await page.locator('.apc-buckets button').filter({ hasText: 'ফেরত' }).click()
    assert.match(await page.locator('.apc-mine').innerText(), /আবার জমা দেওয়া হয়েছে/, 'cannot be put up twice')
    assert.equal(await page.getByRole('button', { name: 'ঠিক করে আবার জমা দিন' }).count(), 0)
    // a new expense: big button, category first
    await page.locator('.apc-tile').filter({ hasText: 'খরচ জমা' }).click()
    const submit = page.locator('.apc-form').getByRole('button', { name: 'জমা দিন' })
    assert.equal(await submit.isDisabled(), true, 'category and amount needed')
    await page.locator('.apc-form select').selectOption('conveyance')
    await page.locator('.apc-form input[type=number]').fill('45')
    if (width === 390) await shot(page, '10-staff-new-expense')
    await submit.click()
    await page.locator('.apc-done').waitFor()
    const last = db.calls.filter(c => c[0] === 'da_claim_save').at(-1)[1]
    assert.equal(last.p_kind, 'transport'); assert.equal(last.p_expense_name, 'যাতায়াত ভাড়া'); assert.equal(last.p_amount, 45)
    await page.locator('.apc-buckets button.on').filter({ hasText: /৩\s*অপেক্ষায়/ }).waitFor({ timeout: 5000 })   // memo bill + resubmitted + new
    if (width === 390) await shot(page, '11-staff-pending')
    await noSideways(page, width)
    const small = await page.locator('.apc-tile, .apc-buckets button, .apc-big').evaluateAll(bs => bs.filter(b => b.getBoundingClientRect().height < 48).length)
    assert.equal(small, 0, 'touch targets ≥ 48px')
    assert.deepEqual(errors, [])
    await ctx.close()
    ok(`Staff: submit, Pending/Approved/Returned, reason, resubmit once (${width}px)`)
  }
  console.log(`\n${passed} passed`)
} finally {
  await browser.close()
  srv.kill()
}
