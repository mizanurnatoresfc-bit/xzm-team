// HK-02 FINAL real workflow, in a real browser, against the local demo database (real RLS, real att_* functions), as Staff, Rider, Manager and Zonal Manager.
// The zonal manager sets the hub's attendance time; staff and rider tap "I am at the hub" in their own panel; the hub manager sees who came when,
// present / late already marked, uses the three buttons, submits ONCE; the month and the older day are read back. Phone size and an Android-Chrome device profile.
// Set-up: see README.md (xzm_demo with every migration + seed.sql, `vite build --outDir dist-demo`). Run:
//   PGHOST=… PGPORT=… PGUSER=postgres PGDATABASE=xzm_demo CHROME=/path/to/chrome node scripts/role-demo/hk02.mjs
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { rest, sql, end } from './gw.mjs'
const WEB = new URL('../../web/', import.meta.url).pathname
const { chromium, devices } = createRequire(WEB)('playwright')
const OUT = process.env.OUT || WEB + 'role-demo-out/hk02final/'
mkdirSync(OUT, { recursive: true })
const PORT = Number(process.env.PORT || 4191), BASE = `http://localhost:${PORT}`
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const server = spawn('npx', ['vite', 'preview', '--outDir', WEB + 'dist-demo', '--port', String(PORT), '--strictPort'], { cwd: WEB, stdio: 'ignore' })
process.on('exit', () => { try { server.kill() } catch { /* already gone */ } })
for (let i = 0; i < 40; i++) { try { if ((await fetch(BASE)).ok) break } catch { /* not up yet */ } await new Promise(r => setTimeout(r, 250)) }

let fails = 0
const check = (ok, what) => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`) }

async function open(browser, who, viewport, hub) {
  const { rows: [u] } = await sql(`select u.id, u.email, u.raw_user_meta_data->>'full_name' as name from auth.users u where u.id = tests.id($1)`, [who])
  const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, role: 'authenticated', exp: 4102444800, email: u.email })}.sig`
  const user = { id: u.id, email: u.email, user_metadata: { full_name: u.name }, app_metadata: {}, aud: 'authenticated', role: 'authenticated' }
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user }
  const ctx = await browser.newContext({ ...(viewport.viewport ? viewport : { viewport }), locale: 'bn-BD', timezoneId: 'Asia/Dhaka' })
  await ctx.addInitScript(([s, k, h]) => { localStorage.setItem('sb-xzmdemo-auth-token', s); if (h) localStorage.setItem(k, h) }, [JSON.stringify(session), `xzm_work_hub:${u.id}`, hub ?? ''])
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
  return { ctx, calls }
}

const today = (await sql(`select private.wf_today()::text d`)).rows[0].d
const hubA1 = (await sql(`select tests.id('hub_a1') id`)).rows[0].id
const staff = (await sql(`select e.id, e.full_name from public.employees e where e.hub_id = $1 and e.archived_at is null and e.status = 'active' order by e.full_name`, [hubA1])).rows
console.log(`today ${today}; hub A1 has ${staff.length} active staff:`, staff.map(s => s.full_name).join(', '))
const rahim = staff.find(s => s.full_name === 'Rahim Rider'), jamal = staff.find(s => s.full_name === 'Jamal Rider')

