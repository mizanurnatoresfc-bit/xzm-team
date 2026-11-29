# EM-02A — Permission Fix & Staging Verification

তারিখ ২৯ নভেম্বর ২০২৬ (Asia/Dhaka)। PR #242-এর অবশিষ্ট কাজ। Status **REVIEW**। Staging (`xzm-team-staging`, ref `mbpjvqeizwjjsvnbjerb`)-এ migration প্রয়োগ ও DEMO Hub-এ পরীক্ষা সম্পন্ন। **Production-এ কিছু প্রয়োগ হয়নি; production-এ শুধু SELECT।**

Migration: `supabase/migrations/20261129000200_em02a_employee_permissions.sql` (add-only, idempotent)। Test: `supabase/tests/99zzz…_em02a_employee_permissions.sql` (৪৪ assertion)।

## ১. যাচাই: কোন ভূমিকা কী পেত (পরিবর্তনের আগে)

| পরিবেশ | Manager role | Zonal Manager role |
|---|---|---|
| Staging (DEMO) | `hub_manager`: `hr.employee.view`, `hr.request.view/create`, `hr.application.create`, `hr.referral.view` ✔ (+`employee_profile.edit` ইত্যাদি) | `zonal_manager`: `hr.employee.view`, `hr.transfer.edit`, `hr.status.edit`, `hr.request.approve/view` ✔; **নেই:** `hr.application.approve`, `hr.employee.archive` |
| Production | `manager` (৯ জন, সবাই hub scope): **নেই** `hr.employee.view`, `hr.request.view/create`, `hr.application.create`, `hr.referral.view` | `zonal_manager` (১ জন, zone scope): ৬টি permission; **নেই** `hr.employee.view`, `hr.request.*`, `hr.status.edit`, `hr.transfer.edit`, `hr.application.*`, `hr.employee.archive`, `hr.referral.*` |
| Staff (সব পরিবেশ) | `staff`: কোনো `hr.*` নেই ✔ (নিজের সারি "own row" policy-তে) | — |

Staging-এ Manager ও **Staff** দুজনেই Company Format পড়তে ও export করতে পারত (`formats=2, sheets=3, export=ok`) — EM-02 এটা বন্ধ করেছে।

## ২. নিরাপদ সংশোধন (শুধু যোগ, কিছু কাটা হয়নি)

প্রতিটি permission কেবল সেই action-এর জন্য, যে ফাংশন তা যাচাই করে:

| ভূমিকা | permission | কোন কাজ / ফাংশন |
|---|---|---|
| Manager (নিজ হাব) | `hr.employee.view` | Staff/Official তালিকা (RLS `employees_read`) |
| | `hr.request.view` | হাবের অপেক্ষমাণ অনুরোধ (`hr_requests_read`) |
| | `hr.request.create` | নতুন স্টাফ / চাকরি ছাড়া অনুরোধ (`hr_staff_join_request`, `hr_staff_leave_request`) |
| | `hr.application.create` | `hr_staff_join_request`-এর দ্বিতীয় gate, আইডি ফরম |
| | `hr.referral.view` | নিজ হাবের জন্য প্রস্তাবিত লোক (`target_hub_id`) |
| Zonal (নিজ জোন) | `hr.employee.view` | তালিকা |
| | `hr.request.view`, `hr.request.approve` | ইনবক্স; join/exit/transfer অনুরোধ অনুমোদন (`hr_request_decide`, `hr_staff_transfer`) |
| | `hr.application.create/view/approve` | Add New সরাসরি ও আইডি ইস্যু (`hr_approve_application`, `hr_correct_employee_code`) |
| | `hr.status.edit` | Active / Inactive (`hr_change_status`) |
| | `hr.transfer.edit` | Transfer (`hr_transfer_employee`) |
| | `hr.employee.archive` | Delete / ভুল এন্ট্রি (`hr_remove_wrong_entry`; কাজের রেকর্ড থাকলে তখনও ফেরায়) |
| | `hr.request.create` | "লোক লাগবে": Zonal নিজে হাবের পদ + সংখ্যা সেট করে (`mp_submit` অন্য হাবের জন্য) |
| | `hr.referral.view/edit` | আমার লোক; "আমার লোক দেওয়া" অনুমোদন (`hr_reference_decide`) — আগে HR রোল করত |
| | `hr.company_format.view` | Company Format |
| Staff | কিছুই নয় | — |

**ইচ্ছা করে দেওয়া হয়নি:** `hr.employee.edit`, `hr.employee.export`, `hr.employee_sensitive.*`, `hr.employee_profile.edit` (নতুন করে), `hr.profile_field.configure`, `hr.request.configure`, বেতন/ছুটি/হাজিরার কোনো permission; Staff/Manager-কে কোনো Company Format permission।

