#!/usr/bin/env bash
# Local, isolated rehearsal of the whole XZM-006B chain — no production, no real R2, no secrets:
#   source = throwaway production-LIKE database: Supabase Postgres 17 with the auth and storage schemas migrated by
#            the Auth and Storage services (as on a hosted project), every repo migration, test rows/files,
#   R2     = a local S3 server (moto) on 127.0.0.1,
#   then   scripts/backup-supabase.sh (dump → encrypt → SHA-256 → upload → download → verify → decrypt)
#   and    scripts/restore-test-supabase.sh (independent download → SHA-256 → decrypt → restore into a second
#          ISOLATED throwaway database → row counts, managed-schema structure, scheduled jobs and file hashes
#          equal the manifest; the copy has no route out and runs no scheduled job),
#   plus the release rehearsal path (scripts/release-apply.sh against the restored copy)
#   and failure cases (tampered artifact, wrong passphrase, remote target, rehearsal switch in Actions).
# Needs docker, psql, aws, gpg, supabase CLI and python3 with moto[server]. Usage:
#   bash scripts/test-backup-restore-rehearsal.sh
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP=$(mktemp -d)
SRC_PORT=55432 S3_PORT=55434 R2_PORT=55435
PYTHON=${REHEARSAL_PYTHON:-python3}
cleanup() {
  RESTORE_TARGET_NAME=xzm-rehearsal-src bash "$ROOT/scripts/restore-target.sh" down
  bash "$ROOT/scripts/restore-target.sh" down
  [[ -n ${MOTO_PID:-} ]] && kill "$MOTO_PID" 2>/dev/null
  rm -rf -- "$TMP"
}
trap cleanup EXIT
fail=0
pass() { echo "PASS: $*"; }
bad() { echo "FAIL: $*"; fail=1; }

echo "== source: throwaway production-like database (Auth + Storage migrated), all repo migrations"
SRC_URL=$(RESTORE_TARGET_NAME=xzm-rehearsal-src RESTORE_TARGET_SERVICES=1 RESTORE_TARGET_S3_PORT=$S3_PORT \
  RESTORE_TARGET_S3_KEY=rehearsal-src RESTORE_TARGET_S3_SECRET=rehearsal-src-secret-not-real \
  bash "$ROOT/scripts/restore-target.sh" up $SRC_PORT) || { echo "source did not start"; exit 1; }
