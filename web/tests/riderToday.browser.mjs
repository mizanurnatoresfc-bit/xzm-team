// RD-UI-SMART-01 — rider "today" block on the staff panel, in a real browser with the database answers faked.
// Checks: rider sees it (cards from real fields only), a non-rider does not (panel unchanged), pages outside the
// role's menu are not offered, loading error → retry works, no sideways scroll at 320–430 px, big touch targets.
// Run:  npm run test:rider      (builds node_modules/.rider-dist against a made-up Supabase address; SHOTS=dir for screenshots)
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)('playwright')

const PORT = 4187, BASE = `http://127.0.0.1:${PORT}`, KEY = 'sb-xzmrider-auth-token'
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u5', role: 'authenticated', exp: 4102444800, email: '5@xzm.com' })}.sig`
const user = { id: 'u5', email: '5@xzm.com', user_metadata: { full_name: 'DEMO Rider' }, app_metadata: {}, aud: 'authenticated', role: 'authenticated' }
const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user }
const manager = { ...user, id: 'm1', email: '3@xzm.com', user_metadata: { full_name: 'DEMO Manager' } }
const managerSession = { ...session, user: manager, access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: manager.id, role: 'authenticated', exp: 4102444800, email: manager.email })}.sig` }
const env = { ...process.env, VITE_SUPABASE_URL: 'https://xzmrider.supabase.co', VITE_SUPABASE_ANON_KEY: 'demo' }
const run = (args) => new Promise((ok, no) => spawn('npx', args, { env, stdio: 'inherit' }).on('exit', c => c ? no(new Error(args.join(' '))) : ok()))

const RIDER_MENU = ['/app', '/app/staff', '/app/attendance', '/app/hub-registers/pickup-return', '/app/accounts/mine', '/app/notifications']   // no /app/issues
const entry = { id: 'en1', work_date: '2026-12-01', status: 'returned', revision: 2, note: null, return_reason: 'পিকআপ সংখ্যা মেলেনি', written_by: 'rider',
  corrected_by_manager: false, submitted_at: '2026-12-01T05:00:00Z', updated_at: '2026-12-01T06:00:00Z', pickup_parcels: 4, pickup_merchants: 2, return_parcels: 1, return_merchants: 1 }

/** One scenario = one browser context with its own fake database. */
async function open(browser, viewport, { rider = true, failFirst = false, inbox = false, db = { sent: [], next: 1 } } = {}) {
  const ctx = await browser.newContext({ viewport, serviceWorkers: 'block', locale: 'bn-BD', timezoneId: 'Asia/Dhaka' })
  await ctx.addInitScript(({ k, v }) => localStorage.setItem(k, v), { k: KEY, v: JSON.stringify(inbox ? managerSession : session) })
  await ctx.route(/fonts\.(googleapis|gstatic)|cdn\.jsdelivr\.net|openstreetmap/, r => r.abort())
  let fails = failFirst ? 1 : 0
  await ctx.route(/xzmrider\.supabase\.co/, async r => {
    const u = r.request().url(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' }
    const j = (d, h = {}) => r.fulfill({ status: 200, contentType: 'application/json', headers: { ...cors, 'content-range': '0-0/0', ...h }, body: JSON.stringify(d) })
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: cors })
    if (u.includes('/auth/v1/user')) return j(inbox ? manager : user)
    if (u.includes('rpc/my_permissions')) return j([{ permission_code: inbox ? 'da.sheet.create' : 'hr.attendance.self', scope_type: 'hub', zone_id: null, hub_id: 'h1', is_super: false }])
    if (u.includes('rpc/my_menu')) return j(inbox ? ['/app', '/app/accounts/khata'] : RIDER_MENU)
    if (u.includes('rpc/my_employee_id')) return j('e5')
    if (u.includes('/rest/v1/employees')) return j([{ id: 'e5', employee_code: '5005', full_name: 'DEMO Rider', mobile: null, hub_id: 'h1', zone_id: 'z1', position_id: 'p1', status: 'active' }])
    const managerLine = (line, seq) => ({ id: line.id, session_id: 's1', created_by: 'm1', rider_name: 'DEMO Rider', employee_code: '5005',
      employee_id: 'e5', source: 'rider', pickup_qty: line.pickup, delivery_qty: line.delivery, amount: line.amount, seq,
      paid_amount: 0, due: line.amount, due_input: 0, mobile_banking: 0, office_deposit: line.office_deposit, created_at: line.at })
    if (inbox && u.includes('rpc/da_my_hubs')) return j([{ hub_id: 'h1', name: 'DEMO Hub', can_submit: true }])
    if (inbox && u.includes('rpc/da_list_sessions')) return j([{ id: 's1' }])
    if (inbox && u.endsWith('/rpc/da_settings')) return j({ 'da.rider_fields': ['pickup_qty', 'delivery_qty', 'amount'] })
    if (inbox && u.endsWith('/rpc/da_sheet')) return j({ hub: { id: 'h1', name: 'DEMO Hub' }, session: { id: 's1', status: 'draft' }, can_edit: true,
      collectors: [], riders: db.sent.filter(l => l.status === 'accepted').map(managerLine), expenses: [], merchant_payments: [] })
    if (inbox && u.includes('/rest/v1/da_rider_lines')) {
      const q = new URL(u).searchParams
      assert.equal(q.get('session_id'), 'eq.s1')
      assert.equal(q.get('created_by'), 'eq.m1')
      assert.equal(q.get('accepted_at'), 'is.null')
      assert.equal(q.get('removed_at'), 'is.null')
      return j(db.sent.filter(l => l.status === 'pending').map(managerLine))
    }
    if (u.includes('rpc/da_rider_submit')) {
      const p = r.request().postDataJSON()
      assert.equal(inbox, false)
      assert.equal(p.p_manager, 'm1')
      const id = 'sline' + db.next++
      db.sent.push({ id, status: 'pending', at: '2026-12-01T07:00:00Z', pickup: p.p_pickup, delivery: p.p_delivery, amount: p.p_amount,
        office_deposit: p.p_office, can_change: true, source: 'rider' })
      return j(id)
    }
    if (u.includes('rpc/da_rider_withdraw')) {
      const { p_line } = r.request().postDataJSON()
      assert.equal(inbox, false)
      assert.ok(db.sent.some(l => l.id === p_line && l.status === 'pending'))
      db.sent = db.sent.filter(l => l.id !== p_line)
      return j(null)
    }
    if (inbox && u.endsWith('/rpc/da_rider_accept')) {
      const { p_line, p_accept } = r.request().postDataJSON()
      const line = db.sent.find(l => l.id === p_line && l.status === 'pending')
      assert.ok(line && p_accept === true)
      line.status = 'accepted'; line.can_change = false
      return j(null)
    }
    if (u.includes('rpc/da_rider_open_managers')) {
      if (fails > 0 || db.failRiderOpen) { if (fails > 0) fails--; return r.fulfill({ status: 500, contentType: 'application/json', headers: cors, body: '{"message":"boom"}' }) }
      return j({ session_id: 's1', date: '2026-12-01', hub: 'DEMO Hub', is_rider: rider && !inbox, my_times: db.sent.length, max_times: 3, managers: [{ user_id: 'm1', name: 'DEMO Manager', code: '3003', closed: false }], mine: db.sent })
    }
    if (u.includes('rpc/hk4_my')) return j({ assigned: true, date: '2026-12-01', today: '2026-12-01', hub: { id: 'h1', name: 'DEMO Hub' }, on_leave: false, entry, can_write: true, why: 'ok' })
    if (u.includes('/rest/v1/notifications')) return j([], { 'content-range': '*/3' })
    if (u.includes('/rest/v1/rider_routes')) return j([{ hub_routes: { name: 'শহর পূর্ব', areas: ['কানাইখালী'] } }])
    if (u.includes('rpc/my_duties')) return j([{ id: 'd1', title: 'সকালে পার্সেল গোনা', details: null, frequency: 'daily', source: 'post' }])
    if (u.includes('rpc/da_my_claims')) return j([{ id: 'c1', status: 'submitted', expense_name: 'তেল', amount: 200, bill_date: '2026-12-01', review_note: null }])
    if (u.includes('/rpc/')) return j(null)
    return j([])
  })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.goto(BASE + (inbox ? '/app/accounts/khata' : '/app/staff'))
  await page.locator(inbox ? '.nv-hero' : '.sp-hero').waitFor({ timeout: 15000 })
  return { ctx, page, errors }
}

if (!process.env.SKIP_BUILD) await run(['vite', 'build', '--outDir', 'node_modules/.rider-dist'])
const srv = spawn('npx', ['vite', 'preview', '--outDir', 'node_modules/.rider-dist', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { env, stdio: 'ignore' })
for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break } catch { /* starting */ } await new Promise(r => setTimeout(r, 500)) }
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
let passed = 0
const ok = (name) => { passed++; console.log(`ok   ${name}`) }
try {
  for (const width of [320, 360, 390, 430]) {
    const { ctx, page, errors } = await open(browser, { width, height: 860 })
    const rt = page.locator('section.rt')
    await rt.locator('.rt-sum').waitFor({ timeout: 10000 })
    const text = await rt.innerText()
    assert.match(text, /পিকআপ ও মার্চেন্ট রিটার্ন/); assert.match(text, /সংশোধনের অনুরোধ/); assert.match(text, /পিকআপ সংখ্যা মেলেনি/)
    assert.match(text, /অপেক্ষমাণ বিল/); assert.match(text, /নোটিফিকেশন/); assert.match(text, /শহর পূর্ব/); assert.match(text, /দায়িত্ব/)
    assert.doesNotMatch(text, /চলমান ইস্যু/, '/app/issues is not in the rider menu, so no issue card')
    assert.ok(await rt.locator('[role=progressbar]').count() === 1, 'progress bar')
    await rt.locator('details summary').click()
    assert.match(await rt.innerText(), /কানাইখালী/)
    await rt.locator('details summary').click()
    await rt.locator('button.rt-card').filter({ hasText: 'হিসাব পাঠান' }).click()
    assert.ok(await page.locator('.rsend').isVisible())
    // every card goes somewhere the rider may open
    for (const href of await rt.locator('a.rt-card').evaluateAll(as => as.map(a => a.getAttribute('href')))) {
      assert.ok(RIDER_MENU.includes(href.split(/[?#]/)[0]), `card link ${href} is in the menu`)
    }
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.ok(wide <= 1, `no sideways scroll at ${width}px (over by ${wide})`)
    const small = await rt.locator('.rt-card').evaluateAll(cs => cs.filter(c => c.getBoundingClientRect().height < 44).length)
    assert.equal(small, 0, 'cards are at least 44px tall')
    assert.deepEqual(errors, [])
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/rider-${width}.png`, fullPage: false })
    await ctx.close()
    ok(`rider sees today block, real cards only, fits ${width}px`)
  }

  for (const width of [390, 1280]) {
    const { ctx, page, errors } = await open(browser, { width, height: 860 })
    const progress = page.locator('section.rt [role=progressbar]')
    await progress.waitFor()
    const initial = Number(await progress.getAttribute('aria-valuenow'))
    const send = page.locator('.rsend')
    await send.locator('input').first().fill('২')
    await send.getByRole('button', { name: /পাঠান/ }).click()
    await page.waitForFunction(before => Number(document.querySelector('section.rt [role=progressbar]')?.getAttribute('aria-valuenow')) > before, initial)
    assert.doesNotMatch(await page.locator('section.rt').innerText(), /হিসাব পাঠানো/)
    if (process.env.SHOTS) await page.locator('section.rt').screenshot({ path: `${process.env.SHOTS}/rider-count-sent-${width}.png` })
    let nativeDialog = false
    page.on('dialog', dialog => { nativeDialog = true; void dialog.dismiss() })
    const withdraw = send.getByRole('button', { name: 'তুলে নিন' })
    const confirm = page.getByRole('dialog', { name: 'এই হিসাবটি তুলে নেবেন?' })
    const afterSend = await progress.getAttribute('aria-valuenow')
    await withdraw.click()
    if (process.env.SHOTS) await confirm.screenshot({ path: `${process.env.SHOTS}/rider-withdraw-confirm-${width}.png` })
    await confirm.getByRole('button', { name: 'বাতিল', exact: true }).click()
    await confirm.waitFor({ state: 'hidden' })
    assert.equal(await progress.getAttribute('aria-valuenow'), afterSend, 'Cancel keeps progress')
    assert.ok(await withdraw.isVisible(), 'Cancel keeps the pending line')
    await withdraw.click()
    await confirm.getByRole('button', { name: 'হিসাব তুলে নিন', exact: true }).click()
    assert.equal(nativeDialog, false, 'uses the in-app dialog')
    await page.waitForFunction(before => Number(document.querySelector('section.rt [role=progressbar]')?.getAttribute('aria-valuenow')) === before, initial)
    assert.match(await page.locator('section.rt').innerText(), /হিসাব পাঠানো/)
    assert.deepEqual(errors, [])
    await ctx.close()
    ok(`rider progress and pending count update after send and withdraw without reload (${width}px)`)
  }

  for (const width of [390, 1280]) {
    const viewport = { width, height: 860 }, db = { sent: [], next: 1 }
    const rider = await open(browser, viewport, { db })
    const send = rider.page.locator('.rsend')
    const row = (page, list, amount) => page.locator(list + ' > li').filter({ hasText: amount })
    for (const [value, shown] of [['201', '৳২০১'], ['302', '৳৩০২']]) {
      await send.getByLabel('ডেলিভারি').fill('1')
      await send.getByLabel('টাকা', { exact: true }).fill(value)
      await send.getByRole('button', { name: /পাঠান → DEMO Manager/ }).click()
      await row(rider.page, '.rs-list', shown).waitFor()
    }
    const mgr = await open(browser, viewport, { db, inbox: true })
    await row(mgr.page, '.ri-list', '৳২০১').waitFor()
    await row(mgr.page, '.ri-list', '৳৩০২').waitFor()
    await row(rider.page, '.rs-list', '৳২০১').getByRole('button', { name: 'তুলে নিন' }).click()
    await rider.page.getByRole('dialog').getByRole('button', { name: 'হিসাব তুলে নিন' }).click()
    await row(rider.page, '.rs-list', '৳২০১').waitFor({ state: 'detached' })
    // Reopen the manager's sheet as a worker would; this is not a claim of live push.
    await mgr.page.reload()
    const remaining = row(mgr.page, '.ri-list', '৳৩০২')
    await remaining.waitFor()
    assert.equal(await row(mgr.page, '.ri-list', '৳২০১').count(), 0, 'withdrawn line is absent')
    if (process.env.SHOTS) await mgr.page.locator('.rinbox').screenshot({ path: `${process.env.SHOTS}/manager-rider-inbox-${width}.png` })
    await remaining.getByRole('button', { name: 'গ্রহণ', exact: true }).click()
    await remaining.waitFor({ state: 'detached' })
    await mgr.page.locator('.nv-hero .big').filter({ hasText: '৩০২' }).waitFor()
    await rider.page.reload()
    const accepted = row(rider.page, '.rs-list', '৳৩০২')
    await accepted.getByText('গৃহীত', { exact: true }).waitFor()
    assert.equal(await accepted.getByRole('button', { name: 'তুলে নিন' }).count(), 0, 'accepted line cannot be taken back')
    assert.deepEqual([...rider.errors, ...mgr.errors], [])
    await rider.ctx.close(); await mgr.ctx.close()
    ok(`two separate roles: send twice, withdraw one, accept remaining (${width}px, fake backend)`)
  }

  { const { ctx, page } = await open(browser, { width: 390, height: 860 }, { rider: false })
    await page.waitForLoadState('networkidle')
    assert.equal(await page.locator('section.rt').count(), 0, 'non-rider: no rider block')
    assert.ok(await page.locator('.sp-hero').isVisible(), 'non-rider: staff panel still there')
    await ctx.close(); ok('non-rider staff panel unchanged') }

  { const { ctx, page } = await open(browser, { width: 390, height: 860 }, { failFirst: true })
    const retry = page.getByRole('button', { name: 'আবার চেষ্টা' })
    await retry.waitFor({ timeout: 10000 })
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/rider-error.png` })
    await retry.click()
    await page.locator('section.rt .rt-sum').waitFor({ timeout: 10000 })
    await ctx.close(); ok('load error shows retry, retry recovers') }
  // A refresh can fail after a good read. Do not show the old number as current.
  {
    const db = { sent: [], next: 1, failRiderOpen: false }
    const { ctx, page, errors } = await open(browser, { width: 390, height: 860 }, { db })
    try {
      const summary = page.locator('section.rt')
      const progress = summary.getByRole('progressbar')
      await progress.waitFor({ timeout: 10000 })
      const before = Number(await progress.getAttribute('aria-valuenow'))
      db.sent.push({ id: 'corrected', at: '2026-12-01T07:00:00Z', delivery: 1, pickup: 0, amount: 61,
        manager: 'DEMO Manager', status: 'pending', can_change: true, office_deposit: false, source: 'rider' })
      db.failRiderOpen = true
      const failedRead = page.waitForResponse(r => r.url().endsWith('/rpc/da_rider_open_managers') && r.status() === 500)
      await page.evaluate(() => window.dispatchEvent(new Event('rider:count-changed')))
      await failedRead
      const retry = summary.getByRole('button', { name: 'আবার চেষ্টা' })
      await retry.waitFor({ timeout: 2500 })
      assert.equal(await progress.count(), 0, 'the previous count is not shown as current on failure')
      assert.match(await summary.getByRole('alert').innerText(), /সারাংশ আপডেট হয়নি/)
      if (process.env.SHOTS) await summary.screenshot({ path: process.env.SHOTS + '/Rider-summary-retry.png' })
      db.failRiderOpen = false
      await retry.click()
      await page.waitForFunction(prev => Number(document.querySelector('section.rt [role=progressbar]')?.getAttribute('aria-valuenow')) > prev, before)
      assert.equal(await summary.getByRole('alert').count(), 0)
      assert.deepEqual(errors, [])
    } finally { await ctx.close() }
    ok('a failed Rider refresh hides stale progress, and retry reveals the latest progress')
  }

} finally { await browser.close(); srv.kill() }
console.log(`\n${passed} passed`)
