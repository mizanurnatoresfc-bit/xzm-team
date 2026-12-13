#!/usr/bin/env bash
# Local, isolated rehearsal of the whole XZM-006B chain — no production, no real R2, no secrets:
#   source = throwaway Supabase Postgres 17 + Storage API with every repo migration and a few test rows/files,
#   R2     = a local S3 server (moto) on 127.0.0.1,
#   then   scripts/backup-supabase.sh (dump → encrypt → SHA-256 → upload → download → verify → decrypt)
#   and    scripts/restore-test-supabase.sh (independent download → SHA-256 → decrypt → restore into a second
#          throwaway database → row counts + file hashes equal the manifest),
#   plus failure cases (tampered artifact, wrong passphrase, non-loopback target, rehearsal switch in Actions).
# Needs docker, psql, aws, gpg, supabase CLI and python3 with moto[server]. Usage:
#   bash scripts/test-backup-restore-rehearsal.sh
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP=$(mktemp -d)
SRC_PORT=55432 DST_PORT=55433 S3_PORT=55434 R2_PORT=55435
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

echo "== source: throwaway Supabase Postgres + Storage, all repo migrations"
SRC_URL=$(RESTORE_TARGET_NAME=xzm-rehearsal-src RESTORE_TARGET_S3_PORT=$S3_PORT \
  RESTORE_TARGET_S3_KEY=rehearsal-src RESTORE_TARGET_S3_SECRET=rehearsal-src-secret-not-real \
  bash "$ROOT/scripts/restore-target.sh" up $SRC_PORT) || { echo "source did not start"; exit 1; }
n=0
for f in "$ROOT"/supabase/migrations/*.sql; do
  psql -X -q -1 -v ON_ERROR_STOP=1 --dbname "$SRC_URL" -f "$f" >/dev/null 2>"$TMP/migrate.err" \
    || { bad "migration $(basename "$f")"; head -3 "$TMP/migrate.err"; exit 1; }
  n=$((n+1))
done
pass "$n migrations applied to the throwaway source"
psql -X -q --dbname "$SRC_URL" -v ON_ERROR_STOP=1 -c "insert into auth.users (instance_id,id,aud,role,email,created_at)
  select '00000000-0000-0000-0000-000000000000', gen_random_uuid(),'authenticated','authenticated',
         'rehearsal'||g||'@example.invalid', now() from generate_series(1,5) g" >/dev/null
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

echo "== restore test into a second throwaway database"
export RESTORE_DB_URL=$(bash "$ROOT/scripts/restore-target.sh" up $DST_PORT) || { bad "restore target"; exit 1; }
if bash "$ROOT/scripts/restore-test-supabase.sh" >"$TMP/restore.log" 2>&1; then
  pass "restore-test-supabase.sh"; sed 's/^/      /' "$TMP/restore.log"
else bad "restore-test-supabase.sh"; tail -25 "$TMP/restore.log"; fi
FN="select p.proname||'('||pg_get_function_identity_arguments(p.oid)||') '||md5(p.prosrc)||' '||p.prosecdef||' '||coalesce(array_to_string(p.proconfig,','),'')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','private') order by 1"
src=$(psql -X -At --dbname "$SRC_URL" -c "$FN" | md5sum | cut -c1-32); nf=$(psql -X -At --dbname "$SRC_URL" -c "$FN" | wc -l)
dst=$(psql -X -At --dbname "$RESTORE_DB_URL" -c "$FN" | md5sum | cut -c1-32)
[[ -n $src && $src == "$dst" ]] && pass "all $nf public/private functions identical after restore (body, SECURITY DEFINER, settings)" || bad "function bodies differ"
PQ="select schemaname||'.'||tablename||' '||policyname||' '||cmd||' '||coalesce(qual,'')||' '||coalesce(with_check,'') from pg_policies order by 1"
src=$(psql -X -At --dbname "$SRC_URL" -c "$PQ" | md5sum); dst=$(psql -X -At --dbname "$RESTORE_DB_URL" -c "$PQ" | md5sum)
np=$(psql -X -At --dbname "$RESTORE_DB_URL" -c "select count(*) filter (where schemaname='storage')||' storage + '||count(*)||' total' from pg_policies")
[[ $src == "$dst" ]] && pass "RLS policies identical after restore ($np)" || bad "RLS policies differ after restore"

echo "== failure cases (each must stop)"
bash "$ROOT/scripts/restore-target.sh" up $DST_PORT >/dev/null
BACKUP_PASSPHRASE=wrong-passphrase-0123456789xx bash "$ROOT/scripts/restore-test-supabase.sh" >"$TMP/f1.log" 2>&1 \
  && bad "wrong passphrase accepted" || pass "wrong passphrase → decrypt refused"
RESTORE_DB_URL=postgresql://postgres:x@db.ndgnhvbpmtxrpplgsslz.supabase.co:5432/postgres \
  bash "$ROOT/scripts/restore-test-supabase.sh" >"$TMP/f2.log" 2>&1
grep -q 'must be a loopback' "$TMP/f2.log" && pass "production host as restore target → refused before any download" || bad "non-loopback target not refused"
GITHUB_ACTIONS=true bash "$ROOT/scripts/backup-supabase.sh" >"$TMP/f3.log" 2>&1
grep -q 'not allowed in GitHub Actions' "$TMP/f3.log" && pass "rehearsal switch inside GitHub Actions → refused" || bad "rehearsal switch accepted in Actions"
printf 'x' | cat "$TMP/db.gpg" - > "$TMP/db-tampered.gpg"
r2 s3 cp "$TMP/db-tampered.gpg" "s3://xzm-team-supabase-backups/$BACKUP_KEY_PREFIX/database.tar.gz.gpg" --only-show-errors
bash "$ROOT/scripts/restore-test-supabase.sh" >"$TMP/f4.log" 2>&1
grep -q 'FAILED' "$TMP/f4.log" && ! grep -q '4/5' "$TMP/f4.log" && pass "tampered artifact in R2 → SHA-256 mismatch, nothing restored" || bad "tampering not detected"

echo "----"; [[ $fail == 0 ]] && echo "backup + restore rehearsal: all checks passed" || { echo "backup + restore rehearsal: FAILED"; exit 1; }
