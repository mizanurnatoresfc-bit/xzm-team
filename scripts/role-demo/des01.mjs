// DE-S01 (Smart Data Entry 2.0 · Part 01): independent attendance, automatic shift opening, 1-2 Heads, levels and
// Basic Target, team-leader rule — checked in a real browser against the local demo database (real RLS, real
// data_entry_* functions, every migration including DE-S01). Not the staging DEMO Hub: see README.md.
// Set-up: xzm_demo with every migration + helpers + seed.sql, `vite build --outDir dist-demo`. Run:
//   PGHOST=… PGPORT=… PGUSER=postgres PGDATABASE=xzm_demo CHROME=/opt/pw-browsers/chromium node scripts/role-demo/des01.mjs
// The run changes the (throwaway) database: use a fresh xzm_demo each time.
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { rest, sql, end } from './gw.mjs'
const WEB = new URL('../../web/', import.meta.url).pathname
const { chromium } = createRequire(WEB)('playwright')
const OUT = process.env.OUT || WEB + 'role-demo-out/des01/'
mkdirSync(OUT, { recursive: true })
const PORT = Number(process.env.PORT || 4195), BASE = `http://localhost:${PORT}`
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const server = spawn('npx', ['vite', 'preview', '--outDir', WEB + 'dist-demo', '--port', String(PORT), '--strictPort'], { cwd: WEB, stdio: 'ignore' })
process.on('exit', () => { try { server.kill() } catch { /* already gone */ } })
for (let i = 0; i < 40; i++) { try { if ((await fetch(BASE)).ok) break } catch { /* not up yet */ } await new Promise(r => setTimeout(r, 250)) }

