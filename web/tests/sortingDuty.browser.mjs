// Sorting duty card ("আমার সর্টিং ডিউটি") on /app/fleet/mine, in a real browser with the database answers faked.
// The rule: a Loader sees their own duty, today's load and the trip status, and starts the trip only when the
// server says so (sorting_my_routes.can_dispatch — true for a Loader who holds the trip-start permission in the
// route's zone, and for a Sorter / Supervisor). The page never decides by role name on its own.
// Checks: plain Loader → card, load and status but no button and no start call; Loader with the permission →
// button, one start call with the route and today's date, then the departed badge; a refusal from the server
// (permission taken away after the page loaded) shows the server's message and starts nothing; Sorter unchanged.
// Run:  npm run test:sorting-duty   (SKIP_BUILD=1 reuses node_modules/.rider-dist from test:rider; SHOTS=dir for screenshots)
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { moduleRegistry } from '../src/lib/moduleRelease.ts'
const { chromium } = createRequire(import.meta.url)('playwright')

const PORT = 4189, BASE = `http://localhost:${PORT}`, KEY = 'sb-xzmrider-auth-token'
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u7', role: 'authenticated', exp: 4102444800, email: '7@xzm.com' })}.sig`
const user = { id: 'u7', email: '7@xzm.com', user_metadata: { full_name: 'DEMO Loader' }, app_metadata: {}, aud: 'authenticated', role: 'authenticated' }
const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user }
const env = { ...process.env, VITE_SUPABASE_URL: 'https://xzmrider.supabase.co', VITE_SUPABASE_ANON_KEY: 'demo' }
const run = (args) => new Promise((ok, no) => spawn('npx', args, { env, stdio: 'inherit', shell: process.platform === 'win32' }).on('exit', c => c ? no(new Error(args.join(' '))) : ok()))

const MENU = ['/app', '/app/staff', '/app/fleet/mine', '/app/notifications']
const route = (over) => ({ route_id: 'r1', route_code: 'PILOT-SR1', route_name: 'Pilot sorting route 1', center_id: 'c1', center_name: 'Pilot sorting center',
  my_role: 'loader', vehicle: 'Pilot truck', driver: 'Pilot Driver', hubs: 1, loads: 1, parcels: 12, bags: 2,
  trip_id: null, departed_at: null, completed_at: null, can_dispatch: false, ...over })

/** One scenario = one browser context with its own fake database. `mine` is what sorting_my_routes answers before a
 *  trip exists; `refuse` makes sorting_dispatch_start answer 42501 the way the real function does. */
async function open(browser, { mine, refuse = false }) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 860 }, serviceWorkers: 'block', locale: 'bn-BD', timezoneId: 'Asia/Dhaka' })
  await ctx.addInitScript(({ k, v }) => localStorage.setItem(k, v), { k: KEY, v: JSON.stringify(session) })
  await ctx.route(/fonts\.(googleapis|gstatic)|cdn\.jsdelivr\.net|openstreetmap/, r => r.abort())
  const starts = []
  let trip = null
  await ctx.route(/xzmrider\.supabase\.co/, async r => {
    const u = r.request().url(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' }
    const j = (d, h = {}) => r.fulfill({ status: 200, contentType: 'application/json', headers: { ...cors, 'content-range': '0-0/0', ...h }, body: JSON.stringify(d) })
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: cors })
    if (u.includes('/auth/v1/user')) return j(user)
    if (u.includes('rpc/my_permissions')) return j([{ permission_code: 'hr.attendance.self', scope_type: 'hub', zone_id: null, hub_id: 'h1', is_super: false }])
    if (u.includes('rpc/my_menu')) return j(MENU)
    // System Control Center: every module released, as in the other browser fixtures (an unanswered snapshot closes the page)
    if (u.includes('rpc/module_release_snapshot')) return j(Object.fromEntries(Object.keys(moduleRegistry).map(id => [id, { allowed: true, order: null }])))
    if (u.includes('rpc/my_employee_id')) return j('e7')
    if (u.includes('/rest/v1/employees')) return j([{ id: 'e7', employee_code: '7007', full_name: 'DEMO Loader', mobile: null, hub_id: 'h1', zone_id: 'z1', position_id: 'p1', status: 'active' }])
    if (u.includes('rpc/sorting_my_routes')) return j(!mine ? [] : trip ? [{ ...mine, trip_id: trip, departed_at: '2026-12-08T04:30:00Z' }] : [mine])
    if (u.includes('rpc/sorting_dispatch_start')) {
      starts.push(r.request().postDataJSON())
      if (refuse) return r.fulfill({ status: 403, contentType: 'application/json', headers: cors, body: JSON.stringify({ code: '42501', message: 'এই রুট ছাড়ার অনুমতি নেই', details: null, hint: null }) })
      trip = 't1'
      return j('t1')
    }
    if (u.includes('/rest/v1/notifications')) return j([], { 'content-range': '*/0' })
    if (u.includes('/rpc/')) return j(null)
    return j([])
  })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.goto(`${BASE}/app/fleet/mine`)
  const card = page.locator('section.sort-mine')
  if (mine) await card.waitFor({ timeout: 15000 })
  else await page.locator('.side-user').waitFor({ state: 'attached', timeout: 15000 })
  return { ctx, page, card, errors, starts }
}

