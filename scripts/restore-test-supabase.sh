#!/usr/bin/env bash
# XZM-006B / XZM-006I — restore test of one backup taken by scripts/backup-supabase.sh.
# Independently downloads the encrypted artifacts from R2, checks SHA-256, decrypts, restores the database into a
# THROWAWAY loopback database (scripts/restore-target.sh) and compares every table's row count and every Storage
# file's size + SHA-256 with the backup's manifest. Production is never written: the target must be 127.0.0.1.
#
# Needs: R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, BACKUP_PASSPHRASE,
#        BACKUP_KEY_PREFIX (e.g. daily/2026-12-12-<run>-<attempt>), RESTORE_DB_URL (loopback only).
set -euo pipefail
umask 077
for name in R2_ENDPOINT R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY BACKUP_PASSPHRASE BACKUP_KEY_PREFIX RESTORE_DB_URL; do
  [[ -n "${!name:-}" ]] || { echo "::error title=Restore test::$name is empty" >&2; exit 2; }
done
[[ $BACKUP_KEY_PREFIX =~ ^(manual|daily|weekly|monthly|release)/[A-Za-z0-9._-]+$ ]] || { echo "::error::unexpected BACKUP_KEY_PREFIX" >&2; exit 2; }
bucket=${RESTORE_BUCKET:-xzm-team-supabase-backups}
RESTORE_DB_URL="$RESTORE_DB_URL" python3 - <<'PY'
import os
from urllib.parse import urlsplit
if urlsplit(os.environ["RESTORE_DB_URL"]).hostname not in ("127.0.0.1", "localhost"):
    raise SystemExit("Restore target must be a loopback (throwaway) database — refusing.")
PY

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
target_s3() {
  AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" \
    aws --region auto --endpoint-url "$R2_ENDPOINT" "$@"
}
step() { echo "== $*"; }

step "1/5 download from R2: $BACKUP_KEY_PREFIX/"
for file in manifest.json verified.txt database.tar.gz.gpg database.tar.gz.gpg.sha256 storage.tar.gz.gpg storage.tar.gz.gpg.sha256; do
  target_s3 s3 cp "s3://$bucket/$BACKUP_KEY_PREFIX/$file" "$file" --only-show-errors
done

step "2/5 SHA-256"
sha256sum --check database.tar.gz.gpg.sha256 storage.tar.gz.gpg.sha256

step "3/5 decrypt + unpack"
printf '%s\n' "$BACKUP_PASSPHRASE" > passphrase
for payload in database storage; do
  gpg --batch --quiet --pinentry-mode loopback --passphrase-file passphrase --decrypt "$payload.tar.gz.gpg" | tar -xzf -
done
rm -f passphrase
for f in database/roles.sql database/schema.sql database/data.sql database/storage_policies.sql; do test -s "$f"; done

step "4/5 restore into the throwaway database (single transaction)"
# Empty COPY blocks carry no rows but still need INSERT rights; Supabase-managed tables such as
# storage.buckets_vectors refuse those to the postgres role, as on a new hosted project. Drop only empty blocks.
python3 - <<'PY'
import re
out, block = [], None
with open("database/data.sql", encoding="utf-8") as dump:
    for line in dump:
        if block is None and re.match(r"^COPY \S+ .* FROM stdin;$", line):
            block = [line]
        elif block is not None:
            block.append(line)
            if line == "\\.\n":
                if len(block) > 2:
                    out.extend(block)
                block = None
        else:
            out.append(line)
open("database/data.restore.sql", "w", encoding="utf-8").writelines(out)
PY
psql -X -q --single-transaction -v ON_ERROR_STOP=1 --dbname "$RESTORE_DB_URL" \
  --file database/roles.sql --file database/schema.sql --file database/storage_policies.sql \
  --command 'SET session_replication_role = replica' --file database/data.restore.sql > restore.log

step "5/5 compare with the manifest"
psql -X -At --dbname "$RESTORE_DB_URL" -v ON_ERROR_STOP=1 > restored-counts.json <<'SQL'
select coalesce(json_object_agg(schemaname || '.' || relname, n), '{}')
from (select n.nspname as schemaname, c.relname,
             (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint as n
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r','p') and n.nspname not in ('pg_catalog','information_schema','pg_toast')) t;
SQL
psql -X -At --dbname "$RESTORE_DB_URL" -c "select count(*) from pg_policies where schemaname = 'storage'" > restored-policies.txt
python3 - <<'PY'
import hashlib, json, sys
from pathlib import Path
manifest = json.load(open("manifest.json"))
restored = json.loads(Path("restored-counts.json").read_text())
problems = []
policies = int(open("restored-policies.txt").read())
if policies != manifest["storage_policies"]:
    problems.append(f"storage RLS policies: backup {manifest['storage_policies']}, restored {policies}")
for table, rows in manifest["tables"].items():
    got = restored.get(table.replace('"', ''))  # pg_dump quotes identifiers: "public"."t" → public.t
    if got != rows:
        problems.append(f"table {table}: backup {rows} rows, restored {got}")
objects = 0
for name, expect in manifest["buckets"].items():
    listing = json.loads(Path(f"storage/{name}.objects.json").read_text() or "{}").get("Contents", [])
    if len(listing) != expect["objects"]:
        problems.append(f"bucket {name}: manifest {expect['objects']} objects, listing {len(listing)}")
    for obj in listing:
        path = Path("storage/objects") / name / obj["BackupFilename"]
        if not path.is_file() or path.stat().st_size != obj["Size"]:
            problems.append(f"bucket {name}: object missing or wrong size")
            continue
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != obj["BackupSha256"]:
            problems.append(f"bucket {name}: object SHA-256 differs")
        etag = obj["ETag"].strip('"')
        if "-" not in etag and hashlib.md5(data).hexdigest() != etag:
            problems.append(f"bucket {name}: object MD5 differs from source ETag")
        objects += 1
if problems:
    print("RESTORE TEST FAILED:", *problems[:30], sep="\n  ")
    sys.exit(1)
print(f"tables compared: {len(manifest['tables'])}, rows: {manifest['table_rows']} — all equal; storage RLS policies: {policies}")
print(f"storage objects verified (size + SHA-256 + source MD5): {objects} in {len(manifest['buckets'])} buckets")
PY
{
  echo "### Restore test $BACKUP_KEY_PREFIX — PASSED"
  echo "Downloaded from R2 independently, SHA-256 OK, decrypted, restored into an isolated throwaway Postgres 17,"
  echo "every table's row count, the storage RLS policies and every Storage file's size/SHA-256 equal the backup manifest."
  echo "Backup verified at: $(cat verified.txt)"
} | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
