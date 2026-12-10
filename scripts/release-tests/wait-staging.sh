#!/usr/bin/env bash
# Staging has one set of DEMO accounts and one DEMO Hub. Two release runs from different pull requests (for example #308 and
# #312) used them at the same moment: page sign-ins timed out and pages stayed on "লোড হচ্ছে…" (runs 46588569255, 46590366525).
# This script is the only lock (the jobs have no concurrency group): a web run must not meet another PR's web or Android run.
# Before this run uses staging, wait while ANY other run of this workflow has a "Web E2E" or "Android E2E" job in progress.
# WAIT_OWN_WEB=1 (the Android job): also wait for THIS run's own Web E2E job. Its five page sign-ins overlapped the emulator's
# sign-ins of the same DEMO accounts and left them on "প্রবেশ করা হচ্ছে…" (run 46596461312). The web job never waits for its own
# run's Android job, so the two cannot wait for each other.
# Gives up after WAIT_MAX seconds (default 2400) and FAILS: going on into a busy staging is what overloaded it on 2026-12-01
# (about 25 overlapping runs from 04:19 to 07:29 UTC → statement timeouts, pg_cron "job startup timeout", auth-login 546/503).
# Then checks staging is healthy (a cheap public RPC must answer within 5 s, 3 tries) and fails fast if it is not, instead of
# adding five sign-ins and an emulator to a database that is already struggling.
set -u
probe() {
  local url="${E2E_SUPABASE_URL:-https://mbpjvqeizwjjsvnbjerb.supabase.co}" key="${E2E_SUPABASE_ANON_KEY:-sb_publishable_77AVbOVWM6_9sxwUcNjSOQ_zwAWXxq3}"
  case "$url" in *ndgnhvbpmtxrpplgsslz*) echo "::error::refusing to probe production"; return 1;; esac
  for i in 1 2 3; do
    code="$(curl -s -o /dev/null -w '%{http_code} %{time_total}' --max-time 5 -X POST "$url/rest/v1/rpc/branding" \
      -H "apikey: $key" -H "authorization: Bearer $key" -H 'content-type: application/json' -d '{}')"
    echo "staging health try $i: $code"
    case "$code" in 200\ *) return 0;; esac
    sleep 20
  done
  echo "::error::staging is not healthy (rpc/branding did not answer 200 within 5 s, 3 tries). Not starting the tests."; return 1
}
max="${WAIT_MAX:-2400}"; waited=0
# A first-come-first-served queue (2026-12-10). Before, GitHub's job-level concurrency group kept one job running and ONE
# waiting: a third run cancelled the waiting one, so busy days closed the Release Gate of PRs whose tests never ran
# (#330 run 47652554304, #343 run 48438664993 three times). The jobs now start at once and wait here instead:
#   another job that is USING staging (its wait step is finished)            → always wait for it;
#   another job that is still waiting / preparing (wait step not finished)   → wait only if it is ahead in line (older run id)
#                                                                              and its branch queues this way too (OTHER_FIFO).
# Two waiting jobs never wait for each other, so there is no deadlock; at most one job is past its wait step at a time.
export WAIT_STEP="Wait until no other release run is using staging"   # read by jq as env.WAIT_STEP
while :; do
  busy="$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/release-tests.yml/runs?status=in_progress&per_page=50" \
      --jq ".workflow_runs[] | select(.id != $GITHUB_RUN_ID) | \"\\(.id) \\(.head_sha)\"" 2>/dev/null | while read -r run sha; do
        # Does that run queue the same way? A run of a branch from before this change waits for ANY running E2E job, ours
        # included, so waiting for it in turn would be a deadlock until one side times out (#363 run 48484908593). Such a run
        # is only "ahead in line" for us when it already uses staging.
        export OTHER_FIFO=0
        gh api "repos/$GITHUB_REPOSITORY/contents/scripts/release-tests/wait-staging.sh?ref=$sha" -H 'Accept: application/vnd.github.raw' 2>/dev/null \
          | grep -Eq 'OTHER_FIFO|\$2 == "holding"' && OTHER_FIFO=1   # this version, or #363's equal "holding / waiting" queue (4c5f8d9)
        gh api "repos/$GITHUB_REPOSITORY/actions/runs/$run/jobs?per_page=50" \
          --jq '.jobs[] | select(.status == "in_progress" and ((.name | startswith("Web E2E")) or (.name | startswith("Android E2E"))))
                | ([.steps[]? | select(.name == env.WAIT_STEP and .status == "completed")] | length > 0) as $using
                | select($using or (env.OTHER_FIFO == "1" and .run_id < (env.GITHUB_RUN_ID | tonumber)))
                | "\(.run_id) \(.name) (\(if $using then "using staging" else "ahead in line" end))"' 2>/dev/null
      done)"
  if [ "${WAIT_OWN_WEB:-0}" = 1 ]; then
    own="$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/jobs?per_page=50" \
      --jq '.jobs[] | select((.status == "in_progress" or .status == "queued") and (.name | startswith("Web E2E"))) | "\(.run_id) \(.name) (this run)"' 2>/dev/null)"
    busy="$(printf '%s\n%s' "$busy" "$own" | sed '/^$/d')"
  fi
  if [ -z "$busy" ]; then echo "staging is free (waited ${waited}s)"; probe; exit $?; fi
  if [ "$waited" -ge "$max" ]; then echo "::error::staging still busy after ${waited}s, not adding load: $busy"; exit 1; fi
  echo "staging busy, waiting: $busy"; sleep 30; waited=$((waited + 30))
done
