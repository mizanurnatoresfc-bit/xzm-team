# EM-04B — Dynamic Employee Profile & Universal Company Format

তারিখ ২৯ নভেম্বর ২০২৬ (Asia/Dhaka)। Branch `claude/em-04b-dynamic-profile-formats` (#244-এর ওপর stacked), **PR #246**। Status **REVIEW — Staging-এ প্রয়োগ ও DEMO end-to-end সম্পন্ন**। Migration `20261129000400_em04b_dynamic_profile_formats.sql`, test `…_em04b_dynamic_profile_formats.sql` (৫৫ assertion)। **Owner অনুমোদন (২০২৬-১১-২৯): PR #246-এর Staging Migration। Production-এ কিছু প্রয়োগ হয়নি; Frontend ছোঁয়া হয়নি।**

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

## ৭. Staging প্রয়োগ ও DEMO end-to-end (Owner অনুমোদিত)

**প্রয়োগ** (`xzm-team-staging`, `mbpjvqeizwjjsvnbjerb`): `em04_company_format_actions`, `em04b_dynamic_profile_formats`, `em04b_access_contract_manage_flags` — তিনটিই সফল। প্রয়োগের পর read-only যাচাই: সব ফাংশন/ট্রিগার/policy আছে, পুরোনো `pulse_create` সরেছে ও নতুনটি আছে, দুটি patch (`hr_hub_profile_save`, `custom_value_guard`) বসেছে (ফাংশনের মূল অংশ পড়ে নিশ্চিত), বিদ্যমান ৩টি শিটে `action` ও version বসেছে (ID Create → `add_new`, দুটি Transfer → `transfer`; প্রতি action-এ একটি `is_default`), ৩টি version ব্যাকফিল, অনুমতি floor বসেছে। আংশিক কিছু নেই।

**পদ্ধতি:** সব পরীক্ষা আসল DEMO লগইনের সেশনে (Zonal `2@`, Manager `3@`, Staff `4@`, Rider `5@`; হাব `DEMO-HUB`, একই জোনের `DEMO-HUB-2`, অন্য জোনের `DEMO-HUB-3`) এমন `DO` ব্লকে চালানো, যা শেষে ইচ্ছাকৃত exception দিয়ে rollback হয় — যাচাই করা হয়েছে staging-এ কোনো পরীক্ষার ডেটা নেই (probe ঘর/শিট/প্রশ্ন/মান ০; শিট ৩, version ৩, ঘর ২)।

| # | পরীক্ষা | ফল |
|---|---|---|
| 1 | Zonal: Staff-only বাংলা+ইংরেজি text ঘর; dropdown, number, date ঘর | ok ×৪ |
| 2 | ডুপ্লিকেট: "Blood group", "Mobile Number", "জন্ম তারিখ" | 23505 ×৩ |
| 3 | অন্য জোনের ঘর বানানো | 42501 |
| 4 | `profile_field_match`: Mobile / রক্তের গ্রুপ / Due check / অজানা | `mobile` / `custom` / `due_check` / null |
| 5 | সংবেদনশীল ঘর (view/edit permission সহ) বানানো | ok |
| 6 | জোন-ফরমেট (staff source, `action=employee_list`, `input:reason` কলাম) | v1 |
| 7 | কলাম যোগ → v2; অপরিবর্তিত সেভ → v2 থাকে; ইতিহাস ২টি; `company_sheet_restore(v1)` → v3, কলাম ৫ | ok |
| 8 | মালিক বদল / কোম্পানি-ব্যাপী শিট বদল / নতুন কোম্পানি-ব্যাপী / অন্য জোনের শিট | 22023 / ০ সারি / 42501 / 42501 |
| 9 | ফাঁক শনাক্ত: ডেটা না থাকা কর্মীর `cf:due_check` auto-fill-এ নেই | false |
| 10 | হাবে সংগ্রহ (Staff-only ঘর, required): লক্ষ্য | ২ (Staff ও Rider; Official Manager বাদ) |
| 11 | নির্বাচিত ২ জনকে জিজ্ঞাসা | ২ লক্ষ্য |
| 12 | অন্য জোনের ব্যক্তিকে বেছে নেওয়া / ডকুমেন্ট-ছবির ঘর পপআপে | 22023 / 22023 |
| 13 | Staff পপআপ: ঘর `due_check`, ধরন `text`, required, প্রশ্ন ২ | ok |
| 14 | Staff উত্তর (text; dropdown label "L") → পপআপ ০ | ok → `l` (মান) |
| 15 | Staff নিজের প্রোফাইল (সংখ্যা); ভুল সংখ্যা / সহকর্মীর / সংবেদনশীল ঘর | ok / 22023 / 42501 / 42501 |
| 16 | Staff: কোম্পানি ফরমেট শিট/ইতিহাস/লেআউট; export / sheet-people / register | ০ / ০ / ০; 42501 ×৩ |
| 17 | Staff: ঘর বানানো / সংগ্রহ শুরু / restore | 42501 / 42501 / P0002 |
| 18 | Manager: শিট ও ইতিহাস | ০ / ০ |
| 19 | Manager নিজ হাবের রাইডারের প্রোফাইল পূরণ; অন্য হাব; নিজের (Official) রেকর্ডে Staff-only ঘর; খালি মান | ok / 42501 / P0001 / ok (মোছে না) |
| 20 | Manager: ঘর বানানো / সংগ্রহ / সংগ্রহের তালিকা / export / সংবেদনশীল ঘর | 42501 ×৫ |
| 21 | Zonal auto fill: Staff `Cleared`, Rider `Pending 500` (Manager-এর পূরণ), dropdown `l`, সংখ্যা `number` | ok |
| 22 | একই ঘর আবার জিজ্ঞাসা: লক্ষ্য | ০ (সবার আছে) |
| 23 | প্রথম সংগ্রহের ফল | Staff = `profile` (প্রশ্নে মানের কপি নেই) |
| 24 | অন্য জোনের কর্মী `SEC-DEMO-HUB-3`: কোম্পানি-ফাইলে / প্রোফাইল পূরণ | ফেরে না / 42501 |
| 25 | সংবেদনশীল ঘর Zonal পূরণ (compensation অধিকার নেই) | 42501 |
| 26 | **Format Only** (auto fill + `input:reason` + লেআউট পড়া): ১৪ টেবিল/গণনার MD5 আগে ও পরে | **অপরিবর্তিত** |
| 27 | Regression: ৪ লগইন × ৩১ পরীক্ষা (হাজিরা, ছুটি, duty, রুট, sorting, cash, বেতন, issues, office, গাড়ি, ইতিহাস, অনুরোধ, রেকর্ড, referral, notifications, মেনু, গণনা ইত্যাদি) | **১২৪, ব্যর্থ ০** |
| 28 | EM-04 পুনর্যাচাই: Manager `hr_join_form` ok, layout ০, export 42501, exit অনুরোধ ok; Zonal export ok, অনুমোদন → কর্মী `resigned`, রেকর্ড-ফাইল ০ → ১ (Manager ০) | ok |
| 29 | Contract flags (নিচে §৮): Zonal সব `true`; Manager শুধু `edit_profile`; Staff/Rider সব `false` | ok |

## ৮. Frontend-এর চূড়ান্ত RPC/API Contract

সব কল authenticated; দৃশ্যমানতা ও scope সার্ভার প্রয়োগ করে; frontend অনুমতির নাম অনুমান করবে না — প্রথমে `employee_mgmt_access()`।

**৮.১ প্রবেশ — `employee_mgmt_access() → jsonb`**
`can.manage_formats` (জোনের ফরমেট বানানো/বদলানো), `can.manage_fields` (প্রোফাইল ঘর বানানো), `can.collect_data` (তথ্য সংগ্রহ), `can.company_format` (ফরমেট দেখা ও ফাইল বানানো), `can.edit_profile` (অন্যের প্রোফাইল পূরণ/সংশোধন — **নিজের প্রোফাইল সবসময় পূরণযোগ্য, flag-নির্ভর নয়**)। বাকি flag: EM-02 contract।

**৮.২ ফরমেট (টেবিল সরাসরি, RLS-সুরক্ষিত)**
- তালিকা: `company_sheets?archived_at=is.null&order=sort_order` — কোম্পানি-ব্যাপী (`zone_id` null) ও নিজ জোনের। নির্বাচন: জোনের `is_default` আগে, নইলে কোম্পানি-ব্যাপীর, `action` অনুযায়ী (`add_new|active|inactive|transfer|employee_list|custom`)। নাম-regex নয়।
- বানানো/বদলানো: `insert/update company_sheets {zone_id, name, name_bn, source: 'staff'|'requests', kind (requests হলে), action, title, title_at, columns[], file_name, is_default}`; Zonal-এর জন্য `zone_id` = নিজ জোন (অন্য জোন/null → 42501)। কলাম `{head, group?, src, w?, type?, options?}`; `src` একটি বা `|`-এ একাধিক: `sl`, `blank`, `ref`, `emp:<field>`, `emp:cf:<code>`, `doc:<type>`, `req:<key>`, `req.no|date|status|result|note|decision|hub`, `input:<key>` (ফাইল বানানোর সময় টাইপ), `fixed:<text>` (সবশেষে)।
- ইতিহাস: `company_sheet_versions?sheet_id=eq.<id>&order=version.desc` (`snapshot`, `note`, `created_at`); পুরোনোটি চালু: `rpc company_sheet_restore {p_sheet, p_version, p_note?} → নতুন version`।
- Excel নমুনা আপলোড/ম্যাপিং/Preview: ক্লায়েন্টে (`sheetRead`, `guessSrc`); কলামের শিরোনাম মিলান `rpc profile_field_match {p_text} → {kind:'standard'|'custom', code, label} | null`। null হলে "প্রোফাইলে নেই" → নতুন ঘর প্রস্তাব; `standard` হলে `emp:<code>`, `custom` হলে `emp:cf:<code>`।
- নতুন-ফর্ম ইনপুট: শিটের `input:<key>` কলামগুলো থেকে (লেবেল = কলামের `head`, `type`/`options` ঐচ্ছিক)। **Zonal-এর জন্য "➕ ফর্মে নতুন ঘর বানান" (global অনুরোধ-ফর্ম বদল) ব্যবহার নয়।**

**৮.৩ ফাইল বানানো (Universal Auto Fill)**
`rpc hr_sheet_people {p_ids uuid[], p_fields text[]} → {employee_id: {field: value}}` — `p_fields` = কলামের `emp:`/`doc:` অংশ (`cf:<code>` ঘরসহ); যে ঘরের মান নেই সেই key ফেরে না (= অনুপস্থিত তথ্য)। সংবেদনশীল ঘর অনুমতি ছাড়া ফাঁকা; অন্য জোন/অন্য Zonal ম্যানেজারের প্রোফাইল ফেরে না। সর্বোচ্চ ৫০০০ জন। Staff-ভিত্তিক তালিকা: `rpc hr_export_rows`। পরিবর্তন-রেজিস্টার (পুরোনো/নতুন হাব, কারণ): `rpc hr_change_register {p_zone, p_from, p_to}`। **Format Only-তে এর বাইরে কোনো লেখার কল নয়** (EM-04 audit §২)।

**৮.৪ প্রোফাইল ঘর (Dynamic Profile)**
- ঘর পড়া: `employee_custom_fields?archived_at=is.null` (নিজ জোন + কোম্পানি-ব্যাপী); ঘর দেখাবেন কর্মীর শ্রেণি (`positions.employee_category`) ∈ ঘরের `applies_to` হলে। ধরন: `text,textarea,number,date,dropdown,multi_select,checkbox,photo,document,signature,employee_ref,hub_ref`।
- বানানো: `insert employee_custom_fields {section_id, code, label, label_bn, field_type, zone_id (Zonal: নিজ জোন), applies_to[], options[], validation{}, is_required (শুধু কোম্পানি-ব্যাপীতে), view_permission?, edit_permission?}`। ডুপ্লিকেট → **23505**, বার্তায় বিদ্যমান ঘরের নাম/কোড (সেটি ব্যবহার করুন)।
- মান পড়া: `employee_custom_field_values` (RLS) বা `hr_sheet_people`। মান লেখা: **`rpc hr_hub_profile_save {p_employee, p: {<code>: "<text>"}}`** — যেকোনো সক্রিয় ঘর, সংখ্যা/তারিখ/তালিকার label→মান রূপান্তর সার্ভারে; খালি মান কিছু মোছে না; ভুল মান **22023**; অপ্রযোজ্য কর্মী **P0001**; অনুমতি নেই **42501**। কে: কর্মী নিজের, Manager নিজ হাবের (`edit_profile`), Zonal নিজ জোনের। `edit_permission`/`view_permission` যুক্ত ঘর কর্মী নিজে পূরণ করতে পারেন না। ডকুমেন্ট/ছবি/স্বাক্ষর: বিদ্যমান আপলোড পথে।

**৮.৫ Smart Data Collection (Pulse)**
- শুরু: `rpc pulse_create {p_zone, p_field uuid, p_hubs uuid[] = {}, p_positions uuid[] = {}, p_employees uuid[] = {}, p_title? , p_body?, p_closes date?, p_required bool = false} → id`। (ফাঁকা লক্ষ্য = জোনের সবাই; ফাঁকা `p_title` = ঘরের নাম।) 42501 অনুমতি/অন্য জোনের ঘর; 22023 অন্য জোনের হাব/ব্যক্তি, ডকুমেন্ট-ছবি ঘর।
- তালিকা/ফল: `rpc pulse_list {p_zone}` (`targets`, `answered`, `field_id`, `required`), `rpc pulse_results {p_id}` (কে উত্তর দিল; `note='profile'`), বন্ধ: `rpc pulse_close {p_id}`।
- কর্মীর পপআপ: `rpc pulse_mine() → [{id, title, body, kind:'field', required, field:{code,label,label_bn,type,options,validation}, closes_at, from}]` — ঘরের ধরন অনুযায়ী ইনপুট দেখান; উত্তর `rpc pulse_answer {p_id, p_answer: "<text>"}` → মান প্রোফাইলে একবার লেখা হয়; উত্তর না দেওয়া পর্যন্ত প্রতিবার অ্যাপ খুললে ফিরে আসে (বিদ্যমান reminder) + সৃষ্টির সময় notification। multi_select: কমা-বিভক্ত; checkbox: `true|false`।
- সংগ্রহের লক্ষ্য থেকে বাদ: যাঁর ঘর প্রযোজ্য নয়, ও যাঁর মান আগে থেকেই আছে (একই তথ্য বারবার নয়)।

**৮.৬ ত্রুটি কোড:** 42501 অনুমতি/স্কোপ; 23505 ডুপ্লিকেট ঘর/নাম; 22023 অবৈধ মান/লক্ষ্য/মালিক বদল; P0001 অপ্রযোজ্য ঘর; P0002 পাওয়া যায়নি। বাংলা বার্তা frontend-এ বসান; সার্ভারের বার্তা ইংরেজি।

## ৯. Local পরীক্ষা
১০২ ফাইল, ৩,০৮২ assertion, ০ failing (EM-04: ১০১ / ৩,০২৭)। EM-04B test ৫৫ assertion। Migration দ্বিতীয়বার চালালেও ত্রুটি নেই। Production-এ read-only: দুটি patch-মার্কার আছে, তাই প্রযোজ্য।

## ১০. বাকি / Blocker
- **Production:** Owner অনুমোদন ছাড়া নয়; প্রয়োগের আগে `manager`/`zonal_manager` রোলের grant-গুলো ও EM-04B-র ঘর-অনুমতি পর্যালোচনা।
- **Frontend (ChatGPT Work):** উপরের §৮ অনুযায়ী UI; PR #243 `dirty` (base #242 এগিয়েছে) — ওদের দিক থেকে base merge।
- `hr_make_record_file` (অনুমোদনের স্থায়ী রেকর্ড) অভ্যন্তরীণ আর্কাইভ, `employee_formats`-ভিত্তিক — কোম্পানি ফাইল সবসময় `company_sheets` থেকে। (এটিকেও `company_sheets`-ভিত্তিক করা আলাদা সিদ্ধান্ত, এই PR-এ নয়।)
- Active/Inactive-এর কোম্পানি নমুনা: Zonal এখন নিজেই আপলোড করে বানাতে পারবেন (সার্ভার প্রস্তুত); কোম্পানির আসল নমুনা এখনও আসেনি।
- Pulse-এর reminder "অ্যাপ খুললেই ফিরে আসে" + সৃষ্টির notification; আলাদা নির্ধারিত-সময়ের reminder নেই (নতুন ব্যবস্থা বানানো হয়নি)।

## ১১. Frontend (EM-05) — §৮ contract অনুযায়ী বাস্তবায়িত

| §৮ | UI |
|---|---|
| ৮.১ access | `useEmployeeManagement()` — `manage_formats`, `manage_fields`, `collect_data`, `company_format` দিয়ে পেজ/বাটন গেট |
| ৮.২ ফরমেট | `FormatEditor` (Format Studio, `/app/employee/formats`): নমুনা Excel → `learnLayout` → `profile_field_match` → "প্রোফাইলে নেই" হলে নতুন ঘর / টাইপ / খালি; action + default + জোন; ভার্সন ও restore |
| ৮.৩ ফাইল | `CompanyFormatDialog`: কর্মী বাছাই → `pickSheet(action, zone)` → `hr_sheet_people` → মিসিং চিহ্ন → টাইপ ইনপুট → প্রিভিউ → Excel/Text/PDF; মোড B শুধু ফাইল (শুধু পড়া), A শুধু কাজ, C কাজ+ফাইল (বিদ্যমান `hr_transfer_employee` / `hr_change_status`) |
| ৮.৪ প্রোফাইল ঘর | `FieldSettings` (কার্ড, Staff/Official, ডুপ্লিকেট আটকানো), `ProfileFill` + `ExtraFields` → `hr_hub_profile_save`, `BoxInput` |
| ৮.৫ সংগ্রহ | `CollectDataDialog` → `pulse_create`; `PulsePopup` → `pulse_answer` (ঘরের ধরন অনুযায়ী ইনপুট); `PulsePanel` ফল |
| Manager / Zonal পেজ | অনুমোদিত নকশা; `hr_join_form`; "লোক সেট" = `mp_submit` + `mp_decide`; "আমার লোক" Team পেজ থেকে বাদ |

পুরোনো রিকুয়েস্ট-ভিত্তিক সিড ফরমেট কর্মী-ভিত্তিক ফাইলে ব্যবহার হলে `asPeopleSheet` সেগুলোর `req:` ঘর প্রোফাইলের তথ্য (পুরোনো হাব, নাম, আইডি) বা টাইপ ইনপুটে (নতুন হাব, কারণ, তারিখ) রূপান্তর করে — ফরমেট বদলানোর দরকার নেই।
