#!/usr/bin/env bash
# Rehearses docs/HK04_KIND_ROLLBACK.sql on the THROWAWAY database that scripts/test-db.sh has just built:
#   all migrations (already applied)  →  the rollback  →  the seven HK-04 kind-split migrations again  →  the hub-register SQL tests.
# Proves three things before the split is applied to a live database: the rollback runs, it leaves the earlier
# one-row-per-day shape, and the split applies cleanly on top of that earlier shape (which is what production has).
# Usage: run scripts/test-db.sh first, with the same PG* variables.  Never point this at production.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB="${TEST_DB:-xzm_team_test}"
PSQL=(psql -X -v ON_ERROR_STOP=1 -q -d "$DB")

fail=0
check() {  # check "<what>" "<sql returning one boolean>"
  local got
  got=$("${PSQL[@]}" -At -c "$2")
  if [[ "$got" == "t" ]]; then echo "PASS: $1"; else echo "FAIL: $1 (got: $got)"; fail=1; fi
}

NEW_FNS="'hk4_rows_kind','hk4_entry_kind_json','hk4_entry_combined_json','hk4_summary_kind','hk4_group_revision','hk4_decide_one','hk4_save_kind','hk4_decide_kind'"
HAS_KIND="select exists (select 1 from information_schema.columns where table_schema='public' and table_name='hk4_entries' and column_name='kind')"
OLD_UNIQUE="select exists (select 1 from pg_constraint where conrelid='public.hk4_entries'::regclass and conname='hk4_entries_employee_id_work_date_key')"
NEW_UNIQUE="select exists (select 1 from pg_constraint where conrelid='public.hk4_entries'::regclass and conname='hk4_entries_employee_date_kind_key')"
NEW_FN_COUNT="select count(distinct p.proname) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.proname in ($NEW_FNS)"
ANON_CAN="select exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where ((n.nspname in ('public','private') and p.proname like 'hk4\\_%') or (n.nspname='private' and p.proname='hk_day_rows'))
    and has_function_privilege('anon', p.oid, 'execute'))"
USERS_CANNOT="select exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname like 'hk4\\_%' and not has_function_privilege('authenticated', p.oid, 'execute'))"
PRIVATE_OPEN="select exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='private' and (p.proname like 'hk4\\_%' or p.proname='hk_day_rows') and has_function_privilege('authenticated', p.oid, 'execute'))"

echo "== before: the split is applied"
check "kind column present"            "$HAS_KIND"
check "register is empty"              "select not exists (select 1 from public.hk4_entries)"

# With System Control Center (#323) applied, the hk4 RPCs sit behind release_guard_wrap wrappers and the HK-04
# rollback refuses to run. The documented order on such a database: undo SCC-FINAL-01 first (it unwraps them),
# then the HK-04 rollback; afterwards the split and then the three SCC migrations go back on, in migration order.
SCC_WRAPPED=$("${PSQL[@]}" -At -c "select to_regprocedure('private.hk4_save(uuid,date,integer,integer,integer,integer,text,uuid,integer)') is not null")
if [[ "$SCC_WRAPPED" == "t" ]]; then
  echo "== release-control wrappers present: SCC-FINAL-01 rollback first"
  # The rollback also deletes its own migration records; a plain throwaway database has no such table.
  "${PSQL[@]}" -c "create schema if not exists supabase_migrations" \
    -c "create table if not exists supabase_migrations.schema_migrations(version text, name text)" >/dev/null
  "${PSQL[@]}" -f "$ROOT/docs/SCC_FINAL_01_ROLLBACK.sql" >/dev/null
  check "hk4 RPCs unwrapped" "select to_regprocedure('private.hk4_save(uuid,date,integer,integer,integer,integer,text,uuid,integer)') is null"
fi

