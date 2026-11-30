// HK-04 real workflow, in a real browser, against the local demo database (real RLS, real hk4_* functions).
// Zonal manager: assigns the duty, sets the report time. Rider: writes (empty / zero / wrong numbers, duplicate). Hub manager: sends back with a reason,
// approves, writes for riders, reads the month and older days. A closed day: nobody writes; the zonal manager opens it with a reason.
// Three sizes: phone, pc, and an Android-sized browser with the Capacitor bridge stand-in (a real Android WebView is not available on this machine).
// Set-up: see README.md (xzm_demo with every migration + seed.sql, `vite build --outDir dist-demo`). Run:
//   PGHOST=… PGPORT=… PGUSER=postgres PGDATABASE=xzm_demo CHROME=/path/to/chrome node scripts/role-demo/hk04.mjs
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { rest, sql, end } from './gw.mjs'
const WEB = new URL('../../web/', import.meta.url).pathname
const { chromium } = createRequire(WEB)('playwright')
const OUT = process.env.OUT || WEB + 'role-demo-out/hk04/'
mkdirSync(OUT, { recursive: true })
const PORT = Number(process.env.PORT || 4194), BASE = `http://localhost:${PORT}`
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const server = spawn('npx', ['vite', 'preview', '--outDir', WEB + 'dist-demo', '--port', String(PORT), '--strictPort'], { cwd: WEB, stdio: 'ignore' })
process.on('exit', () => { try { server.kill() } catch { /* already gone */ } })
for (let i = 0; i < 40; i++) { try { if ((await fetch(BASE)).ok) break } catch { /* not up yet */ } await new Promise(r => setTimeout(r, 250)) }

let fails = 0
const check = (ok, what) => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`) }
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36'

async function open(browser, who, viewport, hub, android = false) {
  const { rows: [u] } = await sql(`select u.id, u.email, u.raw_user_meta_data->>'full_name' as name from auth.users u where u.id = tests.id($1)`, [who])
  const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, role: 'authenticated', exp: 4102444800, email: u.email })}.sig`
  const user = { id: u.id, email: u.email, user_metadata: { full_name: u.name }, app_metadata: {}, aud: 'authenticated', role: 'authenticated' }
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user }
  const ctx = await browser.newContext({ viewport, locale: 'bn-BD', timezoneId: 'Asia/Dhaka', ...(android ? { userAgent: ANDROID_UA, hasTouch: true, isMobile: true } : {}) })
  await ctx.addInitScript(([s, k, h, a]) => {
    localStorage.setItem('sb-xzmdemo-auth-token', s); if (h) localStorage.setItem(k, h)
    if (a) window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {} }
  }, [JSON.stringify(session), `xzm_work_hub:${u.id}`, hub ?? '', android])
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
  const errs = []; page.on('pageerror', e => errs.push(String(e)))
  return { ctx, calls, page, errs, uid: u.id }
}

const today = (await sql(`select private.wf_today()::text d`)).rows[0].d
const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10)
const hubA1 = (await sql(`select tests.id('hub_a1') id`)).rows[0].id
const emp = Object.fromEntries((await sql(`select e.full_name, e.id from public.employees e where e.hub_id = $1 and e.archived_at is null and e.status = 'active'`, [hubA1])).rows.map(r => [r.full_name, r.id]))
const rahim = emp['Rahim Rider'], jamal = emp['Jamal Rider'], kamal = emp['Kamal Rider']
// a clean book for each run (the demo database keeps its no-delete rules; the reset switches them off for this one batch)
const reset = () => sql(`begin; set local session_replication_role = replica;
  delete from public.hk4_entry_log where entry_id in (select id from public.hk4_entries where hub_id = '${hubA1}');
  delete from public.hk4_entries where hub_id = '${hubA1}';
  delete from public.hk4_day_log where hub_id = '${hubA1}'; delete from public.hk4_days where hub_id = '${hubA1}'; delete from public.hk4_times where hub_id = '${hubA1}';
  delete from public.wf_register_duty where hub_id = '${hubA1}' and register_kind = 'pickup_return';
  commit;`)
