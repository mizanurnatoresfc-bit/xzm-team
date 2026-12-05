# SYS-ROLE-02 — রোল ধরে তিন দিকের অডিট (মেনু · পাতা · ডেটাবেস)

- **তারিখ:** 2026-11-30 (~20:00 Asia/Dhaka)
- **লক্ষ্য:** production Supabase `ndgnhvbpmtxrpplgsslz`, repo `main` @ `334a832`
- **পদ্ধতি:** শুধু পড়া (read-only)। অ্যাপের নিজের access rule (`web/src/lib/navAccess.ts`) প্রতিটি রোলের লাইভ পারমিশন দিয়ে চালানো হয়েছে; প্রতিটি পাতা কোন database function ডাকে তা কোড থেকে বের করে সেই function-এর পারমিশন চেকের সঙ্গে মেলানো হয়েছে।
- **অবস্থা:** শুধু findings। কিছুই বদলানো হয়নি। SYS-ROLE-01-এর পরের ধাপ।

## ১. তিন দিক বলতে কী ধরা হয়েছে

| দিক | কী ঠিক করে | কোথায় থাকে |
|---|---|---|
| ১. মেনু / পাতার তালিকা | রোল কোন কোন পাতা পাবে ("শুধু এই কয়টা পাতা") | `role_dashboards.menu` |
| ২. পাতার পারমিশন (frontend) | পাতা খুলবে নাকি "অনুমতি নেই" দেখাবে | `navAccess.ts` → `pagePermissions` |
| ৩. ডেটাবেস | ডেটা পড়া বা বদলানো যাবে কি না | RLS policy ও RPC-এর `has_permission` |

৮২টি আসল পাতা (redirect বাদে), ৪৩৫টি database function এবং ৬টি রোল দেখা হয়েছে। Super Admin সব পায়, তাই টেবিলে নেই। `helper` ও `driver` রোলে কোনো লোক বা পারমিশন নেই, তাই সেগুলোও বাদ।

## ২. রোল ধরে সারাংশ (এখনকার লাইভ অবস্থা)

| রোল | লোক | পারমিশন | পাতার তালিকা | খোলে | অনুমতি নেই | তালিকায় নেই |
|---|---|---|---|---|---|---|
| Zonal Manager | 1 | 6 | সীমা নেই | 39 | 43 | 0 |
| Manager (হাব) | 10 | 5 | সীমা নেই | 39 | 43 | 0 |
| Rider | 11 | 0 | সীমা নেই | 31 | 51 | 0 |
| Loader | 3 | 0 | সীমা নেই | 31 | 51 | 0 |
| Staff | 59 | 0 | খালি তালিকা | 16 | 1 | 65 |
| Data Entry | 0 | 1 | খালি তালিকা | 16 | 1 | 65 |

## ৩. Findings

### R1 — HIGH — Zonal Manager আর Hub Manager এখন হুবহু একই জিনিস পাচ্ছেন

দুজনের জন্যই একই ৩৯টি পাতা খোলে এবং একই ৪৩টি বন্ধ। পার্থক্য শুধু একটি পারমিশন (`hr.attendance.configure`)।

- অ্যাপ "জোনাল স্তর" ঠিক করে `zonal.dashboard.view`, `system.user.view` বা `hr.request.approve` দেখে। Zonal Manager-এর এর কোনোটিই নেই, তাই অ্যাপ তাঁকে **ম্যানেজার স্তরে** ধরছে।
- ফলে জোনাল ড্যাশবোর্ড (`/app/zonal`), ট্রেনিং, Nodi চ্যাট, হাব অপারেশন, রিকুয়েস্ট অনুমোদন, কর্মী তালিকা, রুট, ইউজার — সবই তাঁর জন্য বন্ধ।
- দুজনের জন্যই বন্ধ: কর্মী তালিকা (`/app/staff/list`), রুট (`/app/routes`), হাব পাতা (`/app/hub/:section`), জনবল, ডিউটি, রেফারেল, খাতা (`/app/accounts/khata`)।
- দুজনের জন্য পারমিশন দিয়ে খোলা পাতা মাত্র ৮টি: হিসাব কেন্দ্র, দৈনিক হিসাব (দেখা), রিপোর্ট আপলোড, হাজিরা খাতা, রেজিস্টার আর্কাইভ।
- দৈনিক হিসাবের পাতা খোলে, কিন্তু ৪৪টি কলের ৫টি আটকাবে; `da.sheet.create` না থাকায় নতুন খাতা বানানো যাবে না।

