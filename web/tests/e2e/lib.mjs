// Shared helpers for the role and permission tests against the STAGING Supabase project.
// Read-only by design: tests sign in, open pages and look at what is shown. They never press
// Save / Submit / Approve, so no row on staging is changed by a run.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')

// Staging only. A run aimed at the production project is refused before anything starts.
export const STAGING_REF = 'mbpjvqeizwjjsvnbjerb'
const PROD_REF = 'ndgnhvbpmtxrpplgsslz'
export const SUPABASE_URL = process.env.E2E_SUPABASE_URL ?? `https://${STAGING_REF}.supabase.co`
if (SUPABASE_URL.includes(PROD_REF) || !SUPABASE_URL.includes(STAGING_REF)) throw new Error(`E2E tests run against staging (${STAGING_REF}) only`)
// The staging publishable key is public by design (it is in every visitor's browser); RLS protects the data.
export const ANON_KEY = process.env.E2E_SUPABASE_ANON_KEY ?? 'sb_publishable_77AVbOVWM6_9sxwUcNjSOQ_zwAWXxq3'
export const PASSWORD = process.env.E2E_DEMO_PASSWORD ?? ''

// The seeded DEMO accounts on staging (owner list, 1 Dec 2026). No user is created by the tests.
export const ACCOUNTS = {
  super_admin: '1@xzm.com',
  zonal: '2@xzm.com',
  hub_mgr: '3@xzm.com',
  staff: '4@xzm.com',
  rider: '5@xzm.com',
}
// Staging hubs: every DEMO account with a hub is in DEMO Hub.
export const HUBS = { own: 'DEMO Hub', sameZone: 'DEMO Same Zone Hub', otherZone: 'DEMO Other Zone Hub' }

// Headings drawn by components/ProtectedRoute.tsx when a page is closed to the signed-in role.
const DENIED = ['অনুমতি নেই', 'এই পাতা আপনার জন্য চালু নেই']

const PORT = Number(process.env.E2E_PORT ?? 4291)
const LOCAL = `http://localhost:${PORT}`
// Staging's auth-login accepts only the origin https://staging.xzmteam.com (ALLOWED_ORIGINS), so a page served from localhost cannot sign in.
// The test browser opens the staging address and every request for it is answered from the local staging build (same trick as
// scripts/role-demo/hka02_staging_web.mjs): the code under test is this checkout, the origin is the one staging accepts.
export const BASE = process.env.E2E_ORIGIN ?? 'https://staging.xzmteam.com'

/** Build the site against staging (once) and serve it with `vite preview`. Returns a stop function. */
export async function startSite() {
  const env = { ...process.env, VITE_SUPABASE_URL: SUPABASE_URL, VITE_SUPABASE_ANON_KEY: ANON_KEY }
  if (!process.env.E2E_SKIP_BUILD) await run('npx', ['vite', 'build', '--outDir', 'dist-e2e'], env)
  const srv = spawn('npx', ['vite', 'preview', '--outDir', 'dist-e2e', '--port', String(PORT), '--strictPort'], { env, stdio: 'ignore' })
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(LOCAL)).ok) return () => srv.kill() } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 500))
  }
  srv.kill()
  throw new Error(`vite preview did not start on ${LOCAL}`)
}

function run(cmd, args, env) {
  return new Promise((ok, fail) => spawn(cmd, args, { env, stdio: 'inherit' })
    .on('exit', c => c === 0 ? ok() : fail(new Error(`${cmd} ${args.join(' ')} exited ${c}`))))
}

export async function launch() {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy   // a sandbox with an outbound proxy: the browser must use it too
  return chromium.launch({ executablePath: process.env.CHROME || undefined, ...(proxy ? { proxy: { server: proxy, bypass: 'localhost,127.0.0.1' } } : {}) })
}

/** Sign in through the real login page; resolves once the app shell has loaded. Phone size by default (mobile-first). */
export async function signIn(browser, role, size = { width: 390, height: 844 }) {
  if (!PASSWORD) throw new Error('Set E2E_DEMO_PASSWORD (DEMO accounts password on staging)')
  const ctx = await browser.newContext({ viewport: size, locale: 'bn-BD', timezoneId: 'Asia/Dhaka' })
  await ctx.route(u => u.origin === BASE, async r => {
    const u = new URL(r.request().url())
    const res = await fetch(LOCAL + u.pathname + u.search)
    return r.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) })
  })
  const page = await ctx.newPage()
  // Staging sign-in can be slow or drop one call: run 46991277112 waited 9.4 s on /auth/v1/token behind a cold auth-login boot
  // and the old 20 s wait ran out; run 46989534677 got a one-off 525 on /auth/v1/user right after auth-login answered 200.
  // So wait 45 s, and if the app is still on the login page, sign in once more (a slow or failed try never counts as a wrong password).
  for (let attempt = 1; ; attempt++) {
    await page.goto(`${BASE}/staff/login`)
    await page.locator('input[autocomplete="username"]').fill(ACCOUNTS[role])
    await page.locator('input[autocomplete="current-password"]').fill(PASSWORD)
    await page.locator('button.lg-go').click()
    try {
      await page.waitForURL(u => u.pathname.startsWith('/app'), { timeout: 45000 })
      break
    } catch (error) {
      const shown = (await page.locator('p[role=alert]').allInnerTexts().catch(() => [])).join(' ').trim()
      console.log(`[signIn] ${role}: try ${attempt} did not reach /app${shown ? ` (page says: ${shown})` : ''}`)
      const final = /লক|ভুল পাসওয়ার্ড|locked|wrong password|inactive|সক্রিয় নয়/i.test(shown)   // never retry a refused password
      if (attempt >= 2 || final) throw new Error(`${role}: sign-in did not reach /app after ${attempt} tries${shown ? ` (page says: ${shown})` : ''}: ${error.message}`)
      await page.waitForTimeout(5000)
    }
  }
  return { ctx, page }
}

/**
 * Open a page and report how it ended up:
 *   'open'      the page rendered for this role
 *   'denied'    ProtectedRoute showed a "no access" notice
 *   'redirect'  the app sent the user to another address (shown in `at`)
 */
export async function visit(page, path) {
  await page.goto(`${BASE}${path}`)
  await page.waitForLoadState('networkidle').catch(() => undefined)
  const at = new URL(page.url()).pathname
  const h1 = (await page.locator('section.notice h1').allInnerTexts().catch(() => [])).join(' ')
  if (DENIED.some(d => h1.includes(d))) return { state: 'denied', at }
  const want = path.split('?')[0]   // a query (?view=hub&tab=final) is not part of the address the page lands on
  if (at !== want && !at.startsWith(`${want}/`)) return { state: 'redirect', at }
  return { state: 'open', at }
}

/** Visible body text, for "this hub's name must / must not appear" checks. */
export const bodyText = page => page.locator('body').innerText()

/** True when a button with this exact visible label is shown and enabled (never clicked). */
export async function canPress(page, label, orText) {
  // Shown = the role may write here. The daily register's Save stays disabled until a line changes (FinalSheet.tsx), so
  // "enabled" would wrongly read as no write. `orText`: a state in which nobody writes (a submitted, locked register).
  const b = page.getByRole('button', { name: label, exact: true })
  const alt = orText ? page.getByText(orText) : null
  await Promise.race([b.first().waitFor({ timeout: 15000 }), ...(alt ? [alt.first().waitFor({ timeout: 15000 })] : [])]).catch(() => {})
  return (await b.count()) > 0 || (!!alt && (await alt.count()) > 0)
}
