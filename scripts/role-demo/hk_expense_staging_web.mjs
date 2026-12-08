import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { ANON_KEY, ACCOUNTS, PASSWORD, STAGING_REF, PRODUCTION_REF, SUPABASE_URL, HUB_CODES, apiLogin, select, rpc, today } from '../release-tests/lib.mjs'

const web = new URL('../../web/', import.meta.url)
const dist = new URL('dist-expense-demo/', web)
const out = new URL('hk-expense-demo-out/', web)
const BASE = 'https://staging.xzmteam.com'
const LOCAL = 'http://127.0.0.1:4301'
const { chromium } = createRequire(web)('playwright')
const contexts = []
let browser, server
const shot = (page, name) => page.screenshot({ path: new URL(name + '.png', out).pathname, fullPage: true })
const run = [process.env.GITHUB_RUN_ID, process.env.GITHUB_RUN_ATTEMPT].filter(Boolean).join('.') || String(Date.now())
const purpose = 'DEMO · স্টেশনারি · ' + run
const bankPurpose = 'DEMO · ব্যাংক চার্জ · ' + run
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jPioAAAAASUVORK5CYII=', 'base64')

const BUCKET = 'hk-expense-vouchers'
const FOUR_ROLES = ['staff', 'rider', 'hub_manager', 'zonal_manager']
const day = today()
const check = (ok, what, got = '') => { console.log((ok ? 'ok   ' : 'FAIL ') + what + (ok || got === '' ? '' : '  [' + String(got).slice(0, 200) + ']')); assert(ok, what) }
const refused = (answer, what, code) => check(answer.status >= 400 && (!code || answer.code === code), what, answer.status + ' ' + JSON.stringify(answer.body))
const auth = s => ({ apikey: ANON_KEY, authorization: 'Bearer ' + s.token })
const storage = async (s, path, method = 'GET', body) => {
  const r = await fetch(SUPABASE_URL + '/storage/v1/object/' + path, { method, headers: {
    ...auth(s), ...(body instanceof Buffer ? { 'content-type': 'image/png' } : body ? { 'content-type': 'application/json' } : {}),
  }, body: body instanceof Buffer ? body : body && JSON.stringify(body) })
  return { ok: r.ok, status: r.status, body: await r.text() }
}
const upload = (s, path) => storage(s, BUCKET + '/' + path, 'POST', png)
const sign = (s, path) => storage(s, 'sign/' + BUCKET + '/' + path, 'POST', { expiresIn: 60 })
const download = (s, path) => storage(s, 'authenticated/' + BUCKET + '/' + path)
const book = async (s, hub, date = day) => {
  const answer = await rpc(s, 'hk_expense_book', { p_hub: hub, p_day: date })
  assert.equal(answer.status, 200, s.role + ' could not read the expense book: ' + JSON.stringify(answer.body))
  return answer.body
}
const approved = entries => entries.filter(e => e.status === 'approved').reduce((sum, e) => sum + Math.round(Number(e.amount) * 100), 0)
const dayTotal = (b, date = day) => Math.round(Number(b.days.find(d => d.work_date === date)?.approved_amount ?? 0) * 100)
const monthTotal = b => b.days.reduce((sum, d) => sum + Math.round(Number(d.approved_amount) * 100), 0)
const mine = async (s, hub, description) => {
  const found = (await book(s, hub)).entries.find(e => e.purpose === description)
  assert(found, s.role + ' does not see the entry ' + description)
  return found
}
// The total on the page, in paisa (the page prints Bengali digits).
const shown = async page => {
  const text = await page.locator('.expense-total strong').innerText()
  return Math.round(Number(text.replace(/[০-৯]/g, d => '০১২৩৪৫৬৭৮৯'.indexOf(d)).replace(/[^0-9.]/g, '')) * 100)
}
const showsTotal = async (page, expected, what) => {
  let got
  for (let attempt = 0; attempt < 40 && got !== expected; attempt += 1) { if (attempt) await sleep(250); got = await shown(page) }
  check(got === expected, what + ' (৳' + expected / 100 + ')', 'page shows ৳' + got / 100)
}

