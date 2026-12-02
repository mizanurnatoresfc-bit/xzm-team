# REF-01a Part 2 + PR #328/#333 Database CI + Staging connectivity — 2026-12-03 (Asia/Dhaka)

Production: **কিছুই বদলানো হয়নি।** Staging: **কিছুই লেখা হয়নি** (শুধু read-only query ও log)।

## 1. Isolated DB (Supabase paid branch-এর বিকল্প)

Supabase branching Pro plan চায় (PaymentRequiredException)। বিকল্প হিসেবে রিপোজিটরিতে **আগে থেকেই থাকা** isolated stack ব্যবহার করা হয়েছে —
`.github/workflows/tests.yml` → GitHub Actions-এ throwaway `postgres:16` service + `scripts/test-db.sh`
(`supabase/tests/local_supabase_shim.sql` দিয়ে `auth.users`, `auth.uid()`, `anon/authenticated/service_role` তৈরি করে, তারপর সব migration ক্রমে, তারপর সব SQL test)।
কোনো secret লাগে না, live/staging project ছোঁয় না। একই stack এই সেশনের container-এ Postgres 16 দিয়ে হুবহু চালানো হয়েছে।

## 2. ফলাফল

| PR | Migration | SQL test | মন্তব্য |
|---|---|---|---|
| #333 (head `7a449bd`) | apply হয় | **ব্যর্থ — ২টি file** (৩,৯৮৫ পাস) | নিচে ৩টি ত্রুটি |
| #328 (head `7f69ea4`) | apply হয় | **ব্যর্থ — ১টি file** (`99zzzzzzzzzzzz_rider_own_lines.sql`; ৩,৯৮৭ পাস) | test-এর fixture ত্রুটি, নিচে fix |
| এই PR (#333 + fix + Part 2) | apply হয়, দুবার চালালেও ত্রুটি নেই | **পাস — ৪,০৬৬ assertion, ০ failing file** (invite ৪২, claim ৩৭) | race test: ১২ connection → ১টি lock, ১টি লগইন |

PR #328-এ GitHub-এ `Tests` workflow **একবারও চলেনি** (কোনো run নেই), তাই ফলাফল শুধু এই স্থানীয় একই-stack run থেকে।

### PR #333 — পাওয়া ত্রুটি
1. **`employees.contact_phone` কলামটি নেই** (আসল কলাম `mobile`)। plpgsql runtime-এ ধরে, তাই migration apply হয়ে যায় কিন্তু `hr_account_invite_create` প্রতিবার `42703` দিয়ে ব্যর্থ হত।
2. RLS policy-তে `auth.uid()` সরাসরি — `99n_performance_cleanup.sql` ব্যর্থ ("every row-level policy works out auth.uid() once per query")।
3. Test fixture: `hub_mgr`-এর কোনো কর্মী-সারি নেই → `tests.ids`-এ `null` → test শুরুতেই ব্যর্থ।

### PR #333 — নিরাপত্তা ফাঁক (test-এ ধরা পড়েনি, review-এ পাওয়া)
4. **Account hijack:** referrer/hub manager invite-এর phone নিজে বেছে নিতে পারত। পরে OTP সেই phone-এই যেত — অর্থাৎ referrer নিজের phone দিয়ে অন্যের অ্যাকাউন্ট দখল করতে পারত। এখন phone = কর্মীর রেকর্ডের mobile হতেই হবে; রেকর্ডে mobile না থাকলে শুধু HR editor দিতে পারেন।
5. Prepare-ই কর্মীর `mobile` বদলে দিত (যাচাইয়ের আগেই)। এখন prepare কর্মী-সারি ছোঁয় না; যাচাই করা phone শুধু claim-এ বসে।
6. Token plaintext-এ রাখা ছিল, আর `hr.employee.view`-ধারী (zonal) RLS দিয়ে পড়তে পারত। এখন শুধু SHA-256 hash; column grant দিয়ে hash-ও পড়া যায় না।
7. অনুমতি-পরীক্ষা guard-এর পরে ছিল → যেকোনো grant-ধারী ID দিয়ে জানতে পারত কে আছে/কার লগইন আছে/phone কার। এখন অনুমতি আগে; অজানা ID ও অনুমতিহীন ID একই উত্তর পায়।
8. Guard #3 শুধু কর্মী-যুক্ত profile দেখত; এখন যেকোনো profile-এর phone (`+880`, `880`, স্পেস সহ এক রূপে)।
9. Rollback মন্তব্যে `hr_account_invite_revoke(text)` (ভুল signature) — ঠিক করা হয়েছে।

### PR #328 — fix (ওই PR-এর branch-এ push করা হয়নি)
`da_start_session`-এর পরে ম্যানেজারের নিজের খাতা খোলে তাঁর প্রথম লাইনে (যেমন `99zzzzzzzzzzz_rider_quick_submit.sql`)। Test-এ এই লাইন যোগ করলে পাস করে:
```sql
select public.da_save_rider_line((select v::uuid from t where k = 's'), '812', 1, 0, 100, 100, 0);
```
এরপর test একটি **আসল ত্রুটি** ধরে: "অফিসে জমা" টিক তুলে দিলে নোট মোছে না (একা থাকলে নোট trim হয়ে জমা থাকে, কিন্তু মোছা হয় সামনের space-সহ tag)। `da_rider_edit`-এ:
```sql
  v_rem := replace(replace(coalesce(l.remarks, ''), v_tag, ''), trim(v_tag), '');
```
দুটি fix-এর পর: **১৭/১৭ পাস**। (staging-এ #328-এর migration আগেই আছে — সেখানেও ঠিক করা function লাগবে, Owner অনুমোদনে।)

## 3. REF-01a Part 2 — CLAIM (এই PR)

| স্তর | ফাইল |
|---|---|
| DB | `supabase/migrations/20261203000200_ref_01a_part2_account_claim.sql` |
| Edge function | `supabase/functions/account-claim/index.ts` (verify_jwt = false; নাম-পরিচয়হীন referee) |
| Test | `supabase/tests/99zzzzzzzzzzz2_ref_01a_claim.sql`, `scripts/test-ref01a-race.sh` (CI step যোগ) |

প্রবাহ: `start {token, phone}` → ৬-অঙ্কের কোড SMS-এ (DB-তে শুধু hash) → `finish {token, phone, code, dob, password}` → কোড + জন্মতারিখ (রেকর্ডে থাকলে) মিললে ৫ মিনিটের claim lock → `auth.admin.createUser` (**শুধু নতুন user**, referee-র নিজের password) → `claim_complete` row lock-এর নিচে সব আবার যাচাই করে কর্মী↔লগইন যুক্ত করে, পদের rider/staff role (hub-login নিয়ম) দেয়, invite claimed।

| প্রয়োজন | কীভাবে নিশ্চিত | Test |
|---|---|---|
| Token expiry | ৭ দিন; মেয়াদোত্তীর্ণ token-এ start ব্যর্থ, status `expired` | claim test |
| Single-use | claimed হলে start/complete দুটোই ব্যর্থ; trigger claimed invite আবার খুলতে দেয় না; কর্মীর লগইন হয়ে গেলে নতুন invite নয় | claim test |
| Phone ownership | invite phone = রেকর্ডের mobile; কোড শুধু সেই phone-এ; ভুল phone/কোড/জন্মতারিখ ব্যর্থ; ৫ ভুলে invite বাতিল; কোড ১০ মিনিট, মিনিটে ১টি, invite-প্রতি ৫টি; সঠিক কোড একবারই | invite + claim test |
| Zone permission | HR edit (zone/hub scoped), নিজের হাবের `system.user_hub.create`, বা referrer; অন্য হাবের ম্যানেজার, zonal (view-only), সাধারণ rider ব্যর্থ; status অন্য zone-এর জন্য খালি | invite test |
| Concurrent claim | `for update` + claim lock; ১২টি আলাদা connection একসাথে → ঠিক ১টি lock, ঠিক ১টি complete | race test |
| Account hijack | পুরোনো auth user কখনো update হয় না (createUser ব্যর্থ = শেষ); complete শুধু নতুন, অব্যবহৃত, ঠিক e-mail-এর, role-হীন user নেয়; মাঝপথে কর্মী অন্য লগইন পেলে claim ব্যর্থ; claim RPC শুধু service_role; কোনো password-reset পথ নেই | claim test |

**বাকি (Owner সিদ্ধান্ত):** SMS gateway — `SMS_WEBHOOK_URL` (+ `SMS_WEBHOOK_TOKEN`) secret না থাকলে `start` 503 `sms_not_configured` দেয়, কোনো কোড তৈরি হয় না (fail closed)। Frontend (claim পাতা ও invite বোতাম) পরের PR। কিছুই staging/production-এ apply বা deploy করা হয়নি।

## 4. "রুট প্যানেলের Staging Connectivity" — মূল কারণ

PR #332-এর রিপোর্টে লেখা ছিল "staging.xzmteam.com CI runner থেকে পৌঁছানো যায় না"। প্রমাণ অন্য কথা বলে:

* PR #333-এর run `46965064464`: `staging health try 1: 200 2.18 s`; roles **65/65**, security **43/43**, hkfinal **43/43** পাস — staging পৌঁছানো যায়।
* আসল সংযোগ-বিভ্রাট ছিল শুধু 2026-12-02 ~12:35–13:50 UTC (run `46882308879`, `46895791348`: `000` timeout) — ক্ষণস্থায়ী, তারপর থেকে health 200।
* এখনকার ব্যর্থতা শুধু HK-04-এর ৩টি অনুমোদন ধাপ, এবং তা **staging drift**: staging-এ চারটি **unmerged PR-এর migration** apply করা আছে —

| Staging migration | PR | অবস্থা |
|---|---|---|
| `20261202120000_module_release_scc_final` | #323 | open |
| `hk04_kind_split_*` (৬টি) | #326 | open |
| `rider_own_lines_edit_withdraw` | #328 | open (PR body বলে "not applied" — সঠিক নয়) |
| `hk_expense_register` | #330 | open |
| `restore_scc_hk04_staging_guards` | — | শুধু staging |

  #326 প্রতিটি HK-04 এন্ট্রিকে pickup + return "যমজ" সারিতে ভাগ করেছে (`hk4_entry_log`: "PR-UI-01 split", 13:42 UTC)। main-এর UI প্রতি ব্যক্তির একটি সারি অনুমোদন করে; অন্যটি `submitted` থেকে যায়, তাই "অনুমোদন" বোতাম থাকে → `hk4_decide` HTTP 400 (edge log 20:41:33, 20:42:59 UTC) → test ব্যর্থ। #330 (18:24) ও #333 (20:35) দুটোতেই হুবহু একই ৩টি ব্যর্থতা — PR-এর কোডের সাথে সম্পর্ক নেই।

**সমাধান (Owner বেছে নেবেন — staging-এ লেখা হয়নি):**
* (A) #326 merge করা (এর frontend অংশসহ) — তখন main UI ও staging এক হবে। সুপারিশকৃত।
* (B) staging-এ #326-এর split ফেরত নেওয়া (rollback) — staging data বদলায়, Owner অনুমোদন লাগবে।
* নীতি: unmerged PR-এর migration staging-এ নয়, অথবা apply করলে PR body ও `MIGRATIONS_LIVE_MAP.md`-এ লেখা। এক staging-এ একাধিক unmerged schema থাকলে সব PR-এর release test ভুল লাল/সবুজ দেখায়।

## 5. Playwright (PR #333)
Run `46965064464` — Web E2E: roles 65/0, security 43/0, hk04 39/3 (উপরের drift), hkfinal 43/0। Android: plan অনুযায়ী skipped। #333 backend-only এবং কোথাও apply হয়নি, তাই এই Web E2E #333-এর কোড পরীক্ষা করে না — #333-এর প্রমাণ উপরের isolated DB test।
