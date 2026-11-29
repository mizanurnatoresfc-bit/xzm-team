# XZM-TEAM Phase 2 — Exact migration ledger mapping

**Read-only reconciliation snapshot:** 29 Nov 2026  
**Scope:** Production, Staging, and repository migration filenames  
**Safety:** No database writes, migration application, ledger edits, or deployments performed.

## Corrected filename comparison

A fresh comparison of the live ledger rows against the current feature-branch `supabase/migrations/` filenames was performed by removing a leading 14-digit timestamp from repository filenames and comparing the remaining names.

| Source | Count |
|---|---:|
| Production ledger rows | 168 |
| Staging ledger rows | 166 |
| Repository migration files | 151 |
| Production names matching a repository filename after normalization | 135 |
| Production ledger names with no exact normalized filename match | 33 |
| Repository files with no exact normalized Production ledger name | 16 |
| Staging names matching a repository filename after normalization | 145 |
| Staging ledger names with no exact normalized filename match | 21 |
| Repository files with no exact normalized Staging ledger name | 7 |

**Correction to the earlier reconciliation note:** the previous 128-name figure is superseded by this fresh 135/145 comparison. The current counts above are based on the exact rows and branch file list retrieved for this report. Filename matches do not prove that the SQL contents are identical, and unmatched names do not prove a missing schema change.

## Production ledger names without an exact repository filename

These names exist in Production but do not match a repository filename after timestamp normalization:

```text
vehicle_ops_index
vehicle_ops_a
probe_delete
probe_alter
vehicle_ops_b1a
vehicle_ops_b2
vehicle_ops_c
vehicle_ops_d
vehicle_ops_fix_log_list
hub_issues_a_tables
hub_issues_b_helpers_rls
hub_issues_c_workflow
hub_issues_d_panels_group
hub_issues_e_storage
work_focus_and_zonal_hub_transfer
fleet_office_kinds
workforce_attendance_a
workforce_attendance_b1
workforce_attendance_b2
workforce_manager_book_a
workforce_manager_book_b
workforce_manager_book_c
workforce_manager_book_d
add_ai_plan_to_route_day_plans
staff_self_employee_scope
role_based_menus
role_sidebar_menu_system
hub_registers_pending_release
manager_hub_registers
hub_registers_fixes_and_duties
hub_registers_fixes_part2
hub_registers_duty_lock
hub_registers_fk_indexes
```

## Repository files without an exact Production ledger name

```text
20261115001000_vehicle_ops
20261115001200_hub_issues
20261115001600_work_focus
20261115001700_zonal_hub_transfer
20261117010000_workforce_attendance
20261122001100_workforce_manager_book
20261124000200_att_versions_windows
20261124000300_staff_work_profile
20261125000500_list_tools_permission
20261126140000_daily_register_own_month
20261127013000_staff_pending_snapshots
20261127014500_pending_manager_review
20261127020000_pending_month_report
20261119020000_zone_group_and_contact
20261119030000_route_settings
20261119040000_route_places
```

## Staging ledger names without an exact repository filename

```text
20261128062647_module_release_control
20261128070000_module_release_expansion
20261128070100_module_release_expansion_batch_2
module_release_demo_hub_fix
module_release_expansion_batch_3
module_release_accounts_sessions
module_release_operations
module_release_accounts_sheet_tools
module_release_accounts_shared_edit
module_release_accounts_workflow
module_release_sheet_start_and_fleet_checks
module_release_hub_workflows
module_release_workforce_manager_book
isolate_staging_push_delivery
de_report_presence_gate_fix
em02_employee_management
em02a_employee_permissions
em02a_manpower_scope_and_zonal_request_create
em04_company_format_actions
em04b_dynamic_profile_formats
em04b_access_contract_manage_flags
```

## Candidate consolidation groups — not yet content-verified

The names suggest these likely consolidation/split relationships. They are **candidates only**, not safe replay mappings:

| Production ledger group | Candidate repository file(s) |
|---|---|
| `vehicle_ops_index`, `vehicle_ops_a`, `vehicle_ops_b1a`, `vehicle_ops_b2`, `vehicle_ops_c`, `vehicle_ops_d`, `vehicle_ops_fix_log_list` | `20261115001000_vehicle_ops.sql` |
| `hub_issues_a_tables` through `hub_issues_e_storage` | `20261115001200_hub_issues.sql` |
| `work_focus_and_zonal_hub_transfer` | `20261115001600_work_focus.sql` and `20261115001700_zonal_hub_transfer.sql` |
| `workforce_attendance_a`, `workforce_attendance_b1`, `workforce_attendance_b2` | `20261117010000_workforce_attendance.sql` |
| `workforce_manager_book_a` through `workforce_manager_book_d` | `20261122001100_workforce_manager_book.sql` |

