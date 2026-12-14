// TASK-09 — HK-A02 on the STAGING website, signed in through the real login page as the five DEMO roles (real Supabase staging,
// real RLS, real functions). Unlike the local scripts, writes here STAY on staging (the DEMO Hub's pickup book for today).
// Set-up:
//   cd web && VITE_SUPABASE_URL=https://mbpjvqeizwjjsvnbjerb.supabase.co VITE_SUPABASE_ANON_KEY=<staging publishable key> npx vite build --outDir dist-staging
//   DEMO_PASSWORD=<staging DEMO password> HUB_ID=<DEMO-HUB id> STAGING_KEY=<staging publishable key> PORT=5173 CHROME=/opt/pw-browsers/chromium node scripts/role-demo/hka02_staging_web.mjs
// Never point this at production: it refuses any build that is not the staging project.
import { spawn } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const WEB = new URL('../../web/', import.meta.url).pathname
const DIST = WEB + 'dist-staging'
const STAGING = 'mbpjvqeizwjjsvnbjerb', PRODUCTION = 'ndgnhvbpmtxrpplgsslz'
const bundle = readdirSync(DIST + '/assets').filter(f => f.endsWith('.js')).map(f => readFileSync(`${DIST}/assets/${f}`, 'utf8')).join('')
if (!bundle.includes(STAGING) || bundle.includes(PRODUCTION)) throw new Error('dist-staging is not a staging-only build')
const PASSWORD = process.env.DEMO_PASSWORD
if (!PASSWORD || !process.env.HUB_ID || !process.env.STAGING_KEY) throw new Error('set DEMO_PASSWORD, HUB_ID (DEMO Hub id) and STAGING_KEY (staging publishable key)')
const { chromium } = createRequire(WEB)('playwright')
const OUT = process.env.OUT || WEB + 'role-demo-out/hka02-staging/'
mkdirSync(OUT, { recursive: true })
const PORT = Number(process.env.PORT || 5173), LOCAL = `http://localhost:${PORT}`
// Staging's auth-login accepts only the origin https://staging.xzmteam.com (ALLOWED_ORIGINS). That host is not served from here, so the
// test browser answers requests for it from the local staging build: same files, same origin as the staging site, no server change.
const BASE = process.env.SITE || 'https://staging.xzmteam.com'
const server = spawn('npx', ['vite', 'preview', '--outDir', DIST, '--port', String(PORT), '--strictPort'], { cwd: WEB, stdio: 'ignore' })
process.on('exit', () => { try { server.kill() } catch { /* gone */ } })
for (let i = 0; i < 40; i++) { try { if ((await fetch(LOCAL)).ok) break } catch { /* not up */ } await new Promise(r => setTimeout(r, 250)) }

