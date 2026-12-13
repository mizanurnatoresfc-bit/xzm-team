# P0 Staging Performance Fix — Before / After রিপোর্ট

তারিখ: ১৪ ডিসেম্বর ২০২৬ · পরিবেশ: **শুধু Staging** (Supabase `mbpjvqeizwjjsvnbjerb`, Nano / Free plan)
Production database-এ কোনো পরিবর্তন করা হয়নি। কোনো Audit Log মোছা হয়নি। কোনো paid upgrade লাগেনি।

## ১. এক নজরে

| বিষয় | আগে | পরে |
|---|---|---|
| `wf_pending_counts()` (সবচেয়ে খরুচে call) | ১৯ – ২৮ ms | ৪.৪ – ৬.৪ ms (**~৪.৫ গুণ দ্রুত**) |
| `employee_mgmt_access()` | ৬.৪ – ৯.০ ms (Super Admin ১.৪) | ০.৪ – ০.৯ ms (**১০ – ১৫ গুণ দ্রুত**; Super Admin ২.৪ গুণ) |
| একটি permission check (`has_permission`) | ০.২৪ – ০.৪৭ ms | ০.০৮ – ০.১১ ms (**২.৪ – ৪.৪ গুণ দ্রুত**) |
| একটি page load-এ API request (৫ role) | ৩৮ – ৪২ | ২৪ – ২৯ (**~৩৩% কম**) |
| পেছনে থাকা (hidden) tab, ১০ মিনিটে request | ৪০ – ৯০ | **০** |
| server ৫০৩ দিলে ১০ মিনিটে request | ১৮৭ – ৩৯৩ | ৩৪ – ৬৫ (**~৮২% কম**) |
| একসঙ্গে পাঠানো request (এক tab) | সীমাহীন (~৫০টি একসঙ্গে) | সাধারণত সর্বোচ্চ **৬**টি; server ঝুলে থাকলেও ১২-র বেশি নয় |
| Realtime subscription (প্রথম পাতা) | ২ – ৪টি; hidden tab-এও চালু থাকত | ১ – ৩টি; hidden tab-এ **০** |
| Permission-এর উত্তর (১৩ account × ৪,৫৯০ check) | — | **হুবহু একই** (fingerprint মিলেছে) |

সময়গুলো Staging-এ, শান্ত (idle) অবস্থায়, একই পদ্ধতিতে আগে ও পরে মাপা (অংশ ৪)। Request সংখ্যা একটি আসল browser-এ, নকল
(mock) backend দিয়ে, `main` ও এই branch-এর build-এ একই test চালিয়ে মাপা (অংশ ৫)।

## ২. কী ঘটেছিল (কারণ)

১৩ ডিসেম্বর ১৪:১৫ – ১৪:৫০ UTC: API-র উত্তরের সময় ০.৫ – ২ সেকেন্ড থেকে ৩৭ – ৩৬০ সেকেন্ডে উঠে যায়; ওই এক ঘণ্টায় ১,৪০৫টি 5xx
(৫০৪ / ৫২২ / ৫২৪), log-এ ৩৫টি `PGRST003` (connection pool timeout) ও ৪৮টি statement timeout।
সবচেয়ে বেশি ব্যর্থ হয়েছে পাতার "frame"-এর call: `HEAD /employees`, `notifications`, `hr_requests`, `da_sessions`, `rpc/wf_pending_counts`।

`pg_stat_statements` (১ – ১৩ ডিসেম্বর: ২২ লক্ষ statement, ২৯.৬ ঘণ্টা database সময়, ৬,৯৩,৭৯৭টি API request) থেকে মূল কারণ চারটি:

1. **প্রতিটি পাতা ~৫০টি request একসঙ্গে পাঠায়**, অথচ API-র database connection মাত্র ১০টি। ৬.৯ লক্ষ request-এর প্রায় ৪ লক্ষই
   পাতার frame-এর (menu-র সংখ্যা, hub তালিকা, নামের তালিকা …) — database সময়ের ৪০%-এর বেশি।
