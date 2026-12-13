# XZM-006B — Production Backup: Owner setup (P0, #216 / #364 / #381)

Date: 2026-12-12 (Asia/Dhaka). Uses the existing Supabase project and the existing private Cloudflare R2 bucket.
No new server and no new module. No production database change: the backup only **reads**
(`supabase db dump`), and the restore test runs on a throwaway database inside the GitHub runner.
This PR does not touch ChatGPT's #380 staging queue (`release-tests.yml`).

## 1. What was verified (2026-12-11 21:30 UTC, read-only)

| Check | Result |
|---|---|
| Latest runs of *Supabase backup verification* (48805993858, 48815130795, 48820565645, 48823319235 — 2026-12-11) | All failed at the first step; **all 7 settings empty** in each log |
| Supabase project `ndgnhvbpmtxrpplgsslz` | `ACTIVE_HEALTHY`, Postgres 17, region `ap-southeast-1` |
| R2 bucket `xzm-team-supabase-backups` | Exists, Standard, APAC; public `r2.dev` URL **disabled**, **no** custom domain |
| R2 contents | **No database/Storage backup yet.** Only 58 unrelated objects under `manual/khata-audit-recovery-2026-12-08/` (left untouched) |
| R2 endpoint in the script | Account `80d49a409ddcfa2db3c7289621ce19ba` = the bucket's account |

**Conclusion:** the code is ready. The only thing blocking backups is these 7 settings, which only the Owner can enter.

## 2. The 7 settings: Owner steps

All 7 go to **one place**:
👉 https://github.com/mizanurnatoresfc-bit/xzm-team/settings/environments → **production-backup**
(6 under **Environment secrets → Add environment secret**, 1 under **Environment variables → Add environment variable**).
Don't put any value in an issue, PR, chat or file.

### ① `SUPABASE_DB_URL` (secret)
1. Open: https://supabase.com/dashboard/project/ndgnhvbpmtxrpplgsslz?showConnect=true
2. **Connection String → Method: `Session pooler`**. Don't choose Direct connection: on the Free plan it is IPv6-only, and GitHub runners cannot reach it.
   Don't choose Transaction pooler (6543) either. The script refuses it.
3. The format looks like `postgresql://postgres.ndgnhvbpmtxrpplgsslz:[YOUR-PASSWORD]@aws-…-ap-southeast-1.pooler.supabase.com:5432/postgres`.
   Put the database password in place of `[YOUR-PASSWORD]`.
4. If you don't know the password: https://supabase.com/dashboard/project/ndgnhvbpmtxrpplgsslz/database/settings → *Reset database password*.
   ⚠️ After a reset, anything else that uses the old password must be updated.

