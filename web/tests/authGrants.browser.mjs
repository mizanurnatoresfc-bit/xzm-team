// DE-FINAL-01 — a permission load that hangs once must not leave a signed-in person without permissions.
// Release run 46677086685 (HK-04, desktop 1280 px): the hub manager's fresh sign-in sent no my_permissions answer, the app
// treated the 8-second timeout as final (no saved snapshot yet on a new browser) and the pickup page showed only the personal
// panel — never the manager's day. Here the first my_permissions request never answers; the app must try again and open the
// manager's day (hk4_day). A real offline start (no internet) must still open from the snapshot without waiting.
// Run:  npm run test:grants     (reuses node_modules/.rider-dist when SKIP_BUILD=1, else builds it)
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { moduleRegistry } from '../src/lib/moduleRelease.ts'
const { chromium } = createRequire(import.meta.url)('playwright')

const PORT = 4188, BASE = `http://localhost:${PORT}`, KEY = 'sb-xzmrider-auth-token'
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u3', role: 'authenticated', exp: 4102444800, email: '3@xzm.com' })}.sig`
const user = { id: 'u3', email: '3@xzm.com', user_metadata: { full_name: 'DEMO Hub Manager' }, app_metadata: {}, aud: 'authenticated', role: 'authenticated' }
const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user }
const env = { ...process.env, VITE_SUPABASE_URL: 'https://xzmrider.supabase.co', VITE_SUPABASE_ANON_KEY: 'demo' }
const run = (args) => new Promise((ok, no) => spawn('npx', args, { env, stdio: 'inherit' }).on('exit', c => c ? no(new Error(args.join(' '))) : ok()))
const GRANTS = ['ops.staff_daily.view', 'ops.staff_daily.approve', 'org.hub.view'].map(p => ({ permission_code: p, scope_type: 'hub', zone_id: 'z1', hub_id: 'h1', is_super: false }))
const PAGE = '/app/hub-registers/pickup-return'

async function open(browser, { hangFirst }) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', locale: 'bn-BD', timezoneId: 'Asia/Dhaka' })
  await ctx.addInitScript(({ k, v }) => localStorage.setItem(k, v), { k: KEY, v: JSON.stringify(session) })   // signed in; no permission snapshot yet
  await ctx.route(/fonts\.(googleapis|gstatic)|cdn\.jsdelivr\.net|openstreetmap/, r => r.abort())
  const seen = { perms: 0, day: 0 }
  let hang = hangFirst ? 2 : 0   // the app starts TWO loads at once (start-up + the sign-in event); in run 46677086685 neither came back
  await ctx.route(/xzmrider\.supabase\.co/, async r => {
    const u = r.request().url(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' }
    const j = (d, h = {}) => r.fulfill({ status: 200, contentType: 'application/json', headers: { ...cors, 'content-range': '0-0/0', ...h }, body: JSON.stringify(d) })
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: cors })
    if (u.includes('/auth/v1/user')) return j(user)
    if (u.includes('rpc/my_permissions')) { seen.perms++; if (hang > 0) { hang--; return } return j(GRANTS) }   // the first one never answers
    if (u.includes('rpc/my_menu')) return j(['/app', PAGE])
    // System Control Center: every module published (the same stub as tests/smoke.mjs).
    if (u.includes('rpc/module_release_snapshot')) return j(Object.fromEntries(Object.keys(moduleRegistry).map(id => [id, { allowed: true, order: null }])))
    if (u.includes('rpc/hub_register_switches')) return j({ pickup_return: true, attendance: true })
    if (u.includes('/rest/v1/hubs')) return j([{ id: 'h1', code: 'DEMO-HUB', name: 'DEMO Hub', name_bn: null, zone_id: 'z1', archived_at: null }])
    if (u.includes('/rest/v1/zones')) return j([{ id: 'z1', name: 'DEMO Zone', archived_at: null }])
    if (u.includes('rpc/hk4_day')) { seen.day++; return j({ date: '2026-12-01', today: '2026-12-01', hub: { id: 'h1', name: 'DEMO Hub' }, people: [], counts: {}, can: {} }) }
    if (u.includes('/rpc/')) return j(null)
    return j([])
  })
  const page = await ctx.newPage()
  const errors = []; page.on('pageerror', e => errors.push(String(e)))
  await page.goto(BASE + PAGE)
  return { ctx, page, seen, errors }
}

if (!process.env.SKIP_BUILD) await run(['vite', 'build', '--outDir', 'node_modules/.rider-dist'])
const srv = spawn('npx', ['vite', 'preview', '--outDir', 'node_modules/.rider-dist', '--port', String(PORT), '--strictPort'], { env, stdio: 'ignore' })
for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break } catch { /* starting */ } await new Promise(r => setTimeout(r, 500)) }
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
const wait = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise(r => setTimeout(r, 250)) } return false }
let passed = 0
try {
  { // normal start: one permission load, the manager's day opens
    const { ctx, seen, errors } = await open(browser, { hangFirst: false })
    assert.ok(await wait(() => seen.day > 0, 15000), 'normal start: the manager day (hk4_day) is requested')
    assert.deepEqual(errors, []); await ctx.close(); passed++; console.log('ok   normal start: manager day opens')
  }
  { // both first permission requests hang (no snapshot): the app tries again and the manager's day still opens
    const { ctx, seen, errors } = await open(browser, { hangFirst: true })
    const opened = await wait(() => seen.day > 0, 20000)
    assert.ok(opened, `hung first load: the manager day must open after a retry (my_permissions requests: ${seen.perms}, hk4_day: ${seen.day})`)
    assert.ok(seen.perms >= 2, 'hung first load: the permissions were requested again')
    assert.deepEqual(errors, []); await ctx.close(); passed++; console.log(`ok   hung first load: retried (${seen.perms} requests), manager day opens`)
  }
  console.log(`\n${passed} passed`)
} catch (e) { console.error('FAIL', e.message); process.exitCode = 1 }
finally { await browser.close(); srv.kill() }
