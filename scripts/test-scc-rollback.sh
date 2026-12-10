#!/usr/bin/env bash
# Proves docs/SCC_FINAL_01_ROLLBACK.sql on THROWAWAY databases. Never point this at staging or production.
#   1. full  = every migration.        base = every migration except the three SCC-FINAL-01 ones.
#   2. rollback on a copy of full  ->  must equal base (apart from the differences listed in the rollback file),
#      earlier release guards intact, the three migration records gone, every other record kept.
#   3. apply the three migrations again  ->  must equal full (guards back, newest implementations kept).
# Usage: PGHOST=localhost PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres scripts/test-scc-rollback.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
P=(psql -X -v ON_ERROR_STOP=1 -q)
SCC='^(20261202120000_module_release_scc_final|20261206130000_module_release_reguard_after_main|20261206140000_module_release_guard_hk4_save_kind)$'
fail=0
ok()  { echo "PASS: $1"; }
bad() { echo "FAIL: $1"; fail=1; }
check() { if [[ "$2" == "$3" ]]; then ok "$1"; else bad "$1 (got: $2, expected: $3)"; fi; }
q() { psql -X -qAt -v ON_ERROR_STOP=1 -d "$1" -c "$2"; }

build() {  # build DB skip-regex
  "${P[@]}" -d postgres -c "drop database if exists $1" -c "create database $1" >/dev/null 2>&1
  "${P[@]}" -d postgres -c "alter database $1 set timezone to 'UTC'" >/dev/null
  "${P[@]}" -d "$1" -f "$ROOT/supabase/tests/local_supabase_shim.sql" >/dev/null
  "${P[@]}" -d "$1" -c "create schema if not exists supabase_migrations" \
    -c "create table if not exists supabase_migrations.schema_migrations(version text, name text)" >/dev/null 2>&1
  local f b
  for f in "$ROOT"/supabase/migrations/*.sql; do
    b="$(basename "$f" .sql)"
    [[ "$b" =~ $2 ]] && continue
    "${P[@]}" -d "$1" -f "$f" >/dev/null
    "${P[@]}" -d "$1" -c "insert into supabase_migrations.schema_migrations values ('${b%%_*}', '${b#*_}')" >/dev/null
  done
}
snap() {  # snap DB -> schema.fn(args)|md5|secdef|volatility|authenticated|anon|service_role|guarded|comment
  q "$1" "select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', md5(p.prosrc), p.prosecdef, p.provolatile,
      has_function_privilege('authenticated', p.oid, 'execute'), has_function_privilege('anon', p.oid, 'execute'),
      has_function_privilege('service_role', p.oid, 'execute'), position('module_release_require' in p.prosrc) > 0,
      coalesce(obj_description(p.oid, 'pg_proc'), '')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') order by 1" > "$TMP/$1.snap"
}
guards() { awk -F'|' '$1 ~ /^public\./ && $8 == "t" {print $1}' "$TMP/$1.snap"; }
rows() { q "$1" "select (select count(*) from private.release_module) || '/' || (select count(*) from private.release_config) || '/' ||
  (select count(*) from private.release_audit) || '/' || (select count(*) from private.release_evidence)"; }

echo "building scc_rb_full and scc_rb_base ..."
build scc_rb_full '^$'
build scc_rb_base "$SCC"
"${P[@]}" -d postgres -c "drop database if exists scc_rb_work" -c "create database scc_rb_work template scc_rb_full" >/dev/null 2>&1
snap scc_rb_full; snap scc_rb_base

# Before: the implementation behind every wrapper is main's newest body (hk4_decide is main's own shim pair).
while IFS= read -r fn; do
  a="$(grep -F "private.$fn|" "$TMP/scc_rb_full.snap" | cut -d'|' -f2)"; b="$(grep -F "public.$fn|" "$TMP/scc_rb_base.snap" | cut -d'|' -f2)"
  [[ "$a" == "$b" || "$fn" == hk4_decide\(* ]] || bad "wrapped $fn keeps main's newest implementation"
done < <(awk -F'|' '$1 ~ /^public\./ && $9 ~ /^Release guard \(/ {sub(/^public\./, "", $1); print $1}' "$TMP/scc_rb_full.snap")
check "hk4_save implementation behind the guard is the group-revision body" \
  "$(q scc_rb_full "select position('hk4_group_revision' in prosrc) > 0 from pg_proc where oid = 'private.hk4_save(uuid,date,integer,integer,integer,integer,text,uuid,integer)'::regprocedure")" t
check "hk4_save_kind is guarded before the rollback" \
  "$(q scc_rb_full "select position('module_release_require' in prosrc) > 0 from pg_proc where oid = 'public.hk4_save_kind(uuid,date,text,integer,integer,text,uuid,integer)'::regprocedure")" t

# Staging-style records too (MCP applies store their own timestamp as version and the file name as name).
q scc_rb_work "insert into supabase_migrations.schema_migrations values ('20991231000001', '20261202120000_module_release_scc_final'),
  ('20991231000002', '20261206140000_module_release_guard_hk4_save_kind'), ('20991231000003', '20261202090000_hk_final02_pending_month_duty')" >/dev/null
"${P[@]}" -d scc_rb_work -f "$ROOT/docs/SCC_FINAL_01_ROLLBACK.sql" >/dev/null
snap scc_rb_work

WRAPPERS="select count(*) from pg_proc pu join pg_namespace a on a.oid = pu.pronamespace
  where a.nspname = 'public' and position('module_release_require' in pu.prosrc) > 0 and position('private.' || quote_ident(pu.proname) || '(' in pu.prosrc) > 0"
check "rollback: only the earlier migrations' own guard wrappers are left" "$(q scc_rb_work "$WRAPPERS")" "$(q scc_rb_base "$WRAPPERS")"
check "rollback: no stale 'Release guard' comment is left" "$(awk -F'|' '$9 ~ /^Release guard \(/' "$TMP/scc_rb_work.snap" | wc -l | tr -d ' ')" 0
check "rollback: SCC-FINAL helper functions are dropped" "$(q scc_rb_work "select count(*) from pg_proc where proname in ('release_guard_wrap', 'release_guard_gaps', 'module_release_health')")" 0
check "rollback: earlier release guards (20261128...) are intact" "$(guards scc_rb_work | md5sum)" "$(guards scc_rb_base | md5sum)"
check "rollback: hk4_save_kind is back in public, callable, unguarded as on main" \
  "$(grep -F 'public.hk4_save_kind(' "$TMP/scc_rb_work.snap")" "$(grep -F 'public.hk4_save_kind(' "$TMP/scc_rb_base.snap")"
# Whole function catalogue against base. Allowed differences, all documented in the rollback file:
#   private twins of att_month_sheet / wf_pending_month / wf_pending_hub_today (dead leftovers of the older guards) are gone;
#   hk4_decide is the group implementation in public instead of a one-line shim over private.hk4_decide.
ALLOW='^(private\.att_month_sheet|private\.wf_pending_month|private\.wf_pending_hub_today|private\.hk4_decide|public\.hk4_decide)\('
check "rollback: every other function is identical to a database that never had SCC-FINAL-01" \
  "$(grep -Ev "$ALLOW" "$TMP/scc_rb_work.snap" | md5sum)" "$(grep -Ev "$ALLOW" "$TMP/scc_rb_base.snap" | md5sum)"
check "rollback: public.hk4_decide is main's group implementation" "$(grep -F 'public.hk4_decide(' "$TMP/scc_rb_work.snap" | cut -d'|' -f2-7)" \
  "$(grep -F 'private.hk4_decide(' "$TMP/scc_rb_base.snap" | cut -d'|' -f2-4)|$(grep -F 'public.hk4_decide(' "$TMP/scc_rb_base.snap" | cut -d'|' -f5-7)"
check "rollback: registry / config / audit / evidence rows equal base" "$(rows scc_rb_work)" "$(rows scc_rb_base)"
check "rollback: the three SCC-FINAL-01 migration records are gone (version style and name style)" "$(q scc_rb_work "select count(*) from supabase_migrations.schema_migrations
  where version in ('20261202120000', '20261206130000', '20261206140000') or name ~ 'module_release_(scc_final|reguard_after_main|guard_hk4_save_kind)'")" 0
check "rollback: every other migration record is kept" "$(q scc_rb_work "select count(*) from supabase_migrations.schema_migrations where version < '2099'")" \
  "$(q scc_rb_base "select count(*) from supabase_migrations.schema_migrations")"
check "rollback: main's 20261202090000 records are kept" "$(q scc_rb_work "select count(*) from supabase_migrations.schema_migrations where name like '%hk_final02_pending_month_duty'")" 2

# Rolling forward again gives the pre-rollback state. (Comments on private twins are not compared; private.hk4_decide
# keeps the service_role grant it had while it was the public function. The private schema is not exposed by the API.)
for b in 20261202120000_module_release_scc_final 20261206130000_module_release_reguard_after_main 20261206140000_module_release_guard_hk4_save_kind; do
  "${P[@]}" -d scc_rb_work -f "$ROOT/supabase/migrations/$b.sql" >/dev/null
done
snap scc_rb_work
check "re-apply: functions, grants and guards equal the state before the rollback" \
  "$(awk -F'|' -v OFS='|' '$1 ~ /^private\./ {$9 = ""} $1 ~ /^private\.hk4_decide\(/ {$7 = ""} {print}' "$TMP/scc_rb_work.snap" | md5sum)" \
  "$(awk -F'|' -v OFS='|' '$1 ~ /^private\./ {$9 = ""} $1 ~ /^private\.hk4_decide\(/ {$7 = ""} {print}' "$TMP/scc_rb_full.snap" | md5sum)"
check "re-apply: no guard gap" "$(q scc_rb_work "select cardinality(private.release_guard_gaps())")" 0
check "re-apply: registry rows equal the state before the rollback" "$(q scc_rb_work "select count(*) from private.release_module")" "$(q scc_rb_full "select count(*) from private.release_module")"

for d in scc_rb_full scc_rb_base scc_rb_work; do "${P[@]}" -d postgres -c "drop database if exists $d" >/dev/null 2>&1; done
[[ $fail -eq 0 ]] && echo "SCC rollback test: all checks passed" || { echo "SCC rollback test: FAILED"; exit 1; }
