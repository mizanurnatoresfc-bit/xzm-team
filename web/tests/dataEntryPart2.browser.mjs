// DE-S02 browser check: opens the Part 02 Data Entry screens in a real browser at phone sizes with the database answers faked,
// and checks what a Zonal Manager and a worker see (clickable numbers, three targets apart, duties, report rounds, no sideways scroll).
// Run:  npm run build && node tests/dataEntryPart2.browser.mjs        (CHROME=/path/to/chrome to use an installed browser; SHOTS=dir for screenshots)
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')

const PORT = 4193, BASE = `http://127.0.0.1:${PORT}`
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
  head_choices: [{ id: 'e0', name: 'Rahim' }, { id: 'e1', name: 'Karim' }], heads: [{ employee_id: 'e1', name: 'Karim', verify_reports: true, assign_duties: false }], schedule: { start_time: '18:00', open_minutes: 360, first_minute: 0, second_minute: 90, third_minute: 180, pickup_only: false, late_grace: 15 }, opening: [], performance: [] }
const forecastGet = { day: today, smart: true, smart_since: today, forecast: { parcels: 500, merchants: 40, source: 'verified_average', samples: 5, min_days: 3, days: [{ date: today, verified_parcels: 480, merchants: 38, source: 'verified_actual' }] },
  first_estimate: { parcels: 450, merchants: 35, at: new Date().toISOString() }, override: null, actual: { parcels: 520, merchants: 40, revision: 3, verified: false, verified_at: null, updated_at: new Date().toISOString() },
  recent: [{ date: today, parcels: 520, merchants: 40, verified: false, revision: 3 }], log: [{ at: new Date().toISOString(), event: 'update', before: 480, after: 520, reason: 'নতুন পার্সেল' }] }
const plan = { is_default: false, day: today, open_minutes: 360, offsets: [0, 45, 90, 150, 220], report_count: 5, plan_count: 5, load_time: '23:30', final_lead_minutes: 20, extra_enabled: true, extra_max: 3, extra_min_interval: 30,
  trigger_parcels_abs: 50, trigger_parcels_pct: null, trigger_remaining: 200, reminder_after: 10, reminder_max: 1, notify_gap: 15, day_count: null,
  rounds: [{ slot: 1, kind: 'scheduled', opens_at: new Date().toISOString(), reason: '' }, { slot: 2, kind: 'extra', opens_at: new Date().toISOString(), reason: 'trigger:parcels_up 40' }] }
const duty = { id: 'df1', title: 'গাড়ি লোড', detail: 'ভ্যানে মাল তুলুন', recurrence: 'weekly', weekdays: [1, 4], once_date: null, due_time: '23:30', minutes: 30, importance: 'high', impact: 'medium', require_proof: true, all_team: false,
  hub_ids: ['h1'], levels: ['junior'], member_ids: [], starts_on: today, ends_on: null, active: true, revision: 2, today: { assigned: 3, verified: 1, submitted: 1 } }
