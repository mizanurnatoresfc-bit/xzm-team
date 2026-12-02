// HK-01: the five main registers — book list, address parsing, year grouping, state words and who sees which sidebar row. Run:  npm run test:registers
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { BOOKS, BOOK_KINDS, DAY_STATES, REGISTER_ANY, REGISTER_PAGE, STATE_META, bookOf, bookPath, bookStatus, groupByYear, parseArchiveAt } from '../src/lib/registerBooks.ts'
import { linkAllowed, pageNeeds, pageState, PAGE_PERMISSION_PATHS } from '../src/lib/navAccess.ts'

const src = f => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')
const canOf = (...p) => x => p.includes(x)
const acc = (can, menu = null) => ({ can, menu })

test('exactly five main registers, each with a name, a source, a rule and a permission', () => {
  assert.deepEqual([...BOOK_KINDS].sort(), ['attendance', 'delivery_cash', 'hub_expense', 'pending_return', 'pickup_return'])
  assert.equal(new Set(BOOKS.map(b => b.bn)).size, 5)
  for (const b of BOOKS) {
    assert.ok(b.bn && b.en && b.source.bn && b.finalIs.bn && b.perms.length > 0, b.kind)
    assert.ok(!/সম্পূর্ণ/.test(b.finalIs.bn), `${b.kind}: "final" is never worded as "সম্পূর্ণ"`)
  }
})

test('the Bangla names are the owner’s five names', () => {
  assert.deepEqual(BOOKS.map(b => b.bn), ['ডেলিভারি ও টাকা খাতা', 'পিকআপ ও মার্চেন্ট ফেরত খাতা', 'পেন্ডিং ও রিটার্ন খাতা', 'হাজিরা খাতা', 'হাবের খরচের খাতা'])
})

test('the book kinds match the database register kinds (wf_register_duty / hk_register_*)', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/20261129100000_hk01_register_archive.sql', import.meta.url), 'utf8')
  for (const k of BOOK_KINDS) assert.ok(sql.includes(`'${k}'`), `${k} is named in the migration`)
  // the permissions the page asks for are the ones the database checks
  const perm = { attendance: 'hr.attendance.view', pickup_return: 'ops.staff_daily.view', pending_return: 'ops.staff_daily.view', delivery_cash: 'da.sheet.view', hub_expense: 'da.sheet.view' }
  for (const b of BOOKS) { assert.deepEqual([...b.perms], [perm[b.kind]], b.kind); assert.ok(sql.includes(`'${perm[b.kind]}'`), `${b.kind}: migration checks ${perm[b.kind]}`) }
})

test('addresses round-trip and bad ones fall back instead of breaking', () => {
  assert.equal(bookPath(null), '/app/registers')
  assert.equal(bookPath('attendance', { hub: 'h1', month: '2026-11', date: '2026-11-28' }), '/app/registers?book=attendance&hub=h1&m=2026-11&d=2026-11-28')
  const at = parseArchiveAt(bookPath('hub_expense', { hub: 'h1', year: '2026' }).split('?')[1])
  assert.deepEqual(at, { kind: 'hub_expense', hub: 'h1', year: '2026', month: '', date: '' })
  assert.deepEqual(parseArchiveAt('book=attendance&d=2026-11-28'), { kind: 'attendance', hub: '', year: '2026', month: '2026-11', date: '2026-11-28' }, 'a date brings its month and year')
  assert.equal(parseArchiveAt('book=nonsense&y=2026').kind, null, 'an unknown book is no book')
  assert.deepEqual(parseArchiveAt('book=attendance&y=20x6&m=2026-13&d=2026-02-30x'), { kind: 'attendance', hub: '', year: '', month: '', date: '' }, 'malformed parts are dropped')
  assert.equal(parseArchiveAt('book=attendance&m=2026-11&d=2026-10-05').date, '', 'a date outside the month in the address is ignored')
  assert.deepEqual(parseArchiveAt('y=2026&m=2026-11'), { kind: null, hub: '', year: '', month: '', date: '' }, 'no book, no archive position')
})

test('months group into years, newest first', () => {
  const row = (month, days) => ({ month, days, final_days: 0, approved_days: 0, review_days: 0, draft_days: 0 })
  const g = groupByYear([row('2025-12-01', 3), row('2026-11-01', 5), row('2026-02-01', 2), row('2026-10-01', 1)])
  assert.deepEqual(g.map(y => y.year), ['2026', '2025'])
  assert.deepEqual(g[0].months.map(m => m.month), ['2026-11-01', '2026-10-01', '2026-02-01'])
  assert.equal(g[0].days, 8)
  assert.deepEqual(groupByYear([]), [])
})

