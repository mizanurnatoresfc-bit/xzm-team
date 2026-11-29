# EM-04B — Dynamic Employee Profile & Universal Company Format

তারিখ ২৯ নভেম্বর ২০২৬ (Asia/Dhaka)। Branch `claude/em-04b-dynamic-profile-formats` (#244-এর ওপর stacked)। Status **REVIEW (WIP)**। Migration `20261129000400_em04b_dynamic_profile_formats.sql`, test `…_em04b_dynamic_profile_formats.sql` (৫২ assertion)। **Staging-এ EM-04 (`20261129000300`) প্রয়োগ হয়েছে; EM-04B প্রয়োগ আটকে আছে (Supabase নিশ্চিতকরণের অপেক্ষায় টাইম-আউট, কিছু আংশিক প্রয়োগ হয়নি — যাচাইকৃত)। Production-এ কিছু প্রয়োগ হয়নি।**

## মূল নীতি: One Employee Profile — Multiple Company Formats
তথ্য একবার প্রোফাইলে; সব বর্তমান ও ভবিষ্যতের কোম্পানি ফরমেট সেখান থেকে ভরে। নতুন ফরমেট, প্রোফাইল ঘর বা তথ্য সংগ্রহ = **শুধু ডেটা** (বিদ্যমান সারি ও ফাংশন), কোনো commit, migration, developer বা Android update ছাড়াই। (এই migration একবারই সেই সক্ষমতা বসায়।)

## ১. বিদ্যমান ব্যবস্থার যাচাই — কী পুনর্ব্যবহার, কী ফাঁক

| বিদ্যমান | যা আছে | ফাঁক (ঠিক করা হয়েছে) |
|---|---|---|
| `employee_custom_fields` + `_values` (Dynamic/Profile Fields) | ১২ ধরন (text, number, date, dropdown, multi_select, checkbox, textarea, photo, document, signature, employee_ref, hub_ref), বাংলা+ইংরেজি নাম, required, options, validation, view/edit permission, জোন-মালিকানা | Staff/Official প্রযোজ্যতা ছিল না; ডুপ্লিকেট আটকানো ছিল না; **`hr_hub_profile_save` শুধু দুটি হার্ডকোড করা ঘর (`alt_mobile`, `blood_group`) সেভ করত**, নতুন ঘর কেউ পূরণ করতে পারত না |
| `company_sheets` (Company Format) | কলাম, শিরোনাম, উৎস-ম্যাপিং (`emp:`/`req:`/`doc:`/`ref`/`fixed:`), Excel নমুনা পড়ে বানানো (client) | কোম্পানি-ব্যাপী ও শুধু `hr.request.configure` (global) দিয়ে লেখা — জোনাল ম্যানেজার নিজের ফরমেট রাখতে পারতেন না; version ছিল না; "কোন action-এর ফরমেট" নাম-regex দিয়ে ধরা (Add New = নামে "creat"); স্টাফ-তালিকা শিটে টাইপ-করা ইনপুট (কারণ, বকেয়া) বসানো যেত না |
| Pulse (`pulse_*`) | জোনাল প্রশ্ন, হাব/পদবি লক্ষ্য, push notification, উত্তর না দেওয়া পর্যন্ত পপআপ ফিরে আসে | উত্তর প্রোফাইলে যেত না; নির্বাচিত কর্মী লক্ষ্য ছিল না; ঘর-ভিত্তিক প্রশ্ন ছিল না |
| `hr_profile_gaps`, `hr_missing_information` | ID-ready প্রোফাইল ফাঁক | অপরিবর্তিত (নির্দিষ্ট ID-ready তালিকা) |
| `hr_sheet_people` | নির্বাচিত কর্মীর তথ্য auto-fill (`cf:` ঘরসহ, অনুমতি ও গোপনীয়তা মেনে) | অপরিবর্তিত — এটাই Universal Auto Fill |

কোনো নতুন টেবিল-ব্যবস্থা বা duplicate profile/format system বানানো হয়নি; একমাত্র নতুন টেবিল `company_sheet_versions` (ইতিহাস)।

## ২. যা বদলাল (`20261129000400`)

**A. Universal Dynamic Company Format**
- `company_sheets.zone_id` (জোনের নিজস্ব ফরমেট; null = কোম্পানি-ব্যাপী), `version`, `action` (`add_new|active|inactive|transfer|employee_list|custom`), `is_default` (জোন+action প্রতি একটি পছন্দের)। বিদ্যমান শিট নিজের তথ্য থেকে tag হয়েছে (kind → action)।
- লেখা: কোম্পানি-ব্যাপী = আগের মতো `hr.request.configure`; জোনের শিট = `hr.profile_field.configure` (বা configure) **ওই জোনে**। পড়া: কোম্পানি-ব্যাপী + নিজ জোনের, শুধু Company Format ধারক। Staff/Manager কিছু দেখে না।
- **Format Version:** প্রতিটি বিষয়বস্তু-বদল নতুন version (`company_sheet_versions`, শিটের নিজস্ব read নিয়মে); পুরোনোটি `company_sheet_restore(sheet, version, note)` দিয়ে নতুন version হিসেবে চালু; সংরক্ষিত ও অপরিবর্তিত থাকলে version বাড়ে না; শিট অন্য মালিকে সরানো যায় না।
- **`input:<key>` উৎস:** ফাইল বানানোর সময় টাইপ-করা action-specific তথ্য (Transfer Reason, Remove Reason, Due Check, Salary Payment…) যেকোনো ফরমেটে (স্টাফ-তালিকাসহ)। প্রোফাইলে কখনো যায় না। কলামে ঐচ্ছিক `type`/`options`।

**B. Dynamic Employee Profile**
- `employee_custom_fields.applies_to` (staff / official / উভয়)। কর্মী = বর্তমান পদের শ্রেণি; প্রযোজ্য নয় এমন কর্মীর জন্য মান লেখা যায় না।
- **ডুপ্লিকেট নয়:** `profile_field_match(heading)` — স্ট্যান্ডার্ড প্রোফাইল বা বিদ্যমান ঘরের সঙ্গে মেলে কিনা (ইংরেজি ও বাংলা, বিরামচিহ্ন ছাড়া); নতুন ঘর একই তথ্যের হলে ট্রিগার আটকায় এবং বিদ্যমানটি দেখায়। নতুন ফরমেটের কলামের শিরোনাম এই ফাংশনে মিলিয়ে "প্রোফাইলে আছে / নেই" ধরা পড়ে (Smart Detection)।
- জোন-ঘর শুধু ওই জোনের সদস্য ও ভূমিকাধারীরা পড়েন (আগে যে কেউ)।
- সংবেদনশীল ঘর: `view_permission` / `edit_permission` অক্ষুণ্ণ; কর্মী নিজে এমন ঘর পূরণ করতে পারেন না।

**C. এক সেভ পথ:** `hr_hub_profile_save(employee, {code: value})` এখন যেকোনো সক্রিয় ঘর সেভ করে (সংখ্যা/তারিখ/তালিকার label→মান রূপান্তরসহ; খালি মান কিছু মোছে না; ভুল মান 22023)। কর্মী নিজের, Manager নিজ হাবের, Zonal নিজ জোনের। বিদ্যমান ফরম ও নিয়ম অপরিবর্তিত।

**D. Smart Data Collection (Pulse দিয়ে):** `pulse_create(..., p_field, p_employees, p_required)` — একটি প্রোফাইল ঘর বেছে সব কর্মী / নির্দিষ্ট হাব / পদবি / নির্বাচিত কর্মীদের জিজ্ঞাসা। লক্ষ্য থেকে বাদ: যাঁর ঘরটি প্রযোজ্য নয়, ও যাঁর মান আগেই আছে (একই তথ্য বারবার নয়)। notification যায়; কর্মী পপআপে ঘরের ধরনসহ প্রশ্ন পান (`pulse_mine().field`), উত্তর না দেওয়া পর্যন্ত ফিরে আসে (বিদ্যমান reminder); `pulse_answer` মান **একবার প্রোফাইলে** রাখে (প্রশ্নে কপি নয়, `note='profile'`); পরের সব ফরমেটে auto-fill। ডকুমেন্ট/ছবি/স্বাক্ষর পপআপে নয়, প্রোফাইলে আপলোড। কর্মীর নিজের সেভ তাৎক্ষণিক (Owner সিদ্ধান্ত ১৭ নভেম্বর: অনুমোদন নেই); Manager সংশোধন করতে পারেন।

**E. অনুমতি (add-only):** `zonal_manager` += `hr.profile_field.configure`, `zonal.pulse.manage`; Manager (`hub_manager`, `manager`) += `hr.employee_profile.edit` (নিজ হাবের কর্মীর প্রোফাইল পূরণ ও সংশোধন)। Staff কিছু পায় না; EM-02A-র fail-closed পরীক্ষা (Staff/Manager-এ Company Format-এর অনুমতি নয়) অপরিবর্তিত।

## ৩. তথ্যের ধরন আলাদা (Owner §৪)

| ধরন | কোথায় থাকে | কে লেখে | ফরমেটে উৎস |
|---|---|---|---|
| Permanent Profile (নাম, জন্মতারিখ, NID, বাবার নাম…, Dynamic ঘর) | `employees`, `employee_sensitive`, `employee_custom_field_values` | কর্মী নিজে / Manager / Zonal (অনুমতি অনুযায়ী) | `emp:<field>`, `emp:cf:<code>`, `doc:` |
| Current Employee (হাব, পদবি, স্ট্যাটাস) | `employees` + assignments | শুধু প্রকৃত পরিবর্তন (Add/Active/Inactive/Transfer) | `emp:hub_name` ইত্যাদি |
| Action-specific (Transfer/Remove Reason, Due Check, Salary Payment) | **কোথাও সংরক্ষিত নয়** (শুধু ফাইলে); অনুরোধ-ভিত্তিক হলে `hr_requests.data` | ফাইল বানানোর সময় টাইপ | `input:<key>` (Format Only) বা `req:<key>` (অনুরোধ) |

Format Only-র test: action-specific ইনপুটসহ তৈরির আগে-পরে কর্মী, মান, সংবেদনশীল, বদলি/স্ট্যাটাস ইতিহাস, অনুরোধ, রেকর্ড-ফাইল, ঘর, শিট, প্রশ্ন, notification — কিছুই বদলায়নি।

## ৪. মোবাইল-ফার্স্ট নিয়ন্ত্রণ (Zonal), Staff/Manager-এর সীমা

| কাজ | Zonal | Manager | Staff |
|---|---|---|---|
| নিজ জোনের ফরমেট বানানো/বদলানো/version/restore | ✔ | ✘ (দেখে না) | ✘ |
| কোম্পানি-ব্যাপী ফরমেট বদলানো | ✘ (শুধু অনুমতিপ্রাপ্ত admin) | ✘ | ✘ |
| প্রোফাইল ঘর বানানো (নিজ জোন), প্রযোজ্যতা ঠিক | ✔ | ✘ | ✘ |
| তথ্য সংগ্রহ (সব/হাব/পদবি/নির্বাচিত) | ✔ | ✘ | ✘ |
| প্রোফাইল পূরণ ও সংশোধন (নিজ হাব) | ✔ (নিজ জোন) | ✔ (নিজ হাব) | নিজের |
| Company Format, পূর্বরূপ, Excel/Text/PDF | ✔ | ✘ | ✘ |

## ৫. End-to-end (data only) — যা SQL test প্রমাণ করেছে

নতুন ঘর (বাংলা-ইংরেজি, ধরনসহ) → ডুপ্লিকেট ও স্ট্যান্ডার্ড ঘর প্রত্যাখ্যান → নতুন জোন-ফরমেট (version ১) → কলাম বদল (version ২) → পুরোনোটি চালু (version ৩) → কর্মীর ফাঁক শনাক্ত (auto-fill-এ নেই) → হাব+পদবিতে সংগ্রহ (Official বাদ) → কর্মী পপআপে ঘর দেখে ও পূরণ করে → মান প্রোফাইলে একবার → পরের ফরমেটে auto-fill → আবার জিজ্ঞাসায় পূরণকারী বাদ → নির্বাচিত কর্মীদের জিজ্ঞাসা → Manager নিজ হাবের কর্মীর প্রোফাইল পূরণ (অন্য হাব নিষিদ্ধ; Official-এ staff-ঘর নিষিদ্ধ) → সংখ্যা ঘর সংখ্যা হিসেবে সংরক্ষিত → সংবেদনশীল ঘর কর্মী পূরণ করতে পারে না → অন্য জোন কিছু দেখে না। **কোনো DDL বা কোড বদল ছাড়া।**

## ৬. EM-03 Frontend সমন্বয়
- `profile_field_match(heading)` দিয়ে নতুন ফরমেটের কলাম মেলান; "➕ ফর্মে নতুন ঘর বানান" (global অনুরোধ-ফর্ম বদল) Zonal-এর জন্য বদলে কলামে `input:<key>` ব্যবহার করুন।
- ফরমেট বাছাই: `company_sheets` থেকে `action` + `is_default` (নাম-regex নয়; `idCreateFile.ts`-এর হার্ডকোড ফেরত/নাম-অনুমান সরানো যাবে)। জোনের নিজস্ব ফরমেট আগে, না থাকলে কোম্পানি-ব্যাপী।
- নতুন ইনপুট ফর্ম: `input:` কলামগুলো থেকে আপনা-আপনি (শিরোনাম = লেবেল, `type`/`options` ঐচ্ছিক)।
- তথ্য সংগ্রহ UI: `pulse_create(..., p_field, p_employees, p_required)`, `pulse_list`, `pulse_results`; কর্মীর পপআপ `pulse_mine().field` অনুযায়ী ঘরের ধরনের ইনপুট, `pulse_answer(id, মান)`।
- প্রোফাইল পেজ: যেকোনো সক্রিয় ঘর `hr_hub_profile_save` দিয়ে; ঘর দেখাতে কর্মীর শ্রেণি (`positions.employee_category`) ও ঘরের `applies_to` মেলান।
- ফরমেট version: `company_sheet_versions` select, `company_sheet_restore`।
- **PR #243 এখন `dirty`** (base #242-এ নতুন commit আসায় নথিতে সংঘাত); ওটি ChatGPT Work-এর branch, আমি ছুঁইনি — base merge করে সমাধান ওদের দিক থেকে।

## ৭. বাকি / Blocker
- **Staging-এ EM-04B প্রয়োগ ও DEMO end-to-end:** `apply_migration` Supabase-এর একটি নিশ্চিতকরণে আটকে (migration-এ `drop policy / index / function / constraint` আছে, যা Supabase destructive ধরে সম্ভবত)। নিশ্চিতকরণ না পেলে প্রয়োগ হবে না। অবস্থা যাচাইকৃত: EM-04 প্রয়োগ হয়েছে, EM-04B নয়, আংশিক কিছু নেই।
- Pulse উত্তর-থেকে-প্রোফাইল সংযোগ বসেছে (এখানে নতুন scope নয়, Owner-এর নির্দেশ); কিন্তু ডকুমেন্ট/ছবি ঘর পপআপে নয়।
- `hr_make_record_file` (অনুমোদনের স্থায়ী রেকর্ড) এখনও `employee_formats` ও নির্দিষ্ট কলাম-লেজ ব্যবহার করে — এটি অভ্যন্তরীণ আর্কাইভ, "কোম্পানি ফরমেট" নয়; কোম্পানি ফাইল সবসময় `company_sheets` থেকে।
- Active/Inactive-এর কোম্পানি layout নমুনা এখনো আসেনি (এখন Zonal নিজেই বানাতে পারবেন, নমুনা আপলোড করে)।
- Production: Owner অনুমোদন ছাড়া নয়। প্রয়োগে `custom_value_guard`/`hr_hub_profile_save` patch-এর পূর্বশর্ত production-এ read-only যাচাইকৃত (দুটি মার্কারই আছে)।
