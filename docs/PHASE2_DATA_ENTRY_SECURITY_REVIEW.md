# XZM-TEAM Phase 2 — Read-only Data Entry security review

Checked against Production project metadata and catalog on 29 Nov 2026. Read-only queries only; no SQL writes were run.

## Confirmed observations
- Data Entry application RPCs in public are SECURITY DEFINER, use an empty search_path, and are executable by authenticated but not anon. This is a safer baseline than an implicit search_path, provided all object references remain schema-qualified.
- The current target settings and distribution-mode RPCs call private.data_entry_target_require_zone(), which checks data_entry.team.edit for the hub's zone.
- Both overloads of data_entry_rank_assign() and data_entry_rank_save() also check data_entry.team.edit.
- Current role_permissions data shows data_entry.team.edit is assigned to the Data Entry role. This is broader than a Zonal-Manager-only approval boundary if Data Entry role holders are not intended to administer allocation rules.
- Private Data Entry tables have RLS disabled, but the prior direct privilege audit found no direct SELECT/INSERT/UPDATE grants to anon or authenticated. This is not proof of an exploitable direct-table path; SECURITY DEFINER RPCs remain the primary authorization boundary.
- Private trigger/helper functions include SECURITY DEFINER routines whose catalog EXECUTE privilege appears true for anon through PUBLIC inheritance, while anon lacks USAGE on private schema. Trigger-only functions should still have explicit least-privilege EXECUTE grants reviewed.

## Required security changes before UI integration
1. Define a separate permission such as data_entry.allocation.manage for Basic %, Batch %, member %, and final approval. Do not reuse data_entry.team.edit without an explicit role decision.
2. Grant that permission only to the approved Zonal Manager/admin roles; verify user overrides and zone scope.
3. Add server-side checks to every write RPC; UI hiding is not authorization.
4. Revoke EXECUTE from PUBLIC/anon on trigger-only private functions where direct invocation is unnecessary, preserving trigger execution and testing it.
5. Keep private tables inaccessible directly; do not blindly enable RLS without designing policies and verifying SECURITY DEFINER access paths.
6. Persist immutable allocation snapshots and append-only audit events; include actor, zone, hub, date, input total, all percentages, previous allocation, suggested allocation, approval and revision.
7. Add tests for cross-zone IDs, unauthorized roles, stale revisions, duplicate batch membership, missing percentages, absent staff, and exact parcel reconciliation.

A fresh catalog-wide filter across the application `public` and `private` schemas found only two app-executable SECURITY DEFINER functions without a pinned `search_path`: `public.is_menu_admin()` and `public.log_position_menu_change()`. Both are also anon-executable. All other app-executable SECURITY DEFINER functions in those schemas have a configured search_path (many use the empty path). This narrows the mutable-search-path warnings to the two functions below; it does not replace the broader per-function authorization review.

## Production menu SECURITY DEFINER functions

A fresh read-only definition and trigger check found:

- `public.branding()` is SECURITY DEFINER, already pins an empty search_path, and returns only `system_settings` rows where `is_public=true`. Anonymous EXECUTE appears intentional; leave unchanged.
- `public.is_menu_admin()` is SECURITY DEFINER and currently has no fixed search_path. Its body only returns a boolean based on the caller's own `auth.uid()`, active employee position, or Super Admin role; all table references are schema-qualified. Anonymous EXECUTE is unnecessary. No caller was found in current repo SQL or database function bodies.
- `public.log_position_menu_change()` is SECURITY DEFINER and has no fixed search_path. It is attached only to trigger `trg_pma_log` on `public.position_menu_access`; no direct caller was found. Direct EXECUTE for PUBLIC/anon/authenticated is unnecessary for the trigger's normal operation.

A reviewed but unapplied candidate is `docs/sql/phase2_menu_security_hardening.sql`: pin empty search_path on both functions, revoke anon/PUBLIC from `is_menu_admin` while retaining authenticated EXECUTE, and revoke direct EXECUTE from all app roles on the trigger-only logger. Do not apply until Staging regression testing confirms menu editing and audit-trigger behavior.

## Production sidebar view — high-priority review item

A read-only definition check confirms the Security Advisor warning for `public.v_user_sidebar` is substantive:

