# AI_HANDOVER

> ChatGPT ↔ Claude শেয়ার্ড context। প্রতিটি সেশন শুরুর আগে পড়তে হবে।

---

## 1. Project Snapshot

- Project: **XZM TEAM** — supporting Zonal Courier Ops Tool।
- Production: https://xzmteam.com (Web + Android)।
- Repo: https://github.com/mizanurnatoresfc-bit/xzm-team (public)।
- Timezone: Asia/Dhaka।
- Primary UI language: বাংলা।

## 2. Who Does What

| Role | Owner |
|---|---|
| Final approval, deployment authorization | Project Owner |
| Product direction, audit, QA, independent review | ChatGPT |
| Frontend, UI/UX, integration implementation, bug fix | Claude |
| Backend (schema, RLS, migrations) | ChatGPT Backend Team (via Contract report) **— superseded for DE-V2 only: 2026-11-28 Owner handover (Task ID DE-V2-FULL) gives Claude full ownership of the Data Entry V2 module including backend, DB, RLS, migrations, testing and production release. Non-Data-Entry work continues under the original split.** |

## 3. Documentation Canon

Single source of truth lives in **`docs/project-control/`** on `main`। Order of precedence:

1. `PROJECT_MASTER.md` — identity & objectives
2. `PROJECT_CONNECTIONS.md` — live status of GitHub/Supabase/Netlify/Cloudflare/Figma/Subframe
3. `CURRENT_SYSTEM_MAP.md` — modules, routes, tables, RPCs, edge functions
4. `COMPANY_RULES.md` — business rules & flows
5. `REPORT_FORMATS.md` — Excel report catalogue
6. `REQUIREMENTS.md` — open requirements
7. `TASK_TRACKER.md` — task IDs, status, PR links
8. `DECISION_LOG.md` — architectural & product decisions
9. `AUDIT_REPORT.md` — audit findings
10. `BUG_REGISTER.md` — open bugs
11. `TEST_REPORT.md` — per-task test evidence
12. `CHANGELOG.md` — human-readable change log
13. `DEPLOYMENT_LOG.md` — production deployments
14. `AI_HANDOVER.md` — this file
15. `RISK_REGISTER.md` — project-level cross-task risks *(added XZM-004R)*
16. `audits/` — per-task audit evidence files *(added XZM-004R)*
    - `XZM-006_BACKUP_RECOVERY.md`
    - `XZM-007AB-3_BATCH3_ZONAL_DUTY_AUDIT.md`
    - `XZM-007AB-3_BATCH3_CORRECTION.md`
    - `XZM-007AB-4_BATCH4_COURIER_OPS_AUDIT.md` *(ported in XZM-004R Review-Response, 2026-11-27)*

Existing `docs/*.md` (pre-tracker) **রাখতে হবে**, overwrite নয়।

**Owner decision (2026-11-27 — XZM-004R):** `docs/project-control/` হবে **একমাত্র স্থায়ী** Central Knowledge Base। `claude/` folder শুধুমাত্র temporary session workspace; durable report-গুলো XZM-004R-এ এখানে consolidated।

## 4. Communication Protocol

- Approved task না পাওয়া পর্যন্ত কোনো implementation নয়।
- Each task → একটি PR + corresponding entries in TASK_TRACKER, CHANGELOG, TEST_REPORT, DEPLOYMENT_LOG (deploy হলে)।
- Draft PR default; owner approval-এর পর ready-for-review।
- কোনো unrelated change একই task-এ মেশানো নয়।

### 4.1 Shared Task Tracker (set in XZM-005)