async function prepare() {
  assert(PASSWORD, 'DEMO password missing')
  assert(SUPABASE_URL.includes(STAGING_REF) && !SUPABASE_URL.includes(PRODUCTION_REF))
  await new Promise((resolve, reject) => {
    const build = spawn('npm', ['run', 'build', '--', '--outDir', 'dist-expense-demo'], {
      cwd: web, stdio: 'inherit', env: { ...process.env, VITE_SUPABASE_URL: SUPABASE_URL, VITE_SUPABASE_ANON_KEY: ANON_KEY },
    })
    build.on('error', reject)
    build.on('exit', code => code === 0 ? resolve() : reject(new Error('Staging build failed')))
  })
  const js = readdirSync(new URL('assets/', dist)).filter(f => f.endsWith('.js')).map(f => readFileSync(new URL('assets/' + f, dist), 'utf8')).join('')
  assert(js.includes(STAGING_REF) && !js.includes(PRODUCTION_REF), 'Expected a staging-only build')
  // Launch Vite directly so killing this child also stops the preview listener.
  const vite = fileURLToPath(new URL('node_modules/vite/bin/vite.js', web))
  server = spawn(process.execPath, [vite, 'preview', '--outDir', 'dist-expense-demo', '--host', '127.0.0.1', '--port', '4301', '--strictPort'], { cwd: web })
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (await fetch(LOCAL).then(r => r.ok, () => false)) return
    await sleep(250)
  }
  throw new Error('Staging browser build did not start')
}

async function login(role, hub) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
    locale: 'bn-BD', timezoneId: 'Asia/Dhaka',
  })
  contexts.push(context)
  await context.route(u => u.origin === BASE, async route => {
    const url = new URL(route.request().url())
    const response = await fetch(LOCAL + url.pathname + url.search)
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
  })
  const page = await context.newPage()
  await page.goto(BASE + '/staff/login')
  await page.getByLabel(/এমপ্লয়ি আইডি, মোবাইল বা ইমেইল|Employee ID, mobile or email/).fill(ACCOUNTS[role])
  await page.getByLabel(/^পাসওয়ার্ড$|^Password$/).fill(PASSWORD)
  try {
    const grants = page.waitForResponse(response => response.ok()
      && new URL(response.url()).pathname === '/rest/v1/rpc/my_permissions', { timeout: 45000 })
    await Promise.all([
      grants,
      page.waitForURL(/\/app/, { timeout: 45000 }),
      page.getByRole('button', { name: /সাইন ইন|Sign in/ }).click(),
    ])
    await page.goto(BASE + '/app/hub-registers/expense?hub=' + hub)
    await page.getByRole('button', { name: 'দৈনিক খাতা' }).waitFor({ timeout: 30000 })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), role + ' horizontal overflow')
  } catch (error) {
    await shot(page, 'HK-Expense-DEMO-' + role + '-failure').catch(() => {})
    throw new Error(role + ' could not open the DEMO expense register at ' + new URL(page.url()).pathname, { cause: error })
  }
  return page
}

async function newExpense(page, code, description, amount, count, blockedShot) {
  await page.getByRole('button', { name: 'খরচ জমা দিন' }).click()
  await page.locator('.expense-form select').selectOption(code)
  await page.locator('input[name=amount]').fill(amount)
  await page.locator('textarea[name=purpose]').fill(description)
  await page.getByRole('button', { name: 'জমা দিন', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'অন্তত একটি ভাউচার' }).waitFor()
  if (blockedShot) await shot(page, blockedShot)
  await page.getByLabel('ভাউচার আপলোড').setInputFiles(Array.from({ length: count }, (_, i) => ({
    name: 'demo-voucher-' + (i + 1) + '.png', mimeType: 'image/png', buffer: png,
  })))
  await page.getByRole('button', { name: 'জমা দিন', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'ভাউচারসহ খরচ জমা হয়েছে' }).waitFor()
  return entry(page, description)
}