if (!process.env.SKIP_BUILD) await run(['vite', 'build', '--outDir', 'node_modules/.rider-dist'])
const srv = spawn('npx', ['vite', 'preview', '--outDir', 'node_modules/.rider-dist', '--port', String(PORT), '--strictPort'], { env, stdio: 'ignore', shell: process.platform === 'win32' })
for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break } catch { /* starting */ } await new Promise(r => setTimeout(r, 500)) }
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
let passed = 0
const ok = (name) => { passed++; console.log(`ok   ${name}`) }
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) }
const startButton = (card) => card.getByRole('button', { name: /গাড়ি ছাড়ুন/ })
try {
  { // 1. plain Loader, load waiting, no trip yet: sees duty and load, cannot start
    const { ctx, page, card, errors, starts } = await open(browser, { mine: route() })
    const text = await card.innerText()
    assert.match(text, /আমার সর্টিং ডিউটি/); assert.match(text, /Pilot sorting center/); assert.match(text, /Pilot sorting route 1/)
    assert.match(text, /১২ পার্সেল · ২ ব্যাগ/, 'today\'s load is shown')
    await page.waitForLoadState('networkidle')
    assert.equal(await startButton(card).count(), 0, 'plain loader: no start button')
    assert.equal(starts.length, 0, 'plain loader: no start call')
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.ok(wide <= 1, `no sideways scroll at 390px (over by ${wide})`)
    assert.deepEqual(errors, [])
    await shot(page, 'loader-view-only'); await ctx.close()
    ok('plain loader sees own duty and today\'s load, no start button') }

  { // 2. plain Loader after a sorter started the trip: sees the trip status
    const { ctx, page, card, starts } = await open(browser, { mine: route({ trip_id: 't9', departed_at: '2026-12-08T04:30:00Z' }) })
    assert.match(await card.innerText(), /ছেড়েছে/, 'departed badge')
    assert.equal(await startButton(card).count(), 0)
    await ctx.close()
    const done = await open(browser, { mine: route({ trip_id: 't9', departed_at: '2026-12-08T04:30:00Z', completed_at: '2026-12-08T07:00:00Z' }) })
    assert.match(await done.card.innerText(), /ট্রিপ শেষ/, 'finished badge')
    assert.equal(starts.length + done.starts.length, 0)
    await shot(done.page, 'loader-trip-status'); await done.ctx.close()
    ok('plain loader sees the trip status (departed, finished)') }

  { // 3. Loader with the trip-start permission: button, one start call, departed badge
    const { ctx, page, card, errors, starts } = await open(browser, { mine: route({ can_dispatch: true }) })
    await startButton(card).waitFor({ timeout: 10000 })
    await shot(page, 'loader-permitted-ready')
    await startButton(card).click()
    await card.getByText(/ছেড়েছে/).waitFor({ timeout: 10000 })
    assert.equal(starts.length, 1, 'exactly one start call')
    assert.equal(starts[0].p_route, 'r1'); assert.match(starts[0].p_date, /^\d{4}-\d{2}-\d{2}$/)
    assert.equal(await startButton(card).count(), 0, 'button gone once the trip exists')
    assert.equal(await card.locator('.da-error').count(), 0)
    assert.deepEqual(errors, [])
    await shot(page, 'loader-permitted-departed'); await ctx.close()
    ok('loader with the trip-start permission starts the trip once') }

  { // 4. permission taken away after the page loaded: the server refuses, the page says so, nothing starts
    const { ctx, page, card, starts } = await open(browser, { mine: route({ can_dispatch: true }), refuse: true })
    await startButton(card).click()
    await card.locator('.da-error').waitFor({ timeout: 10000 })
    assert.match(await card.locator('.da-error').innerText(), /অনুমতি নেই/)
    assert.equal(starts.length, 1)
    assert.equal(await card.getByText(/ছেড়েছে/).count(), 0, 'no departed badge after a refusal')
    await shot(page, 'loader-refused'); await ctx.close()
    ok('a server refusal is shown and no trip appears') }

  { // 5. no load today: nobody gets a button, permission or not
    const { ctx, card } = await open(browser, { mine: route({ can_dispatch: true, loads: 0, parcels: 0, bags: 0 }) })
    assert.match(await card.innerText(), /আজ পাঠানোর মতো লোড নেই/)
    assert.equal(await startButton(card).count(), 0)
    await ctx.close()
    ok('no load today: no start button even with the permission') }

  { // 6. Sorter: unchanged
    const { ctx, card } = await open(browser, { mine: route({ my_role: 'sorter', can_dispatch: true }) })
    await startButton(card).waitFor({ timeout: 10000 })
    await ctx.close()
    ok('sorter still gets the start button') }

  { // 7. the menu: "আমার সর্টিং ডিউটি" is there for a person on sorting duty (any home, e.g. a manager's), and only for them
    const duty = 'a.nl[href="/app/fleet/mine"]'
    const on = await open(browser, { mine: route({ can_dispatch: true }) })
    await on.page.locator(duty).waitFor({ state: 'attached', timeout: 10000 })
    assert.match(await on.page.locator(duty).textContent(), /আমার সর্টিং ডিউটি/)
    await on.ctx.close()
    const off = await open(browser, { mine: null })
    await off.page.waitForTimeout(1500)
    assert.equal(await off.page.locator(duty).count(), 0, 'no duty, no menu row')
    await off.ctx.close()
    ok('menu shows the sorting duty link only to a person on sorting duty') }
} finally { await browser.close(); srv.kill() }
console.log(`\n${passed} passed`)
