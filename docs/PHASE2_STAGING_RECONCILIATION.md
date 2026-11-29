# XZM-TEAM — Staging / Production migration reconciliation

**Read-only snapshot:** 29 Nov 2026  
**Status:** Blocked — no database changes made.

## Ledger counts

| Source | Migration rows / files |
|---|---:|
| Production `supabase_migrations.schema_migrations` | 168 |
| Staging `supabase_migrations.schema_migrations` | 166 |
| Repository `supabase/migrations/` | 151 |

A fresh filename comparison (strip the repository's leading 14-digit timestamp, then compare names) found:
- Production: 135 exact normalized filename matches, 33 ledger names without a repository filename match, and 16 repository files without a Production ledger name match.
- Staging: 145 exact normalized filename matches, 21 ledger names without a repository filename match, and 7 repository files without a Staging ledger name match.

**Correction:** this supersedes the earlier 128-match / 38-unmatched estimate. The exact lists and candidate consolidation groups are documented in [PHASE2_EXACT_MIGRATION_LEDGER_MAPPING.md](./PHASE2_EXACT_MIGRATION_LEDGER_MAPPING.md). Filename similarity is not proof of SQL equivalence; unmatched names are not automatically missing migrations.

## Data Entry schema delta

| Object | Production | Staging |
|---|---|---|
| `public.data_entry_ranks` | Present | Missing |
| `public.data_entry_team_members.rank_id` | Present | Missing |
| `public.data_entry_rank_save` | Present | Missing |
| `public.data_entry_rank_assign` | Present | Missing |
| `public.data_entry_distribution_mode_set` | Present | Missing |
| `public.data_entry_staff_week` | Present | Missing |
| `private.data_entry_target_snapshot` | Newer rank/equal-mode/attendance-evidence version | Earlier smart-target version |
| `public.data_entry_shift_control` | Computes live snapshot | Reads latest cached snapshot |\n| `public.data_entry_shift_action` report gate | Requires latest snapshot attendance in `present` / `late` / `half_day` | Rejects when `wf_leave_on(employee_id, p_day)` finds leave |

Read-only function fingerprints confirm that `private.data_entry_target_require_zone(uuid)` is identical in both environments, but `private.data_entry_target_snapshot(uuid,date)`, `public.data_entry_shift_control(uuid,date)`, and `public.data_entry_shift_action(uuid,date,text,jsonb)` differ. The current hashes are: target_require_zone `3476506ea08dc96a362e1c6f373e0405` in both; target_snapshot Production `aec4553d4909fbb503baeb823fbb0fa9` / Staging `5fb84efae80241cce23068b965d84f76`; shift_control Production `acb848f9d73052eb237f596514a6cb8c` / Staging `f1aafd4c1e598fa859cd9bdb40035c1a`; shift_action Production `e5a1eeedaf3bea1aa1bdfe2a45052d7d` / Staging `4aa1a725631907f03509f6a5cd61edfa`. Production's snapshot includes current-day self-mark and submitted-report attendance evidence plus rank/equal-mode behavior. Staging's snapshot is older. Production shift-control calculates a fresh snapshot; Staging reads the most recent cached run.

Production's later Data Entry migration sequence in the repository is:
1. `20261128190000_data_entry_senior_ranks.sql`
2. `20261128200000_data_entry_rank_wire_split.sql`
3. `20261128210000_data_entry_rank_hotfix.sql`
4. `20261128220000_data_entry_staff_week.sql`
5. `20261128230000_data_entry_r2b_equal_mode_protection.sql`
6. `20261128240000_data_entry_attendance_sync_fix.sql`
7. `20261128250000_data_entry_shift_control_live_snapshot.sql`

Staging also contains `de_report_presence_gate_fix` and module-release / EM02 / EM04 migrations that do not appear in Production's ledger or repository filenames. The seven-file Production sequence cannot be assumed safe to replay over those Staging-specific changes. A fresh read-only function-definition comparison identifies the current behavior difference: Staging `public.data_entry_shift_action` rejects a report when `private.wf_leave_on(employee_id, p_day)` returns a leave record; Production instead requires the latest `data_entry_target_runs` snapshot to show attendance `present`, `late`, or `half_day`. These are distinct guards. The reconciled function must preserve both leave exclusion and current attendance evidence rather than overwriting either behavior.

## Additional object-level divergence found

A read-only catalog comparison explains several candidate consolidation groups and identifies one material Staging-only re-release:

- Vehicle Ops: both projects retain `vehicle_hubs`, `vehicle_requisitions`, and `vehicle_day_logs`; `vehicle_requisition_events` and several legacy vehicle functions are absent in both. The repository `20261123000100_cleanup_unused.sql` explicitly drops those objects, so their absence is expected after cleanup.
- Hub Issues: all five tables (`issues`, `issue_events`, `hub_posts`, `hub_post_reactions`, `hub_post_seen`) remain in both. `private.can_see_issue` is absent in both because the cleanup migration explicitly drops it.
- Work Focus / Zonal Hub Transfer: the four functions named in the two candidate repository files are present in both projects.
- Workforce Attendance: all table/function names extracted from `20261117010000_workforce_attendance.sql` are present in both projects.
- Workforce Manager Book: Production has only `public.wf_book_windows` and zero `wf_mb_*` functions. Staging has five additional `wf_book_*` tables and 19 `wf_mb_*` functions, plus `wf_absence_photo(s)`. Both ledgers include the original manager-book migration and its drop migration, but Staging additionally records `module_release_workforce_manager_book` after the drop. Its SQL is not in the repository.

**Staging safety consequence:** the manager-book re-release is a real schema difference, not just a filename mismatch. Preserve those Staging tables/functions and any data until the module-release SQL and its current usage are reviewed. Do not rerun `drop_workforce_manager_book` or assume its earlier “empty tables” check still applies. The Staging manager-book tables currently contain 1 rules row and 0 rows in entries, days, submissions, entry log, absence-photo references, or `attendance_records.source='book'`. All five manager-book tables have RLS enabled; anon has no direct SELECT/INSERT/UPDATE, authenticated has SELECT only (no direct INSERT/UPDATE), and each table has one SELECT policy. The public `wf_mb_*` and absence-photo RPCs use an empty search_path, are executable by authenticated, and are not executable by anon. The `wf_book_rules` SELECT policy is `true` for authenticated, so its intended global-read scope should be confirmed before any future rollout. These findings do not authorize deleting or changing the Staging-only module.

The exact object-level observations are documented in [PHASE2_EXACT_MIGRATION_LEDGER_MAPPING.md](./PHASE2_EXACT_MIGRATION_LEDGER_MAPPING.md).

## Production-only schema objects identified

The current schema comparison also shows three material Production-only features:

1. `public.route_day_plans.ai_plan` exists only in Production. Its source migration name is `add_ai_plan_to_route_day_plans`, but no matching SQL file is in the repository. Preserve the column and recover its source.
2. `public.v_user_sidebar` exists only in Production. It is a SECURITY DEFINER view owned by postgres, readable by authenticated (not anon), and its definition exposes active users' profile IDs, positions, and menu rows without an `auth.uid()` filter. This is a cross-user metadata exposure; see the high-priority security review. Do not blindly revoke or replace it before confirming consumers.
3. The Production hub-register feature exists as `private.wf_hub_register_submissions`, `private.wf_hub_register_source`, `public.wf_hub_register_status`, and `public.wf_hub_register_submit`; Staging has none of these objects. The private table has RLS and no direct app-role table grants. Its public SECURITY DEFINER RPCs use an empty search_path, deny anon EXECUTE, and check hub-scoped `ops.staff_daily.view` / `ops.staff_daily.edit` permissions. The migration source is not in the repository. Do not treat the Staging `module_release_hub_workflows` entry as equivalent; the current Staging catalog does not contain these RPCs.

The role-menu RPCs `public.role_menu_list/save` have identical definitions in both projects, and `private.is_self_employee(uuid)` has identical logic (line-ending-only hash difference). Employee RLS policies are also identical. These findings partially explain live-only ledger names but do not replace source recovery.

## Full public/private object inventory and Staging-only security checks

A fresh read-only inventory compared base tables, views, and function signatures in `public` and `private`:

- Production: 1,021 objects.
- Staging: 1,086 objects.
- Production-only: 37 objects.
- Staging-only: 65 objects.

This inventory excludes column-level differences, indexes, constraints, triggers, policies, grants, and role assignments; it is not a complete schema diff. The exact object lists are in the audit working data and the notable deltas above.

Staging-only security checks:
- The four `private.release_*` tables have RLS enabled and no direct anon/authenticated SELECT/INSERT/UPDATE privileges or policies.
- The public `module_release_*` SECURITY DEFINER RPCs use an empty search_path and are not anon-executable. Admin/history/save operations check `auth.uid()` and `private.is_super_admin()`; module access checks `private.release_api_allowed`; evidence recording is not executable by anon/authenticated.
- `public.company_sheet_versions` has RLS enabled, no anon access, authenticated SELECT only, and no direct INSERT/UPDATE. Its SELECT policy is scoped through the parent `company_sheets` row, whose read policy checks `private.can_company_format()` for the relevant zone.
- A catalog filter found no app-executable SECURITY DEFINER function in Staging's public/private schemas without a pinned search_path. This is a positive configuration result, not a substitute for authorization testing.

## Required safe reconciliation

1. Map every unmatched ledger row to a repository migration, verified consolidated/split group, or documented live-only patch.
2. For each affected object, compare table columns/constraints/indexes, function definitions, triggers, grants, RLS and policies between both projects.
3. Inspect the Staging-only report-presence guard and EM02/EM04 changes as independent Staging deltas; preserve them until reviewed.
4. Replay the complete repository history on a disposable Postgres 16 database using `scripts/test-db.sh`.
5. Reconcile Staging with reviewed additive migrations only, then verify function hashes, permission mappings, trigger behavior and authenticated workflows.
6. Only after Staging passes should Production rollout be considered separately with explicit approval.

## Explicit non-actions

- No `db push`, `apply_migration`, SQL write, role grant, permission change, merge or deployment was run.
- Do not treat unmatched names as missing SQL files without object-level evidence.
- Do not copy Production's migration ledger into Staging or edit migration history to make counts match.
