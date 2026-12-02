#!/usr/bin/env bash
# Rebuilds the throwaway xzm_demo database used by the browser workflows in this folder (see README.md). Never point this at a real project.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export PGDATABASE="${PGDATABASE:-xzm_demo}"
psql -X -q -d postgres -c "drop database if exists $PGDATABASE" -c "create database $PGDATABASE" >/dev/null 2>&1
psql -X -q -f "$ROOT/supabase/tests/local_supabase_shim.sql" >/dev/null 2>&1
for f in "$ROOT"/supabase/migrations/*.sql; do psql -X -q -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1 || { echo "migration failed: $f"; exit 1; }; done
psql -X -q -f "$ROOT/supabase/tests/00_helpers.sql" >/dev/null 2>&1
psql -X -q -f "$ROOT/scripts/role-demo/seed.sql" >/dev/null 2>&1
echo "xzm_demo ready"