**Scope** permission দিয়ে ঠিক হয় না; role assignment (Manager = hub, Zonal = zone — zonal role-এ DB trigger `guard_zonal_role_scope` zone বাধ্যতামূলক করে) থেকে `has_permission()` ও RLS প্রতিটি সারিতে প্রয়োগ করে।

**Fail-closed:** migration-এর শেষে একটি check — `staff, rider, hub_manager, manager` রোলে `hr.company_format.view`, `hr.profile_field.configure` বা `hr.request.configure` থাকলে migration থেমে যায় (rollback)।

Production-এ `manager`/`zonal_manager` রোলে এই migration প্রয়োগ হলেই কেবল পেজে ডেটা আসবে — তাই এটি Owner-অনুমোদিত production release-এর অংশ; এখন করা হয়নি।

## ৩. Staging যাচাই (DEMO Hub, প্রকৃত DEMO লগইন-এর সেশনে; ডেটা পরিবর্তন rollback)

Migration `em02_employee_management` (`20261129035334`) ও `em02a_employee_permissions` (`20261129035344`) staging-এ `apply_migration`-এ প্রয়োগ। (staging-এ পাঠানো SQL repo ফাইলের সমতুল্য; শুধু দীর্ঘ মন্তব্য বাদ।) সব পরীক্ষা `DO` ব্লকে — শেষে ইচ্ছাকৃত exception দিয়ে rollback, তাই staging-এ পরীক্ষার ডেটা রয়ে যায়নি। ব্যবহৃত লগইন: DEMO Staff (4@), DEMO Hub Manager (3@, হাব `DEMO-HUB`), DEMO Zonal Manager (2@, জোন `DEMO-ZONE`: `DEMO-HUB`, `DEMO-HUB-2`; `DEMO-HUB-3` অন্য জোন)।

| পরীক্ষা | আগে | পরে |
|---|---|---|
| Staff: কর্মী সারি | ১ | ১ (নিজের) |
| Staff: company layout / sheet / export / sheet-people | ২ / ৩ / ok / ok | ০ / ০ / 42501 / 42501 |
| Staff: অন্যের exit অনুরোধ, status বদল, আবেদন খোলা | — | সবই 42501 |
| Staff: contract | — | `view=staff`, `pages={staff_self:true,…অন্য false}`, `company_format=false` |
| Manager: কর্মী সারি | ৩ | ৩, শুধু `DEMO-HUB` |
| Manager: layout / sheet / export | ২ / ৩ / ok | ০ / ০ / 42501 |
| Manager: নিজ হাবের exit অনুরোধ, নতুন স্টাফ অনুরোধ | — | allowed |
| Manager: অন্য হাব (একই জোন) ও অন্য জোনের exit, অন্য হাবে নতুন স্টাফ | — | 42501 |
| Manager: সরাসরি status / transfer / delete / আইডি ইস্যু / অনুরোধ নিষ্পত্তি | — | সবই 42501 |
| Manager: contract | — | `view=manager`, `manager_staff` + `manager_official`, hubs=`DEMO-HUB`, `company_format=false`, `transfer/decide/delete=false` |
| Zonal: কর্মী সারি | ৫ | ৬ (পরীক্ষার জন্য খোলা একটি অপেক্ষমাণ আবেদনসহ), `DEMO-HUB`+`DEMO-HUB-2`; অন্য জোনের ০ |
| Zonal: layout / sheet / export | ২ / ৩ / ok | ২ / ৩ / ok (অক্ষত) |
| Zonal: Manager-এর exit অনুরোধ নিষ্পত্তি | — | `done`, কর্মী `resigned`, তারিখ আজ |
| Zonal: status — জোনের অন্য হাব / অন্য জোন | — | allowed / 42501 |
| Zonal: transfer — জোনের হাবে / জোনের বাইরে / অন্য জোনের কর্মী ভেতরে | — | allowed / 42501 / 42501 |
| Zonal: delete অন্য জোন; Add New সরাসরি | — | 42501; allowed |
| Zonal: contract | — | `view=zonal`, `zonal_staff`+`zonal_official`, global=false, hubs=২, `company_format=true` |
| আমার লোক: Staff-এর হাব তালিকা (`ref_zone_hubs`) | — | `DEMO-HUB`, `DEMO-HUB-2` (নিজ জোনের সব হাব) |
| আমার লোক: অন্য হাবের কর্মীকে "এনেছি" | — | অপেক্ষায় (`waiting:1`); Zonal অনুমোদনে প্রয়োগ (`referred_by` বসেছে) |
| আমার লোক: অন্য জোনের হাবের জন্য প্রস্তাব | — | allowed |
| বিদ্যমান সংযোগ (১১৬ পরীক্ষা, ৪ DEMO লগইন): হাজিরা, ছুটি, duty, রুট, route_day_riders, sorting_staff, cash_handovers, salary_sheet_lines, issues, office_residents, vehicle_assignments, assignment/status history, hr_requests, hr_record_files, positions/hubs/zones, notifications; `my_menu`, `wf_pending_counts`, `hr_hub_staff_summary`, `ref_zone_hubs`, `employee_mgmt_access` | — | ১০৭ ok। ৯টি ব্যর্থতা = `data_entry_team_members` ও `hub_ops_staff` (authenticated-এর `select` grant কখনোই ছিল না, RPC দিয়ে পড়া হয়) এবং `data_entry_staff_week` (staging-এ মাইগ্রেশন নেই — DE-V2 R2.A staging-এ আসেনি)। কোনোটিই EM-02/02A-র কারণে নয়। |

