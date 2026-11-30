# SYS-ROLE-01 — System Role Audit

- **Date:** 2026-11-30 (snapshot taken ~19:20 Asia/Dhaka)
- **Target:** production Supabase `ndgnhvbpmtxrpplgsslz`, repo `main` @ `334a832`
- **Method:** read-only catalog and aggregate queries, Supabase security advisor, repo grep. Nothing was changed in the database or the app.
- **Status:** findings only. No fix is applied; every fix below needs an approved Task ID.

## 1. Verdict

The role engine itself is sound, but the role **data** is in a broken state right now.
Today at 18:58 an untracked SQL statement removed 37 role grants, and the role editor has
wiped the Hub Manager role three times in four days. As a result 203 of the 211 permission
codes the database enforces are held by nobody except the Super Admin.

## 2. Live snapshot

| Role | Type | Permissions | Active users | Scope |
|---|---|---|---|---|
| `super_admin` | system, super | all (implicit) | 1 | global |
| `zonal_manager` | system | 6 | 1 | zone |
| `manager` | custom | 5 | 10 | hub |
| `data_entry` | custom | 1 | 0 (2 revoked) | — |
| `staff` | custom | 0 | 59 | hub |
| `rider` | custom | 0 | 11 | hub |
| `loader` | custom | 0 | 3 | hub |
| `helper`, `driver` | custom | 0 | 0 | — |

Current grants, in full:

- `zonal_manager`: `da.sheet.view`, `hr.attendance.view/create/configure`, `ops.staff_daily.view/edit`
- `manager`: `da.sheet.view`, `hr.attendance.view/create`, `ops.staff_daily.view/edit`
- `data_entry`: `data_entry.team.edit`
- Per-user overrides: one, already revoked.

Other counts: 85 logins, 249 permissions in the catalogue, 193 public tables (all with RLS on),
257 policies, 496 `SECURITY DEFINER` functions in `public`.

## 3. Findings

### F1 — HIGH — 37 role grants deleted by untracked SQL at 18:58 today

`audit_logs` shows `role_permissions DELETE x37` at 2026-11-30 18:58 with no actor (run as SQL,
not from the app). It is in no live migration, no repo migration and no project-control document.

Removed:

- **`zonal_manager` (28):** `hr.employee.view/archive`, `hr.application.view/create/approve`,
  `hr.request.view/create/approve`, `hr.referral.view/edit`, `hr.status.edit`, `hr.transfer.edit`,
  `hr.company_format.view`, `hr.profile_field.configure`, `hr.attendance.edit`,
  `ops.route_plan.view/edit/approve`, `ops.pickup.view/approve/reject`,
  `ops.pickup_as_hub_manager.create`, `ops.pickup_verification.create`, `vehicle.check.view`,
  `zonal.hub_ops.view/create`, `zonal.pulse.manage`, `data_entry.team.edit`
- **`manager` (6):** `hr.attendance.edit`, `ops.pickup.view/approve/reject`,
  `ops.pickup_as_hub_manager.create`, `ops.pickup_verification.create`
- **`rider` (3):** `hr.attendance.view`, `ops.pickup_as_rider.create`, `ops.pickup.view`

This undoes the owner-approved EM-02A grants (2026-11-29), the route-plan and hub-ops grants
(2026-11-27) and the Data Entry admin grant. Expected effect: the Zonal Manager can no longer
open Employee Management, ID applications, requests, transfers, route plans, hub operations,
pulse questions or Data Entry team settings. Not reproduced in a browser in this audit.

**Owner response (2026-11-30, ~19:35 Dhaka):** the owner had this done through a Claude session
rather than the Super Admin panel, and will re-grant each role what it needs later. Nothing is
restored by this audit. Until then the page-level effects above stay in place, and the change
is still not recorded in a migration or in DEPLOYMENT_LOG.

### F2 — HIGH — Role editor and SQL migrations overwrite each other

`role_admin_save` replaces a role's whole permission set with what the editor sends.
The Super Admin's saves removed grants that migrations had just added:

| When (Dhaka) | Who | What |
|---|---|---|
| 11-27 19:15 | Super Admin (editor) | removed `da.sheet.create/view` from `manager` |
| 11-29 14:38 | Super Admin (editor) | removed **all 17** `manager` permissions |
| 11-29 14:40–14:58 | SQL | re-granted the same 17 |
| 11-30 15:49 | Super Admin (editor) | removed **all 17** again |
| 11-30 16:07–16:10 | SQL | granted a different set of 11 |
| 11-30 18:58 | SQL | removed 6 of those (F1) |

There is no single source of truth for "what a role should have". The 10 Hub Managers have
swung between 0, 5, 11 and 17 permissions in two days. Two separate editors also exist
(`web/src/pages/users/Roles.tsx` and `web/src/pages/access/RoleBuilder.tsx`), both calling
the same save.

**Recommend:** owner signs off one role-permission matrix; migrations stop touching
`role_permissions` unless the task names the rows; retire one of the two editors; find out
why a save with nothing ticked was confirmed twice.

### F3 — MEDIUM — 203 of 211 enforced permission codes belong to no role

