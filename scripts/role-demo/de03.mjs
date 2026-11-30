// DE-03: DE-02 (attendance -> target) checked in a real, signed-in browser against the local demo database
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
const OUT = process.env.OUT || WEB + 'role-demo-out/de03/'
mkdirSync(OUT, { recursive: true })
const PORT = Number(process.env.PORT || 4192), BASE = `http://localhost:${PORT}`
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

async function open(browser, who, viewport, lang, hubId) {
  const u = await one(`select u.id, u.email, u.raw_user_meta_data->>'full_name' as name from auth.users u where u.id = tests.id($1)`, [who])
  const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, role: 'authenticated', exp: 4102444800, email: u.email })}.sig`
  const user = { id: u.id, email: u.email, user_metadata: { full_name: u.name }, app_metadata: {}, aud: 'authenticated', role: 'authenticated' }
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user }
  const ctx = await browser.newContext({ viewport, locale: lang === 'en' ? 'en-US' : 'bn-BD', timezoneId: 'Asia/Dhaka' })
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
const hub = await tid('hub_a1'), zone = await tid('zone_a'), zonal = await tid('zonal_a')
const today = (await one(`select private.wf_today()::text as d`)).d
await sql(`
  insert into tests.ids values
    ('de_ada',    tests.active_employee('DEMO Ada Absent',  '301', tests.id('hub_a1'), '01711000301', '3010101010')),
    ('de_bina',   tests.active_employee('DEMO Bina Leave',  '302', tests.id('hub_a1'), '01711000302', '3020101010')),
    ('de_chitra', tests.active_employee('DEMO Chitra Pending', '303', tests.id('hub_a1'), '01711000303', '3030101010'));
  insert into public.role_permissions (role_id, permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p where r.code = 'zonal_manager' and p.code = 'data_entry.team.edit' on conflict do nothing;
  -- a fixed Dhaka clock for the shift: 16:05, so the 16:00 shift is running and the first report is due
  create or replace function private.data_entry_shift_now() returns timestamptz language sql stable set search_path = '' as $$
    select (private.wf_today() + time '16:05') at time zone 'Asia/Dhaka' $$;`)
const members = {}
const names = { e_staff: 'Rahim Rider', e_r2: 'Jamal Rider', e_r3: 'Kamal Rider', de_ada: 'DEMO Ada Absent', de_bina: 'DEMO Bina Leave', de_chitra: 'DEMO Chitra Pending' }
for (const key of Object.keys(names)) {
  const emp = await tid(key)
  await asUser(zonal, `select public.data_entry_team_save('${zone}', '${emp}', '${hub}', '{}', true, null)`)
  members[key] = (await one(`select id from public.data_entry_team_members where employee_id = $1`, [emp])).id
}
await asUser(zonal, `select public.data_entry_rank_seed_defaults('${zone}');
  select public.data_entry_rank_assign('${zone}', '${members.e_r2}', (select id from public.data_entry_rank_list('${zone}') where rank_number = 1));
  select public.data_entry_shift_action('${hub}', '${today}', 'schedule', '{"start_time":"16:00","open_minutes":480,"first_minute":0,"second_minute":60,"third_minute":120,"pickup_only":false}');
  select public.data_entry_target_save('${hub}', '${today}', null, 'hub', '{"enabled":true}')`)
await sql(`
  insert into public.merchants(code, name, hub_id) values ('DE3', 'DEMO Merchant DE03', '${hub}');
  insert into public.pickup_consolidations (pickup_date, hub_id, zone_id, merchant_id, trip_no, parcel_count, cod_amount, collection_amount, accepted_submission_id, submission_count, had_conflict, approved_by)
    select '${today}'::date - n, '${hub}', '${zone}', (select id from public.merchants where code = 'DE3'), 1, 600, 0, 0, gen_random_uuid(), 1, false, '${zonal}' from generate_series(1, 7) n;
  insert into public.attendance_records(employee_id, work_date, status, source) values ('${await tid('de_ada')}', '${today}', 'absent', 'manual');
  insert into public.leave_requests(employee_id, leave_type_id, from_date, to_date, reason, status, decided_by, decided_at)
    select '${await tid('de_bina')}', id, '${today}', '${today}', 'DEMO approved leave', 'approved', '${zonal}', now() from public.leave_types where code = 'casual';
  insert into public.attendance_self_marks(employee_id, hub_id, work_date, kind) values ('${await tid('e_r3')}', '${hub}', '${today}', 'present')`)
console.log(`fixture ready: hub A1, ${Object.keys(members).length} Data Entry workers, day ${today}`)

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
const snap = async () => (await one(`select private.data_entry_target_snapshot($1, $2::date) as s`, [hub, today])).s
const text = async page => (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ')


const findings = []
const finding = (what, detail = '') => { findings.push({ what, detail }); console.log(`FINDING ${what}${detail ? '  [' + detail + ']' : ''}`) }
const sizes = { pc: { width: 1366, height: 900 }, phone: { width: 390, height: 844 } }
const go = async (page, path) => { await page.goto(BASE + path, { waitUntil: 'networkidle' }); await page.waitForTimeout(1500) }
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
const shot = (page, name) => page.screenshot({ path: OUT + name + '.png', fullPage: true })
const row = (txt, name) => {
  const m = txt.match(new RegExp(name + ' (Absent|Leave|Present|Late|Half day|Attendance pending) Verified (\\S+) · Actual remaining (\\S+)(?: · Forecast target (\\S+))?'))
  return m ? { state: m[1], verified: m[2], remaining: m[3], forecast: m[4] === undefined ? null : Number(m[4]) } : null
}
const who = { ada: 'DEMO Ada Absent', bina: 'DEMO Bina Leave', chitra: 'DEMO Chitra Pending', jamal: 'Jamal Rider', kamal: 'Kamal Rider', rahim: 'Rahim Rider' }
const sessions = []
const mk = async (as, size, lang) => { const s = await open(browser, as, sizes[size], lang, hub); sessions.push({ as, size, lang, ...s }); return s }

// ---- A. Zonal Manager, Live Control: forecast with pending workers (nothing but one self-mark recorded)
for (const size of ['pc', 'phone']) {
  const { page, errs } = await mk('zonal_a', size, 'en')
  await go(page, '/app/data-entry/live')
  const t = await text(page)
  const forecastTile = /Forecast pickups (\d+)/.exec(t)?.[1]
  check(forecastTile === '600', `A1 ${size}: Live Control shows forecast pickups 600`, `tile=${forecastTile}`)
  const r = Object.fromEntries(Object.entries(who).map(([k, v]) => [k, row(t, v)]))
  check(Object.values(r).every(Boolean), `A2 ${size}: all six workers are listed`, Object.entries(r).filter(([, v]) => !v).map(([k]) => k).join(','))
  check(r.ada?.state === 'Absent' && r.ada.forecast === 0, `A3 ${size}: absent worker shown Absent with forecast 0`, JSON.stringify(r.ada))
  check(r.bina?.state === 'Leave' && r.bina.forecast === 0, `A4 ${size}: worker on leave shown Leave with forecast 0`, JSON.stringify(r.bina))
  check(['chitra', 'jamal', 'rahim'].every(k => r[k]?.state === 'Attendance pending' && r[k].forecast > 0), `A5 ${size}: pending workers show "Attendance pending" and a forecast above 0`, ['chitra', 'jamal', 'rahim'].map(k => r[k]?.forecast).join('/'))
  check(r.kamal?.state === 'Present' && r.kamal.forecast > 0, `A6 ${size}: online self-mark (no manager approval) shows Present with a forecast`, JSON.stringify(r.kamal))
  const sum = Object.values(r).reduce((a, v) => a + (v?.forecast ?? 0), 0)
  check(sum === 600, `A7 ${size}: the per-person forecasts add up to the hub forecast`, `sum=${sum}`)
  check(r.jamal.forecast > r.rahim.forecast && Math.abs(r.jamal.forecast / r.rahim.forecast - 1.1) < 0.03, `A8 ${size}: senior rank 1 (110%) gets about 10% more than the same-capacity worker`, `${r.jamal.forecast} vs ${r.rahim.forecast}`)
  check(!(await overflow(page)), `A9 ${size}: no sideways scrolling`)
  check(errs.length === 0, `A10 ${size}: no script errors`, errs.join(' | '))
  await shot(page, `A-zonal-live-${size}-en`)
  if (size === 'phone') { const bn = await mk('zonal_a', 'phone', 'bn'); await go(bn.page, '/app/data-entry/live'); await shot(bn.page, 'A-zonal-live-phone-bn'); check(bn.errs.length === 0 && !(await overflow(bn.page)), 'A11 phone, Bengali: loads without errors or sideways scrolling') }
}

// ---- B. Targets page
{
  const { page, errs } = await mk('zonal_a', 'phone', 'en')
  await go(page, '/app/data-entry/targets')
  const t = await text(page)
  check(/Forecast 600/.test(t) && /Equal share per worker: 150/.test(t), 'B1 Targets page: hub forecast 600 and the equal-share figure 150', (/Forecast (\S+)/.exec(t) ?? [])[1])
  check(/Distribution mode.*Smart/.test(t), 'B2 Targets page: smart (rank-weighted) mode is shown')
  check(errs.length === 0 && !(await overflow(page)), 'B3 Targets page: no errors, no sideways scrolling', errs.join(' | '))
  await shot(page, 'B-zonal-targets-phone-en')
}

// ---- C. Staff (Rahim, attendance still pending): own panel
const staff = await mk('rider_login', 'phone', 'en')
await go(staff.page, '/app')
{
  const t = await text(staff.page)
  const own = Number(/Forecast target (\d+)/.exec(t)?.[1])
  check(own > 0, 'C1 own panel shows a forecast target above 0 while attendance is pending', `target=${own}`)
  check(/Seven-day hub pickups Forecast pickups: 600/.test(t), 'C2 own panel shows the 7-day hub pickup history (600 a day)')
  const dueByServer = await sql(`begin; select set_config('request.jwt.claims', '${JSON.stringify({ sub: staff.user.id, role: 'authenticated' })}', true); set local role authenticated; select (public.data_entry_shift_mine()->'hubs'->0->>'due_slots') as due, (public.data_entry_shift_mine()->'hubs'->0->>'attendance') as att; rollback;`)
  const srv = dueByServer.find?.(r => r.rows?.[0]?.due)?.rows?.[0] ?? dueByServer.rows?.[0]
  check(srv?.att === 'pending' && srv.due === '[1]', 'C3a server: the pending worker has the opening report due (due_slots [1])', JSON.stringify(srv))
  // F1 (found by DE-03): the staff panel used to hide the report from a pending worker; it must offer it now
  const uiDue = /Reports due 1/.test(t) && /Opening report Due now/.test(t)
  if (!uiDue) finding('F1 staff panel hides the report for a pending worker', `server: attendance=pending, due_slots=${srv?.due}; screen: "Opening report Not currently due", no Submit button`)
  else check(true, 'C3 the pending worker is offered the due opening report on screen ("Reports due 1", "Due now")')
  if (await staff.page.getByRole('dialog').count()) { await staff.page.getByRole('button', { name: 'Submit later' }).click(); await staff.page.waitForTimeout(400) }
  await staff.page.locator('details', { hasText: 'Why did I receive this target?' }).locator('summary').click()
  await staff.page.waitForTimeout(500)
  const t2 = await text(staff.page)
  check(/Attendance is not confirmed yet\. You are counted in the forecast plan/.test(t2), 'C4 explanation: pending note ("counted in the forecast plan") is shown')
  check(/480 − 60 − 0 → 420/.test(t2), 'C5 explanation: planned minutes 480 − 60 − 0 → 420 are shown for a pending worker')
  check(!(await overflow(staff.page)) && staff.errs.length === 0, 'C6 own panel: no errors, no sideways scrolling', staff.errs.join(' | '))
  await shot(staff.page, 'C-staff-pending-phone-en')
}

// ---- D. Actual pickups arrive (150): only confirmed attendance receives actual work
await sql(`insert into public.pickup_consolidations (pickup_date, hub_id, zone_id, merchant_id, trip_no, parcel_count, cod_amount, collection_amount, accepted_submission_id, submission_count, had_conflict, approved_by)
  values ('${today}', '${hub}', '${zone}', (select id from public.merchants where code = 'DE3'), 1, 150, 0, 0, gen_random_uuid(), 1, false, '${zonal}')`)
{
  const { page } = await mk('zonal_a', 'pc', 'en')
  await go(page, '/app/data-entry/live')
  const t = await text(page)
  const r = Object.fromEntries(Object.entries(who).map(([k, v]) => [k, row(t, v)]))
  check(/Actual pickups 150/.test(t), 'D1 actual pickups 150 shown', (/Actual pickups (\S+)/.exec(t) ?? [])[1])
  check(r.kamal?.remaining === '150', 'D2 the one confirmed worker gets all 150 actual parcels', r.kamal?.remaining)
  check(['ada', 'bina', 'chitra', 'jamal', 'rahim'].every(k => r[k]?.remaining === '0'), 'D3 pending, absent and leave workers get no actual work (0)', ['ada', 'bina', 'chitra', 'jamal', 'rahim'].map(k => r[k]?.remaining).join('/'))
  check(/Unassigned 0/.test(t), 'D4 nothing is left unassigned', (/Unassigned (\S+)/.exec(t) ?? [])[1])
  check(r.rahim.forecast > 0, 'D5 forecast targets are unchanged while actual is assigned', String(r.rahim.forecast))
  await shot(page, 'D-zonal-live-actual-pc-en')
}

// ---- E. Rahim is still PENDING (no register entry, no self-mark): he submits the opening report in the browser and the report confirms him
{
  const none = (await one(`select count(*)::int as n from public.attendance_records where employee_id = $1 and work_date = $2::date`, [await tid('e_staff'), today])).n
  const marks = (await one(`select count(*)::int as n from public.attendance_self_marks where employee_id = $1 and work_date = $2::date`, [await tid('e_staff'), today])).n
  check(none === 0 && marks === 0, 'E0 the worker has no attendance record and no self-mark: attendance can only come from the report')
  await go(staff.page, '/app')
  const t = await text(staff.page)
  check(/Reports due 1/.test(t) && /Opening report Due now/.test(t), 'E1 pending worker: "Reports due 1" and "Opening report Due now"')
  check(/Today’s allocation 0/.test(t), 'E2 pending worker: no actual work yet (today’s allocation 0) while another worker holds all 150', (/Today’s allocation (\S+)/.exec(t) ?? [])[1])
  // the opening report pops up by itself; "Open report" is only the way back after "Submit later"
  if (!(await staff.page.getByRole('dialog').count())) { await staff.page.getByRole('button', { name: 'Open report' }).first().click(); await staff.page.waitForTimeout(500) }
  check(await staff.page.getByRole('dialog').count() === 1, 'E2b the opening-report form is open (popup) for the pending worker')
  await shot(staff.page, 'E-staff-report-form-phone-en')
  const dlg = staff.page.getByRole('dialog')
  await dlg.locator('input[name=attempted]').fill('40'); await dlg.locator('input[name=merchants]').fill('3'); await dlg.locator('input[name=minutes]').fill('30')
  await dlg.getByRole('button', { name: 'Submit report' }).click()
  await staff.page.waitForTimeout(1800)
  const t2 = await text(staff.page)
  check(!(await staff.page.getByRole('dialog').count()) && /Reported entries 40/.test(t2), 'E3 report submitted in the browser by the pending worker: popup closes, "Reported entries 40" shows', (/Reported entries (\S+)/.exec(t2) ?? [])[1])
  check(/Today’s allocation 75/.test(t2), 'E3b the report confirmed him present: his panel now shows an actual allocation of 75', (/Today’s allocation (\S+)/.exec(t2) ?? [])[1])
  const reports = (await one(`select count(*)::int as n from private.data_entry_shift_reports where work_date = '${today}'`)).n
  check(reports === 1, 'E4 exactly one report row was stored', String(reports))
  await shot(staff.page, 'E-staff-after-report-phone-en')
  const { page } = await mk('zonal_a', 'pc', 'en')
  await go(page, '/app/data-entry/live')
  const t3 = await text(page)
  const r = Object.fromEntries(Object.entries(who).map(([k, v]) => [k, row(t3, v)]))
  check(r.rahim?.state === 'Present', 'E5 Live Control shows Rahim as Present (his only evidence is the report)', r.rahim?.state)
  check(Number(r.rahim?.remaining) > 0 && Number(r.rahim.remaining) + Number(r.kamal?.remaining) === 150, 'E6 actual work is now shared between the two confirmed workers (adds up to 150)', `${r.rahim?.remaining}+${r.kamal?.remaining}`)
  check(/Awaiting review 1/.test(t3), 'E7 the manager sees one report awaiting review', (/Awaiting review (\S+)/.exec(t3) ?? [])[1])
  await shot(page, 'E-zonal-live-after-report-pc-en')
}

const calls = sessions.flatMap(s => s.calls)
const bad = calls.filter(c => c.status >= 400)
check(bad.length === 0, 'Z1 every Data Entry request the browser made was answered without error', `${calls.length} calls; ${bad.map(b => b.fn + ':' + b.status).join(',')}`)
check(sessions.every(s => s.errs.length === 0), 'Z2 no script errors in any session', sessions.flatMap(s => s.errs).join(' | '))
writeFileSync(OUT + 'de03-report.json', JSON.stringify({ day: today, results, findings, rpcCalls: calls.length }, null, 2))
console.log(`\n${results.filter(r => r.ok).length}/${results.length} checks passed, ${fails} failed, ${findings.length} finding(s). Screenshots and de03-report.json in ${OUT}`)
await browser.close(); await end()
process.exit(fails ? 1 : 0)
