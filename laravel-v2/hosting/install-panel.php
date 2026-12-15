<?php
// Run only via hosting CLI in v2build, with the app and release as siblings.
if (PHP_SAPI!=='cli') exit;
umask(0077);
$base=__DIR__.'/app';
$overlay=__DIR__.'/release';
if(!is_file($base.'/.env')||!is_dir($overlay)||!chdir($base))exit(2);
if(!is_file(__DIR__.'/published'))exit(3);
function artisanPanel(string $command): void {
    passthru(escapeshellarg(PHP_BINARY).' artisan '.$command,$rc);
    if($rc!==0)throw new RuntimeException('artisan failed');
}
function savePanel(string $path,string $text): void {
    $stage=tempnam(dirname($path),'panel');
    if(file_put_contents($stage,$text)!==strlen($text)||!rename($stage,$path))throw new RuntimeException('write failed');
}
$old=file_get_contents('.env');
$routes=file_get_contents('routes/web.php');
$console=file_get_contents('routes/console.php');
if(str_contains($routes,'panel.php')||!str_contains($old,'APP_DEBUG=false'))exit(4);
$backup=__DIR__.'/original-panel';
if(!mkdir($backup,0700))exit(5);
foreach(['.env','routes/web.php','routes/console.php'] as $f) {
    if(!copy($f,$backup.'/'.basename($f)))exit(6);
}
try {
    foreach(['routes/panel.php','routes/console-panel.php','resources/views/xzm-panel.blade.php',
        'database/migrations/2026_12_15_000001_create_xzm_panel.php','app/Http/Controllers/XzmPanel.php'] as $f) {
        if (file_exists($f)||!copy($overlay.'/'.$f,$f))throw new RuntimeException('file already exists');
        passthru(escapeshellarg(PHP_BINARY).' -l '.escapeshellarg($f),$status);
        if($status!==0)throw new RuntimeException('php lint');
    }
    $env=$old;
    $settings=['APP_URL'=>'https://new.xzmteam.com','SESSION_DRIVER'=>'file','SESSION_ENCRYPT'=>'true',
        'SESSION_COOKIE'=>'xzm_admin_v2','SESSION_SECURE_COOKIE'=>'true','SESSION_HTTP_ONLY'=>'true',
        'SESSION_SAME_SITE'=>'lax','SESSION_LIFETIME'=>'60','CACHE_STORE'=>'file','QUEUE_CONNECTION'=>'sync',
        'MAIL_MAILER'=>'sendmail','MAIL_FROM_ADDRESS'=>'noreply@new.xzmteam.com','APP_DEBUG'=>'false'];
    // Only connect a production MySQL database if private server credentials were provisioned.
    $mysql=__DIR__.'/mysql.env';
    if(is_file($mysql)){
        $conf=parse_ini_file($mysql,false,INI_SCANNER_RAW);
        foreach(['DB_USERNAME','DB_PASSWORD'] as $k){
            if(empty($conf[$k])||!preg_match('/^[A-Za-z0-9_@!.-]+$/D',$conf[$k]))throw new RuntimeException('Database settings missing');
            $settings[$k]=$conf[$k];
        }
        $settings+=['DB_CONNECTION'=>'mysql','DB_DATABASE'=>'xzmteamc_laravel_v2','DB_HOST'=>'localhost','DB_PORT'=>'3306'];
    } else {
        $db=$base.'/database/preview.sqlite';
        if(file_exists($db)||!touch($db))throw new RuntimeException('Preview database exists');
        $settings+=['DB_CONNECTION'=>'sqlite','DB_DATABASE'=>$db];
    }
    foreach($settings as $k=>$v){
        $env=preg_replace('/^'.preg_quote($k,'/').'=.*/m','',$env);
        $env.="\n".$k.'='.$v."\n";
    }
    savePanel('.env',$env);
    artisanPanel('config:clear');
    artisanPanel('migrate --force --path=database/migrations/2026_12_15_000001_create_xzm_panel.php');
    artisanPanel('view:cache');
    savePanel('routes/console.php',$console."\nrequire __DIR__.'/console-panel.php';\n");
    require 'vendor/autoload.php';
    $app=require 'bootstrap/app.php';
    $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
    $db=$app['db']->connection();
    if (!$db->table('xzm_companies')->exists())$db->table('xzm_companies')->insert(['name'=>'XZM TEAM','created_at'=>now(),'updated_at'=>now()]);
    if($db->table('xzm_admins')->exists())throw new RuntimeException('Expected empty account table');
    $html=view('xzm-panel',['admin'=>null,'en'=>false,'errors'=>new \Illuminate\Support\ViewErrorBag()])->render();
    if(!str_contains($html,'অ্যাডমিন লগইন'))throw new RuntimeException('login view failed');
    savePanel('routes/web.php',$routes."\nrequire __DIR__.'/panel.php';\n");
    artisanPanel('route:list --path=admin');
    touch(__DIR__.'/panel-ready-'.$settings['DB_CONNECTION']);
} catch(Throwable $e) {
    savePanel('.env',$old);
    savePanel('routes/web.php',$routes);
    savePanel('routes/console.php',$console);
    echo get_class($e).' at '.$e->getLine().PHP_EOL;
    exit(1);
}
