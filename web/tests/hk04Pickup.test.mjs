// HK-04: পিকআপ ও মার্চেন্ট রিটার্ন খাতা — /app/hub-registers/pickup-return.
// What can be checked without a browser: the pure rules (empty is not zero, merchants against parcels, the report time, the month span),
// the wiring (route, "always open" for a rider, the card on the writing page), and the promises of the page's code
// (only hk4_* functions, no hub or zone selector inside the page, no separate Final Submit, HK-01 / HK-02 left alone).
// Run:  node --experimental-strip-types --test tests/hk04Pickup.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pageNeeds, pageState, PAGE_PERMISSION_PATHS } from '../src/lib/navAccess.ts'
import { BOOKS, REGISTER_PAGE } from '../src/lib/registerBooks.ts'
import {
  DAY_META, EMPTY_BOXES, ENTRY_META, FIELDS, FIELD_LABEL, KPIS, MAX, WHY, boxesOf, monthSpan, numbersOf, parseBox, problemOf, reportTimeProblem, sameNumbers,
} from '../src/lib/hk04Rules.ts'

const src = f => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')
const canOf = (...p) => x => p.includes(x)
const acc = (can, menu = null) => ({ can, menu })
const HK04 = '/app/hub-registers/pickup-return'
const boxes = (a, b, c, d) => ({ pickup_parcels: a, pickup_merchants: b, return_parcels: c, return_merchants: d })

test('the four boxes: pickup parcels, pickup merchants, return parcels, return merchants — in that order, in Bangla and English', () => {
  assert.deepEqual([...FIELDS], ['pickup_parcels', 'pickup_merchants', 'return_parcels', 'return_merchants'])
  assert.equal(FIELD_LABEL.pickup_parcels.bn, 'পিকআপ পার্সেল সংখ্যা')
  assert.equal(FIELD_LABEL.pickup_merchants.bn, 'পিকআপ মার্চেন্ট সংখ্যা')
  assert.equal(FIELD_LABEL.return_parcels.bn, 'রিটার্ন পার্সেল সংখ্যা')
  assert.equal(FIELD_LABEL.return_merchants.bn, 'রিটার্ন মার্চেন্ট সংখ্যা')
  for (const f of FIELDS) assert.ok(FIELD_LABEL[f].en && FIELD_LABEL[f].hint.bn && FIELD_LABEL[f].hint.en)
})

test('zero entry: an empty box is NOT zero, a written 0 is an answer', () => {
  assert.equal(parseBox(''), null)
  assert.equal(parseBox('   '), null)
  assert.equal(parseBox(undefined), null)
  assert.equal(parseBox('0'), 0)
  assert.equal(parseBox('০'), 0, 'a Bangla zero is zero')
  assert.equal(parseBox('১২'), 12, 'Bangla digits are read')
  assert.equal(parseBox('12'), 12)
  assert.equal(parseBox('1.5'), 'bad')
  assert.equal(parseBox('-1'), 'bad')
  assert.equal(parseBox('abc'), 'bad')
  assert.equal(parseBox(String(MAX)), MAX)
  assert.equal(parseBox(String(MAX + 1)), 'bad')
  assert.equal(numbersOf(boxes('0', '0', '0', '0')) !== null, true, 'four written zeros are a valid entry')
  assert.equal(numbersOf(boxes('0', '0', '0', '')), null, 'one empty box and the entry is not complete')
  assert.equal(problemOf(EMPTY_BOXES).field, 'pickup_parcels', 'the first empty box is named')
  assert.match(problemOf(boxes('1', '1', '', '0')).bn, /রিটার্ন পার্সেল সংখ্যা/, 'the message names the empty box in Bangla')
  assert.equal(problemOf(boxes('0', '0', '0', '0')), null)
})

test('merchants against parcels (the same rule as the database)', () => {
  assert.equal(problemOf(boxes('10', '4', '3', '2')), null)
  assert.equal(problemOf(boxes('3', '5', '0', '0')).field, 'pickup_merchants', 'more merchants than parcels')
  assert.equal(problemOf(boxes('5', '0', '0', '0')).field, 'pickup_merchants', 'parcels with no merchant')
  assert.equal(problemOf(boxes('0', '0', '2', '3')).field, 'return_merchants')
  assert.equal(problemOf(boxes('0', '0', '0', '1')).field, 'return_merchants', 'a merchant with no parcel')
  assert.equal(problemOf(boxes('1', '1', '1', '1')), null, 'one parcel, one merchant is fine')
})

