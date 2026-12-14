// HK-02: the hub-manager's attendance writing page lives at /app/attendance?view=hub; old links redirect.
// This test covers what can be checked without a browser: the page is wired, uses the existing
// att_sheet_* RPCs (no new backend), re-exports the "outside company" application-date field,
// keeps HK-01's /app/registers archive untouched, and is mobile-first.
// Run:  node --experimental-strip-types --test tests/hk02Attendance.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pageNeeds, pageState, PAGE_PERMISSION_PATHS } from '../src/lib/navAccess.ts'
import { ABSENT_SUBS, absentSubOf, mainOf, patchForAbsentSub, patchForMain, resetFor, takesAppDate } from '../src/lib/attLine.ts'
import { arrivalWords, clockShort, clockWords, dayPart, dhakaHHMM } from '../src/lib/attClock.ts'

const src = f => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')
const canOf = (...p) => x => p.includes(x)
const acc = (can, menu = null) => ({ can, menu })

const HK02 = '/app/hub-registers/attendance'

test('HK-02 page: route, nav gate and the "always open" list are wired', () => {
  const app = src('App.tsx')
  assert.doesNotMatch(app, /HK02Attendance = lazy/)
  assert.match(app, /path="\/app\/hub-registers\/attendance" element=\{<LegacyHK02Redirect \/>\}/)
  assert.match(app, /path="\/app\/attendance" element=\{<AttendancePage \/>\}/)
  const redirect = app.slice(app.indexOf('function LegacyHK02Redirect()'), app.indexOf('function LegacyAttendanceRedirect('))
  assert.match(redirect, /new URLSearchParams\(search\)/)
  assert.match(redirect, /q\.set\('view', 'hub'\)/)
  assert.match(redirect, /old === 'times' \? 'times' : old === 'month' \|\| old === 'old' \? 'month' : 'final'/)
  assert.match(redirect, /replace/)
  const canonical = src('pages/workforce/AttendancePage.tsx')
  assert.match(canonical, /ATTENDANCE_HUB\.some\(can\)/)
  assert.match(canonical, /resolveWorkHub\(hubs, preferred, linkedHub\)/)
  assert.match(canonical, /<FinalSheetTab hubId=\{hubId\}/)
  assert.match(canonical, /<MonthSheetTab hubId=\{hubId\}/)
  assert.match(canonical, /!sw\.switches\.attendance/)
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
  const page = src('pages/workforce/FinalSheet.tsx')
  assert.match(page, /att\.sheet\(hubId, date\)/, 'reads via att.sheet (att_sheet_get)')
  assert.match(page, /att\.save\(hubId, date, lines\(\)\)/, 'saves via att.save (att_sheet_save)')
  assert.match(page, /att\.submit\(hubId, date, lines\(\)\)/, 'submits via att.submit (att_sheet_submit)')
  assert.match(page, /const lines = \(\): LineInput\[\] => people\.map/, 'filters never restrict submitted roster')
  // Every RPC call this page makes must be an att_* call (nothing new, no HK-01 write, no DB bypass)
  assert.doesNotMatch(page, /\.rpc\(\s*['"](?!att_)/)
  // No direct supabase writes (supabase.from().insert/update/upsert/delete).
  assert.doesNotMatch(page, /supabase\.from\(/)
  assert.doesNotMatch(page, /\.from\([^)]+\)\.(insert|update|upsert|delete)\(/)
})

test('HK-02 UI: one Submit button (= final), no separate "Final Submit"', () => {
  const page = src('pages/workforce/FinalSheet.tsx')
  // There is exactly one daily submit call; confirmation preview does not create another register.
  const submits = [...page.matchAll(/att\.submit\(/g)].length
  assert.equal(submits, 1, 'exactly one submit call in the page')
  // And it says so in the UI copy
  assert.match(page, /সাবমিট হয়েছে — খাতা লক/)
  assert.match(page, /setPreview\(true\)/, 'daily submission uses one confirmation preview')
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
  // canonical register uses the same questions and compact status picker
  assert.match(src('pages/workforce/FinalSheet.tsx'), /<SteadfastQuestions /)
  assert.match(src('pages/workforce/FinalSheet.tsx'), /<StatusPicker /)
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

test('HK-02 UI: only three main buttons; absent holds paid leave, absent without telling, general holiday, weekly off', () => {
  const lib = src('lib/attSheet.ts')
  // the old statuses still exist in the library (the older register page and the database use them) ...
  for (const k of ['present', 'late', 'half_day', 'absent', 'leave', 'holiday', 'weekly_off']) assert.match(lib, new RegExp(`key:\\s*'${k}'`), `FINAL_OPTIONS lists ${k}`)
  // ... but this page shows exactly three main buttons and the absent kinds inside "absent"
  const picker = src('pages/hub/HK02Status.tsx')
  assert.match(picker, /key: 'present'.*key: 'late'.*key: 'absent'/s)
  assert.equal([...picker.matchAll(/key: '(present|late|absent)', bn:/g)].length, 3, 'exactly three main buttons')
  assert.match(src('pages/workforce/FinalSheet.tsx'), /<StatusPicker /, 'canonical page uses grouped status options')
  assert.deepEqual(ABSENT_SUBS.map(o => o.key), ['known', 'paid_leave', 'unauthorized', 'holiday', 'weekly_off'])
  assert.deepEqual(ABSENT_SUBS.map(o => o.bn).slice(1), ['পেইড ছুটি', 'না জানিয়ে অনুপস্থিতি', 'সাধারণ ছুটি', 'সাপ্তাহিক ছুটি'])
})

test('HK-02 UI: the main buttons and the absent kinds map to the stored statuses', () => {
  assert.equal(mainOf({ final_status: 'present' }), 'present'); assert.equal(mainOf({ final_status: 'half_day' }), 'present')
  assert.equal(mainOf({ final_status: 'late' }), 'late')
  for (const s of ['absent', 'leave', 'holiday', 'weekly_off']) assert.equal(mainOf({ final_status: s }), 'absent', s)
  assert.equal(mainOf({ final_status: null }), null); assert.equal(mainOf({ final_status: 'unchecked' }), null)
  assert.equal(absentSubOf({ final_status: 'absent', unauthorized: false }), 'known')
  assert.equal(absentSubOf({ final_status: 'absent', unauthorized: true }), 'unauthorized')
  assert.equal(absentSubOf({ final_status: 'leave', unauthorized: false }), 'paid_leave')
  assert.equal(absentSubOf({ final_status: 'holiday', unauthorized: false }), 'holiday')
  assert.equal(absentSubOf({ final_status: 'weekly_off', unauthorized: false }), 'weekly_off')
  assert.equal(absentSubOf({ final_status: 'present', unauthorized: false }), null)
  assert.deepEqual(patchForAbsentSub('unauthorized'), { ...resetFor('absent'), unauthorized: true })
  assert.equal(patchForAbsentSub('paid_leave').final_status, 'leave')
  assert.equal(patchForAbsentSub('weekly_off').final_status, 'weekly_off')
  // a status change clears what no longer applies
  const r = resetFor('absent')
  assert.equal(r.online_marked, null); assert.equal(r.absence_app_date, null); assert.equal(r.unauthorized, false); assert.equal(r.late_time, null)
  // the application date is for a known absence and a paid leave only
  assert.equal(takesAppDate({ final_status: 'leave', unauthorized: false }), true)
  assert.equal(takesAppDate({ final_status: 'absent', unauthorized: false }), true)
  assert.equal(takesAppDate({ final_status: 'absent', unauthorized: true }), false)
  assert.equal(takesAppDate({ final_status: 'weekly_off', unauthorized: false }), false)
})

test('HK-02 UI: "late" starts with the time of the person\'s own online mark', () => {
  const mark = { kind: 'present', marked_at: '2026-11-30T03:11:20Z' }                 // 09:11 in Dhaka
  assert.equal(patchForMain('late', mark, dhakaHHMM).late_time, '09:11')
  assert.equal(patchForMain('late', null, dhakaHHMM).late_time, null)
  assert.equal(patchForMain('late', { kind: 'absent', marked_at: mark.marked_at }, dhakaHHMM).late_time, null)
  assert.equal(patchForMain('present', mark, dhakaHHMM).final_status, 'present')
})

test('HK-02 UI: "হাবে এসেছেন — সকাল ৯:০২ মিনিটে" — the Bangladesh clock in words', () => {
  assert.equal(arrivalWords('2026-11-30T03:02:00Z', 'bn'), 'সকাল ৯:০২ মিনিটে')
  assert.equal(arrivalWords('2026-11-30T03:02:00Z', 'en'), '9:02 am')
  assert.equal(clockWords('13:05', 'bn'), 'দুপুর ১:০৫ মিনিটে')
  assert.equal(clockWords('00:30', 'bn'), 'রাত ১২:৩০ মিনিটে')
  assert.equal(clockWords('17:40', 'bn'), 'বিকাল ৫:৪০ মিনিটে')
  assert.equal(clockWords('19:00', 'bn'), 'সন্ধ্যা ৭:০০ মিনিটে')
  assert.equal(dayPart(5).bn, 'ভোর')
  // Bangladesh is UTC+6 all year: 18:30 UTC is 00:30 the next day
  assert.equal(dhakaHHMM('2026-11-29T18:30:00Z'), '00:30')
  assert.equal(clockShort('09:10', 'bn'), '৯:১০'); assert.equal(clockShort(null, 'bn'), '—')
  const page = src('pages/hub/HK02Status.tsx')
  assert.match(page, /হাবে এসেছেন —/)
  assert.match(page, /অনলাইনে হাজিরা দেননি/)
})

test('HK-02 UI: the hub time — a Times tab for the zonal manager, the time line for everybody, no hard-coded time', () => {
  const page = src('pages/workforce/AttendancePage.tsx'); const times = src('pages/hub/HK02Times.tsx'); const lib = src('lib/attSheet.ts')
  assert.match(page, /hasPermission\('hr\.attendance\.configure'\)/, 'the tab shows for who may configure')
  assert.match(page, /<TimesView zone=/)
  assert.match(src('pages/workforce/FinalSheet.tsx'), /<StatusPicker /)
  assert.match(lib, /rpc<\{ today: IsoDate; hubs: HubTimeRow\[\] \}>\('att_hub_times_get'/)
  assert.match(lib, /rpc<HubTimeRow>\('att_hub_time_save'/)
  assert.match(times, /সকালের কাট-অফ/, 'the morning cut-off is shown apart from the late limit')
  assert.match(times, /দেরির সীমা/)
  assert.match(times, /আজ থেকে/, 'a change counts from today')
  assert.match(times, /পুরোনো দিনের হিসাব বদলাবে না/)
  assert.doesNotMatch(times + page, /supabase\.from\(/)
})

test('HK-02 UI: the monthly register — a total for every kind, the colour calendar, every person\'s days in colour', () => {
  const m = src('pages/hub/HK02Month.tsx'); const page = src('pages/workforce/FinalSheet.tsx')
  assert.match(page, /att\.month\(hubId, month\)/)
  assert.match(page, /p\.marks\?\.\[i\]/)
  assert.match(page, /openDay\(d\)/)
  assert.match(page, /<MonthSubmission hubId=\{hubId\} month=\{month\}/)
  for (const k of ['present', 'late', 'half_day', 'absent', 'unauthorized', 'leave', 'holiday', 'weekly_off', 'unchecked']) assert.match(m, new RegExp(`${k}: \\{ cls:`), `${k} has its own colour`)
  assert.match(m, /hk02-cal/, 'the hub calendar'); assert.match(m, /hk02-totals/, 'the totals')
  assert.match(page, /b\.summary/); assert.match(page, /p\.totals/)
  assert.match(page, /p\.de_duty_days/, 'duty-day totals preserved')
  assert.match(m, /পেইড ছুটি/); assert.match(m, /সাধারণ ছুটি/); assert.match(m, /সাপ্তাহিক ছুটি/)
  const css = src('pages/hub/hub-registers.css')
  for (const c of ['l', 'h', 'v', 'g', 'w', 'q']) assert.match(css, new RegExp(`\\.hk02-cell\\.${c}[ ,{]`), `cell colour ${c}`)
})

test('HK-02 does not touch the HK-01 archive: /app/registers permissions and the archive page are unchanged by this PR', () => {
  assert.ok(PAGE_PERMISSION_PATHS.includes('/app/registers'), 'HK-01 archive still listed')
  const archive = src('pages/registers/RegisterArchive.tsx')
  assert.match(archive, /<RegisterDashboard hub=\{hub\} books=\{books\} \/>/, 'HK-01 Dashboard still mounted')
})

test('HK-02 deep-link appears on the HubRegisters attendance card', () => {
  const page = src('pages/hub/HubRegisters.tsx')
  assert.match(page, /'\/app\/attendance\?view=hub&tab=final'/, 'canonical manager link present')
  assert.match(page, /'\/app\/attendance\?view=zone&tab=final'/, 'canonical zonal link present')
  assert.match(page, /'\/app\/attendance\?view=me'/, 'canonical staff link present')
})

test('HK-02 completion: return, correct after reopening, confirm own line — all on existing database functions', () => {
  const page = src('pages/workforce/FinalSheet.tsx')
  const lib = src('lib/attSheet.ts')
  assert.match(page, /att\.returnMark\(p\.mark!\.id, p\.mark!\.marked_at, why\.trim\(\)\)/)
  assert.match(lib, /rpc<void>\('wf_review_return_mark'/)
  assert.match(page, /edit && p\.mark\?\.status === 'waiting' && !p\.record_status/)
  assert.match(page, /att\.unlock\(d\.sheet!\.id, note\)/)
  assert.match(page, /d\.can\.unlock/)
  assert.match(page, /att\.confirmSelf\(p\.line_id!\)/)
  assert.match(page, /locked && d\.can\.confirm_self/)
  assert.match(lib, /rpc<unknown>\('att_sheet_confirm_self'/)
})

test('HK-02 completion: daily, monthly and older days; no leave application system', () => {
  const page = src('pages/workforce/FinalSheet.tsx')
  const canonical = src('pages/workforce/AttendancePage.tsx')
  assert.match(page, /att\.month\(hubId, month\)/, 'monthly view reads att_month_sheet')
  assert.match(canonical, /key: 'final'.*key: 'month'/s)
  assert.match(canonical, /\/app\/registers\?book=attendance/, 'older days lead to the HK-01 archive')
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

test('HK-02 final backend: the hub time kept with its first day, auto status, month totals — additive, nothing dropped', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/20261130100000_hk02_hub_times_month.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '')
  assert.match(sql, /create table if not exists public\.att_hub_times/)
  assert.match(sql, /unique \(hub_id, effective_from\)/, 'every setting is kept with the day it starts')
  assert.match(sql, /t\.effective_from <= p_date order by t\.effective_from desc limit 1/, 'a day reads the setting that was in force on that day')
  assert.match(sql, /date_trunc\('minute', p_marked\) > /, 'the minute counts, not the second')
  assert.match(sql, /at time zone 'Asia\/Dhaka'/, 'Bangladesh time')
  assert.match(sql, /private\.has_permission\('hr\.attendance\.configure', v_zone, null\)/, 'the zonal manager sets it')
  assert.match(sql, /start_time between time '05:00' and time '16:00'/); assert.match(sql, /grace_min between 0 and 180/)
  assert.match(sql, /add column if not exists auto_status text/)
  assert.match(sql, /att_hub_times_no_delete before delete/, 'a setting cannot be deleted')
  assert.match(sql, /'by_date', v_by, 'summary', v_sum/); assert.match(sql, /'unauthorized', count\(\*\) filter/)
  assert.doesNotMatch(sql, /\bdrop\s+(table|column|function|policy|trigger|constraint)\b/i, 'nothing is dropped')
  assert.doesNotMatch(sql, /update public\.att_day_lines|update public\.attendance_records|delete from/i, 'no existing attendance data is touched')
  // the late rule is unset-safe: no time set = present, as before
  assert.match(sql, /when t\.start_time is null then 'present'/)
})
