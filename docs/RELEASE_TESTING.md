# Automated Web & Android Release Testing (স্টেজিং)

শুধু **Staging Supabase** (`mbpjvqeizwjjsvnbjerb`)। কোনো Production deploy, কোনো merge, নতুন DEMO user, নতুন Production data
বা Database migration — কিছুই এই সিস্টেম করে না। Production-এর ঠিকানা পেলে প্রতিটি অংশ শুরুতেই থেমে যায়।

## ১. মালিকের জন্য — মোবাইল থেকে এক ক্লিকে টেস্ট

### একবারের সেটআপ (৫ মিনিট)

1. GitHub → repository → **Settings → Secrets and variables → Actions → New repository secret**
   নাম `STAGING_DEMO_PASSWORD`, মান = Staging-এর পাঁচটি DEMO অ্যাকাউন্টের (1@ … 5@xzm.com) বর্তমান পাসওয়ার্ড।
   পাসওয়ার্ড কোডে বা লগে কোথাও লেখা থাকে না; GitHub লগে `***` দেখায়।
2. (প্রস্তাবিত) **Settings → Branches → main → Require status checks** → **`Release Gate`** বেছে নিন।
   তাহলে কোনো টেস্ট ফেল করলে PR merge-এর বোতাম বন্ধ থাকবে।

### যেকোনো সময় পূর্ণ টেস্ট চালানো (এক ক্লিক)

ফোনের ব্রাউজারে এই লিংক খুলুন (GitHub-এ লগইন থাকা অবস্থায়):

**<https://github.com/mizanurnatoresfc-bit/xzm-team/actions/workflows/release-tests.yml>**

→ **Run workflow** → (branch বেছে নিন) → সবুজ **Run workflow**। ঘরগুলো যেমন আছে রাখলে = সব module + Android emulator।
GitHub মোবাইল অ্যাপে: repository → **Actions** → **Release tests** → **Run workflow**।
(ব্রাউজারে বোতাম না দেখালে মেনু থেকে **Desktop site** চালু করুন।)

