# HK-A02 — Migration drift: Production, Staging and the repository

Read-only check, 2026-11-30 (Asia/Dhaka). Nothing was changed on Production. Each finding comes from `supabase_migrations.schema_migrations` and `pg_proc` on the two projects, compared with `supabase/migrations/*.sql` on `main` (`04f6e5b`) built into a fresh local PostgreSQL 16.

| | Production `ndgnhvbpmtxrpplgsslz` | Staging `mbpjvqeizwjjsvnbjerb` | Repository |
|---|---|---|---|
| Migrations recorded | 217 | 236 | 175 files (with HK-A02) |
| Same name as a repo file | 153 | most, under `<timestamp>_<name>` | — |

## 1. Why the counts differ

Most of the gap is naming, not missing work.

1. **Split parts.** Production recorded one repo file in several parts (`vehicle_ops_a…d`, `hub_issues_a…e`, `workforce_attendance_a/b1/b2`, `workforce_manager_book_a…d`, `hk02_*` ×7, `hk04_pickup_return_register` + `_part2` + `_part3`, `de_s02_part01…11`, `de_s03_part01…07`).
2. **Different names.** `hub_registers_pending_release` stands for the three repo files `20261127013000/014500/020000`. `hub_registers_fixes_and_duties` + `_part2` + `_duty_lock` + `_fk_indexes` stand for `20261128120000_hub_registers_fixes.sql`.

### On Production with no repository file (real drift)

| Production migration | What it is | Risk |
|---|---|---|
| `manager_hub_registers` (`20261127185928`) | The migration of **unmerged PR #210**: `wf_pending_hub_on`, `wf_hub_register_status`, `wf_hub_register_submit`, table `private.wf_hub_register_submissions` (0 rows), role grants to `manager` | Three callable functions with no code, test or page on `main`. Owner decision D-11. |
| `hk01_grant_book_view_permissions` | Role grants: `manager` += `da.sheet.view`; `zonal_manager` += attendance, staff-daily and sheet views | A fresh database or Staging never gets these grants |
| `hk_pickup_role_open_20261130`, `hk04_pickup_role_open_20261130` | Role grants for `manager`, `zonal_manager`, `rider` (attendance create/edit, `ops.staff_daily.edit`, `hr.attendance.configure`, `ops.pickup.*`) | Same. Also widens `zonal_manager` to write attendance. |
| `data_entry_grant_admin_de_permission` | Data Entry grant | Data Entry's own (not touched here) |
| `role_based_menus`, `role_sidebar_menu_system`, `staff_self_employee_scope`, `add_ai_plan_to_route_day_plans`, `fleet_office_kinds` | Older changes made directly on Production | Not in hub-register scope; content not checked |
| `probe_delete`, `probe_alter` | Probes | Harmless names; content not checked |

### Repository files with no Production entry of that name

`20261119020000_zone_group_and_contact`, `20261119030000_route_settings`, `20261119040000_route_places`, `20261124000200_att_versions_windows`, `20261124000300_staff_work_profile`, `20261125000500_list_tools_permission`, `20261126140000_daily_register_own_month`.

Their objects were not checked one by one. For `att_versions_windows`, the objects are on Production (`att_sheet_versions`, `att_reopen_windows`, …), so it was applied under another name.

## 2. Hub-register functions: Production compared with the repository

111 functions were checked (`wf_pending*`, `wf_register*`, `wf_day_locked`, `hk_*`, `hk4_*`, `hub_register*`, `att_*`). Each was fingerprinted as the md5 of its body with comments and whitespace removed.