The following remain unassigned pending object-level evidence: `probe_delete`, `probe_alter`, `fleet_office_kinds`, `add_ai_plan_to_route_day_plans`, `staff_self_employee_scope`, `role_based_menus`, `role_sidebar_menu_system`, and the hub-register group. No migration should be marked reconciled solely from similar names.

## Data Entry object comparison

Read-only `pg_get_functiondef` checks found:

| Object | Production | Staging |
|---|---|---|
| `private.data_entry_target_require_zone(uuid)` | Hash `3476506ea08dc96a362e1c6f373e0405` | Same hash |
| `private.data_entry_target_snapshot(uuid,date)` | Hash `aec4553d4909fbb503baeb823fbb0fa9` | Hash `5fb84efae80241cce23068b965d84f76` |
| `public.data_entry_shift_control(uuid,date)` | Hash `acb848f9d73052eb237f596514a6cb8c` | Hash `f1aafd4c1e598fa859cd9bdb40035c1a` |\n| `public.data_entry_shift_action(uuid,date,text,jsonb)` | Hash `e5a1eeedaf3bea1aa1bdfe2a45052d7d` | Hash `4aa1a725631907f03509f6a5cd61edfa` |

The Production target snapshot includes current-day attendance evidence from self-marks and submitted shift reports, rank-aware capacity, and the newer equal-distribution behavior. The Staging snapshot is an earlier version: it does not include the same self-mark/report-presence attendance fallbacks or rank-aware calculation. Production's shift-control RPC computes a fresh snapshot on each read; Staging's RPC reads the latest cached target-run snapshot. The report-submission function also diverges: Production enforces latest-snapshot attendance evidence, while Staging enforces leave exclusion via `private.wf_leave_on`. Preserve both checks in any reconciled version.

The Staging-only `de_report_presence_gate_fix` is not present in the repository migration filenames. Although the original migration SQL is not available from the ledger, its current effect can be identified by comparing `public.data_entry_shift_action`: Staging rejects a report if `private.wf_leave_on(employee_id, p_day)` returns a leave record. Production's current function instead requires the latest `data_entry_target_runs` snapshot to show attendance `present`, `late`, or `half_day`. These are different protections. A reconciled implementation must preserve both the leave exclusion and the current attendance-evidence gate; do not overwrite either by blindly replaying the Production sequence.

The identical `data_entry_target_require_zone` hash confirms that this one helper is aligned; it does not establish full Data Entry authorization parity. The permission-role assignments and all RPC entry points still require separate review.

## Object-level follow-up — read-only catalog comparison

The six candidate repository migration files were compared against current Production and Staging catalog object names. This is object-name evidence, not a complete SQL-body equivalence proof.

| Candidate group | Current catalog observation | Reconciliation result |
|---|---|---|
| Vehicle Ops: `20261115001000_vehicle_ops.sql` | Both projects retain 3 of the 4 created tables; `vehicle_requisition_events` is absent. Several legacy vehicle functions are absent in both. | The repository `20261123000100_cleanup_unused.sql` explicitly drops `vehicle_requisition_events` and legacy vehicle functions including `vehicle_day_list`, `vehicle_history`, `vehicle_log_list`, `vehicle_log_remove`, `vehicle_log_to_sheet`, `vehicle_pending`, `vehicle_requisition_list/submit/update`, `vehicle_set_hubs`, `private.vehicle_helper`, `private.vehicle_notify_crew`, and `private.vehicle_req_can_decide`. This explains the missing objects; the candidate group is consistent with the consolidated migration plus later cleanup. |
| Hub Issues: `20261115001200_hub_issues.sql` | All 5 created tables remain in both projects; `private.can_see_issue` is absent in both. | `20261123000100_cleanup_unused.sql` explicitly drops `private.can_see_issue`; this explains the one missing function. Candidate group is consistent with the consolidated migration plus cleanup. |
| Work Focus + Zonal Hub Transfer | All 4 named functions from `20261115001600_work_focus.sql` and `20261115001700_zonal_hub_transfer.sql` exist in both projects. | Object names align with the one-to-two candidate mapping. Full definition hashes still need comparison. |
| Workforce Attendance | All tables/functions extracted from `20261117010000_workforce_attendance.sql` are present in both projects. | Object names align with the three-part Production ledger group. Full definition hashes still need comparison. |
| Workforce Manager Book | Production currently has only `public.wf_book_windows` and no `wf_mb_*` functions. Staging has five additional `wf_book_*` tables and 19 `wf_mb_*` functions, plus `wf_absence_photo(s)`. | Both ledgers include the original manager-book migration and its drop migration. Staging additionally records `module_release_workforce_manager_book` after the drop. The Staging ledger sequence is: original book `20261128134457`, drop `20261128134502`, later `workforce_manager_book` `20261128165357`, then `module_release_workforce_manager_book` `20261128165408`. This is a Staging-only reintroduction; its SQL source is not in the repository. Preserve all Staging `wf_book_*` / `wf_mb_*` objects and any associated data until the release migration and data ownership are reviewed. |

