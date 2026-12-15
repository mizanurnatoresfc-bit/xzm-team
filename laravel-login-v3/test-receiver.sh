#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work"/{resources/views,public}
touch "$work/artisan"
view="$work/resources/views/xzm-login.blade.php"
echo original >"$view"
sha=1234567890123456789012345678901234567890
if SSH_ORIGINAL_COMMAND="xzm-install $sha" python3 receiver.py "$work" </dev/null 2>/dev/null; then exit 1; fi
grep -qx original "$view"
tar -C overlay -czf - public/xzm/{login.css,login.js,hub.webp} resources/views/xzm-login.blade.php |
  SSH_ORIGINAL_COMMAND="xzm-install $sha" python3 receiver.py "$work"
grep -q "xzm/$sha/login.css" "$view"
cmp overlay/public/xzm/hub.webp "$work/public/xzm/$sha/hub.webp"
SSH_ORIGINAL_COMMAND="xzm-rollback $sha" python3 receiver.py "$work"
grep -qx original "$view"
echo 'Incomplete package rejected, deployment and rollback passed'
