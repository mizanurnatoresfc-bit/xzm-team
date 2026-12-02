#!/usr/bin/env bash
# REF-01a concurrent-claim test: many separate database connections race on ONE invite at the same moment.
# Expectation: exactly one verify wins the claim lock, exactly one complete links the login, and the
# employee ends up with exactly one login. Runs on the THROWAWAY test database after scripts/test-db.sh
# (it commits its own small fixture there). Never point this at a real project.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB="${TEST_DB:-xzm_team_test}"
N="${RACE_N:-12}"
PSQL=(psql -X -v ON_ERROR_STOP=1 -q -At -d "$DB")
SVC="set role service_role;"
OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT

# a committed fixture (one transaction, because tests.login is transaction-local): zone, hub, one employee with a mobile, an HR login, an open invite and a fresh code
"${PSQL[@]}" -f "$ROOT/supabase/tests/00_helpers.sql" >/dev/null
read -r TOKEN INVITE CODE < <(("${PSQL[@]}" <<'SQL'
\set QUIET on
begin;
delete from tests.ids;
select tests.fixture();
select tests.hr_fixture();
insert into tests.ids values ('race_emp', tests.active_employee('Race Person', '981', tests.id('hub_a1'), '01711000981', '9810101010', 15000, null));
select tests.login(tests.id('hr'));
create temp table k as select token from public.hr_account_invite_create('981', '01711000981');
grant select on k to service_role;
select tests.logout();
set role service_role;
select (select token from k) || ' ' || (s ->> 'invite_id') || ' ' || (s ->> 'code')
  from public.hr_account_invite_claim_start((select token from k), '01711000981') s;
commit;
SQL
) | tail -1)
[[ -n "${CODE:-}" ]] || { echo "FAILED race setup"; exit 1; }

# round 1: N connections verify the same right code at once
for i in $(seq "$N"); do
  ( "${PSQL[@]}" -c "$SVC select public.hr_account_invite_claim_verify('$TOKEN', '01711000981', '$CODE', '1995-05-05')" >"$OUT/v$i" 2>&1 || true ) &
done
wait
wins=$(grep -l '"ok": true' "$OUT"/v* | wc -l)
LOCK=$(grep -h '"ok": true' "$OUT"/v* | sed -E 's/.*"lock": "([^"]+)".*/\1/' | head -1)
echo "verify: $wins of $N connections won the claim lock"
cat "$OUT"/v* | grep -v '"ok": true' | sed -E 's/^psql:.*ERROR: +//' | sort | uniq -c | sed 's/^/  others: /'
[[ "$wins" -eq 1 ]] || { echo "FAILED concurrent verify: expected exactly 1 winner"; exit 1; }

# the edge function's createUser (once), then N connections complete with that lock at once
USER_ID=$("${PSQL[@]}" -c "insert into auth.users (email) values ('id-981@xzmteam.com') returning id" | head -1)
for i in $(seq "$N"); do
  ( "${PSQL[@]}" -c "$SVC select public.hr_account_invite_claim_complete('$INVITE', '$LOCK', '$USER_ID')" >"$OUT/c$i" 2>&1 || true ) &
done
wait
done_n=$(grep -l '"ok": true' "$OUT"/c* | wc -l)
echo "complete: $done_n of $N connections linked the login"
[[ "$done_n" -eq 1 ]] || { echo "FAILED concurrent complete: expected exactly 1"; exit 1; }

links=$("${PSQL[@]}" -c "select count(*) from public.employees where employee_code = '981' and profile_id = '$USER_ID'")
roles=$("${PSQL[@]}" -c "select count(*) from public.user_roles where user_id = '$USER_ID'")
state=$("${PSQL[@]}" -c "select (claimed_at is not null)::text || ' ' || (claim_lock is null)::text from public.employee_invites where id = '$INVITE'")
echo "employee linked: $links  roles: $roles  invite claimed/lock released: $state"
[[ "$links" -eq 1 && "$state" == "true true" ]] || { echo "FAILED end state"; exit 1; }

# a late claimer with the old code and token gets nothing
late=$("${PSQL[@]}" -c "$SVC select public.hr_account_invite_claim_start('$TOKEN', '01711000981')" 2>&1 || true)
grep -q 'invalid' <<<"$late" || { echo "FAILED: a claimed token started again: $late"; exit 1; }
echo "ok      REF-01a concurrent claim ($N connections): one winner, one login, token used up"
