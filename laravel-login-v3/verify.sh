#!/usr/bin/env bash
set -euo pipefail
src="$(cd "$(dirname "$0")" && pwd)"
bash "$src/test-receiver.sh"
app="$(mktemp -d)"
composer create-project laravel/laravel "$app" '^12.0' --no-interaction --prefer-dist
cp -R "$src/overlay/." "$app/"
cd "$app"
export APP_ENV=testing DB_CONNECTION=sqlite DB_DATABASE="$app/database/database.sqlite" SESSION_DRIVER=file CACHE_STORE=file APP_URL=http://127.0.0.1:8123
touch "$DB_DATABASE"
php artisan migrate --force
php artisan test --filter=Xzm
php artisan view:cache
php artisan serve --host=127.0.0.1 --port=8123 >"$app/server.log" 2>&1 &
server=$!
trap 'kill "$server" || true' EXIT
curl -fsS --retry 8 --retry-connrefused "$APP_URL/login" >/dev/null
npm install --ignore-scripts --no-save --no-audit --no-fund --package-lock=false playwright@1.56.1
cp "$src/check.cjs" .
node check.cjs
