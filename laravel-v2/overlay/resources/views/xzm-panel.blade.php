@php
$t=fn($bn,$eng)=>$en?$eng:$bn;
$lang=$en?'en':'bn';
$roles=['zonal'=>$t('জোনাল ম্যানেজার','Zonal Manager'),'manager'=>$t('হাব ম্যানেজার','Hub Manager'),'staff'=>$t('স্টাফ','Staff'),'rider'=>$t('রাইডার','Rider')];
$perms=['attendance.self'=>$t('নিজের হাজিরা','Own attendance'),'expenses.approve'=>$t('খরচ অনুমোদন','Approve expenses'),'employee.submit'=>$t('নতুন আইডির তথ্য জমা','Submit employee details'),'employee.export'=>$t('কোম্পানির এক্সেল ডাউনলোড','Company Excel export')];
$labels=['zone'=>$t('জোন','Zone'),'hub'=>$t('হাব','Hub'),'person'=>$t('কর্মী','Employee'),'company'=>$t('কোম্পানি','Company'),'approve'=>$t('অনুমোদন','Approve'),'return'=>$t('ফেরত','Return'),'access'=>$t('অনুমতি','Access')];
$msg=['saved'=>$t('সংরক্ষণ হয়েছে','Saved'),'duplicate'=>$t('নাম বা আইডি আগে থেকেই আছে','Name or ID already exists'),'invalid'=>$t('লগইন তথ্য সঠিক নয়','Invalid login details'),'sent'=>$t('অ্যাকাউন্টটি সক্রিয় থাকলে ইমেইলে লিংক পাবেন। ২০ মিনিটের মধ্যে ব্যবহার করুন।','If active, check your inbox for a link valid for 20 minutes.'),'expired'=>$t('লিংকটি আর কার্যকর নেই','Link is no longer valid'),'retry'=>$t('ইমেইলের লিংকটি আবার খুলুন ও একই পাসওয়ার্ড দুবার লিখুন।','Reopen the email link and enter matching passwords.'),'changed'=>$t('পাসওয়ার্ড সেট হয়েছে। লগইন করুন।','Password set. Please sign in.')];
@endphp
<!doctype html><html lang="{{ $lang }}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>XZM TEAM · Super Admin</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f7f7;color:#16353a;font:16px/1.55 system-ui,sans-serif}header,.row,nav{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}header{background:#0c3437;color:white;padding:16px max(16px,calc((100vw - 1020px)/2))}main{max-width:1052px;margin:auto;padding:20px 16px 70px}a{color:#096454;text-decoration:none}header a{color:#bef28a}.box,details,article{padding:19px;border:1px solid #dbe5e4;background:white;border-radius:16px;margin-bottom:14px;min-width:0;overflow-wrap:anywhere}h1,h2,h3,p{margin:0 0 12px}h1{font-size:24px}h2{font-size:19px}h3{font-size:16px}small{color:#587075}button,input,select{font:inherit;border-radius:9px;border:1px solid #cbdbd8;padding:10px 12px;background:white;color:inherit;min-width:0;max-width:100%}input:not([type=checkbox]),select{width:100%}label{display:block;margin:12px 0}button,summary{cursor:pointer;font-weight:600}button{color:white;background:#087863;border:none}button.alt{color:#174740;background:#e5f2ec}button:hover{filter:brightness(.92)}.login{max-width:440px;margin:7vh auto}.login button{width:100%}.row>*{flex:auto}.row button{flex:none}.grid,.stats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:start}.stats{grid-template-columns:repeat(4,minmax(0,1fr))}article b{font-size:28px;display:block}.line{border-top:1px solid #e3ebe9;padding:12px 0}.note{background:#fff0c7;color:#654e10;padding:12px;border-radius:10px;margin:14px 0}nav{justify-content:start;gap:7px;margin:18px 0}nav a{background:#e2f0ec;border-radius:8px;padding:8px 12px}input[type=checkbox]{width:19px;height:19px;vertical-align:middle;accent-color:#087863}section{scroll-margin:14px}.company{max-width:100%;display:flex;gap:6px}summary{display:list-item}details[open] summary{margin-bottom:12px}summary::marker{color:#16836f}header b{letter-spacing:1px}.muted{font-size:14px;color:#4b6966}.mark{background:#bcf185;color:#0c3437;border-radius:7px;padding:3px 8px;margin-right:8px}
@media(max-width:680px){.grid{display:block}.stats{grid-template-columns:1fr 1fr;gap:10px}article{margin:0;padding:13px}.stats{margin:12px 0}header{font-size:14px}.box,details{padding:15px}nav{flex-wrap:nowrap;overflow:auto}nav a{white-space:nowrap}button{padding:10px}.company{width:100%}}
</style></head><body><header><b><span class="mark">X</span>XZM TEAM</b><a href="/admin?lang={{ $en?'bn':'en' }}">{{ $en?'বাংলা':'English' }}</a>
@if($admin)
<form action="/admin/logout" method="post">@csrf<input type="hidden" name="lang" value="{{ $lang }}"><button>{{ $t('লগআউট','Log out') }}</button></form>
@endif
</header><main>
@if(session('notice'))<div class="note" role="status">{{ $msg[session('notice')]??'' }}</div>@endif
@if(isset($errors) && $errors->any())<div class="note" role="alert">{{ $t('তথ্য যাচাই করে আবার চেষ্টা করুন।','Please check your details and try again.') }} {{ $errors->first() }}</div>@endif
@if(!$admin)
<div class="login">
<section id="entry" class="box"><small>SUPER ADMIN</small><h1>{{ $t('অ্যাডমিন লগইন','Admin login') }}</h1>
<form action="/admin/login" method="post">@csrf<input type="hidden" name="lang" value="{{ $lang }}">
<label>{{ $t('মোবাইল নম্বর অথবা কর্মী আইডি','Mobile number or Employee ID') }}<input name="identity" autocomplete="username" required maxlength="30"></label>
<label>{{ $t('পাসওয়ার্ড','Password') }}<input name="password" type="password" required autocomplete="current-password" maxlength="100"></label>
<button>{{ $t('প্রবেশ করুন','Sign in') }}</button></form></section>
<details id="request"><summary>{{ $t('প্রথমবার পাসওয়ার্ড সেট করুন বা পাসওয়ার্ড বদলান','Set or reset your password') }}</summary>
<form action="/admin/reset" method="post">@csrf<input type="hidden" name="lang" value="{{ $lang }}"><label>{{ $t('নিবন্ধিত ইমেইল','Registered email') }}<input type="email" required name="email" autocomplete="email"></label><button>{{ $t('ইমেইলে লিংক নিন','Get email link') }}</button></form></details>
<section id="choose" class="box" hidden><h1>{{ $t('নতুন পাসওয়ার্ড','New password') }}</h1>
<form action="/admin/password" method="post">@csrf<input type="hidden" name="lang" value="{{ $lang }}"><input type="hidden" name="reset_key" id="rk">
<label>{{ $t('পাসওয়ার্ড (কমপক্ষে ১২ অক্ষর)','Password (12 or more characters)') }}<input required type="password" name="password" minlength="12" maxlength="72" autocomplete="new-password"></label>
<label>{{ $t('আবার পাসওয়ার্ড লিখুন','Repeat password') }}<input required type="password" name="password_confirmation" minlength="12" maxlength="72" autocomplete="new-password"></label><button>{{ $t('সংরক্ষণ করুন','Save password') }}</button></form></section>
<a href="/">← {{ $t('প্রথম পৃষ্ঠা','Home') }}</a></div>
<script>
const token=new URLSearchParams(location.hash.slice(1)).get('reset');
if(token&&/^[a-zA-Z0-9]{64}$/.test(token)){document.getElementById('rk').value=token;document.getElementById('choose').hidden=false;document.getElementById('entry').hidden=true;document.getElementById('request').hidden=true;history.replaceState(null,'',location.pathname+location.search)}
</script>
@else
@php
$common=fn($op)=>new Illuminate\Support\HtmlString(csrf_field().'<input type="hidden" name="op" value="'.e($op).'"><input type="hidden" name="lang" value="'.$lang.'"><input type="hidden" name="company_id" value="'.$cid.'">');
$states=['active'=>$t('সক্রিয়','Active'),'pending'=>$t('অপেক্ষমাণ','Pending'),'returned'=>$t('ফেরত','Returned')];
@endphp
<div class="row"><div><small>Super Admin · {{ $admin->employee_id }}</small><h1>{{ $t('ড্যাশবোর্ড','Dashboard') }}</h1></div>
<form class="company" method="post" action="/admin/action">{{ $common('switch') }}
<select name="to" aria-label="Company">@foreach($companies as $co)<option value="{{ $co->id }}" @selected($co->id==$cid)>{{ $co->name }}</option>@endforeach</select>
<button class="alt">{{ $t('বদলান','Switch') }}</button></form></div>
<nav>
@foreach(['approvals'=>$t('অনুমোদন','Approvals'),'people'=>$t('কর্মী','People'),'org'=>$t('জোন ও হাব','Zones & hubs'),'access'=>$t('অনুমতি','Access'),'activity'=>$t('কার্যক্রম','Activity')] as $key=>$label)
<a href="#{{ $key }}">{{ $label }}</a>
@endforeach
</nav>
<div class="stats">
@foreach([[$t('সক্রিয় কর্মী','Active people'),$counts['active']??0],[$labels['zone'],$zones->count()],[$labels['hub'],$hubs->count()],[$states['pending'],$counts['pending']??0]] as [$label,$count])
<article>{{ $label }}<b>{{ $count }}</b></article>
@endforeach
</div>
<div class="grid"><section id="org"><h2>{{ $t('নতুন তথ্য যোগ করুন','Quick actions') }}</h2>
@foreach(['company','zone','hub','person'] as $op)
<details><summary>＋ {{ $labels[$op] }}</summary>
@if($op==='hub' && !$zones->count())
{{ $t('আগে জোন তৈরি করুন।','Create a zone first.') }}
@elseif($op==='person' && !$hubs->count())
{{ $t('আগে হাব তৈরি করুন।','Create a hub first.') }}
@else
<form method="post" action="/admin/action">{{ $common($op) }}
<label>{{ $t('নাম','Name') }}<input name="name" required maxlength="90"></label>
@if($op==='hub')<label>{{ $labels['zone'] }}<select name="zone_id">@foreach($zones as $zone)<option value="{{ $zone->id }}">{{ $zone->name }}</option>@endforeach</select></label>@endif
@if($op==='person')
<label>Employee ID<input name="employee_id" required maxlength="30" pattern="[A-Za-z0-9_\-]+"></label>
<label>{{ $labels['hub'] }}<select name="hub_id">@foreach($hubs as $hub)<option value="{{ $hub->id }}">{{ $zones[$hub->zone_id]->name }} · {{ $hub->name }}</option>@endforeach</select></label>
<label>{{ $t('পদ','Role') }}<select name="role">@foreach($roles as $key=>$r)<option value="{{ $key }}" @selected($key==='staff')>{{ $r }}</option>@endforeach</select></label>
@endif
<button>{{ $op==='person'?$t('অনুমোদনে পাঠান','Send for approval'):$t('যোগ করুন','Add') }}</button></form>
@endif
</details>
@endforeach
<div class="box"><h2>{{ $t('জোন ও হাব','Zones & hubs') }}</h2>
@forelse($zones as $zone)<div class="line"><b>{{ $zone->name }}</b><br>{{ $hubs->where('zone_id',$zone->id)->pluck('name')->implode(', ')?:$t('হাব নেই','No hubs') }}</div>@empty {{ $t('এখনো জোন নেই','No zones yet') }} @endforelse</div>
</section>
<section id="approvals" class="box"><h2>{{ $t('অনুমোদনের অপেক্ষায়','Awaiting approval') }}</h2>
@forelse($pending as $person)
<div class="line"><b>{{ $person->name }} · {{ $person->employee_id }}</b><p class="muted">{{ $roles[$person->role] }} · {{ $hubs[$person->hub_id]->name }}</p>
<form method="post" action="/admin/action">{{ $common('approve') }}<input name="person_id" type="hidden" value="{{ $person->id }}"><button>{{ $labels['approve'] }}</button></form>
<form class="company" style="margin-top:8px" method="post" action="/admin/action">{{ $common('return') }}<input type="hidden" name="person_id" value="{{ $person->id }}"><input name="reason" maxlength="220" placeholder="{{ $t('ফেরতের কারণ','Return reason') }}" required><button class="alt">{{ $labels['return'] }}</button></form></div>
@empty {{ $t('কোনো আবেদন বাকি নেই।','No pending requests.') }}
@endforelse
</section></div>
<section class="box" id="people"><h2>{{ $t('কর্মী তালিকা','Employee directory') }}</h2>
<form class="company" action="/admin#people"><input type="hidden" name="lang" value="{{ $lang }}"><input name="q" maxlength="60" value="{{ $q }}" placeholder="{{ $t('নাম অথবা আইডি','Name or ID') }}"><button>{{ $t('খুঁজুন','Search') }}</button></form>
@forelse($people as $u)
<div class="line"><b>{{ $u->name }} · {{ $u->employee_id }}</b> · {{ $states[$u->status] }}<div class="muted">{{ $roles[$u->role] }} · {{ $hubs[$u->hub_id]->name }} {{ $u->reason }}</div></div>
@empty <p class="muted">{{ $t('কোনো কর্মী পাওয়া যায়নি।','No results.') }}</p> @endforelse
@if($people->previousPageUrl())<a href="?{{ parse_url($people->previousPageUrl(),PHP_URL_QUERY) }}#people">← {{ $t('আগের','Previous') }}</a>@endif
@if($people->nextPageUrl())<a href="?{{ parse_url($people->nextPageUrl(),PHP_URL_QUERY) }}#people">{{ $t('পরের','Next') }} →</a>@endif
</section>
<section id="access"><h2>{{ $t('পদ অনুযায়ী অনুমতি','Role permissions') }}</h2>
@foreach($roles as $key=>$label)
<details><summary>{{ $label }}</summary>
<form method="post" action="/admin/action">{{ $common('access') }}<input type="hidden" name="role" value="{{ $key }}">
@foreach($perms as $perm=>$caption)
<label><input type="checkbox" name="permissions[]" value="{{ $perm }}" @checked(($grants[$key]??collect())->contains('permission',$perm)) @disabled($perm==='employee.export' && $key!=='zonal')> {{ $caption }}</label>
@endforeach
<button>{{ $t('সংরক্ষণ','Save') }}</button></form></details>
@endforeach
</section>
<section class="box" id="activity"><h2>{{ $t('সাম্প্রতিক কার্যক্রম','Latest activity') }}</h2>
@forelse($activity as $l)<div class="line">{{ $labels[$l->event] }} · {{ $l->target }} <small>{{ Illuminate\Support\Carbon::parse($l->created_at)->timezone('Asia/Dhaka')->format('d/m/Y H:i') }}</small></div>@empty {{ $t('এখনো পরিবর্তন নেই।','No changes yet.') }} @endforelse
</section>
@endif
</main></html>
