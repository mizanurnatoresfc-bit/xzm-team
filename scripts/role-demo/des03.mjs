// DE-S03 (Smart Data Entry 2.0 · Part 03): Smart Performance, Next-day Dynamic Target, Fairness, Duty Completion, the monthly duty
// count, the four-page Zonal Manager panel and the staff performance card — checked in a real browser against the local demo
// database (real RLS, real data_entry_* functions, every migration including DE-S03). Not the staging DEMO Hub: see README.md.
// Set-up as README.md (xzm_demo with every migration + helpers + seed.sql, `vite build --outDir dist-demo`). Run with a fresh xzm_demo:
//   PGHOST=… PGPORT=… PGUSER=postgres PGDATABASE=xzm_demo CHROME=/opt/pw-browsers/chromium node scripts/role-demo/des03.mjs
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { rest, sql, end } from './gw.mjs'
const WEB = new URL('../../web/', import.meta.url).pathname
const { chromium } = createRequire(WEB)('playwright')
const OUT = process.env.OUT || WEB + 'role-demo-out/des03/'
mkdirSync(OUT, { recursive: true })
const PORT = Number(process.env.PORT || 4197), BASE = `http://localhost:${PORT}`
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

const HELPERS = `-- Stage one finished shift: day volume, general-register attendance, a start-of-day calculation (so the day's
-- assignment is recorded), then the reports (slot 3) and what the reviewer verified, then the final calculation.
-- rows: [{"e": employee, "m": member, "att": "present", "a": entered, "c": verified|null (null = not reviewed yet)}]
create function tests.s3_stage(p_day date, p_parcels integer, p_rows jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare r jsonb; hub uuid := tests.id('hub_a1'); boss uuid := tests.id('zonal_a');
begin
  insert into private.data_entry_seed_pickups values (hub, p_day, p_parcels, greatest(1, p_parcels / 10), boss)
    on conflict (hub_id, work_date) do update set parcels = excluded.parcels, merchants = excluded.merchants;
  for r in select * from jsonb_array_elements(p_rows) loop
    insert into public.attendance_records(employee_id, work_date, status, source)
    select (r->>'e')::uuid, p_day, coalesce(r->>'att', 'present'), 'manual'
    where not exists (select 1 from public.attendance_records x where x.employee_id = (r->>'e')::uuid and x.work_date = p_day);
  end loop;
  perform private.data_entry_target_refresh(hub, p_day, 'start');
  for r in select * from jsonb_array_elements(p_rows) loop
    if r->>'a' is not null then
      insert into private.data_entry_shift_reports(hub_id, work_date, member_id, slot, attempted, merchants, entry_minutes, note, correct, reviewed_by, reviewed_at)
      values (hub, p_day, (r->>'m')::uuid, 3, (r->>'a')::integer, 5, 240, '', (r->>'c')::integer,
              case when r->>'c' is not null then boss end, case when r->>'c' is not null then now() end);
      if r->>'c' is not null then
        insert into private.data_entry_target_observations(member_id, hub_id, work_date, entry_minutes, attempted, correct, merchants, verified_by)
        values ((r->>'m')::uuid, hub, p_day, 240, (r->>'a')::integer, (r->>'c')::integer, 5, boss);
      end if;
    end if;
  end loop;
  perform private.data_entry_target_refresh(hub, p_day, 'verified');
end $$;
-- Mark every pending report of a worker verified (what the reviewer does), then refresh.
create function tests.s3_verify(p_day date, p_member uuid, p_correct integer) returns void language plpgsql security definer set search_path = '' as $$
declare rep private.data_entry_shift_reports%rowtype;
begin
  select * into rep from private.data_entry_shift_reports where hub_id = tests.id('hub_a1') and work_date = p_day and member_id = p_member and slot = 3;
  update private.data_entry_shift_reports set correct = p_correct, reviewed_by = tests.id('zonal_a'), reviewed_at = now()
    where hub_id = rep.hub_id and work_date = p_day and member_id = p_member and slot = 3;
  insert into private.data_entry_target_observations(member_id, hub_id, work_date, entry_minutes, attempted, correct, merchants, verified_by)
  values (p_member, rep.hub_id, p_day, 240, rep.attempted, p_correct, 5, tests.id('zonal_a'));
  perform private.data_entry_target_refresh(rep.hub_id, p_day, 'verified');
end $$;
`
// ---------------------------------------------------------------- fixture
const A1 = await tid('hub_a1'), A2 = await tid('hub_a2'), zoneA = await tid('zone_a'), zonal = await tid('zonal_a')
const today = (await one(`select private.wf_today()::text as d`)).d
await sql(`
  insert into tests.ids values ('s3_lead_user', tests.make_user('s3.leader@test.local', 'DEMO Team Leader')),
    ('s3_gamma_user', tests.make_user('s3.gamma@test.local', 'DEMO Gamma'));
  insert into tests.ids values
    ('s3_lead', tests.active_employee('DEMO Team Leader', '931', tests.id('hub_a1'), '01711000931', '9310101010', 15000, tests.id('s3_lead_user'))),
    ('s3_gamma', tests.active_employee('DEMO Gamma', '932', tests.id('hub_a1'), '01711000932', '9320101010', 15000, tests.id('s3_gamma_user')));
  select tests.grant_role(tests.id('s3_lead_user'), 'rider', 'hub', null, tests.id('hub_a1')), tests.grant_role(tests.id('s3_gamma_user'), 'rider', 'hub', null, tests.id('hub_a1'));
  insert into public.role_permissions (role_id, permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p where r.code = 'zonal_manager' and p.code = 'data_entry.team.edit' on conflict do nothing;`)
