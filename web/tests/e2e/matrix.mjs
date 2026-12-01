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
  // staff: closed — the archive needs one of the register-book permissions (REGISTER_ANY, navAccess.ts); staff holds none
  //        (staging run, 1 Dec 2026: "অনুমতি নেই")
  { path: '/app/registers', note: 'HK-01 main register archive: book readers only, own hub only',
    staff: { expect: 'closed' },
    hub_mgr: { expect: 'open', hideHubs: otherHubs } },

  // staff: closed — the HK-02 writing page needs hr.attendance.view (navAccess.ts); staff sees the own book at /app/attendance
  { path: '/app/hub-registers/attendance', note: 'HK-02: hub manager writes',
    staff: { expect: 'closed' },
    hub_mgr: { expect: 'open', write: true, saveLabel: SAVE } },

  // staff: open — the HK-04 page is always open (ALWAYS in navAccess.ts); a staff member on pickup duty writes there (A7)
  { path: '/app/hub-registers/pickup-return', note: 'HK-04: rider and staff on duty submit, manager reviews',
    staff: { expect: 'open', hideHubs: otherHubs },
    hub_mgr: { expect: 'open', hideHubs: otherHubs } },

  // Data Entry team pages need data_entry.team.edit (navAccess.ts), not only team membership: closed for 4@ and 3@
  // (PR #304 known mismatch 2, confirmed on staging 1 Dec 2026)
  ...['live', 'team', 'work', 'performance'].map(p => ({
    path: `/app/data-entry/${p}`, note: 'Data Entry team pages: data_entry.team.edit only',
    staff: { expect: 'closed' },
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
