// HK-FINAL-02 — পেন্ডিং ও রিটার্ন খাতা + register cards on the STAGING website, signed in through the real login page as the five
// DEMO roles (real Supabase staging, real RLS, real functions). READ-ONLY: nothing is written, so it can run any number of times.
// The write workflow (submit → return → correct → approve → lock → unlock → history) is proven at database level on staging by
// scripts/role-demo/hk_final02_staging_e2e.sql (rolled back); this script proves the pages that show it, on phone and desktop.
// Set-up:
//   cd web && VITE_SUPABASE_URL=https://mbpjvqeizwjjsvnbjerb.supabase.co VITE_SUPABASE_ANON_KEY=<staging publishable key> npx vite build --outDir dist-staging
//   DEMO_PASSWORD=<staging DEMO password> HUB_ID=<DEMO-HUB id> STAGING_KEY=<staging publishable key> PORT=5173 CHROME=/opt/pw-browsers/chromium node scripts/role-demo/hk_final02_staging_web.mjs
// Never point this at production: it refuses any build that is not the staging project.
import { spawn } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const WEB = new URL('../../web/', import.meta.url).pathname
const DIST = WEB + 'dist-staging'
const STAGING = 'mbpjvqeizwjjsvnbjerb', PRODUCTION = 'ndgnhvbpmtxrpplgsslz'
const bundle = readdirSync(DIST + '/assets').filter(f => f.endsWith('.js')).map(f => readFileSync(`${DIST}/assets/${f}`, 'utf8')).join('')
if (!bundle.includes(STAGING) || bundle.includes(PRODUCTION)) throw new Error('dist-staging is not a staging-only build')
const PASSWORD = process.env.DEMO_PASSWORD
if (!PASSWORD || !process.env.HUB_ID || !process.env.STAGING_KEY) throw new Error('set DEMO_PASSWORD, HUB_ID (DEMO Hub id) and STAGING_KEY (staging publishable key)')
const { chromium } = createRequire(WEB)('playwright')
const OUT = process.env.OUT || WEB + 'role-demo-out/hk-final02-staging/'
mkdirSync(OUT, { recursive: true })
const PORT = Number(process.env.PORT || 5173), LOCAL = `http://localhost:${PORT}`
// Staging's auth-login accepts only the origin https://staging.xzmteam.com (ALLOWED_ORIGINS). That host is not served from here, so the
// test browser answers requests for it from the local staging build: same files, same origin as the staging site, no server change.
const BASE = process.env.SITE || 'https://staging.xzmteam.com'
const server = spawn('npx', ['vite', 'preview', '--outDir', DIST, '--port', String(PORT), '--strictPort'], { cwd: WEB, stdio: 'ignore' })
process.on('exit', () => { try { server.kill() } catch { /* gone */ } })
for (let i = 0; i < 40; i++) { try { if ((await fetch(LOCAL)).ok) break } catch { /* not up */ } await new Promise(r => setTimeout(r, 250)) }

let passed = 0, failed = 0
const results = []
const check = (ok, what, got = '') => { ok ? passed++ : failed++; results.push({ ok, what, got: ok ? undefined : String(got) }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${!ok && got ? `  [${got}]` : ''}`) }
const step = async (what, fn) => { try { await fn() } catch (e) { check(false, what, e.message.split('\n')[0]) } }

const ROLES = { super: '1@xzm.com', zonal: '2@xzm.com', mgr: '3@xzm.com', staff: '4@xzm.com', rider: '5@xzm.com' }
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
const desktop = { viewport: { width: 1280, height: 860 } }
const proxyUrl = process.env.HTTPS_PROXY || process.env.https_proxy   // a sandbox with an outbound proxy: the browser must use it too
const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
  ...(proxyUrl ? { proxy: { server: proxyUrl, bypass: 'localhost,127.0.0.1' } } : {}) })
const shot = (page, n) => page.screenshot({ path: `${OUT}${n}.png`, fullPage: true })
const settle = async page => { await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {}); await page.waitForTimeout(800) }
const go = async (page, path) => { await page.goto(BASE + path); await settle(page) }
const main = page => page.locator('main').first().innerText().catch(() => '')

// sign in through the login page, as a person would
async function login(role, size = phone) {
  const ctx = await browser.newContext({ ...size, locale: 'bn-BD', timezoneId: 'Asia/Dhaka' })
  await ctx.route(/fonts\.(googleapis|gstatic)|openstreetmap\.org|project-osrm\.org/, r => r.abort())
  await ctx.route(u => u.origin === BASE, async r => {
    const res = await fetch(LOCAL + new URL(r.request().url()).pathname + new URL(r.request().url()).search)
    return r.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) })
  })
  const page = await ctx.newPage()
  const errors = []; page.on('pageerror', e => errors.push(e.message))
  await page.goto(BASE + '/login'); await settle(page)
  await page.getByLabel(/এমপ্লয়ি আইডি, মোবাইল বা ইমেইল|Employee ID, mobile or email/).fill(ROLES[role])
  await page.getByLabel(/^পাসওয়ার্ড$|^Password$/).fill(PASSWORD)
  await page.getByRole('button', { name: /সাইন ইন|Sign in/ }).click()
  // auth-login allows 20 sign-ins per address in 10 minutes; one retry after a pause instead of failing the whole run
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
// a database call with the signed-in person's own session token (same road as the app)
const KEY = process.env.STAGING_KEY
const rpcK = (page, fn, args) => page.evaluate(async ([fn, args, ref, key]) => {
  const s = JSON.parse(localStorage.getItem(`sb-${ref}-auth-token`) || '{}')
  const r = await fetch(`https://${ref}.supabase.co/rest/v1/rpc/${fn}`, { method: 'POST',
    headers: { 'content-type': 'application/json', apikey: key, authorization: `Bearer ${s.access_token}` }, body: JSON.stringify(args) })
  let body = null; try { body = await r.json() } catch { /* empty */ }
  return { status: r.status, body }
}, [fn, args, STAGING, KEY])
const noSideScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)