2. **Permission check প্রতিবার পুরো তালিকা নতুন করে বানাত।** ২৮০টি RLS policy-র ১৭৮টি `private.has_permission()` ডাকে, আর সেটি
   প্রতি call-এ ব্যক্তির সব role × সব permission জোড়া লাগাত: `public.permissions` টেবিলে ২৮.৪ লক্ষ sequential scan, ৭১.৮ কোটি row পড়া।
3. **Timer থামত না:** hidden tab-এও প্রতি মিনিটে poll চলত, আর database পড়ে গেলেও একই হারে request আসতেই থাকত — তাই database
   নিজে থেকে সেরে উঠতে পারেনি।
4. **Realtime:** কেউ subscribe করে থাকলেই Realtime প্রতি সেকেন্ডে ১০ বার WAL পড়ে (৪,৪৭,৯৫০ call, ৬,৮৯২ সেকেন্ড), এবং প্রতিটি পরিবর্তন
   প্রতিটি subscription-এর RLS দিয়ে যাচাই করে; hidden tab-ও subscription ধরে রাখত।

সবচেয়ে খরুচে statement (আগে):

| Statement | Calls | মোট সময় | গড় |
|---|---:|---:|---:|
| `wf_pending_counts()` | ১৮,২২৪ | ৯,৭০০ s | ৫৩২ ms |
| employee গণনা (menu-র সংখ্যা) | ৪০,৩১৯ | ৭,৮৪৮ s | ১৯৫ ms |
| Realtime `list_changes` | ৪,৪৭,৯৫০ | ৬,৮৯২ s | ১৫ ms |
| `employee_mgmt_access()` | ২০,০৫৩ | ৫,০৩১ s | ২৫১ ms |
| zones / hubs তালিকা | ৬৮,৩৫৫ | ৫,৪৩৮ s | ~৮০ ms |
| `pulse_mine()` | ১৩,৭৬৪ | ২,৩৫৩ s | ১৭১ ms |
| `my_permissions()` | ৪৬,৪২৮ | ২,২৩১ s | ৪৮ ms |
| `record_login_attempt()` (login) | ৫,৭৯১ | ১,১৪৮ s | ১৯৮ ms |

(এই গড়গুলো চাপের সময়ের অপেক্ষাসহ; শান্ত অবস্থায় একই call অনেক দ্রুত — অংশ ৪-এ শান্ত অবস্থার তুলনা।)

## ৩. কী বদলানো হয়েছে

### ৩.১ Database — `supabase/migrations/20261214090000_p0_performance_hot_paths.sql` (Staging-এ প্রয়োগ করা)

উত্তর একই, শুধু হিসাবের পদ্ধতি বদলেছে। কোনো টেবিল, policy, grant, role বা setting বদলায়নি; কোনো row লেখা বা মোছা হয়নি।

1. **Permission check:** `has_permission`, `has_permission_anywhere`, `is_super_admin` এখন পুরো তালিকা না বানিয়ে শুধু জিজ্ঞাসিত
   permission-টি index দিয়ে দেখে (নতুন ভেতরের ফাংশন `private.grant_check`, API role-দের জন্য বন্ধ)। নিয়মের সংজ্ঞা `private.grants_of`
   আগের মতোই আছে।
2. **`employee_mgmt_access()`:** অনুমতির তালিকা ~২৫ বারের বদলে ১ বার পড়ে।
3. **`wf_pending_counts()` / `wf_date_open()`:** "এই তারিখ খোলা কি না" নিয়মটি মাসের প্রতিটি দিনের জন্য আলাদা করে না চালিয়ে একবারে হিসাব করে
   (আগে এটাই পুরো call-এর ~৮০% সময় নিত)।
4. **Login:** `record_login_attempt()` lock-এর দুটি setting শুধু ভুল password-এর সময় পড়ে; e-mail দিয়ে account খোঁজার জন্য index
   `profiles_email_text_idx` (login-এর ফাংশনগুলো e-mail-কে text হিসেবে তুলনা করে, তাই index-ও text-এর ওপর)। Lock-এর নিয়ম
   (N বার ভুল → M মিনিট বন্ধ) অপরিবর্তিত।

