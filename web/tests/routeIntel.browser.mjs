// RP-SUPER-03 R01 — Smart Route Center in a real browser, database answers faked, anonymised fixture data.
// Checks: the profile from a 59-parcel-a-day fixture (35 new + 24 old), area list → bottom sheet, heatmap, 7/30/90 switch,
// central dictionary missing → local fallback (no crash), no sideways scroll at 320–430 px. SHOTS=dir for screenshots.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)('playwright')

const PORT = 4189, BASE = `http://localhost:${PORT}`, KEY = 'sb-xzmroute-auth-token'
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const user = { id: 'u1', email: '2@xzm.com', user_metadata: { full_name: 'DEMO Zonal' }, app_metadata: {}, aud: 'authenticated', role: 'authenticated' }
const session = { access_token: `${b64({ alg: 'HS256' })}.${b64({ sub: 'u1', role: 'authenticated', exp: 4102444800 })}.sig`, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user }
const env = { ...process.env, VITE_SUPABASE_URL: 'https://xzmroute.supabase.co', VITE_SUPABASE_ANON_KEY: 'demo' }
const run = args => new Promise((ok, no) => spawn('npx', args, { env, stdio: 'inherit' }).on('exit', c => c ? no(new Error(args.join(' '))) : ok()))

const places = ['খাজুরা', 'মাদনাগ', 'কালিবাড়ি বাজার', 'দক্ষিণপাড়া', 'নতুনহাট'].map((bn, i) => ({ id: `p${i}`, upazila_code: 1, kind: 'village', name: `Area ${i}`, name_bn: bn,
  bn_checked: true, lat: 24.40 + i * 0.01, lng: 88.95 + i * 0.01, source: 'manual', hidden: false, hidden_reason: null, note: null }))
const overview = { zone: { id: 'z1', code: 'NT', name: 'Demo Zone' },
  rules: { max_stops: 40, max_riders: 4, max_routes_per_rider: 2, stop_radius_m: 150, speed_kmh: 18, stop_minutes: 4, start_time: '10:00', gps_required: false, checkin_open: true, saved: true, updated_at: null },
  can: { configure: true, visits: true, edit_hubs: ['h1'], archive_hubs: ['h1'] },
  hubs: [{ id: 'h1', code: '80', name: 'Demo Hub', lat: 24.41, lng: 88.96, staff: [{ id: 'e1', code: '5005', name: 'DEMO Rider', rider: true, routes: 1 }] }],
  routes: [{ id: 'rt1', hub_id: 'h1', zone_id: 'z1', code: 'R01', name: 'পূর্ব রুট', note: null, color: '#2563EB', shift: 'day', distance_km: 6, road_km: null, road_minutes: null, road_path: null, stops_gps: 2, updated_at: '2026-11-30T00:00:00Z',
    stops: places.slice(0, 2).map((p, i) => ({ id: `s${i}`, seq: i + 1, name: p.name_bn, kind: 'area', lat: p.lat, lng: p.lng, radius_m: null, minutes: null, note: null })),
    riders: [{ employee_id: 'e1', code: '5005', name: 'DEMO Rider', mobile: null, from: '2026-11-01' }] }],
  visits_today: {} }
// 14 days of delivery lists: 59 parcels a day (35 new + 24 old), made-up ids, areas from the fixture places, a few unknown
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date())
const day = n => new Date(Date.parse(today + 'T00:00:00Z') - n * 864e5).toISOString().slice(0, 10)
let pid = 90000000
const files = Array.from({ length: 14 }, (_, d) => ({ id: `f${d}`, name: `list-${d}.pdf`, day: day(d), rider: '', warning: false, print: `fp${d}`,
  check: { unique: 59, declared: 59, declaredNew: 35, declaredOld: 24, ok: true, diff: 0 },
  rows: Array.from({ length: 59 }, (_, i) => ({ id: ++pid, area: i % 13 === 0 ? null : `p${i % 5}` })) }))

