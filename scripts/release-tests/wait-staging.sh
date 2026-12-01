#!/usr/bin/env bash
# Staging has one set of DEMO accounts and one DEMO Hub. Two release runs from different pull requests (for example #308 and
# #312) used them at the same moment: page sign-ins timed out and pages stayed on "লোড হচ্ছে…" (runs 46588569255, 46590366525).
# The concurrency groups only keep web after web and Android after Android, so a web run could still meet another PR's Android run.
# Before this run uses staging, wait while ANY other run of this workflow has a "Web E2E" or "Android E2E" job in progress.
# Gives up waiting after WAIT_MAX seconds (default 2400) and goes on with a warning, so a stuck run never blocks the gate for ever.
set -u
max="${WAIT_MAX:-2400}"; waited=0
while :; do
  busy="$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/release-tests.yml/runs?status=in_progress&per_page=50" \
      --jq ".workflow_runs[] | select(.id != $GITHUB_RUN_ID) | .id" 2>/dev/null | while read -r run; do
        gh api "repos/$GITHUB_REPOSITORY/actions/runs/$run/jobs?per_page=50" \
          --jq '.jobs[] | select(.status == "in_progress" and ((.name | startswith("Web E2E")) or (.name | startswith("Android E2E")))) | "\(.run_id) \(.name)"' 2>/dev/null
      done)"
  if [ -z "$busy" ]; then echo "staging is free (waited ${waited}s)"; exit 0; fi
  if [ "$waited" -ge "$max" ]; then echo "::warning::staging still busy after ${waited}s, going on: $busy"; exit 0; fi
  echo "staging busy, waiting: $busy"; sleep 30; waited=$((waited + 30))
done
