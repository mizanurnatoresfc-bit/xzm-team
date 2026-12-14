// Tests of the one navigation access rule (src/lib/navAccess.ts + navTabs.ts): Staff, Manager and Zonal manager.
// The sidebar, the phone tabs, the quick actions and the page routes must agree. Run:  npm run test:nav
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PAGE_PERMISSION_PATHS, hasPageAccess, linkAllowed, pageLinkAllowed, pageNeeds, pageState, panelLevel, tabActive } from '../src/lib/navAccess.ts'
import { QUICK, TABS, VIEW_TABS, tabsFor } from '../src/lib/navTabs.ts'
import { workbenchActions, staffWorkbenchActions, smartMobileSection } from '../src/lib/smartRoleWorkbench.ts'

const src = f => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')
const canOf = (...p) => x => p.includes(x)

// The people we check. Grants are those a real role of that kind holds (a few are enough to tell the three levels apart).
const ROLES = {
  staff: canOf('hr.attendance.self', 'da.sheet.create'),
  rider: canOf('ops.pickup_as_rider.create'),
  pickupEmployeeOnly: canOf('ops.pickup.view', 'hr.employee.view'),
  attendanceCreateOnly: canOf('hr.attendance.create', 'hr.employee.view'),
  hubManager: canOf('hr.employee.view', 'hr.attendance.view', 'hr.attendance.create', 'org.hub.view', 'da.sheet.view', 'da.sheet.create', 'hr.request.create',
    'ops.pickup.view', 'ops.pickup_as_hub_manager.create', 'zonal.task.create', 'hr.application.create'),
  zonalManager: canOf('zonal.dashboard.view', 'hr.attendance.view', 'hr.employee.view', 'org.hub.view', 'nodi.assistant.view', 'hr.request.approve', 'da.sheet.view',
    'da.report.view', 'zonal.hub_ops.view', 'sorting.parcel.view'),
}
const acc = (role, menu = null, extra = {}) => ({ can: ROLES[role], menu, ...extra })
const tabsOf = (role, view, menu = null) => tabsFor(view, panelLevel(ROLES[role])).filter(t => linkAllowed(t.to, acc(role, menu), t.perms))
const quickOf = (role, menu = null) => QUICK.filter(x => linkAllowed(x.to, acc(role, menu), x.perms, x.also))
const hrefs = list => list.map(x => x.to)

test('panel level: staff, manager, zonal manager', () => {
  assert.equal(panelLevel(ROLES.staff), 0)
  assert.equal(panelLevel(ROLES.rider), 0)
  assert.equal(panelLevel(ROLES.hubManager), 1)
  assert.equal(panelLevel(ROLES.zonalManager), 2)
})

test('Hub tab and attendance quick action follow the hub-part grants', () => {
  const hubTab = r => hrefs(tabsOf(r, null)).includes('/app/attendance?view=hub')
  assert.equal(hubTab('staff'), false)
  assert.equal(hubTab('rider'), false)
  assert.equal(hubTab('pickupEmployeeOnly'), false, 'pickup + employee grants alone: no tab that leads nowhere')
  assert.equal(hubTab('attendanceCreateOnly'), false, 'create alone does not open the hub part')
  assert.equal(hubTab('hubManager'), true)
  assert.equal(hubTab('zonalManager'), true)
  const att = r => hrefs(quickOf(r)).includes('/app/attendance?view=hub')
  assert.equal(att('attendanceCreateOnly'), false, 'the quick action would land on the own page, so it is not offered')
  assert.equal(att('hubManager'), true)
  assert.equal(att('staff'), false)
})

test('every link shown opens: tabs and quick actions of every role lead to a page the route lets in', () => {
  for (const role of Object.keys(ROLES)) {
    const a = acc(role)
    for (const view of [null, 'self', 'hub', 'zone']) for (const t of tabsOf(role, view)) {
      assert.equal(pageState(t.to, a), 'open', `${role}/${view}: tab ${t.to}`)
    }
    for (const x of quickOf(role)) assert.equal(pageState(x.to, a), 'open', `${role}: quick ${x.to}`)
  }
})