// DE-SET-01: a duty given to Rahim alone and one he shares with Karim (My team → Personal duties)
const personalDuty = { ...duty, id: 'df2', title: 'স্ক্যানার চার্জ', recurrence: 'daily', weekdays: [], hub_ids: [], levels: [], member_ids: ['m1'], revision: 4 }
const sharedDuty = { ...duty, id: 'df3', title: 'ব্যাগ গোনা', recurrence: 'daily', weekdays: [], hub_ids: [], levels: [], member_ids: ['m1', 'm2'], revision: 7 }
const perfSettings = { settings: { enabled: false, enabled_since: null, min_weight: 80, max_weight: 120, max_daily_step: 5, met_pct: 90, miss_pct: 70, min_reports: 1, need_attendance: true, need_duties_approved: true, need_vehicle: false },
  rules: ['attendance', 'on_time', 'assigned_done', 'daily_duties', 'big_parcel', 'team_support', 'vehicle_load', 'report_accuracy', 'fair_distribution']
    .map((factor, i) => ({ factor, enabled: i % 2 === 0, weight: 10 + i, reward: 1, penalty: 0.5, name_bn: factor, name_en: factor, sort: i })) }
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
const server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' })
process.on('exit', () => { try { server.kill() } catch { /* gone */ } })
for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break } catch { /* not up */ } await new Promise(r => setTimeout(r, 250)) }
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
try {
  for (const [size, viewport] of [['phone-390', { width: 390, height: 800 }], ['phone-320', { width: 320, height: 700 }], ['phone-360', { width: 360, height: 760 }], ['phone-430', { width: 430, height: 900 }]]) {
    const ctx = await browser.newContext({ viewport, serviceWorkers: 'block', deviceScaleFactor: 1 })
    await ctx.addInitScript(({ key, data }) => { localStorage.setItem(key, data) }, { key: authKey, data: JSON.stringify(session) })
    // Deny every external request by default; the later mock route handles database calls.
    await ctx.route('**/*', r => new URL(r.request().url()).origin === BASE ? r.continue() : r.abort())
    let failShift = false, staff = false, planDefault = false, staffShift = mine
    await ctx.route(/supabase\.co|xzm-hub-test\.invalid/, async r => {
      const u = r.request().url()
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
      const j = d => r.fulfill({ status: 200, contentType: 'application/json', headers: { ...cors, 'content-range': '0-0/0' }, body: JSON.stringify(d) })
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: cors })
      if (u.includes('/auth/v1/user')) return j(session.user)
      const fn = u.includes('/rpc/') ? u.split('/rpc/')[1].split('?')[0] : null
      if (fn) calls.push({ fn, body: r.request().postDataJSON() })
      if (failShift && fn === 'data_entry_shift_mine') return r.fulfill({ status: 503, headers: cors, json: { message: 'offline' } })
      if (fn === 'my_permissions') return j(staff ? [{ permission_code: 'hr.attendance.self', scope_type: 'global', zone_id: null, hub_id: null, is_super: false }] : [{ permission_code: '*', scope_type: 'global', zone_id: null, hub_id: null, is_super: true }])
      if (u.includes('/rest/v1/hubs')) return j(hubs)
      const answers = {
        data_entry_team_zones: [{ id: 'z1', name: 'Natore Area' }], data_entry_rank_list: [],
        data_entry_team_snapshot: { hubs: [{ id: 'h1', name: 'Natore Sadar', available: true }], members: [...ledger.map((w, i) => ({ id: w.member_id, employee_id: 'e' + i, name: w.name, code: '10' + i, is_active: true, primary_hub_id: 'h1', revision: 1, rank_id: null, level: w.level, rank_number: null, eligible: true, additional_hubs: [] })),
          { id: 'm4', employee_id: 'e4', name: 'Jamal', code: '104', is_active: false, primary_hub_id: 'h1', revision: 3, rank_id: null, level: 'junior', rank_number: null, eligible: true, additional_hubs: [] }] },
        data_entry_perf_settings_get: perfSettings, data_entry_basic_target_list: { levels: [], people: [] },
        data_entry_shift_control: control, data_entry_shift_timing: timing, data_entry_live_overview: overview, data_entry_forecast_get: forecastGet, data_entry_alloc_view: { smart: true, actual: 520, workers: ledger, totals },
        data_entry_transfer_list: { day: today, rows: [{ id: 't1', kind: 'handover', parcels: 20, from_id: 'm1', from: 'Rahim', to_id: 'm2', to: 'Karim', reason: 'ছুটি লাগবে', status: 'pending', requested_at: new Date().toISOString(), decision_note: '', mine: false, can_decide: true }] },
        data_entry_queue_list: { rows: [{ id: 'q1', day: today, kind: 'allocation_excess', member_id: 'm3', name: 'Sabina', details: { entitled: 40, completed: 55, excess: 15 }, status: 'open' }] },
        data_entry_report_plan_get: planDefault ? { ...plan, is_default: true, offsets: [0, 90, 180], report_count: 3, plan_count: 3, load_time: null } : plan, data_entry_duty_list: { duties: [duty, personalDuty, sharedDuty] }, data_entry_duty_board: board, data_entry_ops_mine: ops, data_entry_duty_mine: dutyMine,
        data_entry_shift_mine: staff ? staffShift : { heads: [], hubs: [] }, data_entry_target_mine: [], data_entry_staff_week: { rows: [] }, data_entry_alloc_history: { day: today, rows: [] },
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
    // returning a report: the verify and send-back buttons exist for a worker, not for the viewer's own and not for a Head on a leader
    check(await page.getByText('সংশোধনে ফেরত — কর্মীর নতুন রিপোর্টের অপেক্ষায়').count() >= 1, `${size}: a returned report shows it is waiting for the worker's correction`)

    // DE-SET-01: Today's activity keeps daily work only — no standing switch, no second row of the same numbers
    check(await page.getByText('স্মার্ট পিকআপ বন্ধ করুন').count() === 0 && await page.getByText('হাবের রিপোর্ট প্ল্যান ও সতর্কতা').count() === 0, `${size}: Today's activity has no standing settings (Smart switch, hub report plan)`)
    check(await page.locator('.data-entry-metrics').count() === 0 && await page.locator('.data-entry-charts').count() === 0, `${size}: Today's numbers are shown once (Smart Live tiles), not again as a metric row or chart`)
    const review = page.locator('section', { has: page.getByRole('heading', { name: /যাচাইয়ের অপেক্ষায়/ }) }).last()
    // the faked viewer is also worker m1 (Rahim): no verify button on their own report, one on the team leader's (the viewer is the Zonal Manager)
    check(await review.getByRole('button', { name: 'যাচাই করুন' }).count() === 1 && await review.getByText('নিজের কাজ নিজে যাচাই করা যায় না।').count() === 1 && await review.getByText('টিম লিডারের কাজ জোনাল ম্যানেজার যাচাই করবেন।').count() === 0, `${size}: nobody verifies their own report; the Zonal Manager can verify the team leader's`)
    check(await page.getByText('সংশোধিত').count() >= 1, `${size}: a corrected report shows its correction count`)
    check(await page.locator('[aria-label="দায়িত্ব বোর্ড"]').getByRole('button', { name: /যাচাই করুন/ }).count() === 1, `${size}: the duty board (now on Today's activity) offers Verify only on the duty the viewer may decide (not the team leader's)`)
    await page.locator('.de-day-work > summary').click()
    await page.waitForSelector('text=এই তারিখের সারাংশ', { timeout: 15000 })
    check(await page.locator('.de-day-work').getByRole('button', { name: 'যাচাই করুন' }).count() === 0, `${size}: today's unverified reports are listed once (Awaiting review), not again in the day panel`)
    await noSideways('Today’s activity')
    await shot('live')

    // old addresses keep working
    for (const [from, to] of [['work', 'live'], ['reports', 'live'], ['updates', 'live'], ['targets', 'settings']]) {
      await page.goto(`${BASE}/app/data-entry/${from}`)
      await page.waitForURL(`**/app/data-entry/${to}`, { timeout: 15000 }).catch(() => undefined)
      check(page.url().endsWith(`/app/data-entry/${to}`), `${size}: /app/data-entry/${from} still opens (→ ${to})`)
    }

    // My team: one compact row per person; the name opens everything for that person
    await page.goto(`${BASE}/app/data-entry/team`)
    await page.waitForSelector('.de-person-name', { timeout: 15000 })
    check(await page.locator('.de-roster > .de-rows > .de-person').count() === 3 && await page.locator('.de-kebab').count() === 0, `${size}: the roster is a list of 3 names (no ⋮ menus)`)
    await page.locator('.de-person-name', { hasText: 'Rahim' }).click()
    const body = page.locator('.de-person-open .de-person-body')
    await body.waitFor()
    const parts = await body.locator('.de-person-part').evaluateAll(els => els.map(e => e.getAttribute('data-part')))
    check(['hubs', 'level', 'targets', 'duties', 'head', 'history'].every(k => parts.includes(k)), `${size}: a person opens hubs, level/rank, targets, duties, Head/extra duty and history [${parts.join(',')}]`)
    check(await body.getByText(/স্মার্ট পিকআপ|অফিস শুরু|হাজিরার উৎস/).count() === 0, `${size}: no hub or zone setting can be changed from a person`)
    await body.locator('[data-part=targets] > summary').click()
    await body.locator('[data-part=targets] .de2-box-basic').waitFor({ timeout: 10000 })
    check(await body.locator('[data-part=targets] .de2-box-basic').count() === 1 && await body.locator('[data-part=targets] .de2-box-live').count() === 1, `${size}: the person's Basic, Planned and Live targets are shown (once)`)
    // personal duties: the person is not asked again
    await body.locator('[data-part=duties] > summary').click()
    await body.getByText('স্ক্যানার চার্জ').waitFor({ timeout: 10000 })
    check(await body.getByText('স্ক্যানার চার্জ').count() === 1 && await body.getByText('ব্যাগ গোনা').count() === 1 && await body.getByText('সিল চেক').count() === 0, `${size}: the person's own duties are listed (personal and shared), not other people's`)
    await body.getByRole('button', { name: /এই কর্মীকে দায়িত্ব দিন/ }).click()
    const pd = page.getByRole('dialog')
    await pd.waitFor()
    check(await pd.locator('[aria-label="ব্যক্তি"]').count() === 0 && await pd.locator('input[name=all_team]').count() === 0 && await pd.getByText('Rahim').count() >= 1, `${size}: a personal duty does not ask for the person again (Rahim is fixed)`)
    await pd.locator('input[name=title]').fill('প্রিন্টার দেখা')
    await pd.getByRole('button', { name: 'সংরক্ষণ করুন' }).click()
    await page.waitForTimeout(400)
    const pAdd = calls.filter(c => c.fn === 'data_entry_duty_save').at(-1)?.body
    check(pAdd?.p_id === null && JSON.stringify(pAdd?.p?.member_ids) === '["m1"]' && pAdd?.p?.all_team === false && !pAdd?.p?.hub_ids?.length, `${size}: Assign — the new duty is saved for Rahim only`)
    await body.locator('li', { hasText: 'স্ক্যানার চার্জ' }).getByRole('button', { name: 'সম্পাদনা' }).click()
    await pd.waitFor()
    await pd.locator('input[name=title]').fill('স্ক্যানার চার্জ দিন')
    await pd.getByRole('button', { name: 'সংরক্ষণ করুন' }).click()
    await page.waitForTimeout(400)
    const pEdit = calls.filter(c => c.fn === 'data_entry_duty_save').at(-1)?.body
    check(pEdit?.p_id === 'df2' && pEdit?.p?.revision === 4 && JSON.stringify(pEdit?.p?.member_ids) === '["m1"]', `${size}: Edit — the personal duty keeps its person and revision`)
    await body.locator('li', { hasText: 'ব্যাগ গোনা' }).getByRole('button', { name: 'সরিয়ে দিন' }).click()
    await page.waitForTimeout(400)
    const pShared = calls.filter(c => c.fn === 'data_entry_duty_save').at(-1)?.body
    check(pShared?.p_id === 'df3' && JSON.stringify(pShared?.p) === JSON.stringify({ member_ids: ['m2'], revision: 7 }), `${size}: Remove from a shared duty takes only this person off`)
    await body.locator('li', { hasText: 'স্ক্যানার চার্জ' }).getByRole('button', { name: 'সরিয়ে দিন' }).click()
    await page.waitForTimeout(400)
    const pOwn = calls.filter(c => c.fn === 'data_entry_duty_save').at(-1)?.body
    check(pOwn?.p_id === 'df2' && JSON.stringify(pOwn?.p) === JSON.stringify({ active: false, revision: 4 }), `${size}: Remove of a duty that was only theirs pauses it (kept, not deleted)`)
    // Head and extra duty with the person fixed
    await body.locator('[data-part=head] > summary').click()
    await body.getByRole('button', { name: 'Head করুন' }).waitFor({ timeout: 10000 })
    check(await body.locator('[data-part=head] [aria-label="Data Entry Head"] select').count() === 0 && await body.locator('[data-part=head] select[name=member]').count() === 0, `${size}: Head access has no second person picker`)
    await body.locator('[data-part=head] input[name=verify]').check()
    await body.getByRole('button', { name: 'Head করুন' }).click()
    await page.waitForTimeout(400)
    const head = calls.filter(c => c.fn === 'data_entry_shift_action' && c.body?.p_action === 'appoint_head').at(-1)?.body
    check(head?.p_values?.employee_id === 'e0' && head?.p_values?.verify_reports === true && head?.p_values?.assign_duties === false, `${size}: Rahim is made Head with the chosen permission`)
    await body.getByText('অতিরিক্ত দায়িত্ব দিন').click()
    check(await body.locator('[data-part=head] select[name=member]').count() === 0, `${size}: the extra duty does not ask for the person again`)
    await body.locator('[data-part=head] select[name=kind]').selectOption('loading')
    await body.locator('[data-part=head] input[name=minutes]').fill('20')
    await body.locator('[data-part=head] textarea[name=note]').fill('ভ্যান আসবে')
    await body.locator('[data-part=head]').getByRole('button', { name: 'সংরক্ষণ করুন' }).click()
    await page.waitForTimeout(400)
    const extraDuty = calls.filter(c => c.fn === 'data_entry_shift_action' && c.body?.p_action === 'assign_duty').at(-1)?.body
    check(extraDuty?.p_values?.member_id === 'm1' && extraDuty?.p_values?.kind === 'loading' && extraDuty?.p_values?.entry_minutes === 20, `${size}: the extra duty is given to Rahim`)
    await shot('team-person')
    // remove and re-add
    await body.getByRole('button', { name: 'টিম থেকে সরিয়ে দিন' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'হ্যাঁ, সরান' }).click()
    await page.waitForTimeout(400)
    const removedCall = calls.filter(c => c.fn === 'data_entry_team_save').at(-1)?.body
    check(removedCall?.p_employee === 'e0' && removedCall?.p_is_active === false, `${size}: Remove takes Rahim off Data Entry duty`)
    await page.locator('.de-removed > summary').click()
    await page.locator('.de-person-name', { hasText: 'Jamal' }).click()
    await page.getByRole('button', { name: 'আবার যোগ করুন' }).click()
    await page.waitForTimeout(400)
    const readd = calls.filter(c => c.fn === 'data_entry_team_save').at(-1)?.body
    check(readd?.p_employee === 'e4' && readd?.p_is_active === true && readd?.p_version === 3, `${size}: Re-add brings Jamal back on his hub`)
    // the zone's duty manager is still there (folded)
    await page.locator('.de-zone-duties > summary').click()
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
    await noSideways('My team')
    await shot('team')

    // Settings and modes
    await page.goto(`${BASE}/app/data-entry/settings`)
    await page.waitForSelector('.de-set', { timeout: 15000 })
    const blocks = await page.locator('.de-set').evaluateAll(els => els.map(e => e.getAttribute('data-setting')))
    check(JSON.stringify(blocks) === JSON.stringify(['smart-pickup', 'smart-performance', 'attendance-source', 'office-start', 'shift', 'reports', 'targets', 'performance-rules', 'advanced']), `${size}: settings come in the asked order [${blocks.join(',')}]`)
    check(await page.locator('.de-set-scope select').count() === 2 && await page.locator('.de-set-scope').evaluate(el => el.getBoundingClientRect().top) < await page.locator('.de-set').first().evaluate(el => el.getBoundingClientRect().top), `${size}: zone and hub pickers sit above the settings`)
    check(await page.locator('.de-set[open]').count() === 0, `${size}: every block starts folded (Advanced included)`)
    await page.locator('[data-setting=smart-pickup] > summary').click()
    check(await page.getByTestId('smart-pickup-mode').innerText().then(t => t.includes('স্মার্ট পিকআপ চালু')), `${size}: Hub Smart Pickup mode shows its state`)
    await page.locator('[data-setting=smart-performance] > summary').click()
    await page.getByTestId('perf-mode').waitFor({ timeout: 10000 })
    await page.locator('[data-setting=smart-performance]').getByRole('button', { name: 'স্মার্ট পারফরম্যান্স চালু করুন' }).click()
    await page.waitForTimeout(400)
    const perf = calls.filter(c => c.fn === 'data_entry_perf_settings_save').at(-1)?.body
    check(perf?.p_zone === 'z1' && perf?.p_values?.settings?.enabled === true && perf?.p_values?.settings?.max_weight === 120 && perf?.p_values?.rules?.length === 9 && perf?.p_values?.rules?.[1]?.enabled === false && perf?.p_values?.rules?.[2]?.weight === 12,
      `${size}: Zone Smart Performance mode flips only the switch; every rule is sent back unchanged`)
    await page.locator('[data-setting=shift] > summary').click()
    await page.locator('[data-setting=shift] input[name=open_minutes]').fill('400')
    await page.locator('[data-setting=shift]').getByRole('button', { name: 'সংরক্ষণ করুন' }).click()
    await page.waitForTimeout(400)
    const shiftSave = calls.filter(c => c.fn === 'data_entry_shift_action' && c.body?.p_action === 'schedule').at(-1)?.body?.p_values
    check(shiftSave?.open_minutes === 400 && shiftSave?.first_minute === 0 && shiftSave?.second_minute === 90 && shiftSave?.third_minute === 180 && shiftSave?.start_time === '18:00', `${size}: saving the shift keeps the three check-in minutes`)
    check(await page.locator('[data-setting=shift] input[name=time][type=time]').count() >= 1, `${size}: the departure time is set with the shift`)
    await page.locator('[data-setting=reports] > summary').click()
    check(await page.getByTestId('report-mode').innerText().then(t => t.includes('ডায়নামিক')) && await page.locator('[data-setting=reports] input[name=first_minute]').count() === 0 && await page.locator('[data-setting=reports] input[name=offsets]').count() === 1,
      `${size}: with a hub report plan, the plan is shown and the old three check-ins are not`)
    planDefault = true
    await page.reload()
    await page.waitForSelector('.de-set', { timeout: 15000 })
    await page.locator('[data-setting=reports] > summary').click()
    await page.getByTestId('report-mode').waitFor()
    check(await page.getByTestId('report-mode').innerText().then(t => t.includes('স্ট্যান্ডার্ড')) && await page.locator('[data-setting=reports] input[name=first_minute]').count() === 1 && await page.locator('[data-setting=reports] input[name=offsets]').count() === 0,
      `${size}: without a plan (normal mode) the three standard check-ins are the report times`)
    await page.locator('[data-setting=reports] input[name=second_minute]').fill('120')
    await page.locator('[data-setting=reports]').getByRole('button', { name: 'সংরক্ষণ করুন' }).click()
    await page.waitForTimeout(400)
    const ck = calls.filter(c => c.fn === 'data_entry_shift_action' && c.body?.p_action === 'schedule').at(-1)?.body?.p_values
    check(ck?.second_minute === 120 && ck?.open_minutes === 360 && ck?.late_grace === 15 && ck?.start_time === '18:00', `${size}: saving the check-ins keeps the shift settings`)
    await page.locator('[data-setting=reports]').getByRole('button', { name: 'ডায়নামিক রিপোর্ট প্ল্যান চালু করুন' }).click()
    check(await page.locator('[data-setting=reports] input[name=offsets]').count() === 1, `${size}: the dynamic plan can be switched on from normal mode`)
    planDefault = false
    await page.locator('[data-setting=advanced] > summary').click()
    check(await page.getByRole('button', { name: /ডিফল্ট ১–৮ র‍্যাংক/ }).count() === 1 && await page.getByText('Data Entry Head (১–২ জন) ও অনুমতি').count() === 1, `${size}: ranks and the hub's Heads are under Advanced settings`)
    await noSideways('Settings and modes')
    await shot('settings')
    if (process.env.SHOTS) {   // DE-SET-01: the same page in dark mode
      await page.emulateMedia({ colorScheme: 'dark' }); await shot('settings-dark'); await page.emulateMedia({ colorScheme: 'light' })
    }

    // Staff panel
    staff = true
    failShift = true
    await page.goto(`${BASE}/app/staff`)
    const retryShift = page.getByRole('button', { name: 'শিফট আবার আনুন' })
    await retryShift.waitFor()
    failShift = false
    await retryShift.click()
    await retryShift.waitFor({ state: 'hidden' })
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
    // DE-SET-01 compact report pop-up: number and time, previous totals, two current totals, worked-out new entries, one Submit
    const pop = page.locator('.da-modal')
    check(await pop.locator('.rp-head').innerText().then(t => /#২|#2/.test(t)), `${size}: the pop-up names the report number`)
    check(await pop.locator('.rp-prev').innerText().then(t => t.includes('১০০') && t.includes('৯')), `${size}: the pop-up shows the previous cumulative totals (100 parcels, 9 merchants)`)
    check(await pop.locator('input[name=minutes]:not([type=hidden])').count() === 0, `${size}: no minutes box`)
    check(await pop.locator('button[type=submit]').count() === 1 && await pop.locator('.rp-note[open]').count() === 0, `${size}: one Submit button; the note is folded`)
    await pop.locator('input[name=attempted]').fill('180')
    await pop.locator('input[name=merchants]').fill('14')
    check(await pop.locator('.rp-delta').innerText().then(t => /\+৮০|\+80/.test(t) && /\+৫|\+5/.test(t)), `${size}: new entries are worked out (+80 parcels, +5 merchants)`)
    // phone keyboard / Android WebView: the page gets shorter — the Submit button must stay on screen
    await pop.locator('input[name=attempted]').focus()
    await page.setViewportSize({ width: viewport.width, height: 380 })
    await page.waitForTimeout(400)
    const sb = await pop.locator('.rp-submit button[type=submit]').boundingBox()
    check(!!sb && sb.y + sb.height <= 380 + 1 && sb.y >= 0, `${size}: with the keyboard up (380 px left) the Submit button is still visible (${sb ? Math.round(sb.y + sb.height) : 'none'})`)
    await page.setViewportSize(viewport)
    if (process.env.SHOTS) {
      await pop.screenshot({ path: `${process.env.SHOTS}/${size}-report-popup.png` })
      await page.emulateMedia({ colorScheme: 'dark' }); await pop.screenshot({ path: `${process.env.SHOTS}/${size}-report-popup-dark.png` }); await page.emulateMedia({ colorScheme: 'light' })
    }
    const before = calls.filter(c => c.fn === 'data_entry_shift_action' && c.body?.p_action === 'report').length
    await pop.locator('form.rp-form').evaluate(f => { f.requestSubmit(); f.requestSubmit() })
    await page.waitForTimeout(600)
    const sent = calls.filter(c => c.fn === 'data_entry_shift_action' && c.body?.p_action === 'report')
    check(sent.length - before === 1, `${size}: a double tap sends the report once (${sent.length - before})`)
    const rv = sent.at(-1)?.body?.p_values
    check(rv?.slot === 2 && rv?.attempted === 180 && rv?.merchants === 14 && rv?.entry_minutes === null, `${size}: the correction is sent as cumulative totals for report 2`)
    const heroSlots = 3, planSlots = 5   // faked: rounds 1–3 opened (hero), checkpoints 1–5 planned
    check(await page.locator('.sh-tl').count() === 1 && await page.locator('.de-staff .dst-step').count() === planSlots - heroSlots,
      `${size}: opened rounds are listed once (hero); the shift card lists only the upcoming report times (${await page.locator('.de-staff .dst-step').count()})`)
    check(await page.locator('.de-staff .data-entry-metrics').count() === 0, `${size}: target, done and left are not repeated under the hero`)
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

    // A report opened manually must not turn into a form for tomorrow when the poll advances the operating day.
    // Open a fresh copy with Playwright's clock installed before the page registers its polling interval.
    await page.clock.install()
    await page.goto(`${BASE}/app/staff`)
    await pop.waitFor()
    const later = pop.getByRole('button', { name: 'পরে জমা দেব' })
    for (let i = 0; i < mine.hubs[0].due_slots.length; i++) await later.click()
    await page.locator('.de-staff-due button').first().click()
    await pop.locator('input[name=attempted]').fill('180')
    const nextDay = new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10)
    staffShift = { ...mine, hubs: mine.hubs.map(h => ({ ...h, day: nextDay, due_slots: [] })) }
    const shiftReload = page.waitForResponse(r => r.url().endsWith('/rpc/data_entry_shift_mine') && r.request().method() === 'POST')
    await page.clock.fastForward(61_000)
    await shiftReload
    await page.locator('.de-staff-due').waitFor({ state: 'detached' })
    check(await pop.count() === 0, `${size}: a manually opened report closes when the hub rolls to a new operating day`)
    await shot('report-rollover')
    staff = false
    await ctx.close()
  }
} finally { await browser.close() }
console.log(fails.length ? `\n${fails.length} FAILED:\n- ${fails.join('\n- ')}` : '\nall Part 02 browser checks passed')
process.exit(fails.length ? 1 : 0)