- View owner is `postgres`; `reloptions` is null (not marked `security_invoker=true`).
- `authenticated` has SELECT; `anon` does not.
- The view returns `employees.profile_id` as `user_id`, position details, and menu rows for every active employee whose menu item is active and visible.
- The view definition has no `auth.uid()` / current-user filter. Therefore any authenticated caller with view SELECT can potentially enumerate other active users' profile IDs, positions, and visible menu assignments through this view.
- This is a cross-user metadata exposure, not evidence of password or direct employee-record exposure. The Security Advisor warning is valid and should be treated as a high-priority hardening item.
- No matching reference to `v_user_sidebar` was found in the current repository search, and no use appeared in the last 24 hours of available Postgres/PostgREST logs. Log coverage is not a complete proof that no client consumes it.

**Safe remediation decision:** do not alter or revoke this view blindly in Production. First confirm whether any external/legacy client uses it. If it is unused, revoke authenticated SELECT and retire it through a reviewed migration. If it is required, replace direct cross-user access with a self-scoped `security_invoker` view or a dedicated SECURITY DEFINER RPC that filters to `auth.uid()` and checks explicit admin permission for any cross-user query. Validate underlying table RLS and client compatibility in Staging before applying.

## Release gate
Production and Staging migration histories have known divergence, including later Data Entry migrations. Do not run db push or apply a new migration until every live migration is mapped to repository files and a clean staging replay passes. No production changes were made during this review.

## Staging verification — 29 Nov 2026
- Staging project is ACTIVE_HEALTHY on PostgreSQL 17.12. Read-only catalog and advisor checks completed.
- Staging has 166 migration-ledger rows; Production has 168. Their ledgers are not a clean one-to-one match: several consolidated/renamed migrations differ, and Production contains later Data Entry migrations not present in Staging (senior ranks, rank wire split/hotfix, staff week, equal-mode protection, attendance sync, and live shift snapshot). Do not push or replay migrations until the mapping is reconciled.
- Staging's `data_entry.team.edit` permission exists but currently has no role_permissions assignment. Production assigns it to the `Data Entry` role. Therefore Staging is not authorization-parity with Production and cannot validate that role path as-is.
- Staging private Data Entry tables have RLS disabled, but anon has no USAGE on `private` and neither anon nor authenticated has direct SELECT on the inspected private Data Entry tables. This is evidence against direct table access, not proof that every SECURITY DEFINER RPC is safe.
- Staging advisor currently reports 42 RLS-enabled tables with no policies (INFO), `pg_net` in public (WARN), one anon-executable SECURITY DEFINER function (`branding()`, likely intentional but verify), 455 authenticated-executable SECURITY DEFINER functions requiring triage, and leaked-password protection disabled (WARN).
- No authenticated staging RPC/UI end-to-end test was run: this review had no dedicated staging test-user session. No data writes, RPC mutations, migrations, or configuration changes were made.


## Phase 2 remediation work — 29 Nov 2026

The following corrections are prepared on the isolated Phase 2 branch; none have been applied to either Supabase project.

### Permission boundary
- Production confirms `data_entry.team.edit` is assigned to the `data_entry` role. Existing team-management and target RPCs use this permission.
- Do **not** revoke that existing permission as a blanket change: `data_entry_target_save` is a mixed-purpose RPC and removing access may break current workflows.
- A dedicated `data_entry.allocation.manage` permission is specified for future Basic %, Batch %, member %, and final-approval write RPCs. The intended role mapping is `zonal_manager` only; Super Admin retains the existing global-superuser path.
- Every new allocation RPC must resolve the selected hub to its active zone and call `private.has_permission('data_entry.allocation.manage', zone_id, null)`. Client-side visibility is not an authorization control.
- A reviewed SQL candidate is stored at `docs/sql/phase2_data_entry_allocation_security_patch.sql`. It is not a migration and has not been executed.

### Latest permission-role mapping check — 29 Nov 2026
- Production: `data_entry.team.edit` is assigned to the active `data_entry` role. `data_entry.allocation.manage` does not yet exist.
- Staging: `data_entry.team.edit` exists but has no `role_permissions` assignment. `data_entry.allocation.manage` does not yet exist.
- The active `zonal_manager` role exists in Production, but it does not currently receive `data_entry.team.edit` through `role_permissions`. Do not assume the Zonal Manager can use existing team/target RPCs.
- The feature-branch preview is therefore accessible only to Super Admin until the reviewed dedicated permission patch is applied. The patch remains unapplied and must not be applied before migration reconciliation and staging regression tests.