test('a role with a page list: a link is shown only when the list names it, and then it opens', () => {
  const menu = ['/app/staff/list', '/app/attendance', '/app/accounts/daily']
  for (const role of ['hubManager', 'zonalManager']) {
    const a = acc(role, menu)
    for (const t of tabsOf(role, 'hub', menu)) assert.equal(pageState(t.to, a), 'open', `${role}: tab ${t.to}`)
    for (const x of quickOf(role, menu)) assert.equal(pageState(x.to, a), 'open', `${role}: quick ${x.to}`)
  }
  assert.deepEqual(hrefs(tabsOf('hubManager', 'hub', ['/app/staff/list'])).filter(t => t.startsWith('/app/accounts')), [], 'accounts is not on the list')
  assert.equal(hrefs(tabsOf('hubManager', 'hub', ['/app/staff/list'])).includes('/app/staff/list'), true)
  // a list saved before attendance was one page names the old hub / zone page
  assert.equal(hrefs(tabsOf('hubManager', 'hub', ['/app/workforce/hub'])).includes('/app/attendance?view=hub'), true)
})

test('the page list could not be loaded: nothing is linked and only the password page opens', () => {
  const a = { ...acc('hubManager'), menuUnavailable: true }
  assert.equal(linkAllowed('/app', a), false)
  assert.equal(linkAllowed('/app/staff/list', a), false)
  assert.equal(pageState('/app/staff/list', a), 'menu-unavailable')
  assert.equal(pageState('/app/me', a), 'menu-unavailable')
  assert.equal(pageState('/app/password', a), 'open')
})

test('zonal-only pages: Training and Nodi AI chat', () => {
  for (const role of ['staff', 'hubManager']) assert.equal(pageState('/app/training', acc(role)), 'no-permission', role)
  assert.equal(pageState('/app/training', acc('zonalManager')), 'open')
  assert.equal(pageState('/app/nodi/chat', acc('hubManager')), 'no-permission')
  assert.equal(pageState('/app/nodi/chat', acc('zonalManager')), 'open')
})

test('direct routes follow the same table as the menus (formerly separate route wrappers)', () => {
  const z = acc('zonalManager'), s = acc('staff'), h = acc('hubManager')
  assert.equal(pageState('/app/zonal/requests', z), 'open')
  assert.equal(pageState('/app/zonal/requests', h), 'no-permission')
  assert.equal(pageState('/app/zonal/hr-records', s), 'no-permission')
  assert.equal(pageState('/app/accounts/reports', z), 'open')
  assert.equal(pageState('/app/accounts/reports', s), 'no-permission')
  assert.equal(pageState('/app/users', s), 'no-permission')
  assert.equal(pageState('/app/users/abc', s), 'no-permission', 'sub-pages need what the page needs')
  assert.equal(pageState('/app/access/role/abc', s), 'no-permission')
  assert.equal(pageState('/app/hub/pickup', acc('rider')), 'open')
  assert.equal(pageState('/app/hub/pickup', acc('staff')), 'no-permission')
  assert.equal(pageState('/app/hub/logins', h), 'no-permission')
  assert.equal(pageState('/app/zonal/assistant', s), 'open', 'a page with no entry in the table needs no grant beyond the page list')
})