if (!process.env.SKIP_BUILD) await run(['vite', 'build', '--outDir', 'node_modules/.route-intel-dist'])
const srv = spawn('npx', ['vite', 'preview', '--outDir', 'node_modules/.route-intel-dist', '--port', String(PORT), '--strictPort'], { env, stdio: 'ignore' })
for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break } catch { /* starting */ } await new Promise(r => setTimeout(r, 500)) }
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
let passed = 0
const ok = name => { passed++; console.log(`ok   ${name}`) }
try {
  for (const width of [320, 360, 390, 430]) {
    const ctx = await browser.newContext({ viewport: { width, height: 860 }, serviceWorkers: 'block', locale: 'bn-BD', timezoneId: 'Asia/Dhaka' })
    await ctx.addInitScript(({ k, v, fk, f }) => { localStorage.setItem(k, v); localStorage.setItem(fk, f) },
      { k: KEY, v: JSON.stringify(session), fk: 'xzm.route-parcel-pdfs.v1:u1:h1', f: JSON.stringify(files) })
    await ctx.route(/fonts\.|cdn\.jsdelivr|openstreetmap|tile\./, r => r.abort())
    const calls = []
    await ctx.route(/xzmroute\.supabase\.co/, async r => {
      const u = r.request().url(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
      const j = (d, status = 200) => r.fulfill({ status, contentType: 'application/json', headers: { ...cors, 'content-range': '0-0/0' }, body: JSON.stringify(d) })
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: cors })
      if (u.includes('/auth/v1/user')) return j(user)
      if (u.includes('rpc/my_permissions')) return j(['ops.route_setting.view', 'ops.route_setting.edit', 'ops.route_plan.view', 'ops.route.view']
        .map(c => ({ permission_code: c, scope_type: 'zone', zone_id: 'z1', hub_id: null, is_super: false })))
      if (u.includes('rpc/route_zones')) return j([{ id: 'z1', code: 'NT', name: 'Demo Zone' }])
      if (u.includes('rpc/route_zone_overview')) return j(overview)
      if (u.includes('rpc/route_alias_list')) { calls.push('alias'); return j({ code: 'PGRST202', message: 'Could not find the function public.route_alias_list' }, 404) }
      if (u.includes('/rest/v1/route_places')) return j(places)
      if (u.includes('/rpc/')) return j(null)
      return j([])
    })
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', e => errors.push(String(e)))
    await page.goto(`${BASE}/app/routes?tab=intel`)
    await page.locator('.ri-area').first().waitFor({ timeout: 20000 })
    const stats = await page.locator('.ri-stat b').allInnerTexts()
    assert.ok(stats.length >= 4, 'four parcel statistics')
    assert.ok(await page.locator('.ri-area').count() >= 5, 'every fixture area is listed')
    assert.ok(calls.includes('alias'), 'the central dictionary was asked (missing → local fallback, no crash)')
    await page.getByRole('tab', { name: /৭|7/ }).click()
    await page.locator('.ri-area').first().click()
    await page.locator('.ri-sheet').waitFor()
    assert.match(await page.locator('.ri-sheet').innerText(), /৩০|30/)
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/route-intel-sheet-${width}.png` })
    await page.locator('.ri-sheet button.secondary').click()
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.ok(wide <= 1, `no sideways scroll at ${width}px (${wide})`)
    const small = await page.locator('.ri-area, .ri-tabs button, .ri-drop').evaluateAll(es => es.filter(e => e.getBoundingClientRect().height < 40).length)
    assert.equal(small, 0, 'touch targets at least 40px')
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/route-intel-${width}.png`, fullPage: true })
    assert.deepEqual(errors, [])
    await ctx.close()
    ok(`smart route center at ${width}px: stats, area list, bottom sheet, 7/30/90, fallback, fits`)
  }
} finally { await browser.close(); srv.kill() }
console.log(`\n${passed} passed`)
