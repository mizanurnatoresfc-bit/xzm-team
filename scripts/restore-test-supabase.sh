#!/usr/bin/env bash
# XZM-006B / XZM-006I — restore test of one backup taken by scripts/backup-supabase.sh.
# Independently downloads the encrypted artifacts from R2, checks SHA-256, decrypts, restores the database into a
# THROWAWAY isolated database (scripts/restore-target.sh) and compares every table's row count, the policies and
# triggers on the Supabase-managed schemas and every Storage file's size + SHA-256 with the backup's manifest.
# Production is never written: the target must be this host (loopback or a private container address).
#
# Needs: R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, BACKUP_PASSPHRASE,
#        BACKUP_KEY_PREFIX (e.g. daily/2026-12-12-<run>-<attempt>),
#        RESTORE_DB_URL (superuser of the throwaway: RESTORE_TARGET_ROLE=supabase_admin scripts/restore-target.sh up).
set -euo pipefail
umask 077
script_dir=$(cd "$(dirname "$0")" && pwd)
for name in R2_ENDPOINT R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY BACKUP_PASSPHRASE BACKUP_KEY_PREFIX RESTORE_DB_URL; do
  [[ -n "${!name:-}" ]] || { echo "::error title=Restore test::$name is empty" >&2; exit 2; }
done
[[ $BACKUP_KEY_PREFIX =~ ^(manual|daily|weekly|monthly|release)/[A-Za-z0-9._-]+$ ]] || { echo "::error::unexpected BACKUP_KEY_PREFIX" >&2; exit 2; }
bucket=${RESTORE_BUCKET:-xzm-team-supabase-backups}
RESTORE_DB_URL="$RESTORE_DB_URL" python3 - <<'PY'
import ipaddress, os
from urllib.parse import urlsplit
host = urlsplit(os.environ["RESTORE_DB_URL"]).hostname or ""
try:
    local = host == "localhost" or ipaddress.ip_address(host).is_private
except ValueError:
    local = False
if not local:
    raise SystemExit("Restore target must be a throwaway database on this host (loopback or private address) — refusing.")
PY
[[ $(psql -X -At --dbname "$RESTORE_DB_URL" -c "select rolsuper from pg_roles where rolname = current_user") == t ]] \
  || { echo "::error title=Restore test::RESTORE_DB_URL must be the throwaway database's superuser (supabase_admin)" >&2; exit 2; }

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
for f in database/{roles,schema,data,managed_schema,managed_late,migration_history}.sql database/cron_jobs.csv; do test -s "$f"; done

step "4/5 restore into the throwaway database (single transaction)"
# The backup carries the structure of the Supabase-managed schemas. Rebuild them from it instead of trusting
# whatever the target image ships: managed_schema.sql without its policies and triggers first, then the app schema,
# then those policies and triggers (they call app functions), then every row.
python3 - <<'PY'
import re
# roles.sql creates the roles this image does not know yet; one the image already has must not stop the restore.
roles = open("database/roles.sql", encoding="utf-8").read()
roles = re.sub(r'^(CREATE ROLE "[^"]+");$', r"DO $$ BEGIN \1; EXCEPTION WHEN duplicate_object THEN NULL; END $$;", roles, flags=re.M)
open("database/roles.restore.sql", "w", encoding="utf-8").write(roles)
text = open("database/managed_schema.sql", encoding="utf-8").read()
late = [block.strip("\n") for block in open("database/managed_late.sql", encoding="utf-8").read().split("\n--\n")[1:]]
for statement in late:
    if text.count(statement) != 1:
        raise SystemExit("managed_late.sql does not match managed_schema.sql")
    text = text.replace(statement, "")