Supabase security advisor (staging): নতুন ERROR নেই; একমাত্র নতুন WARN = `employee_mgmt_access()`-এর "authenticated SECURITY DEFINER" (বিদ্যমান সব `hr_*` RPC-র মতো; ভেতরে `auth.uid()` যাচাই, anon বন্ধ) — R-007-এর পরিসর।

## ৪. লোকাল SQL suite

Baseline ৯৮ ফাইল / ২,৮৭৯ assertion → EM-02: ৯৯ / ২,৯২৭ → **EM-02A: ১০০ ফাইল / ২,৯৭১ assertion, ০ failing**। EM-02A test ৪৪ assertion: role floor ও "বাড়তি কিছু নয়", Manager নিজ হাব (৯ নিষেধ), Zonal নিজ জোন (অনুমোদন, Active/Inactive, transfer ভেতরে/বাইরে, Add New, Delete), Staff নিজের সারি ও Company Format বন্ধ, আমার লোক (অন্য হাব, অন্য জোনের হাব, Zonal অনুমোদন), এবং production-ধাঁচের `manager` রোলে migration (শুধু ৫টি যোগ, দ্বিতীয়বার চালালে কিছু বদলায় না)।

## ৫. EM-03 প্রস্তুতি

- Backend ready: `employee_mgmt_access()` (staging-এ যাচাইকৃত), `positions.employee_category`, `referral_prospects.target_hub_id`, Company Format denial, permission floor।
- Frontend-এর জানা দরকার: Staff/Manager UI-তে `hr_export_rows`/layout call 42501/০ সারি পাবে — error handling ও বোতাম গোপন; তালিকা `positions!inner(employee_category)` দিয়ে; `can.*` flag থেকে action। বিস্তারিত EM-02 audit §5।
- **Production-এর আগে বাকি:** (১) Owner অনুমোদন, (২) ~~Hub CC = Official নিশ্চিত~~ — নিশ্চিত হয়েছে (Owner), (৩) production-এ migration দুটি প্রয়োগের পর `manager`/`zonal_manager` DEMO-ধাঁচের sign-in যাচাই, (৪) staging-এ DE-V2 R2.A+ migration অনুপস্থিত — আলাদা বিষয় (R-003)।

## ৬. Owner মন্তব্য (২০২৬-১১-২৯, Manager স্টাফ পেজের স্ক্রিনশট) ও ফল

- **Hub CC = Hub Call Center = Official** — নিশ্চিত; backfill ঠিকই ছিল।
- **স্ক্রিনশটে Official পেজে "সক্রিয় স্টাফ ০":** কারণ staging-এর DEMO পদ `DEMO-hub_manager` ডিফল্টে `staff` শ্রেণিতে ছিল (backfill শুধু প্রকৃত পদ-কোড চেনে)। Staging-এ শুধু ওই DEMO পদটি `official` করা হয়েছে (test-data ঠিক করা; production-এর `MANAGER` কোড আগে থেকেই official)। ফ্রন্টএন্ডের ত্রুটি নয়।
- **EM-03-এর জন্য নতুন নির্দেশ (frontend, এখনই করা হয়নি — এই পর্যায়ে Frontend Redesign নিষেধ):**
  1. ছোট ছোট কর্মী কার্ডে **পদবি** (position) থাকবে।
  2. Team/কর্মী পেজের মেনু/শীর্ষ বোতামে **"আমার লোক" থাকবে না**; ব্যক্তিগত অংশ (নামের কার্ডের নিচে "আমার লোক দেওয়া / হাতে লোক আছে") থেকেই যাবে — ফাংশন ও ডেটা অপরিবর্তিত, শুধু এই পেজ থেকে লিংক সরবে।
  3. "অপেক্ষমাণ আবেদন" ট্যাব/কার্ড: Manager যে অনুরোধ (নতুন স্টাফ, চাকরি ছাড়া) পাঠিয়েছেন এবং Zonal Manager এখনও নিষ্পত্তি করেননি তার তালিকা ও সংখ্যা (`hr_requests`, kind `id_create`/`id_inactive`, status `submitted`/`processing`, নিজ হাব)। নিষ্পত্তি হলে তালিকা থেকে সরে যায়, নোটিফিকেশন আসে। একই কর্মীর দ্বিতীয় অনুরোধ আটকাতে "অনুরোধ অপেক্ষমাণ" চিহ্নও এখান থেকে। বর্তমান কোডে transfer অনুরোধ এখানে দেখানো হয় না — EM-03-এ যোগ করা যায় কিনা সিদ্ধান্ত নিতে হবে।