### ৩.২ Web app (`web/`) — অপ্রয়োজনীয় request ও Realtime subscription কমানো

| পরিবর্তন | ফাইল |
|---|---|
| এক tab থেকে একসঙ্গে সর্বোচ্চ ৬টি API request; বাকিগুলো লাইনে অপেক্ষা করে। ২০ সেকেন্ড সাড়া না পেলে একটি call তার জায়গা পরেরটিকে দেয়, কিন্তু এমন দেরি-করা call একসঙ্গে ৬টির বেশি হয় না (মোট ≤ ১২)। ৬০ সেকেন্ডেও উত্তর না এলে read (GET/HEAD) বাতিল হয়; write কখনো বাতিল বা দ্বিতীয়বার পাঠানো হয় না। লাইনে থাকা অবস্থায় বাতিল করা call আর পাঠানো হয় না। লাইনে ২০০টি অপেক্ষায় থাকলে নতুন read সঙ্গে সঙ্গে ফিরিয়ে দেওয়া হয় | `lib/netGuard.ts` |
| একই মুহূর্তে একই read দু'বার চাইলে একবারই পাঠায় | `lib/netGuard.ts` |
| Server 5xx দিলে পেছনের refresh থেমে যায়: ১৫ s → ৩০ s → … সর্বোচ্চ ৫ মিনিট; একটি সফল উত্তরে আবার চালু। মানুষের নিজের click কখনো আটকায় না | `lib/netGuard.ts`, `lib/supabase.ts` |
| Hidden tab-এ পেছনের কোনো timer আর request পাঠায় না | `AppShell`, `notices`, `workforce`, `RiderQuick`, `MyApprovals`, `DataEntryShift`, `part2Shared`, `DispatchBoard`, `Issues`, `Morning` |
| Login-এর পর permission ২ বারের বদলে ১ বার load; tab-এ ফিরলে/প্রতি ঘণ্টার token refresh-এ আর নতুন করে load হয় না (১ মিনিটের মধ্যে) | `auth/AuthProvider.tsx` |
| পাতার frame-এর স্থায়ী তথ্য (বাংলা নাম, feature switch, hub/zone তালিকা, নিজের role-এর নাম) tab-এ অল্প সময় রাখা হয় | `lib/shellCache.ts` ও ব্যবহারকারী ফাইল |
| Menu-র সংখ্যা: ৬০ s-এর বদলে ১৮০ s পরপর; `wf_pending_counts`: ৬০ s-এর বদলে ১২০ s পরপর | `AppShell`, `PersonalMenu` |
| `my_employee_id` এক পাতায় ২–৩ বারের বদলে ১ বার | `lib/myEmployee.ts` |
| Notification-এ ২টির বদলে ১টি Realtime subscription | `lib/notices.ts` |
| একই টেবিল-সেটের জন্য পুরো tab-এ ১টি Realtime channel (আগে প্রতিটি card আলাদা খুলত) | `lib/workforce.ts` |
| Tab ১ মিনিট hidden থাকলে Realtime subscription ছেড়ে দেয়, ফিরলে আবার নেয় ও একবার তাজা করে | `lib/notices.ts`, `lib/workforce.ts` |
| ঐচ্ছিক build switch `VITE_REALTIME=off` (Realtime পুরো বন্ধ, timer দিয়ে চলে) — চালু করা হয়নি | `lib/supabase.ts` |

**নিয়ম:** যে তথ্য দিনের মধ্যে বদলায় (menu-র সংখ্যা, হাজিরার alert, pulse প্রশ্ন, employee access) তা শুধু memory-তে থাকে — পুরো page
load বা "reload" সবসময় নতুন করে পড়ে। তাই release test-এর আচরণ (প্রতি page load-এ তাজা উত্তর) অপরিবর্তিত।
এই cache শুধু পর্দায় কী দেখাবে তা ঠিক করে; প্রতিটি পড়া ও লেখা আগের মতোই database-এর RLS দিয়ে যাচাই হয়।

## ৪. Database: Before / After (Staging, শান্ত অবস্থায়, পাঁচ DEMO role)

