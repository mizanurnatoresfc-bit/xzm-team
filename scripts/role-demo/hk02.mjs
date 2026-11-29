// HK-02 real workflow, in a real browser, against the local demo database (real RLS, real att_* functions).
// A staff member gave attendance; the hub manager returns one, approves, writes, corrects and submits ONCE; the zonal manager reopens.
// Set-up: see README.md (xzm_demo with every migration + seed.sql, `vite build --outDir dist-demo`). Run:
//   PGHOST=… PGPORT=… PGUSER=postgres PGDATABASE=xzm_demo CHROME=/path/to/chrome node scripts/role-demo/hk02.mjs
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { rest, sql, end } from './gw.mjs'
const WEB = new URL('../../web/', import.meta.url).pathname
const { chromium } = createRequire(WEB)('playwright')
const OUT = process.env.OUT || WEB + 'role-demo-out/hk02/'
mkdirSync(OUT, { recursive: true })
const PORT = Number(process.env.PORT || 4190), BASE = `http://localhost:${PORT}`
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
  const ctx = await browser.newContext({ viewport, locale: 'bn-BD', timezoneId: 'Asia/Dhaka' })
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
// A clean day for each run: the demo database keeps its history rules (no deletes), so the reset switches those triggers off for this one batch.
const resetDay = async () => {
  await sql(`begin; set local session_replication_role = replica;
    delete from public.att_explanations where line_id in (select l.id from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id where s.hub_id = '${hubA1}' and s.work_date = '${today}');
    delete from public.att_day_lines where sheet_id in (select id from public.att_day_sheets where hub_id = '${hubA1}' and work_date = '${today}');
    delete from public.att_sheet_versions where sheet_id in (select id from public.att_day_sheets where hub_id = '${hubA1}' and work_date = '${today}');
    delete from public.att_day_sheets where hub_id = '${hubA1}' and work_date = '${today}';
    delete from public.att_reopen_windows where hub_id = '${hubA1}';
    delete from public.attendance_records where work_date = '${today}' and employee_id in (select id from public.employees where hub_id = '${hubA1}');
    delete from public.attendance_self_marks where work_date = '${today}' and employee_id in (select id from public.employees where hub_id = '${hubA1}');
    commit;`)
  // Rahim and Jamal gave their own attendance this morning
  await sql(`insert into public.attendance_self_marks (employee_id, hub_id, work_date, kind, status) values ($1, $3, $4, 'present', 'waiting'), ($2, $3, $4, 'present', 'waiting')`, [rahim.id, jamal.id, hubA1, today])
}

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
try {
  for (const [size, viewport] of [['phone', { width: 390, height: 844 }], ['pc', { width: 1366, height: 800 }]]) {
    await resetDay()
    const { ctx, calls } = await open(browser, 'hub_mgr', viewport, hubA1)
    const page = await ctx.newPage()
    const errs = []; page.on('pageerror', e => errs.push(String(e)))
    const fits = async w => check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${size}: ${w} does not scroll sideways`)
    const shot = n => page.screenshot({ path: `${OUT}${size}-${n}.png`, fullPage: true })

    // 1. every assigned staff member is on the register, nobody added by hand
    await page.goto(`${BASE}/app/hub-registers/attendance`); await page.waitForSelector('.hk02-card', { timeout: 15000 })
    check(await page.locator('.hk02-card').count() === staff.length, `${size}: all ${staff.length} staff of the hub are on the register by themselves`)
    check(await page.locator('.hk02-card', { hasText: 'Rahim Rider' }).locator('text=উপস্থিত বলেছেন').count() === 1, `${size}: a staff member's own attendance is shown on the card`)
    await fits('the day'); await shot('1-day')

    // 2. return Rahim's own attendance with a reason
    const rcard = page.locator('.hk02-card', { hasText: 'Rahim Rider' })
    await rcard.getByRole('button', { name: 'ফেরত দিন' }).first().click()
    await rcard.locator('.hk02-return input').fill('হাবে আপনাকে দেখিনি')
    await rcard.getByRole('button', { name: 'ফেরত পাঠান' }).click()
    await rcard.locator('text=ফেরত দেওয়া হয়েছে').waitFor({ timeout: 10000 })
    const mark = (await sql(`select status, decide_note from public.attendance_self_marks where employee_id = $1 and work_date = $2`, [rahim.id, today])).rows[0]
    check(mark.status === 'rejected' && /দেখিনি/.test(mark.decide_note ?? ''), `${size}: the staff member's own attendance went back with the reason (${mark.status})`)

    // 3. the manager approves / writes every line and answers the Steadfast Courier questions
    const cards = page.locator('.hk02-card')
    const yday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10)
    const q = (c, text) => c.locator('.st-q', { hasText: text })
    for (let i = 0; i < await cards.count(); i++) {
      const c = cards.nth(i), name = (await c.locator('h3').innerText())
      if (/Jamal/.test(name)) {              // gave attendance himself, the manager does not agree: absent, did NOT apply online -> the application has to be made
        await c.getByRole('button', { name: /^(না)$/ }).first().click()
        await c.getByRole('button', { name: 'অনুপস্থিত', exact: true }).click()
        await q(c, 'অনলাইনে আবেদন করেছেন').getByRole('button', { name: 'না' }).click()
        check(await c.locator('input[type=date]').inputValue() === today, `${size}: "no application" selects that day's date by itself`)
        check(await c.getByText('আবেদন করতে হবে').count() >= 1, `${size}: "the application has to be made" is shown`)
        continue
      }
      if (/Karim/.test(name)) {              // late, did NOT tell beforehand -> the person is asked
        await c.getByRole('button', { name: 'দেরিতে', exact: true }).click()
        await c.locator('input[type=time]').fill('10:30')
        await q(c, 'আগে জানিয়েছেন').getByRole('button', { name: 'না' }).click()
        await q(c, 'অনলাইন হাজিরা দিয়েছেন').getByRole('button', { name: 'হ্যাঁ' }).click()
        continue
      }
      if (await c.getByRole('button', { name: 'হ্যাঁ' }).count() && /Rahim/.test(name)) await c.getByRole('button', { name: /^(না)$/ }).first().click()   // Rahim: returned, so "না"
      await c.getByRole('button', { name: 'উপস্থিত', exact: true }).click()
      if (/Kamal/.test(name)) {              // did NOT give attendance online -> the application date is required
        await q(c, 'অনলাইন হাজিরা দিয়েছেন').getByRole('button', { name: 'না' }).click()
        check(!(await page.getByRole('button', { name: 'খসড়া সংরক্ষণ' }).isDisabled()) && await page.locator('.hk02-problems', { hasText: 'Kamal' }).count() === 1, `${size}: "not given online" without the date is listed as missing`)
        await q(c, 'অনলাইন হাজিরা দিয়েছেন').locator('input[type=date]').fill(yday)
        await q(c, 'অনলাইন হাজিরা দিয়েছেন').locator('input[maxlength="60"]').fill('OUT-2026-77')
      } else {
        await q(c, 'অনলাইন হাজিরা দিয়েছেন').getByRole('button', { name: 'হ্যাঁ' }).click()
      }
    }
    // a draft first (nothing is final yet)
    await page.getByRole('button', { name: 'খসড়া সংরক্ষণ' }).click(); await page.locator('.da-toast', { hasText: 'খসড়া সংরক্ষিত' }).waitFor({ timeout: 10000 })
    check((await sql(`select status from public.att_day_sheets where hub_id = $1 and work_date = $2`, [hubA1, today])).rows[0]?.status === 'draft', `${size}: saving keeps the day a draft`)
    check((await sql(`select count(*)::int c from public.attendance_records where work_date = $1 and employee_id = any($2)`, [today, staff.map(s => s.id)])).rows[0].c === 0, `${size}: nothing is on the main register before the manager submits`)
    await fits('the filled day'); await shot('2-filled')

    // 4. ONE submit = final and on the main register
    check(await page.getByRole('button', { name: /জমা দিন — চূড়ান্ত/ }).isEnabled(), `${size}: the single submit button is ready`)
    check(await page.getByText(/Final Submit/).count() >= 1 && await page.getByRole('button', { name: /Final Submit/i }).count() === 0, `${size}: there is no second Final Submit button`)
    await page.getByRole('button', { name: /জমা দিন — চূড়ান্ত/ }).click(); await page.locator('.hk02-locked').waitFor({ timeout: 15000 })
    const sheet = (await sql(`select status from public.att_day_sheets where hub_id = $1 and work_date = $2`, [hubA1, today])).rows[0]
    const recs = (await sql(`select e.full_name, r.status from public.attendance_records r join public.employees e on e.id = r.employee_id where r.work_date = $1 and r.employee_id = any($2)`, [today, staff.map(s => s.id)])).rows
    check(sheet.status === 'submitted' && recs.length >= staff.length - 1, `${size}: one submit made the day final and put ${recs.length} lines on the main register`)
    const kamal = staff.find(x => x.full_name === 'Kamal Rider'), karim = staff.find(x => x.full_name === 'Karim Zonal')
    check(recs.find(r => r.full_name === 'Jamal Rider')?.status === 'absent'
      && (await sql(`select l.absence_app_date::text d, l.absence_app_ref r, l.online_marked om from public.att_day_lines l join public.att_day_sheets s on s.id = l.sheet_id where s.hub_id = $1 and s.work_date = $2 and l.employee_id = $3`, [hubA1, today, kamal.id])).rows[0]?.r === 'OUT-2026-77',
      `${size}: "not given online" kept the application date and reference on the line`)
    const asked = (await sql(`select e.full_name n, q.reason r from public.att_explanations q join public.employees e on e.id = q.employee_id where q.work_date = $1 and q.hub_id = $2 order by 1, 2`, [today, hubA1])).rows
    check(asked.some(x => x.n === 'Jamal Rider' && x.r === 'no_application') && asked.some(x => x.n === 'Karim Zonal' && x.r === 'late'),
      `${size}: not applied online and not told beforehand: the staff are asked (${asked.map(x => x.n + ':' + x.r).join(', ')})`)
    check(await page.getByRole('button', { name: /জমা দিন/ }).count() === 0 && await page.locator('.hk02-locked').count() === 1, `${size}: the submitted day is locked, no submit button`)
    check(await page.locator('.hk02-unlock').count() === 0, `${size}: the hub manager has no unlock box (only the zonal manager reopens)`)
    await fits('the final day'); await shot('3-final')

    // 5. the monthly view and an older day
    await page.getByRole('tab', { name: 'মাসিক' }).click(); await page.waitForSelector('.hk02-days', { timeout: 10000 })
    check(await page.locator('.hk02-card').count() === staff.length && await page.locator('.hk02-cell.p').count() >= 1, `${size}: the monthly register lists everybody with present days`)
    await fits('the month'); await shot('4-month')
    await page.locator('.hk02-card', { hasText: 'Kamal Rider' }).locator('.hk02-cell.p').last().click(); await page.waitForSelector('.hk02-locked', { timeout: 10000 })   // tapping a day opens that day
    await page.getByRole('tab', { name: 'পুরোনো' }).click(); await page.waitForSelector('.hk02-olddays')
    check(await page.locator('.hk02-olddays button').count() === 14 && await page.locator('a[href*="/app/registers?book=attendance"]').count() >= 1, `${size}: older days: last 14 days and the archive link`)
    await page.goto(`${BASE}/app/registers?book=attendance&hub=${hubA1}&d=${today}`); await page.waitForSelector('.reg-day .reg-state', { timeout: 15000 })
    check((await page.locator('.reg-day .reg-state').innerText()).includes('চূড়ান্ত'), `${size}: HK-01 archive shows the day as চূড়ান্ত`)
    check(calls.every(c => c.status < 400), `${size}: no database call failed (${calls.filter(c => c.status >= 400).map(c => c.fn).join(',')})`)
    check(errs.length === 0, `${size}: no browser error ${errs[0] ?? ''}`)
    await ctx.close()

    // 6. the zonal manager reopens the day with a reason
    const z = await open(browser, 'zonal_a', viewport, hubA1); const zp = await z.ctx.newPage()
    await zp.goto(`${BASE}/app/hub-registers/attendance?date=${today}`); await zp.waitForSelector('.hk02-card, .notice', { timeout: 15000 })
    const hasBox = await zp.locator('.hk02-unlock').count()
    if (hasBox) {
      await zp.locator('.hk02-unlock input').fill('একজনের সময় ভুল ছিল')
      await zp.getByRole('button', { name: 'সংশোধনের জন্য খুলুন' }).click(); await zp.locator('.hk02-reopened').waitFor({ timeout: 10000 })
    }
    check(hasBox === 1 && (await sql(`select status from public.att_day_sheets where hub_id = $1 and work_date = $2`, [hubA1, today])).rows[0]?.status === 'draft', `${size}: the zonal manager reopened the submitted day with a reason`)
    await z.ctx.close()
  }
} finally { await browser.close(); await end() }
console.log(fails ? `\n${fails} check(s) failed` : '\nAll HK-02 workflow checks passed')
process.exit(fails ? 1 : 0)