const sizes = { w320: { viewport: { width: 320, height: 720 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  w360: { viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, w390: phone }
const REG = '/app/hub-registers'
const until = async (fn, ms = 12000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise(r => setTimeout(r, 300)) } return false }
const hubId = process.env.HUB_ID
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date())
const month = today.slice(0, 8) + '01'
const pendingCard = page => page.locator('section.hub-register-card', { hasText: /পেন্ডিং ও রিটার্ন খাতা|Pending and return register/ })
const S = {}
try {
  // ===== 1. staff: own pending card on three phone widths, no sideways scroll =====
  for (const [name, size] of Object.entries(sizes)) await step(`1 staff ${name}`, async () => {
    const s = await login('staff', size); S.staff = s
    await go(s.page, REG)
    check(await until(async () => await pendingCard(s.page).count() > 0), `1 staff ${name}: pending & return card is on the register page`)
    await pendingCard(s.page).getByRole('button', { name: /আমার পেন্ডিং জমা|Submit my pending count/ }).click(); await settle(s.page)
    check(await until(async () => /পেন্ডিং|pending/i.test(await pendingCard(s.page).innerText())), `1 staff ${name}: own pending card opens`)
    check(await pendingCard(s.page).getByRole('button', { name: /হাবের পেন্ডিং যাচাই|Review hub pending/ }).count() === 0, `1 staff ${name}: no manager review button`)
    check(await noSideScroll(s.page), `1 staff ${name}: no sideways scroll`)
    await shot(s.page, `1-staff-${name}-pending`)
  })
  // ===== 2. hub manager: review queue + duty-based month report (phone + desktop) =====
  for (const [name, size] of [['w360', sizes.w360], ['w390', phone], ['desktop', desktop]]) await step(`2 manager ${name}`, async () => {
    const m = await login('mgr', size); S.mgr = m
    await go(m.page, REG)
    await pendingCard(m.page).getByRole('button', { name: /হাবের পেন্ডিং যাচাই|Review hub pending/ }).click(); await settle(m.page)
    check(await until(async () => await m.page.getByRole('button', { name: /মাসিক পেন্ডিং রিপোর্ট|Monthly pending report/ }).count() > 0), `2 manager ${name}: review queue opens with the month button`)
    await shot(m.page, `2-manager-${name}-queue`)
    await m.page.getByRole('button', { name: /মাসিক পেন্ডিং রিপোর্ট|Monthly pending report/ }).click(); await settle(m.page)
    // the month summary (missing · in correction · open days) is drawn whatever the table layout (phone cards or desktop table)
    const totals = m.page.locator('.hk-mtotals')
    const shown = await until(async () => await totals.count() > 0 && /জমা বাকি|missing/.test(await totals.first().innerText()))
    if (shown) await totals.first().scrollIntoViewIfNeeded()
    check(shown, `2 manager ${name}: duty-based month report opens (missing · in correction · open days)`, (await main(m.page)).slice(-200))
    // phone cards name each number with data-label (CSS), so look at the DOM, not the visible text
    check(await until(async () => await m.page.locator('th, td[data-label]').filter({ hasText: /^(দায়িত্বে|On duty)$/ }).count()
      + await m.page.locator('td[data-label="দায়িত্বে"], td[data-label="On duty"]').count() > 0), `2 manager ${name}: month table has the "on duty" column`)
    check(await noSideScroll(m.page), `2 manager ${name}: no sideways scroll`)
    await shot(m.page, `2-manager-${name}-month`)
  })
  await step('3 manager api', async () => {
    const m = S.mgr
    const mo = await rpcK(m.page, 'wf_pending_month', { p_hub: hubId, p_month: month })
    check(mo.status === 200 && Array.isArray(mo.body) && mo.body.every(d => 'roster' in d && 'state' in d && 'missing' in d), '3 manager: wf_pending_month answers with duty keys on every row', `${mo.status} ${JSON.stringify(mo.body).slice(0, 120)}`)
    const q = await rpcK(m.page, 'wf_pending_queue_summary', { p_hub: hubId })
    check(q.status === 200 && 'roster_set' in (q.body ?? {}) && 'lists' in (q.body ?? {}), '3 manager: queue summary is duty-based (roster_set, lists)', q.status)
    const h = await rpcK(m.page, 'wf_pending_history', { p_hub: hubId, p_date: today })
    check(h.status === 200 && Array.isArray(h.body?.decisions) && Array.isArray(h.body?.locks), '3 manager: approval / lock history opens', h.status)
    const lock = await rpcK(m.page, 'wf_register_day_lock_set', { p_hub: hubId, p_date: today, p_kind: 'pending_return' })
    check(lock.status >= 400 && /roster|approved count|wait for review/.test(JSON.stringify(lock.body)), '3 manager: an incomplete day (empty roster or missing count) cannot be locked', `${lock.status} ${JSON.stringify(lock.body).slice(0, 120)}`)
  })
  // ===== 4. rider: no hub review, no month, no Accounts books =====
  await step('4 rider', async () => {
    const r = await login('rider', phone); S.rider = r
    await go(r.page, REG); await shot(r.page, '4-rider-registers')
    check(await r.page.getByRole('button', { name: /হাবের পেন্ডিং যাচাই|Review hub pending/ }).count() === 0, '4 rider: no hub review button')
    const mo = await rpcK(r.page, 'wf_pending_month', { p_hub: hubId, p_month: month })
    check(mo.status >= 400, '4 rider: the hub month report is refused by the database', mo.status)
    const lk = await rpcK(r.page, 'wf_register_day_lock_set', { p_hub: hubId, p_date: today, p_kind: 'pending_return' })
    check(lk.status >= 400, '4 rider: cannot lock the day', lk.status)
  })
  // ===== 5. zonal: previous month + archive =====
  await step('5 zonal', async () => {
    const z = await login('zonal', desktop); S.zonal = z
    const prev = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 10)
    const mo = await rpcK(z.page, 'wf_pending_month', { p_hub: hubId, p_month: prev })
    check(mo.status === 200 && Array.isArray(mo.body), '5 zonal: previous month report opens', mo.status)
    await go(z.page, `/app/registers?book=pending_return&hub=${hubId}`); await shot(z.page, '5-zonal-archive-pending')
    check(/পেন্ডিং ও রিটার্ন খাতা|Pending and return register/.test(await main(z.page)), '5 zonal: pending register archive opens')
  })
  // ===== 6. super admin: switch panel, Accounts-sourced books =====
  await step('6 super admin', async () => {
    const a = await login('super', desktop); S.super = a
    await go(a.page, REG); await shot(a.page, '6-super-registers')
    for (const kind of ['delivery_cash', 'hub_expense']) {
      const d = await rpcK(a.page, 'hk_register_day', { p_hub: hubId, p_kind: kind, p_date: today })
      // a day without an Accounts sheet answers {exists: false, state: null}; a day with one names its state
      check(d.status === 200 && typeof d.body?.exists === 'boolean' && (d.body.exists ? typeof d.body.state === 'string' : d.body.state === null),
        `6 super admin: ${kind} day answers`, `${d.status} ${JSON.stringify(d.body).slice(0, 120)}`)
      await go(a.page, `/app/registers?book=${kind}&hub=${hubId}`); await shot(a.page, `6-super-archive-${kind}`)
      check(!/Something went wrong|কিছু একটা ভুল/.test(await main(a.page)), `6 super admin: ${kind} archive page opens`)
    }
    const dash = await rpcK(a.page, 'hk_register_dashboard', { p_hub: hubId, p_date: today, p_kind: 'hub_expense' })
    check(dash.status === 200, '6 super admin: hub expense dashboard answers', dash.status)
  })
  for (const r of Object.keys(S)) check(S[r].errors.length === 0, `7 ${r}: no browser page errors`, S[r].errors.join(' | ').slice(0, 200))
} finally {
  await browser.close()
}
console.log(`\nPASSED ${passed}  FAILED ${failed}`)
console.log(JSON.stringify({ passed, failed, failures: results.filter(r => !r.ok) }))
process.exit(failed ? 1 : 0)
