#!/usr/bin/env bash
# DEMO Pilot — local proof on a THROWAWAY database (never staging, never production).
#   1. other hubs' data first (Zone A/B fixture + a khata, a rider line, a sorting load and a vehicle at Hub A1)
#   2. fingerprint of every table (public, private, auth, storage)
#   3. seed twice → the second run changes nothing (whole-database fingerprint equal)
#   4. acceptance as the pilot logins (rider, hub manager, driver, helper, sorter, loader) + isolation both ways
#   5. cleanup → every table equals the fingerprint taken before the seed, except the append-only audit log
#   6. guards: no target / wrong target refused; seed again after cleanup works; a real person in the pilot hub stops cleanup
# Usage: PGHOST=localhost PGUSER=postgres PGPASSWORD=postgres bash scripts/demo-pilot/test-local.sh
#        BASE_DB=<db with all migrations + tests/00_helpers.sql> to skip the ~10 min migration step.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DB="${PILOT_TEST_DB:-xzm_pilot_test}"
P=(psql -X -q -v ON_ERROR_STOP=1)
say() { printf '\n=== %s\n' "$*"; }
q() { "${P[@]}" -d "$DB" -Atc "$1"; }
run() { "${P[@]}" -d "$DB" -c "set xzm.pilot_env='local'" "$@" -f "$F" 2>&1 | grep -E 'DEMO_PILOT|ERROR' | cut -c1-3000; }

say "database $DB"
"${P[@]}" -d postgres -c "drop database if exists $DB" >/dev/null 2>&1
if [[ -n "${BASE_DB:-}" ]]; then
  "${P[@]}" -d postgres -c "create database $DB template $BASE_DB" >/dev/null
