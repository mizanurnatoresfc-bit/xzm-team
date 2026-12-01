# HK-A02 — Staging release runbook (prepared 2026-12-01, not yet applied)

Target: Supabase **staging** `mbpjvqeizwjjsvnbjerb` only. Never run any of this on production `ndgnhvbpmtxrpplgsslz`
(production already has files 1–3 below; file 4 goes there only after staging passes and the Owner approves).

## Status

- 2026-12-01: the first `apply_migration` call to staging stopped at the Supabase connector's confirmation question
  ("destructive statement" check: the file contains `drop function if exists …`). Nobody answered it, the call timed out,
  and **nothing was applied**. Checked afterwards with a read-only query: no new row in `supabase_migrations.schema_migrations`.
- 2026-12-01 12:20 (Asia/Dhaka), second attempt with Owner approval for staging: the pre-check passed (Staging and Production are two
  projects; Staging has the tables, the #226 wrappers and their `private.*` targets; no `hk4_*`, no guard trigger). File 1
  (`hub_registers_fixes`, staging copy with the two wrapper lines) again stopped at the connector's confirmation question and timed out
  after 230 s with no answer. Checked afterwards: still 212 migrations, none of its functions exist, the wrapper is intact —
  **nothing applied**. The four staging-ready copies are files 1–4 below (file 1 with the two line changes).
- 2026-12-01 ~07:00 (Asia/Dhaka): third attempt after the Owner said "ওকে" — the confirmation again got no answer in 230 s; nothing applied (212 migrations, no new function). Copy-paste fallback: `docs/hk-a02-staging/`.
- To continue, the Owner approves the connector's confirmation when it appears (it will appear again for the parts that
  contain `drop trigger if exists`, `update` or `alter function … rename`).

## What staging lacks (read-only check, 2026-12-01)

Staging has the HK-01 / HK-02 functions and the switch (`hub_register_switches`), and the two tables `wf_register_duty`,
`wf_register_day_lock`. It has **no** `hk4_*` object, no `wf_register_duty_*` / day-lock function, no `private.wf_day_locked`,
no `private.hub_register_on`.

## Apply in this order (from `supabase/migrations/`)

| # | File | Note |
|---|---|---|
| 1 | `20261128120000_hub_registers_fixes.sql` | two staging-only changes, below |
| 2 | `20261130110000_hk04_pickup_return_register.sql` | schedules the `hk4-autoclose` cron job (pg_cron is on staging) |
| 3 | `20261130120000_hub_registers_audit_fixes.sql` | unchanged |
| 4 | `20261201090000_hk_a02_register_foundation.sql` | unchanged |

Split a file at statement boundaries if it is too large for one call (never inside a `$$ … $$` body).

### Staging-only changes in file 1 (keep the wrappers of unmerged PR #226 working)

On staging `public.wf_pending_month(uuid, date)` and `public.wf_pending_hub_today(uuid)` are thin wrappers
(`module_release_require('workforce', p_hub)` then `private.<same name>`). Both private functions exist with the same
return type (jsonb) and attributes. So on staging only:

- line 36: `create or replace function public.wf_pending_month(…)` → `create or replace function private.wf_pending_month(…)`
- line 86: `create or replace function public.wf_pending_hub_today(…)` → `create or replace function private.wf_pending_hub_today(…)`

Bodies unchanged. File 1 has no grant line for these two. None of the four files defines `att_sheet_save` / `att_sheet_submit`
(also wrappers on staging). Of the 53 staging functions that call `module_release_require`, only these two are redefined.

## Verify after applying

1. **Function parity.** For every function named `hk4%`, `hk\_%`, `hub_register%`, `wf_register%`, `wf_pending%`, `wf_day_locked`,
   `att_day_autosubmit%` compare `md5(regexp_replace(prosrc, '\s+', '', 'g'))` on staging with a local database built from the
   repository (`bash scripts/role-demo/reset-demo.sh`). Expected differences: the two wrappers above only.
2. **Guards.** `select tgrelid::regclass from pg_trigger where tgname = 'hub_register_switch_guard'` → 12 tables.
3. **DEMO Hub end-to-end.** Run `scripts/role-demo/hk_a02_staging_e2e.sql` unchanged. It ends by raising `HK_A02_E2E …` with the
   results as JSON; that "error" is the success path and rolls everything back.
4. **Nothing left behind.** `select count(*) from public.hk4_entries`; `select status, count(*) from public.att_day_sheets group by 1`;
   `select value from public.system_settings where key = 'hub_registers.switches'`.

## Rollback

`docs/HK_A02_ROLLBACK.sql` (file 4). Files 1–3: `docs/HUB_REGISTERS_ROLLBACK.sql` and the header of each migration.

## Production release — steps and checklist (Owner approval only; prepared 2026-12-01; **released 2026-12-01 09:46 Dhaka**, see DEPLOYMENT_LOG)

Production `ndgnhvbpmtxrpplgsslz`. Read-only state on 2026-12-01 ~07:30 (Asia/Dhaka): files 1–3 are already there (13 public `hk4_*`,
`wf_day_locked`, `wf_register_duty_assign`, `wf_register_day_lock_set`, `hub_register_switches`); HK-A02 is **not** (0 guard triggers,
no `hub_register_on`); cron `att-day-autosubmit` → `select private.att_day_autosubmit()`, `hk4-autoclose` → `select private.hk4_autoclose()`
(the names HK-A02 keeps, so the cron lines do not change); 217 migrations; switches unset (defaults: attendance, pickup, pending **on**).

