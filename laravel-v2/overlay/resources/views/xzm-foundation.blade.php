<!doctype html>
<html lang="bn">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>XZM TEAM 2.0</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f5f7fa;color:#172437;font:16px/1.6 system-ui,sans-serif}header{background:#172437;color:white;padding:20px 5vw}h1{margin:0;font-size:1.6rem}main{max-width:1050px;margin:auto;padding:24px 16px}p{margin:.4rem 0}.notice{border-left:4px solid #d6a000;background:#fff8d9;padding:14px;border-radius:6px;margin-bottom:24px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(225px,1fr));gap:12px}.module{background:white;border:1px solid #dce2e8;border-radius:12px;padding:18px}.module h3{margin:0;font-size:1.1rem}.module small{display:block;color:#526478}.status{display:inline-block;margin-top:12px;padding:3px 8px;background:#eef1f4;border-radius:5px;font-size:.8rem}footer{margin-top:24px;color:#526478;font-size:.9rem}
</style>
</head>
<body>
<header><h1>XZM TEAM 2.0</h1><p>Laravel Edition · DEMO Hub · {{ $businessDate }}</p></header>
<main>
<div class="notice" role="status"><strong>শুধু ফাউন্ডেশন ডেমো</strong><p>লাইভ তথ্য, লগইন বা কার্যকর অনুমোদন নেই। কোনো মডিউল এখনো চালু হয়নি।</p></div>
<h2>অপারেশন বিভাগ</h2>
<section class="grid" aria-label="মডিউলের তালিকা">
@foreach ($modules as $name => $description)
<article class="module"><h3>{{ $name }}</h3><small>{{ $description }}</small><span class="status">বাস্তবায়ন বাকি</span></article>
@endforeach
</section>
<footer>ব্যবসায়িক সময়: Asia/Dhaka · বিদ্যমান Production থেকে বিচ্ছিন্ন</footer>
</main>
</body>
</html>
