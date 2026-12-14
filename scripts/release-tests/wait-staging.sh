#!/usr/bin/env bash
# Staging has one set of DEMO accounts and one DEMO Hub. Two release runs from different pull requests (for example #308 and
# #312) used them at the same moment: page sign-ins timed out and pages stayed on "লোড হচ্ছে…" (runs 46588569255, 46590366525).
# The concurrency groups only keep web after web and Android after Android, so a web run could still meet another PR's Android run.
# Before this run uses staging, wait while ANY other run of this workflow has a "Web E2E" or "Android E2E" job past its wait step
# (holding staging), or an older run has one still waiting (it goes first).
# WAIT_OWN_WEB=1 (the Android job): also wait for THIS run's own Web E2E job. Its five page sign-ins overlapped the emulator's
# sign-ins of the same DEMO accounts and left them on "প্রবেশ করা হচ্ছে…" (run 46596461312). The web job never waits for its own
# run's Android job, so the two cannot wait for each other.
# Gives up after WAIT_MAX seconds (default 2400) and FAILS: going on into a busy staging is what overloaded it on 2026-12-01
# (about 25 overlapping runs from 04:19 to 07:29 UTC → statement timeouts, pg_cron "job startup timeout", auth-login 546/503).
# Then checks staging is healthy and fails fast if it is not, instead of adding five sign-ins and an emulator to a database
# that is already struggling. Healthy = the API (a cheap public RPC) AND the Auth service (it signs the five roles in) both
# answer 200 in under HEALTH_LIMIT seconds (default 3), on two tries in a row; up to 4 tries, 15 s apart.
# One good answer is not health: on 2026-12-13 two tries timed out, the third answered in 2.96 s, the run started and all five
# sign-ins got HTTP 503 (run 49171573981) — more load on a starved instance, and nothing was tested.
# Before the health check, staging gets its REST: STAGING_REST_MINUTES (default 120, repository variable; 0 = off) since the
# last Web/Android E2E job that used staging ended — in any run of the last 24 h, still-running ones and this run's own
# finished Web job included (so an RC's Android job rests after its Web job too). Staging is a Free-plan instance with a burst budget: fast
# answers come back long before it can carry a run (13 Dec: healthy probes 17:16–17:31, run at 17:32 starved by 17:41, after
# 1 h 59 min idle; 14 Dec: 2 h 08 min idle, run 01:25–01:35 passed, the next run right after it starved it again at 01:39).
# The job sleeps out the remaining rest itself; the shared queue (concurrency xzm-staging-e2e) keeps the others waiting.
# If any part of the history cannot be read (or there are more than 500 runs in 24 h), it fails closed: unknown is not rested.
set -u
fast() { # $1 = "<http code> <seconds>" from curl, $2 = limit in seconds
  [ "${1%% *}" = 200 ] && awk -v t="${1##* }" -v l="$2" 'BEGIN { exit !(t + 0 < l + 0) }'
}
probe() {
  local url="${E2E_SUPABASE_URL:-https://mbpjvqeizwjjsvnbjerb.supabase.co}" key="${E2E_SUPABASE_ANON_KEY:-sb_publishable_77AVbOVWM6_9sxwUcNjSOQ_zwAWXxq3}"
  local limit="${HEALTH_LIMIT:-3}" good=0 i api auth
  case "$url" in *ndgnhvbpmtxrpplgsslz*) echo "::error::refusing to probe production"; return 1;; esac
  for i in 1 2 3 4; do
    api="$(curl -s -o /dev/null -w '%{http_code} %{time_total}' --max-time 5 -X POST "$url/rest/v1/rpc/branding" \
      -H "apikey: $key" -H "authorization: Bearer $key" -H 'content-type: application/json' -d '{}')"
    auth="$(curl -s -o /dev/null -w '%{http_code} %{time_total}' --max-time 5 "$url/auth/v1/health" -H "apikey: $key")"
    echo "staging health try $i: api $api, auth $auth"
    if fast "$api" "$limit" && fast "$auth" "$limit"; then good=$((good + 1)); else good=0; fi
    if [ "$good" -ge 2 ]; then return 0; fi
    if [ "$i" -lt 4 ]; then sleep 15; fi
  done
  echo "::error::staging is not healthy (the API and the Auth service did not both answer 200 in under ${limit} s on two tries in a row, 4 tries). Not starting the tests."; return 1
}
last_use() { # $1 = cutoff (ISO). Newest completed_at of any Web/Android E2E job that got past its wait step (= used staging),
  # in any run of this workflow — still-running runs and this run's own finished Web job included. Every API error fails.
  local cutoff="$1" since page batch n run status updated jobs ids="" found=""
  since="$(date -u -d '24 hours ago' +%Y-%m-%dT%H:%M:%SZ)" || return 1
  for page in 1 2 3 4 5; do   # bounded: up to 500 runs created in the last 24 h, newest first
    batch="$(gh api -X GET "repos/$GITHUB_REPOSITORY/actions/workflows/release-tests.yml/runs" -f per_page=100 -f page="$page" \
      -f created=">=$since" --jq '.workflow_runs[] | "\(.id) \(.status) \(.updated_at)"' 2>/dev/null)" || return 1
    n=0
    while read -r run status updated; do
      [ -n "$run" ] || continue
      n=$((n + 1))
      # A finished run's updated_at is at or after its last job's end, so one finished before the cutoff cannot matter.
      if [ "$status" != completed ] || [[ ! "$updated" < "$cutoff" ]]; then ids="$ids $run"; fi
    done <<< "$batch"
    [ "$n" -eq 100 ] || break
    if [ "$page" -eq 5 ]; then echo "::error::more than 500 release runs in 24 h; cannot read the staging history" >&2; return 1; fi
  done
  for run in $ids; do
    jobs="$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$run/jobs?per_page=100" --jq '.jobs[]
      | select((.name | startswith("Web E2E")) or (.name | startswith("Android E2E")))
      | select(any(.steps[]?; .name == "Wait until no other release run is using staging" and .conclusion == "success"))
      | .completed_at // empty' 2>/dev/null)" || return 1
    found="$found$jobs"$'\n'
  done
  printf '%s' "$found" | sed '/^$/d' | sort | tail -n 1
}
rest() {
  local mins="${STAGING_REST_MINUTES:-120}" last end now left
  case "$mins" in ''|*[!0-9]*) echo "::error::STAGING_REST_MINUTES must be a whole number of minutes, got '$mins'"; return 1;; esac
  [ "$mins" -gt 0 ] || { echo "staging rest: off (STAGING_REST_MINUTES=0)"; return 0; }
  if ! last="$(last_use "$(date -u -d "@$(( $(date -u +%s) - mins * 60 ))" +%Y-%m-%dT%H:%M:%SZ)")"; then echo "::error::could not read when staging was last used (GitHub Actions API). Not starting the tests."; return 1; fi
  if [ -z "$last" ]; then echo "staging rest: no earlier run in the recent history"; return 0; fi
  if ! end="$(date -u -d "$last" +%s 2>/dev/null)"; then echo "::error::unreadable job end time '$last'"; return 1; fi
  now="$(date -u +%s)"; left=$(( end + mins * 60 - now ))
  if [ "$left" -le 0 ]; then echo "staging rest: last used at $last, rested $(( (now - end) / 60 )) min (needs $mins)"; return 0; fi
  echo "staging rest: last used at $last; waiting $(( (left + 59) / 60 )) min more, until $(date -u -d "@$(( end + mins * 60 ))" +%H:%M) UTC"
  sleep "$left"
}
max="${WAIT_MAX:-2400}"; waited=0
# A job only USES staging once its wait step has succeeded. A job still inside this loop is only waiting: counting it as busy made
# run A's Android job and run B's web job wait for each other until both gave up (runs 48432817062, 48484908593 on 2026-12-10).
# Waiting jobs of other runs go in run order: the oldest run goes first, so two waiting runs never start together.
jobs_of() { # $1 = run id → "<run_id> <holding|waiting> <name>" for its Web/Android E2E jobs that are in progress
  gh api "repos/$GITHUB_REPOSITORY/actions/runs/$1/jobs?per_page=50" --jq '.jobs[]
    | select(.status == "in_progress" and ((.name | startswith("Web E2E")) or (.name | startswith("Android E2E"))))
    | (.steps // [] | map(select(.name == "Wait until no other release run is using staging")) | first) as $w
    | if $w == null then "\(.run_id) holding \(.name)"
      elif $w.status == "completed" and $w.conclusion == "success" then "\(.run_id) holding \(.name)"
      elif $w.status == "in_progress" then "\(.run_id) waiting \(.name)"
      else empty end' 2>/dev/null
}
while :; do
  # During the transition, older refs can still run outside the native shared queue.
  # Unknown occupancy is not free staging. Include every page and retry boundedly.
  lookup_failed=0
  if ! others="$(set -o pipefail
    gh api --paginate "repos/$GITHUB_REPOSITORY/actions/workflows/release-tests.yml/runs?status=in_progress&per_page=50" \
      --jq ".workflow_runs[] | select(.id != $GITHUB_RUN_ID) | .id" 2>/dev/null |
      while read -r run; do jobs_of "$run" || exit 1; done
  )"; then
    lookup_failed=1
  fi
  busy="$(printf '%s\n' "$others" | awk -v me="$GITHUB_RUN_ID" '$2 == "holding" || ($2 == "waiting" && $1 + 0 < me + 0)' | sed '/^$/d')"
  if [ "${WAIT_OWN_WEB:-0}" = 1 ]; then
    if ! own="$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/jobs?per_page=50" \
      --jq '.jobs[] | select((.status == "in_progress" or .status == "queued") and (.name | startswith("Web E2E"))) | "\(.run_id) this-run \(.name)"' 2>/dev/null)"; then
      lookup_failed=1
    fi
    busy="$(printf '%s\n%s' "$busy" "$own" | sed '/^$/d')"
  fi
  if [ "$lookup_failed" -eq 1 ]; then busy="legacy staging occupancy unavailable (GitHub Actions API)"; fi
  if [ -z "$busy" ]; then echo "staging is free (waited ${waited}s)"; rest || exit 1; probe; exit $?; fi
  if [ "$waited" -ge "$max" ]; then echo "::error::staging still busy after ${waited}s, not adding load: $busy"; exit 1; fi
  echo "staging busy, waiting: $busy"; sleep 30; waited=$((waited + 30))
done
