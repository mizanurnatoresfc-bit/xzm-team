// Role and permission walk against the STAGING Supabase project with the seeded DEMO accounts.
// Run:  E2E_DEMO_PASSWORD=... npm run test:roles      (all five roles; staging only)
//       ROLES=hub_mgr to narrow; CHROME=/path/to/chromium to use an installed browser.
// Read-only: no button that saves or submits is ever pressed.
import { mkdirSync, writeFileSync } from 'node:fs'
import { MATRIX } from './matrix.mjs'
import { startSite, launch, signIn, visit, bodyText, canPress, SUPABASE_URL } from './lib.mjs'

const ROLES = (process.env.ROLES ?? 'staff,hub_mgr,zonal,super_admin,rider').split(',')
// Failure evidence: a full-page phone screenshot of every failed cell (release test system, scripts/release-tests/run.mjs sets E2E_OUT)
const OUT = process.env.E2E_OUT ?? '.'
mkdirSync(`${OUT}/screenshots`, { recursive: true })
const shoot = (page, role, path) => page.screenshot({ path: `${OUT}/screenshots/roles-${role}${path.replace(/\//g, '_')}.png`, fullPage: true }).catch(() => undefined)
const results = []
const fail = (role, path, why) => results.push({ role, path, ok: false, why })
const pass = (role, path, why) => results.push({ role, path, ok: true, why })