| ঘর | কী লিখবেন |
|---|---|
| `modules` | `all` (সব) — অথবা কমা দিয়ে: `roles`, `security`, `hk04`, `hkfinal`, `android` |
| `android` | `auto` (all হলে চালাবে) · `yes` · `no` |
| `roles` | View/Permission matrix-এর রোল: `staff,hub_mgr,zonal,super_admin,rider` (পাঁচটি DEMO রোল, PR #304) |

### একটি PR-কে Module Release Candidate বানানো (এক ট্যাপ)

PR খুলুন → **Labels** → **`release-candidate`**। সাথে সাথে সব module + Android emulator টেস্ট চলে।
(অথবা branch-এর নাম `rc/…` দিয়ে শুরু করলে একই হয়।)

### ফল দেখা

Actions → রানটি খুলুন → উপরে **Summary**-তে ✅/❌ টেবিল। নিচে **Artifacts**:

- `release-test-report` — ওয়েব: প্রতিটি module-এর লগ, JSON রিপোর্ট, ফেল হওয়া পাতার ফোন-সাইজ স্ক্রিনশট, HK-04 ধাপের স্ক্রিনশট
- `android-e2e-evidence` — Android: প্রতিটি ধাপের মোবাইল স্ক্রিনশট, স্ক্রিন রেকর্ডিং (mp4), logcat, Maestro JUnit রিপোর্ট
- `XZM-STAGING-apk` — যে APK টেস্ট হয়েছে (ফোনে নিজে ইনস্টল করেও দেখা যায়)

**Release Gate** লাল (❌) = রিলিজ বন্ধ। কারণ Summary-তে লেখা থাকে।

## ২. কী টেস্ট হয় — আগের কাজ পুনর্ব্যবহার করে

| Module | কী যাচাই করে | কোথায় | উৎস |
|---|---|---|---|
| `roles` | **View + Permission** — পাঁচ DEMO রোলের আসল লগইন পাতা দিয়ে সাইন ইন, কোন পাতা খোলে/বন্ধ, অন্য হাবের নাম দেখায় কি না, Save বোতাম কার জন্য | Playwright | `web/tests/e2e/` — **PR #304** (বিদ্যমান DEMO Role Test Patch), এখানে শুধু সাইন-ইন origin ঠিক করা ও ফেলের স্ক্রিনশট যোগ |
| `security` | **Cross Hub + Cross Zone** — staff/rider/hub manager/zonal-এর অন্য হাব বা অন্য জোনে পড়া-লেখা-duty-reopen-switch, সব আসল API ও RLS দিয়ে | Node (API) | `scripts/release-tests/security.mjs` — `scripts/role-demo/hk_a02_staging_crosshub.sql`-এর একই চেক, কিন্তু DB পাসওয়ার্ড ছাড়া CI-তে চলে |
| `hk04` | **Input → Submit → Approve → Correction (ফেরত + আবার জমা) → Permission** (নিজের এন্ট্রি নিজে অনুমোদন নিষেধ, global switch), ডেস্কটপ ও ফোন | Playwright | `scripts/role-demo/hka02_staging_web.mjs` — TASK-09, অপরিবর্তিত |
| `hkfinal` | **পেন্ডিং ও রিটার্ন খাতা (HK-FINAL-01/02)** — স্টাফের নিজের কার্ড (৩২০/৩৬০/৩৯০ px), ম্যানেজারের যাচাই তালিকা ও দায়িত্ব-ভিত্তিক মাসিক রিপোর্ট, ইতিহাস, অসম্পূর্ণ দিন লক নিষেধ, রাইডার/জোনাল/সুপার অ্যাডমিন সীমা, ডেলিভারি-ক্যাশ ও হাব খরচের আর্কাইভ। **শুধু পড়ে, কিছু লেখে না** | Playwright | `scripts/role-demo/hk_final02_staging_web.mjs` |
| `routepdf` | **পার্সেল PDF (Route Release 01)** — DEMO Hub, বাংলাদেশ সময়: প্রথমে জোনাল (ডেস্কটপ ও ফোন), তারপর হাব ম্যানেজার (ফোন)। Anonymised ৪৫-পার্সেল delivery list: ঘোষিত/পড়া/নতুন/পুরোনো/অমিল সংখ্যা, বাংলা ও ইংরেজি ঠিকানা, review queue, এলাকা সংশোধন ও শেখা নাম, রিফ্রেশের পর থাকা, অন্য নামে একই PDF = ডুপ্লিকেট, অন্য জোনের হাব না দেখা। **ডেটাবেসে কিছু লেখে না** (ইতিহাস টেস্ট ব্রাউজারেই থাকে) | Playwright | `scripts/role-demo/route_pdf_staging_web.mjs` |
| `android` | Staging APK emulator-এ install → পাঁচ রোল লগইন → খাতা লেখা মেনু → পিকআপ খাতায় রাইডারের Input+Submit → ম্যানেজারের Approve → হাজিরা খাতার Save বার → Android Back বোতাম → অন্য হাব/জোনের নাম না দেখানো | Maestro + GitHub Actions emulator (API 34) | `web/tests/maestro/`; APK বানায় বিদ্যমান `android-staging-apk.yml` (শুধু `workflow_call` যোগ) |

## ৩. কখন কী চলে (খরচ কম রাখতে)

| ঘটনা | Web module | Android emulator |
|---|---|---|
| ছোট PR — শুধু docs | কিছু না (Plan + Gate, ~২০ সেকেন্ড) | না |
| PR — `web/` বা `supabase/` বদল | `roles`, `security` | না |
| PR — হাব খাতা / রেজিস্টার / নেভিগেশন / অনুমতি / migration / function বদল | + `hk04`, `hkfinal` | না |
| PR-এ label `release-candidate` বা branch `rc/…` | সব | **হ্যাঁ** (না চললে Gate বন্ধ) |
| হাতে Run workflow | যা বেছে নেবেন | `auto`/`yes`/`no` |
| **খসড়া (Draft) PR** — যেকোনো বদল | **কিছু না** (Plan চলে, Gate **বন্ধ**: "draft") | না |

Staging একটাই, তাই ওয়েব ও Android টেস্ট একসাথে একটির বেশি চলে না (পরেরটি অপেক্ষা করে)।

**খসড়া PR staging ছোঁয় না।** PR-টি **Ready for review** করলে পুরো রান নিজে থেকে শুরু হয়। খসড়ায় Gate সবসময় বন্ধ থাকে,
যাতে টেস্ট না চলা কোনো commit-এ সবুজ Gate না থাকে। কারণ: staging ফ্রি প্ল্যানের ছোট সার্ভার — একটি পূর্ণ রানের পর প্রায়
দুই ঘণ্টা বিশ্রাম চায়; ১৩ ডিসেম্বর খসড়া PR-এর push থেকে ৬৫টি রান হয়ে staging সাড়া দেওয়া বন্ধ করেছিল (#410)।
নিয়ম: একবারে একটি PR ready করুন; রান ফেল হলে আগে লগ পড়ুন, re-run সর্বোচ্চ একবার।

**স্বয়ংক্রিয় বিশ্রাম।** কোনো রান staging ব্যবহার করে শেষ হলে পরের রান অন্তত **১২০ মিনিট** পরে শুরু হয়। রানটি নিজেই
অপেক্ষা করে (লগে লেখা থাকে "staging rest: … waiting N min more, until HH:MM UTC"), অন্যগুলো লাইনে থাকে; কাউকে
re-run দিতে হয় না। মিনিট বদলাতে: Settings → Secrets and variables → Actions → **Variables** → `STAGING_REST_MINUTES`
(যেমন `90`; `0` = বন্ধ)। ইতিহাস পড়া না গেলে রান শুরু হয় না (অজানা মানে বিশ্রাম হয়নি)।

## ৪. নিরাপত্তা

- প্রতিটি স্ক্রিপ্ট শুরুতে Supabase ঠিকানা দেখে: staging ছাড়া (বা Production ref থাকলে) থেমে যায়; ওয়েব বিল্ডে Production ref পেলে থামে; APK-এর package `com.xzmteam.erp.staging` না হলে থামে।
- পাসওয়ার্ড শুধু GitHub Secret-এ। Android evidence ফাইলে পাসওয়ার্ড থাকলে আপলোডের আগে `***` করা হয়।
- **Staging-এ যা লেখা হয়:** `hk04` DEMO Hub-এর আজকের পিকআপ খাতায় DEMO এন্ট্রি লেখে/অনুমোদন করে এবং pickup global switch বন্ধ করে আবার চালু করে (TASK-09-এর মতোই)। Android রাইডার এন্ট্রি জমা দেয় ও ম্যানেজার অনুমোদন করে (আজকের এন্ট্রি খোলা থাকলে)।
- `security`-এর সব লেখার চেষ্টা **প্রত্যাখ্যাত হওয়ার কথা** (42501)। কোনোটি পাস হয়ে গেলে সেটি **CRIT** হিসেবে রিপোর্টে কী লেখা হলো সহ দেখায় এবং Gate বন্ধ থাকে — সেই এন্ট্রি Staging থেকে হাতে মুছতে হবে।
- লগইন: auth-login ১০ মিনিটে ঠিকানাপ্রতি ২০ বার। একটি রানে প্রায় ১২টি সাইন-ইন হয়; বেশি হলে স্ক্রিপ্ট ৭০ সেকেন্ড থেমে আবার চেষ্টা করে। ভুল পাসওয়ার্ড Secret-এ থাকলে ৫ বার ভুলে DEMO অ্যাকাউন্ট ৩০ মিনিট লক হয় — Secret বদলালে আগে একবার শুধু `security` চালিয়ে দেখুন।

## ৫. জানা সীমাবদ্ধতা

- ~~Staging APK main-এর পাতা দেখায়~~ — **ঠিক হয়েছে (SMART-ANDROID-RELEASE-03)।** Release-এর APK এখন *bundle mode*-এ বানানো হয়: PR/RC-এর নিজের `dist/` APK-এর ভেতরে থাকে, আর অ্যাপ নিজেই সেটা `https://staging.xzmteam.com` host নামে দেখায় (Capacitor `server.hostname`, কোনো remote `url` নেই)। Staging auth-login এই origin মানে (যাচাই: `https://localhost` → 403 origin, `https://staging.xzmteam.com` → 401 invalid, অর্থাৎ origin গৃহীত)। তাই `ALLOWED_ORIGINS` বদলাতে হয় না।
- Maestro flow-গুলো `maestro check-syntax`-এ পাস, কিন্তু প্রথম emulator রানের আগে আসল ফোন-স্ক্রিনে চালানো হয়নি; প্রথম রানের স্ক্রিনশট দেখে লেবেল মেলাতে হতে পারে।
- PR #304-এর matrix এখনো staff ও hub_mgr কলাম; zonal, super_admin, rider কলাম #304-এর পরের PR-এ (এখানে আবার লেখা হয়নি)। #304-এর জানা প্রশ্ন (`/app/module-control` রুট নেই, Data Entry অনুমতি, HK-02 Save) প্রথম রানে নিশ্চিত হবে।
- Fork থেকে আসা PR-এ GitHub secret দেয় না — সেখানে Gate বন্ধ থাকবে; এই repository-র branch থেকে হাতে চালান।

## ৫ক. Release Candidate-এর UI-ই টেস্ট হচ্ছে — প্রমাণ তিন স্তরে

1. **APK job:** `dist/version.json`-এর build id (commit-এর প্রথম ১০ অক্ষর) APK-এর `assets/public/version.json`-এর সাথে মেলে; APK-এর `capacitor.config.json`-এ কোনো `url` নেই। না মিললে job লাল।
2. **Emulator script:** install-এর আগে একই চেক আবার (`RC_BUILD`)।
3. **পর্দায়:** Maestro `00_rc_build.yaml` — লগইন → প্রোফাইল মেনু → সেটিং → "পাতার ভার্সন"-এ ঠিক ওই build id দেখা যায়; স্ক্রিনশট `rc-01-build-<id>.png`।

## ৫খ. Release Test Report

Release Gate job সব evidence একত্র করে **`release-report`** artifact বানায় (৯০ দিন থাকে):
`RELEASE_REPORT.md` (PR, commit, প্রতিটি web module ও Android flow-এর ফল, gate বন্ধের কারণ), `release-report.json`, আর `screenshots/` (Android প্রতিটি ধাপ + web ফেলের ছবি, ফোনে এক ফোল্ডারে)।
একই রিপোর্ট রানের Summary পাতাতেও দেখায়। কোনো evidence না পেলে "পাস" নয়, "missing" লেখে এবং gate বন্ধ রাখে।

## ৬. ডেভেলপারদের জন্য (লোকালি)

```bash
cd web && npm ci && npx playwright install chromium
E2E_DEMO_PASSWORD=... npm run test:release                    # সব web module; MODULES=security বা roles,hk04 দিয়ে ছোট করুন
E2E_DEMO_PASSWORD=... node ../scripts/release-tests/security.mjs   # শুধু cross hub/zone (ব্রাউজার লাগে না)
# Android (USB ফোন বা emulator + Maestro 2.0.10, XZM Staging APK ইনস্টল করা):
maestro test -e DEMO_PASSWORD=... web/tests/maestro            # --include-tags rider,hub_mgr দিয়ে ছোট করুন
```

ফাইল: `.github/workflows/release-tests.yml` · `scripts/release-tests/{lib,run,plan,security}.mjs` · `scripts/release-tests/android-e2e.sh` ·
`web/tests/maestro/` · `web/tests/e2e/` (#304)।
