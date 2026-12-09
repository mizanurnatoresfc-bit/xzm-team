#!/usr/bin/env bash
# Android E2E on a GitHub Actions emulator — STAGING app only (com.xzmteam.erp.staging, opens https://staging.xzmteam.com).
# Called by .github/workflows/release-tests.yml inside reactivecircus/android-emulator-runner, after the "Android staging APK"
# workflow built the APK. Installs it, runs the Maestro flows in web/tests/maestro as the five DEMO roles, and keeps evidence:
# screenshots of every step, Maestro's failure screenshots, a JUnit report, logcat and a screen recording.
#   env: APK (path), DEMO_PASSWORD (secret), OUT (evidence folder), MAESTRO_VERSION, FLOW_TAGS (optional, e.g. "rider,hub_mgr")
set -uo pipefail
: "${APK:?APK path}"; : "${DEMO_PASSWORD:?DEMO_PASSWORD}"; OUT="${OUT:-$PWD/android-evidence}"
APP_ID=com.xzmteam.erp.staging
mkdir -p "$OUT/screenshots" "$OUT/maestro"

# The APK must carry this run's pages (bundle mode), not open the live staging site that serves main
if [ -n "${RC_BUILD:-}" ]; then
  inside="$(unzip -p "$APK" assets/public/version.json | python3 -c 'import json,sys; print(json.load(sys.stdin)["build"])')"
  [ "$inside" = "$RC_BUILD" ] || { echo "::error::APK pages are build '$inside', the Release Candidate is '$RC_BUILD'"; exit 1; }
  if unzip -p "$APK" assets/capacitor.config.json | grep -q '"url"'; then echo "::error::the APK opens a remote site instead of its own pages"; exit 1; fi
  echo "APK pages: Release Candidate build $RC_BUILD"
else
  echo "::warning::RC_BUILD not set — the APK may show the live staging pages (main), and 00_rc_build is skipped"
  FLOW_EXCLUDE="rc"
fi

# Refuse anything that is not the staging app
badging="$("$(find "$ANDROID_HOME/build-tools" -type f -name aapt | sort -V | tail -n 1)" dump badging "$APK")"
grep -q "package: name='$APP_ID'" <<< "$badging" || { echo "::error::$APK is not the staging app ($APP_ID)"; exit 1; }

adb wait-for-device
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
# A slow CI emulator can show "Pixel Launcher isn't responding" over the app (run 46593958882: all 7 flows stuck behind it).
# Hide system error / ANR dialogs, and close any that is already open.
adb shell settings put global hide_error_dialogs 1 || true
adb shell settings put secure anr_show_background 0 || true
adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null 2>&1 || true
adb install -r -g "$APK" || { echo "::error::the staging APK did not install"; exit 1; }
adb shell pm list packages | grep -q "$APP_ID" || { echo "::error::the staging app is not on the emulator"; exit 1; }
echo "installed: $(grep -E '^package:' <<< "$badging")"

# Native file picker fixture for the bundled Release Candidate. Nothing is uploaded to a server.
if [ -n "${RC_BUILD:-}" ]; then
  fixture="$OUT/xzm-route-android.pdf"
  node "$GITHUB_WORKSPACE/scripts/release-tests/android-route-pdf-fixture.mjs" "$fixture" ||
    { echo "::error::Could not build the Android Route PDF fixture"; exit 1; }
  adb shell mkdir -p /sdcard/Download &&
    adb push "$fixture" /sdcard/Download/xzm-route-android.pdf ||
    { echo "::error::Could not put the Route PDF fixture on the staging emulator"; exit 1; }
  adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE     -d file:///sdcard/Download/xzm-route-android.pdf >/dev/null 2>&1 || true
fi


adb logcat -c || true
adb logcat -v time > "$OUT/logcat.txt" 2>&1 &
logcat_pid=$!
# screenrecord stops at 3 minutes per file: record in a loop of parts until the flows end
( i=0; while :; do adb shell screenrecord --time-limit 180 "/sdcard/run-$i.mp4" || break; i=$((i+1)); done ) &
rec_pid=$!

curl -fsSL "https://get.maestro.mobile.dev" | MAESTRO_VERSION="${MAESTRO_VERSION:-2.0.10}" bash
export PATH="$PATH:$HOME/.maestro/bin"
maestro --version

