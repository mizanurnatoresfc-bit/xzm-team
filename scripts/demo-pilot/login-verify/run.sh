#!/usr/bin/env bash
# DEMO Pilot — login verification on a LOCAL Supabase stack (supabase start: Postgres + GoTrue + PostgREST + Edge Runtime).
# Uses #348's seed.sql / cleanup.sql unchanged. Never staging, never production: every call goes to 127.0.0.1.
#   0. cleanup of any earlier run, then seed (target 'staging' = the local stand-in DEMO-HUB from local_base_fixture.sql,
#      because the seed only sets a password on that path), with a password read from a private file
#   1. sign-in with the seed as it is (auth-login, all 7)
#   2. local workaround auth_row_workaround.sql (NOT part of the seed), then the same sign-in
#   3. browser: the Login page, panel and own assignment for all 7 (verify.mjs login)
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
# cleanup needs SET session_replication_role; on the Supabase image the "postgres" role may not set it (checked below),
# so locally cleanup runs as the superuser supabase_admin. Hosted staging has no such login for us: see the report.
ADMIN_PSQL=(psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 54322 -U supabase_admin -d postgres)
clean_sql() { local who=("${PILOT_PSQL[@]}"); PILOT_PSQL=("${ADMIN_PSQL[@]}"); pilot_sql "$@"; PILOT_PSQL=("${who[@]}"); }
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

say "0. cleanup of an earlier run (as supabase_admin), then seed (unchanged, as postgres)"
clean_sql "$ROOT/scripts/demo-pilot/cleanup.sql"
pilot_sql "$ROOT/scripts/demo-pilot/seed.sql" "select set_config('xzm.pilot_password', :'pw', false) is null;"
"${DBP[@]}" -Atc "select 'auth.users rows: ' || count(*) || ', instance_id null: ' || count(*) filter (where instance_id is null) || ', created_at null: ' || count(*) filter (where created_at is null) || ', confirmation_token null: ' || count(*) filter (where confirmation_token is null) || ', identities: ' || (select count(*) from auth.identities i where i.user_id = u.id) from auth.users u where email like 'pilot-%' group by 1=1" 2>/dev/null || true

say "1. sign-in with the seed as it is"; reset_rate_limit; signin
docker logs --since 2m supabase_auth_sb 2>&1 | grep -oE '"error":"[^"]*"' | sort | uniq -c | sed 's/^/  gotrue: /'

say "2. local workaround (auth_row_workaround.sql — NOT in the seed), then sign-in again"
"${DBP[@]}" -v who='pilot-%@pilot.xzmteam.invalid' -f "$HERE/auth_row_workaround.sql"
reset_rate_limit; signin

say "3. browser: Login page → panel → own assignment"; reset_rate_limit
node "$HERE/verify.mjs" login

say "3b. sorter/loader after the on-duty sorter starts today's trip with their own session (the app has no Start button for them)"
SORTER_AT=$(node -e 'const s=require(process.argv[1]);console.log(JSON.parse(s.origins[0].localStorage.find(x=>x.name.includes("auth-token")).value).access_token)' "$STATE_DIR/state-sorter.json")
ROUTE=$("${DBP[@]}" -Atc "select md5('xzm-demo-pilot/sorting-route')::uuid"); DAY=$("${DBP[@]}" -Atc "select private.da_today()")
curl -s -o /dev/null -w '  sorter sorting_dispatch_start: HTTP %{http_code}\n' -X POST "$API/rest/v1/rpc/sorting_dispatch_start" -H "apikey: $ANON" \
  -H "Authorization: Bearer $SORTER_AT" -H 'Content-Type: application/json' -d "{\"p_route\":\"$ROUTE\",\"p_date\":\"$DAY\"}"
unset SORTER_AT
mkdir -p "$SHOTS/after-trip"; ONLY=sorter,loader SHOTS="$SHOTS/after-trip" node "$HERE/verify.mjs" login 2>&1 | sed 's/^/  /' || true

say "4a. API reads with each kept session BEFORE cleanup"; node "$HERE/verify.mjs" probe
say "4b. cleanup dry run"; printf "set xzm.pilot_env='staging'; set xzm.pilot_dry='on';\n\\\\i %s\n" "$ROOT/scripts/demo-pilot/cleanup.sql" | "${DBP[@]}" 2>&1 | grep -E 'DEMO_PILOT|ERROR' || true
say "4c. cleanup as postgres (the role the README's staging steps use)"
"${DBP[@]}" -Atc "select 'postgres: superuser=' || rolsuper || ', may SET session_replication_role=' || has_parameter_privilege('postgres', 'session_replication_role', 'SET') from pg_roles where rolname = 'postgres'"
pilot_sql "$ROOT/scripts/demo-pilot/cleanup.sql"
say "4c'. cleanup as supabase_admin (local superuser)"; clean_sql "$ROOT/scripts/demo-pilot/cleanup.sql"
"${DBP[@]}" -Atc "select 'left: zones=' || (select count(*) from public.zones where code='PILOT-DEMO') || ' hubs=' || (select count(*) from public.hubs where code='PILOT-HUB') || ' users=' || (select count(*) from auth.users where email like 'pilot-%') || ' sessions=' || (select count(*) from auth.sessions s where s.user_id in (select md5('xzm-demo-pilot/user/' || k)::uuid from unnest(array['manager','rider1','rider2','driver','helper','sorter','loader']) k)) || ' refresh_tokens=' || (select count(*) from auth.refresh_tokens r where r.user_id in (select md5('xzm-demo-pilot/user/' || k)::text from unnest(array['manager','rider1','rider2','driver','helper','sorter','loader']) k)) || ' DEMO-HUB still there=' || (select count(*) from public.hubs where code='DEMO-HUB')"
say "4d. the same API reads with the OLD sessions AFTER cleanup"; node "$HERE/verify.mjs" probe
say "5. old sessions after cleanup"; reset_rate_limit; node "$HERE/verify.mjs" relogin
