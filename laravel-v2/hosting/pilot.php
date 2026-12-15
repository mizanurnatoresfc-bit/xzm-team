<?php
// One-time installer for a clean Laravel 13 skeleton. CLI only.
if (PHP_SAPI !== 'cli') exit;
umask(0077);
$home=dirname(__DIR__);
$app=__DIR__.'/app';
$web=$home.'/public_html/new.xzmteam.com';
if (!is_file(__DIR__.'/ready') || !is_dir($web) || !is_file($app.'/vendor/autoload.php') || is_file($web.'/index.php') || is_file($app.'/.env') || !chdir($app)) exit(2);
require 'vendor/autoload.php';
if (explode('.',Illuminate\Foundation\Application::VERSION)[0] !== '13') exit(3);
function writeNew($path,$content,$mode=0600) {
    $out=fopen($path,'xb');
    if (!$out || fwrite($out,$content)!==strlen($content)) exit(4);
    fclose($out);
    chmod($path,$mode);
}
writeNew('.env',"APP_NAME=\"XZM TEAM\"\nAPP_ENV=production\nAPP_DEBUG=false\nAPP_KEY=base64:".base64_encode(random_bytes(32))."\nAPP_URL=https://new.xzmteam.com\nAPP_TIMEZONE=Asia/Dhaka\nSESSION_DRIVER=array\nCACHE_STORE=file\nQUEUE_CONNECTION=sync\nLOG_LEVEL=error\nSESSION_SECURE_COOKIE=true\n");
writeNew('resources/views/pilot.blade.php',<<<'HTML'
<!doctype html>
<html lang="bn"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>XZM TEAM | পরীক্ষামূলক সাইট</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f2f6fa;color:#122f43;font:16px/1.65 system-ui,sans-serif}main{max-width:720px;margin:auto;padding:26px 18px}header,summary{display:flex;align-items:center;justify-content:space-between;gap:12px}b{letter-spacing:1px}mark{background:#ffda68;padding:4px 10px;border-radius:8px;font-size:13px}section{background:#103b46;color:white;border-radius:20px;margin:24px 0;padding:clamp(20px,5vw,38px)}h1{font-size:clamp(24px,5vw,34px);margin:8px 0}section p{color:#dcebea;margin:0 0 22px}a{background:#ffda68;color:#17364a;padding:11px 18px;border-radius:10px;font-weight:700;text-decoration:none;display:inline-block}details{background:white;border:1px solid #dce5eb;margin:10px 0;border-radius:12px;padding:14px 18px}summary{font-weight:650;cursor:pointer}summary:after{content:"+"}details[open] summary:after{content:"−"}details p{margin:9px 0 0;color:#405965}small{color:#bce5de}h2{font-size:19px}
</style>
<main><header><b>XZM TEAM</b><mark>পরীক্ষামূলক সাইট</mark></header>
<section><small>বাংলাদেশ সময় · {{ now('Asia/Dhaka')->format('d/m/Y') }}</small><h1>কাজের নতুন প্যানেল</h1><p>এখানে আপাতত কাজের ধাপগুলো দেখতে পারবেন। হাজিরা, হিসাব ও কর্মীর তথ্য জমা দিতে মূল সাইটে যান।</p><a href="https://xzmteam.com/">মূল সাইট খুলুন ↗</a></section>
<h2>প্রস্তাবিত কাজের ধাপ</h2>
<details><summary>কর্মীর নতুন আইডি</summary><p>অনুমতিপ্রাপ্ত স্টাফ এনআইডি, ছবি ও তথ্য যাচাই করে জমা দেবেন। জোনাল ম্যানেজার কোম্পানির এক্সেল ফাইল ডাউনলোড করবেন।</p></details>
<details><summary>হাজিরা ও ছুটি</summary><p>কর্মী হাজিরা বা ছুটির আবেদন জমা দেবেন। ম্যানেজার অনুমোদন করবেন অথবা কারণ লিখে ফেরত দেবেন।</p></details>
<details><summary>হাবের খাতা ও খরচ</summary><p>স্টাফ খরচের ধরন বেছে টাকা ও রসিদ জমা দেবেন। ম্যানেজার অনুমোদন করলে খরচ মূল খাতায় উঠবে।</p></details>
<details><summary>রুট ও রাইডার</summary><p>জোনাল ম্যানেজার রুট অনুমোদন করলে রাইডার নিজের রুট দেখতে পাবেন। কাজ শেষে তিনি হিসাব জমা দেবেন।</p></details></main></html>
HTML);
writeNew('routes/pilot.php',<<<'ROUTES'
<?php
use Illuminate\Support\Facades\Route;
Route::get('/', fn()=>response()->view('pilot')->header('Cache-Control','no-store')->header('X-Robots-Tag','noindex')->header('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"));
Route::get('/api/v1/health',fn()=>response()->json(['service'=>'xzm-team-laravel','mode'=>'preview','production_ready'=>false,'database_connected'=>false]));
ROUTES);
if (!rename('routes/web.php','routes/original-web.php') || !rename('routes/pilot.php','routes/web.php')) exit(5);
$index=str_replace("__DIR__.'/../",var_export($app.'/',true).".'",file_get_contents('public/index.php'));
if (!str_contains($index,$app) || !str_contains($index,'bootstrap/app.php')) exit(6);
writeNew('pilot-index.php',$index);
if(!file_exists($web.'/.htaccess'))writeNew($web.'/.htaccess',file_get_contents('public/.htaccess'),0644);
writeNew($web.'/index.php',$index,0644);
touch(__DIR__.'/published');
