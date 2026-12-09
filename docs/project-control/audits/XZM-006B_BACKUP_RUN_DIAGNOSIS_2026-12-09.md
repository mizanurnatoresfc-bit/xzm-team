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
