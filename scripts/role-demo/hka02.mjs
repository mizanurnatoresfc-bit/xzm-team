// HK-A02 in a real browser, against the local demo database (real RLS, real functions), as Rider, Hub Manager and Zonal Manager, phone size:
//  1. Backend write protection: with the pickup register switched off the page says "শীঘ্রই" AND the database refuses a direct write (55000).
//  2. Auto posting: the manager's approval alone puts the numbers on the main register (no final submit).
//  3. Pickup archive connection: the main register archive of the pickup book shows the HK-04 numbers (four columns), approved only.
//  4. Incomplete day: a closed old day that one rider never wrote is "অসম্পূর্ণ" in the archive and names the rider; a complete old day is final.
// Set-up: see README.md (`bash scripts/role-demo/reset-demo.sh`, `vite build --outDir dist-demo`). Run: PORT=4196 CHROME=/path node scripts/role-demo/hka02.mjs
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { rest, sql, end } from './gw.mjs'
const WEB = new URL('../../web/', import.meta.url).pathname
const { chromium, devices } = createRequire(WEB)('playwright')
const OUT = process.env.OUT || WEB + 'role-demo-out/hka02/'
mkdirSync(OUT, { recursive: true })
const PORT = Number(process.env.PORT || 4196), BASE = `http://localhost:${PORT}`
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const server = spawn('npx', ['vite', 'preview', '--outDir', WEB + 'dist-demo', '--port', String(PORT), '--strictPort'], { cwd: WEB, stdio: 'ignore' })
process.on('exit', () => { try { server.kill() } catch { /* already gone */ } })
for (let i = 0; i < 40; i++) { try { if ((await fetch(BASE)).ok) break } catch { /* not up yet */ } await new Promise(r => setTimeout(r, 250)) }

