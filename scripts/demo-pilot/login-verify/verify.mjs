// DEMO Pilot — login check through the app's own sign-in (Login page → auth-login Edge Function → setSession).
// Local Supabase (http://127.0.0.1:54321), or staging with TARGET=staging (see below); never production. Never prints, logs or screenshots the password or any token.
//   node verify.mjs login     7 sign-ins in the browser; panel + own assignment; screenshots; keeps each session for later
//   node verify.mjs probe     same API reads with each kept session (before / after cleanup)
//   node verify.mjs relogin   sign-in, refresh-token and browser reload with the kept sessions (after cleanup)
// Env: PILOT_PW_FILE (file holding the pilot password), ANON (local anon key), STATE_DIR (private folder for sessions),
//      SHOTS (screenshot folder), APP (default http://localhost:5173), API (default http://127.0.0.1:54321)
import { createRequire } from 'module'
import crypto from 'crypto'
import fs from 'fs'
const { chromium } = createRequire(import.meta.url)('playwright')

// TARGET=staging: the staging project only (production is refused). Staging's auth-login accepts only the origin
// https://staging.xzmteam.com, so the browser opens that address and every request for it is answered from a local build
// of this checkout (SITE, e.g. vite preview) — the same approach as web/tests/e2e/lib.mjs.
const STAGING_REF = 'mbpjvqeizwjjsvnbjerb', PROD_REF = 'ndgnhvbpmtxrpplgsslz'
const STAGING = process.env.TARGET === 'staging'
const APP = STAGING ? 'https://staging.xzmteam.com' : process.env.APP ?? 'http://localhost:5173'
const API = STAGING ? `https://${STAGING_REF}.supabase.co` : process.env.API ?? 'http://127.0.0.1:54321'
if (API.includes(PROD_REF)) throw new Error('never production')
if (!STAGING && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(API)) throw new Error('local Supabase or TARGET=staging only')
const SITE = process.env.SITE ?? 'http://localhost:4173'
async function newCtx(b, opts) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, ...opts })
  if (STAGING) await ctx.route(u => u.origin === APP, async r => {
    const u = new URL(r.request().url()); const res = await fetch(SITE + u.pathname + u.search)
    return r.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) })
  })
  return ctx
}
const ANON = process.env.ANON, STATE = process.env.STATE_DIR, SHOTS = process.env.SHOTS
const PW = fs.readFileSync(process.env.PILOT_PW_FILE, 'utf8').trim()
const uid = s => { const h = crypto.createHash('md5').update(s).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` }
const HUB = uid('xzm-demo-pilot/hub')
const scrub = s => String(s).split(PW).join('<redacted>').replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '<token>')
const log = (...a) => console.log(scrub(a.join(' ')))

// expected panel and own assignment, as the app shows them (Bangla UI text)
const PEOPLE = [
  { k: 'manager', panel: ['হাব ম্যানেজার'], home: ['Pilot DEMO Hub (test only)', 'খাতা: খোলা'],
    page: '/app/staff/list', need: ['Pilot Rider One', 'Pilot Rider Two', 'Pilot Driver', 'Pilot Helper', 'Pilot Sorter', 'Pilot Loader'],
    what: 'Hub Manager dashboard; own hub PILOT-HUB, today\'s khata open, own 7 staff' },
  { k: 'rider1', panel: ['স্টাফ প্যানেল', 'রাইডার'], home: ['Pilot route 1', 'পাঠান → Pilot Hub Manager'],
    what: 'Staff panel (rider); route PILOT-R1, send to the Pilot Hub Manager\'s khata' },
  { k: 'rider2', panel: ['স্টাফ প্যানেল', 'রাইডার'], page: '/app/accounts/mine', need: ['Pilot DEMO Hub (test only)', '৳ ১০০'],
    what: 'Staff panel (rider); own khata line (1 delivery, ৳100) on My accounts' },
  { k: 'driver', panel: ['স্টাফ প্যানেল', 'সাধারণ স্টাফ'], link: '/app/fleet/mine', page: '/app/fleet/mine', need: ['Pilot truck', 'ড্রাইভার', 'হেল্পার: Pilot Helper'],
    what: 'Staff panel; My vehicle = PILOT-V1 as driver' },
  { k: 'helper', panel: ['স্টাফ প্যানেল', 'সাধারণ স্টাফ'], link: '/app/fleet/mine', page: '/app/fleet/mine', need: ['Pilot truck', 'হেল্পার', 'ড্রাইভার: Pilot Driver'],
    what: 'Staff panel; My vehicle = PILOT-V1 as helper' },
  { k: 'sorter', panel: ['স্টাফ প্যানেল', 'সাধারণ স্টাফ'], home: ['আমার সর্টিং ডিউটি — Pilot sorting center'], link: '/app/fleet/mine', page: '/app/fleet/mine',
    need: ['আমার সর্টিং ডিউটি · Pilot sorting center (test only)', 'Pilot sorting route 1', '১২ পার্সেল · ২ ব্যাগ'], start: true,
    what: 'Staff panel → My sorting duty: PILOT-SC, route PILOT-SR1, today\'s 12 parcels / 2 bags; starts the trip with the app\'s button' },
  { k: 'loader', panel: ['স্টাফ প্যানেল', 'সাধারণ স্টাফ'], home: ['আমার সর্টিং ডিউটি — Pilot sorting center'], link: '/app/fleet/mine', page: '/app/fleet/mine',
    need: ['আমার সর্টিং ডিউটি · Pilot sorting center (test only)', 'Pilot sorting route 1', 'ছেড়েছে'],
    what: 'Staff panel → My sorting duty: PILOT-SC, route PILOT-SR1, and the trip the sorter started' },
]
const ONLY = (process.env.ONLY ?? '').split(',').filter(Boolean)
const people = ONLY.length ? PEOPLE.filter(p => ONLY.includes(p.k)) : PEOPLE
const text = async page => (await page.locator('body').innerText()).replace(/\s+/g, ' ')
const settle = async page => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(2000) }

async function login(b) {
  let pass = 0
  for (const p of people) {
    const ctx = await newCtx(b)
    const page = await ctx.newPage(); const errs = []
    page.on('response', r => { if (/\/rest\/v1\/|functions\/v1/.test(r.url()) && r.status() >= 400) errs.push(r.status() + ' ' + r.url().split('/').pop().split('?')[0]) })
    await page.goto(APP + '/staff/login')
    await page.locator('input[autocomplete=username]').fill(`pilot-${p.k}@pilot.xzmteam.invalid`)
    await page.locator('input[autocomplete=current-password]').fill(PW)
    await page.locator('button.lg-go').click()
    const signedIn = await page.waitForURL(/\/app/, { timeout: 30000 }).then(() => true, () => false)
    await settle(page)
    const fails = []
    if (!signedIn) fails.push('not signed in: ' + (await text(page)).slice(0, 160))
    const home = signedIn ? await text(page) : ''
    for (const s of p.panel) if (!home.includes(s)) fails.push(`panel text missing "${s}"`)
    for (const s of p.home ?? []) if (!home.includes(s)) fails.push(`home missing "${s}"`)
    if (home.includes('DEMO Hub (local stand-in)')) fails.push('sees the other (DEMO) hub')
    if (signedIn) await page.screenshot({ path: `${SHOTS}/${p.k}-1-home.png` })
    if (signedIn && p.link) {
      const links = await page.$$eval('a[href]', as => as.map(a => a.getAttribute('href')))
      if (!links.includes(p.link)) fails.push(`no menu/panel link to ${p.link}`)
    }
    if (signedIn && p.page) {
      await page.goto(APP + p.page); await settle(page)
      const t = await text(page)
      for (const s of p.need) if (!t.includes(s)) fails.push(`${p.page} missing "${s}"`)
      await page.screenshot({ path: `${SHOTS}/${p.k}-2-${p.page.split('/').pop()}.png` })
      if (p.start) {   // the app's own Start button (sorting_dispatch_start) → the trip shows on the dispatch board
        const btn = page.getByRole('button', { name: 'গাড়ি ছাড়ুন' })
        if (await btn.count() !== 1) fails.push('no Start button')
        else {
          await btn.click(); await settle(page)
          const after = await text(page)
          if (!after.includes('ছেড়েছে')) fails.push('trip not started: ' + (after.match(/.{0,80}(অনুমতি|সেট করুন|চলছে).{0,80}/)?.[0] ?? ''))
          if (!/Pilot sorting route 1 · Pilot truck/.test(after)) fails.push('dispatch board does not show the trip')
          await page.screenshot({ path: `${SHOTS}/${p.k}-2b-after-start.png` })
        }
      }
    }
    if (signedIn) await ctx.storageState({ path: `${STATE}/state-${p.k}.json` })
    const ok = fails.length === 0; if (ok) pass++
    log(`${ok ? 'PASS' : 'FAIL'} ${p.k.padEnd(7)} url=${page.url().replace(APP, '')} — ${p.what}${fails.length ? '\n       ' + fails.join('\n       ') : ''}${errs.length ? '\n       http errors: ' + [...new Set(errs)].join(', ') : ''}`)
    await ctx.close()
  }
  log(`RESULT login+panel+own assignment: ${pass}/${people.length}`)
}

// API reads the app makes, with each kept session's own access token; counts what names pilot data.
async function probe() {
  const reads = [
    ['rpc fleet_mine', 'rpc/fleet_mine', {}], ['rpc my_route_today', 'rpc/my_route_today', {}],
    ['rpc da_my_accounts', 'rpc/da_my_accounts', { p_from: '2026-12-01', p_to: '2026-12-31' }],
    ['rpc da_rider_open_managers', 'rpc/da_rider_open_managers', { p_date: null }], ['rpc sorting_dispatch_board', 'rpc/sorting_dispatch_board', {}],
    ['hubs PILOT-HUB', 'hubs?select=id,code&code=eq.PILOT-HUB'], ['employees 9907xx', 'employees?select=id&employee_code=like.9907*'],
    ['vehicles PILOT-V1', 'vehicles?select=id&code=eq.PILOT-V1'], ['khata at PILOT-HUB', `da_sessions?select=id&hub_id=eq.${HUB}`],
    ['own profile', 'profiles?select=id,full_name'], ['own user_roles', 'user_roles?select=id&revoked_at=is.null'],
  ]
  let seen = 0
  for (const p of people) {
    const f = `${STATE}/state-${p.k}.json`; if (!fs.existsSync(f)) { log(`${p.k}: no kept session`); continue }
    const at = JSON.parse(JSON.parse(fs.readFileSync(f, 'utf8')).origins[0].localStorage.find(x => x.name.includes('auth-token')).value).access_token
    const out = []
    for (const [name, path, body] of reads) {
      const r = await fetch(`${API}/rest/v1/${path}`, { method: body ? 'POST' : 'GET', headers: { apikey: ANON, Authorization: 'Bearer ' + at, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
      const t = await r.text()
      const hits = (t.match(/[Pp]ilot|PILOT|9907\d\d/g) ?? []).length + (path.includes('?') && r.ok ? JSON.parse(t).length : 0)
      if (r.ok && hits) seen++
      out.push(`${name}=${r.status}${r.ok ? (hits ? ' PILOT-DATA' : ' empty') : ''}`)
    }
    log(`${p.k.padEnd(7)} ${out.join(' · ')}`)
  }
  log(`RESULT reads that returned pilot data: ${seen}`)
}

async function relogin(b) {
  for (const p of people) {
    const f = `${STATE}/state-${p.k}.json`; if (!fs.existsSync(f)) continue
    const st = JSON.parse(fs.readFileSync(f, 'utf8')); const rt = JSON.parse(st.origins[0].localStorage.find(x => x.name.includes('auth-token')).value).refresh_token
    const r1 = await fetch(`${API}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: rt }) })
    const e1 = (await r1.json().catch(() => ({}))).error_code ?? ''
    const r2 = await fetch(`${API}/functions/v1/auth-login`, { method: 'POST', headers: { apikey: ANON, Authorization: 'Bearer ' + ANON, Origin: APP, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `pilot-${p.k}@pilot.xzmteam.invalid`, password: PW, portal: 'staff' }) })
    const ctx = await newCtx(b, { storageState: f }); const page = await ctx.newPage()
    await page.goto(APP + (p.page ?? '/app')); await settle(page)
    const t = await text(page); const names = (t.match(/Pilot [A-Z][a-z]+( [A-Z][a-z]+)?|PILOT-\w+/g) ?? [])
    await page.screenshot({ path: `${SHOTS}/${p.k}-3-after-cleanup.png` })
    log(`${p.k.padEnd(7)} refresh_token=${r1.status}${e1 ? ' ' + e1 : ''} · password sign-in=${r2.status} · browser reload ${p.page ?? '/app'} -> ${page.url().replace(APP, '')} pilot names on screen: ${names.length ? [...new Set(names)].join(', ') : 'none'}`)
    await ctx.close()
  }
}

const mode = process.argv[2]
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy   // a sandbox with an outbound proxy: the browser uses it too
const b = mode === 'probe' ? null : await chromium.launch(STAGING && proxy ? { proxy: { server: proxy, bypass: 'localhost,127.0.0.1' } } : {})
try { if (mode === 'login') await login(b); else if (mode === 'probe') await probe(); else if (mode === 'relogin') await relogin(b); else throw new Error('mode?') }
finally { await b?.close() }
