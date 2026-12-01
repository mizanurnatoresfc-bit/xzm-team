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

## Production (after staging, Owner approval only)

Only file 4, unchanged. It creates no table, alters no column, deletes nothing; it adds 12 statement triggers and replaces
functions. Check afterwards with steps 1, 2 and 4.