RLS policies and functions check 211 distinct permission codes (`has_permission` is used in
168 policies and 320 functions). Only 8 are granted to any role. Everything else works for the
Super Admin only. Much of this is the direct result of F1/F2; the rest (`ops.cash`,
`ops.merchant`, `sorting.*`, `office.*`, most `vehicle.*`, `zonal.*`, `system.*`) has no holder
at all, so those modules are Super-Admin-only whether or not that is the intent.

Related catalogue defects:

- `hr.document.verify` and `zonal.hub_ops.defaults` are checked in code but do not exist in
  `permissions`, so they can never be granted from the editor.
- 40 catalogue permissions are not checked anywhere in the database.

### F4 — MEDIUM — Repo cannot rebuild the live role state

- Repo seed (`20261111000200_seed_rbac.sql`) defines 13 system roles (`admin`, `hr_manager`,
  `hub_manager`, `auditor`, …). Live has 9 roles; only `super_admin` and `zonal_manager`
  match. `manager`, `staff`, `rider`, `loader`, `helper`, `driver`, `data_entry` were created
  from the app.
- Live migrations `hk_pickup_role_open_20261130` and `hk04_pickup_role_open_20261130`
  (both insert role grants) are not in the repo. Extends risk R-003.

### F5 — MEDIUM — Dead position-menu subsystem with weak access functions

`menu_items`, `position_menu_access`, `v_user_sidebar`, `is_menu_admin()`,
`log_position_menu_change()`:

- `v_user_sidebar` is a `SECURITY DEFINER` view (advisor level ERROR) and `authenticated`
  holds every privilege on it.
- `is_menu_admin()` and `log_position_menu_change()` are `SECURITY DEFINER` with no
  `search_path`, and executable by `anon`.
- `is_menu_admin()` grants write access by position name `'Zonal Manager'` in any zone, and
  ignores account lock, expiry and role status, unlike the main engine.
- Both filter on `employees.status = 'Active'`; real values are `active` / `resigned`.
  The view returns 0 rows and the position branch never matches.
- The web app does not reference any of these objects. `CURRENT_SYSTEM_MAP.md` already
  lists them as "pending drop".

**Recommend:** drop the subsystem (the open item from XZM-006 / TASK_TRACKER).

### F6 — MEDIUM — Role assignment hygiene

| Check | Result |
|---|---|
| Resigned employees whose login still has an unrevoked role | 2 |
| Non-active profiles with an unrevoked role (blocked at runtime, not cleaned up) | 2 |
| Position "Commission Rider" holding the `manager` role | 1 |
| Commission Riders on `staff` vs on `rider` | 18 vs 10 |
| Sorting + Loader on `staff` vs on `loader` | 21 vs 3 |
| Data Entry position on `staff`; `data_entry` role has no holder | 5 |
| Logins with no employee record (besides Super Admin and Zonal Manager) | 4 (1 `manager`, 1 `rider`, 2 `staff`) |
| Logins that have never signed in | 37 of 85 |
| Roles with no holder and no permissions | `helper`, `driver` |

Because `staff`, `rider` and `loader` all carry zero permissions, the mixed assignment has no
security effect today. It will matter the moment `rider` gets permissions again (it had three
until 18:58).

### F7 — LOW — Platform advisories

- Leaked-password protection is off in Supabase Auth.
- `pg_net` is installed in `public`.
- 486 `SECURITY DEFINER` functions are callable by signed-in users. This is the app's design
  (RPC-only tables). 18 have no inline check; all 18 were read and each delegates to a checked
  helper or returns only non-sensitive settings. The other 468 were pattern-matched, not read.
- Position and duty names are compared as text in 16 functions and role codes in 7
  (`rider`, `staff`, …). Renaming a position or role would silently change access.

## 4. What is working

- RLS is enabled on all 193 public tables. 42 have no policy and are reachable only through
  RPCs, by design. `anon` has table access to `system_settings` only (branding).
- `grants_of` drops grants for inactive, archived, locked or must-change-password accounts,
  for expired or revoked assignments and for inactive roles.
- Escalation guards hold: only the Super Admin can edit role permissions; nobody can assign a
  role carrying a permission they lack at that scope; Zonal Manager must be zone-scoped;
  assignments cannot be re-pointed or deleted; users cannot revoke their own role.
- Audit, guard and no-delete triggers are present on `roles`, `role_permissions`,
  `user_roles` and `user_permission_overrides`. No trigger in the database is disabled.
- Every login has exactly one active role. No expired-but-unrevoked assignment. No hub-scoped
  role points at a hub other than the employee's own.

## 5. Not covered

- No signed-in browser test per role; the page-level effects in F1 are inferred from the grants.
- Frontend route and menu gating (`access.ts`, `navAccess.ts`, `routeAccess.ts`) not reviewed line by line.
- Staging project and the Edge Functions (`admin-users`, `auth-login`) not audited.

## 6. Suggested order of work

1. Owner re-grants what each role needs (F1, owner's own action); record the 18:58 change in DEPLOYMENT_LOG.
2. Owner-approved role-permission matrix, applied by one tracked migration (F2, F3).
3. Clean up assignments (F6) and drop the position-menu subsystem (F5).
4. Bring the two missing live migrations and the live role list into the repo (F4).
5. Turn on leaked-password protection (F7).
