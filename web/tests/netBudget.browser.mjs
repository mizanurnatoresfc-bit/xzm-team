// P0 performance (staging, 13 Dec 2026) — how many database API requests and Realtime subscriptions one browser tab makes.
// What happened: every page load fired about 50 REST calls, every tab polled every minute (also while hidden and while the
// database was down) and every signed-in tab held live subscriptions; the smallest database could not keep up.
// This test opens the built app in a real browser with the database answers faked, as each of the five DEMO roles, and counts:
//   first    — a fresh sign-in: the first page of the tab;
//   reloads  — four more full page loads in the same tab (how the release tests move: every step is a page load);
//   idle     — 10 minutes on screen, nobody touching it;
//   hidden   — 10 minutes with the tab in the background;
//   down     — 10 minutes on screen while the API answers 503.
// The same file measures any build: DIST=<folder with a built app> LABEL=before node tests/netBudget.browser.mjs
// (that is how the "before" column of docs/P0_PERFORMANCE_REPORT.md was taken from main). OUT=<file> writes the numbers as JSON.
// Without DIST it builds this checkout and checks the budgets at the end of this file.
// Run:  npm run test:netbudget
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)('playwright')

const PORT = Number(process.env.PORT ?? 4191), BASE = `http://127.0.0.1:${PORT}`, KEY = 'sb-xzmrider-auth-token'
const DIST = process.env.DIST ?? 'node_modules/.rider-dist', LABEL = process.env.LABEL ?? 'this build'
const env = { ...process.env, VITE_SUPABASE_URL: 'https://xzmrider.supabase.co', VITE_SUPABASE_ANON_KEY: 'demo' }
const run = (args) => new Promise((ok, no) => spawn('npx', args, { env, stdio: 'inherit' }).on('exit', c => c ? no(new Error(args.join(' '))) : ok()))
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const sleep = ms => new Promise(r => setTimeout(r, ms))

// The permission codes the five staging DEMO accounts hold (public.my_permissions(), 14 Dec 2026), scope as on staging.
const ZONAL = 'da.report.view da.sheet.view data_entry.team.edit hk.expense.view hr.application.approve hr.application.create hr.application.view hr.attendance_gap.approve hr.attendance_gap.view hr.attendance.configure hr.attendance.view hr.company_format.view hr.duty.edit hr.duty.view hr.employee_sensitive.view hr.employee.archive hr.employee.view hr.leave.approve hr.leave.view hr.profile_field.configure hr.request.approve hr.request.create hr.request.view hr.status.edit hr.transfer.edit issue.issue.approve issue.issue.create issue.issue.view nodi.assistant.view notice.board.create notice.board.view office.asset.view office.bill.view office.property.view ops.delivery.view ops.expense.view ops.issue.view ops.merchant.view ops.parcel.view ops.pickup.view ops.report.view ops.route_plan.view ops.route_setting.view ops.route.view ops.staff_daily.view org.department.view org.hub.edit org.hub.view org.organization.view org.position.view org.zone.view sorting.center.view sorting.parcel.view sorting.report.view sorting.staff.view system.list_tools.view vehicle.log.view vehicle.vehicle.view zonal.dashboard.view zonal.hub_metric.view zonal.hub_ops.view zonal.planning.view zonal.pulse.manage zonal.report.view zonal.task.view zonal.visit.view'
const HUB = 'da.report.view da.sheet.create da.sheet.view hk.expense.approve hk.expense.view hr.application.create hr.application.view hr.attendance_gap.view hr.attendance.create hr.attendance.edit hr.attendance.view hr.duty.edit hr.duty.view hr.employee_profile.edit hr.employee.view hr.leave.approve hr.leave.create hr.leave.view hr.request.create hr.request.view issue.issue.approve issue.issue.create issue.issue.view nodi.assistant.view notice.board.create notice.board.view office.asset.view office.bill.view office.property.view ops.cash.view ops.delivery.view ops.expense.view ops.issue.view ops.merchant.view ops.parcel.view ops.pickup_as_hub_manager.create ops.pickup.view ops.report.view ops.route_plan.view ops.route.view ops.staff_daily.edit ops.staff_daily.view org.department.view org.hub.view org.organization.view org.position.view org.zone.view sorting.center.view sorting.parcel.view sorting.staff.view system.list_tools.view system.user_hub.create vehicle.log.view vehicle.vehicle.view zonal.hub_metric.view zonal.report.view zonal.task.view'
const ROLES = [
  { key: 'super', label: 'Super Admin (1@xzm.com)', scope: 'global', isSuper: true, codes: 'system.list_mark.edit system.list_tools.view system.list_view.configure' },
  { key: 'zonal', label: 'Zonal Manager (2@xzm.com)', scope: 'zone', codes: ZONAL },
  { key: 'hub', label: 'Hub Manager (3@xzm.com)', scope: 'hub', codes: HUB },
  { key: 'staff', label: 'Staff (4@xzm.com)', scope: 'hub', codes: 'hk.expense.view ops.issue.create org.hub.view org.organization.view system.list_mark.edit system.list_tools.view system.list_view.configure' },
  { key: 'rider', label: 'Rider (5@xzm.com)', scope: 'hub', codes: 'hk.expense.view ops.delivery.create ops.expense.create ops.issue.create ops.merchant.view ops.pickup_as_rider.create ops.rider_handover.create ops.route_plan_own.view ops.route.view org.hub.view org.organization.view system.list_mark.edit system.list_tools.view system.list_view.configure' },
]
const PAGES = ['/app/notifications', '/app/staff', '/app/hub-registers', '/app']   // the four further page loads