test('day states: four, none of them called "complete", every one with words and a hint', () => {
  assert.deepEqual([...DAY_STATES], ['final', 'approved', 'review', 'draft'])
  for (const s of DAY_STATES) {
    const m = STATE_META[s]
    assert.ok(m.bn && m.en && m.hint.bn && m.hint.en)
    assert.ok(!/সম্পূর্ণ|complete/i.test(`${m.bn} ${m.en}`) || /অসম্পূর্ণ|incomplete/i.test(`${m.bn} ${m.en}`), `${s}: label does not claim completeness`)
  }
  assert.equal(STATE_META.draft.bn, 'অসম্পূর্ণ')
})

test('a book is live only when it may be read AND holds data', () => {
  assert.equal(bookStatus(undefined), 'no_access')
  assert.equal(bookStatus({ can_view: false, live: false }), 'no_access')
  assert.equal(bookStatus({ can_view: true, live: false }), 'empty', 'readable but empty is NOT live')
  assert.equal(bookStatus({ can_view: true, live: true }), 'live')
  assert.equal(bookOf('attendance')?.bn, 'হাজিরা খাতা')
  assert.equal(bookOf('x'), undefined)
})

// The people: staff has none of the book permissions, the others hold what a real role of that kind holds.
const ROLES = {
  staff: canOf('hr.attendance.self', 'da.sheet.create'),
  hubManager: canOf('hr.attendance.view', 'ops.staff_daily.view', 'da.sheet.view', 'hr.employee.view'),
  accountant: canOf('da.sheet.view'),
  pickupManager: canOf('hr.attendance.view', 'ops.staff_daily.view'),
  zonal: canOf('zonal.dashboard.view', 'hr.attendance.view', 'ops.staff_daily.view', 'da.sheet.view'),
}
const rowsFor = (can, menu = null) => BOOKS.filter(b => linkAllowed(bookPath(b.kind), acc(can, menu), b.perms)).map(b => b.kind)

test('sidebar rows: who sees which of the five', () => {
  assert.deepEqual(rowsFor(ROLES.staff), [], 'staff sees none of the main registers')
  assert.deepEqual(rowsFor(ROLES.hubManager), [...BOOK_KINDS])
  assert.deepEqual(rowsFor(ROLES.zonal), [...BOOK_KINDS])
  assert.deepEqual(rowsFor(ROLES.accountant), ['delivery_cash', 'hub_expense'])
  assert.deepEqual(rowsFor(ROLES.pickupManager), ['pickup_return', 'pending_return', 'attendance'])
})

test('every row shown opens; a role with a page list gets the archive only when it ticks the page; no book permission: "no permission"', () => {
  for (const [name, can] of Object.entries(ROLES)) {
    const menu = ['/app/staff/list', '/app/registers']
    const shown = rowsFor(can, menu)
    for (const k of shown) assert.equal(pageState(bookPath(k), acc(can, menu)), 'open', `${name}: ${k}`)
  }
  assert.deepEqual(rowsFor(ROLES.hubManager, ['/app/staff/list']), [], 'a page list that does not name the archive hides every row')
  assert.equal(pageState(bookPath('attendance'), acc(ROLES.hubManager, ['/app/staff/list'])), 'not-listed', 'and the page does not open by its address either')
  assert.deepEqual(rowsFor(ROLES.hubManager, ['/app/registers']), [...BOOK_KINDS], 'ticking the one page gives all five (each still needs its permission)')
  assert.equal(pageState(REGISTER_PAGE, acc(ROLES.staff)), 'no-permission')
  assert.equal(pageState(REGISTER_PAGE, acc(ROLES.accountant)), 'open')
  assert.equal(linkAllowed(bookPath('attendance'), { ...acc(ROLES.hubManager), menuUnavailable: true }, ['hr.attendance.view']), false, 'page list unavailable: nothing is linked')
})

