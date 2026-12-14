#!/usr/bin/env bash
# Offline check of scripts/backup-supabase.sh's preflight and target validation. No network, no secrets:
# `supabase` and `aws` are stubs that only record that they were called, so a case that should stop before any
# dump proves it did. Usage: bash scripts/test-backup-preflight.sh
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP=$(mktemp -d); trap 'rm -rf -- "$TMP"' EXIT
mkdir "$TMP/bin"
# Simulate R2 in local files; no network. The dump stub deliberately stops at the first dump.
printf '#!/bin/sh\necho "supabase $*" >> "%s/calls"\nexit 1\n' "$TMP" > "$TMP/bin/supabase"
cat > "$TMP/bin/aws" <<'AWS'
#!/usr/bin/env bash
set -eu
d="$(dirname "$0")/.."
printf "aws %s\n" "$*" >> "$d/calls"
[[ -z ${AWS_SESSION_TOKEN:-} && -z ${AWS_SECURITY_TOKEN:-} && $AWS_CONFIG_FILE == /dev/null && $AWS_SHARED_CREDENTIALS_FILE == /dev/null && $AWS_ACCESS_KEY_ID == c && $AWS_SECRET_ACCESS_KEY == d ]] || exit 99
case "${MOCK_R2:-ok}" in
  signature) echo "SignatureDoesNotMatch synthetic-sensitive-marker" >&2; exit 1;;
  denied) echo "AccessDenied synthetic-sensitive-marker" >&2; exit 1;;
esac
# Fixed prefix options: --region auto --endpoint-url URL s3 cp|rm ...
[[ $1 == --region && $2 == auto && $3 == --endpoint-url && $5 == s3 ]] || exit 98
shift 5
case "$1" in
  cp) if [[ $2 == s3://* ]]; then
        [[ ${MOCK_R2:-ok} != readfail ]] || exit 1
        cp "$d/object" "$3"
        [[ ${MOCK_R2:-ok} != mismatch ]] || printf changed > "$3"
      else cp "$2" "$d/object"; fi;;
  rm) [[ $2 == s3://xzm-team-supabase-backups/preflight/*.txt ]] || exit 97
      [[ ${MOCK_R2:-ok} != cleanupfail ]] || exit 1
      rm -f "$d/object";;
  *) exit 96;;
esac
AWS
chmod +x "$TMP/bin/"{supabase,aws}
REF=ndgnhvbpmtxrpplgsslz
GOOD=(SUPABASE_DB_URL="postgresql://postgres.$REF:x@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres"
      SUPABASE_S3_ACCESS_KEY_ID=a SUPABASE_S3_SECRET_ACCESS_KEY=b
      R2_ENDPOINT=https://80d49a409ddcfa2db3c7289621ce19ba.r2.cloudflarestorage.com
      R2_ACCESS_KEY_ID=c R2_SECRET_ACCESS_KEY=d BACKUP_PASSPHRASE=0123456789abcdefghijXYZ)
fail=0
run() {  # run <name> <expected exit> <expected text> [VAR=value ...]
  local name=$1 want=$2 text=$3; shift 3
  rm -f "$TMP/calls"
  out=$(cd "$TMP" && env -i PATH="$TMP/bin:/usr/bin:/bin" HOME="$TMP" GITHUB_RUN_ID=1 GITHUB_RUN_ATTEMPT=1 "$@" bash "$ROOT/scripts/backup-supabase.sh" 2>&1); got=$?
  calls=$(cat "$TMP/calls" 2>/dev/null | cut -d' ' -f1-3 | head -1)
  if [[ $got == "$want" && $out == *"$text"* ]]; then echo "PASS: $name (exit $got${calls:+, first call: $calls})"
  else echo "FAIL: $name (exit $got, want $want; output: ${out:0:300})"; fail=1; fi
}
expect_no_calls() { [[ ! -s "$TMP/calls" ]] && echo "PASS:   … no dump or upload was attempted" || { echo "FAIL:   … a tool was called"; fail=1; }; }

run "all settings empty → all 7 named" 2 "7 of 7 settings missing"
expect_no_calls
run "only R2_ENDPOINT missing → named as a variable" 2 "R2_ENDPOINT is empty — add it as an environment variable" "${GOOD[@]}" R2_ENDPOINT=
expect_no_calls
run "short passphrase refused" 2 "shorter than 20" "${GOOD[@]}" BACKUP_PASSPHRASE=short
expect_no_calls
run "database URL of another project refused" 1 "expected project" "${GOOD[@]}" SUPABASE_DB_URL=postgresql://postgres:x@db.otherproject.supabase.co:5432/postgres
expect_no_calls
run "transaction pooler port (6543) refused" 1 "expected project" "${GOOD[@]}" SUPABASE_DB_URL="postgresql://postgres.$REF:x@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres"
expect_no_calls
run "password-only input refused without echoing it" 1 "Scheme must be" "${GOOD[@]}" SUPABASE_DB_URL=synthetic-secret
expect_no_calls
run "wrong pooler username" 1 "username must end" "${GOOD[@]}" SUPABASE_DB_URL="postgresql://postgres.wrong:x@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres"
expect_no_calls
run "malformed port refused" 1 "Malformed URL or port" "${GOOD[@]}" SUPABASE_DB_URL="postgresql://postgres.$REF:x@aws-0-ap-southeast-1.pooler.supabase.com:bad/postgres"
expect_no_calls
run "foreign R2 endpoint refused" 1 "Unexpected R2 endpoint" "${GOOD[@]}" R2_ENDPOINT=https://evil.example.com
expect_no_calls
run "R2 signature failure stops before dump" 3 "SignatureDoesNotMatch" "${GOOD[@]}" MOCK_R2=signature
[[ $out != *synthetic-sensitive-marker* ]] && ! grep -q "^supabase " "$TMP/calls" || fail=1
run "R2 denied stops before dump" 3 "AccessDenied" "${GOOD[@]}" MOCK_R2=denied
! grep -q "^supabase " "$TMP/calls" || fail=1
run "R2 read failure cleans synthetic object" 3 "R2 preflight failed" "${GOOD[@]}" MOCK_R2=readfail
[[ ! -e $TMP/object ]] && ! grep -q "^supabase " "$TMP/calls" || fail=1
run "R2 mismatched read-back fails closed" 3 "R2 preflight failed" "${GOOD[@]}" MOCK_R2=mismatch
[[ ! -e $TMP/object ]] && ! grep -q "^supabase " "$TMP/calls" || fail=1
run "R2 cleanup failure stops before dump" 3 "R2 preflight failed" "${GOOD[@]}" MOCK_R2=cleanupfail
! grep -q "^supabase " "$TMP/calls" || fail=1
rm -f "$TMP/object"
run "valid settings pass R2 preflight and reach dump" 1 "R2 preflight PASS" "${GOOD[@]}" AWS_SESSION_TOKEN=unrelated AWS_SECURITY_TOKEN=unrelated
[[ ! -e $TMP/object ]] && grep -q "^supabase db dump" "$TMP/calls" && echo "PASS: synthetic object removed before dump" || fail=1
echo "----"; [[ $fail == 0 ]] && echo "backup preflight: all checks passed" || { echo "backup preflight: FAILED"; exit 1; }
