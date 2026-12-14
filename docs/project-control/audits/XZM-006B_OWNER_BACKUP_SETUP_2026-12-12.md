# XZM-006B — Production Backup: Owner setup (P0, #216 / #364 / #381 / #382)

Dates: written 2026-12-12, final audit 2026-12-13 (Asia/Dhaka). Uses the existing Supabase project, the existing
backup script and workflow, and the existing private Cloudflare R2 bucket. No new server and no new module.
No production database change: the backup only **reads**, and the restore test runs on a throwaway database inside
the GitHub runner.

## 1. What was verified (2026-12-13 17:30 UTC, read-only)

| Check | Result |
|---|---|
| All 6 runs of *Supabase backup verification* (latest 48823319235, 2026-12-11) | All failed at the first step; **all 7 settings empty** in each log |
| Supabase project `ndgnhvbpmtxrpplgsslz` | `ACTIVE_HEALTHY`, Postgres 17.11, `ap-southeast-1`; database 239 MB; 86 auth users; 7 private Storage buckets, 62 files, 8.7 MB |
| R2 bucket `xzm-team-supabase-backups` | Exists, Standard, APAC; public `r2.dev` URL **disabled**, **no** custom domain |
| R2 lifecycle rules | Applied: `daily/` 15 d, `weekly/` 85 d, `monthly/` 366 d, `release/` 180 d; nothing matches `manual/` |
| R2 contents | **No database/Storage backup yet.** Only 58 unrelated objects (15 MB) under `manual/khata-audit-recovery-2026-12-08/` (left untouched) |

**Conclusion:** the code is ready and rehearsed. The only thing blocking backups is the 7 settings below, which an
AI session cannot enter (GitHub does not let it read or write secrets) and which only the Owner should hold.

## 2. The 7 settings: Owner steps

All 7 go to **one place**:
👉 https://github.com/mizanurnatoresfc-bit/xzm-team/settings/environments → **production-backup**
(6 under **Environment secrets → Add environment secret**, 1 under **Environment variables → Add environment variable**).
Don't put any value in an issue, PR, chat or file.

**Simpler way (same result), one page with two boxes per secret:**
👉 https://github.com/mizanurnatoresfc-bit/xzm-team/settings/secrets/actions/new
Type the name, paste the value, **Add secret**; repeat for each of the 6. These are *repository* secrets: the
workflow reads them exactly like environment secrets (an environment secret of the same name wins). While the
environment has no branch restriction, both are equally protected.

### ① `SUPABASE_DB_URL` (secret)
1. Open: https://supabase.com/dashboard/project/ndgnhvbpmtxrpplgsslz?showConnect=true
2. **Connection String → Method: `Session pooler`**. Don't choose Direct connection: on the Free plan it is IPv6-only, and GitHub runners cannot reach it.
   Don't choose Transaction pooler (6543) either. The script refuses it.
3. The format looks like `postgresql://postgres.ndgnhvbpmtxrpplgsslz:[YOUR-PASSWORD]@aws-…-ap-southeast-1.pooler.supabase.com:5432/postgres`.
   Put the database password in place of `[YOUR-PASSWORD]`, without the square brackets.
   If the password contains `@ : / ? # %` or a space, the link breaks: reset it to one made of letters and digits only.
4. If you don't know the password: https://supabase.com/dashboard/project/ndgnhvbpmtxrpplgsslz/database/settings → *Reset database password*.
   The website and the Android app do not use this password (they use the API keys), so a reset does not interrupt them.
   Anything else that connects straight to the database with the old password must be updated.