### A. Before (go / no-go)

| # | Check | Who | Done |
|---|---|---|---|
| A1 | Staging: E2E 31/31 and permissions 26/26 (TEST_REPORT, TASK-08) | — | ✅ 2026-12-01 |
| A2 | CI green on the head that will be merged (`database`, `website`) | Claude | ☐ |
| A3 | Real Android phone (BLOCKED in the AI session: no device, no SDK, no emulator; the app loads xzmteam.com, so this is a Production-site check after merge, or a Staging build on a hosted staging site): HK02 attendance and HK-04 pickup pages open; Save/Submit bar not under the bottom menu; write → submit works (D-14) | Owner | ☐ |
| A3b | Signed-in Staging website, five DEMO roles (TASK-09) | — | ✅ 38/40, see A7 |
| A7 | **Decide the staff hub permission** (TASK-09 finding): Production and Staging `staff` role lacks `org.hub.view`, so a staff member on a register duty sees "no hub" on the writing page (60 Production users). Fix: the add-only grant the repository already has — `insert into public.role_permissions (role_id, permission_id) select r.id, p.id from public.roles r join public.permissions p on p.code = 'org.hub.view' where r.code = 'staff' on conflict do nothing;` (staff then see hub **names**, as the repo intends). Staging first, then Production. Or accept that only riders / managers write HK-04 for now. | Owner | ☐ |
| A7a | A7 on **Staging**: staff `org.hub.view` granted (2026-12-01); staff writes from the page; 41/41 web, 24/24 cross-hub/zone | — | ✅ |
| A7b | A7 on **Production** (same one statement, `org.hub.view` for `staff`; run in step C, before or with file 4) | Owner | ☐ |
| A3a | Staging APK for the phone test: `docs/HK_A02_ANDROID_MANUAL_TEST.md` (download link, 11 steps) | — | ✅ built |
| A4 | Owner approves: merge #301 → #300 → `main`, and the Production migration | Owner | ✅ 2026-12-01 |
| A5 | Pick a quiet time, outside the morning attendance and the evening report rush | Owner | ☐ |
| A6 | Take the "before" snapshot (query B below) and keep the output | Claude | ☐ |

### B. Snapshot query (read-only; run before and after; the numbers must match)

```sql
select (select count(*) from supabase_migrations.schema_migrations) migrations,
       (select count(*) filter (where status = 'draft') from public.att_day_sheets) att_drafts,
       (select count(*) from public.att_day_sheets where status = 'submitted') att_submitted,
       (select count(*) from public.att_day_lines) att_lines,
       (select count(*) from public.attendance_self_marks where status = 'waiting') waiting_marks,
       (select count(*) from public.hk4_entries) hk4_entries,
       (select count(*) from public.wf_pending_snapshots) pending_snapshots,
       (select count(*) from public.wf_register_day_lock) day_locks,
       (select value::text from public.system_settings where key = 'hub_registers.switches') switches;
```
(2026-12-01: drafts 48, waiting marks 1,016, hk4 0, pending 0, locks 0, switches null. Draft and waiting numbers grow by themselves with
new days; compare them taken minutes apart.)

### C. Release (in this order)

1. Merge #301 into #300's branch, then #300 into `main` (Owner). The website deploys from `main`; HK-A02's page changes only read new
   jsonb keys and work with or without the migration.
2. Apply **only file 4**, unchanged, as **one** `apply_migration` named `20261201090000_hk_a02_register_foundation` (same name as the
   file — stops the drift, R-5). Do **not** apply files 1–3 again on Production.
3. If the apply fails: nothing is half done (one transaction). Stop and report.

### D. After (within 15 minutes)

| # | Check | Expected |
|---|---|---|
| D1 | `select count(*) from pg_trigger where tgname = 'hub_register_switch_guard'` | 12 |
| D2 | `private.hub_register_on`, `private.att_day_autosubmit_run`, `private.hk4_autoclose_run` exist | 3 |
| D3 | Snapshot query B | same numbers as before, migrations + 1 |
| D4 | Function parity: md5 of the bodies of `hk_day_rows`, `hk_register_months`, `hk_register_day`, `hk_dashboard_one`, `hk4_day_info`, `hk4_state`, `hub_register_on`, `hub_register_write_guard` equals Staging | equal |
| D5 | `cron.job_run_details` for `att-day-autosubmit` and `hk4-autoclose` after their next run | `succeeded` |
| D6 | Signed in on xzmteam.com (phone): main register opens; pickup book shows "HK-04"; attendance page saves | works |
| D7 | Supabase logs: no new `55000` errors (the switches are on, so there should be none) | none |

### E. Rollback (only if D fails; Owner approval)

`docs/HK_A02_ROLLBACK.sql`, one transaction. It drops the 12 guards, gives the two job functions their names back, restores the
replaced bodies. No data to restore: HK-A02 changes no table and no row. The site keeps working (new jsonb keys are optional).

### F. Not part of this release (separate Owner decisions)

R-1 Bangla error text on the 12 Production `hk4_*` functions · R-2 Production-only role grants into the repo · R-3 / D-11 the #210
leftovers · D-03 the 48 draft attendance registers and 1,016 waiting own marks (nothing here touches them).
