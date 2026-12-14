#!/usr/bin/env bash
set -euo pipefail
here="$(cd -- "$(dirname -- "$0")" && pwd)"
d="$(mktemp -d)"
trap 'rm -rf -- "$d"' EXIT
cat > "$d/gh" <<'GH'
#!/usr/bin/env bash
case "$*" in
  *"/actions/workflows/"*)
    [[ "$*" == *--paginate* ]] || exit 97
    case "$MODE" in list_down) exit 88;; free|health_down|prod|own_down) exit 0;; older) echo 99;; *) echo 101;; esac;;
  *"/runs/100/jobs"*) [[ "$MODE" != own_down ]] || exit 87;;
  *)
    case "$MODE" in jobs_down) exit 89;; older) echo '99 waiting Web E2E';; younger) echo '101 waiting Web E2E';; holder) echo '101 holding Android E2E';; esac;;
esac
GH
# Each health try makes two calls: the API first, then the Auth service. $try = which try this call belongs to.
cat > "$d/curl" <<'CURL'
#!/usr/bin/env bash
n="$(wc -l < "$MARK")"; try=$((n / 2 + 1))
echo probed >> "$MARK"
auth=0; case "$*" in *auth/v1/health*) auth=1;; esac
case "$MODE" in
  health_down) printf '503 0.100';;
  timeout)     printf '000 5.001';;
  slow)        printf '200 4.200';;                                             # answers, but far too slowly
  auth_down)   if [ "$auth" = 1 ]; then printf '504 0.100'; else printf '200 0.100'; fi;;
  lucky)       if [ "$try" = 3 ]; then printf '200 2.960'; else printf '000 5.001'; fi;;   # 2026-12-13: one good answer
  recovers)    if [ "$try" = 1 ]; then printf '503 0.100'; else printf '200 0.300'; fi;;
  *)           printf '200 0.100';;
esac
CURL
cat > "$d/sleep" <<'SLEEP'
#!/usr/bin/env bash
:
SLEEP
chmod +x "$d"/{gh,curl,sleep}
export PATH="$d:$PATH" WAIT_MAX=0 GITHUB_RUN_ID=100 GITHUB_REPOSITORY=unit/test MARK="$d/calls"
run_case() {
  local scenario="$1" expected="$2" probes="$3" label="$4" actual=0 count=0
  : > "$MARK"
  (export MODE="$scenario"; [ "$MODE" != own_down ] || export WAIT_OWN_WEB=1; [ "$MODE" != prod ] || export E2E_SUPABASE_URL=https://ndgnhvbpmtxrpplgsslz.supabase.co; bash "$here/wait-staging.sh") >"$d/out" 2>&1 || actual=$?
  count="$(wc -l < "$MARK")"
  if [ "$actual" -ne "$expected" ] || [ "$count" -ne "$probes" ] || ! grep -Fq "$label" "$d/out"; then
    printf 'FAIL %s: expected exit=%s probes=%s; got %s/%s\n' "$scenario" "$expected" "$probes" "$actual" "$count"
    cat "$d/out"
    exit 1
  fi
  printf 'PASS %s\n' "$scenario"
}
run_case free 0 4 'staging is free'
run_case younger 0 4 'staging is free'
run_case older 1 0 '99 waiting'
run_case holder 1 0 '101 holding'
run_case list_down 1 0 'occupancy unavailable'
run_case jobs_down 1 0 'occupancy unavailable'
run_case own_down 1 0 'occupancy unavailable'
run_case health_down 1 8 'staging is not healthy'
run_case timeout 1 8 'staging is not healthy'
run_case slow 1 8 'staging is not healthy'
run_case auth_down 1 8 'staging is not healthy'
run_case lucky 1 8 'staging is not healthy'
run_case recovers 0 6 'staging is free'
run_case prod 1 0 'refusing to probe production'
