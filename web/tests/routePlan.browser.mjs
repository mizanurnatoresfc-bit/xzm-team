// ROUTE-FINAL-01 — Route Centre "today's plan" in a real browser with the database answers faked.
// Checks: the hub manager's SENT plan is locked (inputs off, lock banner, "take back" calls route_plan_recall); the zonal manager
// sees the same plan open with Approve / Send back; the steps strip and the due time show; the history opens; the rider's
// staff panel marks a route given by today's plan as "backup today"; no sideways scroll at 320–430 px; actions stay reachable.
// Run:  npm run test:routeplan     (SHOTS=dir for screenshots)
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)('playwright')

const PORT = 4189, BASE = `http://localhost:${PORT}`, HOST = 'xzmroute.supabase.co', KEY = 'sb-xzmroute-auth-token'
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const env = { ...process.env, VITE_SUPABASE_URL: `https://${HOST}`, VITE_SUPABASE_ANON_KEY: 'demo' }
const run = args => new Promise((ok, no) => spawn('npx', args, { env, stdio: 'inherit' }).on('exit', c => c ? no(new Error(args.join(' '))) : ok()))
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date())
const SHOTS = process.env.SHOTS

const who = {
  hub_mgr: { id: 'u3', email: '3@xzm.com', name: 'DEMO Hub Manager', perms: ['ops.route_plan.view', 'ops.route_plan.create', 'ops.route_plan.edit', 'ops.route.view'] },
  zonal: { id: 'u2', email: '2@xzm.com', name: 'DEMO Zonal Manager', perms: ['ops.route_plan.view', 'ops.route_plan.create', 'ops.route_plan.edit', 'ops.route_plan.approve', 'ops.route_plan.configure', 'ops.route.view'] },
  rider: { id: 'u5', email: '5@xzm.com', name: 'DEMO Rider', perms: ['hr.attendance.self', 'ops.route_plan_own.view'] },
}
const stop = (id, name, lat, lng, seq) => ({ id, name, lat, lng, seq, kind: 'area', radius_m: null, minutes: null, note: null })
const route = (id, code, name, riders, stops) => ({ id, code, name, hub_id: 'h1', zone_id: 'z1', color: '#2563eb', shift: 'day', status: 'active', areas: stops.map(s => s.name),
  distance_km: 4.2, road_km: null, has_road: false, avg_parcels: 40, riders, stops, updated_at: '2026-12-02T03:00:00Z' })
const R1 = route('r1', 'R01', 'Town East', [{ employee_id: 'e5', name: 'DEMO Rider', code: 'DEMO-5' }], [stop('s1', 'Kazla', 24.364, 88.629, 1)])
const R2 = route('r2', 'R02', 'Town West', [], [stop('s2', 'Upashahar', 24.372, 88.615, 1)])
const person = (id, code, name, rider, routes) => ({ id, code, name, post: rider ? 'Rider' : 'Staff', active: true, rider, routes, fixed: rider ? 60 : null, helper: !rider, helper_max: 20, pickup: false,
  acc: { days: 0, delivery: 0, pickup: 0 }, self: { days: 0, delivery: 0, returned: 0, pickup: 0 }, presence: { state: 'present', source: 'morning' }, done: { self: null, acc: null } })
const plan = (status) => ({ id: 'p1', hub_id: 'h1', plan_date: today, arrived: 70, carried: 0, sent: 0, cancelled: 0, pickups: 0, source: {}, route_parcels: { r1: 40, r2: 30 }, unassigned: 0, note: null,
  status, version: 3, sent_by_name: 'DEMO Hub Manager', sent_at: new Date(Date.now() - 20 * 60e3).toISOString(), decided_by_name: null, decided_at: null, decide_note: null, updated_at: new Date().toISOString(),
  lines: [{ employee_id: 'e5', kind: 'rider', present: null, capacity: 60, parcels: 70, pickups: 0, detail: [{ route_id: 'r1', parcels: 40 }, { route_id: 'r2', parcels: 30 }], note: null }] })
const planData = (role, status) => ({ date: today, today, hub: { id: 'h1', code: 'DEMO-HUB', name: 'DEMO Hub', zone_id: 'z1', lat: 24.3745, lng: 88.6042 },
  rules: { avg_days: 14, min_days: 3, over_pct: 110, near_km: 3, helper_max: 20, show_rider: true, due: '09:30', auto_send: false, approve_min: 30 },
  load: { rider_parcels: 60, pickup_mode: 'mixed', pickup_weight: 1 },
  can: { create: true, edit: true, archive: role === 'zonal', approve: role === 'zonal', configure: role === 'zonal', rules: role === 'zonal' },
  plan: plan(status), routes: [R1, R2], people: [person('e5', 'DEMO-5', 'DEMO Rider', true, ['r1']), person('e4', 'DEMO-4', 'DEMO Staff', false, [])],
  hints: { ops_parcels: null, ops_pickups: null, left_before: null, unassigned_before: null, metric_delivery: null, metric_pickup: null } })
