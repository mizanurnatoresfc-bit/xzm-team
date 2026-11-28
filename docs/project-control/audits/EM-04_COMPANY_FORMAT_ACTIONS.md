# EM-04 — Company Format & Employee Action Management (Backend)

তারিখ ২৯ নভেম্বর ২০২৬ (Asia/Dhaka)। Branch `claude/em-04-company-format-actions`, PR #244 (stacked on #242)। Status **REVIEW (WIP)**। Migration `20261129000300_em04_company_format_actions.sql`, test `…_em04_company_format_actions.sql` (৪৮ assertion)। **Staging apply ও DEMO যাচাই বাকি; production-এ কিছু প্রয়োগ হয়নি।**

## ১. বিদ্যমান ফরমেট ব্যবস্থার যাচাই (কোনটা কী)

| ব্যবস্থা | কাজ | কে পড়ে/লেখে (EM-04-এর পর) |
|---|---|---|
| `employee_formats` | জোনের স্টাফ-ফরম্যাট: কোন ঘর আছে। (ক) নতুন-স্টাফ অনুরোধের ফর্মের ঘর ঠিক করে, (খ) রেকর্ড-ফাইলের কলাম ঠিক করে, (গ) স্টাফ-তালিকা এক্সপোর্ট | পড়া: Company Format ধারক, **নিজ জোনের** বা কোম্পানি-ব্যাপী। লেখা: `hr.profile_field.configure` (জোন অনুযায়ী)। Manager ফর্মের ঘর পায় `hr_join_form(hub)` থেকে, layout পড়ে না। |
| `hr_request_formats` | অনুরোধের ফর্ম (id_create / id_transfer / id_active / id_inactive / custom): কোন ঘর ভরতে হয় | সবাই পড়ে (ফর্মের ঘর মাত্র, layout নয়)। লেখা: `hr.request.configure` |
| `company_sheets` | কোম্পানির নিজস্ব Excel layout: কলাম, শিরোনাম, প্রতিটি কলামের উৎস (`emp:`, `req:`, `doc:`, `ref`, `fixed:`)। সিড: ID Create (কর্মী-রেকর্ড-ভিত্তিক), দুটি Transfer। **Active/Inactive-এর layout নেই** | পড়া: Company Format ধারক। লেখা: `hr.request.configure` |
| `hr_record_files` | অনুমোদিত joining/exit/transfer-এর স্থায়ী রেকর্ড (`employee_formats`-ভিত্তিক কলাম) | Company Format ধারক **এবং** `hr.request.approve` |
| `hr_change_register` | সিস্টেমে হওয়া বদলি/স্ট্যাটাস বদল + চিহ্নিত অনুরোধ — কোম্পানির ফাইলের ফিড | Company Format ধারক |
| `hr_sheet_people`, `hr_export_rows` | কর্মীর তথ্য ভরার (auto-fill) পড়ার ফাংশন; সংবেদনশীল ঘর অনুমতি ছাড়া ফাঁকা; স্কোপ প্রতি সারিতে | Company Format ধারক |

