#!/usr/bin/env bash
# Throwaway database for the XZM-006B restore test: the Supabase Postgres image (same major version as
# production, 17). Nothing here can reach or change production.
#   bash scripts/restore-target.sh up     → prints the database URL
#   bash scripts/restore-target.sh down
#
# Default = ISOLATED restore target. It will hold a full copy of production, so:
#   - its Docker network is --internal: the container has no route out (no HTTP call, push or e-mail can leave it);
#   - pg_cron launches nothing (cron.launch_active_jobs = off): the restored cron.job rows stay rows;
#   - it has no published port; the URL uses the container's private address, reachable from this host only.
#   The backup carries the DDL of the Supabase-managed schemas (auth, storage), so no Auth/Storage service is needed.
#
# RESTORE_TARGET_SERVICES=1 [port] = a production-LIKE database that never holds production data (rehearsal
# source, drift reference): published on 127.0.0.1:port, and Auth + Storage API run their migrations so the auth
# and storage schemas look like a hosted project's. RESTORE_TARGET_S3_PORT=n keeps the Storage API running with its
# S3 endpoint on 127.0.0.1:n (keys RESTORE_TARGET_S3_KEY / RESTORE_TARGET_S3_SECRET).
# RESTORE_TARGET_ROLE = role in the printed URL (default postgres; the restore test uses supabase_admin).
set -euo pipefail
name=${RESTORE_TARGET_NAME:-xzm-restore-target}
pg_image=${RESTORE_PG_IMAGE:-supabase/postgres:17.6.1.064}
auth_image=${RESTORE_AUTH_IMAGE:-supabase/gotrue:v2.199.0}
storage_image=${RESTORE_STORAGE_IMAGE:-supabase/storage-api:v1.109.2}
services=${RESTORE_TARGET_SERVICES:-0}
role=${RESTORE_TARGET_ROLE:-postgres}
port=${2:-55433}
pass=postgres   # throwaway container, never reachable from outside this host
jwt=throwaway-restore-target-jwt-secret-0123456789

# Service-role token for the throwaway Storage API (S3 requests act as service_role); signed with the throwaway secret.
service_jwt() { JWT_SECRET=$jwt python3 -c 'import base64,hashlib,hmac,json,os
b=lambda d: base64.urlsafe_b64encode(json.dumps(d,separators=(",",":")).encode()).rstrip(b"=")
m=b({"alg":"HS256","typ":"JWT"})+b"."+b({"role":"service_role","exp":4102444800})
print((m+b"."+base64.urlsafe_b64encode(hmac.new(os.environ["JWT_SECRET"].encode(),m,hashlib.sha256).digest()).rstrip(b"=")).decode())'; }
down() {
  docker rm -f "$name-db" "$name-auth" "$name-storage" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
}
host=127.0.0.1 hport=$port
psql_admin() { PGPASSWORD=$pass psql -X -q -At -h "$host" -p "$hport" -U supabase_admin -d postgres -v ON_ERROR_STOP=1 "$@"; }
wait_for() {  # wait_for <what> <sql returning t>
  for _ in $(seq 90); do [[ $(psql_admin -c "$2" 2>/dev/null) == t ]] && return 0; sleep 2; done
  echo "restore target: $1 did not become ready" >&2; return 1
}

case ${1:-} in
  down) down ;;
  up)
    down
    if [[ $services == 1 ]]; then
      docker network create "$name" >/dev/null
      docker run -d --name "$name-db" --network "$name" -e POSTGRES_PASSWORD=$pass \
        -p "127.0.0.1:$port:5432" "$pg_image" >/dev/null
    else
      docker network create --internal "$name" >/dev/null
      docker run -d --name "$name-db" --network "$name" -e POSTGRES_PASSWORD=$pass "$pg_image" >/dev/null
      host=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$name-db") hport=5432
      [[ $host =~ ^[0-9.]+$ ]] || { echo "restore target: no container address" >&2; exit 1; }
    fi
    wait_for "Postgres" "select true"
    # No scheduled job may ever start in a throwaway copy.
    psql_admin -c "alter system set cron.launch_active_jobs = off" -c "select pg_reload_conf()" >/dev/null
    wait_for "cron switch" "select current_setting('cron.launch_active_jobs') = 'off'"

    if [[ $services == 1 ]]; then
      psql_admin -c "alter role supabase_auth_admin with login password '$pass'" \
                 -c "alter role supabase_storage_admin with login password '$pass'" >/dev/null
      docker run -d --name "$name-auth" --network "$name" \
        -e GOTRUE_DB_DRIVER=postgres -e DB_NAMESPACE=auth \
        -e GOTRUE_DB_DATABASE_URL="postgres://supabase_auth_admin:$pass@$name-db:5432/postgres" \
        -e GOTRUE_JWT_SECRET=$jwt -e GOTRUE_SITE_URL=http://127.0.0.1 -e API_EXTERNAL_URL=http://127.0.0.1 \
        -e GOTRUE_API_HOST=0.0.0.0 -e PORT=9999 "$auth_image" >/dev/null
      s3=()
      [[ -n ${RESTORE_TARGET_S3_PORT:-} ]] && s3=(-p "127.0.0.1:$RESTORE_TARGET_S3_PORT:5000"
        -e "S3_PROTOCOL_ACCESS_KEY_ID=${RESTORE_TARGET_S3_KEY:?}" -e "S3_PROTOCOL_ACCESS_KEY_SECRET=${RESTORE_TARGET_S3_SECRET:?}")
      docker run -d --name "$name-storage" --network "$name" "${s3[@]}" \
        -e AUTH_JWT_SECRET=$jwt -e PGRST_JWT_SECRET=$jwt -e ANON_KEY="$(service_jwt)" -e SERVICE_KEY="$(service_jwt)" \
        -e DATABASE_URL="postgres://supabase_storage_admin:$pass@$name-db:5432/postgres" \
        -e STORAGE_BACKEND=file -e FILE_STORAGE_BACKEND_PATH=/tmp/storage -e TENANT_ID=stub -e REGION=local \
        -e GLOBAL_S3_BUCKET=stub -e DB_INSTALL_ROLES=false "$storage_image" >/dev/null
      wait_for "auth schema" "select to_regclass('auth.identities') is not null and to_regclass('auth.sessions') is not null"
      wait_for "storage schema" "select to_regclass('storage.objects') is not null"
      # Let both services finish their migrations, then stop them: nothing else may write during a test.
      sleep 10
      docker rm -f "$name-auth" >/dev/null
      [[ -n ${RESTORE_TARGET_S3_PORT:-} ]] || docker rm -f "$name-storage" >/dev/null
    fi
    echo "postgresql://$role:$pass@$host:$hport/postgres"
    ;;
  *) echo "usage: $0 up [port] | down" >&2; exit 2 ;;
esac