### ② `SUPABASE_S3_ACCESS_KEY_ID` and ③ `SUPABASE_S3_SECRET_ACCESS_KEY` (secret)
1. Open: https://supabase.com/dashboard/project/ndgnhvbpmtxrpplgsslz/storage/s3
   (if the link doesn't open: Dashboard → **Storage → S3 / Settings → S3 Connection**)
2. Check that **S3 connection** is enabled → **New access key** → description `github-backup` → Create.
3. Put the Access key ID in ② and the Secret access key in ③. The secret is shown only once.
   (This key can access every bucket, so keep it only in GitHub.)

### ④ `R2_ENDPOINT` (**variable**, not a secret)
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

(Optional but recommended: on the same page under **Deployment branches and tags → Selected branches → `main`**.)

## 3. Running it (after these 7 are added and this PR is merged)

1. https://github.com/mizanurnatoresfc-bit/xzm-team/actions/workflows/supabase-backup.yml → **Run workflow** → Branch `main` → Run.
2. A green run means all of these are complete:

| Step | What it proves |
|---|---|
| Preflight self-test | All 7 settings are present and correct (no value is printed) |
| Encrypted backup | roles/schema/data + storage RLS policies + every Storage file → `tar.gz` → **GPG AES-256** encrypted |
| Checksum | SHA-256 of each encrypted file is uploaded to R2 alongside it |
| Download verification | Downloaded again from R2 → `sha256sum --check` OK → decrypted and compared byte for byte with the original |
| Restore test | **Downloaded independently** from R2 → SHA-256 → decrypt → restore into a throwaway Postgres 17 inside the runner (single transaction) → every table's row count, the storage RLS policies, and every file's size + SHA-256 + source MD5 equal the manifest |

3. The run's **Summary** page shows the evidence: the SHA-256 and size of each artifact, the number of tables, rows, policies and files, and the R2 key prefix.
   Copy that summary as a comment on #216 (it contains no secrets).

If it fails: the preflight names the missing or wrong setting (never its value). Fix it and run again.

## 4. Gaps found and fixed in this PR

- **Storage RLS policies were not in the backup.** `supabase db dump` leaves out Supabase-managed schemas, so the app's
  14 policies on `storage.objects` (employee-docs, da-evidence, sorting-slips …) were missing from the dump.
  After a restore those files would have been unusable. Now `storage_schema.sql` + `storage_policies.sql` are included, and the restore test checks the count.
- **Restore of empty managed tables.** `storage.buckets_vectors` and similar empty tables refuse COPY to the `postgres` role
  (as on a new hosted project). The restore drops only COPY blocks that have no rows.
- **There was no restore test.** Now it runs on every backup.

## 5. Local rehearsal evidence (isolated, no production)

`bash scripts/test-backup-restore-rehearsal.sh`: throwaway Supabase Postgres 17.6 + Storage API (all 196 repo migrations),
local S3 standing in for R2, the same scripts. Result: **all checks passed**
- backup completed; artifact is OpenPGP and **AES-256** (cipher 9), not readable as gzip
- restore test: 256 tables / 4,384 rows equal; 14 storage policies; 3 files size + SHA-256 + MD5 equal
- all 1,009 public/private functions are identical after restore (body, SECURITY DEFINER, settings); all 271 RLS policies identical
- failure cases: wrong passphrase → refused; production host as restore target → refused before any download;
  rehearsal switch inside GitHub Actions → refused; tampered artifact in R2 → SHA-256 mismatch, nothing restored
- `bash scripts/test-backup-preflight.sh`: 14/14 PASS

## 6. Automatic backup and retention (ready; it starts on its own once the 7 settings are in and this PR is merged)

- **Every night at 03:43 Bangladesh time** (cron `43 21 * * *` UTC) the same workflow runs by itself: backup → R2 → checksum → restore test → drift report.
- The R2 folder sets how long a backup is kept. The rules **are already applied** on the bucket (2026-12-11, through the Cloudflare API; source: `scripts/r2-backup-lifecycle.json`):

| Folder | When | Kept for |
|---|---|---|
| `daily/` | every night | 15 days (≈14 restore points) |
| `weekly/` | Fridays | 85 days (≈12 weeks) |
| `monthly/` | the 1st of each month | 366 days (12 months) |
| `release/` | before every backend release (`supabase-release.yml`) | 180 days |
| `manual/` | a run started by hand | never deleted automatically |

  The existing 58 `manual/khata-audit-recovery-2026-12-08/` files are untouched (no rule matches `manual/`).
- **Schema drift report** (`scripts/db-drift/report.sh`): on every run it builds main's migrations into a throwaway
  database and compares it with the **restored copy** of production (never production itself). It never fails the
  backup; the result is in the run's Summary.
- If a night's run fails, GitHub emails the person who last changed the workflow schedule. Owner: turn on
  *Settings → Notifications → Actions → "Only notify for failed workflows"* at https://github.com/settings/notifications.

## 7. Still pending

- First real production run + its evidence: after the Owner adds the 7 settings.
- Production hotfix SQL (#364): **do not apply** until the backup is green and the Owner has approved it.
- Backend release / rollback: see `XZM-006C_BACKEND_RELEASE_ROLLBACK_2026-12-12.md`.
