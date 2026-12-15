#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
target="$root/local-app"
if [[ -e "$target" ]]; then
  echo "Refusing to overwrite $target" >&2
  exit 1
fi
command -v php >/dev/null
command -v composer >/dev/null
php -r 'exit(version_compare(PHP_VERSION, "8.3.0", ">=") && extension_loaded("pdo_sqlite") ? 0 : 1);'
composer create-project laravel/laravel "$target" "^13.0" --no-interaction --no-scripts
cp -R "$root/overlay/." "$target/"
cd "$target"
cp .env.example .env
php -r '$p=".env"; $s=file_get_contents($p); $s=preg_replace("/^APP_NAME=.*$/m", "APP_NAME=\"XZM TEAM 2.0\"", $s); $s=preg_replace("/^DB_CONNECTION=.*$/m", "DB_CONNECTION=sqlite", $s); foreach (["SESSION_DRIVER","CACHE_STORE","QUEUE_CONNECTION"] as $k) {$v=$k==="QUEUE_CONNECTION"?"sync":"file"; $s=preg_replace("/^".$k."=.*$/m",$k."=".$v,$s);} file_put_contents($p,$s);'
touch database/database.sqlite
php artisan package:discover --ansi
php artisan key:generate
echo "require __DIR__.'/console-panel.php';" >> routes/console.php
php artisan migrate --force
php artisan tinker --execute="DB::table('xzm_companies')->insert(['name'=>'XZM TEAM']);"
echo "Local isolated prototype created. Run php artisan xzm:owner in local-app to provision the first owner. Run: cd $target && php artisan test && php artisan serve --host=127.0.0.1"