### R2 — HIGH — Rider ও Loader-এর কোনো পাতার তালিকা নেই, Staff-এর আছে

Staff ও Data Entry রোলে খালি তালিকা দেওয়া, তাই তারা শুধু নিজের ১৬টি পাতা পায়। Rider ও Loader রোলে তালিকাই নেই ("সীমা নেই"), তাই ঠিকানা লিখে তারা ৩১টি পাতা খুলতে পারে। এর মধ্যে ১২টি কাজের পাতা, যেগুলোতে frontend কোনো পারমিশন চায় না:

`/app/org`, `/app/org/hubs`, `/app/sorting/*`, `/app/office/*`, `/app/office/residential/*`, `/app/fleet`, `/app/issues`, `/app/employee/requests`, `/app/employee/profile/:id`, `/app/employee/fields`, `/app/zonal/assistant`, `/app/staff/entry`

- ডেটা সুরক্ষিত: ডেটাবেস আলাদা করে চেক করে, তাই তারা অন্যের তথ্য পাবে না। সমস্যা হলো পাতা খোলে, তারপর খালি বা error দেখায়।
- একই পদের লোক ভিন্ন অ্যাপ দেখছে: Commission Rider-দের ১৮ জন `staff` রোলে (১৬ পাতা), ১০ জন `rider` রোলে (৩১ পাতা)। Sorting + Loader-দের ২১ জন `staff`, ৩ জন `loader`।
- sidebar-এর সারিগুলো আলাদা করে লুকানো থাকতে পারে; সেটা এই অডিটে দেখা হয়নি। এখানে শুধু ঠিকানা দিয়ে খোলার নিয়ম দেখা হয়েছে।

### R3 — MEDIUM — Data Entry-র ৬টি পাতা Super Admin ছাড়া কারো জন্য খোলে না

- `data_entry` রোলের `data_entry.team.edit` আছে, কিন্তু তার পাতার তালিকা খালি, তাই ৬টি `/app/data-entry/*` পাতাই "তালিকায় নেই"। দিক ১ আর দিক ২ একে অপরকে কাটছে।
- এই রোলে এখন কোনো লোকই নেই; Data Entry পদের ৫ জন `staff` রোলে।
- Zonal Manager-এর `data_entry.team.edit` ১৮:৫৮-এ সরানো হয়েছে।

### R4 — MEDIUM — ১৩টি পাতায় frontend কোনো পারমিশন চায় না, কিন্তু ভেতরের কাজ ডেটাবেসে আটকানো

পাতা সবার জন্য খোলে, কিন্তু কিছু অংশ পারমিশন ছাড়া চলবে না। এখন এই পারমিশনগুলো কোনো রোলের কাছেই নেই, তাই Super Admin ছাড়া সবার জন্য এই অংশগুলো অচল।

| পাতা | আটকানো কল / মোট | ডেটাবেস যা চায় |
|---|---|---|
| `/app/office/*` ও residential | 10 / 27 | `office.asset.*`, `office.bill.*`, `office.property.create`, `office.report.*` |
| `/app/fleet` | 9 / 27 | `vehicle.vehicle.create`, `vehicle.log.*`, `vehicle.holder.edit`, `vehicle.settings.configure`, … |
| `/app/employee/profile/:id` | 6 / 31 | `hr.application.*`, `hr.employee.edit`, `hr.transfer.edit`, `hr.compensation.create`, … |
| `/app/sorting/*` | 3 / 15 | `sorting.center.view/edit`, `sorting.report.view` |
| `/app/attendance` | 3 / 52 | `hr.attendance.view`, `hr.attendance.configure` (হাব ও জোন অংশ) |
| `/app/employee/requests` | 2 / 21 | `hr.transfer.edit`, `hr.employee.edit` |
| `/app/issues`, `/app/notices`, `/app/employee/fields`, `/app/settings`, `/app/me`, `/app/workforce/*` | 1 করে | `system.settings.configure`, `notice.board.create`, `zonal.pulse.manage`, … |

