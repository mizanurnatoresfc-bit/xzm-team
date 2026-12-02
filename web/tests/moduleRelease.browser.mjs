import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import { moduleRegistry, releaseDefaults } from '../src/lib/moduleRelease.ts'

const base = 'http://localhost:4186'
const demoHub = '00000000-0000-4000-8000-000000000001'
const encoded = data => Buffer.from(JSON.stringify(data)).toString('base64url')
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', '4186', '--strictPort'], { stdio: 'ignore' })
let browser
try {
  for (let i = 0; i < 40; i++) {
    if (await fetch(base).then(r => r.ok, () => false)) break
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
  for (const platform of ['web', 'android']) {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: platform === 'android' ? { width: 390, height: 820 } : { width: 1280, height: 900 } })
    const user = { id: 'release-user', aud: 'authenticated', role: 'authenticated', email: 'release@example.com', user_metadata: {}, app_metadata: {} }
    const token = encoded({ alg: 'HS256' }) + '.' + encoded({ sub: user.id, exp: 4102444800 }) + '.test'
    await context.addInitScript(({ user, token, platform }) => {
      const s = JSON.stringify({ access_token: token, refresh_token: 'test', token_type: 'bearer', expires_at: 4102444800, user })
      for (const id of ['ndgnhvbpmtxrpplgsslz', 'placeholder']) localStorage.setItem('sb-' + id + '-auth-token', s)
      if (platform === 'android') window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {} }
    }, { user, token, platform })
    let superAdmin = true
    let blocked = 'accounts.daily'
    let saved
    let requestPlatform
    let snapshotDelay = 0          // ms; set below to show Back does not wait for a new snapshot
    let failFirstSnapshot = true   // a busy server answers the first snapshot with 500; the provider must retry, not close pages
    const catalog = {
      modules: [{ id: 'accounts.daily', parent: 'accounts', revision: 0, config: releaseDefaults, evidence: null, verified: false }],
      roles: [{ id: 'manager', name: 'Hub Manager' }], hubs: [{ id: demoHub, name: 'DEMO Hub', code: 'DEMO' }],
    }
    await context.route(/fonts\.(googleapis|gstatic)/, route => route.abort())
    await context.route(/supabase\.co/, async route => {
      const url = route.request().url()
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
      const json = data => route.fulfill({ json: data, headers: cors })
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
      if (url.includes('/auth/v1/user')) return json(user)
      if (url.includes('/rest/v1/profiles')) return json({ must_change_password: false })
      if (url.includes('/rpc/my_permissions')) return json([{ permission_code: superAdmin ? '*' : 'hr.attendance.self', scope_type: 'global', is_super: superAdmin }])
      if (url.includes('/rpc/my_menu')) return json(null)
      if (url.includes('/rpc/module_release_snapshot')) {
        if (failFirstSnapshot) { failFirstSnapshot = false; return route.fulfill({ status: 500, json: { message: 'busy' }, headers: cors }) }
        if (snapshotDelay) await new Promise(resolve => setTimeout(resolve, snapshotDelay))
        const { p_platform, p_hub, p_preview } = route.request().postDataJSON()
        requestPlatform = p_platform
        return json(Object.fromEntries(Object.keys(moduleRegistry).map(id => [id, {
          allowed: id !== blocked || (p_hub === demoHub && p_preview === 'manager'), order: null,
        }])))
      }
      if (url.includes('/rpc/module_release_admin')) return json(catalog)
      if (url.includes('/rpc/module_release_history')) return json([])
      if (url.includes('/rpc/module_release_save')) {
        saved = route.request().postDataJSON()
        catalog.modules[0] = { ...catalog.modules[0], revision: 1, config: saved.p_config }
        return json(1)
      }
      if (url.includes('/rpc/dashboard_home')) return json({ panels: [], me: null })
      // EM-02: the shell reads the employee-page contract on every page (stubbed like tests/smoke.mjs).
      if (url.includes('/rpc/employee_mgmt_access')) return json({ employee_id: null, view: superAdmin ? 'zonal' : 'staff', pages: {},
        scope: { global: superAdmin, zone_ids: [], hubs: [] }, can: {} })
      if (url.includes('/rpc/module_release_health')) return json({ modules: 1, stages: { published: 1 }, off: [], limited: [], recent: [],
        guard_gaps: [], demo_hub: true, checked_at: '2026-12-02T00:00:00Z' })
      return json([])
    })
    const page = await context.newPage()
    await page.goto(base + '/app/accounts/daily')
    await page.getByRole('heading', { name: 'এই মডিউলটি এখন চালু নেই' }).waitFor()
    assert.equal(failFirstSnapshot, false, 'the first snapshot failed and was retried')
    assert.equal(await page.getByRole('heading', { name: 'মডিউলের কনফিগারেশন লোড করা যায়নি' }).count(), 0)
    assert.equal(requestPlatform, platform)
    // Android Back to a page with another hub in the address: the decisions already loaded for it show at once.
    const blockedHeading = page.getByRole('heading', { name: 'এই মডিউলটি এখন চালু নেই' })
    await page.evaluate(hub => { history.pushState({}, '', '/app/accounts/daily?hub=' + hub); dispatchEvent(new PopStateEvent('popstate')) }, demoHub)
    await blockedHeading.waitFor()
    snapshotDelay = 6000
    await page.goBack()
    await page.waitForURL(base + '/app/accounts/daily')
    await blockedHeading.waitFor({ timeout: 1500 })
    snapshotDelay = 0
    await page.goto(base + '/app/module-control')
    await page.getByRole('button', { name: 'Unpublish', exact: true }).waitFor()
    // System Health and the module switch list render; no horizontal scroll on a phone.
    await page.getByText('Every guarded API still checks release policy', { exact: false }).waitFor()
    await page.getByRole('switch', { name: 'accounts.daily ON' }).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, platform + ': no horizontal scroll')
    const ready = page.getByRole('option', { name: /Release Ready/ })
    assert.equal(await ready.isDisabled(), true)
    await page.getByLabel('Role', { exact: true }).selectOption('manager')
    await page.getByLabel('Hub', { exact: true }).selectOption(demoHub)
    await page.getByRole('button', { name: 'Preview', exact: true }).click()
    await page.getByText('Release policy allows access.', { exact: false }).waitFor()
    await page.getByRole('button', { name: 'Unpublish', exact: true }).click()
    await page.getByText(/Saved status · .*Development/).waitFor()
    assert.equal(saved.p_config.stage, 'development')
    superAdmin = false
    blocked = ''
    await page.goto(base + '/app/accounts/daily')
    await page.getByRole('heading', { name: 'অনুমতি নেই', exact: true }).waitFor()
    await page.goto(base + '/app/module-control')
    await page.waitForURL(base + '/app')
    await context.close()
    console.log(`${platform}: direct URL, platform, Super Admin, role preview, unpublish and permission checks passed`)
  }
} finally {
  await browser?.close()
  server.kill()
}
