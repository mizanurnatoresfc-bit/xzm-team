# XZM-006B — Why the backup verification runs fail (2026-12-09)

Scope: diagnosis + a clearer failure. No backup was run, no secret was read or set, production was not changed.
Implementation owner of XZM-006B stays ChatGPT Work (Issue #216); this note only removes the guesswork.

## Finding

Both runs of **Supabase backup verification** on `main` failed in the same place:

| Run | Date (UTC) | Failed step | Log line |
|---|---|---|---|
| [47093555640](https://github.com/mizanurnatoresfc-bit/xzm-team/actions/runs/47093555640) | 2026-12-03 11:11 | `bash scripts/backup-supabase.sh` | `SUPABASE_DB_URL: parameter null or not set` |
| [48017759699](https://github.com/mizanurnatoresfc-bit/xzm-team/actions/runs/48017759699) | 2026-12-08 08:14 | same | same |

In both logs **all seven** inputs are empty (`SUPABASE_DB_URL`, `SUPABASE_S3_ACCESS_KEY_ID`,
`SUPABASE_S3_SECRET_ACCESS_KEY`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `BACKUP_PASSPHRASE`).
The job did get the `production-backup` environment, so the environment exists but holds none of them.
The script itself is not at fault; it stopped at its first check. **No backup has ever been taken.**

## Fix in this PR

- `scripts/backup-supabase.sh`: the preflight names every missing setting at once (as a GitHub error annotation,
  never the value), says whether it is a secret or a variable, refuses a passphrase under 20 characters and checks
  the tools exist — all before anything is read from Supabase or written to R2.
- `scripts/test-backup-preflight.sh`: offline test with stub `supabase`/`aws`; runs first in the workflow.
  Result: 14/14 PASS (all empty → 7 named; one missing → named; short passphrase; another project's DB URL;
  transaction-pooler port 6543; foreign R2 endpoint — each stops with no dump or upload; valid values reach
  `supabase db dump`).

## What the Owner must do (cannot be done by an AI session)

GitHub → repo **Settings → Environments → `production-backup`**:

| Name | Type | Where it comes from |
|---|---|---|
| `SUPABASE_DB_URL` | secret | Supabase → Project Settings → Database → **Session pooler** (port 5432) or direct connection string of `ndgnhvbpmtxrpplgsslz` |
| `SUPABASE_S3_ACCESS_KEY_ID` / `SUPABASE_S3_SECRET_ACCESS_KEY` | secret | Supabase → Storage → S3 Connection → new access key (read is enough) |
| `R2_ENDPOINT` | **variable** | `https://80d49a409ddcfa2db3c7289621ce19ba.r2.cloudflarestorage.com` |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | secret | Cloudflare → R2 → API token, Object Read & Write, **only** bucket `xzm-team-supabase-backups` |
| `BACKUP_PASSPHRASE` | secret | 20+ characters; keep a copy in the password manager — without it no backup can be restored |

Then Actions → *Supabase backup verification* → Run workflow on `main`. A green run means: dump taken, encrypted,
uploaded, downloaded again, checksum matched, decrypted and compared. Restore drill stays XZM-006I.

---

# Found during the same audit: production regression in `att_sheet_get` (P1)

**What happened.** On 2026-12-09 between 03:12 and 03:16 UTC the twelve #226 module-release files
`20261128062647` … `20261128103600` were applied to **production** (`ndgnhvbpmtxrpplgsslz`). #323 is not merged, and
its three later files (`20261202120000`, `20261206130000`, `20261206140000`) were not applied. No PR, TASK_TRACKER
or DEPLOYMENT_LOG entry records this apply.

**Effect (read-only check, 2026-12-09 ~23:45 UTC).**
- 151 modules registered, all `legacy_live`, 0 settings rows → nobody is refused by a release guard. No lockout.
- `public.att_sheet_get` was rolled back to its 2026-11-28 body: the HK-02 attendance register no longer returns
  `late_informed`, `auto_status` or the hub `times` block (main's `20261130100000_hk02_hub_times_month.sql`).
  Production body md5 `883a2f0feff80deaa1f204a9e1f25d5f` = the body of a local database built in the same order.
- Local comparison of all 569 public functions (main vs main + the twelve files applied last): 55 changed,
  **1 with a different implementation (att_sheet_get)**; the other 54 only gained a guard
  (5 of them as a row filter `release_api_allowed(...)`).
- In that order main's `hk02_hub_times_month` SQL test fails (1/33).

**Prepared fix — NOT applied:** `docs/PROD_HOTFIX_2026-12-09_att_sheet_get.sql` = main's exact body + the one
guard line #226 uses. Refuses to run where #323's wrapper exists. Rehearsal `scripts/test-att-sheet-get-hotfix.sh`
(production order rebuilt locally): **7/7 PASS** — before: body lost `late_informed`, hub-times test fails; after:
body = main's + guard, grants unchanged (anon no, authenticated yes), second run no-op, hub-times test 33/33.
Production has every object the body needs (`private.att_hub_time_json`, `att_day_lines.late_informed`,
`att_day_lines.auto_status`, `module_release_require`).

**Owner decision:** approve the hotfix after Final Audit, or apply #323's full set (needs the HK-04 kind split on
production first). Also: find out who applied the twelve files, and record it in DEPLOYMENT_LOG.
