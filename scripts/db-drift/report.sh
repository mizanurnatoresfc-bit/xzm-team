#!/usr/bin/env bash
# Schema drift report: what differs between the repository's migrations and a database (normally the restored copy
# of production made by the backup workflow; never production itself).
# Builds every supabase/migrations file into a throwaway Supabase Postgres (127.0.0.1), fingerprints both
# (functions, tables, RLS policies, indexes, triggers) and prints missing / extra / changed objects as Markdown.
# Read-only on the compared database. Usage: DRIFT_DB_URL=postgresql://...@127.0.0.1:... bash scripts/db-drift/report.sh
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd); HERE="$ROOT/scripts/db-drift"
: "${DRIFT_DB_URL:?DRIFT_DB_URL required}"
[[ $DRIFT_DB_URL =~ @(127\.0\.0\.1|localhost)(:|/) ]] || { echo "::error::DRIFT_DB_URL must be a local throwaway copy" >&2; exit 2; }
TMP=$(mktemp -d); export RESTORE_TARGET_NAME=xzm-drift-ref
trap 'bash "$ROOT/scripts/restore-target.sh" down; rm -rf "$TMP"' EXIT
REF_URL=$(bash "$ROOT/scripts/restore-target.sh" up "${DRIFT_REF_PORT:-55436}")
for f in "$ROOT"/supabase/migrations/*.sql; do
  psql -X "$REF_URL" -q -1 -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>"$TMP/err" \
    || { echo "::warning::reference build stopped at $(basename "$f")"; head -3 "$TMP/err"; exit 1; }
done
psql -X "$REF_URL" -qAt -f "$HERE/fingerprint.sql" > "$TMP/ref.txt"
python3 "$HERE/compare-sql.py" "$TMP/ref.txt" > "$TMP/compare.sql"
psql -X "$DRIFT_DB_URL" -qAt -F $'\t' -v ON_ERROR_STOP=1 -c 'set default_transaction_read_only = on' -f "$TMP/compare.sql" > "$TMP/diff.txt"
{
  echo "### Schema drift: repository migrations (main) vs restored production copy"
  for d in missing extra changed; do echo "- $d: $(awk -F'\t' -v d=$d '$2==d' "$TMP/diff.txt" | wc -l)"; done
  echo; echo "missing = in the repository, not in production · extra = only in production · changed = different definition"
  echo; echo '<details><summary>Objects</summary>'; echo; echo '```'; awk -F'\t' '{print $2"  "$1}' "$TMP/diff.txt"; echo '```'; echo '</details>'
}
