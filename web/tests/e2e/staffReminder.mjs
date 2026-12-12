// Read-only acceptance for the existing Staff work-count reminder. Uses the admitted DEMO Staff account.
// A missing duty/fixture is reported as not exercised, rather than misreported as a successful reminder click.
import { BASE, SUPABASE_URL } from './lib.mjs'

export async function checkStaffReminder(page, out) {
  const countResponse = page.waitForResponse(r => {
    const u = new URL(r.url())
    return u.origin === new URL(SUPABASE_URL).origin && u.pathname === '/rest/v1/rpc/wf_pending_counts' && r.ok()
  }, { timeout: 20000 })
  // Change the query as well as the hash so this is a full page load (as from a saved reminder link).
  const [, response] = await Promise.all([
    page.goto(`${BASE}/app/staff?check=work-count#wf-ops`, { waitUntil: 'domcontentloaded' }),
    countResponse,
  ])
  const mine = (await response.json())?.mine
  if (!mine) throw new Error('DEMO Staff has no linked staff record')
  await page.locator('.sp-hero').waitFor({ timeout: 15000 })

  const reminder = page.locator('.wf-alert[href="/app/staff#wf-ops"]')
  const form = page.locator('#wf-ops')
  const isPending = mine.ops_expected && !mine.ops_submitted_today
  if (!isPending && await reminder.count()) throw new Error('Reminder shown despite no pending work count')

  // A due Data Entry report may open automatically. Escape closes it without writing a report.
  const report = page.getByRole('dialog').filter({ has: page.locator('input[name=attempted]') })
  if (isPending) await reminder.waitFor({ timeout: 15000 })
  // When more than one report is due, the next one opens as soon as the first closes: close each exact dialog in turn
  // (as the /app/staff check in roles.mjs does) instead of waiting for "no report dialog", which never comes while one is due.
  for (let i = 0; i < 8; i++) {
    const shown = await report.first().waitFor({ timeout: i ? 1500 : 500 }).then(() => true, () => false)
    if (!shown) break
    const dialog = await report.first().elementHandle()
    try {
      await page.keyboard.press('Escape')
      await dialog.waitForElementState('hidden', { timeout: 5000 })
    } finally {
      await dialog.dispose()
    }
  }
  if (await report.count()) throw new Error('Due Data Entry reports kept opening; the work-count form was not reached')
  const ready = await form.locator('.wf-op-title').waitFor({ timeout: 10000 }).then(() => true, () => false)
  if (!ready && !isPending) {
    return { skipped: true, why: 'no pending work count and role layout has no report form; reminder click not exercised' }
  }
  if (!ready) throw new Error('The pending-work reminder has no report form')

  const headingIsInView = () => {
    const h = document.querySelector('#wf-ops > h2')
    if (!h) return false
    const box = h.getBoundingClientRect()
    return box.top >= 0 && box.bottom <= innerHeight
  }
  const waitForHeading = () => page.waitForFunction(headingIsInView, undefined, { timeout: 8000 })

  // Keep the deep-link check separate: seeing its heading cannot prove the reminder worked.
  await waitForHeading()
  if (isPending) {
    const viewport = page.viewportSize()
    let resized = false
    const placeReminder = () => reminder.evaluate(el => el.scrollIntoView({ block: 'end', behavior: 'instant' }))
    try {
      await placeReminder()
      if (await page.evaluate(headingIsInView) && viewport && viewport.height > 360) {
        await page.setViewportSize({ width: viewport.width, height: 360 })
        resized = true
        await placeReminder()
      }
      if (await page.evaluate(headingIsInView)) {
        throw new Error('Cannot verify the reminder tap: the work-count heading is already visible before clicking')
      }
      await page.screenshot({ path: `${out}/screenshots/roles-staff-work-reminder-before-tap.png` })
      await reminder.click({ timeout: 10000 })
      await waitForHeading()
      await page.screenshot({ path: `${out}/screenshots/roles-staff-work-reminder-after-tap.png` })
    } finally {
      if (resized) await page.setViewportSize(viewport)
    }
  }

  const status = await form.locator('.wf-op-in').count() === 4 ? 'four number fields visible'
    : await form.getByRole('button', { name: /সংশোধন করে আবার দিন|Correct and resubmit/ }).isVisible() ? 'returned entry shows correction action' : null
  if (!status) throw new Error('Work count has neither its four inputs nor the returned-entry correction action')
  await page.screenshot({ path: `${out}/screenshots/roles-staff-work-reminder.png` })
  return { skipped: false, why: `real DEMO Staff: deep link reaches visible form; ${isPending ? 'reminder tap verified' : 'no pending reminder, tap not exercised'}; ${status}; no submit` }
}
