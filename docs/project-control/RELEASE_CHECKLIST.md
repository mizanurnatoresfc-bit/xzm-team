# RELEASE_CHECKLIST — v1.0 (চূড়ান্ত)

> প্রতিটি Module Release-এর আগে পূরণ করতে হবে। UI/UX ও Android অংশ [`UI_UX_ANDROID_STANDARD.md`](./UI_UX_ANDROID_STANDARD.md) অনুসরণ করে।
> প্রমাণ (commit SHA, PR link, screenshot, `TEST_REPORT.md` entry) ছাড়া কোনো বাক্স টিক দেওয়া যাবে না।

---

## A. Release Package (Standard §05)

- [ ] Functional Improvement — কী যোগ/পরিবর্তন হলো
- [ ] Smart UI/UX — Standard §02–§04-এর কোন অংশ এই Release-এ প্রয়োগ হলো
- [ ] Mobile & Android Compatibility
- [ ] Bug Fix
- [ ] Role Permission Verification
- [ ] Performance Optimization
- [ ] Testing & Release Evidence

## B. UI/UX & Android (Standard §02)

- [ ] শুধু `theme.css` variable; Light ও Dark দুই মোডে দেখা হয়েছে
- [ ] Loading Skeleton, Empty, Error + Retry, Success state আছে
- [ ] Android Back Button: Sheet/Popup আগে বন্ধ হয়, তারপর পেজ
- [ ] Status Bar, Safe Area ও Keyboard input ঢাকে না
- [ ] Touch target ≥ 44px; Touch/Haptic feedback (সমর্থিত হলে)
- [ ] User-facing লেখা বাংলায়; সময় Asia/Dhaka
- [ ] কোনো Fake Data বা Dummy Action নেই

## C. Role & Permission (Standard §03)

- [ ] প্রতিটি প্রভাবিত Role দিয়ে পরীক্ষা (Super Admin / Zonal Manager / Hub Manager / Staff / Data Entry Staff / Rider)
- [ ] অপ্রাসঙ্গিক মেনু/বাটন লুকানো; backend permission অপরিবর্তিত

## D. Testing (Standard §07)

- [ ] Mobile width: 320 · 360 · 390 · 430 px
- [ ] Android WebView
- [ ] `npm run typecheck` ও `npm run build` (`web/`)
- [ ] সংশ্লিষ্ট `npm run test:*` regression suite
- [ ] Functional workflow test
- [ ] Mobile screenshot সংরক্ষিত
- [ ] বাস্তব Android ডিভাইস (সম্ভব হলে; না হলে কারণ লিখুন)
- [ ] `TEST_REPORT.md`-এ **Mock Test** ও **Real Staging Test** আলাদা অংশে

## E. Release Safety (Standard §06, §08)

- [ ] আলাদা branch; `main`-এ সরাসরি push নয়
- [ ] Backend / RPC / Permission অকারণে পরিবর্তন হয়নি
- [ ] Shared AppShell / Navigation পরিবর্তন থাকলে আলাদা সমন্বিত PR
- [ ] খোলা PR ও অন্য AI-এর running work-এর সঙ্গে file conflict নেই
- [ ] Production পরিবর্তনের আগে Owner Approval
- [ ] কোনো test ব্যর্থ থাকলে Release আটকে রাখা হয়েছে

## F. Automated Release Gate (Standard §10, `docs/RELEASE_TESTING.md`)

- [ ] PR-এ `release-candidate` label (বা `rc/…` branch) — Module Release হলে বাধ্যতামূলক
- [ ] `Release Gate` ✅ OPEN; লাল হলে কারণ সমাধান ছাড়া merge নয়
- [ ] Web E2E: roles · security · hk04 পাস (বা কেন planned নয় তা লেখা)
- [ ] Android E2E: APK-এর পাতার build id = এই RC-এর commit (`00_rc_build` স্ক্রিনশট)
- [ ] পাঁচ রোলের Maestro flow পাস; নতুন Module হলে তার রোলের flow যোগ
- [ ] `release-report` artifact-এর `RELEASE_REPORT.md` ও স্ক্রিনশট PR-এ link করা
- [ ] Mock (unit) test ও Real Staging test আলাদা করে রিপোর্টে

## G. Records

- [ ] `TASK_TRACKER.md`, `CHANGELOG.md`, `TEST_REPORT.md` হালনাগাদ
- [ ] Deploy হলে `DEPLOYMENT_LOG.md`
- [ ] Migration থাকলে rollback SQL
