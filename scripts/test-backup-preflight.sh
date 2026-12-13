#!/usr/bin/env bash
# Offline check of scripts/backup-supabase.sh's preflight and target validation. No network, no secrets:
# `supabase` and `aws` are stubs that only record that they were called, so a case that should stop before any
# dump proves it did. Usage: bash scripts/test-backup-preflight.sh
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP=$(mktemp -d); trap 'rm -rf -- "$TMP"' EXIT
mkdir "$TMP/bin"
for t in supabase aws; do printf '#!/bin/sh\necho "%s $*" >> "%s/calls"\nexit 1\n' "$t" "$TMP" > "$TMP/bin/$t"; chmod +x "$TMP/bin/$t"; done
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
run "valid settings pass preflight and reach the dump" 1 "" "${GOOD[@]}"
grep -q '^supabase db dump' "$TMP/calls" && echo "PASS:   … first real step was supabase db dump" || { echo "FAIL:   … dump not reached"; fail=1; }
echo "----"; [[ $fail == 0 ]] && echo "backup preflight: all checks passed" || { echo "backup preflight: FAILED"; exit 1; }