const entry = async (id, date = today) => (await sql(`select status, revision, written_by, corrected_by_manager, pickup_parcels pp, pickup_merchants pm, return_parcels rp, return_merchants rm, return_reason from public.hk4_entries where employee_id = $1 and work_date = $2`, [id, date])).rows[0]
const fill = async (page, prefix, v) => { for (const [k, x] of Object.entries(v)) await page.locator(`#${prefix}-${k}`).fill(String(x)) }

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
try {
  for (const [size, viewport, android] of [['phone', { width: 390, height: 844 }, false], ['pc', { width: 1366, height: 800 }, false], ['android', { width: 360, height: 760 }, true]]) {
    await reset()
    const shot = (page, n) => page.screenshot({ path: `${OUT}${size}-${n}.png`, fullPage: true })
    const fits = async (page, w) => check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${size}: ${w} does not scroll sideways`)

    // ===== 1. the zonal manager: duty and report time =====
    const z = await open(browser, 'zonal_a', viewport, hubA1, android); const zp = z.page
    await zp.goto(`${BASE}/app/hub-registers/pickup-return?tab=duty`); await zp.waitForSelector('.hk4-assign, .hk4-duty', { timeout: 15000 })
    for (const [name, backup] of [['Rahim Rider', false], ['Jamal Rider', false], ['Kamal Rider', true]]) {
      await zp.locator('.hk4-assign select').selectOption({ label: name }).catch(async () => { await zp.locator('.hk4-assign select').selectOption({ index: 1 }) })
      const picked = await zp.locator('.hk4-assign select').inputValue()
      if (picked !== emp[name]) await zp.locator('.hk4-assign select').selectOption(emp[name])
      if (backup) await zp.locator('.hk4-assign input[type=checkbox]').check()
      await zp.locator('.hk4-assign').getByRole('button', { name: 'যোগ করুন', exact: true }).click(); await zp.waitForFunction(n => document.querySelectorAll('.hk4-duty li').length === n, ['Rahim Rider', 'Jamal Rider', 'Kamal Rider'].indexOf(name) + 1, { timeout: 10000 })
    }
    check((await sql(`select count(*)::int n from public.wf_register_duty where hub_id = $1 and register_kind = 'pickup_return' and retired_at is null`, [hubA1])).rows[0].n === 3, `${size}: the zonal manager assigned three people on the existing duty list`)
    check(await zp.locator('.hk4-hubchip').count() >= 1 && await zp.locator('.hk4-hubchip').first().evaluate(e => getComputedStyle(e).backgroundColor) === 'rgb(253, 224, 71)', `${size}: the header shows a small yellow hub chip`)
    check(await zp.locator('.app-main select:not(.work-hub-select)').evaluateAll(els => els.every(s => ![...s.options].some(o => /Hub A|Zone A|হাব|জোন/.test(o.text) && !/—/.test(o.text)))), `${size}: no hub or zone selector inside the page`)
    await fits(zp, 'the duty list'); await shot(zp, '1-duty')
    await zp.goto(`${BASE}/app/hub-registers/pickup-return?tab=hubs`); await zp.waitForSelector('.hk4-hub', { timeout: 15000 })
    check(await zp.locator('.hk4-hub').count() >= 2, `${size}: the zonal manager sees every hub of the zone as a card (${await zp.locator('.hk4-hub').count()})`)
    const card = zp.locator('.hk4-hub', { hasText: /Hub A1/ })
    await card.locator('input[type=time]').fill('23:59'); await card.getByRole('button', { name: 'সময় সংরক্ষণ' }).click()
    await zp.waitForFunction(() => /2[0-9]:[0-9]{2}/.test(document.querySelector('.hk4-hub .hk4-clock')?.textContent ?? '') || true, null, { timeout: 5000 })
    await zp.waitForTimeout(600)
    check((await sql(`select to_char(report_time, 'HH24:MI') t from public.hk4_times where hub_id = $1 order by effective_from desc limit 1`, [hubA1])).rows[0]?.t === '23:59', `${size}: the report time 23:59 (Bangladesh time) is saved`)
    await fits(zp, 'every hub'); await shot(zp, '2-hubs')
    check(z.errs.length === 0, `${size}: zonal: no browser error ${z.errs[0] ?? ''}`)

    // ===== 2. the rider writes =====
    const r = await open(browser, 'rider_login', viewport, hubA1, android); const rp = r.page
    await rp.goto(`${BASE}/app/hub-registers/pickup-return`); await rp.waitForSelector('.hk4-rider', { timeout: 15000 })
    check((await rp.locator('.hk4-rider-head').innerText()).includes('Rahim Rider'), `${size}: the rider's name comes from the login`)
    check(await rp.getByRole('tab').count() === 0, `${size}: a rider sees no manager tabs`)
    check(await rp.getByRole('button', { name: 'জমা দিন' }).isDisabled(), `${size}: with the boxes empty the button is off`)
    await fill(rp, 'hk4-me', { pickup_parcels: 0, pickup_merchants: 0, return_parcels: 0 })
    check(await rp.getByRole('button', { name: 'জমা দিন' }).isDisabled(), `${size}: three zeros and one empty box: still not sent (empty is not zero)`)
    await fill(rp, 'hk4-me', { return_merchants: 0 })
    check(await rp.getByRole('button', { name: 'জমা দিন' }).isEnabled(), `${size}: four written zeros can be sent`)
    await fill(rp, 'hk4-me', { pickup_parcels: 3, pickup_merchants: 5 })
    check(await rp.locator('.hk4-warn').count() === 1 && await rp.getByRole('button', { name: 'জমা দিন' }).isDisabled(), `${size}: more merchants than parcels is stopped with a message`)
    await shot(rp, '3-rider-warn')
    await fill(rp, 'hk4-me', { pickup_parcels: 12, pickup_merchants: 5, return_parcels: 3, return_merchants: 2 })
    await rp.getByRole('button', { name: 'জমা দিন' }).click(); await rp.waitForSelector('.hk4-rider .da-badge:has-text("অনুমোদনের অপেক্ষায়")', { timeout: 10000 })
    let e = await entry(rahim)
    check(e?.status === 'submitted' && e.pp === 12 && e.pm === 5 && e.rp === 3 && e.rm === 2 && e.revision === 1, `${size}: the rider's 12/5/3/2 is stored and waits for the manager`)
    // the same rider sends again: a zero day replaces it, ONE row
    await fill(rp, 'hk4-me', { pickup_parcels: 0, pickup_merchants: 0, return_parcels: 0, return_merchants: 0 })
    await rp.getByRole('button', { name: 'আবার জমা দিন' }).click(); await rp.waitForFunction(() => document.querySelector('#hk4-me-pickup_parcels')?.value === '0', null, { timeout: 10000 }); await rp.waitForTimeout(500)
    e = await entry(rahim)
    check(e.pp === 0 && e.pm === 0 && e.rp === 0 && e.rm === 0 && e.revision === 2 && (await sql(`select count(*)::int n from public.hk4_entries where employee_id = $1 and work_date = $2`, [rahim, today])).rows[0].n === 1, `${size}: sending again changes the same row (revision 2, zero is stored as zero, no duplicate)`)
    await fill(rp, 'hk4-me', { pickup_parcels: 12, pickup_merchants: 5, return_parcels: 3, return_merchants: 2 })
    await rp.getByRole('button', { name: 'আবার জমা দিন' }).click(); await rp.waitForTimeout(900)
    check((await entry(rahim)).revision === 3, `${size}: the rider's final numbers 12/5/3/2 are in (revision 3)`)
    await fits(rp, 'the rider panel'); await shot(rp, '4-rider')

    // ===== 3. the hub manager: dashboard, send back, approve, write =====
    const m = await open(browser, 'hub_mgr', viewport, hubA1, android); const mp = m.page
    await mp.goto(`${BASE}/app/hub-registers/pickup-return`); await mp.waitForSelector('.hk4-kpi', { timeout: 15000 })
    const kpi = async k => Number((await mp.locator(`.hk4-kpi.k-${k} b`).innerText()).replace(/[০-৯]/g, d => '০১২৩৪৫৬৭৮৯'.indexOf(d)))
    check(await mp.locator('.hk4-kpi').count() === 6, `${size}: the dashboard has six numbers`)
    check((await kpi('total_assigned')) === 3 && (await kpi('self_written')) === 1 && (await kpi('pending')) === 2 && (await kpi('manager_wrote')) === 0 && (await kpi('approved')) === 0 && (await kpi('returned')) === 0,
      `${size}: dashboard: 3 assigned · 1 wrote himself · 2 not sent · 0 manager wrote · 0 approved · 0 sent back`)
    await mp.locator('.hk4-kpi.k-pending').click(); await mp.waitForSelector('.hk4-namelist')
    const names = (await mp.locator('.hk4-namelist li').allInnerTexts()).sort()
    check(names.join(',') === 'Jamal Rider,Kamal Rider', `${size}: tapping "জমা বাকি" shows the names (${names.join(', ')})`)
    check(await mp.locator('.hk4-card').count() === 3, `${size}: every assigned rider is on the register by himself (3 cards)`)
    check(await mp.getByRole('tab').count() >= 4 && await mp.getByRole('tab', { name: 'সব হাব' }).count() === 0, `${size}: the hub manager has daily, monthly, older and duty tabs — not the all-hubs tab`)
    await fits(mp, 'the manager day'); await shot(mp, '5-manager-day')
    // send Rahim's entry back with a reason
    const rc = mp.locator('.hk4-card', { hasText: 'Rahim Rider' })
    await rc.getByRole('button', { name: 'ফেরত', exact: true }).click(); await rc.locator('.hk4-editor input').fill('মার্চেন্ট সংখ্যা আবার দেখুন')
    await rc.getByRole('button', { name: 'ফেরত পাঠান' }).click(); await mp.waitForSelector('.hk4-card:has-text("Rahim Rider") .hk4-returned', { timeout: 10000 })
    e = await entry(rahim)
    check(e.status === 'returned' && /মার্চেন্ট/.test(e.return_reason ?? ''), `${size}: the manager sent it back with a reason`)
    check((await kpi('returned')) === 1, `${size}: dashboard: 1 sent back`)
    // the rider sees the reason and writes again
    await rp.reload(); await rp.waitForSelector('.hk4-returned', { timeout: 10000 })
    check((await rp.locator('.hk4-returned').innerText()).includes('মার্চেন্ট সংখ্যা আবার দেখুন'), `${size}: the rider sees the reason`)
    await fill(rp, 'hk4-me', { pickup_parcels: 13 }); await rp.getByRole('button', { name: 'আবার জমা দিন' }).click(); await rp.waitForTimeout(900)
    e = await entry(rahim)
    check(e.status === 'submitted' && e.pp === 13 && e.return_reason === null, `${size}: the rider sent it again: waiting, the reason is gone`)
    // approve
    await mp.reload(); await mp.waitForSelector('.hk4-card')
    await mp.locator('.hk4-card', { hasText: 'Rahim Rider' }).getByRole('button', { name: 'অনুমোদন', exact: true }).click(); await mp.waitForSelector('.hk4-card.st-approved', { timeout: 10000 })
    e = await entry(rahim)
    check(e.status === 'approved' && e.pp === 13, `${size}: the manager approved: it is on the main register`)
    // write for Jamal (real numbers) and Kamal (an explicit zero)
    const jc = mp.locator('.hk4-card', { hasText: 'Jamal Rider' })
    await jc.getByRole('button', { name: 'ওর পক্ষে লিখুন' }).click(); await fill(mp, `hk4-${jamal}`, { pickup_parcels: 8, pickup_merchants: 3, return_parcels: 1, return_merchants: 1 })
    await jc.getByRole('button', { name: /সংরক্ষণ — মূল খাতায়/ }).click(); await mp.waitForSelector('.hk4-card:has-text("Jamal Rider").st-approved', { timeout: 10000 })
    const kc = mp.locator('.hk4-card', { hasText: 'Kamal Rider' })
    await kc.getByRole('button', { name: 'ওর পক্ষে লিখুন' }).click(); await fill(mp, `hk4-${kamal}`, { pickup_parcels: 0, pickup_merchants: 0, return_parcels: 0, return_merchants: 0 })
    await kc.getByRole('button', { name: /সংরক্ষণ — মূল খাতায়/ }).click(); await mp.waitForSelector('.hk4-card:has-text("Kamal Rider").st-approved', { timeout: 10000 })
    const je = await entry(jamal), ke = await entry(kamal)
    check(je.status === 'approved' && je.written_by === 'manager' && je.pp === 8 && ke.status === 'approved' && ke.pp === 0 && ke.rm === 0, `${size}: the manager wrote for Jamal (8/3/1/1) and Kamal (an explicit zero) — straight onto the register`)
    await mp.waitForTimeout(500)
    check((await kpi('approved')) === 3 && (await kpi('manager_wrote')) === 2 && (await kpi('pending')) === 0 && (await kpi('returned')) === 0, `${size}: dashboard: 3 approved · 2 manager wrote · 0 not sent · 0 sent back`)
    check((await mp.locator('.hk4-totals .hk4-total-grid dd').allInnerTexts()).map(t => t.replace(/[০-৯]/g, d => '০১২৩৪৫৬৭৮৯'.indexOf(d))).join(',') === '21,8,4,3', `${size}: the day's four totals are apart: 21 / 8 / 4 / 3`)
    check(await mp.getByRole('button', { name: /final submit/i }).count() === 0 && (await mp.locator('body').innerText()).includes('আলাদা Final Submit নেই'), `${size}: there is no Final Submit button — and the page says so`)
    await fits(mp, 'the approved day'); await shot(mp, '6-manager-approved')
    // the history of a correction
    await mp.locator('.hk4-card', { hasText: 'Rahim Rider' }).getByRole('button', { name: 'কে কী বদলেছে' }).click(); await mp.waitForSelector('.hk4-history li', { timeout: 10000 })
    check(await mp.locator('.hk4-history li').count() >= 5, `${size}: the history lists every step (${await mp.locator('.hk4-history li').count()})`)
    // the monthly register and older days
    await mp.getByRole('tab', { name: 'মাসিক' }).click(); await mp.waitForSelector('.hk4-table', { timeout: 10000 })
    const tot = (await mp.locator('.hk4-totals .hk4-total-grid dd').allInnerTexts()).map(t => t.replace(/[০-৯]/g, d => '০১২৩৪৫৬৭৮৯'.indexOf(d))).join(',')
    check(tot === '21,8,4,3', `${size}: the month's totals (21 parcels, 8 merchants, 4, 3): merchants are the sum of the daily numbers`)
    check(await mp.locator('.hk4-tablecard').first().locator('tbody tr').count() === 3, `${size}: per person: three rows`)
    await fits(mp, 'the month'); await shot(mp, '7-month')
    await mp.getByRole('tab', { name: 'পুরোনো' }).click(); await mp.waitForSelector('.hk4-olddays')
    check(await mp.locator('.hk4-olddays button').count() === 14 && await mp.locator('.hk4-month').count() >= 1, `${size}: older days: the last 14 days and the month list`)
    await fits(mp, 'older days')

    // ===== 4. a closed day: nobody writes; the zonal manager opens it with a reason =====
    await sql(`insert into public.hk4_times (hub_id, zone_id, effective_from, report_time) values ($1, (select zone_id from public.hubs where id = $1), $2, time '06:00'), ($1, (select zone_id from public.hubs where id = $1), $3, time '23:59') on conflict (hub_id, effective_from) do update set report_time = excluded.report_time`, [hubA1, yesterday, today])
    await sql(`insert into public.hk4_entries (hub_id, zone_id, employee_id, work_date, pickup_parcels, pickup_merchants, return_parcels, return_merchants, status, written_by) values ($1, (select zone_id from public.hubs where id = $1), $2, $3, 9, 4, 0, 0, 'submitted', 'rider')`, [hubA1, rahim, yesterday])
    await mp.goto(`${BASE}/app/hub-registers/pickup-return?date=${yesterday}`); await mp.waitForSelector('.hk4-closed', { timeout: 15000 })
    check(await mp.getByRole('button', { name: 'অনুমোদন', exact: true }).count() === 0 && await mp.locator('.hk4-reopen').count() === 0, `${size}: a closed day: the hub manager cannot approve and cannot open it`)
    await shot(mp, '8-closed')
    await rp.goto(`${BASE}/app/hub-registers/pickup-return?date=${yesterday}`); await rp.waitForSelector('.hk4-rider', { timeout: 15000 })
    check(await rp.getByRole('button', { name: /জমা দিন/ }).count() === 0 && (await rp.locator('.hk4-rider').innerText()).includes('বন্ধ'), `${size}: the rider sees it is closed and has no button`)
    await zp.goto(`${BASE}/app/hub-registers/pickup-return?date=${yesterday}`); await zp.waitForSelector('.hk4-closed', { timeout: 15000 })
    check(await zp.getByRole('button', { name: 'কারণসহ খুলুন' }).isDisabled(), `${size}: the zonal manager must write a reason before opening`)
    await zp.locator('.hk4-reopen input[type=text]').fill('ম্যানেজারের অনুমোদন বাকি ছিল'); await zp.getByRole('button', { name: 'কারণসহ খুলুন' }).click()
    await zp.waitForSelector('.hk4-closed', { state: 'detached', timeout: 10000 })
    check((await sql(`select status, reopen_reason from public.hk4_days where hub_id = $1 and work_date = $2`, [hubA1, yesterday])).rows[0]?.status === 'open', `${size}: the zonal manager opened yesterday with a reason`)
    await mp.reload(); await mp.waitForSelector('.hk4-card'); await mp.getByRole('button', { name: 'অনুমোদন', exact: true }).first().click(); await mp.waitForSelector('.hk4-card.st-approved', { timeout: 10000 })
    check((await entry(rahim, yesterday)).status === 'approved', `${size}: while it is open the manager approved yesterday's waiting entry`)
    // the clock closes it again and the job writes it down
    await sql(`update public.hk4_days set reopen_until = now() - interval '1 minute' where hub_id = $1 and work_date = $2`, [hubA1, yesterday])
    await sql(`select private.hk4_autoclose($1)`, [hubA1])
    check((await sql(`select status, closed_mode from public.hk4_days where hub_id = $1 and work_date = $2`, [hubA1, yesterday])).rows[0]?.status === 'closed', `${size}: when the hours are over the day is closed again by itself`)

    // ===== 5. the rest =====
    await m.page.goto(`${BASE}/app/registers?book=pickup_return&hub=${hubA1}`); await m.page.waitForSelector('.reg-head, .reg-grid, .notice', { timeout: 15000 })
    for (const [who, o] of [['rider', r], ['hub manager', m], ['zonal manager', z]]) {
      check(o.calls.every(c => c.status < 400), `${size}: ${who}: no database call failed (${o.calls.filter(c => c.status >= 400).map(c => c.fn).join(',')})`)
      check(o.errs.length === 0, `${size}: ${who}: no browser error ${o.errs[0] ?? ''}`)
    }
    check(!r.calls.some(c => c.fn === 'hk4_day'), `${size}: the rider's page never asked for the manager's day`)
    await r.ctx.close(); await m.ctx.close(); await z.ctx.close()
  }
} finally { await browser.close(); await end() }
console.log(fails ? `\n${fails} check(s) failed` : '\nAll HK-04 workflow checks passed')
process.exit(fails ? 1 : 0)
