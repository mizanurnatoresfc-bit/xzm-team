// Who may open what. One row per page; one column per role.
//   open   = the page must render
//   closed = the page must NOT render (a "no access" notice or a redirect away are both fine)
// Extra checks per cell:
//   hideHubs = these hub names must not appear on the page (the page is filtered to the user's own hub)
//   write    = true: the Save button must be shown; false: it must not be (never pressed)
// PR 1 covers staff and hub_mgr. Zonal, super_admin and rider columns come in the follow-up PRs.
import { HUBS } from './lib.mjs'

const otherHubs = [HUBS.sameZone, HUBS.otherZone]
const SAVE = 'খসড়া সংরক্ষণ'   // HK-02 "Save draft" (pages/hub/HK02Attendance.tsx)

export const MATRIX = [
  { path: '/app/registers', note: 'HK-01 landing: every role, own hub only',
    staff: { expect: 'open', hideHubs: otherHubs },
    hub_mgr: { expect: 'open', hideHubs: otherHubs } },

  { path: '/app/hub-registers/attendance', note: 'HK-02: manager writes, others read',
    staff: { expect: 'open', write: false, saveLabel: SAVE },
    hub_mgr: { expect: 'open', write: true, saveLabel: SAVE } },

  { path: '/app/hub-registers/pickup-return', note: 'HK-04: rider submits, manager reviews',
    staff: { expect: 'closed' },
    hub_mgr: { expect: 'open', hideHubs: otherHubs } },

  // Data Entry: only data_entry_team_members. 4@ (DEMO Staff) is a member; 3@ is not.
  ...['live', 'team', 'work', 'performance'].map(p => ({
    path: `/app/data-entry/${p}`, note: 'Data Entry: team members only',
    staff: { expect: 'open' },
    hub_mgr: { expect: 'closed' } })),

  { path: '/app/staff/list', note: 'Hub manager sees own hub only',
    hub_mgr: { expect: 'open', hideHubs: otherHubs } },

  ...['/app/zonal', '/app/zonal/hub-ops', '/app/zonal/requests'].map(path => ({
    path, note: 'Zonal pages: zonal + super_admin only',
    staff: { expect: 'closed' },
    hub_mgr: { expect: 'closed' } })),

  // NOTE: no /app/module-control route exists yet (App.tsx); an unknown address redirects, so this row passes as "closed".
  // Replace it with the real Module Control address (/app/access, /app/menu or /app/menu-roles?) once the owner confirms.
  { path: '/app/module-control', note: 'Super Admin only',
    staff: { expect: 'closed' },
    hub_mgr: { expect: 'closed' } },
]

// Next PRs (accounts already in lib.mjs ACCOUNTS; add a column per row, then ROLES=zonal,super_admin,rider):
//   zonal       (2@xzm.com) — /app/zonal/* open; registers/staff list show own-zone hubs only (HUBS.otherZone hidden);
//                             HK-04 open for review; /app/module-control closed
//   super_admin (1@xzm.com) — everything open, including /app/module-control
//   rider       (5@xzm.com) — HK-04 open with the submit form; zonal, data entry, staff list, module control closed;
//                             /app/staff shows the RD-UI-SMART rider block (section.rt)
