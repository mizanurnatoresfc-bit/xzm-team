# Role Permission Matrix — Driver, Helper, Loader, Data Entry, Staff

Status: **§3 approved by the owner 2026-12-10**; implemented in `supabase/migrations/20261210130000_worker_role_permission_matrix.sql` (add-only), tested in `supabase/tests/99zzzz_worker_role_permission_matrix.sql`. Not applied to production. Prepared 2026-12-06 on top of PR #343.

## 1. How access actually works today (read from the code)

A worker's screen access comes from three different places. A role's permissions are only one of them:

| Source | What it opens | Who gets it |
|---|---|---|
| **Always-open pages** (`web/src/lib/navAccess.ts` `ALWAYS`) | Home, staff panel, own profile, own accounts, own vehicle (`/app/fleet/mine`), notices, own attendance book, My Workforce | Every login, whatever the role |
| **Assignment checks in SQL** (no role permission) | Vehicle crew (`private.vehicle_is_crew`), own driver trip reports (`driver_id = my_employee_id()`), own fuel requests (read), sorting shift role (`sorting_shift … role in ('loader','sorter','supervisor')`), data-entry team member (`private.data_entry_my_member`) | Whoever is assigned to that vehicle / shift / team |
| **Role permissions** (`role_permissions` → `private.has_permission`) | Work pages and RPCs for managers (`sorting.*`, `data_entry.team.edit`, `hr.*`, `da.*`, `hk.*` …) | The role at that hub / zone |

So a Loader, Driver or Helper whose role has **zero permissions** can already do their own day's work through the assignment checks. That is why the 20 Sorting/Loader logins holding only `staff` lost nothing functionally — but the role is still wrong for reports, the menu, the role-dashboard and every future permission.

## 2. Observed state

