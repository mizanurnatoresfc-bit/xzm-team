// DE-R01: global Hub/Zone selector in the app header, no selector inside Data Entry pages, assignment rules — checked in a real browser against the local demo database
// (real RLS, real data_entry_* functions, every migration including DE-02). Not the staging DEMO Hub: see README.md.
// Set-up: xzm_demo with every migration + helpers + seed.sql, `vite build --outDir dist-demo`. Run:
//   PGHOST=… PGPORT=… PGUSER=postgres PGDATABASE=xzm_demo CHROME=/opt/pw-browsers/chromium node scripts/role-demo/de03.mjs
// The run changes the (throwaway) database: use a fresh xzm_demo each time.
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { rest, sql, end } from './gw.mjs'
const WEB = new URL('../../web/', import.meta.url).pathname
const { chromium } = createRequire(WEB)('playwright')
const OUT = process.env.OUT || WEB + 'role-demo-out/der01/'
mkdirSync(OUT, { recursive: true })
const PORT = Number(process.env.PORT || 4193), BASE = `http://localhost:${PORT}`
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const server = spawn('npx', ['vite', 'preview', '--outDir', WEB + 'dist-demo', '--port', String(PORT), '--strictPort'], { cwd: WEB, stdio: 'ignore' })
process.on('exit', () => { try { server.kill() } catch { /* already gone */ } })
for (let i = 0; i < 40; i++) { try { if ((await fetch(BASE)).ok) break } catch { /* not up yet */ } await new Promise(r => setTimeout(r, 250)) }

let fails = 0
const results = []
const check = (ok, what, detail = '') => { if (!ok) fails++; results.push({ ok, what, detail }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? '  [' + detail + ']' : ''}`) }

const one = async (text, params) => (await sql(text, params)).rows[0]
const tid = async name => (await one(`select tests.id($1) as id`, [name])).id
// Run statements as a signed-in user (the same way the app's requests are answered).
const asUser = async (userId, statements) => sql(`begin; select set_config('request.jwt.claims', '${JSON.stringify({ sub: userId, role: 'authenticated' })}', true); set local role authenticated; ${statements}; commit;`)

function errs0(...ss) { return ss.every(x => x.errs.length === 0) }
let CTX_EXTRA = {}   // set below to imitate the Android app's WebView (mobile, touch, Android user agent)
async function open(browser, who, viewport, lang, hubId) {
  const u = await one(`select u.id, u.email, u.raw_user_meta_data->>'full_name' as name from auth.users u where u.id = tests.id($1)`, [who])
  const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, role: 'authenticated', exp: 4102444800, email: u.email })}.sig`
  const user = { id: u.id, email: u.email, user_metadata: { full_name: u.name }, app_metadata: {}, aud: 'authenticated', role: 'authenticated' }
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user }
  const ctx = await browser.newContext({ viewport, locale: lang === 'en' ? 'en-US' : 'bn-BD', timezoneId: 'Asia/Dhaka', ...CTX_EXTRA })
  await ctx.addInitScript(([s, k, h, l]) => { localStorage.setItem('sb-xzmdemo-auth-token', s); localStorage.setItem('xzm_lang', l); if (h) localStorage.setItem(k, h) }, [JSON.stringify(session), `xzm_work_hub:${u.id}`, hubId ?? '', lang])
  await ctx.route(/fonts\.(googleapis|gstatic)|cdn\.jsdelivr\.net|openstreetmap\.org|project-osrm\.org/, r => r.abort())
  const calls = []
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': 'content-range' }
  await ctx.route(/xzmdemo\.supabase\.co/, async r => {
    const req = r.request(), url = req.url(), method = req.method()
    if (method === 'OPTIONS') return r.fulfill({ status: 200, headers: cors })
    const j = (status, d, h = {}) => r.fulfill({ status, contentType: 'application/json', headers: { ...cors, ...h }, body: d === null ? '' : JSON.stringify(d) })
    if (url.includes('/auth/v1/user')) return j(200, user)
    if (url.includes('/auth/v1/token')) return j(200, session)
    if (url.includes('/auth/v1/')) return j(200, {})
    if (url.includes('/storage/v1/') || url.includes('/functions/v1/')) return j(404, { error: 'not in demo' })
    if (url.includes('/rest/v1/')) {
      const out = await rest(method, url, req.headers(), req.postData(), u.id)
      if (url.includes('/rpc/')) calls.push({ fn: new URL(url).pathname.split('/rpc/')[1], status: out.status })
      return j(out.status, out.json, out.headers)
    }
    return r.abort()
  })
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', e => errs.push('crash: ' + String(e).slice(0, 200)))
  page.on('console', m => { if (m.type() === 'error' && !/WebSocket|ERR_FAILED|ERR_NAME|Failed to load resource|net::/.test(m.text())) errs.push('console: ' + m.text().slice(0, 200)) })
  return { ctx, page, calls, errs, user }
}
// ---------------------------------------------------------------- fixture
const A1 = await tid('hub_a1'), A2 = await tid('hub_a2'), B1 = await tid('hub_b1'), zoneA = await tid('zone_a')
const zonal = await tid('zonal_a'), mgrUser = await tid('hub_mgr')
const today = (await one(`select private.wf_today()::text as d`)).d
await sql(`
  insert into tests.ids values ('mgr_head', (select id from public.employees where profile_id = tests.id('hub_mgr')));
  insert into public.role_permissions (role_id, permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p where r.code = 'zonal_manager' and p.code = 'data_entry.team.edit' on conflict do nothing;`)