## ৭. "লোক লাগবে" (হাবে লোক প্রয়োজন) — Owner মন্তব্য ও ফল (২০২৬-১১-২৯)

Owner: Manager হাবের জন্য লোক প্রয়োজন রিকুয়েস্ট দিতে পারবেন; Zonal Manager নিজেও হাবে পদবি ও সংখ্যা দিয়ে সেট করে রাখবেন।

**নতুন ফাংশন লাগেনি — বিদ্যমান `manpower_requests` ব্যবস্থা (`mp_submit` / `mp_decide` / `mp_close`, `hr_hub_post_matrix`) ব্যবহার:**
- Manager: নিজ হাবের জন্য পদ + সংখ্যা + কারণ দিয়ে `mp_submit`; Zonal Manager জানতে পান; নিজে অনুমোদন করতে পারেন না।
- Zonal Manager: `mp_submit` (পদ + সংখ্যা) তারপর `mp_decide('approved')` — জোনের যেকোনো হাবে, অন্য জোনে নয়। অনুমোদনের পর হাবের কর্মীরা "পরিচিত কেউ থাকলে রেফার করুন" নোটিফিকেশন পান (আমার লোকের সঙ্গে সংযোগ)।
- সেট করা চাহিদা `approved` থাকে যতক্ষণ না `mp_close` (filled/closed); `hr_hub_post_matrix`-এ হাব × পদের পাশে "+n" দেখায়, পূরণ হলে সরে যায়।
- EM-03: Zonal-এর জন্য "সেট" এক ট্যাপে `mp_submit` + `mp_decide`; Manager-এর জন্য ফর্ম। সংখ্যা পরে বদলাতে এখনও ফাংশন নেই (বন্ধ করে নতুন দিতে হয়; অথবা `mp_decide`-এর `p_needed` অনুমোদনের সময় বদলায়)। পরে সংখ্যা সম্পাদনা চাইলে সেটি আলাদা সিদ্ধান্ত।

**আবিষ্কৃত ও ঠিক করা ত্রুটি (scope):** `mp_submit`-এর হাব-পরীক্ষা `not (my_hub = p_hub or has_permission(..))` — যাঁর কর্মী-সারি নেই বা সারিতে হাব নেই, তাঁর জন্য `my_hub = p_hub` NULL হয়, পুরো শর্ত NULL হয়, আর NULL কখনো ব্যতিক্রম ছোঁড়ে না — ফলে এমন লগইন **যেকোনো হাবের** জন্য লোক চাইতে পারত। Staging ও production দুটিতেই একই কোড (read-only যাচাই)। EM-02A migration `coalesce(..., false)` দিয়ে ঠিক করে; নিজ হাবের কর্মী ও `hr.request.create`-ধারী আগের মতোই পান।

| পরীক্ষা (staging, DEMO) | ফল |
|---|---|
| Manager: নিজ হাব / অন্য হাব / অন্য জোন / নিজের চাহিদা নিজে অনুমোদন | allowed / 42501 / 42501 / 42501 |
| Zonal: Manager-এর চাহিদা অনুমোদন; নিজে জোনের হাবে সেট; অন্য জোনের হাবে | allowed; allowed; 42501 |
| Matrix `needed` (দুটি চাহিদা ৩+২) → একটি পূরণ হলে | ৫ → ৩ |
| Staff: নিজ হাব (বিদ্যমান নকশা: হাবের যেকোনো কর্মী চাইতে পারেন) / অন্য হাব | allowed / 42501 |

Production-এ এই ত্রুটি এখনো আছে (কিছু প্রয়োগ হয়নি) — Owner অনুমোদিত migration প্রয়োগে ঠিক হবে।
