#!/usr/bin/env bash
# XZM-006B — encrypted Supabase database + Storage backup to the private R2 bucket, with read-back verification.
# Production run: GitHub Actions → "Supabase backup verification" on main (environment production-backup).
# The database is only READ (pg_dump); nothing in Supabase is changed.
set -euo pipefail
umask 077

# Preflight: name every missing setting at once (never its value), instead of stopping at the first one.
# Secrets and the R2_ENDPOINT variable live in GitHub → Settings → Environments → production-backup.
missing=()
for name in SUPABASE_DB_URL SUPABASE_S3_ACCESS_KEY_ID SUPABASE_S3_SECRET_ACCESS_KEY \
            R2_ENDPOINT R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY BACKUP_PASSPHRASE; do
  [[ -n "${!name:-}" ]] || missing+=("$name")
done
if (( ${#missing[@]} )); then
  for name in "${missing[@]}"; do
    kind=secret; [[ $name == R2_ENDPOINT ]] && kind=variable
    echo "::error title=Backup not configured::$name is empty — add it as an environment $kind of 'production-backup'"
  done
  echo "Backup preflight failed: ${#missing[@]} of 7 settings missing. Nothing was read or uploaded." >&2
  exit 2
fi
if (( ${#BACKUP_PASSPHRASE} < 20 )); then
  echo "::error title=Backup not configured::BACKUP_PASSPHRASE is shorter than 20 characters" >&2
  exit 2
fi
for tool in supabase aws gpg tar python3 sha256sum psql; do
  command -v "$tool" >/dev/null || { echo "::error::required tool not found: $tool" >&2; exit 2; }
done

# Tier = R2 folder, and with it the retention (scripts/r2-backup-lifecycle.json): daily 15 days, weekly 85 days,
# monthly 366 days, release 180 days, manual kept until deleted by hand.
tier=${BACKUP_TIER:-manual}
[[ $tier =~ ^(manual|daily|weekly|monthly|release)$ ]] || { echo "::error::unknown BACKUP_TIER" >&2; exit 2; }
project_ref=ndgnhvbpmtxrpplgsslz
bucket=xzm-team-supabase-backups
storage_endpoint="https://$project_ref.storage.supabase.co/storage/v1/s3"
storage_region=ap-southeast-1
# Local rehearsal only (scripts/test-backup-restore-rehearsal.sh): every endpoint must be loopback, and it is
# refused inside GitHub Actions, so the production run can never be pointed anywhere else by this switch.
rehearsal=0
if [[ ${XZM_BACKUP_REHEARSAL:-} == 1 ]]; then
  [[ ${GITHUB_ACTIONS:-} == true ]] && { echo "::error::XZM_BACKUP_REHEARSAL is not allowed in GitHub Actions" >&2; exit 2; }
  rehearsal=1
  storage_endpoint=${REHEARSAL_STORAGE_ENDPOINT:?}
  storage_region=local
  bucket=${REHEARSAL_BUCKET:-$bucket}
fi
export BACKUP_PROJECT_REF="$project_ref" BACKUP_REHEARSAL="$rehearsal" BACKUP_STORAGE_ENDPOINT="$storage_endpoint" \
       BACKUP_STORAGE_REGION="$storage_region"
python3 - <<'PY'
import os
from urllib.parse import urlsplit
ref = os.environ["BACKUP_PROJECT_REF"]
# Do not include URL components or parser exception text: they can contain credentials.
def db_error(reason):
    raise SystemExit("Database URL must use the expected project and a direct or session connection. " + reason)

try:
    db = urlsplit(os.environ["SUPABASE_DB_URL"])
    db_port = db.port
except ValueError:
    db_error("Malformed URL or port; copy the Session pooler URI, percent-encode the password.")
r2 = urlsplit(os.environ["R2_ENDPOINT"])
if os.environ["BACKUP_REHEARSAL"] == "1":
    for url in (db, r2, urlsplit(os.environ["BACKUP_STORAGE_ENDPOINT"])):
        if url.hostname not in ("127.0.0.1", "localhost"):
            raise SystemExit("Rehearsal endpoints must be loopback.")
    raise SystemExit(0)
host = db.hostname or ""
if db.scheme not in ("postgresql", "postgres"):
    db_error("Scheme must be postgresql:// or postgres://; paste the whole URI, not only the password.")
if db_port not in (None, 5432):
    db_error("Port must be 5432 (Session pooler), not 6543.")
if not host:
    db_error("Host missing; check the whole URI and encode reserved password characters.")
if host == f"db.{ref}.supabase.co":
    pass
elif host.endswith(".pooler.supabase.com"):
    if not (db.username or "").endswith(f".{ref}"):
        db_error("Session pooler username must end with the expected project reference.")
else:
    db_error("Host does not match the expected project or Supabase pooler; check the URI and encode reserved password characters.")
if r2.scheme != "https" or r2.hostname != "80d49a409ddcfa2db3c7289621ce19ba.r2.cloudflarestorage.com" or r2.path not in ("", "/") or r2.username or r2.query or r2.fragment:
    raise SystemExit("Unexpected R2 endpoint.")
PY

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
mkdir database storage

# Test the exact R2 upload/download path before expensive database and Storage dumps.
# Only a random, synthetic object is written. Never print AWS stderr or credentials.
target_s3() {
  env -u AWS_SESSION_TOKEN -u AWS_SECURITY_TOKEN AWS_CONFIG_FILE=/dev/null AWS_SHARED_CREDENTIALS_FILE=/dev/null \
    AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" \
    aws --region auto --endpoint-url "$R2_ENDPOINT" "$@"
}
r2_preflight_error() {
  if grep -qi SignatureDoesNotMatch "$work/r2-preflight.err"; then
    echo "::error::R2 preflight: SignatureDoesNotMatch. Check matching S3 Access Key ID and Secret Access Key (not API token value). No database dump started." >&2
  elif grep -qi InvalidAccessKeyId "$work/r2-preflight.err"; then
    echo "::error::R2 preflight: InvalidAccessKeyId. Check the bucket-scoped S3 key ID. No database dump started." >&2
  elif grep -qi AccessDenied "$work/r2-preflight.err"; then
    echo "::error::R2 preflight: AccessDenied. Check Object Read & Write on the backup bucket. No database dump started." >&2
  else
    echo "::error::R2 preflight failed (upload, read-back or cleanup). Check R2 connectivity and permissions. No database dump started." >&2
  fi
  exit 3
}
probe_key="s3://$bucket/preflight/$(python3 -c 'import uuid; print(uuid.uuid4().hex)').txt"
printf "XZM R2 synthetic preflight\n" > "$work/r2-preflight.txt"
if ! target_s3 s3 cp "$work/r2-preflight.txt" "$probe_key" --only-show-errors > /dev/null 2>"$work/r2-preflight.err"; then
  r2_preflight_error
fi
probe_ok=1
if ! target_s3 s3 cp "$probe_key" "$work/r2-preflight-read.txt" --only-show-errors >/dev/null 2>"$work/r2-preflight.err"; then
  probe_ok=0
elif ! cmp -s "$work/r2-preflight.txt" "$work/r2-preflight-read.txt"; then
  probe_ok=0
fi
# Remove only this run's synthetic key, not any real backup.
if ! target_s3 s3 rm "$probe_key" --only-show-errors >/dev/null 2>"$work/r2-preflight-cleanup.err"; then
  if [[ $probe_ok == 1 ]]; then cp "$work/r2-preflight-cleanup.err" "$work/r2-preflight.err"; fi
  probe_ok=0
fi
[[ $probe_ok == 1 ]] || r2_preflight_error
rm -f -- "$work"/r2-preflight*.txt "$work"/r2-preflight*.err
echo "R2 preflight PASS: synthetic upload, read-back and cleanup verified."

supabase db dump --db-url "$SUPABASE_DB_URL" --role-only --file database/roles.sql
supabase db dump --db-url "$SUPABASE_DB_URL" --file database/schema.sql
supabase db dump --db-url "$SUPABASE_DB_URL" --data-only --use-copy --file database/data.sql
# The default schema dump leaves out the Supabase-managed schemas, and with them things the app owns there: its RLS
# policies on storage.objects, its trigger on auth.users, and the list of applied migrations. data.sql does carry the
# rows of auth.* and storage.*, so the backup also keeps the exact structure those rows were dumped from: a restore
# never depends on which Auth/Storage version the target happens to run.
supabase db dump --db-url "$SUPABASE_DB_URL" --schema auth,storage,supabase_migrations --file database/managed_schema.sql
supabase db dump --db-url "$SUPABASE_DB_URL" --data-only --use-copy --schema supabase_migrations --file database/migration_history.sql
# pg_cron's job list is extension data, which pg_dump never includes. Keep the list (not its run history) as CSV.
if [[ $(psql -X -At --dbname "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -c "select to_regclass('cron.job') is not null") == t ]]; then
  psql -X -q --dbname "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -c "\\copy (select jobid, schedule, command, nodename, nodeport, database, username, active, jobname from cron.job order by jobid) to 'database/cron_jobs.csv' with (format csv, header)"
else
  echo "jobid,schedule,command,nodename,nodeport,database,username,active,jobname" > database/cron_jobs.csv
fi
# Policies and triggers of the managed schemas call app functions, so a restore applies them after schema.sql.
# One statement per block; blocks are separated by a line holding only "--".
python3 - <<'PY'
import re
text = open("database/managed_schema.sql", encoding="utf-8").read()
late = re.findall(r'^CREATE (?:POLICY|(?:OR REPLACE )?(?:CONSTRAINT )?TRIGGER) .*?;$', text, flags=re.M | re.S)
with open("database/managed_late.sql", "w", encoding="utf-8") as out:
    out.write("-- Policies and triggers on Supabase-managed tables (apply after schema.sql)\n")
    out.writelines("--\n" + statement + "\n" for statement in late)
PY
for dump in database/{roles,schema,data,managed_schema,managed_late,migration_history}.sql database/cron_jobs.csv; do
  test -s "$dump"
done
grep -q '^COPY ' database/data.sql
grep -q '^COPY "supabase_migrations"' database/migration_history.sql
grep -Eq '^CREATE (TABLE|SCHEMA|FUNCTION)' database/schema.sql
grep -q '^CREATE TABLE IF NOT EXISTS "auth"."users"' database/managed_schema.sql

source_s3() {
  AWS_ACCESS_KEY_ID="$SUPABASE_S3_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$SUPABASE_S3_SECRET_ACCESS_KEY" \
    aws --region "$storage_region" --endpoint-url "$storage_endpoint" "$@"
}

source_s3 s3api list-buckets --output json > storage/buckets.json
python3 - <<'PY' > bucket-names
import json
import re
with open("storage/buckets.json") as source:
    buckets = json.load(source)["Buckets"]
if not buckets:
    raise SystemExit("No source buckets found.")
for bucket in buckets:
    name = bucket["Name"]
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", name):
        raise SystemExit("Unexpected source bucket name.")
    print(name)
PY

while IFS= read -r name; do
  mkdir -p "storage/objects/$name"
  source_s3 s3api list-objects-v2 --bucket "$name" --output json > "storage/$name.objects.json"
  export BACKUP_BUCKET_NAME="$name"
  python3 - <<'PY'
import hashlib
import json
import os
from pathlib import Path
import subprocess

name = os.environ["BACKUP_BUCKET_NAME"]
manifest = Path(f"storage/{name}.objects.json")
text = manifest.read_text().strip()
listing = json.loads(text) if text else {}
env = dict(os.environ, AWS_ACCESS_KEY_ID=os.environ["SUPABASE_S3_ACCESS_KEY_ID"],
           AWS_SECRET_ACCESS_KEY=os.environ["SUPABASE_S3_SECRET_ACCESS_KEY"])
for obj in listing.get("Contents", []):
    key = obj["Key"]
    filename = hashlib.sha256(key.encode("utf-8")).hexdigest()
    path = Path("storage/objects") / name / filename
    response = subprocess.run([
        "aws", "--region", os.environ["BACKUP_STORAGE_REGION"],
        "--endpoint-url", os.environ["BACKUP_STORAGE_ENDPOINT"],
        "s3api", "get-object", "--bucket", name, "--key", key,
        "--output", "json", str(path),
    ], env=env, capture_output=True, text=True)
    if response.returncode:
        raise SystemExit("Storage object download failed.")
    metadata = json.loads(response.stdout)
    if metadata.get("ETag") != obj["ETag"] or path.stat().st_size != obj["Size"]:
        raise SystemExit("Storage object changed during backup.")
    obj["BackupFilename"] = filename
    obj["BackupSha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
    obj["BackupMetadata"] = metadata
manifest.write_text(json.dumps(listing, ensure_ascii=False))
PY
done < bucket-names

# Plain-text manifest (no data, no secrets): row count per table, number of policies and triggers on the managed
# schemas, object count per bucket. The restore test compares the restored database and the decrypted files with it.
python3 - <<'PY' > manifest.json
import csv, json, re
from pathlib import Path
with open("database/cron_jobs.csv", encoding="utf-8", newline="") as jobs:
    cron_jobs = sum(1 for _ in csv.DictReader(jobs))
tables = {}
for dump in ("database/data.sql", "database/migration_history.sql"):
    current, rows = None, 0
    with open(dump, encoding="utf-8") as lines:
        for line in lines:
            if current is None:
                m = re.match(r'^COPY (\S+) ', line)
                if m:
                    current, rows = m.group(1), 0
            elif line == "\\.\n":
                tables[current] = tables.get(current, 0) + rows
                current = None
            else:
                rows += 1
buckets = {}
for listing in sorted(Path("storage").glob("*.objects.json")):
    contents = json.loads(listing.read_text() or "{}").get("Contents", [])
    buckets[listing.name[:-len(".objects.json")]] = {"objects": len(contents), "bytes": sum(o["Size"] for o in contents)}
late = open("database/managed_late.sql", encoding="utf-8").read()
print(json.dumps({"format": 2, "cron_jobs": cron_jobs,
                  "managed_policies": len(re.findall(r"^CREATE POLICY ", late, flags=re.M)),
                  "managed_triggers": len(re.findall(r"^CREATE (?:OR REPLACE )?(?:CONSTRAINT )?TRIGGER ", late, flags=re.M)),
                  "tables": tables, "table_rows": sum(tables.values()), "buckets": buckets}, indent=1, sort_keys=True))
PY

printf '%s\n' "$BACKUP_PASSPHRASE" > passphrase
for payload in database storage; do
  tar -czf "$payload.tar.gz" "$payload"
  gpg --batch --pinentry-mode loopback --passphrase-file passphrase --cipher-algo AES256 \
    --output "$payload.tar.gz.gpg" --symmetric "$payload.tar.gz"
done

run_id=${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}
key_prefix="$tier/$(TZ=Asia/Dhaka date +%F)-$run_id"
prefix="s3://$bucket/$key_prefix"
target_s3 s3 cp manifest.json "$prefix/manifest.json" --only-show-errors
mkdir downloaded
for payload in database storage; do
  artifact="$payload.tar.gz.gpg"
  sha256sum "$artifact" > "$artifact.sha256"
  target_s3 s3 cp "$artifact" "$prefix/$artifact" --only-show-errors
  target_s3 s3 cp "$artifact.sha256" "$prefix/$artifact.sha256" --only-show-errors
  target_s3 s3 cp "$prefix/$artifact" "downloaded/$artifact" --only-show-errors
  target_s3 s3 cp "$prefix/$artifact.sha256" "downloaded/$artifact.sha256" --only-show-errors
  (cd downloaded && sha256sum --check "$artifact.sha256")
  gpg --batch --pinentry-mode loopback --passphrase-file passphrase --decrypt "downloaded/$artifact" \
    | tar -dzf - "$payload"
done

date -u +%FT%TZ > verified.txt
target_s3 s3 cp verified.txt "$prefix/verified.txt" --only-show-errors

# Evidence: checksums and counts only.
{
  echo "### Backup $key_prefix — encrypted, uploaded, downloaded, checksum OK, decrypted and compared"
  echo
  echo '| Artifact | Bytes | SHA-256 |'
  echo '|---|---:|---|'
  for payload in database storage; do
    echo "| $payload.tar.gz.gpg | $(stat -c %s "$payload.tar.gz.gpg") | \`$(cut -d' ' -f1 "$payload.tar.gz.gpg.sha256")\` |"
  done
  python3 - <<'PY'
import json
m = json.load(open("manifest.json"))
objects = sum(b["objects"] for b in m["buckets"].values())
print(f"\nTables: {len(m['tables'])}, rows: {m['table_rows']}, policies/triggers on auth+storage: {m['managed_policies']}/{m['managed_triggers']}, scheduled jobs: {m['cron_jobs']}, buckets: {len(m['buckets'])}, objects: {objects}")
PY
  echo "Verified at $(cat verified.txt). R2 key prefix: \`$key_prefix/\`"
} > evidence.md
cat evidence.md
[[ -n ${GITHUB_STEP_SUMMARY:-} ]] && cat evidence.md >> "$GITHUB_STEP_SUMMARY"
[[ -n ${GITHUB_OUTPUT:-} ]] && echo "key_prefix=$key_prefix" >> "$GITHUB_OUTPUT"
[[ -n ${BACKUP_KEY_PREFIX_FILE:-} ]] && echo "$key_prefix" > "$BACKUP_KEY_PREFIX_FILE"
exit 0