let passed = 0, failed = 0
const results = []
const check = (ok, what, got = '') => { ok ? passed++ : failed++; results.push({ ok, what, got: ok ? undefined : String(got) }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${!ok && got ? `  [${got}]` : ''}`) }
const step = async (what, fn) => { try { await fn() } catch (e) { check(false, what, e.message.split('\n')[0]) } }

const ROLES = { super: '1@xzm.com', zonal: '2@xzm.com', mgr: '3@xzm.com', staff: '4@xzm.com', rider: '5@xzm.com' }
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
const desktop = { viewport: { width: 1280, height: 860 } }
const proxyUrl = process.env.HTTPS_PROXY || process.env.https_proxy   // a sandbox with an outbound proxy: the browser must use it too
const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
  ...(proxyUrl ? { proxy: { server: proxyUrl, bypass: 'localhost,127.0.0.1' } } : {}) })
const shot = (page, n) => page.screenshot({ path: `${OUT}${n}.png`, fullPage: true })
const settle = async page => { await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {}); await page.waitForTimeout(800) }
const go = async (page, path) => { await page.goto(BASE + path); await settle(page) }
const main = page => page.locator('main').first().innerText().catch(() => '')

// sign in through the login page, as a person would
async function login(role, size = phone) {
  const ctx = await browser.newContext({ ...size, locale: 'bn-BD', timezoneId: 'Asia/Dhaka' })
  await ctx.route(/fonts\.(googleapis|gstatic)|openstreetmap\.org|project-osrm\.org/, r => r.abort())
  await ctx.route(u => u.origin === BASE, async r => {
    const res = await fetch(LOCAL + new URL(r.request().url()).pathname + new URL(r.request().url()).search)
    return r.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) })
  })
  const page = await ctx.newPage()
  const errors = []; page.on('pageerror', e => errors.push(e.message))
  await page.goto(BASE + '/login'); await settle(page)
  await page.getByLabel(/এমপ্লয়ি আইডি, মোবাইল বা ইমেইল|Employee ID, mobile or email/).fill(ROLES[role])
  await page.getByLabel(/^পাসওয়ার্ড$|^Password$/).fill(PASSWORD)
  await page.getByRole('button', { name: /সাইন ইন|Sign in/ }).click()
  // auth-login allows 20 sign-ins per address in 10 minutes; one retry after a pause instead of failing the whole run
  // a slow staging /token (20 s+) still signs in: wait for it, and press Sign in again only if the page is still the login form
  try { await page.waitForURL(/\/app/, { timeout: 45000 }) } catch {
    await page.waitForTimeout(70000)
    if (!/\/app/.test(page.url())) {
      await page.getByRole('button', { name: /সাইন ইন|Sign in/ }).click()
      await page.waitForURL(/\/app/, { timeout: 45000 })
    }
  }
  await settle(page)
  return { ctx, page, errors }
}
// a database call with the signed-in person's own session token (same road as the app)
const KEY = process.env.STAGING_KEY
const rpcK = (page, fn, args) => page.evaluate(async ([fn, args, ref, key]) => {
  const s = JSON.parse(localStorage.getItem(`sb-${ref}-auth-token`) || '{}')
  const r = await fetch(`https://${ref}.supabase.co/rest/v1/rpc/${fn}`, { method: 'POST',
    headers: { 'content-type': 'application/json', apikey: key, authorization: `Bearer ${s.access_token}` }, body: JSON.stringify(args) })
  let body = null; try { body = await r.json() } catch { /* empty */ }
  return { status: r.status, body }
}, [fn, args, STAGING, KEY])
const noSideScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
const coveredButtons = page => page.evaluate(() => [...document.querySelectorAll('button')].filter(b => {
  const r = b.getBoundingClientRect(); if (!r.width || !r.height) return false
  let pinned = false
  for (let e = b; e && e !== document.body; e = e.parentElement) { if (e.matches('.bottom-nav')) return false; if (/sticky|fixed/.test(getComputedStyle(e).position)) pinned = true }
  const top = pinned ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null
  return !!top && !b.contains(top) && !!top.closest('.bottom-nav')
}).map(b => b.innerText.trim()))
const until = async (fn, ms = 25000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true } catch { /* not yet */ } await new Promise(r => setTimeout(r, 500)) } return false }
const fill4 = async (scope, nums) => { const boxes = scope.locator('.hk4-boxes input'); for (let i = 0; i < 4; i++) await boxes.nth(i).fill(String(nums[i])) }
const card = (page, name) => page.locator('article.hk4-card', { has: page.locator('h3', { hasText: name }) })