পারমিশন ফেরত দেওয়ার সময় এই টেবিলটি কাজে লাগবে: কোনো পাতার কাজ চালু করতে ডান কলামের পারমিশন লাগবে, শুধু পাতা খোলা যথেষ্ট নয়।

### R5 — LOW — এক জায়গায় frontend আর ডেটাবেস ভিন্ন পারমিশন দেখে

`/app/employee/formats`: পাতা খোলে `hr.company_format.view`, `hr.profile_field.configure` বা `hr.request.configure` থাকলে; ভেতরের কল চায় `hr.request.approve`। প্রথমটি দিলে পাতা খুলবে কিন্তু কাজ হবে না। হাতে যাচাই করা দরকার।

### R6 — তথ্য — অ্যাক্সেস পদ দিয়ে নয়, রোল দিয়ে ঠিক হয়

frontend-এ পদ (position) দেখে কোনো পাতা খোলা বা বন্ধ হয় না। ১২টি পদ ৫টি রোলে বসানো, এবং একই পদ একাধিক রোলে ছড়ানো (SYS-ROLE-01, F6)। তাই "পদ অনুযায়ী আলাদা প্যানেল" চাইলে প্রতি পদের জন্য আলাদা রোল বা একটি ঠিক করা পদ→রোল নিয়ম লাগবে।

## ৪. যা ঠিক আছে

- মেনু, ফোন ট্যাব, শর্টকাট ও পাতার route সবই একটি ফাইলের (`navAccess.ts`) একই নিয়ম ব্যবহার করে।
- frontend-এ পারমিশন-চাওয়া প্রতিটি পাতার পেছনে ডেটাবেসেও চেক আছে; পাতা থেকে ডাকা ৪৩৫টি function-এর কোনোটি চেক ছাড়া খোলা পাওয়া যায়নি (যে ১১টিতে সরাসরি চেক নেই সেগুলো RLS-এর অধীনে চলে)।
- Staff রোল (৫৯ জন) শুধু নিজের পাতাগুলোতেই সীমাবদ্ধ।

## ৫. সীমাবদ্ধতা

- এটি কোড ও ডেটাবেস বিশ্লেষণ; কোনো রোল দিয়ে লগইন করে ব্রাউজারে পরীক্ষা করা হয়নি।
- "আটকানো কল" গণনা স্বয়ংক্রিয়: function-এর ভেতরে পারমিশন কোড আছে এবং নিজের-তথ্যের পথ নেই, এমন কল ধরা হয়েছে। কিছু কল শুধু একটি বোতামের, পুরো পাতার নয়।
- sidebar-এর প্রতিটি সারির নিজস্ব পারমিশন এবং পাতার ভেতরের ট্যাব আলাদা করে দেখা হয়নি।
- Android অ্যাপ একই কোড ব্যবহার করে; আলাদা করে পরীক্ষা হয়নি।

## ৬. পরামর্শ (ক্রম অনুযায়ী)

1. প্রতিটি রোলের জন্য একটি অনুমোদিত তালিকা ঠিক করুন: কোন পাতা (দিক ১) আর কোন পারমিশন (দিক ২ ও ৩)। নিচের টেবিল থেকে বাছা যাবে।
2. Zonal Manager-কে অন্তত `zonal.dashboard.view` দিন, নইলে তিনি ম্যানেজার স্তরেই থাকবেন (R1)।
3. Rider ও Loader রোলে পাতার তালিকা দিন, অথবা সব মাঠকর্মীকে এক রোলে আনুন (R2)।
4. Data Entry রোলের তালিকায় তার পাতাগুলো যোগ করুন এবং Data Entry পদের লোকদের সেই রোলে দিন (R3)।

## ৭. পরিশিষ্ট — পাতা × রোল

✅ খোলে · 🔒 পারমিশন নেই · ➖ রোলের পাতার তালিকায় নেই। শেষ কলাম: পারমিশনে আটকানো database কল / পাতার মোট কল।