const stop = await startSite()
const browser = await launch()
try {
  for (const role of ROLES) {
    // One role that cannot sign in is that role's failure, not the end of the walk (run 46991277112 lost all later roles to one timeout).
    let ctx, page
    try { ({ ctx, page } = await signIn(browser, role)) } catch (error) { fail(role, '/staff/login', error.message); continue }
    for (const row of MATRIX) {
      const cell = row[role]
      if (!cell) continue
      const got = await visit(page, row.path)
      const opened = got.state === 'open'
      const before = results.length
      const after = async () => { if (results.length > before && !results.at(-1).ok) await shoot(page, role, row.path) }
      if (cell.expect === 'open' && !opened) { fail(role, row.path, `expected open, got ${got.state} ${got.at}`); await after(); continue }
      if (cell.expect === 'closed' && opened) { fail(role, row.path, 'expected closed, page rendered'); await after(); continue }
      if (!opened) { pass(role, row.path, `closed (${got.state})`); continue }

      const text = await bodyText(page)
      const leaked = (cell.hideHubs ?? []).filter(h => text.includes(h))
      if (leaked.length) { fail(role, row.path, `shows other hub(s): ${leaked.join(', ')}`); await after(); continue }

      if (cell.write !== undefined) {
        const can = await canPress(page, cell.saveLabel)
        if (can !== cell.write) { fail(role, row.path, `save button ${can ? 'shown' : 'missing'}, expected ${cell.write ? 'shown' : 'hidden'}`); await after(); continue }
      }
      pass(role, row.path, 'open')
    }
    if (role === 'zonal') {
      const checks = [
        ['/app/data-entry/settings', async () => {
          // the setting blocks start folded (by design): open the ones checked here first
          for (const id of ['smart-pickup', 'smart-performance', 'reports']) {
            await page.locator(`[data-setting=${id}] > summary`).click({ timeout: 15000 })
          }
          await page.getByTestId('smart-pickup-mode').waitFor({ timeout: 15000 })
          await page.getByTestId('perf-mode').waitFor({ timeout: 15000 })
          await page.getByTestId('report-mode').waitFor({ timeout: 15000 })
        }],
        ['/app/data-entry/team', async () => {
          await page.locator('.de-person-name').first().click({ timeout: 15000 })
          const person = page.locator('.de-person-open .de-person-body')
          for (const part of ['hubs', 'level', 'targets', 'duties', 'head', 'history']) {
            await person.locator(`[data-part="${part}"]`).waitFor({ timeout: 15000 })
          }
        }],
      ]
      for (const [path, verify] of checks) {
        try {
          const got = await visit(page, path)
          if (got.state !== 'open') throw new Error(`expected open, got ${got.state} ${got.at}`)
          await verify()
          pass(role, path, 'Data Entry controls visible on staging')
        } catch (error) {
          fail(role, path, error.message)
          await shoot(page, role, path)
        }
      }
    }
    if (role === 'rider') {
      const path = '/app/staff'
      try {
        const ownResponse = pathname => page.waitForResponse(r => {
          const u = new URL(r.url())
          return u.origin === new URL(SUPABASE_URL).origin && u.pathname === pathname && r.ok()
        }, { timeout: 20000 })
        const [ledgerRes, routesRes, got] = await Promise.all([
          ownResponse('/rest/v1/rpc/da_rider_open_managers'),
          ownResponse('/rest/v1/rider_routes'),
          visit(page, path),
        ])
        if (got.state !== 'open') throw new Error('Rider panel did not open')
        const ledger = await ledgerRes.json()
        const routeNames = (await routesRes.json()).map(r => r.hub_routes?.name).filter(Boolean)
        if (!ledger.is_rider || !/^DEMO Hub$/i.test(ledger.hub ?? '')) throw new Error('Expected the seeded DEMO Hub Rider')
        const summary = page.locator('.rt-sum')
        const route = summary.locator('.rt-meta > span').first()
        const count = page.locator('.rsend')
        await route.waitFor({ timeout: 15000 })
        await count.waitFor({ timeout: 15000 })
        const shown = (await route.innerText()).trim()
        if (routeNames.length ? shown !== routeNames.join(', ') : !/রুট দেওয়া নেই|No route/.test(shown)) {
          throw new Error('Route summary does not match the signed-in Rider’s assigned-route response')
        }
        if (!ledger.session_id && !(await count.locator('.rs-note').isVisible())) {
          throw new Error('Expected the no-open-sheet message in the count card')
        }
        if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) {
          throw new Error('Rider panel scrolls sideways at 390 px')
        }
        await summary.screenshot({ path: `${OUT}/screenshots/roles-rider-summary.png` })
        pass(role, path, `DEMO Rider summary and count card: ${routeNames.length ? 'assigned route(s) match' : 'no-route state matches'}; ${ledger.session_id ? 'sheet exists' : 'no open sheet'}; no write attempted`)
      } catch (error) {
        fail(role, path, error.message)
        await shoot(page, role, path)
      }
    }
    if (role === 'staff') {
      const path = '/app/staff'
      try {
        const got = await visit(page, path)
        if (got.state !== 'open') throw new Error(`expected open, got ${got.state} ${got.at}`)
        // the hero lists opened rounds (.sh-tl) and the shift card the upcoming ones (.dst-timeline); before the evening shift
        // there may be no round yet, so either list (or the hero's "nothing yet" note) proves the dashboard rendered
        await page.locator('.sh-hero').first().waitFor({ timeout: 15000 })
        await page.locator('.sh-hero .sh-tl, .sh-hero .sh-note, .dst-timeline').first().waitFor({ timeout: 15000 })
        const popup = page.locator('.da-modal')
        const openReport = page.getByRole('button', { name: /রিপোর্ট খুলুন|ভুল হলে সংশোধন করুন|Open report|Correct a mistake/ }).first()
        if (!(await popup.isVisible()) && await openReport.isVisible()) await openReport.click()
        if (await popup.isVisible()) {
          await popup.locator('input[name=attempted]').waitFor()
          await popup.locator('input[name=merchants]').waitFor()
          await popup.locator('button[type=submit]').waitFor()
          pass(role, path, 'Data Entry report popup opened with staging data')
        } else {
          pass(role, path, 'Data Entry timeline is visible; popup requires a due or correctable report')
        }
      } catch (error) {
        fail(role, path, error.message)
        await shoot(page, role, path)
      }
    }
    await ctx.close()
  }
} finally {
  await browser.close()
  stop()
}

for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.role.padEnd(8)} ${r.path.padEnd(34)} ${r.why}`)
writeFileSync(`${OUT}/e2e-roles-report.json`, JSON.stringify(results, null, 2))
const bad = results.filter(r => !r.ok).length
console.log(`\n${results.length - bad} passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
