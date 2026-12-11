#!/usr/bin/env bash
# Rehearses docs/PROD_HOTFIX_2026-12-09_att_sheet_get.sql on a local copy of production's migration ORDER:
#   all of main's migrations, then the twelve #226 module-release files (as production got them on 2026-12-09).
# Proves: (1) that order breaks main's HK-02 hub-times test, (2) the hotfix fixes it, (3) it is idempotent,
# (4) afterwards att_sheet_get equals main's body plus the one guard line.
# Usage: PG* variables for a throwaway server;  SCC_DIR=<a checkout of #323's branch>  bash scripts/test-att-sheet-get-hotfix.sh
# Never point this at production.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
: "${SCC_DIR:?checkout of claude/scc-final-release-dwzglc (holds the twelve 20261128*module_release* files)}"
P=(psql -X -q -v ON_ERROR_STOP=1)
mk() {
  "${P[@]}" -d postgres -c "drop database if exists $1" -c "create database $1" -c "alter database $1 set timezone to 'UTC'" >/dev/null
  "${P[@]}" -d "$1" -f "$ROOT/supabase/tests/local_supabase_shim.sql" >/dev/null
  for f in "$ROOT"/supabase/migrations/*.sql; do "${P[@]}" -d "$1" -f "$f" >/dev/null 2>&1; done
}
mk hotfix_main; mk hotfix_prod
for f in "$SCC_DIR"/supabase/migrations/20261128*module_release*.sql; do "${P[@]}" -d hotfix_prod -f "$f" >/dev/null 2>&1; done
body() { "${P[@]}" -d "$1" -Atc "select prosrc from pg_proc where oid = 'public.att_sheet_get(uuid,date)'::regprocedure"; }
hk() {  # hk <db> → result of the HK-02 hub-times test
  "${P[@]}" -d "$1" -f "$ROOT/supabase/tests/00_helpers.sql" >/dev/null 2>&1
  "${P[@]}" -d "$1" -f "$ROOT"/supabase/tests/*_hk02_hub_times_month.sql >/dev/null 2>&1 && echo pass || echo fail
}
fail=0; check() { if [[ "$2" == "$3" ]]; then echo "PASS: $1"; else echo "FAIL: $1 (got $2, want $3)"; fail=1; fi; }
"${P[@]}" -d postgres -c "drop database if exists hotfix_before" -c "create database hotfix_before template hotfix_prod" -c "alter database hotfix_before set timezone to 'Asia/Dhaka'" >/dev/null
check "production order: att_sheet_get lost late_informed" "$(body hotfix_prod | grep -c late_informed || true)" 0
check "production order: HK-02 hub-times test fails" "$(hk hotfix_before)" fail
"${P[@]}" -d hotfix_prod -f "$ROOT/docs/PROD_HOTFIX_2026-12-09_att_sheet_get.sql" >/dev/null
"${P[@]}" -d hotfix_prod -f "$ROOT/docs/PROD_HOTFIX_2026-12-09_att_sheet_get.sql" >/dev/null && echo "PASS: second run is a no-op"
check "after hotfix: body = main's body + the guard line" \
  "$(diff <(body hotfix_main) <(body hotfix_prod | grep -v "module_release_require('attendance', p_hub)") >/dev/null && echo same || echo differs)" same
check "after hotfix: guard present" "$(body hotfix_prod | grep -c "module_release_require('attendance', p_hub)")" 1
check "after hotfix: grants unchanged" \
  "$("${P[@]}" -d hotfix_prod -Atc "select has_function_privilege('anon','public.att_sheet_get(uuid,date)','execute')::text || has_function_privilege('authenticated','public.att_sheet_get(uuid,date)','execute')::text")" falsetrue
"${P[@]}" -d postgres -c "drop database if exists hotfix_after" -c "create database hotfix_after template hotfix_prod" -c "alter database hotfix_after set timezone to 'Asia/Dhaka'" >/dev/null
check "after hotfix: HK-02 hub-times test passes" "$(hk hotfix_after)" pass
[[ $fail == 0 ]] && echo "att_sheet_get hotfix rehearsal: PASS" || { echo "att_sheet_get hotfix rehearsal: FAIL"; exit 1; }