test('every staff / manager / zonal view stays inside the existing modules: old addresses are redirects, not pages', () => {
  const app = src('App.tsx')
  for (const old of ['/app/workforce/hub', '/app/workforce/zone', '/app/workforce/attendance', '/app/hub/attendance', '/app/hub/late', '/app/hub/days', '/app/hr/attendance'])
    assert.match(app, new RegExp(`path="${old}" element=\\{<(Navigate|LegacyAttendanceRedirect|RedirectKeep)`), old)
  for (const old of ['/app/hub/team', '/app/hr/employees', '/app/zonal/staff', '/app/manager/staff', '/manager/staff'])
    assert.match(app, new RegExp(`path="${old}" element=\\{<RedirectKeep to="/app/staff/list"`), old)
  // no second attendance page and no second staff page
  for (const f of ['pages/workforce/WorkforceHub.tsx', 'pages/workforce/WorkforceZone.tsx', 'pages/hub/AttendanceDays.tsx', 'pages/hub/HubTeam.tsx'])
    assert.throws(() => src(f), /ENOENT/, `${f} must not come back`)
  assert.equal((app.match(/<AttendancePage \/>/g) ?? []).length, 1)
  assert.equal((app.match(/<StaffList \/>/g) ?? []).length, 1)
  // an old address a staff member's notification may hold lands on the one page and is never blocked
  for (const role of ['staff', 'hubManager', 'zonalManager']) for (const p of ['/app/attendance', '/app/workforce/hub', '/app/workforce/zone', '/app/hub/attendance'])
    assert.equal(pageState(p, acc(role)), 'open', `${role} ${p}`)
})

test('every address in the permission table is a real route (no typos)', () => {
  const routes = [...src('App.tsx').matchAll(/<Route path="([^"]+)"/g)].map(m => m[1])
  const toRe = p => new RegExp('^' + p.replace(/:[^/]+/g, '[^/]+').replace(/\*/g, '.*') + '$')
  for (const p of PAGE_PERMISSION_PATHS) {
    if (p.startsWith('/app/hub/')) { assert.ok(routes.includes('/app/hub/:section'), p); continue }
    assert.ok(routes.some(r => toRe(r).test(p)), `${p} has an entry in the table but no route`)
  }
})

test('menu rows, tabs and quick actions ask for the same grants as the page they open', () => {
  // the sidebar's rows are written in AppShell.tsx: every row whose page has an entry in the table must name the same grants
  const shell = src('components/AppShell.tsx').replace(/hint: \{[^}]*\},?\s*/g, '')
  const rows = [...shell.matchAll(/\{ to: '([^']+)'[^\n]*?perms: (\[[^\]]*\])/g)].map(m => ({ to: m[1], perms: m[2] }))
  assert.ok(rows.length > 20)
  const bad = []
  for (const r of rows) {
    const need = pageNeeds(r.to); if (!need) continue
    const perms = [...r.perms.matchAll(/'([^']+)'/g)].map(m => m[1])
    if (r.perms.includes('...')) continue
    if (perms.length && !perms.every(p => need.includes(p))) bad.push(`${r.to}: row ${perms} / page ${need}`)
  }
  assert.deepEqual(bad, [])
  for (const x of QUICK) { const need = pageNeeds(x.to); if (need && x.perms) assert.ok(x.perms.every(p => need.includes(p)) || x.also, `${x.to} quick action`) }
})

