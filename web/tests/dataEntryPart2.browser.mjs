// DE-S02 browser check: opens the Part 02 Data Entry screens in a real browser at phone sizes with the database answers faked,
// and checks what a Zonal Manager and a worker see (clickable numbers, three targets apart, duties, report rounds, no sideways scroll).
// Run:  npm run build && node tests/dataEntryPart2.browser.mjs        (CHROME=/path/to/chrome to use an installed browser; SHOTS=dir for screenshots)
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')

const PORT = 4193, BASE = `http://localhost:${PORT}`
const authKey = process.env.TEST_AUTH_STORAGE_KEY ?? 'sb-ndgnhvbpmtxrpplgsslz-auth-token'
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u1', role: 'authenticated', exp: 4102444800, email: 'owner@example.com' })}.sig`
const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800,
  user: { id: 'u1', email: 'owner@example.com', user_metadata: { full_name: 'Owner' }, app_metadata: {}, aud: 'authenticated', role: 'authenticated' } }
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' })
const hubs = [{ id: 'h1', name: 'Natore Sadar', code: '80', zone_id: 'z1', status: 'active', archived_at: null }]
const ledger = [
  { member_id: 'm1', name: 'Rahim', level: 'senior', attendance: 'present', basic: { source: 'level', working_minutes: 480, break_minutes: 60, parcels_per_hour: 70, points_per_hour: 140, daily_parcels: 490 }, planned: 180, entitled: 200, completed: 80, remaining: 120, reported: 100, excess: 0, pin: null, pin_kind: null, pin_reason: '', shortfall_by_others: 0, rule_break: false, protected: false },
  { member_id: 'm2', name: 'Karim', level: 'junior', attendance: 'late', basic: { source: 'person', working_minutes: 480, break_minutes: 60, parcels_per_hour: 50, points_per_hour: 100, daily_parcels: 350 }, planned: 150, entitled: 150, completed: 60, remaining: 90, reported: 60, excess: 0, pin: 90, pin_kind: 'override', pin_reason: 'ট্রেনিং', shortfall_by_others: 0, rule_break: false, protected: false },
  { member_id: 'm3', name: 'Sabina', level: 'team_leader', attendance: 'absent', basic: { source: 'default', working_minutes: 480, break_minutes: 60, parcels_per_hour: 60, points_per_hour: 120, daily_parcels: 420 }, planned: 0, entitled: 40, completed: 55, remaining: 0, reported: 55, excess: 15, pin: null, pin_kind: null, pin_reason: '', shortfall_by_others: 6, rule_break: false, protected: true },
]
const totals = { forecast: 500, actual: 520, allocated: 390, completed: 195, remaining: 210, unassigned: 130, excess: 15, workers: 3, present: 2, not_present: 1,
  duties_total: 4, duties_done: 1, duties_submitted: 1, duties_pending: 2, duties_overdue: 1, mismatches: 1, reported: 2, not_reported: 1 }
const overview = { day: today, operating_day: today, running: true, smart: true, is_owner: true, forecast: { parcels: 500, source: 'verified_average', reason: '' },
  actual: { parcels: 520, merchants: 40, revision: 3, verified: false }, totals, identity_ok: true,
  lists: { present: [{ id: 'm1', name: 'Rahim', state: 'present' }, { id: 'm2', name: 'Karim', state: 'late' }], not_present: [{ id: 'm3', name: 'Sabina', state: 'absent' }], workers: ledger,
    duties: [{ id: 'd1', member_id: 'm1', name: 'Rahim', title: 'গাড়ি লোড', importance: 'high', impact: 'medium', status: 'verified', due_at: null, overdue: false },
      { id: 'd2', member_id: 'm2', name: 'Karim', title: 'সিল চেক', importance: 'normal', impact: 'low', status: 'open', due_at: new Date(Date.now() - 3600e3).toISOString(), overdue: true }],
    mismatches: [{ id: 'q1', kind: 'allocation_excess', member_id: 'm3', name: 'Sabina', details: { entitled: 40, completed: 55, excess: 15 }, created_at: new Date().toISOString() }],
    reported: [{ id: 'm1', name: 'Rahim', attempted: 100, merchants: 9, reviewed: false, returned: false }, { id: 'm2', name: 'Karim', attempted: 60, merchants: 5, reviewed: true, returned: false }],
    not_reported: [{ id: 'm3', name: 'Sabina', state: 'absent' }] }, round: { slot: 2, kind: 'extra', opens_at: new Date().toISOString(), reason: 'trigger:parcels_up 40' } }