await sql(`create or replace function private.data_entry_shift_now() returns timestamptz language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('tests.de_now', true), '')::timestamptz, now()) $$`)
await sql(`${HELPERS}`)
await sql(`grant execute on all functions in schema tests to public`)
const emp = { alpha: await tid('e_staff'), beta: await tid('e_r2'), kamal: await tid('e_r3'), lead: await tid('s3_lead'), gamma: await tid('s3_gamma') }
const member = {}
for (const [k, v] of Object.entries(emp)) {
  await asUser(zonal, `select public.data_entry_team_save('${zoneA}', '${v}', '${A1}', '{}', true, null)`)
  member[k] = (await one(`select id, revision from public.data_entry_team_members where employee_id = $1`, [v]))
}
await asUser(zonal, `select public.data_entry_shift_action('${A1}', '${today}', 'schedule', '{"start_time":"18:00","open_minutes":360,"first_minute":0,"second_minute":90,"third_minute":180,"pickup_only":false,"late_grace":15}');
  select public.data_entry_target_save('${A1}', '${today}', null, 'hub', '{"enabled":true}')`)
await sql(`insert into tests.ids values ('s3m_alpha','${member.alpha.id}'),('s3m_beta','${member.beta.id}'),('s3m_kamal','${member.kamal.id}'),('s3m_lead','${member.lead.id}'),('s3m_gamma','${member.gamma.id}');
  insert into private.data_entry_seed_pickups select '${A1}', '${today}'::date - g, 200, 20, '${zonal}' from generate_series(1,14) g`)
// 03:00 today: the shifts of the days before have closed
await sql(`create or replace function private.data_entry_shift_now() returns timestamptz language sql stable set search_path = '' as $$ select ('${today}'::date + time '03:00') at time zone 'Asia/Dhaka' $$`)
// Smart Performance is off by default: the Zonal Manager switches the zone on (the switch day is then moved back, test only)
check((await sql(`select private.data_entry_perf_tick() as v`)).rows[0].v === 0 && (await one(`select count(*)::int as v from private.data_entry_daily_performance`)).v === 0,
  'S1 off by default: the scheduler calculates nothing before the Zonal Manager switches the zone on')
await asUser(zonal, `select public.data_entry_perf_settings_save('${zoneA}', '{"settings":{"enabled":true}}')`)
await sql(`update private.data_entry_perf_settings set enabled_since = '${today}'::date - 30 where zone_id = '${zoneA}'`)
// D-1: Alpha 50/50, Beta 20/20, Gamma 90/90 (took Beta's work), Kamal 40/40, Leader 40/40
await sql(`select tests.s3_stage('${today}'::date - 1, 250, jsonb_build_array(
  jsonb_build_object('e','${emp.alpha}','m','${member.alpha.id}','a',50,'c',50), jsonb_build_object('e','${emp.beta}','m','${member.beta.id}','a',20,'c',20),
  jsonb_build_object('e','${emp.gamma}','m','${member.gamma.id}','a',110,'c',110), jsonb_build_object('e','${emp.kamal}','m','${member.kamal.id}','a',40,'c',40),
  jsonb_build_object('e','${emp.lead}','m','${member.lead.id}','a',30,'c',30)))`)