### Production-only objects and security observations

Additional read-only catalog comparison for unmatched Production ledger names found:

- `add_ai_plan_to_route_day_plans`: `public.route_day_plans.ai_plan` exists in Production but not Staging. No matching migration source is present in the repository; preserve the column and recover its exact source before attempting parity.
- `role_sidebar_menu_system`: Production has `public.v_user_sidebar`; Staging does not. Its definition is owned by `postgres`, has authenticated SELECT (no anon SELECT), and returns every active employee's `profile_id`, position, and visible menu rows without filtering to `auth.uid()`. This is a cross-user metadata exposure and is documented as a high-priority security review item in `PHASE2_DATA_ENTRY_SECURITY_REVIEW.md`.
- Hub-register ledger group (`manager_hub_registers`, `hub_registers_fixes_*`, `hub_registers_duty_lock`, `hub_registers_fk_indexes`, `hub_registers_pending_release`): Production has `private.wf_hub_register_submissions`, `private.wf_hub_register_source`, `public.wf_hub_register_status`, and `public.wf_hub_register_submit`; Staging has none of these objects. The table has RLS enabled and no direct anon/authenticated table privileges. The public RPCs are SECURITY DEFINER, set an empty search_path, deny anon EXECUTE, and check `ops.staff_daily.view` / `ops.staff_daily.edit` plus hub scope. Their source SQL is not present in the repository, so this is a Production-only live feature that must be recovered before any full migration reconciliation.
- `role_menu_list` and `role_menu_save` exist in both projects with identical body hashes. The repository's `20261116000300_role_menu_and_att_days.sql` defines these function names, but the exact live-only ledger name `role_based_menus` still needs source mapping.
- `private.is_self_employee(uuid)` has the same logic in both projects (only CRLF/LF line endings differ); the `employees` RLS policies are also identical. This reduces the risk that the unmatched `staff_self_employee_scope` ledger name represents a current semantic schema difference, but its original migration source remains unlocated.
- The Staging-only `module_release_hub_workflows` entry does not produce the Production `wf_hub_register_*` objects in the current Staging catalog. Its source remains unresolved.

The object counts above were read from current catalogs, not inferred from migration filenames. The Production cleanup migration explicitly documents why the Vehicle Ops legacy objects and `private.can_see_issue` are absent. The Staging-only manager-book re-release is a concrete schema divergence that must be included in the reconciliation plan; do not rerun the drop migration or assume the original empty-table check still holds.

## Safe next steps

1. Retrieve the full function, trigger, constraint, index, grant, RLS, and policy fingerprints for each candidate consolidation group.
2. Compare those fingerprints to the SQL bodies in the candidate repository files; classify each group as exact, partial, superseded, or unresolved.
3. Inspect the Staging-only report-presence gate and EM02/EM04 changes as independent Staging deltas; preserve them until reviewed.
4. Replay the repository migration history on a disposable PostgreSQL 16 database using the repository's test workflow.
5. Build a reviewed, additive Staging reconciliation plan only after the replay and object-level comparisons pass.
6. Treat Production rollout as a separate approval gate.

## Explicit non-actions

- No `apply_migration`, `db push`, `execute_sql` write, or migration-ledger mutation.
- No role/permission grants or revocations.
- No Production or Staging schema/data changes.
- No merge to `main` and no deployment.