| | Production (read-only check in PR #343, 2026-12-06) | Staging (`xzm-team-staging`, checked today) |
|---|---|---|
| `staff` | 1 permission | 2 (`org.hub.view`, `hk.expense.view` from #330) |
| `rider` | 1 permission | 14 |
| `loader` / `driver` / `helper` | exist, **0 permissions** | **role does not exist** |
| `data_entry` | exists, 1 permission | **role does not exist** |
| Data Entry post default | `staff` | — (repo migration says `manager_hisab`, which is not a seeded role) |
| Gaps (login lacks post role) | 18 Commission Rider, 20 Sorting + Loader | 0 (4 test logins only) |

The production roles `loader`, `driver`, `helper`, `data_entry` were made by hand in the Role Builder; no migration creates them. That is drift the owner should decide on (see §5).

## 3. Proposed matrix

Scope column: **H** = given at the employee's hub, **Z** = zone. ✅ = proposed, — = not given, (own) = already works without a permission through an assignment check.

| Permission | Staff | Driver | Helper | Loader | Data Entry | Why |
|---|---|---|---|---|---|---|
| `org.organization.view` | ✅ | ✅ | ✅ | ✅ | ✅ | names in headers |
| `org.hub.view` | ✅ | ✅ | ✅ | ✅ | ✅ | hub names in own pages |
| `hk.expense.view` (submit/see **own** hub expense only) | ✅ | ✅ | — | — | ✅ | #330 already gives staff, rider, driver; a helper/loader spends via the driver or manager |
| `ops.issue.create` | ✅ | ✅ | ✅ | ✅ | ✅ | anyone can report a problem |
| Own vehicle, crew checklist | (own) | (own) | (own) | — | — | `vehicle_is_crew` |
| `sorting.driver.view` / `.create` (others' trip reports) | — | — | — | — | — | own trip report already works via `driver_id = my_employee_id()`; `.create` is for the zone office |
| `sorting.fuel.create` | — | ✅ Z | — | — | — | fuel RPC checks this permission **at zone scope only** (`has_permission(…, zone, null)`). A driver role given at a hub does not pass it; see §5.5 |
| `sorting.fuel.view` | — | — | — | — | — | own requests already readable (`employee_id = my_employee_id()`) |
| `sorting.parcel.view` | — | — | — | ✅ H | — | see the hub's parcel handovers they load |
| `sorting.parcel.create` | — | — | — | — | — | write/receive handovers stays with sorter/supervisor/hub manager; a loader starts dispatch via the shift role (tested in #344) |
| `data_entry.team.edit` | — | — | — | — | — | team leaders only (zone) |
| Data-entry own work (`data_entry_*` RPCs) | — | — | — | — | (own) | `data_entry_my_member` |
| `hr.attendance.*`, `hr.employee.view`, `da.*`, `system.*` | — | — | — | — | — | manager-only |

Escalation check: every permission above is already held by `hub_manager` on staging, so a hub manager can still give these roles (`private.can_assign_role` requires the granter to hold each permission). `sorting.fuel.create` must also be on `zonal_manager`; it is.

## 4. Safe plan for the 18 Rider + 20 Sorting/Loader logins

Built in this branch (`supabase/migrations/20261206160000_designation_role_sync_batch.sql`), on top of #343:

1. **Dry run** (no change): `select * from public.rbac_designation_role_sync_batch();`
   Each grant is really attempted in a sub-transaction and rolled back, so `outcome` (`would_grant` / `refused` + reason) is exactly what an apply would do for the person running it.
2. **Apply one hub first** (pilot): `select * from public.rbac_designation_role_sync_batch('<hub id>', true);` — returns one `run_id`; check the people on that hub log in and see their panel.
3. **Apply the rest**: same call with `p_hub => null`.
4. **Undo** if anything looks wrong: `select public.rbac_designation_role_sync_undo('<run id>', 'reason');` — revokes exactly that run's grants through `user_admin_revoke_role` (permission + escalation checks, audit trail). `staff` roles were never touched, so nobody is locked out.
5. Log: `select * from public.rbac_designation_role_sync_runs();`

Run it as **Super Admin** on production: production `manager` holds only 6 permissions, so a hub manager's dry run will show `refused` for roles above their own permissions. That is the escalation guard working.

Test evidence (local PostgreSQL 16, all migrations): `supabase/tests/99zzz_designation_role_sync_batch.sql` 32/32 PASS — rider + loader + a refused role, dry run leaves no role and no log, hub scope, one refusal does not stop the batch, run log, undo all-or-nothing, rider/anon refused.

## 5. Owner decisions needed (nothing done without approval)

1. ~~Approve the matrix in §3~~ — approved 2026-12-10. The migration seeds `loader`, `driver`, `helper`, `data_entry` with `on conflict (code) do nothing` and adds the permissions — making the hand-made production roles reproducible on staging.
2. Post defaults: Data Entry → `data_entry`, Driver → `driver`, Helper → `helper` (today all `staff`). Fixing a post default creates new gaps; the batch tool above then fixes them the same safe way.
3. Production apply of #343 + this branch, then the dry run → pilot hub → rest → (undo if needed). No production change has been made.
4. Hub transfer: the gap report only checks that the role is held, not that it is held **at the employee's current hub**. A transferred rider keeps the role at the old hub. Recommend a follow-up "wrong hub" report; not changed here because removing a role at the old hub is a revoke, not add-only.
5. **Driver fuel slips need a zone-scope driver role.** The sync tool (#343/#346) gives a post's role at the employee's **hub**; the fuel RPC checks `sorting.fuel.create` at **zone** level, so a hub-scoped driver still cannot write a fuel slip (proved in the matrix test). Options: (a) give sorting-center drivers the `driver` role for their zone by hand (then their other driver permissions — issue report, own-hub expense — also reach every hub of that zone); (b) change the fuel RPC to also accept a grant at the driver's own hub; (c) leave fuel slips with the zone office as today. Not changed without a decision.
6. `hk.expense.view` for staff / driver / data_entry is granted only where that permission exists (it comes with #330). If #330 is merged **after** this migration ran on a database, data_entry will lack it (#330 itself grants staff, rider, driver); re-run the grant line once.

