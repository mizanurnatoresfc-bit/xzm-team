import { Fragment, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Link, NavLink, useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { ATTENDANCE_HUB, ATTENDANCE_ZONE, HUB_SECTION_PERMS, linkAllowed, panelLevel } from '../lib/menu'
import { QUICK } from '../lib/navTabs'
import { smartMobileSection } from '../lib/smartRoleWorkbench'
import './smart-mobile-nav.css'
import { useCurrentPageAction } from '../lib/pageAction'
import { PulsePopup } from './PulsePopup'
import { UpdateBar } from './UpdateBar'
import { backgroundOk, supabase } from '../lib/supabase'
import { cached, dropCached } from '../lib/shellCache'
import { isDark, usePrefs } from '../lib/prefs'
import { NodiAvatar } from './NodiAvatar'
import { useNodiFeatures } from '../lib/useNodiFeatures'
import { clearFresh, kindOf, markAllRead, markRead, savePushDevice, startNotices, useNotices, type Notice as LiveNotice } from '../lib/notices'
import { advancedAccessHere, isNativeApp, setupPush } from '../lib/native'
import { hasIcon, Icon } from './Icon'
import { BrandName, useBrandText } from './Brand'
import { hrReq } from '../lib/hrreq'
import { WorkHubSelector } from './WorkHubSelector'
import { useWorkHub } from '../lib/workHub'
import { notifyEmployeeCounts } from '../lib/shellCounts'
import { ViewAsBar, ViewAsPicker } from './ViewAs'
import { PersonalMenu, WfCountsHost } from './PersonalMenu'
import { employeePage, useEmployeeManagement } from '../lib/employeeManagement'
import { OFFICE_GROUPS, RESIDENTIAL_BASE, RESIDENTIAL_GROUP } from '../lib/office'
import { myPhoto, onMyPhotoChange } from '../lib/myPhoto'
import { MyFace } from './MyAvatar'
import { menuKeys, useDialog, usePageFocus } from '../lib/a11y'
import { secKey, useMenuLayout, type MenuLayout } from '../lib/menuLayout'
import { ROUTE_ANY, ROUTE_PAGE } from '../lib/routeAccess'
import { BOOKS, REGISTER_ANY, REGISTER_PAGE, bookPath } from '../lib/registerBooks'
import { sorting } from '../lib/sorting'

type Item = { to: string; icon: string; bn: string; en: string; perms: string[] | null; count?: CountKey
  /** The longer description, shown when the mouse rests on the menu row (the row itself keeps a short name). */ hint?: { bn: string; en: string }
  /** 'web' = the website only, 'app' = the Android app only (see advancedAccessHere). */ only?: 'web' | 'app' }
type Sec = { bn: string; en: string; items: Item[] }
/** সহজ অনুমোদন কেন্দ্র: everyone's own expense submit + whatever they may approve (the page and the database decide what shows). */
const APPROVAL_CENTRE: Item = { to: '/app/approvals', icon: 'check', bn: 'অনুমোদন কেন্দ্র', en: 'Approval centre', perms: null,
  hint: { bn: 'খরচ জমা, অপেক্ষায় / অনুমোদিত / ফেরত, এবং যা আপনি অনুমোদন করতে পারেন — এক জায়গায়', en: 'Submit expenses, see pending / approved / returned, and approve what is yours to approve — in one place' } }
type Group = { key: string; icon: string; bn: string; en: string; secs: Sec[]; items: Item[] }
type CountKey = 'sheets' | 'team' | 'hrreq' | 'active' | 'staff' | 'official'
/** Head counts of active employees (Employee Management only) — everything else in CountKey is "waiting on you". */
const HEAD_COUNTS: CountKey[] = ['team', 'active', 'staff', 'official']
const isHeadCount = (k: CountKey | undefined) => !!k && HEAD_COUNTS.includes(k)
/** Pages added lately: the menu shows "নতুন" beside them until this date (Asia/Dhaka, inclusive). */
export const NEW_UNTIL: Record<string, string> = {
  '/app/manpower': '2026-11-30', '/app/attendance': '2026-11-30',
  '/app/staff/list': '2026-12-15', '/app/zonal/requests': '2026-12-15', '/app/employee/records': '2026-12-15',
  '/app/registers': '2026-12-15', '/app/zonal/hub-ops': '2026-11-30', '/app/menu': '2026-12-15', '/app/menu-roles': '2026-12-15', '/app/office/overview': '2026-11-30', '/app/office/residential/overview': '2026-12-15',
}
const panel = (key: string, icon: string, bn: string, en: string, secs: Sec[]): Group => ({ key, icon, bn, en, secs, items: secs.flatMap(s => s.items) })
export type { Group as MenuGroup, Item as MenuItem }

/** The menu as Super Admin set it in the menu editor: names and icons from the database where given, hidden rows out, rows in the saved order. */
export function layoutItems(items: Item[], l: MenuLayout): Item[] {
  return items.map((i, at) => ({ i, at, o: l.items[i.to] }))
    .filter(x => !x.o?.hide)
    .sort((a, b) => (a.o?.order ?? a.at) - (b.o?.order ?? b.at) || a.at - b.at)
    .map(({ i, o }) => o?.bn || o?.en || o?.icon ? { ...i, bn: o.bn || i.bn, en: o.en || i.en, icon: hasIcon(o.icon) ? o.icon : i.icon } : i)
}
export function layoutGroup(g: Group, l: MenuLayout): Group {
  const gn = l.groups[g.key]
  const secs = g.secs.map((x, n) => { const sn = l.secs[secKey(g.key, n)]
    return { bn: sn?.bn || x.bn, en: sn?.en || x.en, items: layoutItems(x.items, l) } })
  return { ...g, bn: gn?.bn || g.bn, en: gn?.en || g.en, icon: hasIcon(gn?.icon) ? gn.icon : g.icon, secs, items: secs.flatMap(x => x.items) }
}
/** The "নতুন" date of a row: the editor's date when one was saved (empty = no badge), otherwise the code's. */
export const newUntil = (to: string, l: MenuLayout): string | undefined => {
  const o = l.items[to]
  if (o && o.new_until !== undefined) return o.new_until ?? undefined
  return NEW_UNTIL[to.split('?')[0]]
}

export const HOME: Item[] = [
  { to: '/app', icon: 'dash', bn: 'ড্যাশবোর্ড', en: 'Dashboard', perms: null },
  { to: '/app/training', icon: 'book', bn: 'ট্রেনিং সেন্টার', en: 'Training centre', perms: null },
  // গাড়ি ব্যবস্থাপনা বিভাগ stays in the main rows (owner, 27 Nov 2026), now that the staff and manager panels are gone.
  { to: '/app/fleet', icon: 'truck', bn: 'গাড়ি ব্যবস্থাপনা', en: 'Vehicles', hint: { bn: 'গাড়ি: দায়িত্ব, খোরাকি, গ্যারেজ ও অনুমোদন', en: 'Vehicles: crew, allowance, garage & approvals' }, perms: ['vehicle.vehicle.view', 'vehicle.log.approve', 'vehicle.report.view', 'vehicle.check.view', 'vehicle.check.approve'] },
]
/**
 * The work panels. The staff panel and the manager panel menus were removed (owner, 27 Nov 2026); only the zonal manager's zone is left.
 * Each row shows only to a role that may open it (see AppShell).
 */
export const GROUPS: Group[] = [
  panel('zone', 'map', 'জোনাল ম্যানেজার প্যানেল', 'Zonal manager panel', [
    { bn: 'জোন ও হাব', en: 'Zone & hubs', items: [
      { to: '/app/zonal', icon: 'dash', bn: 'জোনাল ড্যাশবোর্ড', en: 'Zonal dashboard', perms: ['zonal.dashboard.view'] },
      { to: '/app/org/hubs', icon: 'map', bn: 'হাব তালিকা ও ম্যাপ', en: 'Hub list & map', perms: ['org.hub.view'] },
      { to: '/app/org', icon: 'org', bn: 'এরিয়া, হাব ও পদ', en: 'Areas, hubs & posts', perms: ['org.zone.view', 'org.hub.view', 'org.department.view'] },
    ] },
    { bn: 'নোটিশ', en: 'Notices', items: [
      { to: '/app/notices', icon: 'bell', bn: 'নোটিশ বোর্ড ও রিমাইন্ডার', en: 'Notice board & reminders', perms: null },
    ] },

  ]),
]
/**
 * Pages of the removed staff and manager panels (owner, 27 Nov 2026). They are no longer in the sidebar, but they are still real pages:
 * a role's page list ("পাতা বাছুন") and the permission catalogue keep naming them, so a limited role can still be given the attendance
 * register, its own accounts and so on. Vehicles is not here: it moved to the main rows (HOME).
 */
export const PANEL_PAGES: Group = panel('pages', 'grid', 'মেনুর বাইরের পাতা', 'Pages outside the menu', [
  { bn: '', en: '', items: [
    { to: '/app/staff', icon: 'grid', bn: 'আমার প্যানেল', en: 'My panel', perms: null },
    { to: '/app/accounts/mine', icon: 'wallet', bn: 'আমার হিসাব', en: 'My accounts', perms: null },
    { to: '/app/employee/requests', icon: 'form', bn: 'রিকুয়েস্ট ও আবেদন', en: 'Requests', perms: null, count: 'hrreq' },
    { to: '/app/issues', icon: 'tasks', bn: 'ইস্যু, হাব গ্রুপ ও অর্ডার', en: 'Issues, hub group & orders', perms: null },
    { to: '/app/fleet/mine', icon: 'truck', bn: 'আমার গাড়ি (ড্রাইভার / হেল্পার)', en: 'My vehicle (crew)', perms: null },
    { to: '/app/attendance', icon: 'table', bn: 'হাজিরা খাতা', en: 'Attendance register', perms: ['hr.attendance.view', 'hr.attendance.create', 'ops.staff_daily.view', 'zonal.dashboard.view'] },
    { to: '/app/hub/pickup', icon: 'box', bn: 'আজকের পিকআপ খাতা', en: "Today's pickups", perms: [...HUB_SECTION_PERMS.pickup] },
    { to: '/app/hub/tasks', icon: 'tasks', bn: 'আজকের কাজ', en: "Today's tasks", perms: [...HUB_SECTION_PERMS.tasks] },
    { to: '/app/hub/ops', icon: 'truck', bn: 'আজকের হাব অপারেশন', en: "Today's hub operation", perms: [...HUB_SECTION_PERMS.ops] },
    { to: '/app/hub/logins', icon: 'key', bn: 'লগইন সেটআপ', en: 'Logins', perms: [...HUB_SECTION_PERMS.logins] },
    // HK-01: the five saved main registers. Their sidebar rows are built from the book list (registerBooks.ts); a role with a page list ticks this one page to get all five.
    { to: REGISTER_PAGE, icon: 'table', bn: 'মূল খাতা (আর্কাইভ)', en: 'Main registers (archive)', perms: [...REGISTER_ANY] },
  ] },
])
/** Site and role configuration is kept separate from day-to-day zonal operations. */
export const ADMIN: Group = panel('admin', 'gear', 'সেটিং ও অনুমতি', 'Settings & permissions', [
  { bn: 'ইউজার ও অনুমতি', en: 'Users & permissions', items: [
    { to: '/app/users', icon: 'key', bn: 'ইউজার ও রোল', en: 'Users & roles', perms: ['system.user.view'] },
    { to: '/app/access', icon: 'shield', bn: 'অ্যাডভান্সড রোল ও পারমিশন', en: 'Advanced roles & permissions', perms: ['system.role.view'], only: 'web' },
    { to: '/app/roles', icon: 'shield', bn: 'রোল ও অনুমতি', en: 'Roles & permissions', perms: ['system.role.view'], only: 'app' },
  ] },
  { bn: 'ড্যাশবোর্ড ও সাইট সেটিং', en: 'Dashboard & site settings', items: [
    { to: '/app/role-dashboards', icon: 'chart', bn: 'রোলভিত্তিক ড্যাশবোর্ড বিল্ডার', en: 'Role-based Dashboard Builder', perms: ['system.role.edit'] },
    { to: '/app/branding', icon: 'form', bn: 'নাম, লোগো ও রঙ', en: 'Name, logo & colour', perms: ['system.settings.configure'] },
    { to: '/app/menu-roles', icon: 'users', bn: 'রোল অনুযায়ী মেনু', en: 'Menu by role', perms: ['system.role.edit'], hint: { bn: 'কোন রোল সাইডবারে কোন পাতা দেখবে — এক পাতায় টিক দিয়ে ঠিক করুন', en: 'Which sidebar pages each role gets — tick them on one page' } },
    { to: '/app/menu', icon: 'menu', bn: 'মেনু এডিটর', en: 'Menu editor', perms: ['system.settings.configure'], hint: { bn: 'মেনুর নাম, ক্রম, লুকানো আর “নতুন” ব্যাজ', en: 'Menu names, order, hidden rows and “new” badges' } },
  ] },
  { bn: 'নদী AI', en: 'Nodi AI', items: [
    { to: '/app/nodi/chat', icon: 'phone', bn: 'নদী AI (চ্যাট ও কণ্ঠ)', en: 'Nodi AI (chat & voice)', perms: ['nodi.assistant.view'] },
    { to: '/app/nodi', icon: 'gear', bn: 'নদী AI (API ও সীমা)', en: 'Nodi AI (API & limits)', perms: ['nodi.settings.configure'] },
  ] },
])

/** Sorting work is its own department and should not sit under the zonal manager heading. */
export const DATA_ENTRY: Group = panel('data-entry', 'ledger', 'ডাটা এন্ট্রি', 'Data Entry', [
  { bn: '', en: '', items: [
    { to: '/app/data-entry/live', icon: 'activity', bn: 'আজকের কার্যক্রম', en: 'Today’s activity', perms: ['data_entry.team.edit'] },
    { to: '/app/data-entry/team', icon: 'users', bn: 'আমার টিম', en: 'My team', perms: ['data_entry.team.edit'] },
    { to: '/app/data-entry/performance', icon: 'chart', bn: 'পারফরম্যান্স', en: 'Performance', perms: ['data_entry.team.edit'] },
    { to: '/app/data-entry/settings', icon: 'gear', bn: 'সেটিং ও মোড', en: 'Settings and modes', perms: ['data_entry.team.edit'] },
  ] },
])

export const SORTING: Group = panel('sorting', 'box', 'সর্টিং সেন্টার', 'Sorting centre', [
  { bn: 'সর্টিং কাজ', en: 'Sorting work', items: [
    { to: '/app/sorting/dashboard', icon: 'dash', bn: 'সর্টিং সেন্টার', en: 'Sorting dashboard', perms: ['sorting.center.view', 'sorting.report.view'] },
    { to: '/app/sorting/parcels', icon: 'box', bn: 'পার্সেল আদান-প্রদান', en: 'Parcel handovers', perms: ['sorting.parcel.view', 'sorting.parcel.create'] },
    { to: '/app/sorting/fuel', icon: 'receipt', bn: 'তেলের স্লিপ ও খরচ রিকুয়েস্ট', en: 'Fuel slips & expenses', perms: ['sorting.fuel.view', 'sorting.fuel.create'] },
  ] },
  { bn: 'সেন্টার সেটআপ', en: 'Center setup', items: [
    { to: '/app/sorting/staff', icon: 'users', bn: 'সর্টিং সেন্টারের স্টাফ', en: 'Sorting staff', perms: ['sorting.staff.view'] },
    { to: '/app/sorting/centers', icon: 'hub', bn: 'সেন্টার তালিকা', en: 'Centre list', perms: ['sorting.center.view', 'sorting.center.create'] },
  ] },
  { bn: 'সর্টিং রিপোর্ট', en: 'Sorting reports', items: [
    { to: '/app/sorting/drivers', icon: 'truck', bn: 'ড্রাইভার রিপোর্ট', en: 'Driver reports', perms: ['sorting.driver.view', 'sorting.driver.create'] },
    { to: '/app/sorting/reports', icon: 'chart', bn: 'রিপোর্ট: হাব ও সর্টিং', en: 'Reports: hub & sorting', perms: ['sorting.report.view'] },
  ] },
])


/**
 * রুট — a menu of its own (owner, 24 Nov 2026): all route work on ONE page, /app/routes, instead of four pages in the hub, zone and sorting menus.
 * The first row opens the module; the others jump to one of its parts. Rows come from the module's part list (lib/routeModule.ts), so a new part
 * with `menu: true` shows up here by itself, and each row shows only to a role that may use that part.
 */
export const ROUTES: Group = panel('routes', 'map', 'অপারেশন সেন্টার', 'Operations Center', [
  // XZM-018 Phase 1 (Operation Center — separate Task ID from XZM-014 Fair Workload): কেন্দ্রীয় অপারেশন ড্যাশবোর্ড —
  // একই HubOps পাতার ট্যাব হিসেবে সব কাজ, নতুন DB টেবিল ছাড়া।
  // Rows that overlap with other panels (HR / hub section) use `?from=opsctr` to stay unique in the sidebar
  // (menu-hygiene rule: no href listed twice), while still landing on the same page.
  { bn: 'অপারেশন কেন্দ্র', en: 'Operation centre', items: [
    { to: '/app/zonal/hub-ops', icon: 'dash', bn: 'আজকের অপারেশন', en: "Today's operations", hint: { bn: 'জোনের কেন্দ্রীয় অপারেশন ড্যাশবোর্ড — সব হাব, কর্মী, পার্সেল, কাজ ও অনুমোদন এক পাতায়', en: 'Central operations dashboard — all hubs, staff, parcels, tasks and approvals in one place' }, perms: ['zonal.hub_ops.view', 'zonal.hub_ops.create'] },
    { to: '/app/zonal/hub-ops?tab=hubs', icon: 'hub', bn: 'হাব মনিটরিং', en: 'Hub monitoring', perms: ['zonal.hub_ops.view'] },
    { to: '/app/employee/duties?from=opsctr', icon: 'tasks', bn: 'কর্মী ও দায়িত্ব', en: 'Staff & duties', perms: ['hr.duty.view', 'hr.duty.edit'] },
  ] },
  { bn: 'রুট ও পরিকল্পনা', en: 'Routes & planning', items: [
    { to: ROUTE_PAGE, icon: 'map', bn: 'রুট কেন্দ্র', en: 'Route centre', hint: { bn: 'রুট ও জনবল পরিকল্পনা — ম্যাপ, লোকেশন, পরিকল্পনা, চেক-ইন, সর্টিং রুট', en: 'Routes & manpower planning — map, locations, planning, check-ins, sorting routes' }, perms: [...ROUTE_ANY] },
  ] },
  { bn: 'দায়িত্ব ও কাজ', en: 'Duties & tasks', items: [
    { to: '/app/hub/tasks?from=opsctr', icon: 'checkall', bn: 'দায়িত্ব যাচাই', en: 'Duty verification', perms: [...HUB_SECTION_PERMS.tasks] },
    { to: '/app/zonal?tab=tasks', icon: 'clock', bn: 'অসম্পূর্ণ কাজ', en: 'Pending tasks', perms: ['zonal.dashboard.view'] },
  ] },
  { bn: 'পার্সেল ও তথ্য', en: 'Parcels & data', items: [
    { to: '/app/hub/ops?from=opsctr', icon: 'box', bn: 'পার্সেল কার্যক্রম', en: 'Parcel operations', perms: [...HUB_SECTION_PERMS.ops] },
    { to: '/app/zonal/hub-ops?tab=collection', icon: 'doc', bn: 'তথ্য সংগ্রহ কেন্দ্র', en: 'Operations data collection', perms: ['zonal.hub_ops.view'] },
  ] },
  { bn: 'অনুমোদন ও রিপোর্ট', en: 'Approvals & reports', items: [
    { to: '/app/zonal/requests?from=opsctr', icon: 'check', bn: 'অনুমোদন কেন্দ্র', en: 'Approval centre', perms: ['hr.request.approve'] },
    { to: '/app/zonal/hub-ops?tab=boss', icon: 'chart', bn: 'অপারেশন রিপোর্ট', en: 'Operations report', perms: ['zonal.hub_ops.view'] },
    { to: '/app/zonal/hub-ops?tab=settings', icon: 'gear', bn: 'অপারেশন সেটিংস', en: 'Operations settings', perms: ['zonal.hub_ops.view'] },
  ] },
])

/**
 * কর্মী ব্যবস্থাপনা বিভাগ — a menu of its own (owner, 23 Nov 2026): every HR page in one place, in categories, instead of spread over
 * the manager, zonal and settings panels. Like হিসাব it is not a level panel: each row shows only to a role that may use it.
 * The staff member's own requests and leave stay in the staff panel.
 */
export const HR: Group = panel('hr', 'users', 'কর্মী ব্যবস্থাপনা', 'Employee Management', [
  { bn: 'কর্মী তালিকা ও প্রোফাইল', en: 'Staff & profiles', items: [
      { to: '/app/staff/list/staff', icon: 'users', bn: 'স্টাফ কর্মী', en: 'Staff Employee', perms: null, count: 'staff' },
      { to: '/app/staff/list/official', icon: 'users', bn: 'অফিসিয়াল কর্মী', en: 'Official Employee', perms: null, count: 'official' },
      { to: '/app/employee/profile-gaps', icon: 'form', bn: 'প্রোফাইল পূর্ণতা (আইডির তথ্য)', en: 'Profile completeness', perms: ['hr.employee.view'] },
  ] },
  { bn: 'কর্মী আইডি ও ফাইল ব্যবস্থাপনা', en: 'Employee ID & Files Management', items: [
      { to: '/app/employee/id-files', icon: 'userplus', bn: 'আইডি ও ফাইল ব্যবস্থাপনা', en: 'ID & Files Management', hint: { bn: 'নতুন আইডি (৭ ধাপ), আবেদন, কর্মীর ফাইল, ফরমেট স্টুডিও', en: 'New ID (7 steps), applications, employee files, Format Studio' }, perms: ['hr.application.create', 'hr.request.approve', 'hr.company_format.view'] },
  ] },
  { bn: 'কর্মী ব্যবস্থাপনা অনুরোধ', en: 'Employee requests', items: [
      { to: '/app/zonal/requests', icon: 'form', bn: 'কর্মী ব্যবস্থাপনা অনুরোধ', en: 'Employee requests', perms: ['hr.request.approve'], count: 'hrreq' },
  ] },
  { bn: 'হাজিরা ও দায়িত্ব', en: 'Attendance & duties', items: [
      { to: '/app/zonal/assistant', icon: 'cal', bn: 'হাজিরার ফাঁকা দিন', en: 'Attendance gaps', hint: { bn: 'জোনাল অ্যাসিস্ট্যান্ট — যেদিনের হাজিরা ওঠেনি', en: 'Zonal assistant — days with no attendance' }, perms: ['hr.attendance_gap.view'] },
      { to: '/app/employee/duties', icon: 'tasks', bn: 'কাজের দায়িত্ব', en: 'Duties', perms: ['hr.duty.view', 'hr.duty.edit'] },
  ] },
  { bn: 'নিয়োগ ও রেফারেন্স', en: 'Hiring & referrals', items: [
      { to: '/app/manpower', icon: 'users', bn: 'লোক লাগবে', en: 'Manpower needed', perms: ['hr.employee.view', 'hr.request.create', 'hr.request.approve'] },
      { to: '/app/references', icon: 'users', bn: 'রেফারেন্স তালিকা', en: 'Reference list', perms: null },
      { to: '/app/employee/referrals', icon: 'users', bn: 'রেফারেন্স', en: 'Referrals', perms: ['hr.referral.view'] },
  ] },
  { bn: 'কর্মী ব্যবস্থাপনা রেকর্ড ও ফাইল', en: 'Employee records & files', items: [
      { to: '/app/employee/formats/download', icon: 'xls', bn: 'কোম্পানি ফরম্যাট সংগ্রহ', en: 'Company format download', perms: ['hr.company_format.view', 'hr.profile_field.configure', 'hr.request.configure'] },
      { to: '/app/employee/records', icon: 'file', bn: 'সম্পন্ন কাজের রেকর্ড', en: 'Completed employee work', perms: ['hr.request.approve'] },
      { to: '/app/zonal/files', icon: 'xls', bn: 'জোনাল ফাইল', en: 'Zonal files', hint: { bn: 'জোনাল ফাইল (বদলি / চালু / বন্ধ)', en: 'Zonal files (transfer / on / off)' }, perms: ['hr.request.create', 'hr.request.approve'] },
      { to: '/app/rollout', icon: 'key', bn: 'চালু করার অগ্রগতি (লগইন)', en: 'Launch progress (logins)', perms: ['hr.employee.view'] },
  ] },
  { bn: 'কর্মী ব্যবস্থাপনা সেটআপ', en: 'Employee setup', items: [
      { to: '/app/employee/formats', icon: 'xls', bn: 'কোম্পানি ফরমেট', en: 'Company formats', perms: ['hr.company_format.view', 'hr.profile_field.configure', 'hr.request.configure'] },
      { to: '/app/employee/fields', icon: 'form', bn: 'প্রোফাইলের ঘর ও কলাম', en: 'Profile fields', perms: ['hr.profile_field.configure', 'hr.referral.configure'] },
      { to: '/app/employee/import', icon: 'upload', bn: 'কর্মী ইমপোর্ট (এক্সেল)', en: 'Import employees', perms: ['hr.import.create'] },
  ] },
])

/**
 * হিসাব — a menu of its own (owner, 17 Nov 2026): every SteadFast accounts part one tap away, in the order of the day's work.
 * It is not one of the three level panels: anyone whose role may do accounts work sees it, at the top.
 */
const DA = ['da.sheet.create'] // da.sheet.view alone opens only the register archive, not this menu
export const ACCOUNTS: Group = panel('accounts', 'ledger', 'হিসাব ও শেখা', 'Accounts & learning', [
  { bn: 'প্রতিদিনের হিসাব', en: 'Every day', items: [
    { to: '/app/accounts/khata', icon: 'form', bn: 'আজকের হিসাব খাতা (আমার)', en: 'My sheet today', perms: ['da.sheet.create'] },
    { to: '/app/accounts/daily', icon: 'ledger', bn: 'হাবের দৈনিক হিসাব খাতা', en: 'Hub daily sheets', perms: DA, count: 'sheets' },
    { to: '/app/accounts/report-import', icon: 'upload', bn: 'ডেইলি রিপোর্ট ইম্পোর্ট', en: 'Daily report import', perms: ['da.import.create'] },
    { to: '/app/accounts/center', icon: 'chart', bn: 'হিসাব কেন্দ্র (সব হাবের চিত্র)', en: 'Accounts centre', perms: DA },
  ] },
  { bn: 'হিসাবের অংশ', en: 'Accounts parts', items: [
    { to: '/app/accounts/center?tab=reports', icon: 'doc', bn: 'দৈনিক রিপোর্ট', en: 'Daily report', perms: DA },
    { to: '/app/accounts/center?tab=expenses', icon: 'receipt', bn: 'হাবের খরচ', en: 'Hub expense', perms: DA },
    { to: '/app/accounts/center?tab=merchant', icon: 'cash', bn: 'মার্চেন্ট ক্যাশ পেমেন্ট', en: 'Merchant cash payment', perms: DA },
    { to: '/app/accounts/center?tab=bank', icon: 'wallet', bn: 'ব্যাংকে জমা', en: 'Bank deposit', perms: DA },
    { to: '/app/accounts/center?tab=due', icon: 'ledger', bn: 'হাবের বকেয়া / ফান্ড', en: 'Hub due / add funds', perms: DA },
    { to: '/app/accounts/center?tab=staff', icon: 'users', bn: 'স্টাফ খরচ', en: 'Staff expense', perms: DA },
    { to: '/app/accounts/center?tab=transport', icon: 'truck', bn: 'যাতায়াত বিল', en: 'Transport bill', perms: DA },
  ] },
  { bn: 'ভাউচার', en: 'Vouchers', items: [
    { to: '/app/accounts/center?tab=new', icon: 'plus', bn: 'নতুন ভাউচার', en: 'New voucher', perms: ['da.sheet.create'] },
    { to: '/app/accounts/center?tab=vouchers', icon: 'file', bn: 'ভাউচার ম্যানেজমেন্ট', en: 'Voucher management', perms: DA },
    { to: '/app/accounts/center?tab=missing', icon: 'alert', bn: 'ভাউচার জমা হয়নি', en: 'Missing voucher', perms: DA },
  ] },
  { bn: 'ইতিহাস ও রিপোর্ট', en: 'History & reports', items: [
    { to: '/app/accounts/center?tab=history', icon: 'log', bn: 'হিসাবের ইতিহাস', en: 'Accounts history', perms: DA },
    { to: '/app/accounts/reports', icon: 'chart', bn: 'হিসাবের রিপোর্ট', en: 'Accounts reports', perms: ['da.report.view'] },
    { to: '/app/accounts/settings', icon: 'gear', bn: 'হিসাব সেটিংস', en: 'Accounts settings', perms: ['da.settings.configure'] },
  ] },
  { bn: 'শেখা', en: 'Learning', items: [
    { to: '/app/accounts/learn', icon: 'book', bn: 'বাংলা শেখার কেন্দ্র', en: 'Bangla learning centre', perms: DA },
    { to: '/app/accounts/learn?p=practice', icon: 'play', bn: 'অনুশীলন (নমুনা হিসাব)', en: 'Practice (sample data)', perms: DA },
    { to: '/app/accounts/learn?p=ask', icon: 'sms', bn: 'নদী AI হিসাব শিক্ষক', en: 'Nodi AI accounts teacher', perms: DA },
  ] },
])

/**
 * আমার অফিস — a menu of its own (owner, 19 Nov 2026), arranged by what the database keeps: places and people,
 * things, rent and bills, security and reports. Like হিসাব it is not a level panel: anyone whose role may see an office sees it.
 */
export const OFFICE: Group = panel('office', 'home', 'অফিস ও আবাসিক', 'Office & residential', [
  ...OFFICE_GROUPS.map(g => ({ bn: g.bn, en: g.en, items: g.parts.map(p => ({ to: `/app/office/${p.key}`, icon: p.icon, bn: p.bn, en: p.en, perms: p.perms })) })),
  // আবাসিক: the residences on pages of their own (owner, 21 Nov 2026) — same tables, same permissions.
  { bn: RESIDENTIAL_GROUP.bn, en: RESIDENTIAL_GROUP.en, items: RESIDENTIAL_GROUP.parts.map(p => ({ to: `${RESIDENTIAL_BASE}/${p.key}`, icon: p.icon, bn: p.bn, en: p.en, perms: p.perms })) },
])

/**
 * Pages taken off the menu because another page does the same job. The pages still open by their address;
 * they are to be removed for good once nobody misses them.
 *   /app/hub/accounts        -> /app/accounts/daily (the hub's sheets for today)
 *   /app/hr                  -> the home page's staff panels
 *   /app/issues?tab=orders   -> a tab inside /app/issues
 *   /app/hub/days            -> removed (never used); attendance is one page, /app/attendance
 */
export const HIDDEN_PAGES = ['/app/hub/accounts', '/app/hr', '/app/issues?tab=orders']

// ---- small caches so the frame does not refetch on every page ----
type MyRole = { code: string; name: string; scope_type: string; zone: string | null; hub: string | null }
let rolesCache: { user: string; at: number; p: Promise<MyRole[]> } | null = null
let countCache: { key: string; at: number; p: Promise<Record<CountKey, number>> } | null = null
/** "আমার সর্টিং ডিউটি" in the main rows — only for a person who is on sorting duty today (sorting_my_routes is not empty).
 *  The staff home already has this row; a home of another role (a manager who is also a sorter / loader) had no way to
 *  the duty card on a phone: /app/fleet/mine is a page outside the menu (Android pilot run 48135711953). */
const SORT_DUTY: Item = { to: '/app/fleet/mine', icon: 'box', bn: 'আমার সর্টিং ডিউটি', en: 'My sorting duty',
  hint: { bn: 'আমার সর্টিং সেন্টারের রুট, আজকের লোড ও ট্রিপ', en: "My sorting centre's routes, today's load and the trip" }, perms: null }
let dutyCache: { user: string; at: number; p: Promise<boolean> } | null = null
export function onSortingDuty(user: string): Promise<boolean> {
  if (dutyCache && dutyCache.user === user && Date.now() - dutyCache.at < 300_000) return dutyCache.p
  // a failed read is not kept (it used to stay "not on duty" for 5 minutes)
  const p = cached(`sort-duty|${user}`, 300_000, () => sorting.myRoutes().then(r => r.length > 0)).catch(() => false)
  dutyCache = { user, at: Date.now(), p }
  return p
}
export function myRoles(user: string): Promise<MyRole[]> {
  if (rolesCache && rolesCache.user === user && Date.now() - rolesCache.at < 300_000) return rolesCache.p
  // kept 5 minutes for this tab too, so a full page reload does not ask again; a failed read is not kept
  const p = cached<MyRole[]>(`my-roles|${user}`, 300_000, async () => {
    const { data, error } = await supabase.from('user_roles').select('scope_type, zone_id, hub_id, revoked_at, roles(code, name), zones(name), hubs(name)').eq('user_id', user).is('revoked_at', null)
    if (error) throw error
    return ((data ?? []) as Array<Record<string, unknown>>).map(r => {
      const role = (r.roles ?? {}) as { code?: string; name?: string }
      return { code: role.code ?? '', name: role.name ?? '', scope_type: String(r.scope_type ?? ''),
        zone: ((r.zones ?? null) as { name?: string } | null)?.name ?? null, hub: ((r.hubs ?? null) as { name?: string } | null)?.name ?? null }
    })
  }, true).catch(() => [])
  rolesCache = { user, at: Date.now(), p }; return p
}
// A count that could not be read throws (the caller shows "no number"), so a failed answer is never kept as a real 0.
async function countOf(table: string, col: string, val: string): Promise<number> {
  const res = await supabase.from(table).select('id', { count: 'exact', head: true }).eq(col, val) as { count?: number | null; data?: unknown[] | null; error?: unknown }
  if (res.error) throw res.error
  return res.count ?? (Array.isArray(res.data) ? res.data.length : 0)
}
async function teamCount(hub: string): Promise<number> {
  if (!hub) return 0
  const res = await supabase.from('employees').select('id', { count: 'exact', head: true }).eq('hub_id', hub).eq('status', 'active').is('archived_at', null)
  if (res.error) throw res.error
  return res.count ?? 0
}
/** Active employees (Employee Management menu): all, or one category, optionally one hub. The database already limits what a login may count. */
async function activeCount(hub: string, category?: 'staff' | 'official'): Promise<number> {
  let q = supabase.from('employees').select(category ? 'id, positions!inner(employee_category)' : 'id', { count: 'exact', head: true }).eq('status', 'active').is('archived_at', null)
  if (hub) q = q.eq('hub_id', hub)
  if (category) q = q.eq('positions.employee_category', category)
  const res = await q
  if (res.error) throw res.error
  return res.count ?? 0
}
/** The hub the employee counts follow: a Manager → the own hub; a Zonal Manager → the hub chosen in the header, else the whole permitted zone. null = no employee counts. */
export function countHub(access: { view: string; scope: { hubs: Array<{ id: string }> } } | null | undefined, workHub: string): string | null {
  if (!access || access.view === 'staff') return null
  const hubs = access.scope.hubs
  if (access.view === 'manager') return (hubs.find(h => h.id === workHub) ?? hubs[0])?.id ?? null
  return hubs.some(h => h.id === workHub) ? workHub : ''
}
type Counts = Record<CountKey, number>
const NO_COUNTS: Counts = { sheets: 0, team: 0, hrreq: 0, active: -1, staff: -1, official: -1 }
function counts(user: string, can: (p: string) => boolean, workHub: string, empHub: string | null): Promise<Counts> {
  const hub = can('hr.employee.view') ? workHub : ''
  const key = [user, can('da.sheet.approve'), can('hr.request.approve'), hub, empHub ?? '-'].join('|')
  if (countCache && countCache.key === key && Date.now() - countCache.at < COUNT_TTL) return countCache.p
  const none = Promise.resolve(-1)
  // Up to six count queries, each checked row by row against the person's permissions: the most expensive part of the frame
  // (P0 staging, 13 Dec 2026: 40,000 employee counts, second only to wf_pending_counts). Kept one minute in memory, so moving
  // between pages inside the minute reuses them; a full page load always counts again. A failed read is not kept and shows no number.
  const p: Promise<Counts> = cached<Counts>(`shell-counts|${key}`, COUNT_TTL, () => Promise.all([
    can('da.sheet.approve') ? countOf('da_sessions', 'status', 'submitted') : 0,
    teamCount(hub),
    can('hr.request.approve') ? hrReq.openCount() : 0,
    empHub === null ? none : activeCount(empHub),
    empHub === null ? none : activeCount(empHub, 'staff'),
    empHub === null ? none : activeCount(empHub, 'official'),
  ]).then(([sheets, team, hrreq, active, staff, official]) => ({ sheets, team, hrreq, active, staff, official })))
    .catch(() => { if (countCache?.p === p) countCache = null; return NO_COUNTS })
  countCache = { key, at: Date.now(), p }; return p
}
const COUNT_TTL = 60_000
const forgetCounts = () => { countCache = null; dropCached('shell-counts|') }
/** Call after anything that changes who is active (add, inactive, transfer, approval): the menu numbers are read again at once. */
export function refreshShellCounts() { forgetCounts(); notifyEmployeeCounts() }

export { refreshMyPhoto, useMyPhoto } from '../lib/myPhoto'

function roleClass(code: string) {
  if (code === 'super_admin' || code === 'admin') return 'rb-super'
  if (/zonal|zone|head_office|operations/.test(code)) return 'rb-zone'
  if (/hub|pickup|delivery/.test(code)) return 'rb-hub'
  if (/account|auditor/.test(code)) return 'rb-acct'
  return 'rb-self'
}

/** Page frame for every signed-in screen: grouped icon menu, top bar (search, alerts, language, theme, profile), title row. */
export function AppShell({ title, subtitle, actions, children }: { title: string; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const employeeAccess = useEmployeeManagement().data
  const { can, signOut, session, isSuperAdmin, menu, menuUnavailable } = useAuth()
  const layout = useMenuLayout()
  const nodiOn = useNodiFeatures()
  const { L, n, lang, setLang, theme, setTheme, nodiFab } = usePrefs()
  const [asRole, setAsRole] = useState(false)
  const nav = useNavigate()
  // Going back slides the new page in from the left, going forward from the right (app-feel.css), like an app's screens.
  const navType = useNavigationType()
  useEffect(() => { document.documentElement.dataset.nav = navType === 'POP' ? 'back' : 'fwd' }, [navType])
  const user = session?.user.id ?? ''
  const workHub = useWorkHub(user)
  const name = (session?.user.user_metadata?.full_name as string | undefined) || session?.user.email || ''
  const nativeApp = isNativeApp()
  const [open, setOpen] = useState(false)
  // Sidebar size: phone = slide-in drawer; tablet = icon rail (opens on hover); PC = full, can be folded to a rail.
  const [sidePref, setSidePref] = useState<'full' | 'mini' | null>(() => { try { const v = localStorage.getItem('xzm_side'); return v === 'full' || v === 'mini' ? v : null } catch { return null } })
  const [tablet, setTablet] = useState(() => typeof matchMedia !== 'undefined' && matchMedia('(min-width:961px) and (max-width:1280px)').matches)
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return
    const m = matchMedia('(min-width:961px) and (max-width:1280px)'); const f = () => setTablet(m.matches)
    m.addEventListener?.('change', f); return () => m.removeEventListener?.('change', f)
  }, [])
  const mini = sidePref === 'mini' || (sidePref === null && tablet && !nativeApp)
  const toggleMini = () => { const v = mini ? 'full' : 'mini'; setSidePref(v); try { localStorage.setItem('xzm_side', v) } catch { /* ignore */ } }
  // Drawer on phones: Esc closes, page behind does not scroll, swipe left closes.
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', k)
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden'
    // keyboard / screen-reader users land inside the opened menu, and return to the button that opened it
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const close = document.querySelector<HTMLElement>('.side.open .side-close')
    if (close && close.offsetParent !== null) close.focus({ preventScroll: true })
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = prev
      if (back && document.contains(back) && document.querySelector('.side')?.contains(document.activeElement)) back.focus({ preventScroll: true }) }
  }, [open])
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const [q, setQ] = useState('')
  const [menuQ, setMenuQ] = useState('')
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' })
  const [pop, setPop] = useState<'bell' | 'me' | null>(null)
  const [quick, setQuick] = useState(false)
  useEffect(() => {
    if (!quick) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setQuick(false) }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [quick])
  const [mSearch, setMSearch] = useState(false)
  const [roles, setRoles] = useState<MyRole[]>([])
  const [photo, setPhoto] = useState<string | null>(null)
  const empHub = countHub(employeeAccess, workHub)
  const [countTick, setCountTick] = useState(0)
  const countScope = JSON.stringify([user, workHub, empHub])
  const [loadedCounts, setLoadedCounts] = useState<{ scope: string; values: Record<CountKey, number> }>()
  const cnt = loadedCounts?.scope === countScope ? loadedCounts.values : NO_COUNTS
  const nt = useNotices()
  const notes = nt.list
  const [groupOpen, setGroupOpen] = useState<Record<string, boolean>>(() => { try { return JSON.parse(sessionStorage.getItem('xzm_ng') || '{}') } catch { return {} } })
  const popRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (user) void myRoles(user).then(setRoles) }, [user])
  const [sortDuty, setSortDuty] = useState(false)
  useEffect(() => { let on = true; if (user) void onSortingDuty(user).then(x => { if (on) setSortDuty(x) }); return () => { on = false } }, [user])
  useEffect(() => {
    if (!user) return
    let current = true
    void counts(user, can, workHub, empHub).then(result => { if (current) setLoadedCounts({ scope: countScope, values: result }) })
    return () => { current = false }
  }, [user, can, workHub, empHub, countScope, countTick])
  // The employee numbers follow the data: a change made here (refreshShellCounts) reads them again at once. Otherwise they are
  // read again when the kept answer is older than a minute: on a return to the tab, and every 3 minutes while the tab is on
  // screen (it was every minute, also in hidden tabs, and went on asking while the server was failing — P0 staging, 13 Dec 2026).
  useEffect(() => {
    if (!user) return
    const changed = () => { forgetCounts(); setCountTick(t => t + 1) }
    const stale = () => { if (backgroundOk()) setCountTick(t => t + 1) }
    const timer = window.setInterval(stale, 180_000)
    window.addEventListener('xzm-counts', changed); document.addEventListener('visibilitychange', stale)
    return () => { window.clearInterval(timer); window.removeEventListener('xzm-counts', changed); document.removeEventListener('visibilitychange', stale) }
  }, [user])
  const [photoTick, setPhotoTick] = useState(0)
  useEffect(() => onMyPhotoChange(() => setPhotoTick(t => t + 1)), [])
  useEffect(() => { if (user) void myPhoto(user).then(setPhoto) }, [user, photoTick])
  useEffect(() => { startNotices(user || null) }, [user])
  // Inside the app: phone push (needs the Firebase build of the APK; elsewhere nothing happens).
  useEffect(() => { if (user) void setupPush(savePushDevice, link => nav(link)) }, [user])
  // A new notification while the page is open: a short banner the person can tap.
  useEffect(() => { if (!nt.fresh) return; const t = window.setTimeout(clearFresh, 6000); return () => window.clearTimeout(t) }, [nt.fresh])
  useEffect(() => {
    if (!pop) return
    const f = (e: MouseEvent) => { if (popRef.current && !popRef.current.contains(e.target as Node)) setPop(null) }
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setPop(null) }
    document.addEventListener('mousedown', f); document.addEventListener('keydown', k)
    return () => { document.removeEventListener('mousedown', f); document.removeEventListener('keydown', k) }
  }, [pop])
  useEffect(() => { if (pop === 'me') popRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true }) }, [pop])
  const brand = useBrandText()
  useEffect(() => { document.title = `${title} · ${brand.name}` }, [title, brand.name])

  const loc = useLocation()
  const h1Ref = useRef<HTMLHeadingElement>(null)
  const quickRef = useRef<HTMLDivElement>(null)
  usePageFocus(loc.pathname, title, h1Ref)
  // One rule for every link (sidebar row, phone tab, quick action, alert, shortcut) — the same one the page routes use (lib/navAccess.ts).
  const access = { can, menu, menuUnavailable }
  // The writing page (today's entries) and the five saved main registers are two different places (HK-01).
  const dailyRegister: Item = { to: '/app/hub-registers', icon: 'form', bn: 'খাতা লেখা', en: 'Write registers', perms: null }
  const bookRows: Item[] = BOOKS.map(b => ({ to: bookPath(b.kind), icon: b.icon, bn: b.bn, en: b.en, perms: [...b.perms] }))
  const canOpen = (to: string) => linkAllowed(to, access)
  const forMe = (i: Item) => (i.to === '/app/staff/list/staff' ? employeePage(employeeAccess, 'staff')
    : i.to === '/app/staff/list/official' ? employeePage(employeeAccess, 'official') : true) && (!nativeApp || i.to !== '/app/attendance') && linkAllowed(i.to, access, i.perms) && (!i.only || (i.only === 'web') === advancedAccessHere())
  const here = typeof location !== 'undefined' ? location.pathname : ''
  const mq = menuQ.trim().toLowerCase()
  const hit = (i: Item) => !mq || `${i.bn} ${i.en}`.toLowerCase().includes(mq)
  const top = roles[0]
  const scopeText = roles.length ? roles.map(r => `${r.name}${r.hub ? ` · ${r.hub}` : r.zone ? ` · ${r.zone}` : ''}`).join(' · ') : L('কোনো রোল নেই', 'No role')
  const alerts: Array<[string, number, string, string]> = ([
    ['/app/accounts/daily', cnt.sheets, L('হিসাব খাতা যাচাইয়ের অপেক্ষায়', 'Daily sheets waiting for verification'), 'ledger'],
    ['/app/employee/requests?tab=list', cnt.hrreq, L('কর্মী ব্যবস্থাপনা রিকুয়েস্ট অপেক্ষমাণ', 'Employee requests waiting'), 'form'],
  ] as Array<[string, number, string, string]>).filter(([to, count]) => count > 0 && canOpen(to))
  const unreadN = nt.unread
  const totalAlerts = alerts.reduce((a, x) => a + x[1], 0) + unreadN
  function openNotice(x: LiveNotice) {
    setPop(null); clearFresh(); void markRead([x.id])
    if (x.link) nav(x.link)
  }
  // Three panels, lowest first. A person sees the panels up to their own level; pages from a higher panel that their role
  // may open are listed in their own top panel, so a rider never gets a "manager" heading for one page.
  const level = panelLevel(can)
  const defaultOpenGroup = 'zone'
  // Only show what this person can use: + needs at least one quick action, search needs the staff list.
  const quickItems = QUICK.filter(x => linkAllowed(x.to, access, x.perms, x.also))
  // The old Hub bottom tab is gone. Keep a distinct management attendance link in My Work,
  // not a duplicate of the person's own attendance. Respect the saved menu and editor.
  const attendanceWork = layoutItems([{ to: '/app/attendance', icon: 'cal', bn: 'হাবের হাজিরা', en: 'Hub attendance', perms: [...ATTENDANCE_HUB, ...ATTENDANCE_ZONE] }], layout)
    .filter(i => linkAllowed(i.to, access, i.perms))
    .map(i => ({ ...i, to: '/app/attendance?view=' + (ATTENDANCE_HUB.some(can) ? 'hub' : 'zone') }))
  const canSearch = can('hr.employee.view')
  // A role's saved menu list also defines page order; keep the existing category headings and sort within each section.
  const orderMenuItems = (items: Item[]) => {
    if (!menu?.length) return items
    const rank = new Map(menu.map((to, index) => [to, index]))
    return [...items].sort((a, b) => (rank.get(a.to) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.to) ?? Number.MAX_SAFE_INTEGER))
  }
  const shown = GROUPS.map(g0 => layoutGroup(g0, layout)).map(g => ({ g, secs: g.secs.map(x => ({ ...x, items: orderMenuItems(x.items.filter(i => forMe(i)
    && (hit(i) || `${g.bn} ${g.en} ${x.bn} ${x.en}`.toLowerCase().includes(mq)))) })).filter(x => x.items.length) }))
  // Below the zonal manager level the zonal panel's rows a person may open (the notice board, the hub list) are plain main rows:
  // a rider or a hub manager never gets a "zonal manager" heading for them.
  const zoneRows = level < 2 ? shown.flatMap(x => x.secs.flatMap(sc => sc.items)) : []
  if (level < 2) shown.forEach(x => { x.secs = [] })
  const own = (g: Group) => g.secs.map(x => ({ ...x, items: orderMenuItems(x.items.filter(i => forMe(i) && (hit(i) || `${g.bn} ${g.en} ${x.bn} ${x.en}`.toLowerCase().includes(mq)))) })).filter(x => x.items.length)
  const [accG, hrG, officeG, routesG, sortingG, dataEntryG, adminG] = [ACCOUNTS, HR, OFFICE, ROUTES, SORTING, DATA_ENTRY, ADMIN].map(g => layoutGroup(g, layout))
  // A staff member (level 0) gets no Employee department heading for the one or two HR pages they may open: those are plain main rows.
  const hrAll = own(hrG).map(section => ({ ...section, items: section.items.map(item => employeeAccess?.view === 'zonal' && item.to.startsWith('/app/staff/list/') ? { ...item, bn: item.bn + ' ব্যবস্থাপনা', en: item.en + ' Management' } : item) }))
  const hrSecs = level === 0 ? [] : employeeAccess?.view === 'manager'
    ? hrAll.map(section => ({ ...section, items: section.items.filter(item => item.to.startsWith('/app/staff/list/') || item.to === '/app/employee/id-files') })).filter(section => section.items.length)
    : hrAll
  if (level === 0) zoneRows.push(...hrAll.flatMap(sc => sc.items))
  const routesSecs = own(routesG)
  const accSecs = own(accG), officeSecs = own(officeG), sortingSecs = own(sortingG), adminSecs = own(adminG)
  const toggleGroup = (k: string, v: boolean) => { const g = { ...groupOpen, [k]: v }; setGroupOpen(g); try { sessionStorage.setItem('xzm_ng', JSON.stringify(g)) } catch { /* ignore */ } }
  // a link with ?tab=… / ?p=… is "on" only for that part; the page itself only when no part is picked
  const onLink = (to: string) => { const [p, q] = to.split('?'); if (loc.pathname !== p) return false
    const want = new URLSearchParams(q ?? ''), cur = new URLSearchParams(loc.search)
    return q ? [...want].every(([k, v]) => cur.get(k) === v) : !cur.get('tab') && !cur.get('p') }
  // Right side of a menu row: জরুরি + number when something waits on this person, a plain number for a head count
  // (hub team), or নতুন for a page added lately (it goes away by itself after the date in NEW_UNTIL).
  const tagOf = (i: Item) => {
    const c = i.count ? cnt[i.count] : 0
    if (isHeadCount(i.count)) return c >= 0 && i.count !== 'team' ? <span className="count emp-count" title={L('সক্রিয় কর্মী', 'Active employees')}>{n(c)}</span> : null
    if (c && i.count !== 'team') return <span className="nb urgent" aria-label={L(`জরুরি, ${n(c)}টি অপেক্ষায়`, `Urgent, ${c} waiting`)}><b>{L('জরুরি', 'Urgent')}</b>{n(c)}</span>
    if (c) return <span className="count">{n(c)}</span>
    const until = newUntil(i.to, layout)
    return until && today <= until ? <span className="nb new">{L('নতুন', 'New')}</span> : null
  }
  const link = (i: Item) => <NavLink key={i.to} to={i.to} end className={({ isActive }) => ((i.to.includes('?') || i.to.startsWith('/app/accounts/') || i.to === ROUTE_PAGE ? onLink(i.to) : isActive) ? 'nl active' : 'nl')} title={i.hint ? L(i.hint.bn, i.hint.en) : L(i.bn, i.en)} onClick={() => setOpen(false)}><Icon name={i.icon} size={16} /><span className="t">{L(i.bn, i.en)}</span>
    {tagOf(i)}</NavLink>

  // Phone bottom menu: with a quick-add, it is two tabs · the big + · one or two tabs · আরও.
  // A page with one main action of its own (নতুন কর্মী, হিসাব শুরু) hands it to the + instead of floating a button above the menu.
  const pageAct = useCurrentPageAction()
  const hasPlus = quickItems.length > 0 || !!pageAct
  const smartSection = smartMobileSection(loc.pathname, level)
  // On লোক লাগবে the + is the page's own action (লোক চাই); everywhere else it opens the quick sheet.
  const plusTap = () => quick ? setQuick(false) : pageAct ? pageAct.run() : /^\/app\/manpower/.test(here) && can('hr.request.create') && canOpen('/app/manpower') ? nav('/app/manpower?new=1') : setQuick(true)
  // নদী AI: a floating face on a wide screen; on a phone a small face in the top bar, so nothing floats over the page.
  const showNodi = nodiFab && can('nodi.assistant.view') && !!nodiOn?.chat && canOpen('/app/nodi/chat') && !/^\/app\/nodi\/chat/.test(here)
  return <div className={`app-frame${mini ? ' side-mini' : ''}`}>
    <a href="#main" className="skip-link no-print" onClick={e => { e.preventDefault(); const m = document.getElementById('main'); m?.focus(); m?.scrollIntoView() }}>{L('মূল অংশে যান', 'Skip to main content')}</a>
    <WfCountsHost />
    <aside id="xzm-main-menu" className={`side no-print${open ? ' open' : ''}${mq ? ' searching' : ''}`} aria-label={L('মূল মেনু', 'Main menu')}
      onTouchStart={e => { swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY } }}
      onTouchEnd={e => { const s0 = swipe.current; swipe.current = null; if (!s0) return
        const dx = e.changedTouches[0].clientX - s0.x, dy = e.changedTouches[0].clientY - s0.y
        if (dx < -60 && Math.abs(dx) > Math.abs(dy) * 1.5) setOpen(false) }}>
      <div className="side-head">
        <Link to="/app" className="logo" onClick={() => setOpen(false)}><BrandName /></Link>
        <button type="button" className="side-fold" aria-label={mini ? L('মেনু বড় করুন', 'Expand menu') : L('মেনু ছোট করুন', 'Collapse menu')} title={mini ? L('মেনু বড় করুন', 'Expand menu') : L('মেনু ছোট করুন', 'Collapse menu')} onClick={e => { toggleMini(); e.currentTarget.blur() }}>
          <Icon name="chev" size={16} /></button>
        <button type="button" className="side-close" aria-label={L('মেনু বন্ধ', 'Close menu')} onClick={() => setOpen(false)}><Icon name="x" size={20} /></button>
        <div className="side-find"><input className="side-search" type="search" value={menuQ} onChange={e => setMenuQ(e.target.value)} placeholder={L('মেনু খুঁজুন…', 'Search menu…')} aria-label={L('মেনু খুঁজুন', 'Search menu')} />
          {menuQ && <button type="button" className="side-find-x" aria-label={L('খোঁজা মুছুন', 'Clear search')} onClick={() => setMenuQ('')}><Icon name="x" size={14} /></button>}</div>
      </div>
      <div className="side-user"><span className="avatar" aria-hidden="true">{(name || '?').slice(0, 2)}</span>
        <div style={{ minWidth: 0 }}><b>{name}</b><div style={{ marginTop: 3, display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {roles.slice(0, 2).map((r, i) => <span key={i} className={`rb ${roleClass(r.code)}`}><Icon name="shield" size={12} />{r.name}</span>)}</div></div></div>
      <PersonalMenu variant="side" hideAttendance={nativeApp} onNavigate={() => setOpen(false)} />
      {hit(APPROVAL_CENTRE) && link(APPROVAL_CENTRE)}
      {attendanceWork.filter(hit).map(link)}
      {canOpen(dailyRegister.to) && hit(dailyRegister) && link(dailyRegister)}
      {(() => { const rows = bookRows.filter(i => forMe(i) && hit(i))
        return rows.length ? <div className="ndiv ndiv-books" role="group" aria-label={L('মূল খাতা', 'Main registers')} data-page={REGISTER_PAGE}>
          <div className="ndiv-h t" aria-hidden="true">{L('মূল খাতা', 'Main registers')}</div>{rows.map(link)}</div> : null })()}
      {layoutItems(HOME, layout).filter(i => forMe(i) && hit(i)).map(link)}
      {sortDuty && hit(SORT_DUTY) && link(SORT_DUTY)}
      {zoneRows.map(link)}
      {/* Divisions (owner, 23 Nov 2026): departments, my own panels, then system — each with a heading, so the menu reads like an org chart. */}
      {[{ key: 'dept', bn: 'বিভাগ', en: 'Departments', list: [{ g: accG, secs: accSecs }, { g: hrG, secs: hrSecs }, { g: officeG, secs: officeSecs }, { g: routesG, secs: routesSecs }, { g: sortingG, secs: sortingSecs }, { g: dataEntryG, secs: own(dataEntryG) }] },
        { key: 'work', bn: 'আমার কাজের প্যানেল', en: 'My work panels', list: shown },
        { key: 'sys', bn: 'সিস্টেম', en: 'System', list: [{ g: adminG, secs: adminSecs }] }].map(d => {
        const groups = d.list.filter(x => x.secs.some(sc => sc.items.length))
        if (!groups.length) return null
        return <div key={d.key} className={`ndiv ndiv-${d.key}`} role="group" aria-label={L(d.bn, d.en)}>
          <div className="ndiv-h t" aria-hidden="true">{L(d.bn, d.en)}</div>
          {groups.map(({ g, secs }) => {
          const vis = secs.flatMap(x => x.items)
          if (!vis.length) return null
          if (g.key === OFFICE.key) {
            const active = here.startsWith('/app/office/')
            return <Link key={g.key} to={vis[0].to} className={active ? 'nl active' : 'nl'} aria-current={active ? 'location' : undefined}
              title={L(g.bn, g.en)} onClick={() => setOpen(false)}>
              <Icon name={g.icon} size={16} /><span className="t">{L(g.bn, g.en)}</span>
            </Link>
          }
          const has = vis.some(i => i.to.split('?')[0] === here)
          const isOpen = groupOpen[g.key] ?? (g.key === defaultOpenGroup || has)
          const badge = vis.reduce((a, i) => a + (i.count && !isHeadCount(i.count) ? cnt[i.count] : 0), 0)
          return <div key={g.key} className={`ngrp${isOpen ? ' open' : ''}${has ? ' has-on' : ''}`} data-panel={g.key}>
            <button type="button" className="ngh" aria-expanded={isOpen} title={L(g.bn, g.en)} onClick={() => toggleGroup(g.key, !isOpen)}>
              <span className="gi"><Icon name={g.icon} size={16} />{badge > 0 && !isOpen ? <span className="gdot">{n(badge)}</span> : null}</span>
              <span className="t">{L(g.bn, g.en)}</span>{g.key === hrG.key && cnt.active >= 0 ? <span className="ncount emp-count" title={L('মোট সক্রিয় কর্মী', 'Total active employees')} aria-label={L(`মোট সক্রিয় কর্মী ${n(cnt.active)} জন`, `${cnt.active} active employees`)}>{n(cnt.active)}</span> : null}<span className="chev"><Icon name="chev" size={14} /></span></button>
            <div className="ngi" onClick={() => setOpen(false)}>{secs.map((x, i) => <Fragment key={i}>
              {x.bn && <div className="nsec t">{L(x.bn, x.en)}</div>}{x.items.map(link)}</Fragment>)}</div>
          </div>
          })}
        </div>
      })}
      <div className="side-foot">{L('এই রোল যা খুলতে পারে মেনুতে শুধু সেটাই দেখায়।', 'The menu shows only what your role may open.')}</div>
    </aside>
    <div className={`side-backdrop${open ? ' open' : ''}`} onClick={() => setOpen(false)} />
    <div className="app-main">
      <ViewAsBar onChange={() => setAsRole(true)} />
      <UpdateBar />
      <header className="top no-print">
        <button type="button" className="icon menu-btn" aria-label={L('মেনু', 'Menu')} aria-controls="xzm-main-menu" aria-expanded={open} onClick={() => setOpen(o => !o)}><Icon name="menu" /></button>
        {here !== '/app' && <button className="icon back-btn" aria-label={L('পেছনে', 'Back')} onClick={() => history.length > 1 ? nav(-1) : nav('/app')}><Icon name="back" /></button>}
        <div className="top-title"><b role="heading" aria-level={1}>{title}</b>{subtitle && <span>{subtitle}</span>}</div>
        {canSearch && <form className={`search${mSearch ? ' m-open' : ''}`} role="search" onSubmit={e => { e.preventDefault(); if (q.trim()) { setMSearch(false); nav(`/app/staff/list?q=${encodeURIComponent(q.trim())}`) } }}>
          <Icon name="search" size={16} /><input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={L('কর্মীর নাম, আইডি বা মোবাইল খুঁজুন…', 'Search employee name, ID or mobile…')} aria-label={L('খুঁজুন', 'Search')} />
        </form>}
        <span className="spacer" />
        <WorkHubSelector />
        {quickItems.length > 0 && <button className="quick-btn" aria-label={L('দ্রুত যোগ করুন', 'Quick add')} onClick={() => setQuick(true)}><Icon name="plus" size={22} /></button>}
        {showNodi && <NavLink to="/app/nodi/chat" className="nodi-top-btn" aria-label="নদী AI" title="নদী AI"><NodiAvatar size={30} /></NavLink>}
        {canSearch && <button className="icon search-btn" aria-label={L('খুঁজুন', 'Search')} onClick={() => setMSearch(v => !v)}><Icon name="search" /></button>}
        <div className="rel" ref={pop === 'bell' ? popRef : undefined}>
          <button className="icon" aria-label={totalAlerts > 0 ? L(`নোটিফিকেশন, ${n(totalAlerts)}টি`, `Notifications, ${totalAlerts}`) : L('নোটিফিকেশন', 'Notifications')} aria-expanded={pop === 'bell'} aria-controls="xzm-bell-pop" onClick={() => setPop(pop === 'bell' ? null : 'bell')}><Icon name="bell" />
            {totalAlerts > 0 && <span className="dotn" aria-hidden="true">{n(totalAlerts)}</span>}</button>
          {pop === 'bell' && <div className="top-pop" id="xzm-bell-pop" role="region" aria-label={L('নোটিফিকেশন', 'Notifications')}><div className="hd">{L('অপেক্ষমাণ কাজ', 'Waiting for you')}</div>
            {alerts.length ? alerts.map(([to, c, t, ic]) => <Link key={to} to={to} onClick={() => setPop(null)}><Icon name={ic} size={16} /><span style={{ flex: 1 }}>{t}</span><span className="count">{n(c)}</span></Link>)
              : <div className="muted small" style={{ padding: '6px 10px' }}>{L('এখন কিছু অপেক্ষমাণ নেই', 'Nothing waiting right now')}</div>}
            <><div className="hd nt-hd">{L('নোটিফিকেশন', 'Notifications')}{nt.live && <span className="nt-live" title={L('লাইভ', 'Live')} />}
              {unreadN > 0 && <button className="link small" onClick={() => void markAllRead()}>{L('সব পড়া হয়েছে', 'Mark all read')}</button>}</div>
              {!notes.length && <div className="muted small" style={{ padding: '6px 10px' }}>{L('কোনো নোটিফিকেশন নেই', 'No notifications')}</div>}
              <div className="nt-list">{notes.slice(0, 8).map(x => <button key={x.id} className={`nt-item${x.read_at ? '' : ' new'}`} onClick={() => openNotice(x)}>
                <span className="nt-ic"><Icon name={kindOf(x.kind)[2]} size={15} /></span><span style={{ flex: 1, minWidth: 0 }}><b>{x.title}</b>{x.body && <small>{x.body}</small>}
                <small className="muted">{new Date(x.created_at).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</small></span>{!x.read_at && <span className="nt-dot" />}</button>)}</div>
              <Link to="/app/notifications" className="nt-all" onClick={() => setPop(null)}>{L('সব নোটিফিকেশন দেখুন', 'See all notifications')} →</Link></>
          </div>}
        </div>
        <button className="secondary sm hide-sm" onClick={() => setLang(lang === 'bn' ? 'en' : 'bn')} lang={lang === 'bn' ? 'en' : 'bn'} aria-label={lang === 'bn' ? 'Switch to English' : 'বাংলায় দেখুন'}><Icon name="globe" size={15} />{lang === 'bn' ? 'English' : 'বাংলা'}</button>
        <button className="icon hide-sm" aria-label={L('ডার্ক মোড', 'Dark mode')} aria-pressed={isDark(theme)} onClick={() => setTheme(isDark(theme) ? 'light' : 'dark')}><Icon name="sun" /></button>
        <div className="rel" ref={pop === 'me' ? popRef : undefined}>
          <button className={`avatar-btn${pop === 'me' ? ' on' : ''}`} aria-label={L('প্রোফাইল মেনু', 'Profile menu')} aria-haspopup="menu" aria-expanded={pop === 'me'} onClick={() => setPop(pop === 'me' ? null : 'me')}>
            <MyFace photo={photo} /></button>
          {pop === 'me' && <div className="top-pop me-pop" role="menu" aria-label={L('প্রোফাইল মেনু', 'Profile menu')} onKeyDown={menuKeys}>
            <div className="me-head"><span className="me-av"><MyFace photo={photo} /></span>
              <div style={{ minWidth: 0 }}><b>{name}</b><div className="muted small">{top ? scopeText : L('কোনো রোল নেই', 'No role')}</div></div></div>
            <Link to="/app/me" role="menuitem" onClick={() => setPop(null)}><Icon name="user" size={20} />{L('প্রোফাইল', 'Profile')}</Link>
            <Link to="/app/me/permissions" role="menuitem" onClick={() => setPop(null)}><Icon name="key" size={20} />{L('আমার অনুমতি', 'My Permissions')}</Link>
            <Link to="/app/settings" role="menuitem" onClick={() => setPop(null)}><Icon name="gear" size={20} />{L('সেটিং', 'Setting')}</Link>
            {isSuperAdmin && <button className="mi" role="menuitem" onClick={() => { setPop(null); setAsRole(true) }}><Icon name="shield" size={20} />{L('রোল হিসেবে দেখুন', 'View as a role')}</button>}
            <hr />
            <button className="mi" role="menuitem" onClick={() => void signOut()}><Icon name="out" size={20} />{L('লগআউট', 'Logout')}</button>
          </div>}
        </div>
      </header>
      <div className="scope-bar no-print"><strong>{L('কাজ করছেন:', 'Acting as:')}</strong> {scopeText} <span className="muted">— {L('এর বাইরের তথ্য দেখানো হয় না', 'data outside this scope is not shown')}</span></div>
      <main className="da-main" id="main" tabIndex={-1}>
        <PulsePopup user={user} />
        <div className="da-head"><div><h1 ref={h1Ref} tabIndex={-1}>{title}</h1>{subtitle && <p className="muted">{subtitle}</p>}</div>
          {(actions || hasPlus) && <div className="da-actions no-print">{actions}{hasPlus && <button type="button" className="secondary smart-mobile-action" aria-expanded={quick} onClick={plusTap}><Icon name="plus" size={18} /><span className="smart-mobile-action-label">{pageAct && !quick ? pageAct.label : L('দ্রুত কাজ', 'Quick actions')}</span></button>}</div>}</div>
        {children}
      </main>
    </div>
    {/* the banner and its close button are two separate buttons (a button inside a button cannot be reached by keyboard) */}
    <div className="nt-toast-live sr-only" role="status">{nt.fresh ? `${L('নতুন নোটিফিকেশন', 'New notification')}: ${nt.fresh.title}` : ''}</div>
    {nt.fresh && <div className="nt-toast-wrap no-print">
      <button type="button" className="nt-toast" onClick={() => openNotice(nt.fresh!)}>
        <span className="nt-ic" aria-hidden="true"><Icon name={kindOf(nt.fresh.kind)[2]} size={18} /></span>
        <span className="nt-toast-t"><b>{nt.fresh.title}</b>{nt.fresh.body && <small>{nt.fresh.body}</small>}</span>
        <span className="nt-x-space" aria-hidden="true" /></button>
      <button type="button" className="nt-x" aria-label={L('নোটিফিকেশন বন্ধ করুন', 'Dismiss notification')} onClick={() => clearFresh()}><Icon name="x" size={14} /></button></div>}
    {showNodi && <NavLink to="/app/nodi/chat" className="nodi-fab no-print" aria-label="নদী AI" title="নদী AI"><NodiAvatar size={52} /></NavLink>}
    <nav className="bottom-nav smart-mobile-nav no-print" aria-label={L('প্রধান মেনু', 'Main tabs')}>
      {canOpen('/app') && <Link to="/app" className={smartSection === 'home' && !open ? 'bn-item on' : 'bn-item'} aria-current={smartSection === 'home' && !open ? 'page' : undefined}><Icon name="home" size={22} /><span>{L('হোম', 'Home')}</span></Link>}
      <button type="button" className={open || smartSection === 'work' ? 'bn-item on' : 'bn-item'} aria-expanded={open} aria-controls="xzm-main-menu" onClick={() => { setQuick(false); setOpen(v => !v) }}><Icon name="tasks" size={22} /><span>{L('আমার কাজ', 'My work')}</span></button>
      {canOpen('/app/notifications') && <Link to="/app/notifications" className={smartSection === 'notifications' && !open ? 'bn-item on' : 'bn-item'} aria-current={smartSection === 'notifications' && !open ? 'page' : undefined}><span className="rel"><Icon name="bell" size={22} />{totalAlerts > 0 && <span className="bn-dot" />}</span><span>{L('নোটিফিকেশন', 'Notifications')}</span>{totalAlerts > 0 && <span className="sr-only">{L(`, ${n(totalAlerts)}টি অপেক্ষায়`, `, ${totalAlerts} waiting`)}</span>}</Link>}
      {canOpen('/app/me') && <Link to="/app/me" className={smartSection === 'profile' && !open ? 'bn-item on' : 'bn-item'} aria-current={smartSection === 'profile' && !open ? 'page' : undefined}><Icon name="user" size={22} /><span>{L('প্রোফাইল', 'Profile')}</span></Link>}
    </nav>
    {asRole && <ViewAsPicker onClose={() => setAsRole(false)} />}
    {quick && <div className="sheet-bg quick-bg no-print" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) setQuick(false) }}>
      <QuickSheet sheetRef={quickRef} onClose={() => setQuick(false)} label={L('দ্রুত যোগ করুন', 'Quick add')}>
        <div className="sheet-grab" /><div className="sheet-hd"><b>{L('দ্রুত কাজ', 'Quick actions')}</b><button className="icon" aria-label={L('বন্ধ', 'Close')} onClick={() => setQuick(false)}><Icon name="x" /></button></div>
        <div className="quick-grid">{quickItems.map(x => <Link key={x.to + x.bn} to={x.to} className={`quick-tile t-${x.tone}`} onClick={() => setQuick(false)}>
          <span className="qi"><Icon name={x.icon} size={24} /></span><span>{L(x.bn, x.en)}</span></Link>)}</div>
      </QuickSheet>
    </div>}
  </div>
}

/** The quick-add sheet: a real dialog for keyboard and screen-reader users (focus inside, Tab stays inside, focus returns). */
function QuickSheet({ sheetRef, label, children }: { sheetRef: RefObject<HTMLDivElement | null>; onClose: () => void; label: string; children: ReactNode }) {
  useDialog(sheetRef)   // Esc is already handled by the shell
  return <div className="sheet" role="dialog" aria-modal="true" aria-label={label} ref={sheetRef}>{children}</div>
}
