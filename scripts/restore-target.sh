#!/usr/bin/env bash
# Throwaway, isolated restore target for the XZM-006B restore test: the Supabase Postgres image (same major
# version as production, 17) plus the Storage API, which only creates the storage schema. Postgres listens on
# 127.0.0.1 only; nothing here can reach or change production.
#   bash scripts/restore-target.sh up   [port]   → prints the loopback database URL
#   bash scripts/restore-target.sh down
# RESTORE_TARGET_S3_PORT=n keeps the Storage API running with its S3 endpoint on 127.0.0.1:n (rehearsal source
# only; keys RESTORE_TARGET_S3_KEY / RESTORE_TARGET_S3_SECRET).
set -euo pipefail
name=${RESTORE_TARGET_NAME:-xzm-restore-target}
pg_image=${RESTORE_PG_IMAGE:-supabase/postgres:17.6.1.064}
storage_image=${RESTORE_STORAGE_IMAGE:-supabase/storage-api:v1.33.0}
port=${2:-55433}
pass=postgres   # throwaway container on loopback only
jwt=throwaway-restore-target-jwt-secret-0123456789

# Service-role token for the throwaway Storage API (S3 requests act as service_role); signed with the throwaway secret.
service_jwt() { JWT_SECRET=$jwt python3 -c 'import base64,hashlib,hmac,json,os
b=lambda d: base64.urlsafe_b64encode(json.dumps(d,separators=(",",":")).encode()).rstrip(b"=")
m=b({"alg":"HS256","typ":"JWT"})+b"."+b({"role":"service_role","exp":4102444800})
print((m+b"."+base64.urlsafe_b64encode(hmac.new(os.environ["JWT_SECRET"].encode(),m,hashlib.sha256).digest()).rstrip(b"=")).decode())'; }
down() { docker rm -f "$name-db" "$name-storage" >/dev/null 2>&1 || true; docker network rm "$name" >/dev/null 2>&1 || true; }
psql_admin() { PGPASSWORD=$pass psql -X -q -At -h 127.0.0.1 -p "$port" -U supabase_admin -d postgres -v ON_ERROR_STOP=1 "$@"; }

case ${1:-} in
  down) down ;;
  up)
    down
    docker network create "$name" >/dev/null
    docker run -d --name "$name-db" --network "$name" -e POSTGRES_PASSWORD=$pass \
      -p "127.0.0.1:$port:5432" "$pg_image" >/dev/null
    for _ in $(seq 90); do psql_admin -c 'select 1' >/dev/null 2>&1 && break; sleep 2; done
    psql_admin -c "alter role supabase_storage_admin with login password '$pass'" >/dev/null
    s3=()
    [[ -n ${RESTORE_TARGET_S3_PORT:-} ]] && s3=(-p "127.0.0.1:$RESTORE_TARGET_S3_PORT:5000"
      -e "S3_PROTOCOL_ACCESS_KEY_ID=${RESTORE_TARGET_S3_KEY:?}" -e "S3_PROTOCOL_ACCESS_KEY_SECRET=${RESTORE_TARGET_S3_SECRET:?}")
    docker run -d --name "$name-storage" --network "$name" "${s3[@]}" \
      -e AUTH_JWT_SECRET=$jwt -e PGRST_JWT_SECRET=$jwt -e ANON_KEY="$(service_jwt)" -e SERVICE_KEY="$(service_jwt)" \
      -e DATABASE_URL="postgres://supabase_storage_admin:$pass@$name-db:5432/postgres" \
      -e STORAGE_BACKEND=file -e FILE_STORAGE_BACKEND_PATH=/tmp/storage -e TENANT_ID=stub -e REGION=local \
      -e GLOBAL_S3_BUCKET=stub -e DB_INSTALL_ROLES=false "$storage_image" >/dev/null
    for _ in $(seq 90); do
      [[ $(psql_admin -c "select to_regclass('storage.objects') is not null" 2>/dev/null) == t ]] && break; sleep 2
    done
    [[ $(psql_admin -c "select to_regclass('storage.objects') is not null") == t ]] || { echo "storage schema not created" >&2; exit 1; }
    # Only the schema is needed; stop the API so nothing else writes to the target during the restore.
    [[ -n ${RESTORE_TARGET_S3_PORT:-} ]] || docker rm -f "$name-storage" >/dev/null
    echo "postgresql://postgres:$pass@127.0.0.1:$port/postgres"
    ;;
  *) echo "usage: $0 up [port] | down" >&2; exit 2 ;;
esac