const start = new Date(Date.now() - 100 * 60_000)
const points = [{ slot: 1, minute: 0, kind: 'scheduled', final: false }, { slot: 2, minute: 45, kind: 'extra', final: false }, { slot: 3, minute: 90, kind: 'scheduled', final: false }, { slot: 4, minute: 150, kind: 'scheduled', final: false },
  { slot: 5, minute: 220, kind: 'scheduled', final: true }].map(p => ({ ...p, at: new Date(start.getTime() + p.minute * 60_000).toISOString() }))
const timing = { day: today, elapsed: 100, open_minutes: 360, running: true, starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 360 * 60_000).toISOString(), standing_start: '18:00', departure: null,
  next_day: today, next_departure: null, checkpoints: points, smart: true }
const report = (m, name, slot, extra = {}) => ({ member_id: m, name, slot, attempted: 100 * slot, merchants: 9, entry_minutes: null, note: '', correct: null, reviewed_at: null, level: 'junior', returned_at: null, return_note: null, correction_count: 0, ...extra })
const control = { day: today, operating_day: today, running: true, can_review: true, can_assign: true, is_owner: true, forecast: 500, actual: 520, unassigned: 130, independent: true,
  reports: [report('m1', 'Rahim', 1), report('m2', 'Karim', 1, { returned_at: new Date().toISOString(), return_note: 'মার্চেন্ট কম মনে হচ্ছে', correction_count: 1 }), report('m3', 'Sabina', 1, { level: 'team_leader' })],
  duties: [], updates: [], team: [{ id: 'm1', name: 'Rahim', attendance: 'present', expected: 180, remaining: 120, completed: 80, limit: null }],
  head_choices: [], heads: [], schedule: { start_time: '18:00', open_minutes: 360, first_minute: 0, second_minute: 90, third_minute: 180, pickup_only: false, late_grace: 15 }, opening: [], performance: [] }
const forecastGet = { day: today, smart: true, smart_since: today, forecast: { parcels: 500, merchants: 40, source: 'verified_average', samples: 5, min_days: 3, days: [{ date: today, verified_parcels: 480, merchants: 38, source: 'verified_actual' }] },
  first_estimate: { parcels: 450, merchants: 35, at: new Date().toISOString() }, override: null, actual: { parcels: 520, merchants: 40, revision: 3, verified: false, verified_at: null, updated_at: new Date().toISOString() },
  recent: [{ date: today, parcels: 520, merchants: 40, verified: false, revision: 3 }], log: [{ at: new Date().toISOString(), event: 'update', before: 480, after: 520, reason: 'নতুন পার্সেল' }] }
const plan = { is_default: false, day: today, open_minutes: 360, offsets: [0, 45, 90, 150, 220], report_count: 5, plan_count: 5, load_time: '23:30', final_lead_minutes: 20, extra_enabled: true, extra_max: 3, extra_min_interval: 30,
  trigger_parcels_abs: 50, trigger_parcels_pct: null, trigger_remaining: 200, reminder_after: 10, reminder_max: 1, notify_gap: 15, day_count: null,
  rounds: [{ slot: 1, kind: 'scheduled', opens_at: new Date().toISOString(), reason: '' }, { slot: 2, kind: 'extra', opens_at: new Date().toISOString(), reason: 'trigger:parcels_up 40' }] }
const duty = { id: 'df1', title: 'গাড়ি লোড', detail: 'ভ্যানে মাল তুলুন', recurrence: 'weekly', weekdays: [1, 4], once_date: null, due_time: '23:30', minutes: 30, importance: 'high', impact: 'medium', require_proof: true, all_team: false,
  hub_ids: ['h1'], levels: ['junior'], member_ids: [], starts_on: today, ends_on: null, active: true, revision: 2, today: { assigned: 3, verified: 1, submitted: 1 } }