let fails = 0
const check = (ok, what, got = "") => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${!ok && got ? `  [${got}]` : ""}`) }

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
const day = async back => (await sql(`select (private.wf_today() - ${back})::text d`)).rows[0].d
const hubA1 = (await sql(`select tests.id('hub_a1') id`)).rows[0].id
const emp = Object.fromEntries((await sql(`select e.full_name, e.id from public.employees e where e.hub_id = $1`, [hubA1])).rows.map(r => [r.full_name, r.id]))
const rahim = emp['Rahim Rider'], kamal = emp['Kamal Rider']
const as = (who, stmt) => sql(`begin; select tests.login(tests.id('${who}')); ${stmt}; commit;`)
// a clean pickup book, both riders on duty for the last 40 days, every switch at its default
await sql(`begin; set local session_replication_role = replica;
  delete from public.hk4_entry_log where entry_id in (select id from public.hk4_entries where hub_id = '${hubA1}');
  delete from public.hk4_entries where hub_id = '${hubA1}'; delete from public.hk4_day_log where hub_id = '${hubA1}';
  delete from public.hk4_days where hub_id = '${hubA1}'; delete from public.hk4_times where hub_id = '${hubA1}';
  delete from public.wf_register_duty where hub_id = '${hubA1}' and register_kind = 'pickup_return';
  delete from public.system_settings where key = 'hub_registers.switches'; commit;`)
await as('hub_mgr', `select public.hk4_duty_assign('${hubA1}', '${rahim}'); select public.hk4_duty_assign('${hubA1}', '${kamal}')`)
await sql(`update public.wf_register_duty set assigned_at = now() - interval '40 days' where employee_id in ('${rahim}', '${kamal}')`)
await sql(`begin; set local session_replication_role = replica; update public.employees set joining_date = private.wf_today() - 40 where id in ('${rahim}', '${kamal}'); commit;`)

// a database call from inside the signed-in page: the same road the app uses (the request is answered by the local database as that user)
const rpc = (page, fn, args) => page.evaluate(async ([fn, args]) => {
  const r = await fetch(`https://xzmdemo.supabase.co/rest/v1/rpc/${fn}`, { method: 'POST', headers: { 'content-type': 'application/json', apikey: 'demo', authorization: 'Bearer x' }, body: JSON.stringify(args) })
  let body = null; try { body = await r.json() } catch { /* empty */ }
  return { status: r.status, body }
}, [fn, args])
const phone = { width: 390, height: 844 }
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
const shot = (page, n) => page.screenshot({ path: `${OUT}${n}.png`, fullPage: true })
const go = async (page, path) => { await page.goto(BASE + path); await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {}); await page.waitForTimeout(600) }
const text = page => page.locator('main').first().innerText()
try {
  const r = await open(browser, 'rider_login', phone, hubA1); const rp = await r.ctx.newPage()
  const m = await open(browser, 'hub_mgr', phone, hubA1); const mp = await m.ctx.newPage()
  const z = await open(browser, 'zonal_a', phone, hubA1); const zp = await z.ctx.newPage()

  // ===== 1. backend write protection =====
  await as('super', `select public.hub_register_switch_set('pickup_return', false)`)
  await go(rp, '/app/hub-registers/pickup-return')
  check(/শীঘ্রই/.test(await text(rp)), '1a switched off: the rider\'s pickup page says "শীঘ্রই"'); await shot(rp, '1-switched-off-rider')
  const off = await rpc(rp, 'hk4_save', { p_hub: hubA1, p_date: today, p_pickup_parcels: 5, p_pickup_merchants: 2, p_return_parcels: 1, p_return_merchants: 1 })
  check(off.status >= 400 && off.body?.code === '55000' && /এই খাতা এখন বন্ধ/.test(off.body?.message ?? ''), '1b switched off: a direct write from the signed-in rider is refused by the database (55000, Bangla reason)', `${off.status} ${off.body?.code}`)
  const offM = await rpc(mp.url() === 'about:blank' ? (await go(mp, '/app'), mp) : mp, 'hk4_save', { p_hub: hubA1, p_date: today, p_pickup_parcels: 5, p_pickup_merchants: 2, p_return_parcels: 1, p_return_merchants: 1, p_employee: rahim })
  check(offM.body?.code === '55000', '1c switched off: the hub manager cannot write for the rider either', String(offM.body?.code))
  check((await sql(`select count(*)::int c from public.hk4_entries where hub_id = $1`, [hubA1])).rows[0].c === 0, '1d switched off: nothing was written')
  await go(mp, `/app/registers?book=pickup_return&hub=${hubA1}`)
  check(!/crash/i.test(await text(mp)) && await mp.locator('main.crash').count() === 0, '1e switched off: the main register archive still opens (reading is untouched)')
  await as('super', `select public.hub_register_switch_set('pickup_return', true)`)
  const on = await rpc(rp, 'hk4_save', { p_hub: hubA1, p_date: today, p_pickup_parcels: 5, p_pickup_merchants: 2, p_return_parcels: 1, p_return_merchants: 1 })
  check(on.status === 200 && on.body?.status === 'submitted', '1f switched on again: the same write is accepted', `${on.status} ${on.body?.status}`)

  // ===== 2. auto posting + 3. the archive reads HK-04 =====
  const k = await rpc(mp, 'hk4_save', { p_hub: hubA1, p_date: today, p_pickup_parcels: 3, p_pickup_merchants: 1, p_return_parcels: 0, p_return_merchants: 0, p_employee: kamal })
  check(k.status === 200, '2a the manager writes for the second rider', String(k.status))
  const dayOf = async () => (await rpc(mp, 'hk_register_day', { p_hub: hubA1, p_kind: 'pickup_return', p_date: today })).body
  let d = await dayOf()
  const before = Number(d?.figures?.pickup_parcels ?? d?.figures?.pickup ?? -1)
  const e = (await sql(`select id, revision from public.hk4_entries where employee_id = $1 and work_date = $2`, [rahim, today])).rows[0]
  const ap = await rpc(mp, 'hk4_decide', { p_entry: e.id, p_revision: e.revision, p_approve: true })
  check(ap.status === 200, '2b the manager approves the rider\'s entry (one tap, no final submit)', String(ap.status))
  d = await dayOf()
  check(d?.figures?.source === 'hk4', '3a the archive day of the pickup book is read from HK-04', String(d?.figures?.source))
  check(Number(d?.figures?.pickup_parcels) === before + 5 && Number(d?.figures?.pickup_merchants) >= 2, '2c approval alone put the rider\'s 5 parcels / 2 merchants on the main register', `${before} -> ${d?.figures?.pickup_parcels}`)
  await go(mp, `/app/registers?book=pickup_return&hub=${hubA1}&d=${today}`)
  const at = await text(mp)
  check(/পিকআপ মার্চেন্ট/.test(at) && /রিটার্ন মার্চেন্ট/.test(at) && /Rahim Rider/.test(at), '3b the archive page shows the four HK-04 numbers and the rider by name'); await shot(mp, '3-archive-today')
  check(d?.state !== 'final', '2d today is not final while the day is still open', String(d?.state))

  // ===== 4. incomplete day =====
  const dA = await day(5), dB = await day(6)
  const put = (who, date) => sql(`insert into public.hk4_entries (hub_id, zone_id, employee_id, work_date, pickup_parcels, pickup_merchants, return_parcels, return_merchants, status, written_by, decided_at)
    values ($1, private.hub_zone($1), $2, $3, 4, 2, 0, 0, 'approved', 'rider', now())`, [hubA1, who, date])
  await put(rahim, dA)                       // day A: one rider never wrote
  await put(rahim, dB); await put(kamal, dB) // day B: everybody wrote, all approved
  const A = (await rpc(mp, 'hk_register_day', { p_hub: hubA1, p_kind: 'pickup_return', p_date: dA })).body
  const B = (await rpc(mp, 'hk_register_day', { p_hub: hubA1, p_kind: 'pickup_return', p_date: dB })).body
  check(A?.state === 'draft' && Number(A?.figures?.missing) >= 1 && (A?.rows ?? []).some(x => x.employee_id === kamal && x.review === 'missing'), '4a closed old day, one rider never wrote: NOT final, the missing rider is named', `${A?.state} missing=${A?.figures?.missing}`)
  check(B?.state === 'final', '4b closed old day, everybody wrote and approved: final by itself (no final submit, no lock)', String(B?.state))
  const late = await rpc(mp, 'hk4_save', { p_hub: hubA1, p_date: dA, p_pickup_parcels: 1, p_pickup_merchants: 1, p_return_parcels: 0, p_return_merchants: 0, p_employee: kamal })
  check(late.body?.code === '42501', '4c a closed day cannot be written by the manager', String(late.body?.code))
  await go(mp, `/app/registers?book=pickup_return&hub=${hubA1}&d=${dA}`)
  const ta = await text(mp)
  check(/অসম্পূর্ণ/.test(ta) && /লেখেননি/.test(ta) && /Kamal Rider/.test(ta), '4d the archive page says "অসম্পূর্ণ" and "লেখেননি" beside Kamal Rider'); await shot(mp, '4-archive-incomplete-day')
  await go(mp, `/app/hub-registers/pickup-return?date=${dA}`); await shot(mp, '4-writing-page-incomplete-day')
  const ro = await rpc(zp.url() === 'about:blank' ? (await go(zp, '/app'), zp) : zp, 'hk4_reopen', { p_hub: hubA1, p_date: dA, p_reason: 'Kamal forgot to write' })
  check(ro.status === 200, '4e the zonal manager reopens the incomplete day with a reason', `${ro.status} ${ro.body?.message ?? ''}`)
  const fix = await rpc(mp, 'hk4_save', { p_hub: hubA1, p_date: dA, p_pickup_parcels: 2, p_pickup_merchants: 1, p_return_parcels: 0, p_return_merchants: 0, p_employee: kamal })
  check(fix.status === 200, '4f while it is open the manager writes the missing rider\'s numbers', `${fix.status} ${fix.body?.message ?? ''}`)
  const A2 = (await rpc(mp, 'hk_register_day', { p_hub: hubA1, p_kind: 'pickup_return', p_date: dA })).body
  check(Number(A2?.figures?.missing) === 0 && Number(A2?.figures?.pickup_parcels) === 6, '4g nobody is missing now and the register shows 4 + 2 parcels', `missing=${A2?.figures?.missing} parcels=${A2?.figures?.pickup_parcels}`)
  await go(mp, `/app/registers?book=pickup_return&hub=${hubA1}&m=${today.slice(0, 7)}`); await shot(mp, '5-archive-month')
  for (const [n, page] of [['rider', rp], ['manager', mp]]) check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `5 ${n}: no sideways scrolling at 390 px`)
} finally { await browser.close(); await end() }
console.log(fails ? `\n${fails} HK-A02 check(s) FAILED` : '\nAll HK-A02 browser checks passed'); process.exit(fails ? 1 : 0)