test('the page is in the permission table, and the route and sidebar are wired', () => {
  assert.deepEqual([...pageNeeds(REGISTER_PAGE)].sort(), [...REGISTER_ANY].sort())
  assert.ok(PAGE_PERMISSION_PATHS.includes(REGISTER_PAGE))
  assert.match(src('App.tsx'), /path="\/app\/registers" element=\{<RegisterArchive \/>\}/)
  const shell = src('components/AppShell.tsx')
  assert.match(shell, /BOOKS\.map\(b => \(\{ to: bookPath\(b\.kind\)/, 'the sidebar rows come from the one book list')
  assert.match(shell, /bn: 'খাতা লেখা'/, 'the writing page keeps its own, different row')
  assert.match(shell, /to: REGISTER_PAGE, icon: 'table', bn: 'মূল খাতা \(আর্কাইভ\)'/, 'the archive is a pickable page of a role page list')
})

test('read only: the archive page and its calls never write', () => {
  const page = src('pages/registers/RegisterArchive.tsx') + src('pages/registers/RegisterDashboard.tsx') + src('lib/registers.ts')
  assert.doesNotMatch(page, /\.(insert|update|upsert|delete)\(/)
  assert.doesNotMatch(page, /rpc\(\s*['"](?!hk_register_)/)
  const sql = readFileSync(new URL('../../supabase/migrations/20261129100000_hk01_register_archive.sql', import.meta.url), 'utf8')
  assert.doesNotMatch(sql.replace(/--.*$/gm, ''), /\b(insert\s+into|update\s+public\.|delete\s+from|create\s+table|alter\s+table|drop\s+)/i, 'the migration writes and changes no table')
  const dash = readFileSync(new URL('../../supabase/migrations/20261129120000_hk01_register_dashboard.sql', import.meta.url), 'utf8')
  assert.doesNotMatch(dash.replace(/--.*$/gm, ''), /\b(insert\s+into|update\s+public\.|delete\s+from|create\s+table|alter\s+table|drop\s+table|drop\s+function\s+public\.)/i, 'the dashboard migration writes and changes no table')
})

test('HK-01 Dashboard: migration adds the public RPC with six KPIs and permission guard', () => {
  const dash = readFileSync(new URL('../../supabase/migrations/20261129120000_hk01_register_dashboard.sql', import.meta.url), 'utf8')
  assert.match(dash, /create or replace function public\.hk_register_dashboard\(p_hub uuid, p_date date, p_kind text default null\)/i)
  for (const kpi of ['total_assigned','submitted','pending','manager_wrote','approved','returned']) {
    assert.ok(dash.includes(`'${kpi}'`), `KPI ${kpi} is named in the migration`)
  }
  assert.match(dash, /stable security definer/i, 'the function is STABLE SECURITY DEFINER (read-only by contract)')
  assert.match(dash, /private\.hk_can\(/, 'per-book permission guard is reused')
  for (const k of ['delivery_cash','pickup_return','pending_return','attendance','hub_expense']) {
    assert.ok(dash.includes(`'${k}'`), `book ${k} is handled`)
  }
  assert.match(dash, /grant execute on function public\.hk_register_dashboard\(uuid, date, text\) to authenticated/i)
  assert.match(dash, /revoke all on function public\.hk_register_dashboard\(uuid, date, text\) from public, anon/i)
})

test('HK-01 Dashboard: UI uses the hk.dashboard call, renders six KPIs per book, mobile first', () => {
  const ui = src('pages/registers/RegisterDashboard.tsx')
  assert.match(ui, /hk\.dashboard\(hub, date\)/, 'the page calls hk.dashboard')
  assert.match(ui, /aria-expanded=\{isOpen\}/, 'each KPI button exposes aria-expanded for click-to-see-names')
  for (const label of ['মোট দায়িত্বপ্রাপ্ত','জমা দিয়েছে','জমা বাকি','ম্যানেজার লিখেছেন','অনুমোদন করেছেন','সংশোধনে ফেরত']) {
    assert.ok(ui.includes(label), `Bangla KPI label present: ${label}`)
  }
  const css = src('pages/registers/registers.css')
  assert.match(css, /\.hk-kpi-btn \{[^}]*min-height: 56px/, 'KPI tap target ≥ 44px (56px specified)')
  assert.match(css, /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/, 'mobile default is a 2-column grid')
  assert.match(css, /@media \(min-width: 900px\)/, 'desktop upgrade at >=900px')
})

test('HK-01 Dashboard: the archive Landing mounts the dashboard above the book grid', () => {
  const page = src('pages/registers/RegisterArchive.tsx')
  assert.match(page, /<RegisterDashboard hub=\{hub\} books=\{books\} \/>/, 'Landing renders the dashboard')
  assert.match(page, /import \{ RegisterDashboard \}/)
})
