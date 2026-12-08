import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { ANON_KEY, ACCOUNTS, PASSWORD, STAGING_REF, PRODUCTION_REF, SUPABASE_URL, HUB_CODES, apiLogin, select } from '../release-tests/lib.mjs'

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

async function newExpense(page, code, description, amount, count) {
  await page.getByRole('button', { name: 'খরচ জমা দিন' }).click()
  await page.locator('.expense-form select').selectOption(code)
  await page.locator('input[name=amount]').fill(amount)
  await page.locator('textarea[name=purpose]').fill(description)
  await page.getByRole('button', { name: 'জমা দিন', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'অন্তত একটি ভাউচার' }).waitFor()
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
  const zonal = await apiLogin('zonal')
  const hubs = await select(zonal, 'hubs', 'select=id,code&code=eq.' + HUB_CODES.own)
  assert.equal(hubs.status, 200, 'DEMO Hub lookup failed')
  assert.equal(hubs.body.length, 1)
  const hub = hubs.body[0].id
  browser = await chromium.launch()
  const staff = await login('staff', hub)
  const staffCard = await newExpense(staff, 'stationery', purpose, '120', 2)
  await staffCard.getByRole('button', { name: /ভাউচার/ }).nth(1).waitFor()
  await shot(staff, 'HK-Expense-DEMO-Staff')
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
  const zone = await login('zonal', hub)
  const zoneCard = entry(zone, bankPurpose)
  await zoneCard.getByRole('button', { name: 'অনুমোদন করুন' }).click()
  await zoneCard.getByText('অনুমোদিত', { exact: true }).waitFor()
  await zone.getByRole('button', { name: 'জোনাল নিয়ন্ত্রণ' }).click()
  assert(await zone.locator('.expense-settings select').first().locator('option').count() >= 22)
  await shot(zone, 'HK-Expense-DEMO-Zonal')
  await zone.getByRole('button', { name: 'মাসিক খাতা' }).click()
  await zone.locator('.expense-month button').first().waitFor()
  await shot(zone, 'HK-Expense-DEMO-Month')
  console.log('PASS DEMO Hub: real file upload and retrieval, mandatory voucher, manager return, staff correction, manager approval, zonal approval and monthly register')
} finally {
  server?.kill()
  await Promise.all(contexts.map(context => context.close()))
  await browser?.close()
}
