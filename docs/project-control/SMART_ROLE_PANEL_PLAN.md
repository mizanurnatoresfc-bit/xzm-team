# XZM TEAM — Smart role panels (owner direction, 2026-12-14 BDT)
Use the existing role dashboards, staff panel, data entry, fleet and sorting modules. No new permission grants, new roles, database changes, invented metrics or parallel edits to Claude's #404 files. Existing Super Admin layout configuration stays authoritative. Designation is a label, never an authorization mechanism.

## Release sequence
1. Manager and Zonal: permission-filtered quick work links, readable error/retry, existing approval inbox first. Keep user-selected view and existing role layout.
2. Rider: existing RiderToday and RiderSendCard, attendance, assigned routes, pickup/return, pending/correction; coordinate #345, #366 and #404 before edits.
3. Hub CC and Data Entry: existing issues, assigned work, targets, verified counts, reports; confirm actual designation and duties before assigning layout. Use existing data-entry staff hero.
4. Driver / Helper / Auto Driver: reuse fleet/sorting, trips, assigned vehicle, fuel, service and reports per grants. Coordinate #401/#406; khoraki not enabled until single-posting backend rule and verified tests.
5. Sorter / Loader: existing sorting assignment, route and load/unload report, assigned duties only.
6. Shared attendance, leave, personal accounts, allowed expense category, issues and notifications. Multiple authorized duties on one account; no extra privileges.

## Acceptance
- Demo hub role tests: Rider, Manager, Zonal and Super Admin, then Hub CC, Data Entry, Driver, Helper, Auto Driver, Sorter, Loader using authorized synthetic profiles. Scope hub/zone and role grants, menu unavailable fail-closed, no privileged links or invented values.
- Mobile 320/360/390px, desktop, light/dark, keyboard/focus and no horizontal scroll. Real Android WebView/device test; don't claim native APK release from a web build.
- All dashboard figures must come from real approved/assigned records; distinguish pending, returned, approved, not submitted, unavailable. Drill-down to names/status and applicable scope only after data contract verified. No made-up percentage.
- No main merge until exact-head Website and Release Gate pass, independent audit and owner approval; staging 503 and browser regression still block applicable releases.
- This first PR adds Manager/Zonal quick links and retry only. Other panels are planned, not completed.

## Future changes — configuration first
- Existing Super Admin Role Dashboards (/app/role-dashboards) sets default self/hub/zone view, existing dashboard card order and Staff sections. Existing Menu Editor (/app/menu) sets shared names/icons/order/visibility; role-specific page lists and permissions remain independent.
- New Manager/Zonal workbench actions now read the same menu item overrides via a central typed catalogue (web/src/lib/smartRoleWorkbench.ts). Existing editor-listed actions follow their configured name, icon, order and hidden state; the attendance query uses the canonical attendance key. Menu order is saved within menu sections; the workbench uses those positions with stable defaults, not a new per-role ordering editor. Some shortcuts (e.g. special register entry) may not be listed in the editor and remain catalogue defaults.
- A genuinely new function needs an implemented route, permission contract, appropriate data scope, one catalogue entry, regression test and approved release. No free-form URL or executable configuration; no permission granted by display configuration. New role/position mapping must use existing authorized admin workflow.
- Proposed next enhancement, not implemented: per-role workbench selection/order via existing Role Dashboards, preview/publish with version history and rollback. Design separately after current release, use existing schema where safe, coordinate backend and backup before any schema change. Mandatory duties cannot be hidden to bypass operational requirements.
- Automated nav regression added for label/icon/order, hidden item, restricted page list and menu unavailable. CI pending.
