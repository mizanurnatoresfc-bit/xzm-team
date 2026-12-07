#!/usr/bin/env bash
# DEMO Pilot — login verification on a LOCAL Supabase stack (supabase start: Postgres + GoTrue + PostgREST + Edge Runtime).
# Uses scripts/demo-pilot seed.sql / acceptance.sql / cleanup.sql as they are, all as the "postgres" role (as on staging).
# Never staging, never production: every call goes to 127.0.0.1.
#   0. cleanup of any earlier run; seed → acceptance → cleanup (cleanup after real use of the flows); seed again
#      (target 'staging' = the local stand-in DEMO-HUB from local_base_fixture.sql, because the seed only sets a password
#      on that path; the password is read from a private file)
#   1. sign-in with the seed (auth-login, all 7)
#   3. browser: the Login page, panel and own assignment for all 7 (verify.mjs login); the sorter starts the trip with the
#      app's own button
#   4. API reads with each kept session (verify.mjs probe) → cleanup (dry, then real) → same reads again
#   5. old sessions after cleanup: refresh token, password sign-in, browser reload (verify.mjs relogin)
# Usage: PILOT_PW_FILE=<private file> STATE_DIR=<private dir> ANON=<local anon key> bash run.sh   (Vite on :5173 pointed at the local API)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(cd "$HERE/../../.." && pwd)"
export SHOTS="${SHOTS:-$ROOT/docs/project-control/test-logs/DEMO-PILOT-01_login_shots}" API=http://127.0.0.1:54321
DBP=(psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 54322 -U postgres -d postgres); export PGPASSWORD=postgres
PW="$(cat "$PILOT_PW_FILE")"
say() { printf '\n=== %s\n' "$*"; }
red() { sed "s/$PW/<redacted>/g"; }
pilot_sql() { printf "set xzm.pilot_env='staging';\n%s\n\\\\i %s\n" "${2:-}" "$1" | "${PILOT_PSQL[@]}" 2>&1 | grep -E 'DEMO_PILOT|ERROR' | red || true; }
PILOT_PSQL=("${DBP[@]}" -v pw="$PW")
SEED_PW="select set_config('xzm.pilot_password', :'pw', false) is null;"
signin() {  # auth-login exactly as the app calls it (Origin = the local app)
  for k in manager rider1 rider2 driver helper sorter loader; do
    code=$(PW="$PW" K=$k node -e '
      fetch(process.env.API + "/functions/v1/auth-login", { method: "POST", headers: { apikey: process.env.ANON, Authorization: "Bearer " + process.env.ANON,
        Origin: "http://localhost:5173", "Content-Type": "application/json" }, body: JSON.stringify({ email: `pilot-${process.env.K}@pilot.xzmteam.invalid`, password: process.env.PW }) })
        .then(async r => { const b = await r.json(); console.log(r.status + " " + (b.access_token ? "session issued" : JSON.stringify(b))) })')
    echo "  $k: $code"
  done | red
}
reset_rate_limit() { docker restart supabase_edge_runtime_sb >/dev/null; sleep 3; }   # auth-login keeps 20 tries / 10 min per instance

say "local stack"; docker ps --format '{{.Image}}' | grep -E 'gotrue|postgrest|edge-runtime|postgres:' | sort
"${DBP[@]}" -Atc "select 'database=' || current_database() || ' hubs=' || string_agg(code, ',' order by code) from public.hubs"
say "tested commit"; git -C "$ROOT" log -1 --format='%H %s' -- scripts/demo-pilot/seed.sql

"${DBP[@]}" -Atc "select 'postgres: superuser=' || rolsuper || ', may SET session_replication_role=' || has_parameter_privilege('postgres', 'session_replication_role', 'SET') || ' (cleanup does not need it)' from pg_roles where rolname = 'postgres'"

say "0. cleanup of an earlier run; seed (twice) → acceptance → cleanup → seed"
pilot_sql "$ROOT/scripts/demo-pilot/cleanup.sql"
pilot_sql "$ROOT/scripts/demo-pilot/seed.sql" "$SEED_PW"
pilot_sql "$ROOT/scripts/demo-pilot/seed.sql" "$SEED_PW"
pilot_sql "$ROOT/scripts/demo-pilot/acceptance.sql" | sed -E 's/( ok) — \[.*/\1/'
pilot_sql "$ROOT/scripts/demo-pilot/cleanup.sql"
pilot_sql "$ROOT/scripts/demo-pilot/seed.sql" "$SEED_PW"
"${DBP[@]}" -Atc "select 'auth.users rows: ' || count(*) || ', instance_id null: ' || count(*) filter (where instance_id is null) || ', created_at null: ' || count(*) filter (where created_at is null) || ', confirmation_token null: ' || count(*) filter (where confirmation_token is null) || ', with email identity: ' || count(*) filter (where exists (select 1 from auth.identities i where i.user_id = u.id)) from auth.users u where email like 'pilot-%'"

say "1. sign-in with the seed (auth-login, as the app calls it)"; reset_rate_limit; signin

say "3. browser: Login page → panel → own assignment (the sorter starts today's trip with the app's button)"; reset_rate_limit
node "$HERE/verify.mjs" login

say "4a. API reads with each kept session BEFORE cleanup"; node "$HERE/verify.mjs" probe
say "4b. cleanup dry run"; printf "set xzm.pilot_env='staging'; set xzm.pilot_dry='on';\n\\\\i %s\n" "$ROOT/scripts/demo-pilot/cleanup.sql" | "${DBP[@]}" 2>&1 | grep -E 'DEMO_PILOT|ERROR' || true
say "4c. cleanup as postgres"; pilot_sql "$ROOT/scripts/demo-pilot/cleanup.sql"
"${DBP[@]}" -Atc "select 'guard triggers disabled after cleanup: ' || count(*) from pg_trigger t join pg_proc f on f.oid = t.tgfoid where not t.tgisinternal and t.tgenabled = 'D' and f.proname in ('prevent_delete', 'append_only', 'da_append_only', 'wf_append_only', 'audit_immutable', 'hub_register_write_guard')"
"${DBP[@]}" -Atc "select 'left: zones=' || (select count(*) from public.zones where code='PILOT-DEMO') || ' hubs=' || (select count(*) from public.hubs where code='PILOT-HUB') || ' users=' || (select count(*) from auth.users where email like 'pilot-%') || ' sessions=' || (select count(*) from auth.sessions s where s.user_id in (select md5('xzm-demo-pilot/user/' || k)::uuid from unnest(array['manager','rider1','rider2','driver','helper','sorter','loader']) k)) || ' refresh_tokens=' || (select count(*) from auth.refresh_tokens r where r.user_id in (select md5('xzm-demo-pilot/user/' || k)::text from unnest(array['manager','rider1','rider2','driver','helper','sorter','loader']) k)) || ' DEMO-HUB still there=' || (select count(*) from public.hubs where code='DEMO-HUB')"
say "4d. the same API reads with the OLD sessions AFTER cleanup"; node "$HERE/verify.mjs" probe
say "5. old sessions after cleanup"; reset_rate_limit; node "$HERE/verify.mjs" relogin
