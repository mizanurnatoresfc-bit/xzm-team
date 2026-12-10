#!/usr/bin/env bash
# Sorting Pilot proof on a GitHub Actions emulator — STAGING app only (com.xzmteam.erp.staging), pilot accounts only.
# Called by .github/workflows/android-pilot-maestro.yml inside reactivecircus/android-emulator-runner. Installs the staging
# APK, runs ONLY the flows of web/tests/maestro-pilot and keeps evidence: every step's screenshot, Maestro's failure
# screenshots, a JUnit report, logcat and a screen recording.
# It never reads DEMO_PASSWORD and never runs the DEMO flows (web/tests/maestro) — that is android-e2e.sh.
#   env: APK (path), PILOT_PASSWORD (secret), OUT (evidence folder), MAESTRO_VERSION, SITE (shown in the summary only)
set -uo pipefail
: "${APK:?APK path}"; : "${PILOT_PASSWORD:?PILOT_PASSWORD}"; OUT="${OUT:-$PWD/android-pilot-evidence}"
APP_ID=com.xzmteam.erp.staging
FLOWS="$GITHUB_WORKSPACE/web/tests/maestro-pilot"
mkdir -p "$OUT/screenshots" "$OUT/maestro"

# Refuse anything that is not the staging app
badging="$("$(find "$ANDROID_HOME/build-tools" -type f -name aapt | sort -V | tail -n 1)" dump badging "$APK")"
grep -q "package: name='$APP_ID'" <<< "$badging" || { echo "::error::$APK is not the staging app ($APP_ID)"; exit 1; }
# The pilot workspace must stay pilot-only: no DEMO password, no DEMO account
if grep -rnE 'DEMO_PASSWORD|[0-9]+@xzm\.com' "$FLOWS" --include='*.yaml' | grep -vE '^[^:]+:[0-9]+:\s*#'; then
  echo "::error::web/tests/maestro-pilot refers to a DEMO password or DEMO account"; exit 1
fi

adb wait-for-device
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
# Never flash the typed password character on screen (screenshots and the screen recording are kept as evidence)
adb shell settings put system show_password 0 || true
# A slow CI emulator can show "Pixel Launcher isn't responding" over the app: hide system error / ANR dialogs
adb shell settings put global hide_error_dialogs 1 || true
adb shell settings put secure anr_show_background 0 || true
adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null 2>&1 || true
adb install -r -g "$APK" || { echo "::error::the staging APK did not install"; exit 1; }
adb shell pm list packages | grep -q "$APP_ID" || { echo "::error::the staging app is not on the emulator"; exit 1; }
echo "installed: $(grep -E '^package:' <<< "$badging")"

adb logcat -c || true
adb logcat -v time > "$OUT/logcat.txt" 2>&1 &
logcat_pid=$!
# screenrecord stops at 3 minutes per file: record in a loop of parts until the flows end
( i=0; while :; do adb shell screenrecord --time-limit 180 "/sdcard/run-$i.mp4" || break; i=$((i+1)); done ) &
rec_pid=$!

curl -fsSL "https://get.maestro.mobile.dev" | MAESTRO_VERSION="${MAESTRO_VERSION:-2.0.10}" bash
export PATH="$PATH:$HOME/.maestro/bin"
maestro --version

# What a screen exposes to Maestro, printed into the job log so a selector problem can be read from the log alone
hierarchy_dump() {  # $1 = file name
  maestro hierarchy > "$OUT/$1.json" 2>/dev/null || return 0
  python3 - "$OUT/$1.json" <<'PY2'
import json, sys
raw = open(sys.argv[1], encoding='utf-8', errors='replace').read()   # Maestro prints JVM warnings before the JSON
try: root = json.loads(raw[raw.index('{'):] if '{' in raw else raw)
except Exception as e: print('hierarchy unreadable:', e); sys.exit(0)
def walk(n, depth=0):
    a = n.get('attributes', {})
    keys = ('text', 'hintText', 'accessibilityText', 'resource-id', 'class', 'clickable', 'focused', 'bounds')
    shown = {k: a[k] for k in keys if a.get(k) not in (None, '', 'false')}
    if any(shown.get(k) for k in ('text', 'hintText', 'accessibilityText', 'resource-id')): print('  ' * min(depth, 12) + json.dumps(shown, ensure_ascii=False))
    for c in n.get('children', []): walk(c, depth + 1)
walk(root)
PY2
}
adb shell monkey -p "$APP_ID" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null 2>&1 || true
sleep 45
echo "::group::Login screen as Maestro sees it"; hierarchy_dump login-hierarchy; echo "::endgroup::"
adb exec-out screencap -p > "$OUT/screenshots/00-first-screen.png" 2>/dev/null || true
adb shell am force-stop "$APP_ID"