| Result | Functions |
|---|---|
| Same as the repository | All `att_*` (including `att_sheet_write`, `att_sheet_close`, `att_day_autosubmit`), all `wf_pending_*`, `wf_register_*`, `wf_day_locked`, `hub_register_switch*`, `hk_can`, `hk_guard`, `hk_register_overview`, `hk_register_days`, `hk_duty_names`, the HK-04 private helpers except the two below |
| Not compared | `hk_day_rows`, `hk_register_months`, `hk_register_day`, `hk_dashboard_one`, `hk4_day_info`, `hk4_state`, `hk4_autoclose` — HK-A02 replaces them with the repository's text |
| **Different** | 12 public HK-04 functions (`hk4_day`, `hk4_decide`, `hk4_duty_assign`, `hk4_duty_retire`, `hk4_entry_history`, `hk4_months`, `hk4_overview`, `hk4_range`, `hk4_reopen`, `hk4_save`, `hk4_staff`, `hk4_time_save`) and `hk_register_dashboard` |

**The difference is the Bangla part of the error messages.** On Production, `hk4_day` raises `'Sign in first'`; the repository raises `'Sign in first — আগে লগইন করুন'`. `hk_register_dashboard` raises `'invalid arguments'` instead of `'invalid arguments — অবৈধ অনুরোধ'`. The logic is the same. The page's error helper (`wfFriendly`) shows the Bangla part, so on Production a rider or manager sees English errors on the pickup page ("This day's register is closed…").

Likely cause, not proven: whoever applied HK-04 to Production in three parts removed the Bangla text.

## 3. Staging is not a copy of Production for the hub registers

Before HK-A02, Staging did not have:

- the `#227` functions (`wf_register_duty_*`, `wf_register_day_lock_*`, the 8-argument `wf_pending_manager_save`, `wf_pending_queue_summary`, …). Only the two tables existed (`hub_registers_fixes_tables_only`).
- HK-04 (`hk4_*`).
- the `#288` audit fixes (`private.wf_day_locked`).
- the `#294` switch (`hub_register_switches`).

Staging **does** carry the migrations of **unmerged PR #226** (`module_release_*`). They wrap `att_sheet_save/submit`, `att_days_*`, `att_month_*`, `att_reopen_*`, `att_self_list`, `wf_pending_hub_today` and `wf_pending_month` behind `module_release_require`. Production has none of these.

To run the DEMO Hub test, HK-A02 brought Staging up to Production's hub-register state and kept the #226 wrappers working. The #227 bodies of `wf_pending_hub_today` and `wf_pending_month` went into the private functions behind the wrappers. See `HK-A02_TEST_REPORT.md` §3.

## 4. Safe resolution — prepared, not applied

Each step needs Owner approval for Production. Each is idempotent.

| Step | What | How | Risk |
|---|---|---|---|
| R-1 | Restore the Bangla error messages of HK-04 on Production | Re-run the 12 `create or replace function public.hk4_*` blocks and `hk_register_dashboard` from the repository files, unchanged | Low: same logic, same signatures. Check afterwards that the md5 equals the repository's. |
| R-2 | Put the Production-only role grants into the repository | One new migration that repeats the three grant migrations with `on conflict do nothing` (no effect on Production; gives Staging and a fresh database the same roles) | Low. But Owner should first confirm the widened `zonal_manager` write grants were intended (`hk04_pickup_role_open_20261130`). |
| R-3 | Remove the #210 leftovers | `drop function public.wf_hub_register_submit(...)`, `public.wf_hub_register_status(...)`, `public.wf_pending_hub_on(...)`, `private.wf_hub_register_source(...)`; keep the empty table, or drop it after a backup | Medium: confirm that no client calls them. Nothing in `main` does. |
| R-4 | Record the split parts | A mapping table in `MIGRATIONS_LIVE_MAP.md`: Production name → repository file | None (documentation) |
| R-5 | Stop the drift | Apply future migrations to Production as the **same file name** (one `apply_migration` per repository file), and Staging first | Process |

Queries used (read-only):

```sql
-- names recorded
select version, name from supabase_migrations.schema_migrations order by version;
-- function fingerprints, comments and whitespace ignored
select n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
       md5(regexp_replace(regexp_replace(p.prosrc, '--[^\n]*', '', 'g'), '\s+', '', 'g'))
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('public','private') and p.proname ~ '^(wf_pending|wf_register|wf_day_locked|hk_|hk4_|hub_register|att_)';
```