### ② `SUPABASE_S3_ACCESS_KEY_ID` and ③ `SUPABASE_S3_SECRET_ACCESS_KEY` (secret)
1. Open: https://supabase.com/dashboard/project/ndgnhvbpmtxrpplgsslz/storage/s3
   (if the link doesn't open: Dashboard → **Storage → S3 / Settings → S3 Connection**)
2. Check that **S3 connection** is enabled → **New access key** → description `github-backup` → Create.
3. Put the Access key ID in ② and the Secret access key in ③. The secret is shown only once.
   (This key can access every bucket, so keep it only in GitHub.)

### ④ `R2_ENDPOINT` (**variable**, not a secret)
No longer required: the workflows fall back to the value below when the variable is not set. So only the 6 secrets are needed.
Value: `https://80d49a409ddcfa2db3c7289621ce19ba.r2.cloudflarestorage.com`

### ⑤ `R2_ACCESS_KEY_ID` and ⑥ `R2_SECRET_ACCESS_KEY` (secret)
1. Open: https://dash.cloudflare.com/80d49a409ddcfa2db3c7289621ce19ba/r2/api-tokens → **Create Account API token**
2. Name `xzm-github-backup`; Permissions **Object Read & Write**;
   **Specify bucket(s) → only `xzm-team-supabase-backups`**. No other bucket and no Admin access.
3. Create → put the **Access Key ID** in ⑤ and the **Secret Access Key** in ⑥ (shown only once).

### ⑦ `BACKUP_PASSPHRASE` (secret)
1. Generate a password of **at least 32 characters** with a password manager. The script refuses anything under 20.
2. **Keep it in 2 safe places** (for example, the password manager and a sealed copy on paper).
   ⚠️ If this passphrase is lost, no backup can ever be restored. Nobody else, including Supabase, Cloudflare or GitHub, can recover it.

(Optional but recommended: on the same page under **Deployment branches and tags → Selected branches → `main`**.
Do **not** add *Required reviewers* to this environment: the nightly backup would then wait for a click every night.)

## 3. Running it (after these 7 are added and the backup PR is merged)

1. https://github.com/mizanurnatoresfc-bit/xzm-team/actions/workflows/supabase-backup.yml → **Run workflow** → Branch `main` → Run.
2. A green run means all of these are complete:

| Step | What it proves |
|---|---|
| Preflight self-test | All 7 settings are present and well-formed (no value is printed) |
| Encrypted backup | Database (roles, schema, every row), the structure of `auth` and `storage` with the app's policies and triggers there, the migration history, the scheduled jobs, and every Storage file → `tar.gz` → **GPG AES-256** |
| Checksum | SHA-256 of each encrypted file is uploaded to R2 next to it |
| Download verification | Downloaded again from R2 → `sha256sum --check` OK → decrypted and compared byte for byte with the original |
| Restore test | **Downloaded independently** from R2 → SHA-256 → decrypt → restore into an isolated throwaway Postgres 17 in the runner (single transaction) → every table's row count, the policies and triggers on `auth`/`storage`, the scheduled jobs, and every file's size + SHA-256 + source MD5 equal the manifest. The R2 folder then gets `restore-tested.txt` |

3. The run's **Summary** page shows the evidence: size and SHA-256 of each artifact, number of tables, rows, policies,
   jobs and files, and the R2 folder. Copy that summary as a comment on #216 (it contains no secrets).

If it fails: the red step names the cause. A missing or wrong setting is named (never its value). Fix it and run again.

## 4. Automatic backup, retention and failure alert

- **Every night at 03:43 Bangladesh time** (cron `43 21 * * *` UTC) the same workflow runs by itself.
  **It switches itself on:** a nightly run does nothing until one manual run on `main` has finished green
  (job `gate` reads the workflow's own run history). Nobody has to edit a file after the first verified backup.
- The R2 folder sets how long a backup is kept (rules already on the bucket; source `scripts/r2-backup-lifecycle.json`):

| Folder | When | Kept for |
|---|---|---|
| `daily/` | every night | 15 days |
| `weekly/` | Friday's run | 85 days (12 weeks) |
| `monthly/` | the run on the 1st of each month | 366 days (12 months) |
| `release/` | before a backend release, when a release workflow calls this one | 180 days |
| `manual/` | a run started by hand | never deleted automatically |

- **Failure alert** (`.github/workflows/supabase-backup-alert.yml`): when a run on `main` ends without a finished
  backup (failed, timed out, cancelled, could not start), one issue **"🚨 Production database backup failed"** is
  opened and assigned to the repository owner; GitHub sends it by e-mail and to the GitHub mobile app. A repeat
  failure adds a comment to the same issue. The next successful backup closes it.
  Owner: keep *Issues* notifications on for this repository (https://github.com/settings/notifications), and
  install the GitHub mobile app if a phone alert is wanted.
- **Schema drift report** (`scripts/db-drift/report.sh`): on every run it builds main's migrations into a second
  throwaway database and compares it with the **restored copy** (never production itself). It never fails the
  backup; the result is in the run's Summary.

## 5. Final audit of #382 (2026-12-13): what was wrong and is fixed here

Found by rehearsing against a source that looks like the hosted project (auth and storage schemas migrated by the
Auth and Storage services, 197 repo migrations, 11 scheduled jobs), not against the bare Postgres image:

| # | Finding | Effect | Fix |
|---|---|---|---|
| 1 | The restore target had the bare image's `auth` schema (5 tables). Production has 27, and its rows are in `data.sql` | **The first real run would have gone red** at the restore test (`column "email_confirmed_at" of relation "users" does not exist`), reproduced with #382's unchanged scripts | The backup now carries the structure of `auth` and `storage` (`managed_schema.sql`); the restore rebuilds both from the backup. No Auth/Storage version has to match |
| 2 | The app's trigger `on_auth_user_created` on `auth.users` was in no dump | Lost on restore: new logins would get no profile | In `managed_schema.sql` / `managed_late.sql`; count checked by the restore test |
| 3 | The migration history (`supabase_migrations.schema_migrations`, 215 rows) was in no dump | After a restore nobody could tell which migrations are applied | `migration_history.sql`; rows checked |
| 4 | The scheduled jobs (`cron.job`, 11 active on production) are extension data, which `pg_dump` never includes | After a restore, auto-submit, reminders and push sending would silently be off | `cron_jobs.csv` (the job list, not the run history); count checked |
| 5 | The restore target could reach the internet and pg_cron was live | A full production copy with scheduled jobs (one calls HTTP) must not be able to act | Docker `--internal` network (no route out, no published port) and `cron.launch_active_jobs = off`; rehearsal waits 70 s and finds 0 job runs |
| 6 | A new Supabase database grants every new function in `public` to `anon` by default; the dump only lists the app's real grants | After a plain restore **every function would be callable by `anon`** (the app revoked that) | The restore clears the target's default grants first; rehearsal: privileges of 1,375 objects identical, functions callable by `anon` 38 = 38 |
| 7 | A failed restore printed the failing row into the run log | Personal data in an Actions log | The restore prints file, line and error code only |
| 8 | Failure notice relied on GitHub's e-mail to whoever last edited the schedule | Easy to miss | Alert issue, see §4 |
| 9 | The schedule would start on merge, before any verified backup | — | Self-activating gate, see §4 |

Not in the backup, by design: `realtime` (transient messages), `vault` (0 secrets), pg_net's request queue, pg_cron's
run history (143,000 rows), and the database-level setting `TimeZone=Asia/Dhaka` (set by a repo migration).
Edge Functions and their secrets live outside the database; their code is in this repository.

## 6. Local rehearsal evidence (isolated, no production, no real R2, no secrets)

`bash scripts/test-backup-restore-rehearsal.sh` — 2026-12-13, **all checks passed**:
- 197 migrations on a production-like source; backup completed; artifact is OpenPGP **AES-256**, not readable as gzip
- restore test: 280 tables / 4,394 rows equal; 14 policies and 12 triggers on auth+storage; 11 scheduled jobs; 3 files size + SHA-256 + MD5 equal
- after restore: all 1,009 public/private functions identical; all 271 RLS policies identical; `auth` + `storage`
  structure identical (39 tables, 387 columns); privileges identical (1,375 objects)
- isolation: no route out, no published port, no scheduled job ran in 70 s
- failure cases: wrong passphrase → refused; production host as restore target → refused before any download;
  non-superuser target → refused; rehearsal switch inside GitHub Actions → refused; tampered artifact in R2 →
  SHA-256 mismatch, nothing restored
- `bash scripts/test-backup-preflight.sh`: 14/14 PASS · `scripts/db-drift/report.sh` on the restored copy: 0 / 0 / 0
- `actionlint` on both workflows: clean

What a rehearsal cannot prove: the 7 real settings, the real network path (session pooler, R2), and objects that
exist only on production. The first manual run proves those; until then the status is **not verified on production**.

## 7. Restoring for real

`scripts/restore-test-supabase.sh` is the reference procedure (order of files, default grants, roles). It refuses any
target that is not a throwaway on the same host, so it cannot overwrite production. A real restore into a new
Supabase project is a separate, Owner-approved drill (XZM-006I): there `auth` and `storage` are owned by the
platform, so `managed_schema.sql` is a reference and only `managed_late.sql` (the app's policies and triggers) is applied.

## 8. Still pending

- The 7 settings (§2), merge, first manual run and its evidence on #216.
- Production hotfix SQL (#364) and any migration: **not before** the first green backup and Owner approval.
- #382 was merged into `main` on 2026-12-13 (18:07 UTC) **with its original scripts**, before this audit (#402).
  Until #402 is merged, `main` still has finding 1: the first real run would stop at the restore test. So: merge
  #402 first, then start the first manual run.
- Backend release / rollback workflow (`supabase-release.yml`, came with #382): adjusted here only as far as the
  audited restore target requires. It grants `actions: read` to this workflow, restores as the throwaway
  database's superuser and applies the named files as `postgres` (the role of the production apply);
  `release-apply.sh` accepts the isolated copy's private address for a rehearsal and still refuses it for
  production. Covered by the rehearsal (`release rehearsal path`). Not to be used before the first green backup.