echo "== rollback"
"${PSQL[@]}" -f "$ROOT/docs/HK04_KIND_ROLLBACK.sql" >/dev/null
check "kind column removed"            "select not ($HAS_KIND)"
check "one-row-per-day unique is back" "$OLD_UNIQUE"
check "per-kind unique removed"        "select not ($NEW_UNIQUE)"
check "functions added by the split are gone" "select ($NEW_FN_COUNT) = 0"
check "public.hk4_decide is back, private.hk4_decide is gone" \
  "select to_regprocedure('public.hk4_decide(uuid,integer,boolean,text)') is not null and to_regprocedure('private.hk4_decide(uuid,integer,boolean,text)') is null"
check "ten earlier functions exist" \
  "select count(*) = 10 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where (n.nspname='private' and p.proname in ('hk4_entry_json','hk4_rows','hk4_summary','hk_day_rows'))
       or (n.nspname='public' and p.proname in ('hk4_save','hk4_decide','hk4_my','hk4_day','hk4_months','hk4_range'))"
check "anon can run no register function"        "select not ($ANON_CAN)"
check "signed-in users can run the public ones"  "select not ($USERS_CANNOT)"
check "private ones stay closed"                 "select not ($PRIVATE_OPEN)"

echo "== the seven migrations again, on the earlier shape"
REAPPLY=("$ROOT"/supabase/migrations/202612022[1]0[0-6]00_hk04_*.sql)
if [[ "$SCC_WRAPPED" == "t" ]]; then  # and the three SCC-FINAL-01 migrations, all ten in timestamp order
  REAPPLY+=("$ROOT"/supabase/migrations/{20261202120000_module_release_scc_final,20261206130000_module_release_reguard_after_main,20261206140000_module_release_guard_hk4_save_kind}.sql)
  mapfile -t REAPPLY < <(printf '%s\n' "${REAPPLY[@]}" | sort)
fi
for f in "${REAPPLY[@]}"; do
  echo "migrate: $(basename "$f")"
  "${PSQL[@]}" -f "$f" >/dev/null
done
check "kind column present again"      "$HAS_KIND"
check "per-kind unique present"        "$NEW_UNIQUE"
check "one-row-per-day unique removed" "select not ($OLD_UNIQUE)"
check "functions added by the split exist" "select ($NEW_FN_COUNT) = 8"
check "anon can run no register function"       "select not ($ANON_CAN)"
check "signed-in users can run the public ones" "select not ($USERS_CANNOT)"
check "private ones stay closed"                "select not ($PRIVATE_OPEN)"

if [[ "$SCC_WRAPPED" == "t" ]]; then
  echo "== release guards after the re-apply"
  check "hk4_save and hk4_save_kind guarded again" \
    "select to_regprocedure('private.hk4_save(uuid,date,integer,integer,integer,integer,text,uuid,integer)') is not null
        and position('module_release_require' in (select prosrc from pg_proc where oid = 'public.hk4_save_kind(uuid,date,text,integer,integer,text,uuid,integer)'::regprocedure)) > 0"
  check "no release guard gap" "select coalesce(cardinality(private.release_guard_gaps()), 0) = 0"
  check "anon can run no register function"       "select not ($ANON_CAN)"
fi

echo "== hub-register SQL tests on the re-applied split"
for f in "$ROOT"/supabase/tests/99z*_hk*.sql; do
  out=$("${PSQL[@]}" -f "$f" 2>&1) && status=0 || status=$?
  n=$(grep -c 'PASS:' <<<"$out" || true)
  if [[ $status -ne 0 ]]; then
    fail=1
    echo "FAILED  $(basename "$f" | sed 's/z\{4,\}/z…/')  ($n passed before failure)"
    grep -E 'ERROR|FAIL' <<<"$out" | head -5
  else
    echo "ok      $(basename "$f" | sed 's/z\{4,\}/z…/')  ($n assertions)"
  fi
done

echo "----"
[[ $fail -eq 0 ]] && echo "HK-04 rollback rehearsal: PASS" || { echo "HK-04 rollback rehearsal: FAIL"; exit 1; }