n=0
for f in "$ROOT"/supabase/migrations/*.sql; do
  psql -X -q -1 -v ON_ERROR_STOP=1 --dbname "$SRC_URL" -f "$f" >/dev/null 2>"$TMP/migrate.err" \
    || { bad "migration $(basename "$f")"; head -3 "$TMP/migrate.err"; exit 1; }
  n=$((n+1))
done
pass "$n migrations applied to the throwaway source"
# Rows in tables that only exist after the Auth service's migrations, and a migration history as on production.
psql -X -q --dbname "$SRC_URL" -v ON_ERROR_STOP=1 >/dev/null <<'SQL' && pass "auth users, identities, sessions and migration history seeded" || bad "seed rows"
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data,
                        raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous)
  select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
         'rehearsal' || g || '@example.invalid', 'x', now(), '{"provider":"email"}', '{}', now(), now(), false, false
  from generate_series(1, 5) g;
insert into auth.identities (id, provider_id, user_id, identity_data, provider, created_at, updated_at)
  select gen_random_uuid(), id::text, id, jsonb_build_object('sub', id::text, 'email', email), 'email', now(), now() from auth.users;
insert into auth.sessions (id, user_id, created_at, updated_at) select gen_random_uuid(), id, now(), now() from auth.users limit 2;
create role xzm_rehearsal_reader nologin;
grant select on public.zones to xzm_rehearsal_reader;
create schema supabase_migrations;
create table supabase_migrations.schema_migrations (version text primary key, statements text[], name text);
insert into supabase_migrations.schema_migrations
  select '202611110001' || g, array['select 1;', E'line one\nline two'], 'rehearsal_' || g from generate_series(10, 14) g;
insert into supabase_migrations.schema_migrations (version, name) values ('20261111000100', 'foundation');
SQL
head -c 300000 /dev/urandom > "$TMP/nid.pdf"; printf 'হাজিরা স্লিপ\n' > "$TMP/slip.jpg"
src_s3() { AWS_ACCESS_KEY_ID=rehearsal-src AWS_SECRET_ACCESS_KEY=rehearsal-src-secret-not-real \
  aws --region local --endpoint-url "http://127.0.0.1:$S3_PORT/s3" "$@"; }
for _ in $(seq 30); do src_s3 s3api list-buckets >/dev/null 2>&1 && break; sleep 2; done
src_s3 s3 cp "$TMP/nid.pdf" s3://employee-docs/emp-001/nid.pdf --content-type application/pdf --only-show-errors &&
src_s3 s3 cp "$TMP/slip.jpg" "s3://sorting-slips/2026-12/slip 01.jpg" --content-type image/jpeg --only-show-errors &&
src_s3 s3 cp "$TMP/nid.pdf" s3://vehicle-docs/v1/reg.pdf --content-type application/pdf --only-show-errors \
  && pass "3 Storage files uploaded to the source (Bangla content, a space in one key)" || bad "seed Storage files"

echo "== R2 stand-in: local S3 on 127.0.0.1:$R2_PORT"
"$PYTHON" -m moto.server -H 127.0.0.1 -p $R2_PORT >"$TMP/moto.log" 2>&1 & MOTO_PID=$!
export R2_ENDPOINT=http://127.0.0.1:$R2_PORT R2_ACCESS_KEY_ID=rehearsal-r2 R2_SECRET_ACCESS_KEY=rehearsal-r2-secret
r2() { AWS_ACCESS_KEY_ID=$R2_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY=$R2_SECRET_ACCESS_KEY aws --region us-east-1 --endpoint-url "$R2_ENDPOINT" "$@"; }
for _ in $(seq 30); do r2 s3api list-buckets >/dev/null 2>&1 && break; sleep 1; done
r2 s3api create-bucket --bucket xzm-team-supabase-backups >/dev/null && pass "R2 stand-in bucket created"

export SUPABASE_DB_URL=$SRC_URL SUPABASE_S3_ACCESS_KEY_ID=rehearsal-src SUPABASE_S3_SECRET_ACCESS_KEY=rehearsal-src-secret-not-real
export BACKUP_PASSPHRASE=rehearsal-passphrase-not-for-production-0123
export XZM_BACKUP_REHEARSAL=1 REHEARSAL_STORAGE_ENDPOINT=http://127.0.0.1:$S3_PORT/s3
export GITHUB_RUN_ID=rehearsal-$(date -u +%Y%m%d%H%M%S) GITHUB_RUN_ATTEMPT=1 BACKUP_TIER=daily BACKUP_KEY_PREFIX_FILE=$TMP/prefix
unset GITHUB_ACTIONS GITHUB_STEP_SUMMARY GITHUB_OUTPUT

echo "== backup: dump → encrypt → SHA-256 → upload → download → verify → decrypt"
if bash "$ROOT/scripts/backup-supabase.sh" >"$TMP/backup.log" 2>&1; then
  pass "backup-supabase.sh completed"; sed -n '/^### Backup/,$p' "$TMP/backup.log"
else bad "backup-supabase.sh"; tail -20 "$TMP/backup.log"; exit 1; fi
export BACKUP_KEY_PREFIX=$(cat "$TMP/prefix")
[[ $BACKUP_KEY_PREFIX =~ ^daily/[0-9]{4}-[0-9]{2}-[0-9]{2}-rehearsal- ]] && pass "tier folder: $BACKUP_KEY_PREFIX/ (daily → 15-day R2 lifecycle)" || bad "tier folder wrong: $BACKUP_KEY_PREFIX"
BACKUP_TIER=hourly bash "$ROOT/scripts/backup-supabase.sh" >"$TMP/f0.log" 2>&1 \
  && bad "unknown tier accepted" || { grep -q 'unknown BACKUP_TIER' "$TMP/f0.log" && pass "unknown backup tier → refused" || bad "unknown tier: wrong error"; }
r2 s3 ls "s3://xzm-team-supabase-backups/$BACKUP_KEY_PREFIX/" | awk '{print "      R2: "$4" ("$3" bytes)"}'
r2 s3 cp "s3://xzm-team-supabase-backups/$BACKUP_KEY_PREFIX/database.tar.gz.gpg" "$TMP/db.gpg" --only-show-errors
head -c 2 "$TMP/db.gpg" | od -An -tx1 | grep -q '8c 0d' && ! zcat "$TMP/db.gpg" >/dev/null 2>&1 \
  && pass "uploaded database artifact is OpenPGP symmetric-encrypted (not readable gzip)" || bad "artifact not encrypted"
gpg --batch --list-packets --pinentry-mode loopback --passphrase "$BACKUP_PASSPHRASE" "$TMP/db.gpg" 2>&1 | grep -q 'cipher 9,' \
  && pass "cipher is AES-256" || bad "cipher is not AES-256"

echo "== restore test into a second, isolated throwaway database"
export RESTORE_TARGET_ROLE=supabase_admin
export RESTORE_DB_URL=$(bash "$ROOT/scripts/restore-target.sh" up) || { bad "restore target"; exit 1; }
if bash "$ROOT/scripts/restore-test-supabase.sh" >"$TMP/restore.log" 2>&1; then
  pass "restore-test-supabase.sh"; sed 's/^/      /' "$TMP/restore.log"
else bad "restore-test-supabase.sh"; tail -25 "$TMP/restore.log"; fi
# Same search_path on both sides: pg_policies and format_type print names relative to it.
export PGOPTIONS='-c search_path='
FN="select p.proname||'('||pg_get_function_identity_arguments(p.oid)||') '||md5(p.prosrc)||' '||p.prosecdef||' '||coalesce(array_to_string(p.proconfig,','),'')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','private') order by 1"
src=$(psql -X -At --dbname "$SRC_URL" -c "$FN" | md5sum | cut -c1-32); nf=$(psql -X -At --dbname "$SRC_URL" -c "$FN" | wc -l)
dst=$(psql -X -At --dbname "$RESTORE_DB_URL" -c "$FN" | md5sum | cut -c1-32)
[[ -n $src && $src == "$dst" ]] && pass "all $nf public/private functions identical after restore (body, SECURITY DEFINER, settings)" || bad "function bodies differ"
PQ="select schemaname||'.'||tablename||' '||policyname||' '||cmd||' '||coalesce(qual,'')||' '||coalesce(with_check,'') from pg_policies order by 1"
src=$(psql -X -At --dbname "$SRC_URL" -c "$PQ" | md5sum); dst=$(psql -X -At --dbname "$RESTORE_DB_URL" -c "$PQ" | md5sum)
np=$(psql -X -At --dbname "$RESTORE_DB_URL" -c "select count(*) filter (where schemaname='storage')||' storage + '||count(*)||' total' from pg_policies")
[[ $src == "$dst" ]] && pass "RLS policies identical after restore ($np)" || bad "RLS policies differ after restore"

SQ="select n.nspname||'.'||c.relname||'.'||a.attname||' '||format_type(a.atttypid,a.atttypmod)||' '||a.attnotnull::text||' '||a.attgenerated::text
    from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where c.relkind in ('r','p') and n.nspname in ('auth','storage','supabase_migrations') order by 1"
src=$(psql -X -At --dbname "$SRC_URL" -c "$SQ" | md5sum); dst=$(psql -X -At --dbname "$RESTORE_DB_URL" -c "$SQ" | md5sum)
nt=$(psql -X -At --dbname "$RESTORE_DB_URL" -c "select count(*) from pg_tables where schemaname in ('auth','storage')")
ns=$(psql -X -At --dbname "$SRC_URL" -c "$SQ" | wc -l)
[[ $src == "$dst" && $ns -gt 300 && $nt -gt 30 ]] && pass "auth + storage structure identical after restore ($nt tables, $ns columns: name, type, nullability)" || bad "auth/storage structure differs"
facts=$(psql -X -At --dbname "$RESTORE_DB_URL" -c "select (select count(*) from auth.identities)||' identities, '||(select count(*) from auth.sessions)||' sessions, trigger on auth.users: '||(select count(*) from pg_trigger where tgrelid = 'auth.users'::regclass and tgname = 'on_auth_user_created')||', migration history: '||(select count(*) from supabase_migrations.schema_migrations)||', scheduled jobs: '||(select count(*) from cron.job)")
facts+=", custom role: $(psql -X -At --dbname "$RESTORE_DB_URL" -c "select has_table_privilege('xzm_rehearsal_reader', 'public.zones', 'select')")"
[[ $facts == "5 identities, 2 sessions, trigger on auth.users: 1, migration history: 6, scheduled jobs: "[1-9]*", custom role: t" ]] && pass "restored: $facts" || bad "restored content: $facts"
# Privileges, read as superuser on both sides. An object without explicit grants counts as its owner's default.
AQ="with acl(obj, items) as (
      select 'rel '||c.oid::regclass, coalesce(c.relacl, acldefault(case when c.relkind = 'S' then 's' else 'r' end::\"char\", c.relowner))
      from pg_class c where c.relkind in ('r','p','v','m','S') and c.relnamespace::regnamespace::text in ('auth','storage','public','private')
      union all select 'fn '||p.oid::regprocedure, coalesce(p.proacl, acldefault('f', p.proowner))
      from pg_proc p where p.pronamespace::regnamespace::text in ('auth','storage','public','private')
      union all select 'default '||defaclnamespace::regnamespace||' '||defaclobjtype::text, defaclacl
      from pg_default_acl where pg_get_userbyid(defaclrole) = 'postgres')
    select obj||' '||(select string_agg(i::text, ',' order by i::text) from unnest(items) i) from acl order by 1"
SRC_ADMIN=${SRC_URL/postgres:postgres@/supabase_admin:postgres@}
src=$(psql -X -At --dbname "$SRC_ADMIN" -c "$AQ" | md5sum); dst=$(psql -X -At --dbname "$RESTORE_DB_URL" -c "$AQ" | md5sum)
na=$(psql -X -At --dbname "$RESTORE_DB_URL" -c "$AQ" | wc -l)
anon=$(psql -X -At --dbname "$RESTORE_DB_URL" -c "select count(*) from pg_proc p where p.pronamespace::regnamespace::text in ('public','private') and has_function_privilege('anon', p.oid, 'execute')")
anon_src=$(psql -X -At --dbname "$SRC_ADMIN" -c "select count(*) from pg_proc p where p.pronamespace::regnamespace::text in ('public','private') and has_function_privilege('anon', p.oid, 'execute')")
[[ $src == "$dst" && $na -gt 1000 && $anon == "$anon_src" ]] \
  && pass "privileges identical after restore ($na tables, sequences, functions and defaults; functions callable by anon: $anon, as in the source)" \
  || bad "privileges differ after restore (functions callable by anon: source $anon_src, restored $anon)"
unset PGOPTIONS

echo "== isolation of the restored copy"
docker exec xzm-restore-target-db bash -c 'timeout 5 bash -c "</dev/tcp/1.1.1.1/443"' >/dev/null 2>&1 \
  && bad "the restored copy can reach the internet" || pass "the restored copy has no route out (cannot call any URL)"
[[ -z $(docker port xzm-restore-target-db) ]] && pass "no published port" || bad "a port is published"
sleep 70   # longer than the every-minute jobs
runs=$(psql -X -At --dbname "$RESTORE_DB_URL" -c "select current_setting('cron.launch_active_jobs')||' '||(select count(*) from cron.job_run_details)")
[[ $runs == "off 0" ]] && pass "no restored scheduled job ran in 70 s (cron.launch_active_jobs = off)" || bad "scheduled jobs: $runs"

echo "== release rehearsal path (scripts/release-apply.sh) on the restored copy"
# The release workflow applies its files as postgres, the role the production apply uses, not as the superuser.
REL_URL=${RESTORE_DB_URL/supabase_admin:/postgres:}
out=$(RELEASE_TARGET=rehearsal RELEASE_DB_URL=$REL_URL RELEASE_FILES=supabase/migrations/20261111000100_foundation.sql \
  bash "$ROOT/scripts/release-apply.sh" 2>&1); rc=$?
[[ $rc == 1 && $out == *"already recorded as applied: refused"* ]] \
  && pass "release rehearsal reaches the isolated copy as postgres and reads the restored migration history (applied file refused)" \
  || bad "release rehearsal on the restored copy (exit $rc): $out"
RELEASE_TARGET=rehearsal RELEASE_DB_URL=postgresql://postgres:x@db.ndgnhvbpmtxrpplgsslz.supabase.co:5432/postgres \
  RELEASE_FILES=supabase/migrations/20261111000100_foundation.sql bash "$ROOT/scripts/release-apply.sh" >"$TMP/r1.log" 2>&1
[[ $? == 2 ]] && grep -q 'must be the local restored copy' "$TMP/r1.log" && pass "release rehearsal against a remote host → refused" || bad "remote rehearsal target not refused"
GITHUB_ACTIONS=true RELEASE_TARGET=production RELEASE_DB_URL=$REL_URL RELEASE_FILES=supabase/migrations/20261111000100_foundation.sql \
  bash "$ROOT/scripts/release-apply.sh" >"$TMP/r2.log" 2>&1
[[ $? == 2 ]] && grep -q 'points at a local database' "$TMP/r2.log" && pass "production release pointed at a local database → refused" || bad "local production target not refused"

echo "== failure cases (each must stop)"
export RESTORE_DB_URL=$(bash "$ROOT/scripts/restore-target.sh" up)
BACKUP_PASSPHRASE=wrong-passphrase-0123456789xx bash "$ROOT/scripts/restore-test-supabase.sh" >"$TMP/f1.log" 2>&1 \
  && bad "wrong passphrase accepted" || pass "wrong passphrase → decrypt refused"
RESTORE_DB_URL=postgresql://postgres:x@db.ndgnhvbpmtxrpplgsslz.supabase.co:5432/postgres \
  bash "$ROOT/scripts/restore-test-supabase.sh" >"$TMP/f2.log" 2>&1
grep -q 'must be a throwaway database on this host' "$TMP/f2.log" && pass "production host as restore target → refused before any download" || bad "remote target not refused"
RESTORE_DB_URL=${RESTORE_DB_URL/supabase_admin:/postgres:} bash "$ROOT/scripts/restore-test-supabase.sh" >"$TMP/f5.log" 2>&1
grep -q 'superuser' "$TMP/f5.log" && pass "restore target that is not the throwaway's superuser → refused before any download" || bad "non-superuser target not refused"
GITHUB_ACTIONS=true bash "$ROOT/scripts/backup-supabase.sh" >"$TMP/f3.log" 2>&1
grep -q 'not allowed in GitHub Actions' "$TMP/f3.log" && pass "rehearsal switch inside GitHub Actions → refused" || bad "rehearsal switch accepted in Actions"
printf 'x' | cat "$TMP/db.gpg" - > "$TMP/db-tampered.gpg"
r2 s3 cp "$TMP/db-tampered.gpg" "s3://xzm-team-supabase-backups/$BACKUP_KEY_PREFIX/database.tar.gz.gpg" --only-show-errors
bash "$ROOT/scripts/restore-test-supabase.sh" >"$TMP/f4.log" 2>&1
grep -q 'FAILED' "$TMP/f4.log" && ! grep -q '4/5' "$TMP/f4.log" && pass "tampered artifact in R2 → SHA-256 mismatch, nothing restored" || bad "tampering not detected"

echo "----"; [[ $fail == 0 ]] && echo "backup + restore rehearsal: all checks passed" || { echo "backup + restore rehearsal: FAILED"; exit 1; }