// Data Entry team: Rahim (rider_login) and Jamal in hub A1, Babul in hub A2 (same zone)
const rahim = await tid('e_staff'), jamal = await tid('e_r2'), babul = await tid('e_r4')
await asUser(zonal, `select public.data_entry_team_save('${zoneA}', '${rahim}', '${A1}', '{}', true, null);
  select public.data_entry_team_save('${zoneA}', '${jamal}', '${A1}', '{}', true, null);
  select public.data_entry_team_save('${zoneA}', '${babul}', '${A2}', '{}', true, null)`)
const rahimMember = (await one(`select id, revision from public.data_entry_team_members where employee_id = $1`, [rahim]))
console.log('fixture ready: zone A (hubs A1, A2) with Rahim+Jamal in A1 and Babul in A2; zone B (hub B1) has no Data Entry team')

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
const text = async page => (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ')
const sessions = []
const mk = async (as, width, lang = 'en', hubId = A1) => { const s = await open(browser, as, { width, height: 800 }, lang, hubId); sessions.push({ as, width, ...s }); return s }
const go = async (page, path) => { await page.goto(BASE + path, { waitUntil: 'networkidle' }); await page.waitForTimeout(1200) }
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
const shot = (page, name) => page.screenshot({ path: OUT + name + '.png', fullPage: false })
const widths = [320, 360, 390, 430]
const pages = ['live', 'team', 'targets', 'reports', 'updates', 'performance']
// every <select> inside the page body that is a Hub or Zone chooser
// (the label's own text only; a <label> wrapping a <select> also contains the option texts)
const inPageSelectors = page => page.evaluate(() => [...document.querySelectorAll('main select')]
  .map(s => (s.labels?.[0] ? [...s.labels[0].childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('') : s.getAttribute('aria-label') || '').trim()).filter(t => /^(hub|zone|হাব|জোন)$/i.test(t)))
const headerBox = page => page.evaluate(() => {
  const out = {}
  for (const k of ['.work-zone-select', '.work-hub-select']) { const e = document.querySelector('header ' + k); if (e) { const r = e.getBoundingClientRect(); out[k] = { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right } } }
  const m = document.querySelector('header .menu-btn'); if (m) { const r = m.getBoundingClientRect(); out.menu = { y: r.y, h: r.height } }
  return out
})
const markOf = page => page.evaluate(() => document.querySelector('header .work-hub-select option:checked')?.textContent ?? '')

// ---- A. Zonal Manager (zone A): every Data Entry page at 320–430 px
for (const w of widths) {
  const { page, errs } = await mk('zonal_a', w)
  const bad = []
  for (const p of pages) {
    await go(page, '/app/data-entry/' + p)
    const t = await text(page)
    const sel = await inPageSelectors(page)
    if (await overflow(page)) bad.push(p + ':overflow')
    if (sel.length) bad.push(p + ':in-page selector ' + sel.join('/'))
    if (!/🟡 Hub: Hub A1/.test(t)) bad.push(p + ':no scope line')
    if (await page.locator('header .work-hub-select').count() !== 1 || await page.locator('main .work-hub-select').count() !== 0) bad.push(p + ':header selector count')
  }
  check(bad.length === 0, `A1 ${w}px: all six Data Entry pages — one selector in the header, none in the page, scope line shown, no sideways scrolling`, bad.join(', '))
  check((await markOf(page)).startsWith('🟡') && (await markOf(page)).includes('Hub A1'), `A2 ${w}px: the header marks the current hub with a small yellow dot`, await markOf(page))
  const box = await headerBox(page)
  check(!box['.work-zone-select'] && box['.work-hub-select'] && box['.work-hub-select'].r <= w + 1 && box['.work-hub-select'].w >= 70 && box['.work-hub-select'].h >= 36, `A3 ${w}px: one zone only, so only the hub selector shows, fully inside the screen and tappable`, JSON.stringify(box['.work-hub-select']))
  const title = await page.evaluate(() => { const e = document.querySelector('header .top-title'); return e ? Math.round(e.getBoundingClientRect().width) : -1 })
  console.log(`     (${w}px: page title width ${title}px)`)
  check(title >= 60, `A5 ${w}px: the page title keeps at least 60px next to the header icons`, `${title}px`)
  check(errs.length === 0, `A4 ${w}px: no script errors`, errs.join(' | '))
  if (w === 320 || w === 430) await shot(page, `A-live-${w}`)
}

// ---- B. Changing the hub in the header changes every Data Entry page (no reload, no page selector)
{
  const { page, errs } = await mk('zonal_a', 360, 'en', '')   // nothing saved: the header starts on the first hub; later choices must persist across full loads
  await go(page, '/app/data-entry/live')
  let t = await text(page)
  check(/Rahim Rider/.test(t) && /Jamal Rider/.test(t) && !/Babul Rider/.test(t), 'B1 Live Control for hub A1 lists its own workers (Rahim, Jamal) and not hub A2’s (Babul)')
  const hubIds = await page.locator('header .work-hub-select option').evaluateAll(o => o.map(x => x.value))
  check(hubIds.includes(A1) && hubIds.includes(A2) && !hubIds.includes(B1), 'B2 the header lists the zone manager’s own hubs only (A1, A2; not zone B)')
  await page.locator('header .work-hub-select').selectOption(A2)
  await page.waitForTimeout(1500)
  t = await text(page)
  check(/🟡 Hub: Hub A2/.test(t) && /Babul Rider/.test(t) && !/Rahim Rider/.test(t), 'B3 after switching to hub A2 in the header, Live Control shows Hub A2 and Babul (Rahim is gone)')
  check((await markOf(page)).startsWith('🟡') && (await markOf(page)).includes('Hub A2'), 'B4 the yellow mark moves to hub A2 in the header', await markOf(page))
  const bad = []
  for (const p of ['team', 'targets', 'reports', 'updates', 'performance']) {
    await go(page, '/app/data-entry/' + p)           // a full load: the saved working hub must persist
    if (!/🟡 Hub: Hub A2/.test(await text(page))) bad.push(p)
  }
  check(bad.length === 0, 'B5 the other five pages follow the header hub (A2) after navigation and reload', bad.join(','))
  await go(page, '/app/data-entry/team')
  t = await text(page)
  check(/Babul Rider/.test(t) || /Team and duties/.test(t), 'B6 Team and duties still loads for the zone (members of the whole zone)')
  check(errs.length === 0, 'B7 no script errors while switching hubs', errs.join(' | '))
  // a header hub the zone manager cannot manage here (another zone) must not crash; the page says it shows the first hub instead
  const odd = await mk('zonal_a', 360, 'en', B1)
  await go(odd.page, '/app/data-entry/live')
  const to = await text(odd.page)
  check(/Hub: Hub A1/.test(to) && /change it in the header/.test(to) && odd.errs.length === 0, 'B8 a saved hub outside the zone: the page shows the first hub with a plain note, no crash', odd.errs.join(' | '))
}

// ---- C. Admin (all zones): zone + hub selectors in the header, zone drives the hub list
for (const w of [320, 430, 1366]) {
  const { page, errs } = await mk('admin', w, 'en', A1)
  await go(page, '/app/data-entry/team')
  const box = await headerBox(page)
  const z = box['.work-zone-select'], h = box['.work-hub-select']
  check(!!z && !!h, `C1 ${w}px: admin sees both a Zone and a Hub selector in the header`)
  const inside = z && h && z.r <= w + 1 && h.r <= w + 1 && z.x >= 0 && h.x >= 0
  check(!!inside && z.w >= 70 && h.w >= 70 && (w > 640 || (Math.abs(z.y - h.y) < 2 && z.y > (box.menu?.y ?? 0) + (box.menu?.h ?? 0) - 4)), `C2 ${w}px: both selectors fit the screen${w <= 640 ? ' on their own second row, side by side' : ' inside the header row'}`, JSON.stringify({ z, h }))
  check(!(await overflow(page)) && (await inPageSelectors(page)).length === 0, `C3 ${w}px: no sideways scrolling and no selector inside the page`)
  const headH = await page.evaluate(() => Math.round(document.querySelector('header.top').getBoundingClientRect().height))
  console.log(`     (${w}px admin: header height ${headH}px)`)
  if (w <= 640) check(headH <= 118, `C3b ${w}px: the two-row header is at most 118px tall (sticky bars below it are set to 118px)`, `${headH}px`)
  if (w === 430) {
    const zoneNames = await page.locator('header .work-zone-select option').allTextContents()
    check(zoneNames.length === 2 && zoneNames.includes('Zone A') && zoneNames.includes('Zone B'), 'C4 the zone list shows both zones by name', zoneNames.join(','))
    await page.locator('header .work-zone-select').selectOption(await tid('zone_b'))
    await page.waitForTimeout(1500)
    const hubIdsB = await page.locator('header .work-hub-select option').evaluateAll(o => o.map(x => x.value))
    check(hubIdsB.length === 1 && hubIdsB[0] === B1 && (await markOf(page)).startsWith('🟡') && (await markOf(page)).includes('Hub B1'), 'C5 choosing Zone B in the header opens its hub (B1) with the yellow mark; the hub list is only that zone’s', JSON.stringify(hubIdsB))
    const tb = await text(page)
    check(/🟡 Hub: Hub B1/.test(tb) && /no team members yet/.test(tb), 'C6 the Team page follows: Hub B1 of Zone B (no team yet)')
    await page.locator('header .work-zone-select').selectOption(await tid('zone_a'))
    await page.waitForTimeout(1500)
    check((await markOf(page)).includes('Hub A1') || (await markOf(page)).includes('Hub A2'), 'C7 going back to Zone A opens a hub of Zone A', await markOf(page))
  }
  check(errs.length === 0, `C8 ${w}px: no script errors`, errs.join(' | '))
  await shot(page, `C-admin-team-${w}`)
}

// ---- D. Assignment rules: a Manager post alone gives no Data Entry access; only an appointment does (existing appoint/revoke Head)
{
  const { page, errs } = await mk('hub_mgr', 360)
  await go(page, '/app/staff')
  let t = await text(page)
  const side = await page.evaluate(() => document.querySelector('aside')?.innerText ?? '')
  check(!/Data Entry Head/.test(t) && !/Today’s data entry/.test(t) && !/Data Entry/.test(side), 'D1 Hub Manager (not appointed): no Data Entry menu, no Head box, no Data Entry card')
  await go(page, '/app/data-entry/live')
  t = await text(page)
  check(!/Live control/.test(t.replace(/Data Entry/g, '')) || /not allowed|permission|No access|access/i.test(t), 'D2 Hub Manager opening the Data Entry address directly gets no Data Entry page', t.slice(0, 120))
  const refused = await asUser(mgrUser, `select public.data_entry_shift_control('${A1}', null)`).then(() => 'ALLOWED', e => String(e.message || e).slice(0, 60))
  check(/permission|required|not allowed|42501/i.test(refused) || refused !== 'ALLOWED', 'D3 the database refuses the Hub Manager’s Data Entry control call', refused)
  // the Zone Manager appoints him Head of A1 (verify reports only) with the existing function
  const mgrEmp = await tid('mgr_head')
  await asUser(zonal, `select public.data_entry_shift_action('${A1}', '${today}', 'appoint_head', '{"employee_id":"${mgrEmp}","verify_reports":true,"assign_duties":false}')`)
  await go(page, '/app/staff')
  t = await text(page)
  check(/Data Entry Head/.test(t), 'D4 after the appointment the Hub Manager sees the Data Entry Head box on his own panel')
  await page.getByText('Data Entry Head', { exact: true }).first().click().catch(() => {})
  await page.waitForTimeout(1500)
  t = await text(page)
  const hs = await page.evaluate(() => [...document.querySelectorAll('main details[open] select')].map(s => (s.labels?.[0] ? [...s.labels[0].childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('') : '').trim()).filter(x => /^(hub|zone)$/i.test(x)))
  check(/🟡 Hub: Hub A1/.test(t) && hs.length === 0, 'D5 the Head box shows only the appointed hub (A1) as plain text, no Hub selector', hs.join(','))
  const a2 = await asUser(mgrUser, `select public.data_entry_shift_control('${A2}', null)`).then(() => 'ALLOWED', e => 'refused')
  check(a2 === 'refused', 'D6 the appointment covers hub A1 only: hub A2 is refused')
  const team = await asUser(mgrUser, `select public.data_entry_team_save('${zoneA}', '${rahim}', '${A1}', '{}', true, null)`).then(() => 'ALLOWED', e => 'refused')
  check(team === 'refused', 'D7 a Head cannot add or remove Data Entry employees (team_save refused)')
  await asUser(zonal, `select public.data_entry_shift_action('${A1}', '${today}', 'revoke_head', '{}')`)
  await go(page, '/app/staff')
  t = await text(page)
  check(!/Data Entry Head/.test(t), 'D8 after the Zone Manager revokes, the Head box is gone at once')
  check(errs.length === 0, 'D9 no script errors', errs.join(' | '))
}

// ---- E. Staff: only an assigned worker gets the Data Entry card of the assigned hub
{
  const { page, errs } = await mk('rider_login', 360)
  await go(page, '/app')
  let t = await text(page)
  check(/Today’s data entry/.test(t) && /Hub A1/.test(t), 'E1 assigned worker (Rahim): Data Entry card for hub A1')
  check(!(await overflow(page)), 'E2 360px: staff panel does not scroll sideways')
  await asUser(zonal, `select public.data_entry_team_save('${zoneA}', '${rahim}', '${A1}', '{}', false, ${rahimMember.revision})`)
  await go(page, '/app')
  t = await text(page)
  check(!/Today’s data entry/.test(t), 'E3 after the Zone Manager removes him from Data Entry, the card is gone')
  const kamal = await tid('e_r3')
  check((await one(`select count(*)::int as n from public.data_entry_team_members where employee_id = $1`, [kamal])).n === 0, 'E4 an employee who was never assigned has no Data Entry membership (no card, no access)')
  check(errs.length === 0, 'E5 no script errors', errs.join(' | '))
}

// ---- F. Android app (WebView-like: Android user agent, touch, device pixel ratio 2.75). The Android app loads the same web build from the site.
CTX_EXTRA = { isMobile: true, hasTouch: true, deviceScaleFactor: 2.75, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36' }
for (const w of [360, 412]) {
  const z = await mk('zonal_a', w, 'bn')
  await go(z.page, '/app/data-entry/live')
  const tz = await text(z.page)
  check(/🟡 হাব: Hub A1/.test(tz) && (await inPageSelectors(z.page)).length === 0 && !(await overflow(z.page)), `F1 Android ${w}px, Bengali: Data Entry Live Control follows the header hub, no selector in the page, no sideways scrolling`)
  await z.page.locator('header .work-hub-select').selectOption(A2)
  await z.page.waitForTimeout(1500)
  check(/🟡 হাব: Hub A2/.test(await text(z.page)), `F2 Android ${w}px: switching the hub in the header changes the page`)
  const ad = await mk('admin', w, 'bn')
  await go(ad.page, '/app/data-entry/team')
  const bx = await headerBox(ad.page)
  check(!!bx['.work-zone-select'] && !!bx['.work-hub-select'] && bx['.work-hub-select'].r <= w + 1 && bx['.work-zone-select'].h >= 40, `F3 Android ${w}px: the admin sees Zone and Hub selectors in the header, fitting the screen`, JSON.stringify(bx))
  await ad.page.locator('header .work-zone-select').tap()
  check(errs0(z, ad), `F4 Android ${w}px: no script errors`, [...z.errs, ...ad.errs].join(' | '))
}
CTX_EXTRA = {}

const calls = sessions.flatMap(s => s.calls)
const bad = calls.filter(c => c.status >= 400 && !/data_entry_(shift_control|team_save)/.test(c.fn))
check(bad.length === 0, 'Z1 every request the browser made was answered without error (the refused Hub Manager attempts are made by SQL, not by the page)', `${calls.length} calls; ${bad.map(b => b.fn + ':' + b.status).join(',')}`)
check(sessions.every(s => s.errs.length === 0), 'Z2 no script errors in any session', sessions.flatMap(s => s.errs).join(' | '))
writeFileSync(OUT + 'der01-report.json', JSON.stringify({ results, rpcCalls: calls.length }, null, 2))
console.log(`\n${results.filter(r => r.ok).length}/${results.length} checks passed, ${fails} failed. Screenshots and der01-report.json in ${OUT}`)
await browser.close(); await end()
process.exit(fails ? 1 : 0)