# What the login screen exposes to Maestro (text / hint / accessibility text / resource id), printed into the job log, so a
# selector problem can be fixed from the log alone (the screenshots are in the artifact).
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

tags=()
[ -n "${FLOW_TAGS:-}" ] && tags=(--include-tags "$FLOW_TAGS")
[ -n "${FLOW_EXCLUDE:-}" ] && tags+=(--exclude-tags "$FLOW_EXCLUDE")
# takeScreenshot paths are relative to the working directory: every step's screenshot lands in $OUT/screenshots
( cd "$OUT/screenshots" && maestro test "${tags[@]}" \
    -e DEMO_PASSWORD="$DEMO_PASSWORD" -e RC_BUILD="${RC_BUILD:-none}" \
    --format junit --output "$OUT/maestro-junit.xml" \
    --test-output-dir "$OUT/maestro" \
    "$GITHUB_WORKSPACE/web/tests/maestro" )
status=$?
if [ $status -ne 0 ]; then
  echo "::group::Screen after the flows (failure)"; hierarchy_dump failure-hierarchy; echo "::endgroup::"
  # The dump above is the LAST flow's screen, which may be a passing one. For every account whose flow failed, sign in once more
  # and print that account's own screen, so the cause can be read from the job log (run 46657682696: only 4@xzm.com failed,
  # "More" never appeared, and the log held no screen of that account).
  for who in $(python3 - "$OUT/maestro-junit.xml" <<'PY3'
import re, sys, xml.etree.ElementTree as ET
try: root = ET.parse(sys.argv[1]).getroot()
except Exception: sys.exit(0)
seen = []
for tc in root.iter('testcase'):
    if tc.find('failure') is None and tc.find('error') is None: continue
    for m in re.findall(r'\d+@xzm\.com', tc.get('name') or ''):
        if m not in seen: seen.append(m)
print(' '.join(seen))
PY3
  ); do
    ( cd "$OUT/screenshots" && maestro test -e DEMO_PASSWORD="$DEMO_PASSWORD" -e EMAIL="$who" -e ROLE="diag-${who%@*}" \
        "$GITHUB_WORKSPACE/web/tests/maestro/subflows/login.yaml" >/dev/null 2>&1 ) || true
    echo "::group::Screen of $who after sign-in (diagnostic re-run)"; hierarchy_dump "diag-${who%@*}-hierarchy"; echo "::endgroup::"
  done
  # WebView console errors (a page crash or a failed request shows here, not in the hierarchy). The password is scrubbed.
  echo "::group::WebView console errors (logcat)"
  grep -aE 'chromium|Console|CONSOLE' "$OUT/logcat.txt" 2>/dev/null | grep -aiE 'error|uncaught|exception|failed|warn' | tail -n 80 \
    | python3 -c 'import os,sys; p=os.environ.get("DEMO_PASSWORD",""); [sys.stdout.write(l.replace(p,"***") if p else l) for l in sys.stdin]'
  echo "::endgroup::"
fi

kill "$rec_pid" 2>/dev/null; adb shell pkill -INT screenrecord 2>/dev/null; sleep 3
for f in $(adb shell ls /sdcard/ 2>/dev/null | tr -d '\r' | grep -E '^run-[0-9]+\.mp4$'); do adb pull "/sdcard/$f" "$OUT/" >/dev/null 2>&1; done
kill "$logcat_pid" 2>/dev/null
adb exec-out screencap -p > "$OUT/screenshots/zz-last-screen.png" 2>/dev/null || true
# the password must never end up in the evidence
grep -rIlF -- "$DEMO_PASSWORD" "$OUT" 2>/dev/null | while read -r f; do
  python3 -c 'import os,sys; p=sys.argv[1]; s=open(p,encoding="utf-8",errors="replace").read(); open(p,"w",encoding="utf-8").write(s.replace(os.environ["DEMO_PASSWORD"],"***"))' "$f"
done

{
  echo "## $([ $status -eq 0 ] && echo '✅ Android E2E passed' || echo '❌ Android E2E FAILED — release gate CLOSED') (emulator, XZM Staging app)"
  echo
  echo "Pages inside the APK: build \`${RC_BUILD:-not checked}\` (Release Candidate, not main)"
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
  echo "Screenshots, screen recording, logcat and Maestro logs: the **android-e2e-evidence** artifact of this run."
} >> "${GITHUB_STEP_SUMMARY:-/dev/stdout}"
exit $status