test('phone tabs: the right tab is on for nested pages and deep links; never two', () => {
  const on = (tabs, path, search = '') => tabs.filter(t => tabActive(t, path, search)).map(t => t.bn)
  const hub = tabsFor('hub', 1), zone = tabsFor('zone', 2), self = tabsFor('self', 0), plain = tabsFor(null, 2)
  const cases = [
    [hub, '/app', 'হোম'], [hub, '/app/attendance', 'হাব'], [hub, '/app/attendance', 'হাব', '?view=hub&tab=final&date=2026-11-20'], [hub, '/app/hub/pickup', 'হাব'],
    [hub, '/app/staff/list', 'টিম'], [hub, '/app/hr/employees/e01', 'টিম'], [hub, '/app/hr/applications', 'টিম'],
    [hub, '/app/accounts/daily', 'হিসাব'], [hub, '/app/accounts/daily/s1/main', 'হিসাব'], [hub, '/app/accounts/center', 'হিসাব'], [hub, '/app/accounts/khata', 'হিসাব'],
    [hub, '/app/hr/requests', 'রিকুয়েস্ট'], [hub, '/app/manpower', 'রিকুয়েস্ট'],
    [zone, '/app/hr/employees/e01', 'কর্মী'], [zone, '/app/sorting/parcels', 'ট্রিপ'], [zone, '/app/sorting/fuel', 'ট্রিপ'], [zone, '/app/accounts/reports', 'হিসাব'], [zone, '/app/attendance', 'হাব'],
    [plain, '/app/hr/employees/e01', 'কর্মী'],
    [self, '/app', 'হোম'], [self, '/app/staff', 'হোম'], [self, '/app/me', 'প্রোফাইল'], [self, '/app/me/complete', 'প্রোফাইল'], [self, '/app/accounts/mine', 'হিসাব'], [self, '/app/hr/requests', 'রিকুয়েস্ট'],
  ]
  for (const [tabs, path, bn, search] of cases) assert.deepEqual(on(tabs, path, search), [bn], `${path}${search ?? ''}`)
  // pages that no tab owns light none (never a wrong one)
  for (const path of ['/app/notifications', '/app/settings', '/app/training', '/app/zonal']) for (const tabs of [hub, zone, self]) assert.deepEqual(on(tabs, path), [], path)
  // the staff list is not the panel, whatever home view the person picked
  assert.deepEqual(on(self, '/app/staff/list'), [])
  assert.deepEqual(on(tabsFor('self', 1), '/app/staff/list'), [])
  // "/app/staffx" is not the panel (segment match, not a prefix of letters)
  assert.deepEqual(on(self, '/app/staffx'), [])
  // a tab can be limited to one view of its page
  assert.equal(tabActive({ match: '/app/attendance', ifQuery: { view: 'hub' } }, '/app/attendance', '?view=hub'), true)
  assert.equal(tabActive({ match: '/app/attendance', ifQuery: { view: 'hub' } }, '/app/attendance', '?view=me'), false)
})

test('every tab leads to a page of its own tab (the link itself lights its tab)', () => {
  for (const [name, tabs] of [['zone', TABS], ...Object.entries(VIEW_TABS), ['staff', tabsFor('self', 0)]]) for (const t of tabs) {
    const [path, q] = t.to.split('?')
    assert.equal(tabActive(t, path, q ? '?' + q : ''), true, `${name}: ${t.to}`)
  }
})

test('hasPageAccess and pageLinkAllowed agree for a page under a listed page (report upload under accounts)', () => {
  const importer = canOf('da.sheet.create', 'da.import.create')
  assert.equal(pageLinkAllowed('/app/accounts/report-import', { can: importer, menu: ['/app/accounts/daily'] }), true)
  assert.equal(pageLinkAllowed('/app/accounts/report-import', acc('staff', ['/app/accounts/daily'])), false, 'needs da.import.create')
  assert.equal(hasPageAccess('/app/accounts/report-import', importer), true)
  assert.equal(hasPageAccess('/app/accounts/report-import', ROLES.zonalManager), false, 'da.sheet.view alone is not enough')
})

test('da.sheet.view alone opens the register archive, not the Accounts menu, tab or pages', () => {
  const viewOnly = canOf('da.sheet.view', 'ops.staff_daily.view', 'hr.attendance.view', 'org.hub.view')
  for (const to of ['/app/accounts/daily', '/app/accounts/center', '/app/accounts/learn', '/app/accounts/report-import'])
    assert.equal(hasPageAccess(to, viewOnly), false, `${to} stays closed`)
  assert.equal(hasPageAccess('/app/registers', viewOnly), true, 'the register archive opens')
  assert.equal(hasPageAccess('/app/accounts/daily', canOf('da.sheet.create')), true, 'making the sheet still opens accounts')
  assert.equal(src('components/AppShell.tsx').includes("const DA = ['da.sheet.create']"), true, 'the Accounts menu follows the same rule')
})