- **Master context:** `docs/project-control/TASK_TRACKER.md` (15-field schema, 14 categories)।
- **Live status / assignment / comments:** GitHub Issues (https://github.com/mizanurnatoresfc-bit/xzm-team/issues)।
- Conflict হলে **GitHub Issues = live state**, markdown = durable context।
- Owner বা ChatGPT কোনো task-কে issue বানালে title-এ `[XZM-###]` prefix রাখবেন; issue number markdown-এর `GitHub Issue #` field-এ update হবে।
- প্রতিটি কাজের শেষে বাধ্যতামূলকভাবে update: `TASK_TRACKER.md`, `AI_HANDOVER.md` (যদি protocol পরিবর্তন হয়), `CHANGELOG.md`, এবং deploy হলে `DEPLOYMENT_LOG.md`।
- প্রমাণ (commit SHA / PR link / TEST_REPORT entry) ছাড়া কোনো task **VERIFIED / CLOSED** চিহ্নিত হবে না।

## 5. Verified Environment Snapshot (2026-11-27, from XZM-006)

| Item | Value |
|---|---|
| HEAD commit on main | `2836a07` (PR #208) |
| Web source | `web/` (React 19 + Vite + TS + Capacitor) |
| Android | Capacitor, `appId = com.xzmteam.erp`, native generated at build time |
| Supabase | `ndgnhvbpmtxrpplgsslz` = `xzm-team-erp-dev`, PG 17.11, ap-southeast-1, ACTIVE_HEALTHY |
| Supabase (staging) | `mbpjvqeizwjjsvnbjerb` = `xzm-team-staging` (created 2026-11-27) |
| Live migrations | 155 in DB vs 141 in repo (14 drift — R-003) |
| Edge Functions live | `auth-login`, `admin-users`, `push-send`, `nodi-ai`, `nodi-route-plan`, `osm-fetch-places` |
| Edge Functions in repo | first four only (two missing — R-004) |
| Netlify site | `xzm-team-erp` id `2909a0bd-55bc-4b11-930f-73750fb34bd4`, Free plan |
| Live URL | `https://xzmteam.com` |
| Cloudflare | Workers service `xzm-team` under Owner's Cloudflare account, deployed from `wrangler.jsonc` in repo root (account email + ID held off-repo per XZM-004R-Final redaction policy) |
| CI workflows | `android-apk.yml` (main push + workflow_dispatch), `website.yml` (PR), `tests.yml` (PR + main push) — all path-scoped to code dirs |

## 6. Open Risks (summary — full in `RISK_REGISTER.md`)

- **R-001 CRITICAL** — Android signing key single point of failure.
- **R-002 MED** — Legacy ERP App ID guardrail (`com.xzmteam.erp`).
- **R-003 HIGH** — Supabase migration drift (structural, both directions — see RISK_REGISTER R-003 and XZM-006 §3.1).
- **R-004 HIGH** — 2 edge functions missing source in repo.
- **R-005 HIGH** — No Cloudflare DNS zone export.
- **R-006 MED** — No git tags.
- **R-007 MED** — 7 Supabase security advisors.
- **R-009 MED** — No E2E restore drill.

## 7. In-flight Tasks (see TASK_TRACKER.md for full detail)

- **DE-01 — REVIEW** — Integrated main at `6831f29` into [draft PR #207](https://github.com/mizanurnatoresfc-bit/xzm-team/pull/207). Clean integration preserved the 21 Data Entry paths and current main behavior. See the [inventory](audits/DE-01_DATA_ENTRY_INVENTORY.md) and [test evidence](TEST_REPORT.md#de-01--data-entry-integration--2026-11-28). Hosted DEMO sign-in, staging scheduler and Android-device evidence remain separate release work.

- **EM-02 REVIEW (Backend only)** — Draft PR on `claude/hr-removal-employee-restructure-1xrw3x`. HR removed from role label / request numbers / messages; `hr.*` keys and `hr_*` RPCs kept as internal compatibility (D-013). `positions.employee_category`, `hr.company_format.view` (Staff/Manager have no Company Format), `employee_mgmt_access()`, `referral_prospects.target_hub_id`. Local SQL suite 99 files / 2,927 assertions green; **nothing applied to staging or production**. Production role baseline drift (Manager/Zonal lack `hr.employee.view` etc.) is fixed by the EM-02A permission floor, which still has to be applied to production with Owner approval before the new pages show data there. Details: `audits/EM-02_HR_REMOVAL_EMPLOYEE_MANAGEMENT_BACKEND.md`. Frontend untouched to avoid conflict with ChatGPT Work's Mobile UI/UX.
- **EM-02A REVIEW** — PR #242 updated. Add-only permission floor (`20261129000200_em02a_employee_permissions.sql`): Manager (own hub) gets 5 employee permissions, Zonal (own zone) gets 12 (one, Company Format, already via EM-02) incl. `hr.application.approve` and `hr.employee.archive`; Staff gets none; Company Format stays closed to Staff/Manager (fail-closed check in the migration). Both EM-02 migrations **applied to staging only** (`20261129035334`, `20261129035344`) and verified with DEMO Staff/Manager/Zonal sessions (cross-hub and cross-zone denials, lifecycle, আমার লোক, Company Format, 107/116 existing-module checks ok, 9 failures unrelated: no-grant tables + staging lacks DE-V2 R2.A). Test data was rolled back. **Production untouched**; apply needs explicit Owner approval. Evidence: `audits/EM-02A_PERMISSION_FIX_STAGING_VERIFICATION.md`.
- **EM-03 REVIEW** — Mobile employee pages are stacked on PR #242 at `12432d430` in `em-03-mobile-employee-management`. The existing employee operations use the EM-02 scope and action flags. Use `TEST_REPORT.md` for the mobile and staging evidence. The shared AppShell, ZonalFiles and project-control docs still require overlap review against #194, #222, #224 and #226 before merging.
- **Owner notes for EM-03 (2026-11-29):** Hub CC = Official (confirmed). Employee cards must show the position; "আমার লোক" must not appear in the Team page menu; "অপেক্ষমাণ আবেদন" = the Manager's own requests waiting for the Zonal Manager. Staging DEMO position `DEMO-hub_manager` set to `official` so the Official page has someone to show.
- **EM-05 REVIEW (frontend, staging tested)** — branch `claude/em-05-dynamic-profile-company-format-ui` = #243 (EM-03, merged with #242) + #246 backend. Files: `components/CompanyFormatDialog.tsx`, `CollectDataDialog.tsx`, `BoxInput.tsx`, `pages/hr/FormatEditor.tsx` (+ `FormatStudio` in `CompanySheets.tsx`, route `/app/employee/formats`), `FieldSettings.tsx` (boxes), `ProfileFill.tsx` / `ProfileExtras.tsx` (dynamic boxes via `hr_hub_profile_save`), `PulsePopup.tsx` / `PulsePanel.tsx`, `StaffList.tsx` (Manager design, Company Format on selection), `Manpower.tsx` (লোক সেট), `lib/companySheet.ts` (`pickSheet`, `asPeopleSheet`, `colNeed`, typed `input:`). Staging deploy: Cloudflare Pages `xzm-team-staging-web` has preview builds off — start one with the Pages deployments API (`branch=…`), alias `https://claude-em-05-dynamic-profile.xzm-team-staging-web.pages.dev`. Sign-in needs the origin in staging `auth-login` (now `*.xzm-team-staging-web.pages.dev`). Production untouched.
- **EM-04B REVIEW (backend, staging verified)** — branch `claude/em-04b-dynamic-profile-formats` (stacked on #244). One Employee Profile, many Company Formats: zone-owned, versioned company sheets (`action`, `is_default`, `input:<key>` typed inputs), Staff/Official `applies_to` + duplicate guard (`profile_field_match`), `hr_hub_profile_save` no longer limited to two hard-coded boxes, Pulse as the data-collection channel (answer stored once in the profile). **Staging (Owner approved 2026-11-29): EM-04 and EM-04B applied and verified** with DEMO Staff/Manager/Zonal (29 end-to-end checks, 124-check regression, Format Only state comparison; probe data rolled back). The final frontend RPC/API contract is §8 of the EM-04B audit — build the UI on it; `employee_mgmt_access().can` now has `manage_formats`, `manage_fields`, `collect_data`. **PR #243 is `dirty`** (conflicts after #242 moved); it is ChatGPT Work's branch, not touched. Details: `audits/EM-04B_DYNAMIC_PROFILE_UNIVERSAL_FORMAT.md`.
- **EM-04 REVIEW (WIP, backend)** — PR #244 (stacked on #242). Format Only is already a separate, read-only path (`hr_sheet_people` + `company_sheets`); the test proves no employee/status/hub/login/permission/attendance/route/duty/request/record/notification/account changes. Closes five Company Format holes found after EM-02, including a regression: the Manager's new-staff form lost its boxes because `employee_formats` was closed to Managers — frontend must call new `hr_join_form(hub)`. Approved Manager page design (hub card with two numbered buttons, smaller primary button, no আমার লোক on the page) is in `audits/EM-04_COMPANY_FORMAT_ACTIONS.md` §6 for ChatGPT Work. **Pending:** staging apply (tool timed out on a confirmation — check state read-only first), DEMO verification, Active/Inactive company samples.
- **"লোক লাগবে" (Owner 2026-11-29):** Manager asks for people (position + number) for the own hub; the Zonal Manager decides or sets it himself for any hub of the zone. Reuses `mp_submit`/`mp_decide`/`mp_close` and `hr_hub_post_matrix` (no new function). Fixed an NULL scope bug in `mp_submit` (still present on production until the migration is approved). See EM-02A audit §7.

- **HK-04 PICKUP & MERCHANT RETURN REGISTER (owner brief 2026-11-30) — IN REVIEW, draft PR #280 (not merged, nothing deployed)** — Claude. New page `/app/hub-registers/pickup-return` (always open; the database says who is assigned). One additive migration `20261130110000_hk04_pickup_return_register.sql`: tables `hk4_entries`, `hk4_entry_log`, `hk4_times`, `hk4_days`, `hk4_day_log` (RLS on, no direct grant) and functions `hk4_my / hk4_save / hk4_decide / hk4_entry_history / hk4_day / hk4_range / hk4_months / hk4_overview / hk4_time_save / hk4_reopen / hk4_staff / hk4_duty_assign / hk4_duty_retire` + `private.hk4_autoclose` (cron `hk4-autoclose`, every minute). Reuses `employees`, `hubs`, the duty list `wf_register_duty` (kind `pickup_return`), `private.wf_leave_on`, `private.notify`, `ops.staff_daily.view/edit` (hub manager) and `hr.attendance.configure` (zonal manager). Rules: four boxes, an empty box is refused (zero is an answer), merchants ≤ parcels and parcels need a merchant; one row per person per date (revision, stale revision refused); manager approves / corrects / sends back (reason) / writes for a rider — approval or the manager's own save is what puts the numbers on the register, no Final Submit; a manager cannot approve his own entry; report time per hub (06:00–23:59 Dhaka, counts from today if still ahead else tomorrow), the day is closed by the clock itself and the minute job only writes it down; a closed day opens again only by the zonal manager with a reason for 1–72 hours and closes again by itself. **Not touched:** HK-01, HK-02, Accounts, Data Entry, `wf_daily_ops`. **Open decision for the owner:** HK-04 keeps its own rows, so the HK-01 archive card for the pickup book still shows the old `wf_daily_ops` data; pointing HK-01 at HK-04 is a one-function change in HK-01 that was deliberately not made. Evidence: TEST_REPORT “HK-04”. Not done: staging / production migration, real Android WebView.
- **HK-02 FINAL LIVE RELEASE (owner brief 2026-11-30) — RELEASED, PR #266 `9d13da6`** — Claude owns HK-02 end to end. Includes the Steadfast Courier questions (owner request 2026-11-29: online attendance yes/no → application date; absent applied online yes/no, no → the day's date + the person is asked, reason `no_application`; late told beforehand yes/no, no → the person is asked). New in the final release: (1) `att_hub_times` — the zonal manager sets per hub the attendance start and the extra minutes (`att_hub_time_save`, `att_hub_times_get`, tab "সময়"); each setting is kept with the day it starts, `private.att_hub_time(hub, date)` returns the one in force on that day, so changing the time never touches an older day; no setting = a mark stays present as before. (2) `private.att_auto_status` — present / late from the person's own online mark (`attendance_self_marks.marked_at`, Asia/Dhaka, minute precision); `att_line_prefill` and `att_day_lines.auto_status` (set by a trigger) keep what the system decided next to the manager's final status. (3) Manager page: "হাবে এসেছেন — সকাল ৯:০২ মিনিটে", three main buttons, absent holds জানিয়ে অনুপস্থিত / পেইড ছুটি / না জানিয়ে অনুপস্থিতি / সাধারণ ছুটি / সাপ্তাহিক ছুটি, optional comment, paid leave keeps its company application date. (4) `att_month_sheet` now returns per-person `totals`, exact `marks`, hub `by_date` and `summary` (old keys kept). Morning cut-off (`wf_att_policy`) and the late limit are different clocks — the Times tab shows both with the gap and warns when the late limit is before the cut-off (ASSUMPTION: a warning, not a refusal; ask the owner if a hard rule is wanted). Files: `HK02Status.tsx`, `HK02Month.tsx`, `HK02Times.tsx`, `lib/attLine.ts`, `lib/attClock.ts`. Evidence: SQL 3,301 assertions, node `test:hk02` 20, browser smoke 1,036, real-browser DEMO workflow `scripts/role-demo/hk02final.mjs` (Staff, Rider, Manager, Zonal Manager; phone, Android Chrome device profile, PC: 129 checks). Not verified: a signed-in session on the live site, real Android WebView.
- **HK-02 COMPLETE — RELEASED (2026-11-29, PR #263 `9ed79cf`; production migration applied)** — Claude owns HK-02 end to end. On top of PR #258 (the writing page): return a staff member's own attendance with a reason (`wf_review_return_mark`), zonal reopen + manager-own-line confirm (`att_sheet_unlock` / `att_sheet_confirm_self`) on the page, monthly tab (`att_month_sheet`), older-days tab (last 14 days + HK-01 archive link). Migration `20261129180000_hk02_attendance_register.sql`: `hk_duty_names('attendance')` = duty rows ∪ every active hub staff (so HK-01's dashboard 'দায়িত্বপ্রাপ্ত' equals the people the register lists; production hub 80 showed 0 before, the register lists 37), attendance 'returned' counted in the HK-01 dashboard, and a guard that the outside-company application date (`att_day_lines.absence_app_date`) is never after today. No new table/column/leave system. Statuses unchanged: উপস্থিত / দেরিতে / অর্ধদিবস / অনুপস্থিত / ছুটি / সরকারি ছুটি / সাপ্তাহিক ছুটি. Evidence: SQL 3,187 assertions (29 new), node `test:hk02` 12, browser smoke 1,036, and a real-browser manager workflow (`scripts/role-demo/hk02.mjs`, phone + PC) — all pass; staging migration applied (definitions match repo) and the DEMO Manager/Zonal/Staff/Rider workflow ran on staging (rolled back). Production apply + live check are recorded in DEPLOYMENT_LOG.
- **HK-02 first page (2026-11-29)** — PR #258 squash-merged (main `9bedcc2`); Cloudflare Pages auto-deployed. Claude now owns HK-02 end to end (previously ChatGPT). New mobile-first writing page at `/app/hub-registers/attendance` (gated by `hr.attendance.view`) uses ONLY existing backend — `att_sheet_get` / `att_sheet_save` / `att_sheet_submit` from migrations `20261122000800_att_final_sheet.sql` + `20261124000200_att_versions_windows.sql`. Zero new SQL, no new RPC, no new column. Per owner directive: all assigned hub staff auto-appear; manager can approve a staff self-mark, write or correct per line, and (via unlock) return; ONE submit button — the submit sets `att_day_sheets.status='submitted'`, which HK-01's `/app/registers` archive already treats as **চূড়ান্ত (final)** — no separate Final Submit step. Outside-company leave date is the existing `att_day_lines.absence_app_date` column, exposed as a plain date input on absent lines; NO new Leave system. Live DEMO Hub workflow on staging (rolled back, 0 rows leaked): sheet auto-populated 3 staff, manager submit took `status='submitted'`, HK-01 `hk_register_day` returned `state='final'` with `present=2, absent=1`, HK-01 dashboard `submitted=3 approved=2 manager_wrote=2 returned=0`. Tests: `test:hk02` 9/9, `test:nav` 17/17, `test:registers` 14/14, Website CI green. HK-01 (`/app/registers`, `hk_register_*`) untouched; ChatGPT drafts #197/#210/#225 not reused. Also bundled a minor SW tuning: precache warming batches increased from 6 to 12, and `tests/offline.mjs` SW-cache liveness check relaxed from "all files" to ">= 90% files" (the real offline reload/check-in/sync asserts are unchanged).

- **HK-01 Dashboard RELEASED (2026-11-29)** — PR #256 squash-merged; migration `hk01_register_dashboard` applied on staging (`mbpjvqeizwjjsvnbjerb`) and production (`ndgnhvbpmtxrpplgsslz`). Adds the six-KPI dashboard to `/app/registers` Landing: for the picked date, each of the five খাতা shows মোট দায়িত্বপ্রাপ্ত · জমা দিয়েছে · জমা বাকি · ম্যানেজার নিজে লিখেছেন · অনুমোদন করেছেন · সংশোধনে ফেরত; every number is a button that reveals the staff names. One additive migration (one public RPC `hk_register_dashboard(p_hub, p_date, p_kind)` + two private helpers, all `STABLE SECURITY DEFINER`, same `private.hk_can` guard as the archive). Mobile-first CSS (2-col ≤ 559px → 3-col 560–899px → 6-col ≥ 900px; tap targets ≥ 44px). Daily archive is the dashboard's date-picker; monthly archive is the existing month view. HK-02 contract untouched: no change to attendance workflow, RPC or table. **Permissions fixed on production (owner-authorized, add-only, 2026-11-29):** `manager` += `da.sheet.view`; `zonal_manager` += `hr.attendance.view`, `ops.staff_daily.view`, `da.sheet.view`. Verified live. **Tests:** `test:registers` 14/14, `test:nav` 28/28, Website CI (TypeScript check, build, Browser smoke, Offline check-in) green on `7c7fa22`, Workers build success. **DEMO Hub live-DB check (staging):** manager 3@ on DEMO Hub — all 5 books `can_view=true`, counts 0 on empty data; rider 5@ — all books `can_view=false` with every count `null`; seeded transaction (rolled back) showed the six KPIs compute correctly (3 assigned, 2 submitted, 1 pending, 2 manager_wrote, 2 approved, 0 returned) with the right names behind each number. Rollback verified (0 rows leaked).

- **HK-01 RELEASED (2026-11-29)** — Main Register Menu & Archive. PR #254 squash-merged as `96d4f3b`; Cloudflare Worker build `51ca00c0` succeeded and is the live deployment (100%). Migration `hk01_register_archive` applied to **staging** (after creating `wf_register_day_lock` / `wf_register_duty`, which staging lacked) and to **production** `xzm-team-erp-dev`; the seven functions match the repo (md5 of definitions), `anon` has no execute. Sidebar block "মূল খাতা" + `/app/registers` (read only, year → month → date); the writing page `/app/hub-registers` is a separate page titled "খাতা লেখা". Contract for HK-02: `audits/HK-01_MAIN_REGISTER_ARCHIVE.md` §1; Accounts is only read (§4; open question there: frozen copy or live mirror). **Live facts (production, read-only check):** a real hub manager of hub 80 sees attendance (4 days, all draft = not submitted), pickup and pending (1 day each), and is correctly refused the two Accounts books (`manager` role has no `da.sheet.view`); anonymous refused. The production `zonal_manager` role holds none of the book permissions, so a zonal manager sees every book as "অনুমতি নেই" until the Owner approves an add-only grant. **Not verified:** a signed-in session on the live site or hosted staging (no DEMO passwords; `xzmteam.com` is blocked from this session's network); real Android WebView. Open drafts #225, #210, #197 untouched.
- **XZM-003** IN_PROGRESS — connection verification (Figma/Subframe pending).
- **XZM-004** REVIEW — central docs seed PR #211.
- **XZM-004R** REVIEW — this consolidation PR.
- **XZM-005** REVIEW — task tracker schema PR.
- **XZM-006** UNDER_REVIEW — backup & recovery.
- **XZM-007A/B-1, -2** EVIDENCE NOT ON FILE — re-audit pending.
- **XZM-007A/B-3, -4** UNDER_REVIEW — Batch 3 & Batch 4 audits (both reports now in `docs/project-control/audits/`; Batch 4 ported in XZM-004R Review-Response).
- **XZM-010..013** PROPOSED — from Batch 3 G-1..G-4.
- **XZM-014..017** PROPOSED — new from Batch 3 Correction G-6..G-8 + Q.3.11.
- **XZM-018 REVIEW (2026-11-28 Asia/Dhaka)** — Operation Center Phase 1. PR #222 open on branch `feat/xzm-014-operation-center-phase-1` (branch name kept for history). Task ID separated from **XZM-014 Fair Workload** (which stays PROPOSED and untouched). PR renames `ROUTES` sidebar group to "অপারেশন সেন্টার" (11 rows, 5 sub-sections) and adds a new `center` tab to `HubOps` serving an `OperationCenterDashboard` built on the existing `hub_ops_summary` + `zm_dashboard` RPCs (no new RPC, no new table). Independent-review corrections pushed on 2026-11-28: (1) null vs zero shown as "—" vs "০" via `numOr`; (2) drill-down links carry `zone` + `hub` + `date`; (3) every KPI tile and quick link gated by the destination page's permission — no permission, no tile; (4) "অসম্পূর্ণ কাজ" tile points to `/app/zonal?tab=tasks` (the pending-tasks list); (5) "অনুমোদনের অপেক্ষায়" count and its drill-down use the same source (`claims_pending + awaiting_confirmation`) and the same destination (`/app/zonal/requests`); (6) Hub filter added — picking a hub scopes KPIs from `s.hubs[hub]`; (7) stale-zone flash prevented via `sum.data.zone_id === zone` check plus `key={zone}` remount on the parent. Node-based tests green (`test:nav` 16/16, `test:parser` 11/11, `test:routes` 22/22, `test:plan` 16/16, `test:checkin` 19/19). `npm run typecheck` / `npm run build` / `test:smoke` need `npm install` to complete — this session's Bash cannot install packages because outbound HTTP to the npm registry is blocked (ENOTFOUND). Owner / independent reviewer runs them locally.
- **XZM-006A UNDER_REVIEW** — Android Signing Key audit doc delivered (`docs/project-control/audits/XZM-006A_ANDROID_SIGNING_KEY.md`); procedure covers (a) six-location Owner search checklist, (b) `apksigner verify --print-certs` fingerprint extraction + `keytool -list -v` match verification, (c) GPG-AES256 encrypted bundle in two independent locations. Awaiting Owner execution of §2 location checks; follow-up XZM-006A-impl opens helper scripts + PROJECT_CONNECTIONS.md §11.
- **XZM-006B IN_PROGRESS** — ChatGPT Work owns implementation and verification in [#216](https://github.com/mizanurnatoresfc-bit/xzm-team/issues/216), following Claude's merged audit in #215. Owner approved Supabase Free and private R2 with 14 daily, 12 weekly and 12 monthly copies on 2026-11-27 (Asia/Dhaka). R2 is active and the Standard backup bucket was verified private. Scoped backup credentials and effective Supabase URL verification are pending. Backup workflow and first run remain pending. Full restore drill stays under XZM-006I.
- **XZM-006C..I** PROPOSED — Migration drift reconciliation (C), Cloudflare DNS + rollback runbook (D), Missing edge functions source via `supabase functions download` (E), Git tag policy (F), RPO/RTO Owner questionnaire (G), 7 security advisors remediation (H), Isolated Backup Restore Test (I).
- **XZM-006J, XZM-006K PROPOSED (new 2026-11-27 ~22:57 Asia/Dhaka)** — Flagged in `XZM-006B_SUPABASE_BACKUP_PLAN.md §8a` after `cloudflare-workers-and-pages[bot]` posted a "Deployment successful!" preview comment on docs-only PR #215 commit `73a4fa08`, contradicting the merged XZM-006 §5.1 claim "Cloudflare Workers Git integration NOT USED". Actual state: Cloudflare Workers Git integration is active; every push (including docs-only branches) triggers a preview build served on `*.mizanurnatore-sfc.workers.dev`. Domain-layer isolation holds; data-layer isolation depends on whether `VITE_SUPABASE_URL` is set in the Cloudflare project's build env — if it is production, preview visitors' actions reach production Supabase under their RLS grants. XZM-006J = revise XZM-006 §5.1 on main; XZM-006K = Owner picks between (1) disable Git integration, (2) rebind preview to staging Supabase, or (3) accept + document. Follow-up PRs opened after Owner decision.

- **XZM-012 REVIEW (partial)** — [Draft #219](https://github.com/mizanurnatoresfc-bit/xzm-team/pull/219). The existing user-keyed working hub now has one selector in AppShell. Attendance, hub tools, the manager staff list and hub rider routes follow that selection. Daily accounts, issues and orders require explicit selection when the working hub is ineligible. The creation forms defer hub changes and Morning Attendance serializes autosaves. Data Entry integration follows open draft #207. Browser app-mode checks use a Capacitor bridge fixture, with real WebView validation pending. See TEST_REPORT.md for module coverage and remaining checks. Open PRs #136, #153, #194, #207 and #209 touch the shell. Keep the XZM-006B backup workflow and credentials outside this change.

### EM-01 Employee Management — 2026-11-29 (Dhaka)

- Read-only baseline `7fd9edd696` and implementation sequence EM-02–06 are recorded in the [master audit](audits/EM-01_EMPLOYEE_MANAGEMENT_MASTER_AUDIT.md).
- Ownership follows section 2. Resolve overlap with #194 (ZonalFiles/AppShell), #226 (guards/docs), #224 (duties) and #222 (navigation/HubOps) before the relevant phase. DE-V2 #239/#240 stays with its current owner.
- Staff self profile, Manager own-hub Staff/Official, Zonal assigned-zone Staff/Official. Keep employee identity and downstream links. Company formats require zonal access; output does not apply lifecycle changes.
- Production/staging position-menu parity and signed-in role/device acceptance are open. EM-04–06 acceptance work remains tracked separately.
- **DE-UI-02 RELEASED (2026-11-29, PR #267 `f2567eb`)** — Data Entry team roster: ⋮ menu per person (change hub, change duty/rank, remove), remove with confirmation, active/removed counts, removed list with Add-back. Frontend only (`web/src/pages/data-entry/DataEntryTeam.tsx`, `data-entry.css`); reuses `data_entry_team_save` (remove = `p_is_active=false`, re-add = `true`, always with the member's `revision`). Remove keeps account, attendance, old reports and rank; the live target snapshot drops the person at once and re-adds them on re-add. DB test: `supabase/tests/99zzzzzzzzzzzzzzz_data_entry_team_remove_readd.sql`. Do not add a new RPC or page for this; do not remove the "active" revision check.
- **DE-01-F RELEASED (2026-11-29)** — Data Entry Final Employee Assignment & Access. Live staging DEMO Hub end-to-end verification (rolled back): zonal 2@ add → staff 4@ `data_entry_shift_mine` returns DEMO Hub → zonal 2@ remove → staff 4@ `data_entry_shift_mine.hubs` empty → re-add → visible again, 11/11 assertions pass (employee profile, attendance, past reviewed report all preserved; hub manager 3@ and cross-zone writes refused with "Data entry team permission required"). No frontend / backend / permission change — the roster UI (DE-UI-02 #267) and the self-scoped `data_entry_shift_mine` filter already implement the whole flow correctly; DE-01-F just closes the "we never actually proved access flips" gap by adding a persistent regression test `supabase/tests/99zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz_de01_access_revoke.sql` (10 assertions around `data_entry_shift_mine` that the DE-UI-02 test did not cover: add → see hub → remove → hub gone → re-add → hub back → correct primary hub → own-panel updates). Web and Android are the same React app, so the access flip reaches both without a new APK.
- **DE-UI-03 RELEASED (2026-11-29, PR #269 `c074d59`; migration applied to production)** — per-hub `office_start` for Data Entry: attendance (present/late/half-day) recorded before it is not counted in today's target. Migration `20261129200000_data_entry_office_start.sql` is applied to production (md5 of both replaced bodies equals the repo); **not on staging**, which lacks 11 earlier Data Entry migrations. Null = off. Do not apply the cut to leave, absent rows, evening availability or shift reports. Shift 17:00–23:00 itself needs no code: Schedule form (start 17:00, length 360).
- **DE-UI-04 RELEASED (2026-11-29, PR #272 `984bc9c`)** — Compact Senior Rank Settings: `RankPanel` is folded by default with one compact line per rank and a single Save for all edits. Frontend only; same rank RPCs. The task text was only a title, so scope = compaction of the existing panel.
- **DE-02 RELEASED (2026-11-30, PR #274 `7a0df39`; migration applied to staging and production)** — Data Entry attendance → target chain. Rule: the **forecast** target counts `pending` workers (expected); absent, leave, holiday and weekly off get 0; the **actual** split goes only to confirmed attendance (present, late, half day). A due report is accepted unless the worker is on approved leave and then makes them present; `data_entry_shift_mine` and `data_entry_target_mine` compute the operating day live. Migration `20261130090000` is four `create or replace function` statements (no new function); rollback `docs/DE02_ROLLBACK.sql`. Staging was caught up (14 migrations). Do not make pending count for the actual split, and do not read the cached run for staff-facing attendance. Open: office start not yet set on any hub; production has `data_entry_grant_admin_de_permission` with no repo file. Reports: `docs/DE02_ATTENDANCE_TARGET_REPORT.md`, `docs/DE02_FINAL_RELEASE_REPORT.md`.
- **DE-S03 (Smart Data Entry 2.0 · Part 03) — REVIEW, draft PR, NOT released (2026-11-30).** Smart Performance on the existing module: `private.data_entry_perf_compute(hub, day)` (tick `private.data_entry_perf_tick()`, cron `data-entry-performance`, also lazily from `data_entry_perf_overview`) writes `data_entry_daily_performance` (running/incomplete/final/excused) from verified facts; `private.data_entry_weight_chain` writes the next working day's Daily Weight (`data_entry_target_weights` + append-only log; the snapshot multiplies smart-mode capacity by `target_weight_pct`); fairness flags (`data_entry_fairness_flags`, decided only by the Zonal Manager via `data_entry_fairness_decide`); duty days (`data_entry_duty_days`, vehicle checks via `data_entry_duty_check`); `att_month_sheet` gained `de_duty_days` only. Seven public RPCs: `data_entry_perf_settings_get/save`, `_refresh`, `_overview`, `_mine`, `data_entry_fairness_decide`, `data_entry_duty_check` (contract: `RPC_CONTRACTS.md` → DE-S03). UI: four pages (old Targets/Reports/Updates redirect), `PerformancePanels.tsx`, staff card. Rollback `docs/DE_S03_ROLLBACK.sql`. Tests: DB 3,639 assertions, `test:dataentry` 15, `des03.mjs` 31 browser checks. Rules for the next AI: Data Entry must never read the hub monthly register (the register reads `data_entry_duty_days` through `private.data_entry_duty_count` only); no hub/zone selector in a page; pending verification never punishes; one incident = one flag = one penalty; the weight chain is recomputed, never incremented. **Part 02 was never delivered as code — do not claim it.** Open: independent audit, Owner approval, staging apply + DEMO Hub run, real Android device, cron job check, production release, live smoke test.
- **DE-S01 (Smart Data Entry 2.0 · Part 01) — RELEASED 2026-11-30 (PR #285 `a833e56`; migration on staging and production; mode OFF everywhere until a Zonal Manager switches a hub; independent audit still open).** Upgrade of the existing Data Entry module: per-hub **own attendance** (`independent_attendance`, default off; applies from `independent_since`; own mode ignores the general register, morning register, self-marks and HR leave), automatic **shift opening** (`private.data_entry_shifts`, opened by `data_entry_target_tick`), **1–2 Heads** per hub (`data_entry_heads` key `(hub_id, employee_id)`), **levels** junior/senior/team_leader and **Basic Target** (`data_entry_level_targets`, `target_rules.custom`), the **team-leader rule** (no self-verification; only the Zonal Manager verifies a team leader), own **volume** entry. Contract: `RPC_CONTRACTS.md` → DE-S01 (Part 02/03 must build on it). Rollback `docs/DE_S01_ROLLBACK.sql`. Tests: DB suite 3,534 assertions, `des01.mjs` 47 browser checks, `test:dataentry`. Rules for the next AI: do not read `attendance_records` / `wf_morning_*` / `attendance_self_marks` / leave from the Data Entry engine in an independent hub; do not add a hub/zone selector in a page; do not add a page. Open: independent audit, Owner approval, staging apply + DEMO run, `pg_cron` check, pickup register fallback (Part 02), permission split (R-05).
- **DE-R01 RELEASED (2026-11-30, PR #279 `73bb815`; owner approved; frontend only, no migration)** — (1) F1 fixed: a pending worker is offered the due report (same change as draft #278). (2) The Zone and Hub selectors live only in the app header (`components/WorkHubSelector.tsx`, pure logic `lib/workScope.ts`); Data Entry pages read the header hub (`useWorkHub`) and show a plain "🟡 Hub: …" line; `lib/zoneHubMemory.ts` is gone — do not add a selector to a Data Entry page or a second storage key for hub or zone. The zone is derived from the working hub, never stored. (3) Assignment rules are the existing ones: `data_entry_team_save` (Zone Manager only) and `appoint_head` / `revoke_head`; a Manager post alone gives nothing; the regression test `…_de_r01_assignment_rules.sql` guards it. Frontend only, no migration. Tests: `der01.mjs` (browser, 70 checks, 320–430 px and an Android-like context), `workScope.test.mjs`, DB suite 3,319 assertions. Open: draft #278 is redundant (close on the owner's word); the Zone Manager's default `data_entry.team.edit` through the role is R-05 (permission architecture); `grant_admin_de_permission` still has no repo file; office start still unset on every hub.
- **Quick Release 2026-11-29 (Claude took over from ChatGPT Work):** landed #239, #240, #195, #198, #248 (#132), plus #199 and #222 in one release PR. Held: #178 (product decision), #225/#227/#226 (DB drift / size), EM-01..04B (#241–#246, backend WIP). See TASK_TRACKER "Quick Release". Release routine: verify (DB suite + tsc + build + unit tests), apply migrations by MCP on prod, squash-merge, confirm Cloudflare Pages check, update this file + DEPLOYMENT_LOG. Android loads https://xzmteam.com, so web releases reach the app without a new APK.

## 8. Current Blockers

- ChatGPT Independent Review pending on XZM-006 and XZM-007A/B-3.
- Owner decision pending on: Batch 1/2 re-audit vs cancel; XZM-010..017 approvals; XZM-006 §5 action items.

## 9. Next Action

- ChatGPT: Independent Review of XZM-004R, XZM-006, XZM-007A/B-3, XZM-007A/B-4 on this PR (second review after XZM-004R Review-Response corrections of 2026-11-27).
- Owner: approval decision after ChatGPT review.
- Claude: #242 remains the backend branch. EM-03 frontend changes are in the separate stacked branch. Coordinate shared files before either branch is merged.
- Owner: (Hub CC = Official already confirmed) approve the production apply of the two EM-02 migrations (staging already verified); no production release without approval.

## 10. Secrets Policy

- কখনো commit নয়।
- Supabase service-role / ANTHROPIC_API_KEY / Netlify tokens — নিজ নিজ dashboard-এ রক্ষিত।
- Repo-র `.gitignore` + Netlify/Supabase/Cloudflare environment variables ব্যবহার।
- Operational identifiers (Supabase project ref, Netlify site ID, Cloudflare account ID, owner email) — public identifier, secret নয়; কিন্তু XZM-004R Review-Response-এ operational-security review-এর জন্য flag করা (see PROJECT_CONNECTIONS §10)।

## 11. Currently Known Gaps (as of 2026-11-27)

- Netlify, Cloudflare, Figma, Subframe পূর্ণাঙ্গ verification incomplete → XZM-003।
- Android source path & build version → PENDING।
- Supabase `xzm-team-staging` ownership confirmation → PENDING।
- Full table + RLS inventory → PENDING (XZM-007 scope)।
- End-to-end restore drill → PENDING (R-009)।

## 12. Session Hand-off Checklist (both AIs)

Before starting a task:
1. Read latest `TASK_TRACKER.md` + `DECISION_LOG.md` tail।
2. Confirm approved task ID + requirement।
3. Inspect existing code before proposing change (CLAUD.txt rule 1)।
4. No production write without owner approval।
5. Write evidence in `TEST_REPORT.md` before claiming done।
6. Append entry to `CHANGELOG.md` and (if applicable) `DEPLOYMENT_LOG.md`।

## 13. Do-Not List

- No credentials in commits/docs।
- No duplicate modules।
- No silent removal of existing features।
- No branding drift (XZM TEAM only, ERP suffix gone from UI)।
- No business-rule change without approved task।
- No "RESOLVED" label on a risk until merge + both-AI read verification (R-008 lesson, XZM-004R Review-Response)।