# takeScreenshot paths are relative to the working directory: every step's screenshot lands in $OUT/screenshots
( cd "$OUT/screenshots" && maestro test \
    -e PILOT_PASSWORD="$PILOT_PASSWORD" \
    --format junit --output "$OUT/maestro-junit.xml" \
    --test-output-dir "$OUT/maestro" \
    "$FLOWS" )
status=$?
if [ $status -ne 0 ]; then
  echo "::group::Screen after the flows (failure)"; hierarchy_dump failure-hierarchy; echo "::endgroup::"
  # WebView console errors (a page crash or a failed request shows here, not in the hierarchy). The password is scrubbed.
  echo "::group::WebView console errors (logcat)"
  grep -aE 'chromium|Console|CONSOLE' "$OUT/logcat.txt" 2>/dev/null | grep -aiE 'error|uncaught|exception|failed|warn' | tail -n 80 \
    | python3 -c 'import os,sys; p=os.environ.get("PILOT_PASSWORD",""); [sys.stdout.write(l.replace(p,"***") if p else l) for l in sys.stdin]'
  echo "::endgroup::"
fi

kill "$rec_pid" 2>/dev/null; adb shell pkill -INT screenrecord 2>/dev/null; sleep 3
for f in $(adb shell ls /sdcard/ 2>/dev/null | tr -d '\r' | grep -E '^run-[0-9]+\.mp4$'); do adb pull "/sdcard/$f" "$OUT/" >/dev/null 2>&1; done
kill "$logcat_pid" 2>/dev/null
adb exec-out screencap -p > "$OUT/screenshots/zz-last-screen.png" 2>/dev/null || true
# the password must never end up in the evidence
grep -rIlF -- "$PILOT_PASSWORD" "$OUT" 2>/dev/null | while read -r f; do
  python3 -c 'import os,sys; p=sys.argv[1]; s=open(p,encoding="utf-8",errors="replace").read(); open(p,"w",encoding="utf-8").write(s.replace(os.environ["PILOT_PASSWORD"],"***"))' "$f"
done

{
  echo "## $([ $status -eq 0 ] && echo '✅ Android pilot Maestro passed' || echo '❌ Android pilot Maestro FAILED') (emulator, XZM Staging app, pilot accounts)"
  echo
  echo "Site inside the app: \`${SITE:-not given}\` · commit \`${GITHUB_SHA:0:10}\`"
  echo
  if [ -f "$OUT/maestro-junit.xml" ]; then
    python3 - "$OUT/maestro-junit.xml" <<'PY'
import sys, xml.etree.ElementTree as ET
root = ET.parse(sys.argv[1]).getroot()
print('| Flow | Result | Time |'); print('|---|---|---|')
for tc in root.iter('testcase'):
    bad = tc.find('failure') is not None or tc.find('error') is not None
    print(f"| {tc.get('name')} | {'❌ FAIL' if bad else '✅ pass'} | {float(tc.get('time') or 0):.0f}s |")
PY
  fi
  echo
  echo "Needs for a pass: a \"sent\" PILOT-SR1 load for today with no trip yet, and a site that carries the Loader rule's pages."
  echo "Screenshots, screen recording, logcat and Maestro logs: the **android-pilot-evidence** artifact of this run."
} >> "${GITHUB_STEP_SUMMARY:-/dev/stdout}"
exit $status
