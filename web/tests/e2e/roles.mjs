// Role and permission walk against the STAGING Supabase project with the seeded DEMO accounts.
// Run:  E2E_DEMO_PASSWORD=... npm run test:roles      (all five roles; staging only)
//       ROLES=hub_mgr to narrow; CHROME=/path/to/chromium to use an installed browser.
// Read-only: no button that saves or submits is ever pressed.
import { mkdirSync, writeFileSync } from 'node:fs'
import { MATRIX } from './matrix.mjs'
import { checkStaffReminder } from './staffReminder.mjs'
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
        const route = routeNames.length ? summary.locator('.rt-meta > details > summary') : summary.locator('.rt-meta > span').first()
        const count = page.locator('.rsend')
        await route.waitFor({ timeout: 15000 })
        await count.waitFor({ timeout: 15000 })
        const shown = (await route.innerText()).trim()
        const expectedRoutes = [...routeNames].sort()
        const shownRoutes = routeNames.length ? (await summary.locator('.rt-meta > details > p > b').allTextContents()).map(x => x.trim()).sort() : []
        if (routeNames.length ? JSON.stringify(shownRoutes) !== JSON.stringify(expectedRoutes) : !/রুট দেওয়া নেই|No route/.test(shown)) {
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
      let writeAttempts = 0
      // Clicking “Submit later” must not send a report or attendance change. Do not let any such call reach staging.
      const writeRpc = '**/rest/v1/rpc/data_entry_shift_action'
      const blockWrite = async route => { writeAttempts++; await route.abort() }
      await page.route(writeRpc, blockWrite)
      try {
        // This is the normal app load: the backend can materialize due round metadata during data_entry_shift_mine.
        // This test does not seed/change a shift, record attendance, or submit a worker report.
        const [got, shift] = await Promise.all([
          visit(page, path),
          page.waitForResponse(r => new URL(r.url()).pathname === '/rest/v1/rpc/data_entry_shift_mine', { timeout: 20000 }),
        ])
        if (got.state !== 'open') throw new Error(`expected open, got ${got.state} ${got.at}`)
        if (!shift.ok()) throw new Error(`Data Entry operating day failed to load (HTTP ${shift.status()})`)
        const { hubs } = await shift.json()
        const hub = hubs?.[0]
        if (!hub || !/^\d{4}-\d{2}-\d{2}$/.test(hub.day)) throw new Error('DEMO Staff has no Data Entry operating day')
        const dhakaDay = date => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' })
        const now = new Date()
        const operatingDays = [dhakaDay(now), dhakaDay(new Date(now.valueOf() - 86_400_000))]
        if (!operatingDays.includes(hub.day)) throw new Error('DEMO Staff dashboard did not load the current Dhaka shift')
        const attendanceLabel = {
          present: /^(উপস্থিত|Present)$/, late: /^(দেরিতে উপস্থিত|Late)$/, half_day: /^(অর্ধদিবস|Half day)$/,
          absent: /^(অনুপস্থিত|Absent)$/, leave: /^(ছুটি|Leave)$/, off: /^(অফ ডে|Off day)$/,
          pending: /^(হাজিরা বাকি|Attendance pending)$/,
        }[hub.attendance]
        if (!attendanceLabel) throw new Error('DEMO Staff operating day did not return a recognized attendance status')

        const hero = page.locator('.de-staff .sh-hero').first()
        await hero.waitFor({ timeout: 15000 })
        await hero.locator('.sh-chips').getByText(hub.name, { exact: true }).waitFor({ timeout: 10000 })
        await hero.locator('.sh-chips').getByText(attendanceLabel).waitFor({ timeout: 10000 })
        for (const label of [/^(আজকের বরাদ্দ|Allocated today)$/, /^(যাচাইকৃত সম্পন্ন|Verified done)$/, /^(বাকি|Remaining)$/]) {
          const stat = hero.locator('.sh-stats > div').filter({ has: page.locator('small', { hasText: label }) })
          const value = (await stat.locator('b').innerText({ timeout: 10000 })).trim()
          if (!/^(?:[0-9০-৯][0-9০-৯,.٬\s]*|—)$/.test(value)) throw new Error('DEMO Staff target or progress shows an invalid value')
        }
        const timeline = hero.getByRole('region', { name: /আজকের রিপোর্ট টাইমলাইন|Today’s report timeline/ })
        await timeline.locator('.sh-tl, .sh-note').first().waitFor({ timeout: 10000 })

        const popup = page.getByRole('dialog').filter({ has: page.locator('form.rp-form') })
        let expectedReport = hubs.some(h => h.due_slots?.length && ['present', 'late', 'half_day', 'pending'].includes(h.attendance))
        if (!(await popup.isVisible())) {
          const available = page.locator('.de-staff-due button').first()
          if (await available.isVisible()) {
            expectedReport = true
            await available.click()
          } else {
            // Correctable reports are behind the history disclosure. Open it without changing any report.
            const history = page.locator('.de-staff-more').first()
            if ((await history.getAttribute('open')) === null) await history.locator(':scope > summary').click()
            const openReport = history.getByRole('button', { name: /^(রিপোর্ট খুলুন|ভুল হলে সংশোধন করুন|সংশোধন করুন|রিপোর্ট জমা দিন|Open report|Correct a mistake|Correct it|Submit report)$/ }).first()
            if (await openReport.isVisible()) {
              expectedReport = true
              await openReport.click()
            }
          }
        }
        if (expectedReport) await popup.waitFor({ timeout: 10000 })
        if (await popup.isVisible()) {
          await popup.locator('input[name=attempted][type=number]').waitFor({ timeout: 10000 })
          await popup.locator('input[name=merchants][type=number]').waitFor({ timeout: 10000 })
          if (await popup.locator('button[type=submit]').count() !== 1) throw new Error('expected exactly one report submit button')
          const original = await popup.elementHandle()
          try {
            await popup.locator('button.rp-later[type=button]').click()
            // A second due report may open immediately. Assert that this exact dialog, not all dialogs, closed.
            await original.waitForElementState('hidden', { timeout: 5000 })
          } finally {
            await original.dispose()
          }
          if (writeAttempts) throw new Error('closing the report attempted to write to staging')
          pass(role, path, `Data Entry ${hub.day}: target, attendance and timeline visible; staging report opened and closed without submitting`)
        } else {
          if (writeAttempts) throw new Error('the Data Entry test attempted to write to staging')
          pass(role, path, `Data Entry ${hub.day}: target, attendance and timeline visible; STAGING FORM NOT EXERCISED (no due/correctable report; fixture covered separately)`)
        }
      } catch (error) {
        fail(role, path, error.message)
        await shoot(page, role, path)
      } finally {
        await page.unroute(writeRpc, blockWrite)
      }
    }
    if (role === 'staff') {
      const path = '/app/staff#wf-ops'
      try {
        const outcome = await checkStaffReminder(page, OUT)
        if (outcome.skipped) results.push({ role, path, skipped: true, why: outcome.why })
        else pass(role, path, outcome.why)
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

for (const r of results) console.log(`${r.skipped ? 'skip' : r.ok ? 'ok  ' : 'FAIL'} ${r.role.padEnd(8)} ${r.path.padEnd(34)} ${r.why}`)
writeFileSync(`${OUT}/e2e-roles-report.json`, JSON.stringify(results, null, 2))
const bad = results.filter(r => r.ok === false).length
const skipped = results.filter(r => r.skipped).length
console.log(`\n${results.length - bad - skipped} passed, ${bad} failed${skipped ? `, ${skipped} not exercised` : ''}`)
process.exit(bad ? 1 : 0)
