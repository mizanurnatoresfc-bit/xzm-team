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
for tool in supabase aws gpg tar python3 sha256sum; do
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
db = urlsplit(os.environ["SUPABASE_DB_URL"])
r2 = urlsplit(os.environ["R2_ENDPOINT"])
if os.environ["BACKUP_REHEARSAL"] == "1":
    for url in (db, r2, urlsplit(os.environ["BACKUP_STORAGE_ENDPOINT"])):
        if url.hostname not in ("127.0.0.1", "localhost"):
            raise SystemExit("Rehearsal endpoints must be loopback.")
    raise SystemExit(0)
host = db.hostname or ""
direct = host == f"db.{ref}.supabase.co" and db.port in (None, 5432)
pooled = host.endswith(".pooler.supabase.com") and db.port in (None, 5432) and (db.username or "").endswith(f".{ref}")
if db.scheme not in ("postgresql", "postgres") or not (direct or pooled):
    raise SystemExit("Database URL must use the expected project and a direct or session connection.")
if r2.scheme != "https" or r2.hostname != "80d49a409ddcfa2db3c7289621ce19ba.r2.cloudflarestorage.com" or r2.path not in ("", "/") or r2.username or r2.query or r2.fragment:
    raise SystemExit("Unexpected R2 endpoint.")
PY

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
mkdir database storage

supabase db dump --db-url "$SUPABASE_DB_URL" --role-only --file database/roles.sql
supabase db dump --db-url "$SUPABASE_DB_URL" --file database/schema.sql
supabase db dump --db-url "$SUPABASE_DB_URL" --data-only --use-copy --file database/data.sql
# The default schema dump leaves out Supabase-managed schemas, and with them the app's RLS policies on
# storage.objects. Keep the storage schema for reference and its CREATE POLICY statements for the restore.
supabase db dump --db-url "$SUPABASE_DB_URL" --schema storage --file database/storage_schema.sql
python3 - <<'PY'
import re
text = open("database/storage_schema.sql", encoding="utf-8").read()
policies = re.findall(r'^CREATE POLICY .*?;$', text, flags=re.M | re.S)
with open("database/storage_policies.sql", "w", encoding="utf-8") as out:
    out.write("-- RLS policies on Supabase-managed storage tables (not in schema.sql)\n")
    out.writelines(p + "\n" for p in policies)
PY
for dump in database/{roles,schema,data,storage_schema,storage_policies}.sql; do
  test -s "$dump"
done
grep -q '^COPY ' database/data.sql
grep -Eq '^CREATE (TABLE|SCHEMA|FUNCTION)' database/schema.sql

source_s3() {
  AWS_ACCESS_KEY_ID="$SUPABASE_S3_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$SUPABASE_S3_SECRET_ACCESS_KEY" \
    aws --region "$storage_region" --endpoint-url "$storage_endpoint" "$@"
}
target_s3() {
  AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" \
    aws --region auto --endpoint-url "$R2_ENDPOINT" "$@"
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

# Plain-text manifest (no data, no secrets): row count per table and object count per bucket. The restore test
# compares the restored database and the decrypted Storage files against it.
python3 - <<'PY' > manifest.json
import json, re
from pathlib import Path
tables, current, rows = {}, None, 0
with open("database/data.sql", encoding="utf-8") as dump:
    for line in dump:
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
policies = open("database/storage_policies.sql", encoding="utf-8").read().count("CREATE POLICY ")
print(json.dumps({"format": 1, "storage_policies": policies, "tables": tables, "table_rows": sum(tables.values()), "buckets": buckets}, indent=1, sort_keys=True))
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
print(f"\nTables: {len(m['tables'])}, rows: {m['table_rows']}, storage RLS policies: {m['storage_policies']}, buckets: {len(m['buckets'])}, objects: {objects}")
PY
  echo "Verified at $(cat verified.txt). R2 key prefix: \`$key_prefix/\`"
} > evidence.md
cat evidence.md
[[ -n ${GITHUB_STEP_SUMMARY:-} ]] && cat evidence.md >> "$GITHUB_STEP_SUMMARY"
[[ -n ${GITHUB_OUTPUT:-} ]] && echo "key_prefix=$key_prefix" >> "$GITHUB_OUTPUT"
[[ -n ${BACKUP_KEY_PREFIX_FILE:-} ]] && echo "$key_prefix" > "$BACKUP_KEY_PREFIX_FILE"
exit 0
