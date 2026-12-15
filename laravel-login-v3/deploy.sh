#!/usr/bin/env bash
set -euo pipefail
: "${SSH_KEY:?}" "${HOST_KEYS:?}" "${TARGET:?}" "${GITHUB_SHA:?}"
[[ "$TARGET" =~ ^[a-zA-Z0-9_]+@[a-zA-Z0-9.-]+$ ]]
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ ]]
umask 077
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
printf '%s\n' "$SSH_KEY" >"$work/key"
printf '%s\n' "$HOST_KEYS" >"$work/known"
unset SSH_KEY HOST_KEYS
cd "$(dirname "$0")/overlay"
sshcmd=(ssh -o BatchMode=yes -o ConnectTimeout=10 -o IdentitiesOnly=yes -i "$work/key" -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$work/known" "$TARGET")
tar czf - public/xzm/{login.css,login.js,hub.webp} resources/views/xzm-login.blade.php |
  "${sshcmd[@]}" "xzm-install $GITHUB_SHA"
if ! curl -fsS --max-time 15 --retry 2 "https://new.xzmteam.com/login?release=$GITHUB_SHA" -o "$work/page" ||
   ! grep -Fq "xzm/$GITHUB_SHA/login.css" "$work/page"; then
  "${sshcmd[@]}" "xzm-rollback $GITHUB_SHA"
  exit 1
fi