// ---- set-up: a staff login for Jamal, a clean day and no hub time yet
const exists = (await sql(`select count(*)::int c from tests.ids where name = 'staff_login'`)).rows[0].c
if (!exists) {
  await sql(`insert into tests.ids values ('staff_login', tests.make_user('staff.login@test.local', 'Staff Login'))`)
  await sql(`select tests.grant_role(tests.id('staff_login'), 'staff', 'hub', null, tests.id('hub_a1'))`)
  await sql(`update public.employees set profile_id = tests.id('staff_login') where id = $1`, [jamal.id])
}
const kamal = staff.find(x => x.full_name === 'Kamal Rider'), karim = staff.find(x => x.full_name === 'Karim Zonal'), sohel = staff.find(x => x.full_name === 'Sohel Manager')
const reset = async () => {
  await sql(`begin; set local session_replication_role = replica;
    delete from public.att_explanations where line_id in (select l.id from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id where s.hub_id = '${hubA1}' and s.work_date = '${today}');
    delete from public.att_day_lines where sheet_id in (select id from public.att_day_sheets where hub_id = '${hubA1}' and work_date = '${today}');
    delete from public.att_sheet_versions where sheet_id in (select id from public.att_day_sheets where hub_id = '${hubA1}' and work_date = '${today}');
    delete from public.att_day_sheets where hub_id = '${hubA1}' and work_date = '${today}';
    delete from public.att_reopen_windows where hub_id = '${hubA1}';
    delete from public.att_hub_times where hub_id = '${hubA1}';
    delete from public.attendance_records where work_date = '${today}' and employee_id in (select id from public.employees where hub_id = '${hubA1}');
    delete from public.attendance_self_marks where work_date = '${today}' and employee_id in (select id from public.employees where hub_id = '${hubA1}');
    commit;`)
}
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
const tap = async (page, name) => { await page.getByRole('button', { name }).first().click() }
try {
  for (const [size, viewport, device] of [['phone', { width: 390, height: 844 }, null], ['android', devices['Pixel 7'], null], ['pc', { width: 1366, height: 800 }, null]]) {
    await reset()
    const shotOf = (page, n) => page.screenshot({ path: `${OUT}${size}-${n}.png`, fullPage: true })
    const fits = async (page, w) => check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${size}: ${w} does not scroll sideways`)

    // 1. nothing set yet: the day says so, and the Times tab is the zonal manager's alone
    const hm = await open(browser, 'hub_mgr', viewport, hubA1); const hp = await hm.ctx.newPage()
    const errs = []; hp.on('pageerror', e => errs.push(String(e)))
    await hp.goto(`${BASE}/app/hub-registers/attendance`); await hp.waitForSelector('.hk02-card', { timeout: 15000 })
    check(await hp.locator('.hk02-times', { hasText: 'সেট করা নেই' }).count() === 1, `${size}: with no time set the day says so`)
    check(await hp.getByRole('tab', { name: 'সময়' }).count() === 0, `${size}: the hub manager has no Times tab (only the zonal manager sets the time)`)

    // 2. the zonal manager sets 09:00 + 10 extra minutes
    const z = await open(browser, 'zonal_a', viewport, hubA1); const zp = await z.ctx.newPage()
    await zp.goto(`${BASE}/app/hub-registers/attendance?tab=times`); await zp.waitForSelector('.hk02-card', { timeout: 15000 })
    const tcard = zp.locator('.hk02-card', { hasText: 'A1' }).first()
    check(await tcard.locator('text=সেট নেই').count() >= 1, `${size}: the Times tab shows the hub with no time`)
    check(await tcard.locator('.hk02-two', { hasText: 'সকালের কাট-অফ' }).count() === 1, `${size}: the morning cut-off is shown apart from the late limit`)
    await tcard.locator('input[type=time]').fill('09:00'); await tcard.locator('input[type=number]').fill('10')
    check((await tcard.innerText()).includes('৯:১০'), `${size}: the late limit 9:10 is shown before saving`)
    await tcard.getByRole('button', { name: /সংরক্ষণ — আজ থেকে চালু/ }).click(); await zp.locator('.da-toast', { hasText: 'সময় সংরক্ষিত' }).waitFor({ timeout: 10000 })
    const t = (await sql(`select to_char(start_time,'HH24:MI') s, grace_min g, effective_from::text f from public.att_hub_times where hub_id = $1`, [hubA1])).rows
    check(t.length === 1 && t[0].s === '09:00' && t[0].g === 10 && t[0].f === today, `${size}: saved in the database: 09:00 + 10 min from ${today}`)
    await fits(zp, 'the Times tab'); await shotOf(zp, '1-times')
    await z.ctx.close()

    // 3. staff and rider tap "I am at the hub" in their own panel (real clicks, real RPC)
    for (const [who, label] of [['staff_login', 'Staff'], ['rider_login', 'Rider']]) {
      const c = await open(browser, who, viewport, hubA1); const p = await c.ctx.newPage()
      await p.goto(`${BASE}/app/staff`); await p.waitForSelector('#sp-att', { timeout: 15000 })
      // Book closed (after day 17): one tap in the panel. Book open (days 1-17): the panel sends the person to the attendance book, where today is given.
      const oneTap = p.getByRole('button', { name: /হাবে এসেছি — হাজিরা দিই/ })
      if (await oneTap.count()) { await oneTap.click(); await p.locator('.da-toast, .toast', { hasText: 'অনুমোদনের অপেক্ষায়' }).first().waitFor({ timeout: 10000 }) }
      else {
        await p.getByRole('link', { name: /আজকের হাজিরা দিন/ }).click()
        await p.getByRole('button', { name: /উপস্থিত ছিলাম$/ }).click()
        await p.locator('text=আপনি দিয়েছেন: উপস্থিত ছিলাম').first().waitFor({ timeout: 10000 })
      }
      check((await sql(`select count(*)::int c from public.attendance_self_marks m join public.employees e on e.id = m.employee_id where e.profile_id = tests.id($1) and m.work_date = $2 and m.kind = 'present'`, [who, today])).rows[0].c === 1, `${size}: ${label} gave attendance from their own panel`)
      // staff and rider cannot open the manager's register
      await p.goto(`${BASE}/app/hub-registers/attendance`); await p.waitForSelector('.notice, .hk02-card', { timeout: 15000 })
      check(await p.locator('.hk02-card').count() === 0, `${size}: ${label} cannot open the register`)
      await c.ctx.close()
    }
    // the clock is the sandbox's: put the two marks at 09:02 (on time) and 09:25 (late) on the Bangladesh clock, as a morning would
    await sql(`update public.attendance_self_marks m set marked_at = (m.work_date + time '09:02') at time zone 'Asia/Dhaka' from public.employees e where e.id = m.employee_id and e.id = $1 and m.work_date = $2`, [jamal.id, today])
    await sql(`update public.attendance_self_marks m set marked_at = (m.work_date + time '09:25') at time zone 'Asia/Dhaka' from public.employees e where e.id = m.employee_id and e.id = $1 and m.work_date = $2`, [rahim.id, today])

    // 4. the hub manager: who is on the register, who came when, present / late already marked
    await hp.reload(); await hp.waitForSelector('.hk02-card', { timeout: 15000 })
    check(await hp.locator('.hk02-card').count() === staff.length, `${size}: all ${staff.length} staff of the hub are on the register by themselves`)
    check(await hp.locator('.hk02-times', { hasText: '৯:১০' }).count() === 1, `${size}: the day shows the hub time (start, extra minutes, late limit)`)
    const jc = hp.locator('.hk02-card', { hasText: 'Jamal Rider' }), rc = hp.locator('.hk02-card', { hasText: 'Rahim Rider' }), kc = hp.locator('.hk02-card', { hasText: 'Kamal Rider' })
    check(await jc.locator('.hk02-arrive', { hasText: 'হাবে এসেছেন — সকাল ৯:০২ মিনিটে' }).count() === 1, `${size}: under the name: "হাবে এসেছেন — সকাল ৯:০২ মিনিটে"`)
    check(await jc.getByRole('button', { name: 'উপস্থিত', exact: true }).getAttribute('aria-pressed') === 'true', `${size}: 09:02 is marked present by itself`)
    check(await rc.locator('.hk02-arrive', { hasText: 'সকাল ৯:২৫ মিনিটে' }).count() === 1 && await rc.getByRole('button', { name: 'দেরিতে', exact: true }).getAttribute('aria-pressed') === 'true', `${size}: 09:25 is marked late by itself`)
    check(await rc.locator('input[type=time]').inputValue() === '09:25', `${size}: the late arrival time is filled in (09:25)`)
    check(await kc.locator('.hk02-arrive.none').count() === 1, `${size}: nobody-marked staff shows "no online attendance"`)
    check(await jc.locator('.hk02-main button').count() === 3 && await jc.getByRole('button', { name: 'অর্ধদিবস' }).count() === 0, `${size}: exactly three main buttons`)
    await fits(hp, 'the day with the three buttons'); await shotOf(hp, '2-auto')

    // 5. the manager approves the two marks, uses the buttons for the rest
    for (const c of [jc, rc]) await c.getByRole('button', { name: 'হ্যাঁ', exact: true }).first().click()
    await jc.locator('.st-q', { hasText: 'অনলাইন হাজিরা দিয়েছেন' }).getByRole('button', { name: 'হ্যাঁ' }).waitFor()
    await rc.locator('.st-q', { hasText: 'আগে জানিয়েছেন' }).getByRole('button', { name: 'হ্যাঁ' }).click()
    // Kamal: absent -> paid leave (with the date applied in the outside company, comment left empty)
    await kc.getByRole('button', { name: 'অনুপস্থিত', exact: true }).click()
    for (const name of ['জানিয়ে অনুপস্থিত', 'পেইড ছুটি', 'না জানিয়ে অনুপস্থিতি', 'সাধারণ ছুটি', 'সাপ্তাহিক ছুটি']) check(await kc.getByRole('button', { name, exact: true }).count() === 1, `${size}: inside absent: ${name}`)
    await kc.getByRole('button', { name: 'পেইড ছুটি', exact: true }).click()
    const yday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10)
    await kc.locator('input[type=date]').first().fill(yday)
    check(await kc.getByText('মন্তব্য (ঐচ্ছিক)').count() === 1, `${size}: the comment is optional`)
    // everybody else: Karim weekly off, Sohel (the manager himself) present with the date for the online application
    const others = hp.locator('.hk02-card').filter({ hasNotText: /Jamal|Rahim|Kamal/ })
    for (let i = 0; i < await others.count(); i++) {
      const c = others.nth(i), name = await c.locator('h3').innerText()
      if (/Karim/.test(name)) { await c.getByRole('button', { name: 'অনুপস্থিত', exact: true }).click(); await c.getByRole('button', { name: 'সাপ্তাহিক ছুটি', exact: true }).click(); continue }
      await c.getByRole('button', { name: 'উপস্থিত', exact: true }).click()
      await c.locator('.st-q', { hasText: 'অনলাইন হাজিরা দিয়েছেন' }).getByRole('button', { name: 'হ্যাঁ' }).click()
    }
    await hp.getByRole('button', { name: 'খসড়া সংরক্ষণ' }).click(); await hp.locator('.da-toast', { hasText: 'খসড়া সংরক্ষিত' }).waitFor({ timeout: 10000 })
    check((await sql(`select l.auto_status a, l.final_status f from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id where s.hub_id = $1 and s.work_date = $2 and l.employee_id = $3`, [hubA1, today, rahim.id])).rows[0]?.a === 'late', `${size}: the line keeps what the system decided (late) next to what the manager wrote`)
    check((await sql(`select count(*)::int c from public.attendance_records where work_date = $1 and employee_id = any($2)`, [today, staff.map(s => s.id)])).rows[0].c === 0, `${size}: nothing is on the main register before the manager submits`)
    await fits(hp, 'the filled day'); await shotOf(hp, '3-filled')

    // 6. ONE submit = final and on the main register
    await hp.getByRole('button', { name: /জমা দিন — চূড়ান্ত/ }).click(); await hp.locator('.hk02-locked').waitFor({ timeout: 15000 })
    const recs = Object.fromEntries((await sql(`select e.full_name n, r.status s from public.attendance_records r join public.employees e on e.id = r.employee_id where r.work_date = $1 and r.employee_id = any($2)`, [today, staff.map(s => s.id)])).rows.map(r => [r.n, r.s]))
    check(recs['Jamal Rider'] === 'present' && recs['Rahim Rider'] === 'late' && recs['Kamal Rider'] === 'leave' && recs['Karim Zonal'] === 'weekly_off', `${size}: one submit put present / late / leave / weekly off on the main register (${JSON.stringify(recs)})`)
    const kl = (await sql(`select l.absence_app_date::text d, l.note n from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id where s.hub_id = $1 and s.work_date = $2 and l.employee_id = $3`, [hubA1, today, kamal.id])).rows[0]
    check(kl?.d === yday && kl?.n === null, `${size}: the paid leave kept the company application date (${kl?.d}) and needed no comment`)
    check(await hp.getByRole('button', { name: /জমা দিন/ }).count() === 0, `${size}: the submitted day is locked, no second submit`)
    await fits(hp, 'the final day'); await shotOf(hp, '4-final')

    // 7. the monthly register: totals for each kind and the colour calendar
    await hp.getByRole('tab', { name: 'মাসিক' }).click(); await hp.waitForSelector('.hk02-cal', { timeout: 10000 })
    const totals = await hp.locator('section[aria-label="মাসের মোট"] .hk02-total').evaluateAll(els => Object.fromEntries(els.map(e => [e.querySelector('dt').textContent, e.querySelector('dd').textContent])))
    check(totals['উপস্থিত'] === '২' && totals['দেরিতে'] === '১' && totals['পেইড ছুটি'] === '১' && totals['সাপ্তাহিক ছুটি'] === '১' && totals['সাধারণ ছুটি'] === '০', `${size}: the hub month totals for every kind (${JSON.stringify(totals)})`)
    check(await hp.locator('.hk02-day.final').count() >= 1 && await hp.locator('.hk02-cell.l').count() >= 1 && await hp.locator('.hk02-cell.v').count() >= 1 && await hp.locator('.hk02-cell.w').count() >= 1 && await hp.locator('.hk02-cell.p').count() >= 1, `${size}: the calendar colours present, late, leave and weekly off differently`)
    const rm = hp.locator('.hk02-card', { hasText: 'Rahim Rider' })
    check((await rm.locator('.hk02-total.l dd').innerText()) === '১', `${size}: Rahim's own month: late 1`)
    await fits(hp, 'the month'); await shotOf(hp, '5-month')
    await hp.locator('.hk02-day.final').first().click(); await hp.waitForSelector('.hk02-locked', { timeout: 10000 })   // a calendar day opens that day

    // 8. the time changes tomorrow-style: today's setting is replaced, an older day keeps its own time
    await sql(`insert into public.att_hub_times (hub_id, zone_id, effective_from, start_time, grace_min) select $1, zone_id, ($2::date - 30), time '07:00', 0 from public.hubs where id = $1 on conflict do nothing`, [hubA1, today])
    const old = (await sql(`select private.att_hub_time_json($1, ($2::date - 10)) j, private.att_hub_time_json($1, $2::date) t`, [hubA1, today])).rows[0]
    check(old.j.limit === '07:00' && old.t.limit === '09:10', `${size}: an older day still reads 07:00; today reads 09:10`)
    const z2 = await open(browser, 'zonal_a', viewport, hubA1); const zp2 = await z2.ctx.newPage()
    await zp2.goto(`${BASE}/app/hub-registers/attendance?tab=times`); await zp2.waitForSelector('.hk02-card', { timeout: 15000 })
    const c2 = zp2.locator('.hk02-card', { hasText: 'A1' }).first()
    await c2.locator('input[type=time]').fill('09:30'); await c2.locator('input[type=number]').fill('0')
    await c2.getByRole('button', { name: /সংরক্ষণ — আজ থেকে চালু/ }).click(); await zp2.locator('.da-toast', { hasText: 'সময় সংরক্ষিত' }).waitFor({ timeout: 10000 })
    check((await sql(`select status from public.attendance_records where employee_id = $1 and work_date = $2`, [rahim.id, today])).rows[0]?.status === 'late', `${size}: changing the time did not touch the submitted day (Rahim is still late)`)
    check((await sql(`select count(*)::int c from public.att_hub_times where hub_id = $1`, [hubA1])).rows[0].c === 2, `${size}: the earlier setting is kept, today's is replaced`)
    await z2.ctx.close()

    check(hm.calls.every(c => c.status < 400), `${size}: no database call failed (${hm.calls.filter(c => c.status >= 400).map(c => c.fn).join(',')})`)
    check(errs.length === 0, `${size}: no browser error ${errs[0] ?? ''}`)
    // HK-01 stays as it was: the archive shows the day as final
    await hp.goto(`${BASE}/app/registers?book=attendance&hub=${hubA1}&d=${today}`); await hp.waitForSelector('.reg-day .reg-state', { timeout: 15000 })
    check((await hp.locator('.reg-day .reg-state').innerText()).includes('চূড়ান্ত'), `${size}: HK-01 archive shows the day as চূড়ান্ত`)
    await hm.ctx.close()
  }
} finally { await browser.close(); await end() }
console.log(fails ? `\n${fails} check(s) failed` : '\nAll HK-02 final workflow checks passed')
process.exit(fails ? 1 : 0)
