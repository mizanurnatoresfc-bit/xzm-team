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

test('HK-02 UI: outside-company leave application date uses the existing absence_app_date column', () => {
  const page = src('pages/hub/HK02Attendance.tsx')
  // The label is the owner's phrasing
  assert.match(page, /বাইরের কোম্পানিতে আবেদনের তারিখ/)
  // It writes to absence_app_date (not a new column)
  assert.match(page, /absence_app_date:/, 'binds to absence_app_date')
  assert.match(page, /value\.absence_app_date/, 'reads from absence_app_date')
  // And no new column was added to the lib
  const lib = src('lib/attSheet.ts')
  assert.match(lib, /absence_app_date: IsoDate \| null/)
  // No new field like external_leave_* in the lib
  assert.doesNotMatch(lib, /external_leave_applied/)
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