| পাতা | frontend যা চায় (যেকোনো একটি) | ZM | Mgr | Rider | Loader | Staff | DE | আটকানো / মোট |
|---|---|---|---|---|---|---|---|---|
| `/app/staff` | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 0 / 73 |
| `/app/staff/entry` | — | ✅ | ✅ | ✅ | ✅ | ➖ | ➖ | 0 / 2 |
| `/app/preview/flow-mockups` | — | ✅ | ✅ | ✅ | ✅ | ➖ | ➖ | 0 / 0 |
| `/app/accounts/khata` | `da.sheet.create` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 9 / 51 |
| `/app/accounts/center` | `da.sheet.view`, `da.sheet.create` | ✅ | ✅ | 🔒 | 🔒 | ➖ | ➖ | 3 / 11 |
| `/app/accounts/learn` | `da.sheet.view`, `da.sheet.create` | ✅ | ✅ | 🔒 | 🔒 | ➖ | ➖ | 0 / 2 |
| `/app/accounts/daily` | `da.sheet.view`, `da.sheet.create` | ✅ | ✅ | 🔒 | 🔒 | ➖ | ➖ | 3 / 6 |
| `/app/accounts/daily/:id` | `da.sheet.view`, `da.sheet.create` | ✅ | ✅ | 🔒 | 🔒 | ➖ | ➖ | 8 / 44 |
| `/app/accounts/daily/:id/main` | `da.sheet.view`, `da.sheet.create` | ✅ | ✅ | 🔒 | 🔒 | ➖ | ➖ | 3 / 11 |
| `/app/accounts/mine` | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 0 / 7 |
| `/app/accounts/report-import` | `da.import.create`, `da.sheet.view` | ✅ | ✅ | 🔒 | 🔒 | ➖ | ➖ | 0 / 4 |
| `/app/org` | — | ✅ | ✅ | ✅ | ✅ | ➖ | ➖ | 0 / 1 |
| `/app/org/hubs` | — | ✅ | ✅ | ✅ | ✅ | ➖ | ➖ | 0 / 2 |
| `/app/zonal` | `zonal.dashboard.view` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 5 / 14 |
| `/app/staff/list` | `hr.employee.view`, `hr.application.create`, `hr.request.create` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 4 / 13 |
| `/app/staff/list/staff` | `hr.employee.view` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 4 / 13 |
| `/app/staff/list/official` | `hr.employee.view` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 4 / 13 |
| `/app/zonal/hub-ops` | `zonal.hub_ops.view`, `zonal.hub_ops.create` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 8 / 21 |
| `/app/zonal/hub-ops/hub/:hubId` | `zonal.hub_ops.view`, `zonal.hub_ops.create` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 3 / 7 |
| `/app/zonal/files` | `hr.request.create`, `hr.request.approve` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 1 / 6 |
| `/app/zonal/requests` | `hr.request.approve` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 0 / 3 |
| `/app/employee/records` | `hr.request.approve` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 0 / 1 |
| `/app/routes` | `ops.route_setting.view`, `ops.route_setting.edit`, `ops.route.view`, `ops.route.edit`, `ops.route_plan.view`, `ops.route_visit.view`, `sorting.center.view` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 3 / 10 |
| `/app/routes/parcel-pdfs` | `ops.route_setting.view`, `ops.route_setting.edit` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 3 / 10 |
| `/app/zonal/profile` | `hr.employee.view` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 0 / 2 |
| `/app/manpower` | `hr.employee.view`, `hr.request.create`, `hr.request.approve` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 0 / 5 |
| `/app/hub/:section` | `ops.pickup.view`, `ops.pickup_as_hub_manager.create`, `ops.pickup_as_pickup_manager.create`, `ops.pickup_as_rider.create` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 4 / 19 |
| `/app/sorting/:section` | — | ✅ | ✅ | ✅ | ✅ | ➖ | ➖ | 3 / 15 |
| `/app/employee/requests` | — | ✅ | ✅ | ✅ | ✅ | ➖ | ➖ | 2 / 21 |
| `/app/employee/duties` | `hr.duty.view`, `hr.duty.edit` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 0 / 1 |
| `/app/employee/profile-gaps` | `hr.employee.view` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 0 / 2 |
| `/app/office/:section` | — | ✅ | ✅ | ✅ | ✅ | ➖ | ➖ | 10 / 27 |
| `/app/office/residential/:section` | — | ✅ | ✅ | ✅ | ✅ | ➖ | ➖ | 10 / 27 |
| `/app/issues` | — | ✅ | ✅ | ✅ | ✅ | ➖ | ➖ | 1 / 24 |
| `/app/fleet` | — | ✅ | ✅ | ✅ | ✅ | ➖ | ➖ | 9 / 27 |
| `/app/data-entry/live` | `data_entry.team.edit` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 2 / 10 |
| `/app/data-entry/team` | `data_entry.team.edit` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 2 / 10 |
| `/app/data-entry/targets` | `data_entry.team.edit` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 2 / 10 |
| `/app/data-entry/reports` | `data_entry.team.edit` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 2 / 10 |
| `/app/data-entry/updates` | `data_entry.team.edit` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 2 / 10 |
| `/app/data-entry/performance` | `data_entry.team.edit` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 2 / 10 |
| `/app/fleet/mine` | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 0 / 11 |
| `/app/employee/profile/:id` | — | ✅ | ✅ | ✅ | ✅ | ➖ | ➖ | 6 / 31 |
| `/app/password` | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 0 / 0 |
| `/app/notifications` | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 0 / 0 |
| `/app/notices` | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 1 / 9 |
| `/app/references` | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 0 / 8 |
| `/app/me` | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 1 / 15 |
| `/app/me/complete` | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 0 / 6 |
| `/app/me/permissions` | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 0 / 0 |
| `/app/settings` | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 1 / 4 |
| `/app/rollout` | `hr.employee.view` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 0 / 2 |
| `/app/training` | — | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 0 / 0 |
| `/app/zonal/assistant` | — | ✅ | ✅ | ✅ | ✅ | ➖ | ➖ | 0 / 4 |
| `/app/employee/fields` | — | ✅ | ✅ | ✅ | ✅ | ➖ | ➖ | 1 / 4 |
| `/app/employee/formats` | `hr.company_format.view`, `hr.profile_field.configure`, `hr.request.configure` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 0 / 4 |
| `/app/hub-registers` | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 0 / 9 |
| `/app/hub-registers/duties` | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 0 / 3 |
| `/app/hub-registers/attendance` | `hr.attendance.view` | ✅ | ✅ | 🔒 | 🔒 | 🔒 | 🔒 | 1 / 9 |
| `/app/hub-registers/pickup-return` | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 0 / 13 |
| `/app/registers` | `da.sheet.view`, `ops.staff_daily.view`, `hr.attendance.view` | ✅ | ✅ | 🔒 | 🔒 | ➖ | ➖ | 0 / 5 |
| `/app/attendance` | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 3 / 52 |
| `/app/workforce/:tab` | — | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 1 / 14 |
| `/app/users` | `system.user.view` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 1 / 4 |
| `/app/users/:id` | `system.user.view` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 0 / 7 |
| `/app/employee/referrals` | `hr.referral.view` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 1 / 2 |
| `/app/employee/import` | `hr.import.create` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 0 / 7 |
| `/app/access` | `system.role.view` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 1 / 9 |
| `/app/access/role/:id` | `system.role.view` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 1 / 6 |
| `/app/access/user/:id` | `system.role.view` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 1 / 10 |
| `/app/access/:section` | `system.role.view` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 1 / 9 |
| `/app/role-dashboards` | `system.role.edit` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 0 / 6 |
| `/app/nodi/chat` | `nodi.assistant.view`, `nodi.settings.configure` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 0 / 0 |
| `/app/nodi` | `nodi.settings.configure` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 4 / 4 |
| `/app/branding` | `system.settings.configure` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 1 / 2 |
| `/app/menu` | `system.settings.configure` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 0 / 2 |
| `/app/menu-roles` | `system.role.edit` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 0 / 2 |
| `/app/accounts/reports` | `da.report.view` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 2 / 2 |
| `/app/accounts/settings` | `da.settings.configure` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 9 / 29 |
| `/secure-control` | `system.admin_portal.view` | 🔒 | 🔒 | 🔒 | 🔒 | ➖ | ➖ | 1 / 37 |
