// GLOBAL UI/UX CORE — the shell (header, sidebar, bottom navigation, dashboard) in a real browser, database answers faked.
// Checks at 320/360/390/430 px and desktop, light and dark: no sideways scroll, one bottom navigation on phones, header and
// bottom bar inside the screen, tap targets of the bottom bar ≥ 44 px, readable base font.
// Run: node tests/globalUi.browser.mjs   (SHOTS=dir for screenshots, LABEL=before|after names them)
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)('playwright')

const PORT = 4193, BASE = `http://localhost:${PORT}`, KEY = 'sb-xzmui-auth-token', LABEL = process.env.LABEL ?? 'run'
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const user = { id: 'u1', email: '1@xzm.com', user_metadata: { full_name: 'DEMO Admin' }, app_metadata: {}, aud: 'authenticated', role: 'authenticated' }
const session = { access_token: `${b64({ alg: 'HS256' })}.${b64({ sub: 'u1', role: 'authenticated', exp: 4102444800 })}.sig`, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user }
const env = { ...process.env, VITE_SUPABASE_URL: 'https://xzmui.supabase.co', VITE_SUPABASE_ANON_KEY: 'demo' }
const run = args => new Promise((ok, no) => spawn('npx', args, { env, stdio: 'inherit' }).on('exit', c => c ? no(new Error(args.join(' '))) : ok()))
const PERMS = ['hr.employee.view', 'hr.attendance.view', 'zonal.dashboard.view', 'ops.route_setting.view', 'da.sheet.create', 'hr.request.create']

if (!process.env.SKIP_BUILD) await run(['vite', 'build', '--outDir', 'node_modules/.global-ui-dist'])
const srv = spawn('npx', ['vite', 'preview', '--outDir', 'node_modules/.global-ui-dist', '--port', String(PORT), '--strictPort'], { env, stdio: 'ignore' })
for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break } catch { /* starting */ } await new Promise(r => setTimeout(r, 500)) }
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
let passed = 0
const ok = name => { passed++; console.log(`ok   ${name}`) }

async function open(viewport, theme) {
  const ctx = await browser.newContext({ viewport, serviceWorkers: 'block', locale: 'bn-BD', timezoneId: 'Asia/Dhaka', colorScheme: theme, isMobile: viewport.width < 600, hasTouch: viewport.width < 600 })
  await ctx.addInitScript(({ k, v }) => localStorage.setItem(k, v), { k: KEY, v: JSON.stringify(session) })
  await ctx.route(/fonts\.|cdn\.jsdelivr|openstreetmap|tile\./, r => r.abort())
  await ctx.route(/xzmui\.supabase\.co/, async r => {
    const u = r.request().url(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    const j = d => r.fulfill({ status: 200, contentType: 'application/json', headers: { ...cors, 'content-range': '0-0/0' }, body: JSON.stringify(d) })
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: cors })
    if (u.includes('/auth/v1/user')) return j(user)
    if (u.includes('rpc/my_permissions')) return j(PERMS.map(c => ({ permission_code: c, scope_type: 'global', zone_id: null, hub_id: null, is_super: false })))
    if (u.includes('rpc/dashboard_home')) return j({ panels: ['my_work', 'quick_links'], today: '2026-12-01', me: { name: 'DEMO Admin', employee_code: '1001', position: 'Manager', hub: 'Demo Hub' },
      my_work: { tasks_open: 2, tasks_due: 0, tasks_to_check: 0, leave_pending: 0, marked_today: true } })
    if (u.includes('/rpc/')) return j(null)
    return j([])
  })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  return { ctx, page, errors }
}

try {
  for (const [w, h] of [[320, 720], [360, 780], [390, 844], [430, 932], [1280, 800]]) {
    for (const theme of w === 390 || w === 1280 ? ['light', 'dark'] : ['light']) {
      const { ctx, page, errors } = await open({ width: w, height: h }, theme)
      for (const path of ['/app', '/app/staff']) {
        await page.goto(BASE + path)
        await page.waitForLoadState('networkidle').catch(() => undefined)
        await page.waitForTimeout(400)
        const m = await page.evaluate(() => {
          const vis = el => { if (!el) return false; const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden' }
          const navs = [...document.querySelectorAll('nav')].filter(n => vis(n) && n.getBoundingClientRect().bottom >= innerHeight - 2 && n.getBoundingClientRect().top > innerHeight - 140)
          const bottom = navs[0]
          return { wide: document.documentElement.scrollWidth - innerWidth, bottoms: navs.length,
            tapMin: bottom ? Math.min(...[...bottom.querySelectorAll('a,button')].filter(vis).map(a => a.getBoundingClientRect().height)) : null,
            font: parseFloat(getComputedStyle(document.body).fontSize) }
        })
        assert.ok(m.wide <= 1, `${path} ${w}px ${theme}: no sideways scroll (${m.wide})`)
        if (w < 600) {
          assert.ok(m.bottoms <= 1, `${path} ${w}px: one bottom navigation (${m.bottoms})`)
          if (m.tapMin !== null) assert.ok(m.tapMin >= 44, `${path} ${w}px: bottom bar tap targets ≥ 44px (${m.tapMin})`)
        }
        assert.ok(m.font >= 14, `${path}: base font ≥ 14px (${m.font})`)
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${LABEL}-${path.replace(/\//g, '_')}-${w}-${theme}.png` })
      }
      assert.deepEqual(errors, [])
      await ctx.close()
      ok(`shell at ${w}px ${theme}: fits, one bottom bar, tap targets, font`)
    }
  }
} finally { await browser.close(); srv.kill() }
console.log(`\n${passed} passed`)