const entry = (page, description) => page.getByRole('article').filter({ hasText: description })

try {
  await prepare()
  mkdirSync(out, { recursive: true })
  const api = {}
  for (const role of ['super_admin', 'zonal', 'hub_mgr', 'staff', 'rider']) api[role] = await apiLogin(role)
  const zonal = api.zonal
  const hubs = await select(api.super_admin, 'hubs', 'select=id,code,zone_id&code=in.(' + Object.values(HUB_CODES).join(',') + ')')
  assert.equal(hubs.status, 200, 'DEMO Hub lookup failed')
  assert.equal(hubs.body.length, 3)
  const at = code => hubs.body.find(h => h.code === code)
  const hub = at(HUB_CODES.own).id, hub2 = at(HUB_CODES.sameZone).id, hub3 = at(HUB_CODES.otherZone).id
  const before = await book(zonal, hub)

  // ---- blocked: no voucher (the database refuses it, not only the form) ----
  const noVoucher = { p_hub: hub, p_day: day, p_code: 'stationery', p_amount: 99, p_purpose: purpose + ' · ভাউচার ছাড়া' }
  refused(await rpc(api.staff, 'hk_expense_submit', { ...noVoucher, p_vouchers: [] }), 'Staff cannot submit an expense without a voucher')
  refused(await rpc(api.staff, 'hk_expense_submit', { ...noVoucher, p_vouchers: [hub + '/' + api.staff.user + '/' + crypto.randomUUID() + '.png'] }),
    'Staff cannot submit with a voucher file that was never uploaded')
  refused(await rpc(api.hub_mgr, 'hk_expense_submit', { ...noVoucher, p_code: 'bank_charge', p_vouchers: [] }), 'Hub Manager cannot submit without a voucher')
  check(!(await book(zonal, hub)).entries.some(e => e.purpose === noVoucher.p_purpose), 'nothing was saved by the refused submissions')

  browser = await chromium.launch()
  const staff = await login('staff', hub)
  const staffCard = await newExpense(staff, 'stationery', purpose, '120', 2, 'HK-Expense-DEMO-NoVoucher')
  await staffCard.getByRole('button', { name: /ভাউচার/ }).nth(1).waitFor()
  await shot(staff, 'HK-Expense-DEMO-Staff')
  const staffEntry = await mine(api.staff, hub, purpose)
  refused(await rpc(api.staff, 'hk_expense_decide', { p_hub: hub, p_entry: staffEntry.id, p_decision: 'approved' }),
    'Staff cannot approve their own expense', '42501')
  check((await sign(api.staff, staffEntry.vouchers[0])).ok, 'Staff can open their own voucher')
  check(!(await book(api.rider, hub)).entries.some(e => e.id === staffEntry.id), 'a Rider of the same hub does not see the Staff entry')
  check(!(await sign(api.rider, staffEntry.vouchers[0])).ok && !(await download(api.rider, staffEntry.vouchers[0])).ok,
    'a Rider of the same hub cannot open the Staff voucher')
  const manager = await login('hub_mgr', hub)
  const managerCard = entry(manager, purpose)
  await managerCard.getByRole('button', { name: /ভাউচার/ }).first().click()
  const voucher = managerCard.getByRole('link', { name: /খুলুন/ })
  await voucher.waitFor()
  const voucherResponse = await fetch(await voucher.getAttribute('href'))
  assert(voucherResponse.ok && voucherResponse.headers.get('content-type')?.includes('image/png'), 'Reviewer could not open the stored voucher')
  await managerCard.getByRole('button', { name: 'সংশোধনের জন্য ফেরত', exact: true }).click()
  await managerCard.locator('textarea').fill('DEMO · পরিমাণ যাচাই করুন')
  await managerCard.getByRole('button', { name: 'সংশোধনের জন্য ফেরত', exact: true }).click()
  await managerCard.getByText('DEMO · পরিমাণ যাচাই করুন').waitFor()
  await staff.reload()
  await staffCard.getByRole('button', { name: 'সংশোধন করুন' }).click()
  await staff.locator('input[name=amount]').fill('125')
  await staff.getByRole('button', { name: 'জমা দিন', exact: true }).click()
  await staff.getByRole('status').filter({ hasText: 'ভাউচারসহ খরচ জমা হয়েছে' }).waitFor()
  await manager.reload()
  await managerCard.getByRole('button', { name: 'অনুমোদন করুন' }).waitFor()
  await shot(manager, 'HK-Expense-DEMO-Manager')
  await managerCard.getByRole('button', { name: 'অনুমোদন করুন' }).click()
  await managerCard.getByText('অনুমোদিত', { exact: true }).waitFor()
  const own = await newExpense(manager, 'bank_charge', bankPurpose, '27', 1)
  await own.getByText('জোনাল ম্যানেজার', { exact: true }).waitFor()
  assert.equal(await own.getByRole('button', { name: 'অনুমোদন করুন' }).count(), 0)
  const ownEntry = await mine(api.hub_mgr, hub, bankPurpose)
  check(ownEntry.review_level === 'zonal' && !ownEntry.decidable, 'the Hub Manager\'s own expense waits for the Zonal Manager')
  refused(await rpc(api.hub_mgr, 'hk_expense_decide', { p_hub: hub, p_entry: ownEntry.id, p_decision: 'approved' }),
    'Hub Manager cannot approve their own expense', '42501')
  refused(await rpc(api.staff, 'hk_expense_decide', { p_hub: hub, p_entry: ownEntry.id, p_decision: 'approved' }),
    'Staff cannot approve the Hub Manager\'s expense', '42501')

  // ---- blocked: another hub's voucher ----
  // The Zonal Manager files one expense with a real voucher in DEMO-HUB-2 (a rule lets the role submit there, and is removed again).
  const otherPurpose = 'DEMO · অন্য হাবের ভাউচার · ' + run
  const otherVoucher = hub2 + '/' + zonal.user + '/' + crypto.randomUUID() + '.png'
  const rule = effect => rpc(zonal, 'hk_expense_set_rule', { p_hub: hub2, p_code: 'stationery', p_type: 'role', p_subject: 'zonal_manager', p_effect: effect })
  let other
  try {
    assert((await rule('grant')).status < 300, 'could not prepare the DEMO-HUB-2 expense')
    check((await upload(zonal, otherVoucher)).ok, 'the Zonal Manager uploads a voucher in DEMO-HUB-2')
    other = await rpc(zonal, 'hk_expense_submit', { p_hub: hub2, p_day: day, p_code: 'stationery', p_amount: 15, p_purpose: otherPurpose, p_vouchers: [otherVoucher] })
    check(other.status === 200, 'the DEMO-HUB-2 expense is filed with its voucher', JSON.stringify(other.body))
  } finally {
    assert((await rule(null)).status < 300, 'the temporary DEMO-HUB-2 rule was not removed')
  }
  check((await sign(zonal, otherVoucher)).ok, 'its own Zonal Manager can open the DEMO-HUB-2 voucher')
  for (const role of ['hub_mgr', 'staff', 'rider']) {
    refused(await rpc(api[role], 'hk_expense_book', { p_hub: hub2, p_day: day }), role + ' of DEMO-HUB cannot open the DEMO-HUB-2 expense register', '42501')
    check(!(await sign(api[role], otherVoucher)).ok && !(await download(api[role], otherVoucher)).ok, role + ' of DEMO-HUB cannot open the DEMO-HUB-2 voucher')
    check(!(await upload(api[role], hub2 + '/' + api[role].user + '/' + crypto.randomUUID() + '.png')).ok, role + ' of DEMO-HUB cannot upload into DEMO-HUB-2')
  }
  refused(await rpc(zonal, 'hk_expense_book', { p_hub: hub3, p_day: day }), 'the Zonal Manager cannot open a hub of another zone (DEMO-HUB-3)', '42501')
  check(!(await upload(zonal, hub3 + '/' + zonal.user + '/' + crypto.randomUUID() + '.png')).ok, 'the Zonal Manager cannot upload into another zone\'s hub')
  refused(await rpc(zonal, 'hk_expense_decide', { p_hub: hub2, p_entry: other.body, p_decision: 'approved' }),
    'Zonal Manager cannot approve their own expense', '42501')
  const zone = await login('zonal', hub)
  const zoneCard = entry(zone, bankPurpose)
  await zoneCard.getByRole('button', { name: 'অনুমোদন করুন' }).click()
  await zoneCard.getByText('অনুমোদিত', { exact: true }).waitFor()

  // ---- the day and month registers add up ----
  const after = await book(zonal, hub)
  check(dayTotal(after) === approved(after.entries), 'the day total equals the approved entries of the day', dayTotal(after) + ' vs ' + approved(after.entries))
  check(dayTotal(after) - dayTotal(before) === 12500 + 2700, 'this run added exactly ৳125 + ৳27 to the day total', (dayTotal(after) - dayTotal(before)) / 100)
  let fromDays = 0
  for (const d of after.days) {
    const one = await book(zonal, hub, d.work_date)
    check(approved(one.entries) === dayTotal(after, d.work_date) && one.entries.length === d.entries
      && one.entries.filter(e => e.status === 'pending').length === d.pending && one.entries.filter(e => e.status === 'returned').length === d.returned,
      'month line ' + d.work_date + ' matches that day\'s register (৳' + d.approved_amount + ', ' + d.entries + ' entries)')
    fromDays += approved(one.entries)
  }
  check(monthTotal(after) === fromDays, 'the month total equals the sum of every day register', monthTotal(after) + ' vs ' + fromDays)
  check(monthTotal(after) - monthTotal(before) === 12500 + 2700, 'the month total rose by the same ৳152')
  const managerBook = await book(api.hub_mgr, hub)
  check(dayTotal(managerBook) === dayTotal(after) && monthTotal(managerBook) === monthTotal(after), 'Hub Manager and Zonal Manager see the same totals')
  await zone.reload()
  await zone.getByRole('button', { name: 'দৈনিক খাতা' }).waitFor({ timeout: 30000 })
  await showsTotal(zone, dayTotal(after), 'the page shows the day total')
  await shot(zone, 'HK-Expense-DEMO-Day')

  // ---- who may hand out Staff, Rider, Hub Manager and Zonal Manager ----
  const zoneId = at(HUB_CODES.own).zone_id
  const assignable = async s => {
    const codes = []
    for (const args of [{ p_scope: 'hub', p_hub: hub }, { p_scope: 'zone', p_zone: zoneId }, { p_scope: 'global' }]) {
      const answer = await rpc(s, 'user_admin_assignable_roles', args)
      if (answer.status === 200) codes.push(...answer.body.map(r => r.code))
    }
    return FOUR_ROLES.filter(code => codes.includes(code))
  }
  check((await assignable(api.super_admin)).length === 4, 'Super Admin can hand out Staff, Rider, Hub Manager and Zonal Manager')
  for (const role of ['zonal', 'hub_mgr', 'staff', 'rider']) {
    const got = await assignable(api[role])
    check(got.length === 0, role + ' cannot hand out any of the four roles', got.join(','))
  }
  await zone.getByRole('button', { name: 'জোনাল নিয়ন্ত্রণ' }).click()
  assert(await zone.locator('.expense-settings select').first().locator('option').count() >= 22)
  await shot(zone, 'HK-Expense-DEMO-Zonal')
  await zone.getByRole('button', { name: 'মাসিক খাতা' }).click()
  await zone.locator('.expense-month button').first().waitFor()
  await showsTotal(zone, monthTotal(after), 'the page shows the month total')
  await shot(zone, 'HK-Expense-DEMO-Month')
  console.log('PASS DEMO Hub: real file upload and retrieval, mandatory voucher, manager return, staff correction, manager approval, zonal approval, '
    + 'day and month totals, other-hub vouchers, self-approval and role hand-out')
} finally {
  server?.kill()
  await Promise.all(contexts.map(context => context.close()))
  await browser?.close()
}