let fails = 0
const results = []
const check = (ok, what, detail = '') => { if (!ok) fails++; results.push({ ok, what, detail }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? '  [' + detail + ']' : ''}`) }
const one = async (text, params) => (await sql(text, params)).rows[0]
const tid = async name => (await one(`select tests.id($1) as id`, [name])).id
const asUser = async (userId, statements) => sql(`begin; select set_config('request.jwt.claims', '${JSON.stringify({ sub: userId, role: 'authenticated' })}', true); set local role authenticated; ${statements}; commit;`)
const setClock = hhmm => sql(`create or replace function private.data_entry_shift_now() returns timestamptz language sql stable set search_path = '' as $$
  select (private.wf_today() + time '${hhmm}') at time zone 'Asia/Dhaka' $$`)

let CTX_EXTRA = {}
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
      if (url.includes('/rpc/')) calls.push({ fn: new URL(url).pathname.split('/rpc/')[1], status: out.status, body: out.status >= 400 ? JSON.stringify(out.json).slice(0, 160) : '' })
      if (out.status === 204) return r.fulfill({ status: 204, headers: cors })   // a void function: Chromium aborts a 204 that carries a body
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
const A1 = await tid('hub_a1'), A2 = await tid('hub_a2'), zoneA = await tid('zone_a'), zonal = await tid('zonal_a')
const today = (await one(`select private.wf_today()::text as d`)).d
await sql(`
  insert into tests.ids values ('s1_lead_user', tests.make_user('s1.leader@test.local', 'DEMO Team Leader')),
    ('s1_jun_user', tests.make_user('s1.junior@test.local', 'DEMO Junior'));
  insert into tests.ids values
    ('s1_lead', tests.active_employee('DEMO Team Leader', '911', tests.id('hub_a1'), '01711000911', '9110101010', 15000, tests.id('s1_lead_user'))),
    ('s1_jun', tests.active_employee('DEMO Junior', '912', tests.id('hub_a1'), '01711000912', '9120101010', 15000, tests.id('s1_jun_user')));
  select tests.grant_role(tests.id('s1_lead_user'), 'rider', 'hub', null, tests.id('hub_a1')), tests.grant_role(tests.id('s1_jun_user'), 'rider', 'hub', null, tests.id('hub_a1'));
  insert into public.role_permissions (role_id, permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p where r.code = 'zonal_manager' and p.code = 'data_entry.team.edit' on conflict do nothing;
  insert into tests.ids values ('mgr_head', (select id from public.employees where profile_id = tests.id('hub_mgr')));`)
await setClock('18:05')
const emp = { rahim: await tid('e_staff'), jamal: await tid('e_r2'), kamal: await tid('e_r3'), babul: await tid('e_r4'), lead: await tid('s1_lead'), jun: await tid('s1_jun') }
const member = {}
for (const [k, v] of Object.entries(emp)) {
  await asUser(zonal, `select public.data_entry_team_save('${zoneA}', '${v}', '${k === 'babul' ? A2 : A1}', '{}', true, null)`)
  member[k] = (await one(`select id, revision from public.data_entry_team_members where employee_id = $1`, [v]))
}
await asUser(zonal, `select public.data_entry_shift_action('${A1}', '${today}', 'schedule', '{"start_time":"18:00","open_minutes":360,"first_minute":0,"second_minute":90,"third_minute":180,"pickup_only":false,"late_grace":15}');
  select public.data_entry_target_save('${A1}', '${today}', null, 'hub', '{"enabled":true}');
  select public.data_entry_target_save('${A2}', '${today}', null, 'hub', '{"enabled":true}')`)
await sql(`
  insert into public.merchants(code, name, hub_id) values ('S01', 'DEMO Merchant S01', '${A1}');
  insert into public.pickup_consolidations (pickup_date, hub_id, zone_id, merchant_id, trip_no, parcel_count, cod_amount, collection_amount, accepted_submission_id, submission_count, had_conflict, approved_by)
    select '${today}'::date - n, '${A1}', '${zoneA}', (select id from public.merchants where code = 'S01'), 1, 600, 0, 0, gen_random_uuid(), 1, false, '${zonal}' from generate_series(1, 7) n;
  insert into public.attendance_records(employee_id, work_date, status, source) values ('${emp.kamal}', '${today}', 'present', 'manual')`)
console.log(`fixture ready: hub A1 with Rahim, Jamal, Kamal, a team leader and a junior; hub A2 with Babul; day ${today}`)

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
const text = async page => (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ')
const sessions = []
const mk = async (as, width, lang = 'en', hubId = A1) => { const s = await open(browser, as, { width, height: 900 }, lang, hubId); sessions.push({ as, width, ...s }); return s }
const go = async (page, path) => { await page.goto(BASE + path, { waitUntil: 'networkidle' }); await page.waitForTimeout(1500) }
const later = async page => { const b = page.getByRole('button', { name: 'Submit later' }); if (await b.count()) { await b.first().click(); await page.waitForTimeout(400) } }
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
const shot = (page, name) => page.screenshot({ path: OUT + name + '.png', fullPage: true })
const snap = async hub => (await one(`select private.data_entry_target_snapshot($1, $2::date) as s`, [hub, today])).s
const att = async m => (await snap(A1)).workers[m.id].attendance
const dbOne = async (q, p) => (await one(q, p))?.v

// ---- A. Zonal Manager (phone): hub still on the general register; Kamal shows present from the register
let zonalPage
{
  const z = await mk('zonal_a', 360); zonalPage = z
  await go(z.page, '/app/data-entry/live')
  let t = await text(z.page)
  check(/still takes attendance from the general register/.test(t), 'A1 a hub that was not switched still reads the general register (old behaviour kept)')
  check((await att(member.kamal)) === 'present' && (await att(member.rahim)) === 'pending', 'A2 before the switch: Kamal present from the register, Rahim pending')
  await z.page.getByText('Attendance source (Zonal Manager)').click()
  await z.page.getByRole('button', { name: 'Switch on own attendance' }).click()
  await z.page.waitForTimeout(1800)
  t = await text(z.page)
  check(/runs on its own attendance/.test(t) && await dbOne(`select private.data_entry_independent($1) as v`, [A1]), 'A3 the Zonal Manager switches the hub to its own attendance from Live Control',
    JSON.stringify(z.calls.slice(-3)) + ' ' + (t.match(/Data Entry’s own attendance.{0,200}/) || [''])[0])
  check((await att(member.kamal)) === 'present' && await dbOne(`select source as v from private.data_entry_attendance where member_id = $1 and work_date = $2::date`, [member.kamal.id, today]) === 'legacy',
    'A4 switching carries today over (Kamal stays present, marked as carried from the old register)')
  await sql(`insert into public.attendance_records(employee_id, work_date, status, source) values ('${emp.jamal}', '${today}', 'present', 'manual')`)
  check((await att(member.jamal)) === 'pending', 'A5 after the switch a new general-register entry (Jamal) no longer counts')
  check(!(await overflow(z.page)), 'A6 360px: Live Control has no sideways scrolling')
  await shot(z.page, 'A-live-360')
}

// ---- B. Automatic shift opening (the scheduler), then worker self attendance
{
  await setClock('17:59')
  check((await one(`select private.data_entry_open_shifts() as v`)).v === 0, 'B1 17:59 — no shift is opened before the hub start time')
  await setClock('18:00')
  const opened = (await one(`select private.data_entry_open_shifts() as v`)).v
  check(opened === 2, 'B2 18:00 — the scheduler opens the shift of every enabled hub (A1 and A2)', String(opened))
  await zonalPage.page.reload({ waitUntil: 'networkidle' }); await zonalPage.page.waitForTimeout(1500)
  const t = await text(zonalPage.page)
  check(/Opened 6:00 PM/.test(t) || /Opened ৬:০০/.test(t) || /Opened .*automatic/.test(t), 'B3 Live Control shows when the shift opened, by the schedule', (t.match(/Opened[^·]*· automatic/) || [''])[0])
  check((await one(`select private.data_entry_open_shifts() as v`)).v === 0, 'B4 running the scheduler again opens nothing twice')
  await setClock('18:05')
  const r = await mk('rider_login', 360)
  await go(r.page, '/app')
  await later(r.page)
  let tr = await text(r.page)
  check(/My attendance/.test(tr) && /Attendance pending/.test(tr) && await r.page.getByRole('button', { name: 'I am here' }).count() === 1, 'B5 Rahim sees "My attendance" with the "I am here" button (Attendance pending)')
  await shot(r.page, 'B-worker-360')
  await r.page.getByRole('button', { name: 'I am here' }).click()
  await r.page.waitForTimeout(1800)
  tr = await text(r.page)
  check(/My attendance Present · Self/.test(tr) && await r.page.getByRole('button', { name: 'I am here' }).count() === 0, 'B6 one tap at 18:05 = Present (self), and the button is gone', (tr.match(/My attendance[^.]{0,60}/) || [''])[0])
  check((await att(member.rahim)) === 'present' && !(await overflow(r.page)), 'B7 the target engine counts him present; no sideways scrolling')
  await setClock('18:20')
  const j = await mk('s1_jun_user', 360)
  await go(j.page, '/app')
  await later(j.page)
  await j.page.getByRole('button', { name: 'I am here' }).click()
  await j.page.waitForTimeout(1800)
  check(/Late · Self/.test(await text(j.page)) && (await att(member.jun)) === 'late', 'B8 20 minutes after the start (grace 15) the same tap is Late')
  check(r.errs.length === 0 && j.errs.length === 0, 'B9 no script errors for workers', [...r.errs, ...j.errs].join(' | '))
}

// ---- C. Head / Zonal Manager decide attendance from Live Control
{
  const z = zonalPage
  await setClock('18:25')
  await z.page.reload({ waitUntil: 'networkidle' }); await z.page.waitForTimeout(1500)
  await z.page.getByText('Record or change attendance').click()
  const box = z.page.locator('details[open]').filter({ hasText: 'Record or change attendance' })
  await box.locator('select[name=member]').selectOption({ label: 'Kamal Rider' })
  await box.locator('select[name=state]').selectOption('leave')
  await box.getByRole('button', { name: 'Save' }).click()
  await z.page.waitForTimeout(1800)
  check((await att(member.kamal)) === 'leave' && await dbOne(`select source as v from private.data_entry_attendance where member_id = $1 and work_date = $2::date`, [member.kamal.id, today]) === 'zonal',
    'C1 the Zonal Manager records Kamal on leave inside Data Entry (no HR leave needed)')
  const t = await text(z.page)
  check(/Kamal Rider Leave · Zonal Manager/.test(t), 'C2 Live Control lists the state with who decided it', (t.match(/Kamal Rider[^·]{0,30}· [A-Za-z ]+/) || [''])[0])
}

// ---- D. Team page: levels, Basic Target, two Heads
{
  const z = await mk('zonal_a', 390)
  await go(z.page, '/app/data-entry/team')
  await z.page.waitForTimeout(800)
  // level of the team leader through the member dialog
  const row = z.page.locator('li.de-row').filter({ hasText: 'DEMO Team Leader' })
  await row.locator('button.de-kebab').click()
  await z.page.getByRole('menuitem', { name: 'Level, target and rank' }).click()
  await z.page.waitForTimeout(1200)
  await z.page.locator('[role=dialog] select').first().selectOption('team_leader')
  await z.page.waitForTimeout(1800)
  check((await dbOne(`select level as v from public.data_entry_team_members where id = $1`, [member.lead.id])) === 'team_leader', 'D1 the Zonal Manager makes a worker a Team leader from the team list')
  await shot(z.page, 'D-level-dialog-390')
  await z.page.getByRole('button', { name: 'Close', exact: true }).click()
  // level Basic Target (junior)
  await z.page.getByText('Basic Target (junior · senior · team leader)').click()
  const card = z.page.getByTestId('basic-target-junior')
  await card.locator('input[name=working_minutes]').fill('300'); await card.locator('input[name=break_minutes]').fill('30')
  await card.locator('input[name=initial_parcels_per_hour]').fill('50'); await card.locator('input[name=initial_points_per_hour]').fill('100')
  await card.getByRole('button', { name: 'Save' }).click()
  await z.page.waitForTimeout(1800)
  check((await snap(A1)).workers[member.jun.id].working_minutes === 300, 'D2 the junior level target (300 min) reaches the target engine for a junior')
  // person override
  const jrow = z.page.locator('li.de-row').filter({ hasText: 'DEMO Junior' })
  await jrow.locator('button.de-kebab').click()
  await z.page.getByRole('menuitem', { name: 'Level, target and rank' }).click()
  await z.page.waitForTimeout(1200)
  const pf = z.page.getByTestId('person-target')
  await pf.locator('input[name=working_minutes]').fill('240'); await pf.locator('input[name=break_minutes]').fill('0')
  await pf.locator('input[name=initial_parcels_per_hour]').fill('80'); await pf.locator('input[name=initial_points_per_hour]').fill('160')
  await pf.getByRole('button', { name: 'Save personal target' }).click()
  await z.page.waitForTimeout(1800)
  check((await snap(A1)).workers[member.jun.id].working_minutes === 240, 'D3 a personal target (240 min) beats the level target')
  await z.page.getByRole('button', { name: 'Back to the level target' }).click()
  await z.page.waitForTimeout(1800)
  check((await snap(A1)).workers[member.jun.id].working_minutes === 300, 'D4 "Back to the level target" returns the person to the level (300 min)')
  await z.page.getByRole('button', { name: 'Close', exact: true }).click()
  check(!(await overflow(z.page)), 'D5 390px: Team page (levels and Basic Target) has no sideways scrolling')
  // Heads: two allowed, third blocked in the UI
  const live = await mk('zonal_a', 390)
  await go(live.page, '/app/data-entry/team')
  await live.page.getByText('Data Entry Heads (1–2) and permissions').click()
  const heads = live.page.locator('details[open]').filter({ hasText: 'Data Entry Heads' })
  for (const name of ['DEMO Team Leader', 'Rahim Rider']) {
    await heads.locator('select').selectOption({ label: name })
    await heads.locator('input[name=verify]').check()
    await heads.getByRole('button', { name: 'Save' }).last().click()
    await live.page.waitForTimeout(1800)
  }
  check((await dbOne(`select count(*)::int as v from private.data_entry_heads where hub_id = $1 and active`, [A1])) === 2, 'D6 a hub takes two responsible workers')
  await heads.locator('select').selectOption({ label: 'DEMO Junior' }).catch(() => {})
  const t = await text(live.page)
  check(/already has two Heads/.test(t) && await heads.getByRole('button', { name: 'Save' }).last().isDisabled(), 'D7 a third Head is blocked in the screen with a clear message')
  await shot(live.page, 'D-heads-390')
  check(z.errs.length === 0 && live.errs.length === 0, 'D8 no script errors', [...z.errs, ...live.errs].join(' | '))
}

// ---- E. Team leader rules (reports submitted as the people themselves)
{
  await setClock('18:30')
  await asUser(await tid('s1_lead_user'), `select public.data_entry_shift_action('${A1}', '${today}', 'attend', '{}');
    select public.data_entry_shift_action('${A1}', '${today}', 'report', '{"slot":1,"attempted":20,"merchants":2,"entry_minutes":30}')`)
  await asUser(await tid('rider_login'), `select public.data_entry_shift_action('${A1}', '${today}', 'report', '{"slot":1,"attempted":10,"merchants":1,"entry_minutes":20}')`)
  const lead = await mk('s1_lead_user', 360)
  await go(lead.page, '/app')
  await lead.page.waitForTimeout(500)
  // the team leader is also an appointed Head: sees the Head control; own report is not verifiable
  const own = await asUser(await tid('s1_lead_user'), `select public.data_entry_shift_action('${A1}', '${today}', 'review', '{"member_id":"${member.lead.id}","slot":1,"correct":20}')`).then(() => 'ALLOWED', e => 'refused')
  check(own === 'refused', 'E1 a team leader (also a Head) cannot verify their own report')
  const rah = await asUser(await tid('s1_lead_user'), `select public.data_entry_shift_action('${A1}', '${today}', 'review', '{"member_id":"${member.rahim.id}","slot":1,"correct":10}')`).then(() => 'ALLOWED', e => 'refused')
  check(rah === 'allowed'.toUpperCase(), 'E2 the same team leader verifies another worker’s report')
  const headOther = await asUser(await tid('rider_login'), `select public.data_entry_shift_action('${A1}', '${today}', 'review', '{"member_id":"${member.lead.id}","slot":1,"correct":20}')`).then(() => 'ALLOWED', e => 'refused')
  check(headOther === 'refused', 'E3 a Head (not the Zonal Manager) cannot verify the team leader’s report')
  // Zonal Manager screen shows a Verify form for the team leader; a Head's screen shows the Zonal-Manager-only note
  const z = await mk('zonal_a', 360)
  await go(z.page, '/app/data-entry/live')
  let t = await text(z.page)
  check(/DEMO Team Leader/.test(t) && /Team leader/.test(t) && await z.page.getByRole('button', { name: 'Verify' }).count() >= 1, 'E4 the Zonal Manager sees the team leader’s report with a Verify form')
  await z.page.locator('article.data-entry-record').filter({ hasText: 'DEMO Team Leader' }).locator('input[name=correct]').fill('19')
  await z.page.locator('article.data-entry-record').filter({ hasText: 'DEMO Team Leader' }).getByRole('button', { name: 'Verify' }).click()
  await z.page.waitForTimeout(1800)
  check((await dbOne(`select correct as v from private.data_entry_shift_reports where member_id = $1 and slot = 1 and work_date = $2::date`, [member.lead.id, today])) === 19, 'E5 the Zonal Manager verifies the team leader (19 of 20)')
  const head = await mk('rider_login', 360)
  await go(head.page, '/app')
  await head.page.getByText('Data Entry Head', { exact: true }).first().click().catch(() => {})
  await head.page.waitForTimeout(1500)
  t = await text(head.page)
  check(!(await overflow(head.page)), 'E6 the Head panel on a 360px phone has no sideways scrolling')
  check(z.errs.length === 0 && lead.errs.length === 0 && head.errs.length === 0, 'E7 no script errors', [...z.errs, ...lead.errs, ...head.errs].join(' | '))
}

// ---- F. Own volume, hub isolation, unauthorized Manager
{
  await asUser(await tid('rider_login'), `select public.data_entry_shift_action('${A1}', '${today}', 'volume', '{"parcels":90,"merchants":3}')`)
  check(Number((await snap(A1)).actual_pickups) === 90, 'F1 a Head’s own volume (90) drives today’s actual pickups with no pickup-register row for today')
  // hub A2 is unaffected: still the general register
  check(!(await dbOne(`select private.data_entry_independent($1) as v`, [A2])), 'F2 hub A2 is still on the general register (isolation)')
  const z = await mk('zonal_a', 360, 'en', A2)
  await go(z.page, '/app/data-entry/live')
  const t = await text(z.page)
  check(/Hub: Hub A2/.test(t) && /Babul Rider/.test(t) && !/Rahim Rider/.test(t) && /still takes attendance from the general register/.test(t), 'F3 header hub A2: only A2 workers, and A2 shows the general-register mode')
  const refused = async (user, stmt) => asUser(await tid(user), stmt).then(() => 'ALLOWED', () => 'refused')
  check(await refused('hub_mgr', `select public.data_entry_shift_action('${A1}', '${today}', 'mark_attendance', '{"member_id":"${member.rahim.id}","state":"absent"}')`) === 'refused', 'F4 an unappointed Hub Manager cannot record attendance')
  check(await refused('hub_mgr', `select public.data_entry_shift_action('${A1}', '${today}', 'attendance_mode', '{"independent":false}')`) === 'refused', 'F5 an unappointed Hub Manager cannot switch the attendance source')
  check(await refused('hub_mgr', `select public.data_entry_basic_target_list('${zoneA}')`) === 'refused', 'F6 an unappointed Hub Manager cannot read Basic Targets')
  check(await refused('rider_login', `select public.data_entry_shift_action('${A2}', '${today}', 'mark_attendance', '{"member_id":"${member.babul.id}","state":"present"}')`) === 'refused', 'F7 a Head of hub A1 cannot decide attendance in hub A2')
  const m = await mk('hub_mgr', 360)
  await go(m.page, '/app/data-entry/live')
  const tm = await text(m.page)
  check(!/Switch on own attendance/.test(tm) && !/Basic Target/.test(tm), 'F8 the Hub Manager opening the Data Entry address gets no Data Entry controls')
}

// ---- G. Mobile Web and Android WebView: Live Control and Team page at the phone widths
const bad = []
for (const w of [320, 360, 390, 430]) {
  const z = await mk('zonal_a', w)
  for (const p of ['live', 'team', 'targets', 'reports']) { await go(z.page, '/app/data-entry/' + p); if (await overflow(z.page)) bad.push(`${p}@${w}`) }
  const wk = await mk('rider_login', w)
  await go(wk.page, '/app'); if (await overflow(wk.page)) bad.push(`staff@${w}`)
}
check(bad.length === 0, 'G1 mobile web 320/360/390/430 px: Live, Team, Targets, Reports and the staff panel never scroll sideways', bad.join(', '))
CTX_EXTRA = { isMobile: true, hasTouch: true, deviceScaleFactor: 2.75, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36' }
for (const w of [360, 412]) {
  const wk = await mk('s1_jun_user', w, 'bn')
  await go(wk.page, '/app')
  const t = await text(wk.page)
  check(/আমার হাজিরা/.test(t) && !(await overflow(wk.page)), `G2 Android ${w}px, Bengali: the staff panel shows "আমার হাজিরা" without sideways scrolling`)
  const z = await mk('zonal_a', w, 'bn')
  await go(z.page, '/app/data-entry/live')
  const tz = await text(z.page)
  check(/ডাটা এন্ট্রির নিজস্ব হাজিরা/.test(tz) && !(await overflow(z.page)), `G3 Android ${w}px, Bengali: Live Control shows the own-attendance section`)
  await shot(z.page, `G-android-live-${w}`)
}
CTX_EXTRA = {}

const calls = sessions.flatMap(s => s.calls)
const badCalls = calls.filter(c => c.status >= 400)
check(badCalls.length === 0, 'Z1 every request the browser made was answered without error', `${calls.length} calls; ${badCalls.map(b => b.fn + ':' + b.status + ' ' + b.body).slice(0, 4).join(' | ')}`)
check(sessions.every(s => s.errs.length === 0), 'Z2 no script errors in any session', sessions.flatMap(s => s.errs).join(' | '))
writeFileSync(OUT + 'des01-report.json', JSON.stringify({ results, rpcCalls: calls.length }, null, 2))
console.log(`\n${results.filter(r => r.ok).length}/${results.length} checks passed, ${fails} failed. Screenshots and des01-report.json in ${OUT}`)
await browser.close(); await end()
process.exit(fails ? 1 : 0)