একই SQL, একই session-পদ্ধতি (DEMO account-এর JWT দিয়ে), warm-up-এর পর ৫ বারের গড়; `has_permission` ২০০ বারের গড়। একক: ms।

| কী | | Super Admin `1@` | Zonal `2@` | Hub Manager `3@` | Staff `4@` | Rider `5@` |
|---|---|---:|---:|---:|---:|---:|
| `wf_pending_counts()` | আগে | ১৯.২ | ২৮.২ | ২৪.৮ | ২২.৭ | ২২.৯ |
| | পরে | **৪.৪** | **৫.৯** | **৬.৪** | **৫.০** | **৫.০** |
| `employee_mgmt_access()` | আগে | ১.৩৬ | ৮.৬৫ | ৯.০৪ | ৬.৪১ | ৬.৭৯ |
| | পরে | **০.৫৬** | **০.৮৫** | **০.৭৯** | **০.৪২** | **০.৪৪** |
| `has_permission()` — ১টি check | আগে | ০.২৩৮ | ০.৪৬৭ | ০.৩৭২ | ০.২৪৫ | ০.২৬০ |
| | পরে | **০.০৭৭** | **০.১০৬** | **০.১১১** | **০.১০২** | **০.১০২** |
| ৪,৫৯০টি permission check (সব permission × সব zone/hub) | আগে | ৬,৪৩২ | ১,৮৭৯ | ১,৫৫৪ | ৯৪৪ | ১,০৩৪ |
| | পরে | **১,৩৮৫** | **৫৬০** | **৫৪৮** | **৫৪৫** | **৫২০** |
| Menu-র employee গণনা (RLS-সহ) | আগে | ১০৯ ⁽¹⁾ | ৩৭.৬ ⁽¹⁾ | ১৫.৩ | ১২.১ | ১২.৪ |
| | পরে | ১৫.০ ⁽²⁾ | ৮.৮ ⁽²⁾ | **৯.৩** | **৯.১** | **৯.৪** |
| `my_permissions()` (বদলানো হয়নি) | আগে | ১০.৯৫ | ০.৬৬ | ০.৫১ | ০.৩১ | ০.৩৩ |
| | পরে | ৭.২৩ | ০.৬৩ | ০.৫৭ | ০.৩৪ | ০.৩৭ |

⁽¹⁾ ৫ বারের গড়ে প্রথম call-এর বাড়তি সময় (plan তৈরি) ঢুকে আছে। ⁽²⁾ warm অবস্থায় ১০ বারের গড়। একই পদ্ধতিতে (৫ বারের গড়) পরের
মাপ ১৮১ / ৮০ ms এসেছিল — সেটিও প্রথম call-এর কারণে; অর্থাৎ এই দুই ঘরে আগে/পরে সরাসরি তুলনীয় নয়, তাই এখানে উন্নতি দাবি করা হচ্ছে না।
RLS-এর সরাসরি তুলনা উপরের দুই সারিতে (১টি check ও ৪,৫৯০টি check)।

**Login (লোকাল PostgreSQL 16, ৫,০১৩ account; পুরোনো ও নতুন ফাংশন পাশাপাশি):**

| | আগে | পরে |
|---|---:|---:|
| `login_lock_state()` | ০.৫৭৮ ms | **০.০২৪ ms** |
| `record_login_attempt()` — সফল login | ০.৩৫৪ ms | **০.১৭২ ms** |
| `record_login_attempt()` — ভুল password | ০.৩৮৬ ms | **০.১৯৫ ms** |

