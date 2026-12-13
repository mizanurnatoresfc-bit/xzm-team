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
cat > "$d/curl" <<'CURL'
#!/usr/bin/env bash
echo probed >> "$MARK"
if [ "$MODE" = health_down ]; then printf '503 0.100'; else printf '200 0.100'; fi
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
run_case free 0 1 'staging is free'
run_case younger 0 1 'staging is free'
run_case older 1 0 '99 waiting'
run_case holder 1 0 '101 holding'
run_case list_down 1 0 'occupancy unavailable'
run_case jobs_down 1 0 'occupancy unavailable'
run_case own_down 1 0 'occupancy unavailable'
run_case health_down 1 3 'staging is not healthy'
run_case prod 1 0 'refusing to probe production'
