# EM-02 — HR Removal & Employee Management Restructure (Backend)

তারিখ ২৯ নভেম্বর ২০২৬ (Asia/Dhaka)। ভিত্তি: GitHub `main` `7fd9edd`, [EM-01 Master Audit](EM-01_EMPLOYEE_MANAGEMENT_MASTER_AUDIT.md) (PR #241)। Status **REVIEW** (draft PR)। Production-এ কিছু প্রয়োগ করা হয়নি; production/staging-এ শুধু SELECT চালানো হয়েছে।

Migration: `supabase/migrations/20261129000100_em02_employee_management.sql` (additive, idempotent)। Test: `supabase/tests/99zzz…_em02_employee_management.sql` (৪৫ assertion)।

## ১. কী বদলাল

| # | বিষয় | কীভাবে | বিদ্যমান ফাংশন/ডাটা |
|---|---|---|---|
| 1 | Staff / Official শ্রেণি | `positions.employee_category` (`staff` ডিফল্ট \| `official`)। কর্মী = বর্তমান পদের শ্রেণি। Backfill: `MANAGER, ASSISTANTMAN, ASSTMANAGER, DATAENTRY, HUBCC, ZONALMANAGER` এবং `level` zone/head_office = official; বাকি সব staff। শুধু ডিফল্টে থাকা সারি ছোঁয়া হয়, তাই মালিকের হাতে বদলানো পদ বদলায় না। Login role বা নামের অংশ দিয়ে শ্রেণি ঠিক হয় না। | কোনো কলাম/সারি সরেনি। |
| 2 | Company Format = Zonal | নতুন permission `hr.company_format.view`। `employee_formats` ও `company_sheets`-এর read policy এখন `private.can_company_format()` (Super Admin বা `hr.company_format.view` / `hr.profile_field.configure` / `hr.request.configure` কোথাও আছে)। `hr_export_rows` ও `hr_sheet_people` একই নামে gate-সহ wrapper; আসল কাজ `private.*_core`-তে (authenticated-এর EXECUTE নেই)। রেকর্ড-ফাইলের মতো server-side ডাকগুলো সরাসরি core ডাকে, তাই অনুমোদন প্রবাহ ভাঙে না। `admin, head_office_manager, hr_manager, zonal_manager` রোল আগের মতো পায়; Staff/Manager পায় না। | `hr_request_formats` (অনুরোধের ফরম) পড়া যায়, কারণ Manager-এর request flow লাগে; এতে company layout নেই। |
| 3 | Access contract | `public.employee_mgmt_access()` — permission থেকে হিসাব করা: `view` (staff/manager/zonal), `pages` (staff_self, manager_staff/official, zonal_staff/official), `scope` (global, zone_ids, hub_ids, hubs[]), `can` (১৪টি action flag)। প্রতিটি flag সংশ্লিষ্ট RPC-র নিজস্ব gate প্রতিফলিত করে। | নতুন একমাত্র সার্বিক ফাংশন। |
| 4 | আমার লোক — যেকোনো হাব | `referral_prospects.target_hub_id` (nullable, FK, যেকোনো সক্রিয় হাব)। গন্তব্য হাবের ম্যানেজার (`hr.referral.view` সেই হাবে) এন্ট্রি দেখেন, বদলাতে পারেন না। referrer ও এলাকার ম্যানেজারের পুরোনো দৃশ্যমানতা অপরিবর্তিত। "আমার লোক দেওয়া" (`ref_zone_hubs`, `hr_reference_many`, অনুমোদন) অক্ষত। | আগের এন্ট্রিতে `target_hub_id` null। |
| 5 | HR লেবেল | রোল `hr_manager` → "Employee Management Admin / কর্মী ব্যবস্থাপনা অ্যাডমিন" (code অপরিবর্তিত)। নতুন অনুরোধ নম্বর `EM-00001…` (পুরোনো `HR-…` থাকে)। ৬টি ফাংশনের ব্যবহারকারী-দৃশ্য বার্তা থেকে "HR" শব্দ সরানো। | Permission key `hr.*`, ফাংশন `hr_*`, টেবিল, system_settings key, audit `module='hr'` — সব অক্ষত (compat)। |

## ২. HR → Employee Management স্থানান্তর মানচিত্র

| পুরোনো (HR) | নতুন গন্তব্য | অবস্থা |
|---|---|---|
| `hr_manager` রোল | Employee Management Admin (লেবেল) | code রাখা; production-এ এই রোল নেই (read-only যাচাই) |
| `hr.*` permission (৫৩ + নতুন ১) | একই key; UI-তে "এইচআর" গ্রুপ EM-03-এ Employee Management নামে | key বদলানো হয়নি — RLS/RPC ভাঙত |
| `hr_change_status`, `hr_transfer_employee`, `hr_staff_transfer`, `hr_remove_wrong_entry`, `hr_archive_employee`, `hr_staff_join_request`, `hr_staff_leave_request`, `hr_request_*`, `hr_reference_*`, `hr_export_rows`, `hr_sheet_people` | Zonal/Manager Employee পেজের action | সব আছে; শুধু উপরের দুটোয় Company Format gate |
| `hr_requests` / `hr_record_files` / `hr_request_events` | অনুরোধ ইনবক্স ও রেকর্ড (EM-03-এ পেজের ভেতরে) | অক্ষত |
| `/app/hr/*` route, menu গ্রুপ | EM-03 (frontend) | production `role_dashboards` (৪) ও `position_menu_access` (৫৩)-এ `/app/hr`, `/app/hub/team`, `/app/manager/staff`, `/app/zonal/staff`, `hr-records` লিংক **০টি** — migration লাগবে না |

## ৩. ভূমিকা অনুযায়ী ফল (test দিয়ে প্রমাণিত)

| ভূমিকা | `view` | pages | scope | Company Format |
|---|---|---|---|---|
| Staff Employee | `staff` | `staff_self` | শুধু নিজের সারি | ❌ (layout, export, sheet সব 42501/০ সারি) |
| Manager | `manager` | `manager_staff`, `manager_official` | নিজ হাব | ❌; request-ভিত্তিক new/exit; transfer/decide/delete ❌ |
| Zonal Manager | `zonal` | `zonal_staff`, `zonal_official` | নিজ জোনের সব হাব, global নয় | ✅ |
| Super Admin | `zonal` | সবই | global | ✅ |
| প্রোফাইল ছাড়া লগইন | `staff` | কিছু নেই | — | ❌ |

## ৪. Production পূর্বশর্ত (পর্যবেক্ষণ, read-only, ২৯ নভেম্বর)

1. **Role baseline drift:** production-এ role `manager` (৯ জন) permission ১০টি — `hr.employee.view`, `hr.request.create`, `hr.application.create` নেই; `zonal_manager` (১ জন) ৬টি — `hr.employee.view`, `hr.transfer.edit`, `hr.request.approve` ইত্যাদি নেই। রিপোতে seed-এ `hub_manager`/`zonal_manager`-এর ২২/২৬টি `hr.*` আছে। অর্থাৎ নতুন পেজের Backend কোড তৈরি, কিন্তু production-এ Manager/Zonal পেজ ডেটা দেখাবে না যতক্ষণ না role baseline মেলানো হয় (R-003/XZM-006C-এর পরিসর)। **EM-02-এ কোনো grant প্রসারিত করা হয়নি; EM-02A (`20261129000200`) add-only permission floor দিয়ে এটি ঠিক করে** — [EM-02A audit](EM-02A_PERMISSION_FIX_STAGING_VERIFICATION.md)। Production-এ প্রয়োগ Owner অনুমোদনের অপেক্ষায়।
2. **Zonal Company Format:** migration `zonal_manager` রোলে `hr.company_format.view` যোগ করে, তাই বর্তমান Zonal ব্যবহারকারী Company Format হারান না।
3. Migration-এর সব নির্ভরশীল object production-এ আছে (যাচাই): `hr_export_rows`, `hr_sheet_people`, `private.has_permission_anywhere`, `private.hub_zone`, `private.prospect_guard`, policy `formats_read/company_sheets_read/prospects_read`, `hubs.status`, `positions.level`। না থাকলে migration transaction-এ থেমে যায়, আংশিক প্রয়োগ হয় না।
4. Production পদ (১২টি, কর্মী ১১৮): staff ৯৭ (Commission Rider ৫১, Sorting+Loader ৩২, Auto Driver ৬, Driver ৩, Helper ৩, Security Guard ২), official ২১ (Manager ৮, Data Entry ৭, Assistant Manager ৫, Hub CC ১)। কোনো পদ অশ্রেণিভুক্ত নেই।

## ৫. EM-03 (Frontend) হ্যান্ডঅফ

- শুরুতে `supabase.rpc('employee_mgmt_access')` ডাকুন; পেজ/অ্যাকশন এর `pages`/`can` থেকে দেখান — `can('hr.…')` অনুমান বা role-নাম নয়।
- তালিকা: `employees` থেকে `positions!inner(employee_category)` embed + `employee_category=eq.staff|official` ফিল্টার (RLS স্কোপ ঠিক রাখে)। নতুন list RPC নেই।
- Manager request flow: `hr_staff_join_request`, `hr_staff_leave_request`, `hr_request_inbox`। Zonal: `hr_request_decide`, `hr_staff_transfer`, `hr_transfer_employee`, `hr_change_status`, `hr_remove_wrong_entry`। Company Format UI শুধু `can.company_format` হলে; Staff/Manager UI-তে export/format বোতাম নেই।
- Prospect এন্ট্রিতে `target_hub_id` পাঠান (`ref_zone_hubs` থেকে হাব, বা সব সক্রিয় হাব)।
- UI থেকে সরাবেন: "এইচআর" মেনু গ্রুপ/লেবেল, `/app/hr/*`, `/app/hub/team`, `/app/manager/staff`, `/app/zonal/staff` (canonical-এ redirect; query/hash রাখুন), `accessCatalog.ts`-এর "স্টাফ ও এইচআর"। `lib/staffAdmin.ts` ও `lib/companySheet.ts` এখন Staff/Manager-এ ০ সারি/42501 পাবে — error handling লাগবে।
- Mobile UI ChatGPT Work-এর কাজের সঙ্গে সংঘাত এড়াতে কোনো frontend ফাইল এই PR-এ ছোঁয়া হয়নি।

## ৬. মালিকের সিদ্ধান্ত বাকি

1. **Hub CC = Official?** অনুমান (Data Entry-র মতো অফিস-ডেস্ক পদ)। ভুল হলে একটি `update positions set employee_category='staff' where code='HUBCC'`।
2. ~~Production role baseline~~ — EM-02A-তে প্রস্তাবিত ও staging-এ যাচাইকৃত; production প্রয়োগে Owner অনুমোদন লাগবে।
3. অবশিষ্ট ইংরেজি অভ্যন্তরীণ কমেন্ট/audit `module='hr'` ও `system_settings` key (`hr.*`) নাম রাখা হবে কিনা — ব্যবহারকারীর চোখে পড়ে না, বদলালে migration ঝুঁকি।

## ৭. Rollout ও Rollback

- Apply: staging-এ আগে (`apply_migration`), `employee_mgmt_access()` ও Company Format denial সাইন-ইন role দিয়ে যাচাই, তারপর মালিকের অনুমোদনে production। **অনুমোদন ছাড়া production release নয়।**
- Rollback: migration ফাইলের নিচের মন্তব্য — policy ফেরত, wrapper মুছে core ফাংশন public-এ ফেরত, নতুন ফাংশন ও কলাম বাদ (ডাটা মোছা লাগে না)।