test('boxesOf / numbersOf / sameNumbers round-trip', () => {
  const n = { pickup_parcels: 7, pickup_merchants: 2, return_parcels: 0, return_merchants: 0 }
  assert.deepEqual(boxesOf(n), boxes('7', '2', '0', '0'), 'a saved zero comes back as the text 0, not as an empty box')
  assert.deepEqual(boxesOf(null), EMPTY_BOXES)
  assert.deepEqual(numbersOf(boxesOf(n)), n)
  assert.equal(sameNumbers(n, { ...n }), true)
  assert.equal(sameNumbers(n, { ...n, return_parcels: 1 }), false)
})

test('the smart dashboard: the six numbers of the brief, in order', () => {
  assert.deepEqual(KPIS.map(k => k.key), ['total_assigned', 'self_written', 'pending', 'manager_wrote', 'approved', 'returned'])
  assert.deepEqual(KPIS.map(k => k.bn), ['মোট দায়িত্বপ্রাপ্ত', 'নিজে লিখেছে', 'জমা বাকি', 'ম্যানেজার লিখেছেন', 'অনুমোদিত', 'সংশোধনের জন্য ফেরত'])
  assert.deepEqual(Object.keys(ENTRY_META).sort(), ['approved', 'returned', 'submitted'])
  assert.deepEqual(Object.keys(DAY_META).sort(), ['approved', 'draft', 'empty', 'final', 'incomplete', 'review'])  // HK-A02: closed with somebody missing = incomplete, never final
  for (const w of ['closed', 'too_old', 'approved', 'corrected', 'manager_wrote']) assert.ok(WHY[w].bn && WHY[w].en, `a reason text for ${w}`)
})

test('the report time: 06:00 to 23:59, empty = no automatic close', () => {
  assert.equal(reportTimeProblem(''), null)
  assert.equal(reportTimeProblem('22:00'), null)
  assert.equal(reportTimeProblem('06:00'), null)
  assert.equal(reportTimeProblem('23:59'), null)
  assert.ok(reportTimeProblem('05:59'))
  assert.ok(reportTimeProblem('24:00'))
  assert.ok(reportTimeProblem('9pm'))
})

test('monthly span: first to last day, never after today', () => {
  assert.deepEqual(monthSpan('2026-11-01', '2026-11-30'), { from: '2026-11-01', to: '2026-11-30' })
  assert.deepEqual(monthSpan('2026-11-01', '2026-11-12'), { from: '2026-11-01', to: '2026-11-12' }, 'the month in progress stops at today')
  assert.deepEqual(monthSpan('2026-02-01', '2026-11-30'), { from: '2026-02-01', to: '2026-02-28' })
  assert.deepEqual(monthSpan('2028-02-01', '2028-11-30'), { from: '2028-02-01', to: '2028-02-29' }, 'a leap year')
})