const timeline = (role, status) => ({ date: today, due: '09:30', due_at: `${today}T03:30:00Z`, auto_send: false, approve_min: 30, status, sent_at: plan(status).sent_at, sent_by: 'DEMO Hub Manager',
  can_recall: status === 'sent', locked: status === 'sent' && role !== 'zonal',
  events: [{ kind: 'submitted', version: null, note: null, by: 'DEMO Hub Manager', at: new Date(Date.now() - 20 * 60e3).toISOString() },
    { kind: 'recalled', version: null, note: 'one more parcel came', by: 'DEMO Hub Manager', at: new Date(Date.now() - 40 * 60e3).toISOString() }] })

async function open(browser, viewport, role, path, status = 'sent') {
  const u = who[role]
  const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, role: 'authenticated', exp: 4102444800, email: u.email })}.sig`
  const user = { id: u.id, email: u.email, user_metadata: { full_name: u.name }, app_metadata: {}, aud: 'authenticated', role: 'authenticated' }
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user }
  const ctx = await browser.newContext({ viewport, serviceWorkers: 'block', locale: 'bn-BD', timezoneId: 'Asia/Dhaka' })
  await ctx.addInitScript(({ k, v }) => localStorage.setItem(k, v), { k: KEY, v: JSON.stringify(session) })
  await ctx.route(/fonts\.(googleapis|gstatic)|cdn\.jsdelivr\.net|openstreetmap|osrm|tile\./, r => r.abort())
  const calls = []
  let st = status
  await ctx.route(new RegExp(HOST.replace(/\./g, '\\.')), async r => {
    const url = r.request().url(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' }
    const j = (d, h = {}) => r.fulfill({ status: 200, contentType: 'application/json', headers: { ...cors, 'content-range': '0-0/0', ...h }, body: JSON.stringify(d) })
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: cors })
    const fn = url.match(/rpc\/([a-z0-9_]+)/)?.[1]
    if (fn) calls.push(fn)
    if (url.includes('/auth/v1/user')) return j(user)
    if (fn === 'my_permissions') return j(u.perms.map(p => ({ permission_code: p, scope_type: role === 'zonal' ? 'zone' : 'hub', zone_id: 'z1', hub_id: role === 'zonal' ? null : 'h1', is_super: false })))
    if (fn === 'my_menu') return j(null)
    if (fn === 'my_employee_id') return j(role === 'rider' ? 'e5' : role === 'zonal' ? 'e2' : 'e3')
    if (url.includes('/rest/v1/employees')) return j([{ id: 'e5', employee_code: 'DEMO-5', full_name: u.name, mobile: null, hub_id: 'h1', zone_id: 'z1', position_id: 'p1', status: 'active' }])
    if (fn === 'route_plan_hubs') return j([{ id: 'h1', code: 'DEMO-HUB', name: 'DEMO Hub', zone_id: 'z1', zone_name: 'DEMO Zone', plan: { id: 'p1', status: st, arrived: 70, carried: 0, sent: 0, cancelled: 0, pickups: 0, unassigned: 0, given: 70, people: 1 } }])
    if (fn === 'route_plan_get') return j(planData(role, st))
    if (fn === 'route_plan_timeline') return j(timeline(role, st))
    if (fn === 'route_plan_files') return j({ date: today, can_upload: true, files: [], unlisted: 0 })
    if (fn === 'route_plan_morning') return j({ date: today, required: true, morning: { id: 'm1', revision: 1, mode: 'manager', submitted_at: new Date().toISOString(), present: 2, absent: 0, leave: 0, unknown: 0 }, waiting: false, returned: false, plan_stale: false, published_stale: false })
    if (fn === 'route_plan_recall') { st = 'draft'; return j(null) }
    if (fn === 'route_zones') return j([{ id: 'z1', name: 'DEMO Zone' }])
    if (fn === 'my_route_today') return j({ date: today, routes: [
      { ...R1, hub: { name: 'DEMO Hub', lat: 24.3745, lng: 88.6042 }, rules: { stop_radius_m: 150, speed_kmh: 20, stop_minutes: 5, start_time: '10:00', checkin_open: true, gps_required: false }, can_checkin: true, regular: true, today_parcels: 40, visits: [] },
      { ...R2, hub: { name: 'DEMO Hub', lat: 24.3745, lng: 88.6042 }, rules: { stop_radius_m: 150, speed_kmh: 20, stop_minutes: 5, start_time: '10:00', checkin_open: true, gps_required: false }, can_checkin: true, regular: false, today_parcels: 30, visits: [] }] })
    if (fn === 'route_plan_mine') return j({ date: today, hub: 'DEMO Hub', parcels: 70, pickups: 0, kind: 'rider', note: null, version: 1, published_at: new Date().toISOString(),
      detail: [{ parcels: 40, route: 'R01 · Town East', for: null }, { parcels: 30, route: 'R02 · Town West', for: null }], cancelled: [] })
    if (url.includes('/rest/v1/notifications')) return j([], { 'content-range': '*/0' })
    if (fn) return j(null)
    return j([])
  })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.goto(BASE + path)
  return { ctx, page, errors, calls }
}
const noSideScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }

if (!process.env.SKIP_BUILD) await run(['vite', 'build', '--outDir', 'node_modules/.routeplan-dist'])
const srv = spawn('npx', ['vite', 'preview', '--outDir', 'node_modules/.routeplan-dist', '--port', String(PORT), '--strictPort'], { env, stdio: 'ignore' })
for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break } catch { /* starting */ } await new Promise(r => setTimeout(r, 500)) }
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
let passed = 0
const ok = (c, what) => { assert.ok(c, what); passed++; console.log('ok  ', what) }
try {
  for (const width of [320, 390, 430]) {
    // ---- hub manager: the sent plan is locked; take back unlocks it
    const m = await open(browser, { width, height: 820 }, 'hub_mgr', '/app/routes?tab=plan&hub=h1')
    await m.page.locator('.rp-lock').waitFor({ timeout: 15000 })
    ok(await m.page.locator('.rp-flow li.cur').innerText().then(t => /জমা/.test(t)), `${width}px manager: the steps strip shows "sent"`)
    ok(await m.page.locator('.rp-due').isVisible(), `${width}px manager: the due time is shown`)
    ok(await m.page.locator('input[type=number]').first().isDisabled(), `${width}px manager: inputs are locked while the plan waits`)
    ok(await m.page.getByRole('button', { name: /খসড়া সেভ/ }).count() === 0, `${width}px manager: no draft save on a locked plan`)
    ok(await noSideScroll(m.page), `${width}px manager: no sideways scroll`)
    await m.page.waitForFunction(() => (document.querySelector('.rp-actions button')?.getBoundingClientRect().height ?? 0) >= 44, null, { timeout: 5000 }).catch(() => {})
    const btn = await m.page.locator('.rp-actions button').first().boundingBox()
    ok(btn && btn.height >= 44, `${width}px manager: the action buttons are full touch targets`)
    ok(await m.page.evaluate(() => getComputedStyle(document.querySelector('.rp-actions')).position === 'sticky'), `${width}px manager: the action bar stays in reach (sticky)`)
    await shot(m.page, `manager-locked-${width}`)
    await m.page.locator('.rp-lock button').click()
    await m.page.locator('.rp-lock').waitFor({ state: 'detached', timeout: 10000 })
    ok(m.calls.includes('route_plan_recall'), `${width}px manager: "take back" calls route_plan_recall`)
    ok(!(await m.page.locator('input[type=number]').first().isDisabled()), `${width}px manager: after taking back the plan can be changed`)
    await m.page.locator('.rp-history summary').click()
    ok(await m.page.locator('.rp-history li').count() === 2, `${width}px manager: the history lists the day's steps`)
    await shot(m.page, `manager-draft-${width}`)
    ok(m.errors.length === 0, `${width}px manager: no page errors ${m.errors.join(' | ')}`)
    await m.ctx.close()

    // ---- zonal manager: the same sent plan, not locked, approve and send back
    const z = await open(browser, { width, height: 820 }, 'zonal', '/app/routes?tab=plan&hub=h1')
    await z.page.locator('.rp-flow').waitFor({ timeout: 15000 })
    ok(await z.page.locator('.rp-lock').count() === 0, `${width}px zonal: no lock for the approver`)
    ok(await z.page.getByRole('button', { name: /^অনুমোদন$/ }).isVisible() && await z.page.getByRole('button', { name: /ফেরত দিন/ }).isVisible(), `${width}px zonal: approve and send back`)
    ok(await noSideScroll(z.page), `${width}px zonal: no sideways scroll`)
    await shot(z.page, `zonal-sent-${width}`)
    ok(z.errors.length === 0, `${width}px zonal: no page errors ${z.errors.join(' | ')}`)
    await z.ctx.close()

    // ---- rider: today's plan gives a second route (backup cover)
    const r = await open(browser, { width, height: 820 }, 'rider', '/app/staff', 'approved')
    await r.page.locator('.sp-tag').first().waitFor({ timeout: 15000 })
    ok(/ব্যাকআপ/.test(await r.page.locator('.sp-tag').first().innerText()), `${width}px rider: the covered route is marked "backup today"`)
    ok(await noSideScroll(r.page), `${width}px rider: no sideways scroll`)
    await r.page.locator('.sp-tag').first().scrollIntoViewIfNeeded()
    await shot(r.page, `rider-backup-${width}`)
    ok(r.errors.length === 0, `${width}px rider: no page errors ${r.errors.join(' | ')}`)
    await r.ctx.close()
  }
  console.log(`\n${passed} checks passed`)
} finally {
  await browser.close(); srv.kill()
}