const board = { day: today, items: [
  { id: 'i1', member_id: 'm1', name: 'Rahim', level: 'senior', title: 'গাড়ি লোড', detail: '', importance: 'high', impact: 'medium', minutes: 30, due_at: null, status: 'submitted', report: 'লোড শেষ', proof: 'ছবি #12', require_proof: true, submitted_at: new Date().toISOString(), decided_at: null, decision_note: '', return_count: 0, overdue: false, can_decide: true },
  { id: 'i2', member_id: 'm3', name: 'Sabina', level: 'team_leader', title: 'গাড়ি লোড', detail: '', importance: 'high', impact: 'medium', minutes: 30, due_at: null, status: 'submitted', report: 'ঠিক আছে', proof: '', require_proof: false, submitted_at: new Date().toISOString(), decided_at: null, decision_note: '', return_count: 0, overdue: false, can_decide: false }] }
const ops = { hubs: [{ hub_id: 'h1', hub: 'Natore Sadar', day: today, running: true, smart: true, forecast: { parcels: 500, source: 'verified_average' }, actual: 520,
  mine: { ...ledger[0], member_id: 'm1' }, totals: { allocated: 390, completed: 195, remaining: 210, excess: 15, unassigned: 130 },
  rounds: [{ slot: 1, kind: 'scheduled', opens_at: points[0].at, reason: '', report: { attempted: 100, merchants: 9, entry_minutes: null, note: '', submitted_at: points[0].at, reviewed_at: points[0].at, correct: 96, returned_at: null, return_note: null, correction_count: 0 } },
    { slot: 2, kind: 'extra', opens_at: points[1].at, reason: 'trigger:parcels_up 40', report: { attempted: 150, merchants: 12, entry_minutes: null, note: '', submitted_at: points[1].at, reviewed_at: null, correct: null, returned_at: points[1].at, return_note: 'মার্চেন্ট যোগ করুন', correction_count: 0 } },
    { slot: 3, kind: 'scheduled', opens_at: points[2].at, reason: '', report: null }],
  transfers: [{ id: 't1', kind: 'assist', parcels: 25, status: 'approved', from_id: 'm2', to_id: 'm1', reason: 'Karim-এর বাকি কাজ', mine: true }] }] }
const dutyMine = { items: [{ id: 'i9', hub_id: 'h1', hub: 'Natore Sadar', date: today, title: 'সিল চেক', detail: 'সব ব্যাগে সিল', importance: 'normal', impact: 'low', minutes: 10, due_at: new Date(Date.now() + 3600e3).toISOString(), status: 'open', report: '', proof: '', require_proof: true, decision_note: '', return_count: 0, overdue: false }] }
const mine = { heads: [], hubs: [{ id: 'h1', name: 'Natore Sadar', day: today, running: true, smart: true, attendance: 'present', independent: true, can_attend: false, attendance_source: 'self', due_slots: [2, 3],
  last_attempted: 150, last_minutes: null, colleagues: [{ id: 'm2', name: 'Karim' }],
  duties: [{ id: 'x1', member_id: 'm1', name: 'Rahim', kind: 'loading', minutes: 30, note: '', completed_at: new Date().toISOString(), approved_at: null }] }] }