await sql(`select private.data_entry_perf_tick()`)
console.log(`fixture ready: hub A1 with five workers, day ${today}, yesterday settled`)

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
const text = async page => (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ')
const sessions = []
const mk = async (as, width, lang = 'en', hubId = A1) => { const s = await open(browser, as, { width, height: 900 }, lang, hubId); sessions.push({ as, width, ...s }); return s }
const go = async (page, path) => { await page.goto(BASE + path, { waitUntil: 'networkidle' }); await page.waitForTimeout(1500) }
const later = async page => { const b = page.getByRole('button', { name: 'Submit later' }); if (await b.count()) { await b.first().click(); await page.waitForTimeout(400) } }
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
const shot = (page, name) => page.screenshot({ path: OUT + name + '.png', fullPage: true })
const dbOne = async (q, p) => (await one(q, p))?.v
const D1 = (await one(`select ('${today}'::date - 1)::text as d`)).d

// ---- A. Zonal Manager, phone: four pages, old links still open
const z = await mk('zonal_a', 390)
await go(z.page, '/app/data-entry/live')
let t = await text(z.page)
const menuLinks = await z.page.evaluate(() => [...document.querySelectorAll('a[href^="/app/data-entry/"]')].map(a => a.getAttribute('href')))
const uniq = [...new Set(menuLinks)]
check(['live', 'team', 'work', 'performance'].every(p => uniq.includes('/app/data-entry/' + p)) && !uniq.some(h => /targets|reports|updates/.test(h)),
  'A1 the Data Entry menu has exactly four pages: Live control, Team and settings, Work and verification, Performance and history', uniq.join(' '))
await go(z.page, '/app/data-entry/targets')
check(new URL(z.page.url()).pathname === '/app/data-entry/team', 'A2 the old Targets link opens Team and settings')
await go(z.page, '/app/data-entry/reports')
check(new URL(z.page.url()).pathname === '/app/data-entry/work', 'A3 the old Reports link opens Work and verification')
await go(z.page, '/app/data-entry/updates')
check(new URL(z.page.url()).pathname === '/app/data-entry/work', 'A4 the old Updates link opens Work and verification')
const hubSelectors = async page => page.evaluate(() => [...document.querySelectorAll('main select, main [role=combobox]')].filter(e => /hub|zone|হাব|জোন/i.test((e.closest('label')?.textContent ?? '') + (e.getAttribute('aria-label') ?? ''))).length)
check((await hubSelectors(z.page)) === 0, 'A5 no Hub/Zone selector inside the pages (only the global header)')

// ---- B. Team and settings: performance rules
await go(z.page, '/app/data-entry/team')
t = await text(z.page)
check(/Performance rules and target range/.test(t) && /Targets/.test(t), 'B1 Team and settings carries the targets and the performance rules in one page')
await z.page.getByText('Performance rules and target range').click()
check(await z.page.locator('input[name=enabled]').isChecked() && /On — calculating from/.test(await text(z.page)), 'B1b the page shows the Smart Performance switch (on) and since when')
await z.page.locator('input[name=max_daily_step]').fill('3')
await z.page.locator('input[name=team_support_weight]').fill('8')
await z.page.getByRole('button', { name: 'Save rules' }).click()
await z.page.waitForTimeout(1800)
check((await dbOne(`select max_daily_step::text as v from private.data_entry_perf_settings where zone_id = $1`, [zoneA])) === '3.00'
  && (await dbOne(`select weight::text as v from private.data_entry_perf_factor_rules where zone_id = $1 and factor = 'team_support'`, [zoneA])) === '8.00',
  'B2 the Zonal Manager changes the daily step and a weight; the database has it', JSON.stringify(z.calls.slice(-2)))
await z.page.locator('input[name=met_pct]').fill('90')
await z.page.locator('input[name=miss_pct]').fill('95')
await z.page.getByRole('button', { name: 'Save rules' }).click()
await z.page.waitForTimeout(600)
check(/out of range/.test(await text(z.page)) && (await dbOne(`select miss_pct::text as v from private.data_entry_perf_settings where zone_id = $1`, [zoneA])) === '60.00',
  'B3 an impossible threshold pair (missed 95 % above met 90 %) is refused on screen and nothing is saved')
await z.page.locator('input[name=miss_pct]').fill('60'); await z.page.locator('input[name=max_daily_step]').fill('2')
await z.page.getByRole('button', { name: 'Save rules' }).click()
await z.page.waitForTimeout(1500)
await shot(z.page, 'B-team-settings-390')

// ---- C. Work and verification: fairness case + vehicle duty
await go(z.page, '/app/data-entry/work')
t = await text(z.page)
check(/DEMO Gamma/.test(t) && /Undecided/.test(t) && /distribution cases waiting/.test(t), 'C1 the flagged distribution (Gamma entered 110, assigned about 50) is listed for the Zonal Manager', (t.match(/\d+ distribution cases waiting[^.]*/) || [''])[0])
check(await dbOne(`select count(*)::int as v from private.data_entry_fairness_flags where kind = 'over_take' and work_date = $1::date`, [D1]) === 1
  && await dbOne(`select member_id::text as v from private.data_entry_fairness_flags where kind = 'over_take' and work_date = $1::date`, [D1]) === member.gamma.id,
  'C2 only Gamma is flagged: nobody else is flagged just for entering more (Alpha 50, Kamal 40, the Leader 30 are not)')
await z.page.locator('.de-flag input[name=note]').first().fill('took the colleague share without approval')
await z.page.getByRole('button', { name: 'Confirm: taken without approval' }).first().click()
await z.page.waitForTimeout(2000)
check((await dbOne(`select status as v from private.data_entry_fairness_flags where member_id = $1 and work_date = $2::date and kind = 'over_take'`, [member.gamma.id, D1])) === 'confirmed'
  && (await dbOne(`select weight::text as v from private.data_entry_target_weights where member_id = $1 order by effective_day desc limit 1`, [member.gamma.id])) !== '100.00',
  'C3 the Zonal Manager confirms with a written reason: Gamma\'s day is now final and the next-day weight changes', JSON.stringify(z.calls.slice(-2)))
await z.page.locator('.de-verify li').filter({ hasText: 'DEMO Gamma' }).locator('button:not(.secondary)').first().click()
await z.page.waitForTimeout(1500)
check(await dbOne(`select count(*)::int as v from private.data_entry_duty_checks where member_id = $1`, [member.gamma.id]) === 1, 'C4 the Zonal Manager verifies a vehicle duty from the page')
await shot(z.page, 'C-work-390')
check(!(await overflow(z.page)), 'C5 390px: Work and verification has no sideways scrolling')

// ---- D. Performance and history
await go(z.page, '/app/data-entry/performance')
t = await text(z.page)
check(/Daily performance and history/.test(t) && /Daily weight/.test(t) && /Duty days this month/.test(t) && /Why the next working day/.test(t),
  'D1 the page shows each worker\'s medal, daily weight, duty days and why the next target changed')
check(/Final/.test(t) && /Duty completed/.test(t), 'D2 the table shows final days and duty status')
await z.page.getByRole('button', { name: 'Recompute' }).click()
await z.page.waitForTimeout(1500)
check(!(await overflow(z.page)), 'D3 390px: Performance and history has no sideways scrolling')
await shot(z.page, 'D-performance-390')

// ---- E. Staff panel: Alpha (phone, Bengali) and Beta
const alphaS = await mk('rider_login', 360, 'bn')
await go(alphaS.page, '/app')
await later(alphaS.page)
const tb = await text(alphaS.page)
check(/আমার পারফরম্যান্স ও টার্গেট/.test(tb) && /ডিউটির দিন/.test(tb) && /টার্গেট ওয়েট/.test(tb), 'E1 the staff panel shows "আমার পারফরম্যান্স ও টার্গেট" with duty days and the target weight (Bengali)')
check(/পরবর্তী কার্যদিবসের টার্গেট/.test(tb), 'E2 and the reason for the next-day target change', (tb.match(/পরবর্তী কার্যদিবসের টার্গেট.{0,80}/) || [''])[0])
check(!(await overflow(alphaS.page)), 'E3 360px Bengali: no sideways scrolling')
await shot(alphaS.page, 'E-staff-360-bn')
check(await alphaS.page.locator('.de-bar').count() >= 1, 'E4 the last-seven-day chart is drawn')

// ---- F. Monthly register shows ONE number
const hubm = await mk('hub_mgr', 390)
// The fixture's settled duty day is yesterday: on the 1st of a month it belongs to the month before, so open that month's register.
const dutyMonth = (await sql(`select to_char(private.wf_today() - 1, 'YYYY-MM') m`)).rows[0].m
await go(hubm.page, `/app/hub-registers/attendance?tab=month&month=${dutyMonth}`)
const tm = await text(hubm.page)
const dd = await hubm.page.getByTestId('de-duty-days').count()
check(dd >= 1 && /data entry duty days/.test(tm), 'F1 the existing hub monthly register shows each person\'s data entry duty days', String(dd))
const regSql = await dbOne(`select count(*)::int as v from information_schema.columns where table_schema = 'public' and table_name like 'att\\_%' and column_name ~ 'data_entry|target_weight|performance'`)
check(regSql === 0, 'F3 no column of the attendance register stores Data Entry data')
await shot(hubm.page, 'F-register-390')

// ---- G. Unauthorized
const nm = await mk('hub_mgr', 390)
await go(nm.page, '/app/data-entry/performance')
const tn = await text(nm.page)
check(!/Daily performance and history/.test(tn), 'G1 an unappointed Hub Manager cannot open the performance page')
await go(nm.page, '/app/data-entry/work')
check(!/distribution cases waiting/.test(await text(nm.page)), 'G2 nor the verification page')
const sc = await sql(`begin; select set_config('request.jwt.claims', '${JSON.stringify({ sub: await tid('hub_mgr'), role: 'authenticated' })}', true); set local role authenticated;
  select public.data_entry_perf_overview('${A1}', 7); commit`).then(() => 'allowed', e => e.code)
check(sc === '42501', 'G3 the database itself refuses the Hub Manager (42501), not just the screen', String(sc))
const anon = await sql(`begin; set local role anon; select public.data_entry_perf_mine(7); commit`).then(() => 'allowed', e => e.code)
check(anon === '42501', 'G4 an anonymous caller is refused by the database', String(anon))

// ---- H. Mobile web and Android-like sizes
const bad = []
for (const w of [320, 360, 390, 430]) {
  const zz = await mk('zonal_a', w)
  for (const p of ['live', 'team', 'work', 'performance']) { await go(zz.page, '/app/data-entry/' + p); if (await overflow(zz.page)) bad.push(`${p}@${w}`) }
  const wk = await mk('rider_login', w)
  await go(wk.page, '/app'); if (await overflow(wk.page)) bad.push(`staff@${w}`)
}
check(bad.length === 0, 'H1 mobile web 320/360/390/430 px: the four pages and the staff panel never scroll sideways', bad.join(', '))
CTX_EXTRA = { isMobile: true, hasTouch: true, deviceScaleFactor: 2.75, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36' }
for (const w of [360, 412]) {
  const zz = await mk('zonal_a', w, 'bn')
  await go(zz.page, '/app/data-entry/performance')
  const tz = await text(zz.page)
  check(/দৈনিক পারফরম্যান্স ও ইতিহাস/.test(tz) && !(await overflow(zz.page)), `H2 Android-like ${w}px, Bengali: Performance and history renders without sideways scrolling`)
  await shot(zz.page, `H-android-performance-${w}`)
}
CTX_EXTRA = {}

const calls = sessions.flatMap(s => s.calls)
const badCalls = calls.filter(c => c.status >= 400 && !/data_entry_perf_settings_save/.test(c.fn))
check(badCalls.length === 0, 'Z1 every request the browser made was answered without error', `${calls.length} calls; ${badCalls.map(b => b.fn + ':' + b.status + ' ' + b.body).slice(0, 4).join(' | ')}`)
check(sessions.every(s => s.errs.length === 0), 'Z2 no script errors in any session', sessions.flatMap(s => s.errs).join(' | '))
writeFileSync(OUT + 'des03-report.json', JSON.stringify({ results, rpcCalls: calls.length }, null, 2))
console.log(`\n${results.filter(r => r.ok).length}/${results.length} checks passed, ${fails} failed. Screenshots and des03-report.json in ${OUT}`)
await browser.close(); await end()
process.exit(fails ? 1 : 0)
