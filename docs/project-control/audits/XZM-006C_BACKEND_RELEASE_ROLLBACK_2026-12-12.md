# XZM-006C — Backend release & rollback, #378 verification, DB drift (P0, #381)

Date: 2026-12-12 (Asia/Dhaka). Read-only on production and staging (SELECT only). No migration was applied to any
hosted database. #380 (`release-tests.yml`) and #379 (frontend) were not touched. No new module.

## 1. Backend release in one workflow (`.github/workflows/supabase-release.yml`)

A small fix no longer needs a big release: name only the migration file(s) it needs.

```
Actions → "Supabase release (backup → rehearse → apply)" → Run workflow (branch main)
  files: supabase/migrations/20261211120000_em358_identity_paper_access_audit.sql   (space separated, in order)
  mode : rehearse   (default)  |  apply
```

| Job | What it does | Touches production? |
|---|---|---|
| 1. backup | Fresh encrypted backup → R2 `release/` (kept 180 days) → checksum → restore test | reads only |
| 2. rehearse | Restores **that** backup into a throwaway DB on the runner, applies the named files there, drift report | no |
| 3. apply (`mode = apply` only) | Waits for the **Owner's approval** (environment `production-release`), then applies the same files | yes, after approval |

Safety built into `scripts/release-apply.sh` (tested locally, §5):
- Only `supabase/migrations/<14-digit version>_<name>.sql` or `docs/<NAME>_ROLLBACK.sql`; any other path is refused.
- Each file runs in **one transaction** with its history row. If it fails, nothing from it stays and later files don't start.
- A migration already recorded (same version **or** same name) is refused, so nothing is applied twice.
- Rehearsal can only target a database on the runner itself (loopback or the private address of the isolated restore target); production only from GitHub Actions and never a local URL.
- The Summary shows the **restore point** (R2 folder) of the backup taken minutes before.

### Rollback (two ways)
1. **Undo one change**: run the same workflow with `files: docs/<NAME>_ROLLBACK.sql` (read the file header first:
   some, e.g. `HK04_KIND_ROLLBACK.sql`, are only safe while a table is empty). It is rehearsed on a production copy first.
2. **Full restore**: the backup in the run's restore point. Restoring a backup into production is a separate,
   Owner-led decision (it overwrites everything written after the backup); the restore test proves the backup works.

### Owner, one time: create the `production-release` environment
1. https://github.com/mizanurnatoresfc-bit/xzm-team/settings/environments → **New environment** → `production-release`.
2. **Required reviewers** → tick it → add yourself (Owner). *Prevent self-review* can stay off.
3. **Deployment branches and tags → Selected branches → `main`**.
4. **Environment secrets → Add**: `SUPABASE_DB_URL` = the same Session pooler URL as in `production-backup`
   (XZM-006B ②). Never in chat, issues or files.

Until this is done, `mode = apply` stops with "production-release environment has no SUPABASE_DB_URL secret";
`mode = rehearse` already works once the backup settings are in.

## 2. #378 — the 3 remaining New ID Creation migrations

| Migration | What it adds |
|---|---|
| `20261211120000_em358_identity_paper_access_audit` | `private.is_identity_doc`, `may_read_employee_doc`, `doc_access_logged`; `public.hr_document_access(path, action)`; changes `private.can_read_employee_object` (NID/identity papers readable only by allowed roles, and every read is logged) |
| `20261211130000_em358_new_id_notifications` | `private.em358_notify_request`, `em358_notify_returned`; triggers `hr_requests_em358_notify`, `employee_applications_em358_returned` |
| `20261211140000_em358_secure_early_draft` | `public.hr_new_id_draft(hub)`, `hr_purge_stale_new_id_drafts(days)`, `private.new_id_placeholder`, `em358_no_placeholder_submit`; trigger `employee_applications_em358_placeholder`; cron `em358-purge-stale-drafts` (20:17 UTC) |