test('every menu row, tab and quick action opens a real page, not a redirect or a missing route', () => {
  const app = src('App.tsx')
  const routes = [...app.matchAll(/<Route path="([^"]+)" element=\{(.*)\} \/>/g)].map(m => ({ path: m[1], el: m[2] }))
  const re = p => new RegExp('^' + p.replace(/:[^/]+/g, '[^/]+').replace(/\*/g, '.*') + '$')
  const rank = r => (r.path.match(/:|\*/g) ?? []).length
  const find = to => routes.filter(r => re(r.path).test(to)).sort((a, b) => rank(a) - rank(b))[0]
  const shell = src('components/AppShell.tsx')
  const targets = new Set([...shell.matchAll(/\{ to: '([^']+)'/g)].map(m => m[1]))
  for (const t of [...TABS, ...Object.values(VIEW_TABS).flat()]) targets.add(t.to)
  for (const q of QUICK) targets.add(q.to)
  assert.ok(targets.size > 60)
  const bad = []
  for (const to of targets) {
    const path = to.split('?')[0], r = find(path)
    if (!r) bad.push(`${to}: no route`)
    else if (/<Navigate|Redirect/.test(r.el)) bad.push(`${to}: is only a redirect (${r.el.slice(0, 50)})`)
  }
  assert.deepEqual(bad, [])
})

test('old addresses keep their query and hash when they redirect', () => {
  const app = src('App.tsx')
  assert.match(app, /function RedirectKeep[\s\S]*search[\s\S]*hash/)
  assert.match(app, /function LegacyAttendanceRedirect[\s\S]*useLocation\(\)\.search/)
  // a bare <Navigate to="/app/staff/list"> or "/app/attendance?view=hub" would drop ?tab=pending, ?hub=, ?date= …
  assert.doesNotMatch(app, /<Navigate to="\/app\/staff\/list"/)
  assert.doesNotMatch(app, /<Navigate to="\/app\/attendance\?view=hub"/)
})

test('a redirect has no gate of its own: the page it leads to decides', () => {
  // an old notification link must not say "no permission" to someone who may open the page it now leads to
  assert.equal(pageNeeds('/app/manager/staff'), null)
  assert.equal(pageState('/app/manager/staff', acc('zonalManager')), 'open')
  assert.equal(pageState('/app/staff/list', acc('staff')), 'no-permission')
})

test('employee category pages inherit a saved legacy team menu without broadening a category-only menu', () => {
  const old = ['/app/hub/team']
  for (const category of ['staff', 'official']) {
    const path = `/app/staff/list/${category}`
    assert.equal(linkAllowed(path, { ...acc('hubManager'), menu: old }), true)
    assert.equal(pageState(path, { ...acc('staff'), menu: old }), 'no-permission')
  }
  const official = { ...acc('hubManager'), menu: ['/app/staff/list/official'] }
  assert.equal(pageState('/app/staff/list/official', official), 'open')
  assert.equal(pageState('/app/staff/list/staff', official), 'not-listed')
  assert.equal(pageState('/app/employee/profile/demo', official), 'open')
  assert.equal(pageState('/app/employee/requests', { ...acc('staff'), menu: ['/app/hr/requests'] }), 'open')
})

test('company downloads and completed employee records follow separate access grants', () => {
  const download = '/app/employee/formats/download'
  const records = '/app/employee/records'
  const menu = ['/app/employee/formats', records]
  const formatOnly = { can: canOf('hr.company_format.view'), menu }
  const approvalsOnly = { can: canOf('hr.request.approve'), menu }

  assert.equal(linkAllowed(download, formatOnly), true)
  assert.equal(pageState(download, formatOnly), 'open')
  assert.equal(pageState(records, formatOnly), 'no-permission')
  assert.equal(linkAllowed(download, approvalsOnly), false)
  assert.equal(pageState(download, approvalsOnly), 'no-permission')
  assert.equal(pageState(records, approvalsOnly), 'open')
  assert.equal(pageState(download, { ...formatOnly, menu: [records] }), 'not-listed')
})

test('smart workbench uses existing permissions and menu layout, not new grants', () => {
  const layout = { items: {
    '/app/attendance': { bn: 'আজকের হাজিরা', order: -1, icon: 'clock' },
    '/app/accounts/daily': { hide: true },
    '/app/zonal/requests': { bn: 'Must not grant access', order: -2 },
  }, groups: {}, secs: {} }
  const validIcon = x => x === 'clock'
  const manager = workbenchActions('hub', layout, to => pageLinkAllowed(to, acc('hubManager')), validIcon)
  assert.equal(manager[0].to, '/app/attendance?view=hub')
  assert.equal(manager[0].bn, 'আজকের হাজিরা')
  assert.equal(manager[0].icon, 'clock')
  assert.ok(!manager.some(x => x.to === '/app/accounts/daily'))
  const denied = workbenchActions('zone', layout, to => pageLinkAllowed(to, acc('rider')), validIcon)
  assert.ok(!denied.some(x => x.to === '/app/zonal/requests'))
  const unavailable = workbenchActions('hub', layout, to => pageLinkAllowed(to, acc('hubManager', null, { menuUnavailable: true })), validIcon)
  assert.deepEqual(unavailable, [])
  const limited = workbenchActions('hub', layout, to => pageLinkAllowed(to, acc('hubManager', ['/app/staff/list'])), validIcon)
  // Attendance and hub registers are always-listed operational pages in the existing page contract.
  assert.deepEqual(limited.map(x => x.to), ['/app/attendance?view=hub', '/app/hub-registers', '/app/staff/list'])
  assert.ok(!limited.some(x => x.to === '/app/accounts/daily'))
})

test('four mobile sections keep profile and notification routes distinct from work', () => {
  for (const level of [0, 1, 2]) {
    assert.equal(smartMobileSection('/app', level), 'home')
    assert.equal(smartMobileSection('/app/', level), 'home')
    assert.equal(smartMobileSection('/app/me/permissions', level), 'profile')
    assert.equal(smartMobileSection('/app/notifications', level), 'notifications')
    assert.equal(smartMobileSection('/app/staff/list', level), 'work')
    assert.equal(smartMobileSection('/app/attendance', level), 'work')
    assert.equal(smartMobileSection('/app/employee/profile/e01', level), 'work')
  }
  assert.equal(smartMobileSection('/app/staff', 0), 'home')
  assert.equal(smartMobileSection('/app/staff', 1), 'work')
})
test('staff shortcuts depend on loaded assignments, menu layout and existing route access', () => {
  const empty = { items: {}, groups: {}, secs: {} }, role = acc('staff')
  const allowed = to => pageLinkAllowed(to, role)
  const valid = x => typeof x === 'string'
  const actions = (assignment, layout=empty, permission=allowed) => staffWorkbenchActions(assignment, layout, permission, valid)
  assert.ok(!actions({vehicle:false,sorting:false}).some(x=>x.to==='/app/fleet/mine'))
  assert.equal(actions({vehicle:true,sorting:false}).find(x=>x.to==='/app/fleet/mine')?.en,'My vehicle')
  assert.equal(actions({vehicle:false,sorting:true}).find(x=>x.to==='/app/fleet/mine')?.en,'My sorting duty')
  assert.ok(!actions({vehicle:true,sorting:true},{...empty,items:{'/app/fleet/mine':{hide:true}}}).some(x=>x.to==='/app/fleet/mine'))
  assert.deepEqual(actions({vehicle:true,sorting:true},empty,()=>false),[])
  const limited = to => pageLinkAllowed(to, acc('staff', ['/app/staff']))
  assert.ok(!actions({vehicle:false,sorting:false},empty,limited).some(x=>x.to.startsWith('/app/issues')))
})