async function measure(browser, role) {
  const uid = 'u-' + role.key
  const user = { id: uid, email: `${role.key}@xzm.com`, user_metadata: { full_name: role.label }, app_metadata: {}, aud: 'authenticated', role: 'authenticated' }
  const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: uid, role: 'authenticated', exp: 4102444800, email: user.email })}.sig`
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user }
  const grants = role.codes.split(' ').map(c => ({ permission_code: c, scope_type: role.scope, zone_id: role.scope === 'zone' ? 'z1' : null, hub_id: role.scope === 'hub' ? 'h1' : null, is_super: !!role.isSuper }))

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', locale: 'bn-BD', timezoneId: 'Asia/Dhaka' })
  await ctx.clock.install()   // the minutes of the idle / hidden / down phases are stepped, not waited
  await ctx.addInitScript(({ k, v }) => localStorage.setItem(k, v), { k: KEY, v: JSON.stringify(session) })
  await ctx.route(/fonts\.(googleapis|gstatic)|cdn\.jsdelivr\.net|openstreetmap/, r => r.abort())

  let phase = 'first', down = false, lastAt = Date.now()
  const rest = {}, top = {}
  const live = { sockets: 0, joins: 0, leaves: 0, open: new Map() }   // open: the subscriptions of the page on screen (a page load starts a new socket)
  await ctx.route(/xzmrider\.supabase\.co/, async r => {
    const req = r.request(), u = new URL(req.url()), m = req.method()
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' }
    if (m === 'OPTIONS') return r.fulfill({ status: 200, headers: cors })
    const j = (d, status = 200) => r.fulfill({ status, contentType: 'application/json', headers: { ...cors, 'content-range': '0-0/3' }, body: JSON.stringify(d) })
    if (u.pathname.startsWith('/auth/v1/user')) return j(user)
    if (u.pathname.startsWith('/auth/v1/')) return j(session)
    if (!u.pathname.startsWith('/rest/v1/')) return j({})
    const name = u.pathname.slice('/rest/v1/'.length)
    rest[phase] = (rest[phase] ?? 0) + 1
    ;(top[phase] ??= {})[`${m} ${name}`] = (top[phase][`${m} ${name}`] ?? 0) + 1
    lastAt = Date.now()
    if (down) return j({ code: 'PGRST003', message: 'Timed out acquiring connection from connection pool.' }, 503)
    if (name === 'rpc/my_permissions') return j(grants)
    if (name === 'rpc/my_employee_id') return j('e1')
    if (name === 'rpc/wf_pending_counts') return j({ today: '2026-12-14', open: true, mine: { missing_days: 0, returned_days: 0, waiting_days: 0, applications_pending: 0, ops_expected: false, ops_submitted_today: false, catch_up_until: null }, manage: role.key === 'hub' ? { marks_waiting: 0, applications_pending: 0, ops_missing_today: 0 } : null })
    if (name === 'rpc/employee_mgmt_access') return j({ employee_id: 'e1', view: 'staff', categories: ['staff', 'official'], pages: {}, scope: { global: false, zone_ids: [], hub_ids: [], hubs: [] }, can: {} })
    if (name.startsWith('rpc/')) return j(null)
    if (m === 'HEAD') return r.fulfill({ status: 200, headers: { ...cors, 'content-range': '0-0/3' } })
    if (name === 'hubs') return j([{ id: 'h1', code: 'DEMO-HUB', name: 'DEMO Hub', name_bn: null, zone_id: 'z1', archived_at: null }])
    if (name === 'zones') return j([{ id: 'z1', code: 'DEMO', name: 'DEMO Zone', archived_at: null }])
    if (name === 'employees') return j([{ id: 'e1', employee_code: '5005', full_name: role.label, mobile: null, hub_id: 'h1', zone_id: 'z1', position_id: 'p1', status: 'active', profile_id: uid }])
    return j([])
  })
  // Realtime: a small stand-in for the server, enough for the client to believe its subscriptions are on.
  await ctx.routeWebSocket(/xzmrider\.supabase\.co\/realtime/, ws => {
    live.sockets++
    const mine = new Map(); live.open = mine   // the previous page's socket went with that page
    ws.onMessage(raw => {
      let msg; try { msg = JSON.parse(String(raw)) } catch { return }
      const arr = Array.isArray(msg)
      const [joinRef, ref, topic, event, payload] = arr ? msg : [msg.join_ref, msg.ref, msg.topic, msg.event, msg.payload]
      const reply = response => ws.send(JSON.stringify(arr
        ? [joinRef, ref, topic, 'phx_reply', { status: 'ok', response }]
        : { topic, event: 'phx_reply', payload: { status: 'ok', response }, ref, join_ref: joinRef }))
      if (event === 'phx_join') {
        const pc = payload?.config?.postgres_changes ?? []
        live.joins++; mine.set(topic, pc.length)
        return reply({ postgres_changes: pc.map((b, i) => ({ ...b, id: i + 1 })) })
      }
      if (event === 'phx_leave') { live.leaves++; mine.delete(topic) }
      reply({})
    })
  })

  const page = await ctx.newPage()
  const quiet = async (max = 15000) => { const t = Date.now(); lastAt = Date.now(); while (Date.now() - t < max && Date.now() - lastAt < 2500) await sleep(200) }
  const minutes = async n => { for (let i = 0; i < n * 2; i++) { await page.clock.runFor(30_000); await sleep(150) } }
  const subs = () => ({ channels: live.open.size, tables: [...live.open.values()].reduce((a, b) => a + b, 0) })
  const show = hidden => page.evaluate(h => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') })
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)

  await page.goto(BASE + '/app'); await quiet()
  const out = { first: rest.first ?? 0, subsOnScreen: subs() }
  phase = 'reloads'
  for (const p of PAGES) { await page.goto(BASE + p); await quiet() }
  out.reloads = rest.reloads ?? 0
  out.perReload = Math.round((out.reloads / PAGES.length) * 10) / 10
  phase = 'idle'; await minutes(10); out.idle = rest.idle ?? 0
  phase = 'hidden'; await show(true); await minutes(10); out.hidden = rest.hidden ?? 0; out.subsHidden = subs()
  phase = 'back'; await show(false); await quiet(6000); out.back = rest.back ?? 0; out.subsBack = subs()
  phase = 'down'; down = true; await minutes(10); out.down = rest.down ?? 0
  out.sockets = live.sockets; out.joins = live.joins
  out.top = Object.fromEntries(Object.entries(top).map(([k, v]) => [k, Object.entries(v).sort((a, b) => b[1] - a[1]).slice(0, 8)]))
  await ctx.close()
  return out
}

if (!process.env.DIST && !process.env.SKIP_BUILD) await run(['vite', 'build', '--outDir', DIST])
// a server left over on this port would be measured in place of this build
if (await fetch(BASE).then(r => r.ok, () => false)) { console.error(`FAIL port ${PORT} is already in use: stop that server or set PORT`); process.exit(1) }
const srv = spawn('npx', ['vite', 'preview', '--outDir', DIST, '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { env, stdio: 'ignore' })
for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break } catch { /* starting */ } await sleep(500) }
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
const result = {}
try {
  for (const role of ROLES) {
    const r = result[role.key] = await measure(browser, role)
    console.log(`${LABEL} | ${role.label}: first ${r.first}, reload ${r.perReload} each (${r.reloads}/4), idle 10 min ${r.idle}, hidden 10 min ${r.hidden}, back ${r.back}, down 10 min ${r.down}`
      + ` | live: ${r.subsOnScreen.channels} channels / ${r.subsOnScreen.tables} tables on screen, ${r.subsHidden.channels} / ${r.subsHidden.tables} hidden, ${r.subsBack.channels} / ${r.subsBack.tables} back`)
  }
  if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify({ label: LABEL, result }, null, 1))
  if (!process.env.DIST) {
    // Budgets for this checkout. Measured with this file on 13 Dec 2026 (five roles, lowest – highest):
    //                       main before the fix      this change
    //   first page          37 – 57                  28 – 49
    //   further page load   38 – 42                  24 – 29
    //   10 min on screen    62 – 122                 57 – 117   (the pages' own once-a-minute refresh: kept as it was)
    //   10 min hidden       40 – 90                  0
    //   10 min of 503       187 – 393                34 – 65
    //   live tables         2 – 4, kept when hidden  1 – 3, none when hidden
    // The budgets leave room above what the fixed build needs: they catch a return of the old habits (a timer that runs in
    // the background or ignores a failing server, a page-frame call asked twice), not a new feature.
    for (const role of ROLES) {
      const r = result[role.key], who = role.label
      assert.ok(r.first <= 55, `${who}: first page of a tab made ${r.first} API requests (budget 55)`)
      assert.ok(r.perReload <= 34, `${who}: a further page load made ${r.perReload} API requests on average (budget 34)`)
      assert.ok(r.idle <= 125, `${who}: 10 idle minutes on screen made ${r.idle} API requests (budget 125)`)
      assert.equal(r.hidden, 0, `${who}: a tab in the background must not ask the API anything (asked ${r.hidden} times in 10 minutes)`)
      assert.ok(r.down <= 90, `${who}: 10 minutes of 503 answers drew ${r.down} more requests (budget 90: background refreshes must back off)`)
      assert.ok(r.subsOnScreen.tables <= 3, `${who}: ${r.subsOnScreen.tables} live table subscriptions on the first page (budget 3)`)
      assert.equal(r.subsHidden.tables, 0, `${who}: a tab in the background keeps no live subscription (${r.subsHidden.tables} kept)`)
      assert.ok(r.subsBack.tables >= 1, `${who}: live updates come back when the tab is on screen again`)
    }
    console.log('\nbudgets ok')
  }
} catch (e) { console.error('FAIL', e.message); process.exitCode = 1 }
finally { await browser.close(); srv.kill(); spawn('pkill', ['-f', `vite preview --outDir ${DIST} --port ${PORT} `], { stdio: 'ignore' }).on('error', () => {}) }