সততার সঙ্গে বলা দরকার: Staging-এ মাত্র ১৩টি account, তাই সেখানে login ফাংশনের নিজের কাজ আগেও ছোট ছিল। Staging-এর ১৯৮ ms গড়
(সর্বোচ্চ ১৬ সেকেন্ড) এসেছিল চাপের সময় connection ও lock-এর **অপেক্ষা** থেকে — সেটা কমে মোট চাপ কমলে (অংশ ৩.২ ও PR #403)।
Index-এর লাভ account বাড়লে (Production) বোঝা যাবে।

## ৫. Web app: API request ও Realtime — Before / After

`web/tests/netBudget.browser.mjs`: আসল Chromium, নকল backend, পাঁচ DEMO role-এর আসল permission তালিকা। একই test `main`-এর build
(আগে) ও এই branch-এর build (পরে)-এ চালানো। সংখ্যা = `/rest/v1/` request।

| ধাপ | | Super Admin | Zonal | Hub Manager | Staff | Rider |
|---|---|---:|---:|---:|---:|---:|
| Login-এর পর প্রথম পাতা | আগে | ৪৪ | ৪০ | ৩৭ | ৫৭ | ৫৭ |
| | পরে | **৩৪** | **৩০** | **২৮** | **৪৯** | **৪৯** |
| পরের প্রতিটি page load (৪টির গড়) | আগে | ৪১.৩ | ৩৯.৫ | ৩৮ | ৪২.৩ | ৪২.৩ |
| | পরে | **২৭.৫** | **২৫.৮** | **২৪.৩** | **২৮.৫** | **২৮.৮** |
| ১০ মিনিট পর্দায়, কেউ ছুঁইছে না | আগে | ১১২ | ৮২ | ৬২ | ১২২ | ১২২ |
| | পরে | **৯০** | **৬৯** | **৫৭** | **১১৭** | **১১৭** |
| ১০ মিনিট hidden tab | আগে | ৯০ | ৬০ | ৪০ | ৯০ | ৯০ |
| | পরে | **০** | **০** | **০** | **০** | **০** |
| ১০ মিনিট, server ৫০৩ দিচ্ছে | আগে | ৩৯৩ | ২৯০ | ২০৪ | ১৮৭ | ১৮৭ |
| | পরে | **৬৫** | **৪৯** | **৪১** | **৩৪** | **৩৪** |
| Realtime: টেবিল subscription (প্রথম পাতা) | আগে | ২ | ২ | ২ | ৪ | ৪ |
| | পরে | **১** | **১** | **১** | **৩** | **৩** |
| Realtime: hidden tab-এ ১০ মিনিট পর | আগে | ২ (চালু থাকে) | ২ (চালু থাকে) | ২ (চালু থাকে) | ৪ (চালু থাকে) | ৪ (চালু থাকে) |
| | পরে | **০** | **০** | **০** | **০** | **০** |

"১০ মিনিট পর্দায়" প্রায় একই আছে — ইচ্ছা করেই: পর্দায় খোলা পাতার নিজের তথ্য মিনিটে একবার তাজা হওয়া আগের মতোই রাখা হয়েছে (শুধু
menu-র সংখ্যা ৩ মিনিটে ও হাজিরার alert ২ মিনিটে একবার)। এটা আরও কমাতে হলে সিদ্ধান্ত মালিকের (অংশ ৯)।

এই test এখন CI-তে থাকে (`npm run test:netbudget`): পুরোনো অভ্যাস ফিরে এলে (hidden tab-এ timer, server পড়ে গেলেও poll) build লাল হবে।

## ৬. Login Security, RLS ও Permission অক্ষত — প্রমাণ

1. **Staging-এ আগে/পরে fingerprint:** ১৩টি account-এর (পাঁচ DEMO সহ) প্রত্যেকের জন্য সব permission × সব zone / hub / মিশ্র / অস্তিত্বহীন scope
   = **৫৯,৬৭০টি** `has_permission` উত্তর, সঙ্গে `has_permission_anywhere`, `is_super_admin`, `employee_mgmt_access()`,
   `wf_pending_counts()` — migration-এর আগে ও পরে md5 **হুবহু এক**:
   `has_permission 789081e8…`, `anywhere b26f4c85…`, `super 3eea0514…`, `employee access f9143709…`, `wf counts 1387485a…`।
2. **Staging-এর ফাংশন = repo-র ফাইল:** প্রয়োগের পর ৮টি ফাংশনের body-র md5 লোকালে ফাইল থেকে বানানো database-এর সঙ্গে মিলেছে; execute
   অধিকার (ACL), `SECURITY DEFINER`, `search_path` আগের মতোই; `private.grant_check` শুধু owner চালাতে পারে।
3. **নতুন DB test** `supabase/tests/99zzzzzzzzzzzzzzzz_p0_performance_hot_paths.sql` (২৯ assertion): নতুন ফাংশনের সব উত্তর নেয় → rollback
   ফাইল চালিয়ে পুরোনো ফাংশন ফেরায় → একই প্রশ্ন করে → অক্ষরে অক্ষরে মেলায়। মানুষগুলোর মধ্যে আছে: Super Admin; global / zone / hub role; দুই
   role; role নেই; inactive; locked; বাধ্যতামূলক password বদল; মেয়াদ শেষ / ফেরত নেওয়া role; এবং ব্যক্তিগত permission (কেড়ে নেওয়া, hub / zone /
   global / "role" scope-এ দেওয়া, একসঙ্গে দেওয়া-ও-কেড়ে নেওয়া, মেয়াদ শেষ, ফেরত নেওয়া, এখনো শুরু হয়নি)। Login-এর পুরো ধারা (ভুল password → lock →
   সঠিক password → খোলা; অচেনা e-mail) পুরোনো ও নতুনে একই।
4. **পুরো DB test suite:** ১৩৬টি ফাইল, **৪,২৭২ assertion, ০ ব্যর্থ** (নতুন migration-সহ, PostgreSQL 16)।
5. **Web test:** typecheck, build, unit test ১৮/১৮ (`test:net`), smoke ১,০৬৫ check, rider ১০, sorting ৭, permission-load ২, offline, New ID ১৩ — সব পাস।

## ৭. পাঁচটি DEMO Role দিয়ে পরীক্ষা

| স্তর | কী করা হয়েছে | ফল |
|---|---|---|
| SQL (Staging) | পাঁচ DEMO account-এর JWT দিয়ে আগে/পরে সময় ও উত্তর (অংশ ৪ ও ৬.১) | উত্তর হুবহু এক; সময় কমেছে |
| Browser (mock) | পাঁচ role-এর আসল permission তালিকা দিয়ে পাঁচ ধাপের মাপ (অংশ ৫) | budget-এর মধ্যে |
| Browser (আসল Staging) | PR-এ `Release tests` workflow পাঁচ DEMO role দিয়ে আসল login করে roles + security + hk04 + hkfinal চালায় | **পাস হয়নি:** ১৩ ডিসেম্বর ২১:৩৮ ও ২১:৫৮ UTC-র দুটি run-এ Staging নিজেই সাড়া দেয়নি (প্রথমটিতে health gate, দ্বিতীয়টিতে পাঁচ role-এর sign-in ২৫ সেকেন্ডে HTTP 503)। কোনো পাতা পরীক্ষা হয়নি — নিচে দেখুন |

পাঁচ DEMO account-এর password আমার কাছে নেই (GitHub secret `STAGING_DEMO_PASSWORD`), তাই আসল login-সহ browser পরীক্ষা শুধু CI-তেই চলে।

**আসল পাঁচ-role E2E এখনো প্রমাণ দেয়নি।** দুটি run-এর সময় database-এ কোনো query চলছিল না, তবু instance সাড়া দিচ্ছিল না:
auth সার্ভিস Postgres-এ সংযোগই করতে পারেনি (`dial tcp [::1]:5432: i/o timeout`), pg_cron-এর job চালু হতে পারেনি
("job startup timeout"), আর একটি ছোট public RPC-তে ১০ – ২০ সেকেন্ড বা timeout। একই health-gate ব্যর্থতা এই migration
Staging-এ যাওয়ার (২০:৫০ UTC) আগেই অন্য PR-এ হয়েছে (১৯:২০ ও ২০:০৩ UTC), এবং log-এ cron timeout সারা দিন ধরে আছে।
অর্থাৎ এই পরিবর্তন প্রতি request-এর খরচ ও request-এর সংখ্যা কমায়, কিন্তু instance-এর memory-র টান একা সারায় না;
mock browser-এর মাপ Staging সুস্থ হওয়ার প্রমাণ নয়। Staging সাড়া দিলে পাঁচ role-এর আসল run আবার চালাতে হবে, এবং তার আগে
production-এ কিছু নেওয়া উচিত নয়।

## ৮. যা বদলানো হয়নি

- **Production database** (`ndgnhvbpmtxrpplgsslz`): কোনো query, migration বা setting চালানো হয়নি।
- **Audit Log:** `audit_logs` ও `login_events`-এর একটি row-ও মোছা বা বদলানো হয়নি।
- কোনো RLS policy, grant, role, permission-এর তালিকা, cron job, Realtime publication বা database setting বদলায়নি।
- **PR #403-এর পাঁচটি ফাইল** (`scripts/release-tests/lib.mjs`, `run.mjs`, `security.mjs`, `web/tests/e2e/lib.mjs`, `roles.mjs`) ছোঁয়া হয়নি —
  conflict নেই।
- পুরোনো কোনো migration ফাইল সম্পাদনা করা হয়নি (নতুন একটি ফাইল যোগ হয়েছে)।

## ৯. সীমাবদ্ধতা ও বিনা খরচের পরামর্শ (মালিকের সিদ্ধান্ত)

Code দিয়ে যা সারানো যায় না: Staging-এর মেশিন ০.৫ GB memory-র। কাজের সময় তিনবার দেখা গেছে — ভারী query-র পরে ১ – ৩ মিনিট disk I/O আটকে
থাকে, এবং কিছুক্ষণ অলস থাকার পর প্রথম call ২ – ৫ সেকেন্ড নেয় (আগে ও পরে দুই ক্ষেত্রেই)। এই fix চাপ কমায়, যাতে সেই সীমায় কম পৌঁছায়; সীমাটা থেকেই যায়।

1. **Staging build-এ `VITE_REALTIME=off`** (Cloudflare Pages-এর Staging environment variable): Realtime-এর WAL পড়া (database সময়ের ~৬.৫%)
   পুরো বন্ধ হবে; পাতা timer দিয়ে ≤ ১ মিনিটে তাজা হবে। Production-এ চালু রাখাই ভালো।
2. **`authenticated` role-এর `statement_timeout` ৬০ s → ২০ s:** আটকে থাকা query তিন গুণ আগে connection ছাড়বে। (setting বদল — তাই করা হয়নি।)
3. **`audit_logs` এখন ১৩৬ MB** (পুরো database ১৯৪ MB-র ৭০%; Free plan-এর সীমা ৫০০ MB)। মোছা হয়নি। পুরোনো অংশ Storage-এ archive করা হবে কি না
   — মালিকের সিদ্ধান্ত।
4. **পর্দায় খোলা পাতার মিনিটে-একবার refresh** (অংশ ৫, "১০ মিনিট পর্দায়"): কেউ ৩ মিনিট কিছু না ছুঁলে ৫ মিনিটে একবার করা যায়; তবে দেয়ালে ঝোলানো
   board-জাতীয় পর্দা ধীর হবে — তাই না জিজ্ঞেস করে করা হয়নি।
5. `private.has_permission_within_zone` ও `my_permissions()` এখনো পুরো তালিকা বানায় (কম ডাকা হয়; পরের ধাপে একইভাবে করা যায়)।
6. এই PR merge-এর পর `pg_stat_statements` reset করলে পরের সপ্তাহের আসল ব্যবহারে আগে/পরে পরিষ্কার তুলনা পাওয়া যাবে।

## ১০. Rollback ও Production

- **Rollback (Staging):** `docs/P0_PERF_ROLLBACK.sql` — পুরোনো ৭টি ফাংশন অক্ষরে অক্ষরে ফেরায়, `private.grant_check` ও index সরায়। DB test প্রতিবার
  এই ফাইলটি চালিয়ে দেখে (rollback → আবার migration)। Web-এর জন্য PR revert-ই যথেষ্ট।
- **Production:** এই PR Production database-এ কিছু চালায় না। Web অংশ merge-এর পর স্বাভাবিক deploy-এ যাবে। Database অংশ Production-এ নিতে চাইলে
  প্রচলিত নিয়মে (`supabase-release.yml`: আগে backup, তারপর নাম ধরে এই একটি migration ফাইল) — মালিকের অনুমতিতে, আলাদা ধাপে।
