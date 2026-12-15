// SFC attendance report (#420): one attendance page, three role panels, staff only REPORT what they did on SFC.
// Static checks that need no browser or database (the database rules are in supabase/tests/*_sfc_attendance_report.sql).
// Run:  node --experimental-strip-types --test tests/sfcAttendance.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const src = f => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')
const has = f => existsSync(new URL(`../src/${f}`, import.meta.url))

test('one attendance page: /app/attendance, old addresses only redirect', () => {
  const app = src('App.tsx')
  assert.match(app, /path="\/app\/attendance" element=\{<AttendancePage \/>\}/)
  for (const old of ['/app/hub-registers/attendance', '/app/workforce/attendance', '/app/workforce/hub', '/app/workforce/zone', '/app/hub/attendance', '/app/hr/attendance']) {
    const line = app.split('\n').find(l => l.includes(`path="${old}"`))
    assert.ok(line, `${old} still resolves`)
    assert.match(line, /Redirect|Navigate/, `${old} only redirects`)
  }
  for (const gone of ['pages/hub/HK02Attendance.tsx', 'pages/workforce/AttendanceBook.tsx', 'pages/workforce/AbsenceApply.tsx', 'pages/workforce/BookFill.tsx']) {
    assert.ok(!has(gone), `${gone} (duplicate attendance page / form) is removed`)
  }
})

test('staff / rider panel: SFC yes / no / leave, leave asks for the SFC application and its date — nothing else is written', () => {
  const page = src('pages/workforce/SfcReport.tsx')
  assert.match(page, /sfc\.report\(answer, applied, appliedOn \|\| null, note\)/)
  for (const a of ["choose('yes')", "choose('no')", "choose('leave')"]) assert.ok(page.includes(a), a)
  assert.match(page, /answer === 'leave' && <fieldset/, 'the application question only for leave')
  assert.match(page, /applied === true && <Field label=\{L\('SFC-তে আবেদনের তারিখ'/, 'the date only when applied')
  assert.doesNotMatch(page, /wf\.(submit|apply|fill)\(|selfAtt\.mark\(|wf_absence_apply|att_self_mark/, 'no second attendance, no XZM leave application')
  const lib = src('lib/sfcReport.ts')
  assert.match(lib, /rpc<[^>]+>\('att_sfc_report'/)
  assert.match(lib, /p_leave_applied: answer === 'leave' \? leaveApplied : null/)
  assert.match(lib, /p_leave_applied_on: answer === 'leave' && leaveApplied \? leaveAppliedOn : null/)
  const panel = src('pages/staff/StaffPanel.tsx')
  assert.doesNotMatch(panel, /selfAtt\.mark\(/, 'the staff panel has no one-tap attendance any more')
  assert.match(panel, /\/app\/attendance\?view=me/)
  assert.doesNotMatch(src('pages/staff/RiderToday.tsx'), /give=today/)
  assert.match(src('pages/workforce/AttendancePage.tsx'), /view === 'me' && <div className="wf"><SfcReport \/>/)
})

test('hub manager: verifies actual presence on the final register beside the staff SFC report; SFC is never inferred from presence', () => {
  const sheet = src('lib/attSheet.ts')
  assert.match(sheet, /export const onlineAnswer = \(_p: SheetPerson, v: LineValue\): boolean \| null => v\.online_marked \?\? null/)
  assert.doesNotMatch(sheet, /p\.mark\?\.kind === 'present' \? true/)
  const fs = src('pages/workforce/FinalSheet.tsx')
  assert.match(fs, /sfc\.hubDay\(hubId, date\)/)
  assert.match(fs, /sfcRow=\{sfcBy\.get\(p\.employee_id\) \?\? null\}/)
  assert.match(fs, /att\.submit\(hubId, date, lines\(\)\)/, 'verification still goes through the existing register submit')
  const page = src('pages/workforce/AttendancePage.tsx')
  assert.match(page, /tab === 'sfc' && <SfcSummaryTab hub=\{hubId\} \/>/)
  assert.match(page, /apps: !!can\?\.attendance && \(ov\?\.pending\.applications \?\? 0\) > 0/, 'old XZM applications tab only while some still wait')
})

test('zonal manager: hub-wise daily / monthly SFC report and exception lists', () => {
  const page = src('pages/workforce/AttendancePage.tsx')
  assert.match(page, /tab === 'sfc' && <SfcSummaryTab zone=\{zone \|\| null\}/)
  const sum = src('pages/workforce/SfcSummary.tsx')
  assert.match(sum, /sfc\.summary\(\{ zone, hub, from, to \}\)/)
  assert.match(sum, /mode === 'day'/)
  assert.match(sum, /type="month"/)
  const lib = src('lib/sfcReport.ts')
  for (const k of ['late_uninformed', 'unauthorized', 'sfc_no', 'leave_no_application', 'mismatch']) assert.match(lib, new RegExp(`${k}: \\{ bn:`), k)
})

test('the migration keeps old data: only nullable columns are added, nothing dropped or updated', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/20261214120000_sfc_attendance_report.sql', import.meta.url), 'utf8')
  assert.doesNotMatch(sql, /\bdrop\s+(table|column)\b/i)
  assert.doesNotMatch(sql, /^\s*(update|delete\s+from)\s+public\./im)
  assert.match(sql, /add column if not exists sfc_report text/)
  assert.match(sql, /grant execute on function public\.att_sfc_report\(text, boolean, date, text, date\) to authenticated/)
  assert.match(sql, /revoke all on function public\.att_sfc_report\(text, boolean, date, text, date\) from public, anon/)
})