### Staging-only manager-book security check — 29 Nov 2026
- The Staging-only re-released manager-book tables currently contain 1 rules row and zero rows in entries, days, submissions, entry log, absence-photo references, or `attendance_records.source='book'`.
- All five `wf_book_*` tables have RLS enabled. Anon has no direct SELECT/INSERT/UPDATE; authenticated has SELECT only and no direct INSERT/UPDATE. Each table has one SELECT policy.
- The 19 `wf_mb_*` / absence-photo functions inspected use an empty search_path. Public RPCs are executable by authenticated and not anon; private helpers are not executable by either app role directly.
- The `wf_book_rules` SELECT policy is `true` for authenticated, which may be intentional for shared format configuration but should be confirmed. This is a review note, not a confirmed vulnerability.
- Preserve the Staging-only module release and its configuration row until its source, intended users, and page/menu wiring are reviewed.- The feature-branch preview is therefore accessible only to Super Admin until the reviewed dedicated permission patch is applied. The patch remains unapplied and must not be applied before migration reconciliation and staging regression tests.

### Trigger function EXECUTE
- Read-only catalog inspection found three Data Entry trigger-only functions inheriting EXECUTE through PUBLIC: `private.data_entry_member_rank_zone_check()`, `private.data_entry_refresh_on_self_mark()`, and `private.data_entry_refresh_on_shift_report()`.
- The candidate patch revokes direct EXECUTE from PUBLIC, anon, and authenticated for those trigger functions. PostgreSQL trigger invocation does not rely on an application caller having EXECUTE on the trigger function; this still requires staging regression tests before rollout.
- No blanket revocation was made for all private functions. Several private helpers are called by SECURITY DEFINER RPCs and need individual dependency review.

### Staging parity gate
- Current repository contains 151 migration files; the last repository Data Entry migration is `20261128250000_data_entry_shift_control_live_snapshot.sql`.
- Staging and Production ledgers remain 164 and 168 rows respectively. Production contains later Data Entry RPCs that Staging lacks, and the full live-to-repository mapping remains incomplete.
- Therefore no direct SQL patch, `apply_migration`, or `db push` was run. Reconcile every ledger entry and validate a clean disposable/staging replay before applying the candidate patch.
- The read-only check also confirmed Staging lacks `data_entry_distribution_mode_set`, `data_entry_rank_assign`, and `data_entry_rank_save`; it is not yet suitable for authenticated parity testing.

### Current release boundary
- The report-adjustment algorithm is implemented and unit-tested as a pure helper: per-person deltas are capped at ±20, clamped so no suggested allocation is negative, normalized to zero-sum, and deterministically balanced by employee ID. It preserves the previous total exactly.
- The helper is connected only to a local-only UI preview using sample workers and in-memory inputs. The preview does not read live staff data, call Supabase, or persist changes. No allocation RPC, persistent snapshot, approval write, migration, or deployment has been added.


## Corrected live ledger snapshot — 29 Nov 2026 (latest read-only query)

A fresh catalog query supersedes the earlier 164-row Staging count above:
- Production: 168 ledger rows.
- Staging: 166 ledger rows.
- Repository: 151 migration files.
- Exact normalized filename comparison: Production 135 matches / 33 unmatched ledger names / 16 repo-only files; Staging 145 matches / 21 unmatched ledger names / 7 repo-only files. These unmatched groups include known one-to-many and consolidated migrations, so they are not a direct list of missing SQL files.
- Production has seven later Data Entry migrations beyond the three shared base Data Entry migrations: senior ranks, rank wire split, rank hotfix, staff week, equal-mode protection, attendance sync fix, and live shift-control snapshot.
- Staging has an extra `de_report_presence_gate_fix` record plus module-release and EM02/EM04 employee/profile/access migrations not present in Production. These differences must be mapped to source files and object fingerprints before any replay.

Read-only object comparison confirms:
- Production has `public.data_entry_ranks` and `rank_id` on `public.data_entry_team_members`; Staging does not.
- Production exposes `data_entry_rank_save`, `data_entry_rank_assign`, and `data_entry_distribution_mode_set`; Staging does not.
- The Production and Staging `private.data_entry_target_snapshot` definitions differ.
- Production `public.data_entry_shift_control` computes its snapshot live; Staging still reads the latest cached snapshot. Their function hashes differ.
- `public.data_entry_shift_action` also differs: Production requires the latest target-run snapshot to show attendance `present`, `late`, or `half_day`; Staging rejects a report if `private.wf_leave_on(employee_id, p_day)` returns a leave record. A reconciled function must enforce both guards.

**Decision:** Staging is not a safe target for blind replay. Do not apply the seven Production Data Entry migrations or the permission patch until the extra Staging changes are mapped and a disposable clean replay plus regression tests pass. This is a release blocker, not a reason to modify Production directly.