test('wiring: lazy route, always open (a rider holds no permission), the writing page links to it', () => {
  const app = src('App.tsx')
  assert.match(app, /HK04Pickup = lazy\(\(\) => import\('\.\/pages\/hub\/HK04Pickup'\)/)
  assert.match(app, /path="\/app\/hub-registers\/pickup-return" element=\{<HK04Pickup \/>\}/)
  assert.equal(pageNeeds(HK04), null, 'no permission is needed to open the page (a rider has none; the database says who is assigned)')
  assert.equal(PAGE_PERMISSION_PATHS.includes(HK04), false)
  assert.equal(pageState(HK04, acc(canOf())), 'open', 'a rider with no permission opens it')
  assert.equal(pageState(HK04, acc(canOf('ops.staff_daily.view', 'ops.staff_daily.edit'))), 'open', 'a hub manager opens it')
  // and it follows a role's page list the same way as the other writing pages (always open)
  assert.equal(pageState(HK04, acc(canOf(), ['/app/staff'])), 'open', 'a role limited to a short page list still opens it')
  assert.match(src('lib/navAccess.ts'), /'\/app\/hub-registers\/pickup-return'/)
  const writing = src('pages/hub/HubRegisters.tsx')
  assert.match(writing, /\['\/app\/hub-registers\/pickup-return'/, 'the pickup book card links to the new writing page')
})

test('the page uses ONLY the hk4_* functions — no new write path outside them, no direct table access', () => {
  const lib = src('lib/hk04.ts')
  const names = [...lib.matchAll(/rpc<[^>]*(?:<[^>]*>)?[^>]*>\('([a-z0-9_]+)'/g)].map(m => m[1])
  assert.ok(names.length >= 12, 'the client wraps every function')
  assert.ok(names.every(n => n.startsWith('hk4_')), `every call is an hk4_* function: ${names.join(', ')}`)
  for (const f of ['pages/hub/HK04Pickup.tsx', 'pages/hub/HK04Rider.tsx', 'pages/hub/HK04Manager.tsx', 'pages/hub/HK04Register.tsx', 'pages/hub/HK04Zonal.tsx']) {
    const code = src(f)
    assert.doesNotMatch(code, /supabase\.from\(/, `${f}: no direct table access`)
    assert.doesNotMatch(code, /\.rpc\(/, `${f}: calls go through lib/hk04.ts`)
    assert.doesNotMatch(code, /from '\.\.\/\.\.\/lib\/(hr|dailyAccounts)'[^\n]*\b(da|accounts)\b/, `${f}: no Accounts import`)
  }
})

test('mobile first, and no hub or zone selector inside the page (the hub is the small yellow chip, set in the header)', () => {
  const page = src('pages/hub/HK04Pickup.tsx')
  assert.doesNotMatch(page, /WorkHubSelector/, 'the page does not embed the header selector')
  assert.doesNotMatch(page, /<select/, 'the page has no select at all')
  assert.doesNotMatch(page, /hubs\.map|zones\.map|useHubList\(\)\.data\?\.zones/, 'no list of hubs or zones to pick from inside the page')
  assert.match(page, /hk4-hubchip/, 'a small hub chip is the hub indicator')
  const css = src('pages/hub/hk04.css')
  assert.match(css, /\.hk4-hubchip\s*\{[^}]*background:\s*#FDE047/i, 'the chip is yellow')
  assert.match(css, /min-height:\s*44px/, '44px touch targets')
  assert.match(css, /@media \(min-width: 40rem\)/, 'phone layout first, wider layouts added with min-width')
  assert.match(css, /overflow-x:\s*auto/, 'a wide table scrolls inside its card, not the page')
})

test('the Zonal view lists hubs as cards (a list, not a selector) and the other parts have no hub/zone <select>', () => {
  const zonal = src('pages/hub/HK04Zonal.tsx')
  const selects = [...zonal.matchAll(/<select[^>]*>/g)].length
  assert.equal(selects, 2, 'only the hours of reopening and the staff member to assign — nothing about hubs or zones')
  assert.doesNotMatch(zonal, /<select[^>]*>\s*\{[^}]*hubs?\./, 'no select is filled from hubs')
  assert.match(src('pages/hub/HK04Pickup.tsx'), /onOpenHub=\{id => \{ if \(saveWorkHub\(user, id\)\)/, 'tapping a hub name sets the header hub; it does not embed a selector')
})

test('ONE button sends; approving or writing is what reaches the register — no separate Final Submit', () => {
  const rider = src('pages/hub/HK04Rider.tsx')
  assert.equal([...rider.matchAll(/hk04\.save\(/g)].length, 1, 'the rider panel has exactly one send call')
  const manager = src('pages/hub/HK04Manager.tsx')
  assert.equal([...manager.matchAll(/hk04\.save\(/g)].length, 1, 'the manager writes through one call')
  assert.equal([...manager.matchAll(/hk04\.decide\(/g)].length, 2, 'approve and send back are the two decisions')
  for (const f of ['HK04Pickup', 'HK04Rider', 'HK04Manager', 'HK04Register', 'HK04Zonal']) {
    const code = src(`pages/hub/${f}.tsx`)
    assert.doesNotMatch(code.replace(/\/\/.*$/gm, '').replace(/L\('[^']*Final Submit[^']*'\s*,\s*'[^']*'\)|L\('[^']*'\s*,\s*'[^']*Final Submit[^']*'\)/g, ''), /<button[^>]*>[^<]*Final Submit/i, `${f}: no Final Submit button`)
  }
  assert.match(manager, /আলাদা Final Submit নেই/, 'the manager is told there is no separate Final Submit')
  assert.match(rider, /name=|জমা দিন/, 'the rider button is "জমা দিন"')
})

test('HK-01 and HK-02 are left alone: the five books, the archive address and the attendance page are as before', () => {
  assert.equal(BOOKS.length, 5)
  assert.deepEqual(BOOKS.map(b => b.kind), ['delivery_cash', 'pickup_return', 'pending_return', 'attendance', 'hub_expense'])
  assert.equal(REGISTER_PAGE, '/app/registers')
  assert.deepEqual([...pageNeeds('/app/hub-registers/attendance')], ['hr.attendance.view'])
  // #420: the HK-02 writing page is merged into the one attendance page; its old address only redirects there
  assert.match(src('App.tsx'), /path="\/app\/hub-registers\/attendance" element=\{<LegacyHK02Redirect \/>\}/)
  assert.match(src('App.tsx'), /path="\/app\/attendance" element=\{<AttendancePage \/>\}/)
  for (const f of ['lib/registerBooks.ts', 'pages/workforce/AttendancePage.tsx', 'pages/workforce/FinalSheet.tsx', 'pages/registers/RegisterArchive.tsx']) {
    assert.doesNotMatch(src(f), /hk04|HK04|hk4_/, `${f} does not mention HK-04`)
  }
})