open("database/managed_early.sql", "w", encoding="utf-8").write(text)
PY
# A new Supabase database grants every new table and function in public to anon/authenticated/service_role by
# default. The dump only lists the grants the app really has, so without this step every restored function would
# also be callable by anon. Clear the target's defaults first; schema.sql then sets the app's own.
no_default_grants=$(for kind in TABLES FUNCTIONS SEQUENCES; do
  echo "ALTER DEFAULT PRIVILEGES FOR ROLE postgres, supabase_admin IN SCHEMA public REVOKE ALL ON $kind FROM anon, authenticated, service_role;"
done)
# VERBOSITY=sqlstate: a failing row must never be printed into the run log; the file, line and error code are enough.
PGOPTIONS='-c client_min_messages=warning' \
psql -X -q --single-transaction -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate --dbname "$RESTORE_DB_URL" \
  --command 'DROP SCHEMA IF EXISTS auth CASCADE; DROP SCHEMA IF EXISTS storage CASCADE; DROP SCHEMA IF EXISTS supabase_migrations CASCADE' \
  --command "$no_default_grants" \
  --file "$script_dir/restore-platform-roles.sql" \
  --file database/roles.restore.sql --file database/managed_early.sql --file database/schema.sql --file database/managed_late.sql \
  --command 'SET session_replication_role = replica' --file database/data.sql \
  --command 'SET session_replication_role = replica' --file database/migration_history.sql \
  --command 'SET session_replication_role = replica' \
  --command "\\copy cron.job (jobid, schedule, command, nodename, nodeport, database, username, active, jobname) from 'database/cron_jobs.csv' with (format csv, header)" \
  > restore.log 2> restore.err || {
    grep -E 'ERROR|FATAL' restore.err | head -5 >&2
    # Emit only fixed statement categories and allowlisted platform role names, never SQL or error details.
    python3 - <<'PYDIAG' >&2
import re
from pathlib import Path
error = Path('restore.err').read_text(errors='replace')
m = re.search(r'psql:database/(roles\.restore\.sql):(\d+): ERROR:\s+42704\b', error)
if m:
    lines = Path('database/roles.restore.sql').read_text().splitlines()
    index = int(m.group(2)) - 1
    if 0 <= index < len(lines):
        line = lines[index].strip()
        kinds = ('ALTER ROLE', 'CREATE ROLE', 'GRANT', 'REVOKE', 'SET', 'DO')
        kind = next((k for k in kinds if line.upper().startswith(k + ' ')), 'OTHER')
        known = ('anon', 'authenticated', 'authenticator', 'dashboard_user', 'pgbouncer', 'postgres', 'service_role', 'supabase_admin', 'supabase_auth_admin', 'supabase_etl_admin', 'supabase_functions_admin', 'supabase_privileged_role', 'supabase_read_only_user', 'supabase_realtime_admin', 'supabase_replication_admin', 'supabase_storage_admin')
        roles = [r for r in known if re.search(r'(?<![A-Za-z0-9_])' + r + r'(?![A-Za-z0-9_])', line)]
        print('Restore role diagnostic: SQLSTATE 42704; statement category:', kind, '; known platform roles:', ', '.join(roles) or 'none')
PYDIAG
    echo "RESTORE TEST FAILED: the backup did not load into the throwaway database (codes: postgresql.org/docs/17/errcodes-appendix.html)" >&2
    exit 1; }

step "5/5 compare with the manifest"
psql -X -At --dbname "$RESTORE_DB_URL" -v ON_ERROR_STOP=1 > restored-counts.json <<'SQL'
select coalesce(json_object_agg(schemaname || '.' || relname, n), '{}')
from (select n.nspname as schemaname, c.relname,
             (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint as n
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r','p') and n.nspname not in ('pg_catalog','information_schema','pg_toast')) t;
SQL
psql -X -At --dbname "$RESTORE_DB_URL" -v ON_ERROR_STOP=1 > restored-managed.json <<'SQL'
select json_build_object(
  'cron_jobs', (select count(*) from cron.job),
  'policies', (select count(*) from pg_policies where schemaname in ('auth', 'storage', 'supabase_migrations')),
  'triggers', (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
               where not t.tgisinternal and n.nspname in ('auth', 'storage', 'supabase_migrations')));
SQL
python3 - <<'PY'
import hashlib, json, sys
from pathlib import Path
manifest = json.load(open("manifest.json"))
restored = json.loads(Path("restored-counts.json").read_text())
managed = json.loads(Path("restored-managed.json").read_text())
problems = []
for kind in ("policies", "triggers"):
    if managed[kind] != manifest[f"managed_{kind}"]:
        problems.append(f"{kind} on auth/storage: backup {manifest[f'managed_{kind}']}, restored {managed[kind]}")
if managed["cron_jobs"] != manifest["cron_jobs"]:
    problems.append(f"scheduled jobs: backup {manifest['cron_jobs']}, restored {managed['cron_jobs']}")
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
print(f"tables compared: {len(manifest['tables'])}, rows: {manifest['table_rows']} — all equal; "
      f"policies/triggers on auth+storage: {managed['policies']}/{managed['triggers']}, scheduled jobs: {managed['cron_jobs']} — equal")
print(f"storage objects verified (size + SHA-256 + source MD5): {objects} in {len(manifest['buckets'])} buckets")
PY
# Mark the backup in R2 as restore-tested (a time stamp, nothing else).
date -u +%FT%TZ > restore-tested.txt
target_s3 s3 cp restore-tested.txt "s3://$bucket/$BACKUP_KEY_PREFIX/restore-tested.txt" --only-show-errors
{
  echo "### Restore test $BACKUP_KEY_PREFIX — PASSED"
  echo "Downloaded from R2 independently, SHA-256 OK, decrypted, restored into an isolated throwaway Postgres 17"
  echo "(no route out, no scheduled jobs). Every table's row count, the policies and triggers on auth/storage and"
  echo "every Storage file's size/SHA-256 equal the backup manifest."
  echo "Backup verified at: $(cat verified.txt) · restore-tested at: $(cat restore-tested.txt)"
} | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
