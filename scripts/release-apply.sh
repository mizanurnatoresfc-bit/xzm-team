#!/usr/bin/env bash
# Apply ONLY the named migration / rollback files to one database, each in its own transaction, in the order given.
#   RELEASE_DB_URL     target database
#   RELEASE_FILES      space-separated paths: supabase/migrations/<version>_<name>.sql or docs/<NAME>_ROLLBACK.sql
#   RELEASE_TARGET     rehearsal (target must be on this host: the restored copy of production) | production
# Per migration file, in one transaction: refuse if its version or name is already recorded in
# supabase_migrations.schema_migrations, run the file, record it (version, name). A rollback file is run as it is and
# is not recorded (its header says what it undoes). Stops at the first failure; earlier files stay applied, later are
# not started. Prints a Markdown report on stdout.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${RELEASE_DB_URL:?RELEASE_DB_URL required}" "${RELEASE_FILES:?RELEASE_FILES required}" "${RELEASE_TARGET:?RELEASE_TARGET required}"
# local = loopback or a private address: the throwaway restore target sits on an internal Docker network of this host.
target_is_local() { RELEASE_DB_URL="$RELEASE_DB_URL" python3 -c 'import ipaddress, os, sys
from urllib.parse import urlsplit
host = urlsplit(os.environ["RELEASE_DB_URL"]).hostname or ""
try: local = host == "localhost" or ipaddress.ip_address(host).is_private
except ValueError: local = False
sys.exit(0 if local else 1)'; }
case $RELEASE_TARGET in
  rehearsal) target_is_local || { echo "::error::rehearsal target must be the local restored copy" >&2; exit 2; } ;;
  production) [[ ${GITHUB_ACTIONS:-} == true ]] || { echo "::error::production is applied only by the release workflow" >&2; exit 2; }
              ! target_is_local || { echo "::error::production target points at a local database" >&2; exit 2; } ;;
  *) echo "::error::RELEASE_TARGET must be rehearsal or production" >&2; exit 2 ;;
esac

files=()
for f in $RELEASE_FILES; do
  [[ $f =~ ^supabase/migrations/[0-9]{14}_[a-z0-9_]+\.sql$ || $f =~ ^docs/[A-Z0-9_]+_ROLLBACK\.sql$ ]] \
    || { echo "::error::not an allowed file: $f" >&2; exit 2; }
  [[ -f $f ]] || { echo "::error::file not found: $f" >&2; exit 2; }
  files+=("$f")
done
(( ${#files[@]} )) || { echo "::error::no files" >&2; exit 2; }

psql=(psql -X -q -v ON_ERROR_STOP=1 --dbname "$RELEASE_DB_URL")
# The restored copy may not carry the migration history table; production always does.
if [[ $RELEASE_TARGET == rehearsal ]]; then
  "${psql[@]}" -c "create schema if not exists supabase_migrations;
    create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);"
fi

echo "### Release ($RELEASE_TARGET): ${#files[@]} file(s)"
echo
for f in "${files[@]}"; do
  base=$(basename "$f" .sql)
  if [[ $f == supabase/migrations/* ]]; then
    version=${base%%_*}; name=${base#*_}
    seen=$("${psql[@]}" -At -c "select count(*) from supabase_migrations.schema_migrations where version = '$version' or name = '$name' or name = '$base'")
    [[ $seen == 0 ]] || { echo "- ❌ \`$f\` is already recorded as applied: refused"; echo "::error::$f already applied" >&2; exit 1; }
    "${psql[@]}" -1 -f "$f" \
      -c "insert into supabase_migrations.schema_migrations (version, name) values ('$version', '$name')" >/dev/null \
      || { echo "- ❌ \`$f\` failed: rolled back, nothing from it stays. Later files were not started."; exit 1; }
    echo "- ✅ \`$f\` applied and recorded ($version $name)"
  else
    "${psql[@]}" -1 -f "$f" >/dev/null \
      || { echo "- ❌ rollback \`$f\` failed: rolled back, nothing from it stays."; exit 1; }
    echo "- ✅ rollback \`$f\` applied"
  fi
done
