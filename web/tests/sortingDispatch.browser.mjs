// Offline browser regression: a parcel dispatcher must choose a fresh route after switching centers.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

const base = 'http://127.0.0.1:4193'
const pagePath = '/app/sorting/parcels'
const key = process.env.TEST_AUTH_STORAGE_KEY ?? 'sb-ndgnhvbpmtxrpplgsslz-auth-token'
const user = { id: 'sort-test', aud: 'authenticated', role: 'authenticated', email: 'dispatch@example.invalid',
  user_metadata: { full_name: 'Sorting fixture' }, app_metadata: {} }
const b64 = x => Buffer.from(JSON.stringify(x)).toString('base64url')
const accessToken = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: user.id, exp: 4102444800 })}.sig`
const session = { access_token: accessToken, token_type: 'bearer', refresh_token: 'fixture', expires_in: 3600, expires_at: 4102444800, user }
const centers = ['a', 'b'].map(id => ({ id, zone_id: 'zone', code: id, name: `Fixture center ${id}`, status: 'active' }))
const routes = id => [{ id: `route-${id}`, code: id, name: `Fixture route ${id}`, status: 'active', center_id: id }]
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4193', '--strictPort'], { stdio: 'ignore' })
let browser
try {
  for (let i = 0; i < 40; i++) {
    if (await fetch(base).then(r => r.ok, () => false)) break
    if (i === 39) throw new Error('Vite preview did not start')
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
  for (const [label, width] of [['desktop', 1366], ['phone', 390]]) {
    const context = await browser.newContext({ viewport: { width, height: 800 }, serviceWorkers: 'block' })
    await context.addInitScript(({ key, session }) => localStorage.setItem(key, JSON.stringify(session)), { key, session })
    const dispatched = []
    // Only requests to the local preview reach a server; all API replies below are synthetic.
    await context.route('**/*', async request => {
      const url = new URL(request.request().url())
      if (url.origin === base) return request.continue()
      if (!/supabase\.co$|xzm-hub-test\.invalid$/.test(url.hostname)) return request.abort()
      const reply = json => request.fulfill({ json, headers: { ...cors, 'content-range': '0-0/0' } })
      if (request.request().method() === 'OPTIONS') return request.fulfill({ status: 204, headers: cors })
      switch (url.pathname.split('/').at(-1)) {
        case 'user': return reply(user)
        case 'my_permissions': return reply(['sorting.center.view', 'sorting.parcel.view', 'sorting.parcel.create'].map(permission_code =>
          ({ permission_code, scope_type: 'zone', zone_id: 'zone', hub_id: null, is_super: false })))
        case 'my_menu': return reply(['/app', pagePath])
        case 'sorting_centers': return reply(centers)
        case 'sorting_routes': return reply(routes(url.searchParams.get('center_id').slice(3)))
        case 'sorting_dispatch_start':
          dispatched.push(request.request().postDataJSON())
          return reply('fixture-trip')
        default: return reply(url.pathname.includes('/rpc/') && !/dispatch_board|dispatch_report_list/.test(url.pathname) ? null : [])
      }
    })
    const page = await context.newPage()
    const errors = []; page.on('pageerror', error => errors.push(error.message))
    await page.goto(base + pagePath)
    const center = page.locator('select').filter({ has: page.getByRole('option', { name: 'Fixture center a' }) })
    const route = page.getByRole('combobox', { name: /রুট|Route/ })
    const dispatch = page.getByRole('button', { name: /গাড়ি ছাড়ুন|Dispatch vehicle/ })
    await route.selectOption('route-a')
    assert.equal(await dispatch.isEnabled(), true, 'dispatch is ready in the original center')
    await center.selectOption('b')
    await route.getByRole('option', { name: 'Fixture route b' }).waitFor({ state: 'attached' })
    assert.equal(await dispatch.isDisabled(), true, 'switching centers must clear the previous dispatch selection')
    assert.equal(await route.inputValue(), '', 'route is blank in the new center')
    assert.equal(dispatched.length, 0, 'switching centers never sends a departure')
    await route.selectOption('route-b')
    await dispatch.click()
    await page.getByText(/গাড়ি ছাড়ার আপডেট দেওয়া হয়েছে|Departure recorded/).waitFor()
    assert.deepEqual(dispatched.map(x => x.p_route), ['route-b'], 'only the selected route in the new center is dispatched')
    assert.deepEqual(errors, [])
    console.log(`ok ${label}: center switch clears old route; dispatch uses only the newly chosen route`)
    await context.close()
  }
} finally {
  await browser?.close()
  server.kill()
}