else
  "${P[@]}" -d postgres -c "create database $DB" -c "alter database $DB set timezone to 'UTC'" >/dev/null
  "${P[@]}" -d "$DB" -f "$ROOT/supabase/tests/local_supabase_shim.sql" >/dev/null 2>&1
  for f in "$ROOT"/supabase/migrations/*.sql; do "${P[@]}" -d "$DB" -f "$f" >/dev/null 2>&1; done
  "${P[@]}" -d "$DB" -f "$ROOT/supabase/tests/00_helpers.sql" >/dev/null 2>&1
fi

say "1. other hubs' data (Zone A / Hub A1)"
"${P[@]}" -d "$DB" >/dev/null <<'SQL'
begin;
select tests.fixture(); select tests.hr_fixture();
insert into tests.ids values ('a1_rider', tests.active_employee('Hub A1 Rider', '811', tests.id('hub_a1'), '01711000811', '8110101010'));
select tests.login(tests.id('hub_mgr'));
select public.da_save_rider_line(public.da_start_session(tests.id('hub_a1')), '811', 3, 1, 900, 900, 0);
reset role;
insert into public.vehicles (code, name, kind, zone_id, hub_id) values ('A1-TRUCK', 'Hub A1 truck', 'truck', tests.id('zone_a'), tests.id('hub_a1'));
with c as (insert into public.sorting_centers (code, name, zone_id) values ('A-SC', 'Zone A center', tests.id('zone_a')) returning id)
insert into public.sorting_handovers (center_id, zone_id, hub_id, work_date, direction, parcel_count, status)
select id, tests.id('zone_a'), tests.id('hub_a1'), private.da_today(), 'sorting_to_hub', 40, 'sent' from c;
commit;
SQL
echo "other-hub rows: khata=$(q "select count(*) from public.da_sessions") lines=$(q "select count(*) from public.da_rider_lines") loads=$(q "select count(*) from public.sorting_handovers") vehicles=$(q "select count(*) from public.vehicles")"

# fingerprint: one md5 per table of all its rows
"${P[@]}" -d "$DB" >/dev/null <<'SQL'
create schema pilot_proof;
create table pilot_proof.fp (tag text, tbl text, rows bigint, hash text, primary key (tag, tbl));
create function pilot_proof.snap(p_tag text) returns void language plpgsql as $$
declare t record; h text;
begin
  for t in select n.nspname s, c.relname r from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where c.relkind = 'r' and n.nspname in ('public', 'private', 'auth', 'storage') loop
    execute format('select md5(coalesce(string_agg(x::text, ''|'' order by x::text), '''')) from %I.%I x', t.s, t.r) into h;
    execute format('insert into pilot_proof.fp select %L, %L, count(*), %L from %I.%I', p_tag, t.s || '.' || t.r, h, t.s, t.r);
  end loop;
end $$;
create function pilot_proof.diff(a text, b text) returns table (tbl text, rows_a bigint, rows_b bigint) language sql as $$
  select coalesce(x.tbl, y.tbl), x.rows, y.rows from (select * from pilot_proof.fp where tag = a) x
  full join (select * from pilot_proof.fp where tag = b) y on x.tbl = y.tbl where x.hash is distinct from y.hash order by 1 $$;
SQL
q "select pilot_proof.snap('before')" >/dev/null

say "6a. guard: no target set"
"${P[@]}" -d "$DB" -f "$ROOT/scripts/demo-pilot/seed.sql" 2>&1 | grep -o 'pilot seed: .*' || true
say "6b. guard: 'staging' on a local database"
"${P[@]}" -d "$DB" -c "set xzm.pilot_env='staging'" -f "$ROOT/scripts/demo-pilot/seed.sql" 2>&1 | grep -o 'pilot seed: .*' || true

say "3. seed run 1"; F="$ROOT/scripts/demo-pilot/seed.sql"; run
q "select pilot_proof.snap('seed1')" >/dev/null
say "3. seed run 2"; run
q "select pilot_proof.snap('seed2')" >/dev/null
echo "tables changed by seed run 1: $(q "select count(*) from pilot_proof.diff('before','seed1')")"
q "select '  ' || tbl || ' ' || coalesce(rows_a,0) || ' -> ' || rows_b from pilot_proof.diff('before','seed1')"
n2=$(q "select count(*) from pilot_proof.diff('seed1','seed2')")
echo "tables changed by seed run 2: $n2  (0 = no duplicate, nothing changed)"
[[ "$n2" == 0 ]]

say "4. acceptance"; F="$ROOT/scripts/demo-pilot/acceptance.sql"; run
q "select pilot_proof.snap('accept')" >/dev/null

say "5. cleanup (dry run, then real)"; F="$ROOT/scripts/demo-pilot/cleanup.sql"
"${P[@]}" -d "$DB" -c "set xzm.pilot_env='local'" -c "set xzm.pilot_dry='on'" -f "$F" 2>&1 | grep -E 'DEMO_PILOT|ERROR' | cut -c1-3000
run
q "select pilot_proof.snap('clean')" >/dev/null
echo "tables that differ from before the seed:"
q "select '  ' || tbl || ' ' || coalesce(rows_a,0) || ' -> ' || coalesce(rows_b,0) from pilot_proof.diff('before','clean')"
bad=$(q "select count(*) from pilot_proof.diff('before','clean') where tbl <> 'public.audit_logs'")
echo "differences other than the append-only audit log: $bad"
[[ "$bad" == 0 ]]
echo "other-hub rows after cleanup: khata=$(q "select count(*) from public.da_sessions") lines=$(q "select count(*) from public.da_rider_lines") loads=$(q "select count(*) from public.sorting_handovers") vehicles=$(q "select count(*) from public.vehicles")"

say "6c. seed again after cleanup (re-runnable)"; F="$ROOT/scripts/demo-pilot/seed.sql"; run
say "6d. a real person moved into the pilot hub stops cleanup"
q "update public.employees set hub_id = (select id from public.hubs where code = 'PILOT-HUB'), zone_id = (select id from public.zones where code = 'PILOT-DEMO') where employee_code = '811'" >/dev/null
q "select pilot_proof.snap('pre_refuse')" >/dev/null
F="$ROOT/scripts/demo-pilot/cleanup.sql"; run || true
q "select pilot_proof.snap('post_refuse')" >/dev/null
nr=$(q "select count(*) from pilot_proof.diff('pre_refuse','post_refuse')")
echo "tables changed by the refused cleanup: $nr  (pilot hub still there: $(q "select count(*) from public.hubs where code = 'PILOT-HUB'"))"
[[ "$nr" == 0 ]]
q "update public.employees set hub_id = (select id from public.hubs where code = 'A1'), zone_id = (select id from public.zones where code = 'ZA') where employee_code = '811'" >/dev/null
run
echo "pilot hub after cleanup: $(q "select count(*) from public.hubs where code = 'PILOT-HUB'")  Hub A1 rider still there: $(q "select count(*) from public.employees where employee_code = '811'")"
say "DONE — all checks passed"
