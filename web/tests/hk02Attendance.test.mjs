// HK-02: the hub-manager's attendance writing page lives at /app/hub-registers/attendance.
// This test covers what can be checked without a browser: the page is wired, uses the existing
// att_sheet_* RPCs (no new backend), re-exports the "outside company" application-date field,
// keeps HK-01's /app/registers archive untouched, and is mobile-first.
// Run:  node --experimental-strip-types --test tests/hk02Attendance.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pageNeeds, pageState, PAGE_PERMISSION_PATHS } from '../src/lib/navAccess.ts'

const src = f => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')
const canOf = (...p) => x => p.includes(x)
const acc = (can, menu = null) => ({ can, menu })

const HK02 = '/app/hub-registers/attendance'

test('HK-02 page: route, nav gate and the "always open" list are wired', () => {
  const app = src('App.tsx')
  assert.match(app, /HK02Attendance = lazy\(\(\) => import\('\.\/pages\/hub\/HK02Attendance'\)/)
  assert.match(app, /path="\/app\/hub-registers\/attendance" element=\{<HK02Attendance \/>\}/)
  assert.ok(PAGE_PERMISSION_PATHS.includes(HK02), '/app/hub-registers/attendance is listed')
  assert.deepEqual([...pageNeeds(HK02)], ['hr.attendance.view'])
  // It is in ALWAYS, so a role with no menu list still has the page open
  const nav = src('lib/navAccess.ts')
  assert.match(nav, /'\/app\/hub-registers\/attendance'/, 'HK-02 is in the ALWAYS list')
})

test('HK-02 page: permission gate — hub manager OK, staff / rider refused', () => {
  const hubMgr = canOf('hr.attendance.view', 'ops.staff_daily.view', 'da.sheet.view')
  const staff  = canOf('hr.attendance.self')
  assert.equal(pageState(HK02, acc(hubMgr)), 'open')
  assert.equal(pageState(HK02, acc(staff)),  'no-permission')
})

test('HK-02 UI uses ONLY the existing att_sheet_* RPCs — no new backend, no write path outside att', () => {
  const page = src('pages/hub/HK02Attendance.tsx')
  assert.match(page, /att\.sheet\(hub, date\)/, 'reads via att.sheet (att_sheet_get)')
  assert.match(page, /att\.save\(hub, date, linesForWrite\(\)\)/, 'saves via att.save (att_sheet_save)')
  assert.match(page, /att\.submit\(hub, date, linesForWrite\(\)\)/, 'submits via att.submit (att_sheet_submit)')
  // Every RPC call this page makes must be an att_* call (nothing new, no HK-01 write, no DB bypass)
  assert.doesNotMatch(page, /\.rpc\(\s*['"](?!att_)/)
  // No direct supabase writes (supabase.from().insert/update/upsert/delete).
  assert.doesNotMatch(page, /supabase\.from\(/)
  assert.doesNotMatch(page, /\.from\([^)]+\)\.(insert|update|upsert|delete)\(/)
})

test('HK-02 UI: one Submit button (= final), no separate "Final Submit"', () => {
  const page = src('pages/hub/HK02Attendance.tsx')
  // There is exactly one call to att.submit (one submit button)
  const submits = [...page.matchAll(/att\.submit\(/g)].length
  assert.equal(submits, 1, 'exactly one submit call in the page')
  // And it says so in the UI copy
  assert.match(page, /জমা দিন — চূড়ান্ত/)
  assert.match(page, /আলাদা Final Submit নেই/, 'the page tells the manager there is no separate Final Submit')
})

test('HK-02 UI: the Steadfast Courier questions — online attendance, online application, told beforehand — on the existing columns', () => {
  const q = src('pages/workforce/SteadfastQuestions.tsx')
  const lib = src('lib/attSheet.ts')
  // present / late / half day: online attendance yes/no; no → the application date
  assert.match(q, /Steadfast Courier-এ অনলাইন হাজিরা দিয়েছেন\?/)
  assert.match(q, /না দিলে — আবেদনের তারিখ/)
  // absent: applied online yes/no; yes → date, no → the application has to be made, that day's date
  assert.match(q, /Steadfast Courier-এ অনলাইনে আবেদন করেছেন\?/)
  assert.match(q, /আবেদন করতে হবে/)
  assert.match(q, /সেই দিনের তারিখ/)
  // late: told beforehand? no → the person is asked and replies
  assert.match(q, /আগে জানিয়েছেন\?/)
  assert.match(q, /কর্মী রিপ্লাই দেবেন/)
  // the date is the existing column; no new leave system
  assert.match(q, /absence_app_date/)
  assert.match(lib, /absence_app_date: IsoDate \| null/)
  assert.doesNotMatch(q, /wf_absence|supabase/)
  assert.doesNotMatch(lib, /external_leave_applied/)
  // the application date cannot be after today
  assert.match(q, /max=\{today\}/)
  // both register pages use the same questions
  assert.match(src('pages/hub/HK02Attendance.tsx'), /<SteadfastQuestions /)
  assert.match(src('pages/workforce/FinalSheet.tsx'), /<SteadfastQuestions /)
})

test('HK-02 UI: every answer is compulsory on the manager page (lineProblem)', () => {
  const lib = src('lib/attSheet.ts')
  assert.match(lib, /late_informed == null/)
  assert.match(lib, /online === null/)
  assert.match(lib, /online === false && !v\.absence_app_date/)
  assert.match(lib, /v\.online_marked == null && !v\.absence_reason/)
  assert.match(lib, /no_application: \{ bn:/, 'the staff panel can show the new question')
})

test('HK-02 UI: mobile-first CSS — 44px tap targets, phone default, desktop upgrade', () => {
  const css = src('pages/hub/hub-registers.css')
  assert.match(css, /\.hk02-pill \{[^}]*min-height: 44px/,  'status pills ≥ 44px')
  assert.match(css, /\.hk02-btn \{[^}]*min-height: 52px/,  'submit button ≥ 44px')
  assert.match(css, /\.hk02-row input\[type="date"\][^}]*min-height: 44px/, 'date input ≥ 44px')
  assert.match(css, /\.hk02-list \{[^}]*grid-template-columns: 1fr; display: grid|\.hk02-list \{ display: grid; gap: [^;]+; margin:/, 'single-column by default')
  assert.match(css, /@media \(min-width: 720px\)/,  'desktop upgrade at >=720px')
  assert.match(css, /@media \(min-width: 1024px\)/, 'wider desktop upgrade at >=1024px')
})

test('HK-02 UI: FINAL_OPTIONS from the lib are the status pills', () => {
  // Exact owner-approved list (unchanged since 2026-11-22)
  const lib = src('lib/attSheet.ts')
  for (const k of ['present', 'late', 'half_day', 'absent', 'leave', 'holiday', 'weekly_off']) {
    assert.match(lib, new RegExp(`key:\\s*'${k}'`), `FINAL_OPTIONS lists ${k}`)
  }
  const page = src('pages/hub/HK02Attendance.tsx')
  assert.match(page, /FINAL_OPTIONS\.map\(o =>/, 'page renders a pill per FINAL_OPTIONS entry')
})

test('HK-02 does not touch the HK-01 archive: /app/registers permissions and the archive page are unchanged by this PR', () => {
  assert.ok(PAGE_PERMISSION_PATHS.includes('/app/registers'), 'HK-01 archive still listed')
  const archive = src('pages/registers/RegisterArchive.tsx')
  assert.match(archive, /<RegisterDashboard hub=\{hub\} books=\{books\} \/>/, 'HK-01 Dashboard still mounted')
})

test('HK-02 deep-link appears on the HubRegisters attendance card', () => {
  const page = src('pages/hub/HubRegisters.tsx')
  assert.match(page, /'\/app\/hub-registers\/attendance'/, 'link present')
  assert.match(page, /খাতা লিখুন \(মোবাইল-ফ্রেন্ডলি\)/, 'Bangla label present')
})

test('HK-02 completion: return, correct after reopening, confirm own line — all on existing database functions', () => {
  const page = src('pages/hub/HK02Attendance.tsx')
  const lib = src('lib/attSheet.ts')
  // return a staff member's own attendance, with a reason
  assert.match(page, /att\.returnMark\(p\.mark\.id, p\.mark\.marked_at, reason\.trim\(\)\)/)
  assert.match(lib, /rpc<void>\('wf_review_return_mark'/)
  assert.match(page, /mayReturn = editable && !!mark && mark\.status === 'waiting' && !person\.record_status/, 'only an attendance that is not on the register yet can be sent back')
  // the zonal manager reopens a submitted day and confirms the manager's own line
  assert.match(page, /att\.unlock\(data\.sheet!\.id, why\.trim\(\)\)/)
  assert.match(page, /data\.can\.unlock/)
  assert.match(page, /att\.confirmSelf\(p\.line_id\)/)
  assert.match(lib, /rpc<unknown>\('att_sheet_confirm_self'/)
  // the manager cannot reopen: the unlock box shows only when the database says so, otherwise it points to the zonal manager
  assert.match(page, /জোনাল ম্যানেজারকে বলুন খুলে দিতে/)
})

test('HK-02 completion: daily, monthly and older days; no leave application system', () => {
  const page = src('pages/hub/HK02Attendance.tsx')
  assert.match(page, /att\.month\(hub, month\)/, 'monthly view reads att_month_sheet')
  assert.match(page, /tabs=\{\[\{ key: 'day'.*key: 'month'.*key: 'old'/s, 'three parts')
  assert.match(page, /BOOK_LINK\(hub\)/, 'older days lead to the HK-01 archive')
  // no new leave application: nothing here calls the leave functions or writes an application
  assert.doesNotMatch(page, /wf_absence_apply|att\.apply|absence_apply|wf_absence_/)
  assert.doesNotMatch(page, /supabase\.from\(/)
})

test('HK-02 backend: one migration, no new table or column, and the guard on the outside-company date', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/20261129180000_hk02_attendance_register.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '')
  assert.doesNotMatch(sql, /\bcreate\s+table\b|\balter\s+table\b|\bdrop\s+table\b|\badd\s+column\b/i, 'no table or column is created or changed')
  assert.match(sql, /absence_app_date > private\.wf_today\(\)/, 'the date cannot be after today')
  assert.match(sql, /e\.status = 'active'/, 'assigned = the hub\'s active staff (plus duty rows)')
  assert.match(sql, /m\.status = 'rejected'/, 'the dashboard counts returned attendance')
  assert.doesNotMatch(sql, /hk_register_(overview|months|days|day)\b/, 'the HK-01 archive functions are not redefined')
})

test('HK-02 Steadfast backend: one additive column, one reason, nothing else new', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/20261129190000_hk02_steadfast_questions.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '')
  assert.match(sql, /add column if not exists late_informed boolean/)
  assert.doesNotMatch(sql, /\bcreate\s+table\b|\bdrop\s+table\b/i, 'no table')
  assert.match(sql, /'no_application'/)
  assert.match(sql, /ln\.late_informed is not true/, 'told beforehand: the person is not asked')
  assert.match(sql, /and l\.online_marked is null\s+and \(l\.online_marked/, 'the server no longer overwrites the manager\'s answer')
})