**Tests** (#378 CI `database` job 150149936231: PASS, 4,315 assertions, 0 failing files)
- NID privacy / access audit: `99q_em358_identity_paper_audit`: 30 ✅
- Notification: `99q_em358_new_id_notifications`: 10 ✅
- Auto save (secure early draft): `99q_em358_secure_early_draft`: 30 ✅
- Whole New ID release: `em358_new_id_release`: 58 ✅ · HK-04 rollback rehearsal: PASS
- The Release Gate failure on #378 is only Web E2E: the staging health check returned `000` (#380's area, not touched).

**Applied locally**: main's 196 migrations + these 3 through `release-apply.sh`: all applied and recorded; a second run
is refused. Fingerprint after vs main: exactly 13 new objects + 1 changed (`private.can_read_employee_object`), nothing missing.

**Review notes**
- Audit rows store no NID number, name or file; only who, which object type and when. ✅
- Push bodies carry only the request number and hub. ⚠️ The *returned* notification includes the reviewer's free-text
  note, so reviewers must not type NID numbers or personal details there (small PII risk; a text rule is enough).
- Purge cron clears private fields of drafts untouched for 30 days. Production today: 1 draft (2026-12-11), 0 older
  than 30 days, so **no data is affected now**.
- On production, `hr_document_access` and `hr_new_id_draft` do not exist yet: these 3 are **not applied**. Every #378
  dependency on production (10 functions, 9 tables, 10 triggers, 14 storage policies) matches main.

**To release #378 (only after a green backup + Owner approval):** merge #378 → run the release workflow with the 3
files in the order above, `mode = rehearse` → check the Summary → run again with `mode = apply` → Owner approves.

## 3. ⚠️ Finding: an earlier production migration ran without a verified backup

`20261209120000_em358_new_id_release` is recorded on production as version **`20261211144209`**
(applied 2026-12-11 14:42 UTC). No database backup existed in R2 at that time, and every backup run that day failed
(settings missing). There is no sign of damage, and its objects match main, but it broke the rule
"no production migration without a verified backup". From now on production changes go only through
`supabase-release.yml`, which cannot reach production without a fresh restore-tested backup.

## 4. Staging and production vs main (read-only fingerprint, functions/tables/policies/indexes/triggers)

Tool: `scripts/db-drift/fingerprint.sql` + `compare-sql.py` (read-only; line-ending differences ignored). From
now on the nightly backup writes this report automatically from the **restored copy** (`scripts/db-drift/report.sh`).

| Objects | main (repo) | production |
|---|---|---|
| functions | 1,009 | 1,051 |
| tables | 242 | 250 |
| indexes | 879 | 892 |
| policies | 269 | 274 |
| triggers | 587 | 590 |

**Production vs main**
- ~58 functions **only on production**: the #226 release-control layer (`release_*`, `module_release_*`) and
  `private.att_* / da_* / route_plan_* / fleet_*` guard wrappers. These were applied to production but are not on main.
- ~150 functions with a **different body** (att_*, da_*, data_entry_*, hk4_*, fleet_*, route_plan_*, wf_* …), mostly
  the wrapped versions of the above.
- 15 functions **on main, missing on production**:
  - HK-04 kind split (#326): `private.hk4_decide, hk4_decide_one, hk4_entry_combined_json, hk4_entry_kind_json,
    hk4_group_revision, hk4_rows_kind, hk4_summary_kind`; `public.hk4_decide_kind, hk4_save_kind`
  - RBAC designation sync: `private.designation_role_scope`; `public.rbac_designation_role_gaps, _sync, _sync_batch,
    _sync_runs, _sync_undo`
- Migration history can't be used to compare: production records apply time as the version (not the file's), and
  some names have no prefix.

**Staging vs main**: nothing from main is missing. About 195 extra functions (module_release, hk_expense, wf_mb,
invite claim, data_entry wrappers), about 210 with different bodies, and 4 extra storage policies
(`hk_expense_voucher_insert/select`, `wf_leave_read/write`).

**Meaning**: main is not the full truth for production yet. Before releasing anything that touches `att_*`, `da_*`,
`hk4_*`, `fleet_*` or `route_plan_*`, rehearse it on the restored copy (the release workflow does this) so the
wrappers on production aren't silently replaced. Bringing the #226 layer back into the repo is a separate task.

## 5. Tests run for this change (local, isolated, no hosted database)

- `bash scripts/test-backup-preflight.sh`: all checks passed.
- `bash scripts/test-backup-restore-rehearsal.sh`: **all checks passed**: tier folder `daily/<date>-<run>/`; unknown
  tier refused; AES-256; restore test passed; 1,009 functions and all 271 RLS policies identical; wrong passphrase, production
  host as target, rehearsal switch in Actions and tampered artifact all refused.
- `release-apply.sh` on a throwaway DB: #378's 3 files applied + recorded; repeat → refused; a failing file → fully
  rolled back (table not created, no history row); bad path, production from outside Actions, production pointing at
  a local DB, rehearsal pointing at a remote host → all refused.
- `scripts/db-drift/report.sh`: main vs #378 build → 0 missing, 13 extra, 1 changed (as expected).
- `actionlint` on both workflows: clean.

## 6. #364 and #382: duplicate work separated

| Part | Lives in | Note |
|---|---|---|
| Backup preflight (`backup-supabase.sh` preflight, `test-backup-preflight.sh`, workflow self-test step), commit `d83703b` | **#382** (superset: the same preflight, plus restore test, schedule, tiers, drift, release) | Drop it from #364 |
| `docs/PROD_HOTFIX_2026-12-09_att_sheet_get.sql` + `scripts/test-att-sheet-get-hotfix.sh` | **#364** | Apply only through `supabase-release.yml` after a green backup + approval. It is in `docs/`, so first move it to a migration file or run it as a reviewed one-off |
| Diagnosis / P01 readiness reports | **#364** | |

Merge order: **#382 first**, then rebase #364 without commit `d83703b` (its session/owner does that; this PR does
not push to the #364 branch).
