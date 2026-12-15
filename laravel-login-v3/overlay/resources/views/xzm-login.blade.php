<!doctype html>
<html lang="bn">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>XZM TEAM | Login</title>
<link rel="stylesheet" href="{{ asset('xzm/login.css') }}">
</head>
<body>
<main>
<header>
<strong>XZM <em>TEAM</em></strong>
<nav><button type="button" lang="bn" aria-pressed="true">বাংলা</button><button type="button" lang="en" aria-pressed="false">EN</button></nav>
</header>
<img src="{{ asset('xzm/hub.webp') }}" alt="">
<section>
<h1 data-en="Welcome">স্বাগতম</h1>
<p data-en="Sign in to your account">আপনার অ্যাকাউন্টে লগইন করুন</p>
<form method="post" action="{{ route('login') }}">
@csrf
<label for="login" data-en="Company ID or mobile number">কোম্পানি আইডি বা মোবাইল নম্বর</label>
<div class="field">
<svg viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="15" rx="3"/><circle cx="8" cy="11" r="2"/><path d="M5 17q3-5 6 0M14 11h5m-5 4h4"/></svg>
<input id="login" name="login" maxlength="64" autocomplete="username" autocapitalize="none" spellcheck="false" value="{{ old('login') }}" required>
</div>
<label for="password" data-en="Password">পাসওয়ার্ড</label>
<div class="field">
<svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="12" rx="3"/><path d="M7 10V7a5 5 0 0110 0v3M12 15v2"/></svg>
<input id="password" name="password" type="password" maxlength="1024" autocomplete="current-password" required>
<button type="button" id="eye" aria-label="পাসওয়ার্ড দেখুন" aria-pressed="false">
<svg viewBox="0 0 24 24"><path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/><path id="slash" d="M3 3L21 21"/></svg>
</button>
</div>
@if($errors->any())
@if($errors->first('login') === 'limited')
<p role="alert" data-en="Try again in one minute.">এক মিনিট পর আবার চেষ্টা করুন।</p>
@else
<p role="alert" data-en="Could not sign in. Check your details or contact your manager.">লগইন হয়নি। তথ্য যাচাই করুন অথবা ম্যানেজারের সঙ্গে যোগাযোগ করুন।</p>
@endif
@endif
<button type="button" class="link" id="forgot" data-en="Forgot password?">পাসওয়ার্ড ভুলে গেছেন?</button>
<button class="submit"><span data-en="Sign in">লগইন করুন</span> →</button>
</form>
<button type="button" id="help" data-en="Get help">সহায়তা নিন</button>
</section>
</main>
<dialog aria-labelledby="subject">
<h2 id="subject"></h2>
<p id="message"></p>
<form method="dialog"><button class="submit" data-en="Close">বন্ধ করুন</button></form>
</dialog>
<script src="{{ asset('xzm/login.js') }}"></script>
</body></html>