const fails = [], calls = []
const check = (ok, what) => { if (!ok) fails.push(what); console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`) }
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' })
process.on('exit', () => { try { server.kill() } catch { /* gone */ } })
for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break } catch { /* not up */ } await new Promise(r => setTimeout(r, 250)) }
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
try {
  for (const [size, viewport] of [['phone-390', { width: 390, height: 800 }], ['phone-320', { width: 320, height: 700 }]]) {
    const ctx = await browser.newContext({ viewport, serviceWorkers: 'block', deviceScaleFactor: 1 })
    await ctx.addInitScript(({ key, data }) => { localStorage.setItem(key, data) }, { key: authKey, data: JSON.stringify(session) })
    await ctx.route(/fonts\.(googleapis|gstatic)|cdn\.jsdelivr\.net|tile\.openstreetmap\.org/, r => r.abort())
    let staff = false
    await ctx.route(/supabase\.co|xzm-hub-test\.invalid/, async r => {
      const u = r.request().url()
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
      const j = d => r.fulfill({ status: 200, contentType: 'application/json', headers: { ...cors, 'content-range': '0-0/0' }, body: JSON.stringify(d) })
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: cors })
      if (u.includes('/auth/v1/user')) return j(session.user)
      const fn = u.includes('/rpc/') ? u.split('/rpc/')[1].split('?')[0] : null
      if (fn) calls.push({ fn, body: r.request().postDataJSON() })
      if (fn === 'my_permissions') return j(staff ? [{ permission_code: 'hr.attendance.self', scope_type: 'global', zone_id: null, hub_id: null, is_super: false }] : [{ permission_code: '*', scope_type: 'global', zone_id: null, hub_id: null, is_super: true }])
      if (u.includes('/rest/v1/hubs')) return j(hubs)
      const answers = {
        data_entry_team_zones: [{ id: 'z1', name: 'Natore Area' }], data_entry_rank_list: [],
        data_entry_team_snapshot: { hubs: [{ id: 'h1', name: 'Natore Sadar', available: true }], members: ledger.map((w, i) => ({ id: w.member_id, employee_id: 'e' + i, name: w.name, code: '10' + i, is_active: true, primary_hub_id: 'h1', revision: 1, rank_id: null, level: w.level, rank_number: null, eligible: true, additional_hubs: [] })) },
        data_entry_shift_control: control, data_entry_shift_timing: timing, data_entry_live_overview: overview, data_entry_forecast_get: forecastGet, data_entry_alloc_view: { smart: true, actual: 520, workers: ledger, totals },
        data_entry_transfer_list: { day: today, rows: [{ id: 't1', kind: 'handover', parcels: 20, from_id: 'm1', from: 'Rahim', to_id: 'm2', to: 'Karim', reason: 'ছুটি লাগবে', status: 'pending', requested_at: new Date().toISOString(), decision_note: '', mine: false, can_decide: true }] },
        data_entry_queue_list: { rows: [{ id: 'q1', day: today, kind: 'allocation_excess', member_id: 'm3', name: 'Sabina', details: { entitled: 40, completed: 55, excess: 15 }, status: 'open' }] },
        data_entry_report_plan_get: plan, data_entry_duty_list: { duties: [duty] }, data_entry_duty_board: board, data_entry_ops_mine: ops, data_entry_duty_mine: dutyMine,
        data_entry_shift_mine: staff ? mine : { heads: [], hubs: [] }, data_entry_target_mine: [], data_entry_staff_week: { rows: [] }, data_entry_alloc_history: { day: today, rows: [] },
      }
      if (fn && fn in answers) return j(answers[fn])
      if (u.includes('/rpc/')) return j(null)
      return j([])
    })
    const page = await ctx.newPage()
    const noSideways = async what => check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${size}: ${what} does not scroll sideways`)
    const shot = async name => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${size}-${name}.png`, fullPage: true }) }

    // Live Control
    await page.goto(`${BASE}/app/data-entry/live`)
    await page.waitForSelector('.de2-tiles', { timeout: 15000 })
    check(await page.locator('.de2-tile').count() === 13, `${size}: Smart Live Control shows the 13 clickable numbers`)
    check(await page.locator('.dst-step').count() === 5 && await page.locator('.dst-step-extra').count() === 1, `${size}: the timeline shows 5 rounds with the extra one marked`)
    check((await page.locator('.dst-step-name').allInnerTexts()).join('|').includes('শেষ রিপোর্ট') && (await page.locator('.dst-step-name').allInnerTexts()).join('|').includes('অতিরিক্ত রিপোর্ট'), `${size}: rounds are named opening / progress / closing / extra`)
    await page.locator('.de2-tile', { hasText: 'উপস্থিত কর্মী' }).click()
    check(await page.getByRole('dialog').innerText().then(t => t.includes('Rahim') && t.includes('Karim')), `${size}: the present-workers number opens the names`)
    await page.getByRole('dialog').getByRole('button', { name: 'বন্ধ করুন' }).click()
    await page.locator('.de2-tile', { hasText: 'রিপোর্ট বাকি' }).click()
    check(await page.getByRole('dialog').innerText().then(t => t.includes('Sabina')), `${size}: the not-reported number opens who is still to report`)
    await page.getByRole('dialog').getByRole('button', { name: 'বন্ধ করুন' }).click()
    await page.locator('.de2-tile', { hasText: 'বণ্টন অসামঞ্জস্য' }).click()
    check(await page.getByRole('dialog').innerText().then(t => t.includes('Sabina') && /বরাদ্দের বেশি যাচাইকৃত কাজ/.test(t)), `${size}: the mismatch number opens the queue item`)
    await page.getByRole('dialog').getByRole('button', { name: 'বন্ধ করুন' }).click()
    check(await page.locator('.de2-box-basic').count() >= 3 && await page.locator('.de2-box-plan').count() >= 3 && await page.locator('.de2-box-live').count() >= 3, `${size}: Basic, Daily planned and Live targets are three separate boxes per person`)
    check(await page.getByText('অননুমোদিত বলে চিহ্নিত').count() === 0 && await page.getByText('সুরক্ষিত').count() >= 1, `${size}: a worker who got fewer parcels because of others is shown as protected, nobody is blamed`)
    check(await page.getByText('Zonal Manager Verification Queue').count() >= 1 || await page.getByText('জোনাল ম্যানেজার যাচাই কিউ').count() >= 1, `${size}: the Verification Queue is on the Live page`)
    const tooSmall = await page.evaluate(() => [...document.querySelectorAll('.de2 button, .de2 .de2-tile')].filter(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 43 }).length)
    check(tooSmall === 0, `${size}: every Part 02 button is at least 44 px high (${tooSmall} too small)`)
    await noSideways('Live Control')
    await shot('live')
    // returning a report: the verify and send-back buttons exist for a worker, not for the viewer's own and not for a Head on a leader
    check(await page.getByText('সংশোধনে ফেরত — কর্মীর নতুন রিপোর্টের অপেক্ষায়').count() >= 1, `${size}: a returned report shows it is waiting for the worker's correction`)

    // Team page: duties
    await page.goto(`${BASE}/app/data-entry/team`)
    await page.waitForSelector('text=দায়িত্ব তৈরি ও বণ্টন', { timeout: 15000 })
    check(await page.getByText('গাড়ি লোড').count() >= 1, `${size}: the duty list shows the created duty`)
    await page.getByRole('button', { name: /নতুন দায়িত্ব/ }).first().click()
    const dlg = page.getByRole('dialog')
    await dlg.waitFor()
    await dlg.locator('input[name=title]').fill('সিল চেক')
    await dlg.locator('select').first().selectOption('once')
    await dlg.locator('input[name=once_date]').fill(today)
    await dlg.locator('input[name=all_team]').check()
    await dlg.getByRole('button', { name: 'সংরক্ষণ করুন' }).click()
    await page.waitForTimeout(500)
    const saved = calls.filter(c => c.fn === 'data_entry_duty_save').at(-1)?.body
    check(saved?.p_zone === 'z1' && saved?.p?.recurrence === 'once' && saved?.p?.all_team === true && saved?.p?.once_date === today, `${size}: a one-time duty for the whole team is saved with the right fields`)
    const approve = page.getByRole('button', { name: /যাচাই করুন/ })
    check(await approve.count() === 1, `${size}: the duty board offers Verify only on the duty the viewer may decide (not the team leader's)`)
    await noSideways('Team page')
    await shot('team')

    // Targets page
    await page.goto(`${BASE}/app/data-entry/targets`)
    await page.waitForSelector('text=তিনটি আলাদা টার্গেট', { timeout: 15000 })
    check(await page.getByText('একই সুবিধা দুইবার গোনা হয় না').count() >= 1, `${size}: the Targets page says a benefit is counted once`)
    await noSideways('Targets page')
    await shot('targets')

    // Reports page
    await page.goto(`${BASE}/app/data-entry/reports`)
    await page.waitForSelector('text=জমা রিপোর্টের বিস্তারিত', { timeout: 15000 })
    // the faked viewer is also worker m1 (Rahim): no verify button on their own report, one on the team leader's (the viewer is the Zonal Manager)
    check(await page.getByRole('button', { name: 'যাচাই করুন' }).count() === 1 && await page.getByText('নিজের কাজ নিজে যাচাই করা যায় না।').count() === 1 && await page.getByText('টিম লিডারের কাজ জোনাল ম্যানেজার যাচাই করবেন।').count() === 0, `${size}: nobody verifies their own report; the Zonal Manager can verify the team leader's; a returned report waits for its correction`)
    check(await page.getByText('সংশোধিত').count() >= 1, `${size}: a corrected report shows its correction count`)
    await noSideways('Reports page')

    // Staff panel
    staff = true
    await page.goto(`${BASE}/app/staff`)
    await page.waitForSelector('.de2', { timeout: 15000 })
    check(await page.getByText('আমার টার্গেট (তিনটি আলাদা)').count() === 1, `${size}: the worker sees their own three targets`)
    check(await page.getByText('ফেরত এসেছে').count() >= 1, `${size}: a returned report shows the verifier's note and can be corrected`)
    check(await page.getByText('আমার দায়িত্ব').count() >= 1, `${size}: the worker sees the duties given to them`)
    // SMART-ANDROID-RELEASE-03 Phase 3: the hero on top — avatar, ring of verified/allocated (80/200 = 40%), steps, badges,
    // distribution of the hub's parcels, duty glance and a timeline with a "now" marker; all from the faked Smart Engine answers
    await page.waitForSelector('.sh-hero', { timeout: 15000 })
    check(await page.locator('.sh-hero .sh-av').count() === 1, `${size}: hero shows the worker's avatar`)
    await page.waitForFunction(() => document.querySelector('.sh-ring-text b')?.textContent === '40%', null, { timeout: 5000 }).catch(() => undefined)
    check(await page.locator('.sh-ring-text b').innerText() === '40%', `${size}: the ring counts verified 80 of allocated 200 = 40%`)
    check(await page.locator('.sh-step.on').count() === 1, `${size}: one milestone (25%) is reached`)
    const earned = await page.locator('.sh-badge.on').allInnerTexts()
    check(earned.some(t => t.includes('প্রথম রিপোর্ট')) && !earned.some(t => t.includes('নির্ভুল')) && !earned.some(t => t.includes('টার্গেট পূর্ণ')), `${size}: badges follow real events (first report yes; a returned report means no "spot on"; target not done) — ${earned.join(',')}`)
    const legend = await page.locator('.sh-legend').innerText()
    check(['৮০', '১২০', '১৯০', '১৩০'].every(v => legend.includes(v)), `${size}: distribution = my done 80, my remaining 120, colleagues 390−200 = 190, not allocated 130 — ${legend.replace(/\n/g, ' ')}`)
    check(await page.locator('.sh-tl .sh-now').count() === 1, `${size}: the report timeline marks "now" once`)
    check(await page.locator('.sh-ev.bad').count() >= 1, `${size}: the returned report is red on the timeline`)
    check(await page.getByText('পরের দায়িত্ব').count() === 1, `${size}: the next duty is named`)
    // XZM-SMART-RELEASE-04 Package B: the extra work card — 1 extra report (handed in), 25 parcels taken over, 1 extra duty done (30 min)
    const extraCard = await page.locator('.sh-extra').innerText().catch(() => '')
    check(/১\/১|1\/1/.test(extraCard) && /২৫|25/.test(extraCard) && /৩০|30/.test(extraCard), `${size}: the extra work card shows the extra report, the take-over and the extra duty [${extraCard.replace(/\n/g, ' / ').slice(0, 160)}]`)
    const smallHero = await page.evaluate(() => [...document.querySelectorAll('.sh-hero button')].filter(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 43 }).length)
    check(smallHero === 0, `${size}: every hero button is at least 44 px high (${smallHero} too small)`)
    // DE-FINAL-01: the due-report pop-up opens by itself. Focus in its number box opened the phone keyboard at once, and the keyboard
    // hides the bottom bar (`kb-open`): the Android staff flows never saw "আরও" (runs 46657682696, 46662571832). Focus goes to the dialog.
    const popupOpen = await page.locator('.da-modal').count() > 0
    const typing = await page.evaluate(() => { const a = document.activeElement; return !!a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) })
    check(popupOpen && !typing, `${size}: the due-report pop-up is open and does not put focus in a text box (no keyboard on open)`)
    if (process.env.SHOTS) {
      const later = page.getByRole('button', { name: 'পরে জমা দেব' })
      for (let i = 0; i < 4 && await later.count(); i++) { await later.first().click(); await page.waitForTimeout(150) }   // close the due-report popups for a clean picture
      await page.locator('.sh-hero').first().screenshot({ path: `${process.env.SHOTS}/${size}-staff-hero.png` })
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.locator('.sh-hero').first().screenshot({ path: `${process.env.SHOTS}/${size}-staff-hero-dark.png` })
      await page.emulateMedia({ colorScheme: 'light' })
    }
    await noSideways('Staff panel')
    await shot('staff')
    staff = false
    await ctx.close()
  }
} finally { await browser.close() }
console.log(fails.length ? `\n${fails.length} FAILED:\n- ${fails.join('\n- ')}` : '\nall Part 02 browser checks passed')
process.exit(fails.length ? 1 : 0)