Excel/Text/PDF আউটপুট **ক্লায়েন্টে** তৈরি হয় (`buildSheet` → `downloadSheet`, #243-এ Text ও PDF যোগ)। ব্যাকএন্ড শুধু ডেটা ও অনুমতি দেয়।

## ২. তিন পদ্ধতি (A / B / C) ও বিদ্যমান ফাংশনের মানচিত্র

| কাজ | A. শুধু প্রকৃত পরিবর্তন | B. শুধু কোম্পানি ফরমেট (Format Only) | C. দুটি একসঙ্গে |
|---|---|---|---|
| **Add New** | Manager: `hr_staff_join_request` → Zonal `hr_request_decide`. Zonal সরাসরি: `hr_start_application` → `hr_submit_application` → `hr_approve_application` | নতুন-স্টাফ ফর্মের টাইপ করা তথ্য (`hr_join_form` / `employee_formats` কলামের ঘর) ক্লায়েন্টে pseudo-employee হিসেবে company sheet-এ ভরা। **কোনো ব্যাকএন্ড লেখা নেই; account বা applicant তৈরি হয় না** | A, তারপর নতুন কর্মী দিয়ে ID Create sheet (`hr_sheet_people`) |
| **Active / Inactive** | `hr_change_status` (বা অনুরোধ + `hr_request_decide`) | `hr_sheet_people` (auto-fill) + টাইপ করা কারণ/তারিখ; কোনো লেখা নেই | A-এর আগে `hr_sheet_people` (আগের অবস্থা), A, তারপর `hr_change_register` বা আবার `hr_sheet_people` |
| **Transfer** | `hr_transfer_employee` (বা `hr_staff_transfer`/অনুরোধ) | `hr_sheet_people` (পুরোনো হাব) + গন্তব্য হাব ও তারিখ ক্লায়েন্টে টাইপ | A-এর **আগে** পুরোনো হাব পড়ুন; পরে `hr_change_register` পুরোনো হাব, নতুন হাব, কারণ ধরে রাখে (তাই ফাইল পরে আবার বানানো যায়) |
| **Delete** | `hr_remove_wrong_entry` | — (কোম্পানি ফরমেট নেই) | — |
| **আমার লোক** | EM-02A দেখুন | — | — |

**Format Only-তে অবশ্যই ডাকা যাবে না:** `hr_request_submit`, `hr_request_update`, `hr_staff_join_request`, `hr_staff_leave_request`, `hr_start_application`, `hr_change_status`, `hr_transfer_employee`, `hr_remove_wrong_entry`, `hr_request_decide`। কারণ `hr_request_submit` কর্মীকে ও অনুমোদনকারীদের notification পাঠায়, `hr_staff_join_request` একটি applicant রেকর্ড বানায়। Format Only মানে শুধু এই পড়ার কল: `company_sheets`, `hr_request_formats`, `hubs` (select), `hr_sheet_people`, `hr_export_rows`, `hr_change_register`, `hr_join_form`।

**প্রমাণ:** test শুরুতে ও শেষে employees, sensitive, assignments, status history, profiles, user_roles, role_permissions, overrides, attendance, routes, duties, requests, request events, record files, notifications, applications ও auth users-এর অবস্থা তুলনা করে — Format Only-র পর কিছুই বদলায়নি।

## ৩. EM-02-এর রিগ্রেশন ও বন্ধ হওয়া পাঁচ ফাঁক

1. **Manager-এর "নতুন স্টাফ" ফর্ম ঘর হারাত** (EM-02 `employee_formats` Manager-এর জন্য বন্ধ করেছিল; ফর্মের ঘর সেখান থেকেই আসে) → `hr_join_form(p_hub)`: `{columns:[{field,label,label_bn}]}`, `hr.request.create` বা `hr.application.create` লাগে, layout-এর নাম/আইডি দেখায় না। **Frontend `staffAdmin.formats()`-এর বদলে এটি ডাকবে (StaffList JoinForm)।**
2. অন্য জোনের layout পড়া যেত → জোন-সচেতন।
3. `hr_record_files` শুধু অনুমোদনের অধিকারে পড়া যেত → Company Format-ও লাগে।
4. `hr_change_register` যে কেউ ডাকতে পারত → Company Format ধারক।
5. কোম্পানির ফাইলে অন্য জোনাল ম্যানেজারের প্রোফাইল দেখা যেত (তালিকায় লুকানো) → `can_see_employee_profile` প্রয়োগ।

## ৪. অনুমতি মানচিত্র (শুধু Zonal-এর Company Format)

| সারফেস | Staff | Manager | Zonal (অনুমোদিত) | Super/Admin |
|---|---|---|---|---|
| `hr_sheet_people`, `hr_export_rows`, `hr_change_register` | 42501 | 42501 | ✔ (নিজ জোন) | ✔ |
| `company_sheets`, `employee_formats` পড়া | ০ সারি | ০ সারি | ✔ (অন্য জোনের layout নয়) | ✔ |
| `hr_record_files` | ০ | ০ | ✔ (নিজ জোন) | ✔ |
| `hr_join_form(hub)` | 42501 | ✔ নিজ হাব | ✔ জোনের হাব | ✔ |
| `hr_request_formats` | ✔ (ফর্মের ঘর) | ✔ | ✔ | ✔ |
| NID/জন্মতারিখ ইত্যাদি | ফাঁকা (`hr.employee_sensitive.view` ছাড়া) | একই | একই | ✔ |

## ৫. ভবিষ্যতের তথ্য সংগ্রহ (বিদ্যমান ব্যবস্থা, নতুন কিছু নয়)

কোম্পানি নতুন কলাম চাইলে: (১) Dynamic Field বানান (`employee_custom_fields`, জোনাল `hr.profile_field.configure`); (২) জোনের staff format-এর কলামে `cf:<code>` যোগ করুন — তখন নতুন-স্টাফ ফর্ম নিজে সেই ঘর চায় (`hr_join_form` → `joinFields`) এবং company sheet `emp:cf:<code>` দিয়ে ভরে; (৩) বিদ্যমান কর্মীদের জন্য প্রোফাইল-সম্পূর্ণ করা (`hr_profile_gaps` / `hr_missing_information`, কর্মী নিজে প্রোফাইল ভরেন — তাৎক্ষণিক সেভ) এবং জোনাল Pulse প্রশ্ন (`pulse_create`) মনে করিয়ে দেওয়ার জন্য। একই তথ্য একবারই রাখা হয় (প্রোফাইল ঘরে), sheet বারবার সেখান থেকে ভরে।
**খোলা:** Pulse-এর উত্তর (`pulse_answers`) আপনা-আপনি প্রোফাইল ঘরে যায় না। এই সংযোগ তৈরি করা নতুন scope — মালিকের অনুমোদন ছাড়া করা হয়নি।

## ৬. অনুমোদিত Manager পেজ ডিজাইন (Owner: "দারুন ওকে", ২০২৬-১১-২৯) — EM-03 (ChatGPT Work) জন্য

![Manager Staff Employee page demo](assets/EM-04_manager_staff_page_demo.png)

1. ওপরে ছোট একটি মূল বোতাম "নতুন স্টাফ যোগ" (উচ্চতা ≈৪০)। Zonal-এর পাশে "লোক সেট"।
2. তার নিচে **একটি হাব কার্ড**: শুরুতে "আপনার হাব — হাবের নাম", ডান কোণে "⋯"; ভেতরে সংখ্যাসহ দুটি বোতাম: **লোক লাগবে (জন দরকার)** ও **আবেদন (অপেক্ষায়)**। অপেক্ষমাণ আবেদন কার্ড/ট্যাব এই বোতামে মিলে যায়।
3. পদবির চিপ (সব, প্রতিটি পদ — সংখ্যাসহ), তারপর কর্মীর কার্ড (নাম, আইডি, পদবি ব্যাজ, কল, প্রোফাইল)।
4. "⋯" → "আরও কাজ" শিট: রেফারেন্স তালিকা, অসম্পূর্ণ প্রোফাইল, আগের আবেদনের ইতিহাস। **"আমার লোক" এই পেজে থাকবে না;** ব্যক্তিগত মেনুতেই (আমার নামের কার্ড → আমার লোক)।
5. সংখ্যার উৎস: অপেক্ষমাণ = `hr_requests` (নিজ হাব, id_create/id_inactive, submitted/processing); লোক লাগবে = `hr_hub_post_matrix` `needed` বা `manpower_requests` (approved, `needed − filled`)। নতুন ব্যাকএন্ড লাগে না।
6. "অনুমান": "দুইটা বাটন" = লোক লাগবে + আবেদন; "সক্রিয় স্টাফ" সংখ্যা চিপে ("সব N")। উল্টো চাইলে বদলানো যাবে।

## ৭. বাকি / Blocker

- **Staging apply + DEMO যাচাই:** `apply_migration` Supabase-এর একটি নিশ্চিতকরণে আটকে টাইম-আউট হয়েছে। Migration প্রয়োগ হয়েছে কিনা অজানা; আগে read-only যাচাই করে তারপর প্রয়োগ।
- **Active / Inactive company layout:** কোম্পানির নমুনা ফাইল না পেলে layout বানানো হবে না (EM-01 থেকেই খোলা)।
- **Frontend:** `hr_join_form` গ্রহণ; Format Only-র তিন পদ্ধতির UI; Add New Format Only-তে টাইপ করা তথ্য pseudo-employee হিসেবে sheet-এ — EM-03/ChatGPT Work।
- **Production:** অনুমোদনের অপেক্ষায়; কিছু প্রয়োগ হয়নি।
