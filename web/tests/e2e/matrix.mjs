// Who may open what. One row per page; one column per role.
//   open   = the page must render
//   closed = the page must NOT render (a "no access" notice or a redirect away are both fine)
// Extra checks per cell:
//   hideHubs = these hub names must not appear on the page (the page is filtered to the user's own hub)
//   write    = true: the Save button must be shown; false: it must not be (never pressed)
// Columns: staff 4@, hub_mgr 3@, zonal 2@, super_admin 1@, rider 5@ (lib.mjs ACCOUNTS). A missing cell = not checked.
import { HUBS } from './lib.mjs'

const otherHubs = [HUBS.sameZone, HUBS.otherZone]
const SAVE = 'সেভ করুন'   // the hub manager's daily register "Save" (pages/workforce/FinalSheet.tsx); HK-02 merged into /app/attendance (#420)

const all = (cell) => ({ staff: cell, hub_mgr: cell, zonal: cell, super_admin: cell, rider: cell })
const zoneHide = [HUBS.otherZone]   // a zonal manager sees the hubs of the own zone only

export const MATRIX = [
  // Staff (4@) and rider (5@) hold no register-book permission on staging (REGISTER_ANY, lib/navAccess.ts), so the
  // archive stays closed for them. Opening it for them is a permission change for the owner, not a test change.
  { path: '/app/registers', note: 'HK-01 landing: roles with a register-book permission, own hub (zonal: own zone)',
    staff: { expect: 'closed' }, rider: { expect: 'closed' },
    hub_mgr: { expect: 'open', hideHubs: otherHubs }, zonal: { expect: 'open', hideHubs: zoneHide }, super_admin: { expect: 'open' } },

  // The old HK-02 address needs hr.attendance.view (lib/navAccess.ts pagePermissions) and redirects to the hub's daily
  // register on /app/attendance (#420); staff and rider give their SFC report on /app/attendance?view=me instead.
  // The old address itself is only a redirect now, so the hub manager's write check runs on the one attendance page.
  { path: '/app/hub-registers/attendance', note: 'HK-02 address: redirect only; staff/rider have no hr.attendance.view',
    staff: { expect: 'closed' }, rider: { expect: 'closed' } },
  { path: '/app/attendance?view=hub&tab=final', note: 'the one attendance page (#420): hub manager checks, corrects and saves the daily register',
    hub_mgr: { expect: 'open', write: true, saveLabel: SAVE, orLocked: 'সাবমিট হয়েছে — খাতা লক' } },   // today's register may already be submitted by an earlier run

  // pickup-return is on the ALWAYS-open list (lib/navAccess.ts): the page opens for everyone and shows the entry boxes
  // only to someone on duty, so for staff the page renders (it must not show other hubs).
  { path: '/app/hub-registers/pickup-return', note: 'HK-04: rider submits, manager + zonal review',
    staff: { expect: 'open', hideHubs: otherHubs }, rider: { expect: 'open', hideHubs: otherHubs },
    hub_mgr: { expect: 'open', hideHubs: otherHubs }, zonal: { expect: 'open', hideHubs: zoneHide }, super_admin: { expect: 'open' } },

  // Data Entry pages need data_entry.team.edit (lib/navAccess.ts) — heads and zonal. A worker (4@) gets the
  // Data Entry card on the staff panel instead, so the pages stay closed for staff.
  ...['live', 'team', 'performance', 'settings'].map(p => ({
    path: `/app/data-entry/${p}`, note: 'Data Entry: team heads / zonal',
    staff: { expect: 'closed' }, hub_mgr: { expect: 'closed' }, rider: { expect: 'closed' },
    zonal: { expect: 'open' }, super_admin: { expect: 'open' } })),

  { path: '/app/staff/list', note: 'Hub manager: own hub; zonal: own zone',
    hub_mgr: { expect: 'open', hideHubs: otherHubs }, zonal: { expect: 'open', hideHubs: zoneHide },
    super_admin: { expect: 'open' }, rider: { expect: 'closed' } },

  // EM-358: Employee ID & Files Management. Opens with hr.application.create / hr.request.approve / hr.company_format.view
  // (lib/navAccess.ts ID_FILES, nested pages included): Hub Manager, Zonal Manager, Super Admin. Staff and Rider hold none of them.
  ...['/app/employee/id-files', '/app/employee/id-files/files', '/app/employee/id-files/new'].map(path => ({
    path, note: 'EM-358 ID & Files: managers + zonal + super_admin; staff / rider closed',
    staff: { expect: 'closed' }, rider: { expect: 'closed' },
    hub_mgr: { expect: 'open', hideHubs: otherHubs }, zonal: { expect: 'open', hideHubs: zoneHide }, super_admin: { expect: 'open' } })),

  ...['/app/zonal', '/app/zonal/hub-ops', '/app/zonal/requests'].map(path => ({
    path, note: 'Zonal pages: zonal + super_admin only',
    ...all({ expect: 'closed' }), zonal: { expect: 'open' }, super_admin: { expect: 'open' } })),

  // Module & menu control (issue #159). There is no /app/module-control route; the live pages are the menu editor
  // (system.settings.configure) and the role × menu matrix (system.role.edit).
  ...['/app/menu', '/app/menu-roles'].map(path => ({
    path, note: 'Module / menu control: Super Admin only',
    ...all({ expect: 'closed' }), super_admin: { expect: 'open' } })),
]