const S_ref = {}   // for the finally block: the sessions and the switch helper, once they exist
try {
  // ===== 0. the five DEMO logins through the real login page =====
  const S = {}
  S_ref.S = S
  for (const r of Object.keys(ROLES)) await step(`0 ${r}: signs in through the login page`, async () => {
    // one retry: another release run may be signing the same DEMO account in on staging at the same moment (run 46588569255)
    try { S[r] = await login(r) } catch (e) { console.log(`retry ${r} sign-in once: ${e.message.split('\n')[0]}`); await new Promise(ok => setTimeout(ok, 5000)); S[r] = await login(r) }
    check(/\/app/.test(S[r].page.url()), `0 ${r}: signs in through the login page and lands in the app`, S[r].page.url())
  })
  const hubId = process.env.HUB_ID
  if (!S.mgr) throw new Error('the hub manager could not sign in')
  const today = process.env.DAY || await S.mgr.page.evaluate(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date()))
  const PICK = `/app/hub-registers/pickup-return?date=${today}`
  for (const r of ['zonal', 'super']) await S[r].page.evaluate(([h]) => { for (const k of Object.keys(localStorage)) if (k.startsWith('xzm_work_hub:')) localStorage.setItem(k, h) }, [hubId])

  // setup: step 7 switches the pickup register off and back on. A run stopped in between (a cancelled CI job) leaves it off,
  // and every later run then sees "শীঘ্রই". Put it back on first, as the Super Admin, the same call step 7 uses.
  const switchOn = async () => {
    const was = (await rpcK(S.super.page, 'hub_register_switches', {})).body?.pickup_return
    if (was === false) await rpcK(S.super.page, 'hub_register_switch_set', { p_kind: 'pickup_return', p_on: true })
    return was
  }
  S_ref.switchOn = switchOn
  await step('setup switch', async () => {
    const was = await switchOn()
    const now = (await rpcK(S.super.page, 'hub_register_switches', {})).body?.pickup_return
    check(now === true, was === false ? 'setup: the pickup register was left switched off by an interrupted run; switched back on' : 'setup: the pickup register is switched on', `${was} → ${now}`)
  })

  // setup: the manager puts the rider, the staff and himself on pickup duty (the duties page does the same call)
  await step('setup duty', async () => {
    const staff = (await rpcK(S.mgr.page, 'hk4_staff', { p_hub: hubId })).body
    const people = [...(staff?.assigned ?? []), ...(staff?.candidates ?? [])]
    for (const name of ['DEMO Rider', 'DEMO Staff', 'DEMO Hub Manager']) {
      const p = people.find(x => (x.name ?? x.full_name) === name)
      if (p && !(staff?.assigned ?? []).some(a => a.employee_id === p.employee_id)) await rpcK(S.mgr.page, 'hk4_duty_assign', { p_hub: hubId, p_employee: p.employee_id })
    }
    const after = (await rpcK(S.mgr.page, 'hk4_staff', { p_hub: hubId })).body?.assigned ?? []
    check(['DEMO Rider', 'DEMO Staff'].every(n => after.some(a => a.name === n)), 'setup: rider and staff are on the pickup duty of the DEMO Hub', JSON.stringify(after.map(a => a.name)))
  })

  // ===== 1. RIDER writes =====
  await step('1 rider writes', async () => {
    const p = S.rider.page; await go(p, PICK)
    const panel = p.locator('section.hk4-rider')
    await panel.waitFor({ timeout: 25000 }); await until(async () => !/লোড/.test(await panel.innerText()), 8000)
    const pre = (await rpcK(p, 'hk4_my', { p_hub: hubId, p_date: today })).body?.entry
    if (pre?.status === 'approved') {
      check(/অনুমোদিত/.test(await panel.innerText()) && await panel.getByRole('button', { name: /জমা দিন/ }).count() === 0,
        '1 rider: an already approved entry (earlier run) shows "approved" and cannot be re-sent by the rider')
    } else {
      await fill4(panel, [5, 2, 1, 1]); await panel.getByRole('button', { name: /^জমা দিন$|^আবার জমা দিন$/ }).click()
      check(await until(async () => /অপেক্ষায়/.test(await panel.innerText())), '1 rider: writes four numbers and sends; the page shows "waiting for approval"', (await panel.innerText()).slice(0, 160))
    }
    check(await noSideScroll(p), '1 rider: pickup page has no sideways scroll at 390 px'); await shot(p, '1-rider-sent')
    const reg = await rpcK(p, 'hk_register_day', { p_hub: hubId, p_kind: 'pickup_return', p_date: today })
    check(reg.status >= 400, '1 rider: cannot read the hub main register', reg.status)
  })
  // ===== 2. STAFF writes =====
  await step('2 staff writes', async () => {
    const p = S.staff.page; await go(p, PICK); await shot(p, '2-staff-page')
    const panel = p.locator('section.hk4-rider')
    const ui = await until(async () => await panel.locator('.hk4-boxes input').count() > 0, 15000)
    check(ui, '2 staff (on pickup duty): the pickup page shows the writing boxes', (await main(p)).slice(0, 80))
    const pre2 = (await rpcK(p, 'hk4_my', { p_hub: hubId, p_date: today })).body?.entry
    if (ui && pre2?.status === 'approved') {
      check(/অনুমোদিত/.test(await panel.innerText()), '2 staff: an already approved entry (earlier run) shows "approved"')
    } else if (ui) {
      await fill4(panel, [3, 1, 0, 0]); await panel.getByRole('button', { name: /^জমা দিন$|^আবার জমা দিন$/ }).click()
      check(await until(async () => /অপেক্ষায়/.test(await panel.innerText())), '2 staff: writes and sends', (await panel.innerText()).slice(0, 160))
    } else {   // FINDING: carry on through the staff member's own session (the same call the page makes) so the rest of the flow is tested
      const cur = (await rpcK(p, 'hk4_my', { p_hub: hubId, p_date: today })).body?.entry
      const w = await rpcK(p, 'hk4_save', { p_hub: hubId, p_date: today, p_pickup_parcels: 3, p_pickup_merchants: 1, p_return_parcels: 0, p_return_merchants: 0, p_revision: cur?.revision ?? null })
      check(w.status === 200 && w.body?.status === 'submitted', '2 staff: the database accepts the staff entry from the staff member\'s own session (API)', `${w.status} ${w.body?.code ?? w.body?.status}`)
    }
  })
  // ===== 3. HUB MANAGER approves the rider, sends the staff back, writes own entry =====
  await step('3 manager decides', async () => {
    const p = S.mgr.page; await go(p, PICK)
    if (!await until(async () => await card(p, 'DEMO Rider').count() > 0)) { await shot(p, '3-manager-no-cards'); throw new Error('manager page has no card: ' + (await main(p)).slice(0, 200).replace(/\n/g, ' / ')) }
    if (await card(p, 'DEMO Rider').getByRole('button', { name: 'অনুমোদন' }).count()) {
      await card(p, 'DEMO Rider').getByRole('button', { name: 'অনুমোদন' }).click()
      check(await until(async () => await card(p, 'DEMO Rider').getByRole('button', { name: 'অনুমোদন' }).count() === 0), '3 manager: approves the rider with one tap')
    } else check(/অনুমোদিত/.test(await card(p, 'DEMO Rider').innerText()), '3 manager: the rider entry shows as approved')
    const sc = card(p, 'DEMO Staff'); await sc.getByRole('button', { name: 'ফেরত' }).click()
    await sc.locator('.hk4-note input').fill('রিটার্ন সংখ্যা মেলেনি'); await sc.getByRole('button', { name: 'ফেরত পাঠান' }).click()
    check(await until(async () => /রিটার্ন সংখ্যা মেলেনি/.test(await card(p, 'DEMO Staff').innerText())), '3 manager: sends the staff entry back with a reason')
    const my = p.locator('section.hk4-rider')
    // A second run on the same day finds the manager's own entry already sent or approved: writing boxes shown disabled (HK04Rider: disabled={!writable}), nothing to fill.
    if (await my.count() && await my.locator('.hk4-boxes input:enabled').count()) { await fill4(my, [4, 2, 0, 0]); await my.getByRole('button', { name: /^জমা দিন$|^আবার জমা দিন$/ }).click(); await until(async () => /অপেক্ষায়/.test(await my.innerText())); await go(p, PICK) }
    else if (await my.count()) check(/অপেক্ষায়|অনুমোদিত/.test(await my.innerText()), '3 manager: own entry from an earlier run today is already sent or approved (no boxes to fill)')
    const mc = card(p, 'DEMO Hub Manager')
    await until(async () => await mc.count() > 0)
    check(await mc.count() > 0 && await mc.getByRole('button', { name: 'অনুমোদন' }).count() === 0, '3 manager: own entry is sent but has NO approve button for the manager (someone else approves)')
    const own = (await rpcK(p, 'hk4_day', { p_hub: hubId, p_date: today })).body?.people?.find(x => x.name === 'DEMO Hub Manager')?.entry
    if (own) { const d = await rpcK(p, 'hk4_decide', { p_entry: own.id, p_revision: own.revision, p_approve: true }); check(d.status >= 400, '3 manager: the database also refuses the manager approving the own entry', `${d.status}`) }
    check(await noSideScroll(p), '3 manager: pickup page has no sideways scroll at 390 px'); await shot(p, '3-manager-decided')
  })
  // ===== 4. STAFF sees the reason, corrects, sends again; manager approves =====
  await step('4 staff corrects', async () => {
    const p = S.staff.page; await go(p, PICK)
    const panel = p.locator('section.hk4-rider')
    const mine = (await rpcK(p, 'hk4_my', { p_hub: hubId, p_date: today })).body?.entry
    check(mine?.status === 'returned' && mine?.return_reason === 'রিটার্ন সংখ্যা মেলেনি', '4 staff: the "sent back" status and reason reach the staff member', `${mine?.status} ${mine?.return_reason}`)
    if (await panel.locator('.hk4-boxes input').count()) {
      check(/রিটার্ন সংখ্যা মেলেনি/.test(await panel.innerText()), '4 staff: the page shows the reason'); await shot(p, '4-staff-returned')
      await fill4(panel, [3, 1, 1, 1]); await panel.getByRole('button', { name: /আবার জমা দিন|জমা দিন/ }).click()
      check(await until(async () => /অপেক্ষায়/.test(await panel.innerText())), '4 staff: corrects and sends again')
    } else {
      const w = await rpcK(p, 'hk4_save', { p_hub: hubId, p_date: today, p_pickup_parcels: 3, p_pickup_merchants: 1, p_return_parcels: 1, p_return_merchants: 1, p_note: 'ঠিক করেছি', p_revision: mine?.revision })
      check(w.body?.status === 'submitted', '4 staff: corrects and sends again (own session, API — the page shows no hub)', `${w.status} ${w.body?.code ?? w.body?.status}`)
    }
    const m = S.mgr.page; await go(m, PICK)
    await card(m, 'DEMO Staff').getByRole('button', { name: 'অনুমোদন' }).click()
    check(await until(async () => await card(m, 'DEMO Staff').getByRole('button', { name: 'অনুমোদন' }).count() === 0), '4 manager: re-approves the corrected entry')
  })
  // ===== 5. ZONAL approves the manager's own entry; reads the daily and monthly register =====
  await step('5 zonal', async () => {
    const p = S.zonal.page; await go(p, PICK)
    const mc = card(p, 'DEMO Hub Manager')
    await until(async () => await mc.count() > 0 && (await mc.getByRole('button', { name: 'অনুমোদন' }).count() > 0 || /অনুমোদিত/.test(await mc.innerText())))
    if (await mc.getByRole('button', { name: 'অনুমোদন' }).count()) { await mc.getByRole('button', { name: 'অনুমোদন' }).click(); await until(async () => await mc.getByRole('button', { name: 'অনুমোদন' }).count() === 0) }
    const people = (await rpcK(p, 'hk4_day', { p_hub: hubId, p_date: today })).body?.people ?? []
    const own = people.find(x => x.name === 'DEMO Hub Manager')?.entry
    check(own?.status === 'approved', '5 zonal: approves the hub manager\'s own entry', own?.status); await shot(p, '5-zonal-pickup')
    // Approved entries can already exist when a staging run is repeated on the same day.
    const approved = people.filter(x => x.entry?.status === 'approved')
    const hasDemoEntries = ['DEMO Rider', 'DEMO Staff', 'DEMO Hub Manager'].every(name => approved.some(x => x.name === name))
    const expected = approved.reduce((sum, x) => sum + Number(x.entry.pickup_parcels), 0)
    const day = (await rpcK(p, 'hk_register_day', { p_hub: hubId, p_kind: 'pickup_return', p_date: today })).body
    check(hasDemoEntries && expected > 0 && day?.extra?.source === 'hk4' && Number(day?.figures?.pickup_parcels) === expected && day?.state !== 'final',
      '5 zonal: the open daily register equals the sum of approved HK-04 pickup entries', `${day?.figures?.pickup_parcels} actual / ${expected} approved · ${day?.state}`)
    await go(p, `/app/registers?book=pickup_return&hub=${hubId}&d=${today}`)
    check(await until(async () => /DEMO Rider/.test(await main(p))), '5 zonal: the archive day page lists the entries by name'); await shot(p, '5-zonal-archive-day')
    await go(p, `/app/registers?book=pickup_return&hub=${hubId}&m=${today.slice(0, 7)}`)
    check((await main(p)).length > 40, '5 zonal: the monthly register page opens'); await shot(p, '5-zonal-archive-month')
  })
  // ===== 6. HUB MANAGER: main register + attendance page on the phone =====
  await step('6 manager registers', async () => {
    const p = S.mgr.page; await go(p, `/app/registers?book=pickup_return&hub=${hubId}&d=${today}`)
    check(await until(async () => /DEMO Staff/.test(await main(p))), '6 manager: sees the approved entries in the main register'); await shot(p, '6-manager-archive-day')
    await go(p, '/app/attendance?view=hub&tab=final')   // HK-02 merged into the one attendance page (#420)
    const covered = await coveredButtons(p)
    check(covered.length === 0, '6 manager: attendance page — no Save/Submit button hidden under the bottom menu (390 px)', covered.join(' | '))
    check(await noSideScroll(p), '6 manager: attendance page has no sideways scroll'); await shot(p, '6-manager-attendance')
  })
  // ===== 7. SUPER ADMIN: global switch; the page and the database both refuse =====
  await step('7 super switch', async () => {
    const off = await rpcK(S.super.page, 'hub_register_switch_set', { p_kind: 'pickup_return', p_on: false })
    check(off.status < 300, '7 super admin: switches the pickup register off', `${off.status} ${JSON.stringify(off.body)?.slice(0, 120)}`)
    const p = S.rider.page; await go(p, PICK)
    check(/শীঘ্রই/.test(await main(p)), '7 rider: the switched-off page says "শীঘ্রই"'); await shot(p, '7-rider-switched-off')
    // a write that passes every other rule (manager correcting the rider, current revision) — only the switch guard can stop it
    const rr = (await rpcK(S.mgr.page, 'hk4_day', { p_hub: hubId, p_date: today })).body?.people?.find(x => x.name === 'DEMO Rider')
    const w = await rpcK(S.mgr.page, 'hk4_save', { p_hub: hubId, p_date: today, p_pickup_parcels: 9, p_pickup_merchants: 1, p_return_parcels: 0, p_return_merchants: 0, p_employee: rr?.employee_id, p_revision: rr?.entry?.revision ?? null })
    check(w.body?.code === '55000', '7 switched off: a direct API write (manager correction, current revision) is refused by the database guard (55000)', `${w.status} ${w.body?.code}`)
    const after = (await rpcK(S.mgr.page, 'hk4_day', { p_hub: hubId, p_date: today })).body?.people?.find(x => x.name === 'DEMO Rider')?.entry
    check(after?.pickup_parcels === rr?.entry?.pickup_parcels && after?.revision === rr?.entry?.revision, '7 switched off: nothing changed in the entry')
    for (const r of ['zonal', 'mgr']) { const x = await rpcK(S[r].page, 'hub_register_switch_set', { p_kind: 'pickup_return', p_on: true }); check(x.status >= 400, `7 ${r}: cannot use the global switch`, x.status) }
    const on = await rpcK(S.super.page, 'hub_register_switch_set', { p_kind: 'pickup_return', p_on: true })
    check(on.status < 300 && (await rpcK(S.super.page, 'hub_register_switches', {})).body?.pickup_return === true, '7 super admin: switches it back on')
  })
  // ===== 8. desktop =====
  await step('8 desktop', async () => {
    const d = await login('mgr', desktop)
    await go(d.page, PICK); check(await until(async () => await card(d.page, 'DEMO Rider').count() > 0), '8 desktop 1280 px: manager pickup page shows the people'); await shot(d.page, '8-desktop-manager-pickup')
    await go(d.page, `/app/registers?book=pickup_return&hub=${hubId}&d=${today}`); await shot(d.page, '8-desktop-archive-day')
    check(d.errors.length === 0, '8 desktop: no page errors', d.errors.join(' | '))
  })
  for (const r of Object.keys(ROLES)) if (S[r]) check(S[r].errors.length === 0, `9 ${r}: no browser page errors during the walk`, S[r].errors.join(' | ').slice(0, 200))
} finally {
  // never leave the pickup register switched off, whatever failed above
  try { if (S_ref.S?.super) await S_ref.switchOn?.() } catch { /* the next run's setup switches it on */ }
  await browser.close()
}
console.log(`\nPASSED ${passed}  FAILED ${failed}`)
console.log(JSON.stringify({ passed, failed, failures: results.filter(r => !r.ok) }))
process.exit(failed ? 1 : 0)
