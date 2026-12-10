# TASK_TRACKER

> XZM TEAM Shared Task Management System — ChatGPT ও Claude উভয়ের জন্য।
> **Tracker philosophy:** এই markdown ফাইল = AI coordination master (durable context, acceptance criteria, evidence pointers)। **GitHub Issues** = live status + assignment + PR linking + comments।
> প্রতিটি task-এ `GitHub Issue #` field থাকে — ডুপ্লিকেট tracker নেই।
> প্রমাণ ছাড়া কোনো task **VERIFIED / CLOSED** চিহ্নিত হবে না।

---

## 1. Workflow Rules

1. নতুন task → এই ফাইলে নতুন entry (XZM-### ID) → optionally GitHub Issue → optionally branch/PR।
2. **Allowed statuses (full set, used by Section 4 records):**
   - `PROPOSED` — recorded, not yet Owner-approved.
   - `APPROVED` — Owner approved; implementation may begin.
   - `IN_PROGRESS` — Claude/ChatGPT actively working.
   - `REVIEW` — PR open, awaiting review (code-change PR).
   - `UNDER_REVIEW` — audit/evidence report awaiting ChatGPT independent review (no code PR, documentation PR only).
   - `EVIDENCE_NOT_ON_FILE` — historical task, artefact missing; Owner decides re-audit vs cancel.
   - `VERIFIED` — review passed, tests green.
   - `DEPLOYED` — change is live on production.
   - `CLOSED` — task complete and no further action expected.
3. **Typical transitions:** `PROPOSED` → `APPROVED` → `IN_PROGRESS` → `REVIEW` → `VERIFIED` → `DEPLOYED` → `CLOSED`. Audit tasks follow `PROPOSED` → `APPROVED` → `IN_PROGRESS` → `UNDER_REVIEW` → `VERIFIED` → `CLOSED`.
4. প্রতিটি transition এ **commit evidence** বা **owner approval reference** দরকার।
5. প্রতিটি কাজের শেষে `TASK_TRACKER.md` + `AI_HANDOVER.md` + `CHANGELOG.md` আপডেট হবে — এটি mandatory rule।
6. `main`-এ কোনো task entry সরানো যাবে না; status update হবে in-place।
7. Blocker থাকলে `Blockers` field-এ কারণ + unblock condition দিতে হবে।
8. একটি task-এ শুধু একটি primary Module ও primary Category থাকবে।

## 2. Task Categories

| Code | Category |
|---|---|
| ZM | Zonal Management |
| COP | Courier Operations & Planning |
| EDM | Employee Duty Management |
| CR | Company Reporting |
| HM | Hub Management |
| AC | Accounts |
| TR | Transport |
| WA | Web & Android |
| UX | UI/UX |
| DS | Database & Security |
| AU | Audit |
| BF | Bug Fix |
| DP | Deployment |
| FD | Future Development |

## 3. Task Record Schema (15 fields)

প্রতিটি task-এর জন্য নিচের তথ্য রাখা হয়:

1. **Task ID** — XZM-###
2. **Module** — affected module/page/area
3. **Requirement** — এক-দুই বাক্যে
4. **Business Objective** — কোন business goal সেবা করে
5. **Priority** — P0 (critical) / P1 (high) / P2 (medium) / P3 (low)
6. **Assigned AI** — Claude / ChatGPT / ChatGPT Backend Team / Owner
7. **Dependencies** — অন্য task ID বা blocker
8. **Current Status** — PROPOSED / APPROVED / IN_PROGRESS / REVIEW / UNDER_REVIEW / EVIDENCE_NOT_ON_FILE / VERIFIED / DEPLOYED / CLOSED (see Section 1 rule 2 for full definitions)
9. **Acceptance Criteria** — কী হলে done
10. **Test Evidence** — PR link, TEST_REPORT entry, screenshot path
11. **Owner Approval** — ✅ (date) / ⏳ pending / ❌ rejected
12. **Commit / PR Link** — SHA বা `#PR-number`
13. **Deployment Status** — N/A / STAGING / PROD / ROLLED_BACK
14. **Blockers** — none / description
15. **Next Action** — পরবর্তী concrete step

একটি task-এ `GitHub Issue #` থাকলে সেটি Commit/PR Link row-এর পাশে দেওয়া হয়।

---

## 4. Task Records

### SYNC-2026-12-09 — Status snapshot (read from `main`, GitHub and both Supabase projects' migration lists)

> Records below were updated in place; changed rows start with "🔄 2026-12-09 sync". Production = `ndgnhvbpmtxrpplgsslz`, staging = `mbpjvqeizwjjsvnbjerb`. `main` head: `ca4ee2f`.

**Merged since the last tracker update (no tracker entry before):**

| PR | Work | Database |
|---|---|---|
| #349 | Sorter/loader "My sorting duty" screen | `sorting_my_routes` is on production: #351's `20261208000100` replaced it with a newer body (adds `can_dispatch`). The production function body matches #351's file (md5 `b60ff271…`, checked 2026-12-09). Do **not** apply `20261207000100` on its own: it would put back the older body. |
| #351 | Sorting: loader view-only | `20261208000100_sorting_dispatch_loader_view_only` — production ✅ |
| #353 | Skip unchanged automatic hold updates | `20261208142000` — production ✅ |
| #354 | Separate company-format downloads and completed employee files | `employee_system_file_history` — production ✅ |
| #335 / #336 | REF-01b manpower pool / REF-01c profile completion | REF-01b production ✅; REF-01c no migration |
| #326 | HK-04 pickup/return kind split | **staging only** (see HK-04) |

**In `main` but not on production (needs Owner approval to apply):**
1. HK-04 kind split `20261202210000`–`20261202210600` (#326). Production-readiness draft: #356.
2. Staging-only extras to check: `em02a_manpower_scope_and_zonal_request_create`, `em04b_access_contract_manage_flags`.

**Open PRs not yet merged (main ones):** #356 HK-04 kind-split readiness · #355 / #352 delivery & expense entry from the hub register · #330 HK-Expense-01 hub expense book (staging has `hk_expense_*`) · #323 SCC-FINAL-01 (staging has `module_release_scc_final`) · #348 backend release readiness + pilot hub · #350 sorting Android proof · #343 / #346 Employee = User role sync · #333 / #334 REF-01a account invite · #347 / #345 / #341 Data Entry, rider and staff fixes · #344 / #342 sorting dispatch · #339 RT-01A route PDF · #337 fleet driver panel · #338 release follow-ups. Older drafts (#314, #308, #295, #287, #253, #224, #223, #220, #210, #209, #197, #194, #178, #175, #171, #156, #151, #147, #145, #142, #138, #137, #136, #134) need a merge-or-close decision.

**Not started / open items:** REF points + zone top-10 leaderboard; salary sheet UI; document verification UI; parcel barcode/QR scan (Owner decision); English translation of inner pages; backups (XZM-006B, Issue #216) and restore test (XZM-006I); Android signing key backup (XZM-006A); leaked-password protection and production SMTP; real Android phone checks.


### RA-FINAL-01 — Rider Accounts: own-line edit & withdraw until manager accepts (2026-12-03, Asia/Dhaka)
| Field | Value |
|---|---|
| Module | Rider Accounts: `/app/accounts` rider card, `da_rider_edit`, `da_rider_withdraw`, `da_rider_open_managers`; frontend `RiderQuick.tsx`, `lib/dailyAccounts.ts` |
| Category | AC · Rider self-service · Backend + frontend |
| Requirement | Owner brief 2026-12-03 "FIVE MODULE FINAL RELEASE" — finish remaining work of PR #328: rider can edit or take back own sent lines until the manager accepts; after accept / khata close / sheet submit, the line is locked. Core accounts rule unchanged. |
| Business Objective | A rider correcting their own mistake no longer needs the manager to send the line back — fewer manager interruptions, faster evening close. |
| Priority | P0 |
| Assigned AI | Claude (backend + frontend); ChatGPT Work (independent audit + Final Verification) |
| Dependencies | PR #328 code already written; needs SQL test run, staging migration apply, five-role DEMO Hub verify. Must not disturb HK-FINAL-02 (#317) rider workflow. |
| Current Status | **🔄 2026-12-09 sync:** **MERGED + DB ON PRODUCTION.** PR #328 squash-merged 2026-12-03 (`fe858a2`). `20261202110000_rider_own_lines_edit_withdraw` is on staging (2026-12-02) and production (2026-12-03). A five-role DEMO / real-phone evidence block for RA-FINAL-01 is not yet in TEST_REPORT. Follow-up: draft PR #345 (refresh rider progress after send/withdraw). |
| Acceptance Criteria | (1) Rider can edit (pickup/delivery/amount/paid-at-office) and withdraw own line while status = pending. (2) After manager accepts OR khata closes OR sheet submits: line locked (edit + withdraw refused). (3) Rider cannot touch another rider's line (SQL test proves RLS/guard). (4) `da.rider_times` (default 3 sends/day) unchanged. (5) Five DEMO roles on `staging.xzmteam.com` DEMO Hub (web + Android): rider edits, withdraws, manager accepts, rider sees lock. (6) Backend contract published in `RPC_CONTRACTS.md`. (7) Rollback plan in migration file. |
| Test Sequence (owner-fixed 2026-12-03) | **Strict order, each step blocks the next:** (1) **Isolated DB migration** — apply `20261202110000_rider_own_lines_edit_withdraw.sql` on a throwaway branch / isolated Supabase branch, verify `up` and `down` clean. (2) **SQL Test** — run `supabase/tests/99zzzzzzzzzzzz_rider_own_lines.sql` on that isolated DB; must pass (edit, withdraw, other-rider refused, locked after accept, locked after khata close). (3) **Staging Migration** — only after SQL test green, apply the migration on `xzm-team-staging` (`mbpjvqeizwjjsvnbjerb`); re-run the SQL test on staging for parity. (4) **DEMO Test** — five DEMO roles on staging DEMO Hub (web + Android), scripted + manual steps, screenshot evidence. No step may be skipped or reordered. |
| Test Evidence | ⏳ TEST_REPORT "RA-FINAL-01" (to be written step-by-step; each test-sequence step gets its own evidence block). |
| Owner Approval | ⏳ pending: (a) staging migration apply, (b) merge of PR #328, (c) production migration apply. Each requires its own approval. |
| Commit / PR Link | PR #328 (branch `claude/busy-ramanujan-ipqdrh`) |
| Deployment Status | **🔄 2026-12-09 sync:** Staging: applied. Production: applied 2026-12-03 (Supabase migration list read 2026-12-09). |
| Blockers | Staging apply needs owner's Supabase confirmation. No real Android device for Maestro run. |
| Next Action | **🔄 2026-12-09 sync:** Write the DEMO / phone evidence into TEST_REPORT, review and merge #345, then mark CLOSED. |

### RP-FINAL-01 — Route Panel Release 01: parcel PDF import, address match, count check (2026-12-03, Asia/Dhaka)
| Field | Value |
|---|---|
| Module | Route Panel: `RouteParcelPdfs.tsx`, `lib/routeAddress.ts`, `scripts/role-demo/route_pdf_staging_web.mjs`, browser-local address list (no central dictionary this batch) |
| Category | COP · Route Panel · Frontend + release tests |
| Requirement | Owner brief 2026-12-03 "FIVE MODULE FINAL RELEASE" — finish remaining work of PR #315: fix CI unstable state, run the DEMO Hub route PDF staging test (Zonal Manager desktop + phone, Hub Manager phone), produce evidence with the real `naldanga 3 (1).pdf` when owner supplies it; keep later batches (migrations, central alias, Smart Route Center, OCR, profile) out of scope. |
| Business Objective | Hub & zonal managers can import a courier PDF, see declared vs read vs new/old/unmatched counts, flag header mismatches, and learn village-name aliases one correction at a time — no SQL risk. |
| Priority | P0 |
| Assigned AI | Claude (code + CI + staging test); ChatGPT Work (Frontend polish + UI/UX + Final Verification) |
| Dependencies | PR #315 code already on branch `claude/rp-super-02-r01`; main `ef6330b` sync done. No SQL/migration in this batch. |
| Current Status | **🔄 2026-12-09 sync:** **MERGED 2026-12-03** — PR #315 (`8c7e0f5`). No migration (browser-local). Evidence for the real `naldanga 3 (1).pdf` is not yet in TEST_REPORT. Follow-up: draft PR #339 (RT-01A, safer browser-local corrections). |
| Acceptance Criteria | (1) Every GitHub Actions check green (website, lint, typecheck, release gate). (2) `routepdf` DEMO test runs clean on `staging.xzmteam.com` for Zonal Manager (desktop + phone) and Hub Manager (phone); writes nothing to DB. (3) Real `naldanga 3 (1).pdf` (owner supplies) produces declared/read/new/old/unmatched counts matching manual check. (4) Same PDF under another name refused. (5) Backend contract: unchanged (no RPC in this batch — stated in PR body). (6) Rollback plan: revert PR; no DB rollback needed. |
| Test Evidence | ⏳ TEST_REPORT "RP-FINAL-01" with CI run links + DEMO test screenshots + fixture + real PDF diffs. |
| Owner Approval | ⏳ pending: (a) real `naldanga 3 (1).pdf` upload, (b) merge of PR #315. |
| Commit / PR Link | PR #315 (branch `claude/rp-super-02-r01`) |
| Deployment Status | **🔄 2026-12-09 sync:** Web: live with `main`. Database: nothing to apply. |
| Blockers | Real PDF not supplied; CI unstable check to diagnose. |
| Next Action | **🔄 2026-12-09 sync:** Run the real PDF check and record it, then review #339. |

### REF-FINAL-01 — Manpower & Referral: finalize on existing staff + request module (2026-12-03, Asia/Dhaka)
| Field | Value |
|---|---|
| Module | Manpower & Referral, on the existing Employee Management architecture: `/app/staff/list` (StaffList), `/app/zonal/requests` (ZonalRequests), employee lifecycle archive (within Employee Management, not a separate HR dept). Base confirmed by owner 2026-12-03 — no new referral module, no separate HR department, no new HR role. |
| Category | HM · Manpower & Referral · Final verification |
| Requirement | Owner brief 2026-12-03 "FIVE MODULE FINAL RELEASE" + 2026-12-03 Independent Audit + 2026-12-03 Re-Audit follow-up — treat the existing staff + request module within Employee Management as REF-FINAL base and finalize the full Manpower & Referral surface: (a) **Pre-assigned zone-wise manpower** — each zone's eligible manpower pool pre-listed; hub requests pull from the owning zone's pool only. (b) **Referral tracking** — each referral records referrer, referee, zone, date, state (invited / account-created / profile-complete / active); referrer sees own list and current points. (c) **Employee = User** — one employee record equals one site user; no parallel user table; profile edits and role/permission state live on the same record. **The existing Auth Architecture is NOT changed** — Employee=User is enforced on the current auth surface, not by rewriting it. (d) **Account creation flow** — the referrer looks up the referee by **Employee ID / User ID**; once found, the flow sets the referee's **phone number and password**. Initial credential issuance follows the existing auth-create path; the referee is scoped to the referring zone. (e) **Profile completion** — the required field list is **not hard-coded here**; it is read from the existing **Dynamic Employee Profile Settings**. Completion % is shown on the employee card; only a 100% profile unlocks full duty assignment. (f) **Two-step points** — referrer earns Step-1 points on account creation, Step-2 points on profile completion; points are additive and auditable. **No cash reward.** **Probation-based point cancellation is NOT in scope** — it needs separate owner approval before any entry in a later PR. (g) **Leaderboard** — **top 10 referrers only**, zone-wise. **Company-wide leaderboard is NOT in scope** — it needs separate owner approval. Tie-break rule: on equal points, the **older Employee/User ID wins**. Read-only, cache-backed. All of the above must use the Employee Management permission model — **no separate HR department, no new HR role**; existing roles (super_admin, zonal_manager, manager, staff, rider) and Employee Management permissions are the only governance surface. |
| Business Objective | A hub needs people → zonal picks from the pre-assigned zone pool or opens a referral; existing staff bring in trusted candidates and get rewarded in two verifiable steps; the whole thing lives in Employee Management, not a bolt-on HR silo. |
| Priority | P0 |
| Assigned AI | Claude (audit, backend design, evidence); ChatGPT Work (Frontend polish + UI/UX + Independent Final Verification) |
| Dependencies | Already-shipped PRs: staff merge (StaffList), HR page cleanup (`/app/hr/applications` + `/app/hr/leave` + `/app/hr` removed with redirects to Employee Management surfaces), EM-04 / EM-04B / EM-05 Employee Management rework. No open PR yet for REF-FINAL. Must not reintroduce an HR dept or HR role. |
| Current Status | **🔄 2026-12-09 sync:** **IN_PROGRESS — split into REF-01a/b/c.** REF-01b zone-wise manpower pool: PR #335 merged 2026-12-03, migration on production. REF-01c dynamic profile completion: PR #336 merged 2026-12-03 (frontend). REF-01a account invite + claim: draft PRs #333 / #334, staging only (`ref_01a_staging_invite_and_claim`). Employee = User role sync: draft PRs #343 / #346 (`designation_role_parity` on staging only). Two-step points and the zone top-10 leaderboard are **not started**. |
| Acceptance Criteria | (1) Audit report covering all seven requirement areas above, mapped to existing Employee Management pages and the `/app/zonal/requests` flow. (2) Zone-wise manpower pool verified read-only on DEMO Hub for each of the three DEMO hubs across two zones; hub request restricted to owning zone. (3) Referral tracking table design proposed with append-only history, same audit pattern as `da_*` and employee lifecycle tables; no schema applied in this entry. (4) Employee=User invariant proven on DEMO data (one profile ↔ one auth user, no duplicates) **on the existing Auth Architecture — zero auth-surface change**. (5) Account creation via Employee/User ID lookup → phone + password set, flow traced through existing auth-create path; profile completion % sourced from Dynamic Employee Profile Settings (not hard-coded); two-step points reward logic specified (no cash). (6) Top-10 zone-wise leaderboard mock verified on DEMO Hub for zonal_manager, manager, staff views; tie-break by older Employee/User ID proven on two equal-point mock rows; no PII leak across zones; no company-wide leaderboard in this entry. (7) Five DEMO roles on DEMO Hub (web + Android) exercised — all behaviour tested within existing roles; no HR role added. (8) Backend contract draft prepared for later code PR (if gaps found), published in `RPC_CONTRACTS.md`. (9) Permission test: approvals only by zonal_manager; referral points read-only for staff; leaderboard respects zone scope for zonal_manager. (10) Rollback plan: audit is docs-only; any later code PR carries its own rollback. **Explicit out-of-scope (needs separate owner approval before any later entry): probation-based point cancellation; company-wide leaderboard; any cash reward; any change to the existing Auth Architecture.** |
| Test Evidence | ⏳ TEST_REPORT "REF-FINAL-01" after audit. |
| Owner Approval | ⏳ pending approval to start the audit. |
| Commit / PR Link | TBA (this entry is the baseline docs-only PR). |
| Deployment Status | **🔄 2026-12-09 sync:** REF-01b: production. REF-01c: web live. REF-01a and Employee = User: staging only. |
| Blockers | Owner's go-ahead to spend the audit cycle. |
| Next Action | **🔄 2026-12-09 sync:** Review and merge #333 → #334, then #343 → #346 (each production apply needs Owner approval); then design points + leaderboard. |

### HK-FINAL-02 — Final testing & release preparation of PR #317 (2026-12-02, Asia/Dhaka)
| Field | Value |
|---|---|
| Module | Hub registers: pending & return (duty lock, history, month), delivery & cash and hub expense (Accounts-sourced), register settings |
| Category | Hub registers · Backend + frontend + release tests |
| Requirement | Owner brief HK-FINAL-02: on PR #317 — fix the staging timeout, apply staging, duty-based month, five DEMO roles, Playwright + Maestro, auto close / approval / correction / archive, five-register regression, delivery-cash + hub-expense gaps, mobile UI + register settings, CI green, docs, Issue #316. |
| Business Objective | The pending register counts only the people on duty, never calls an incomplete day complete, keeps every decision, and the two Accounts-sourced books count corrections and approvals correctly. |
| Priority | P0 |
| Assigned AI | Claude |
| Dependencies | HK-FINAL-01 (#317), HK-A02 (#300), DE-FINAL-01 (#319, merged) |
| Current Status | **🔄 2026-12-09 sync:** **DEPLOYED.** PR #317 merged 2026-12-02 (`5c076d3`). `20261201150000`, `20261202090000`, `20261202100000` are on production (2026-12-02). Real Android phone check still open; whether hub managers have set the pending roster on production is not verified. |
| Acceptance Criteria | Staging applied with parity; five-role E2E green; month by roster; Accounts-book counts right; CI + Release Gate green; rollback proven. |
| Test Evidence | TEST_REPORT "HK-FINAL-02". |
| Owner Approval | ⏳ (a) merge of PR #317, (b) production apply of `20261201150000`, `20261202090000`, `20261202100000` (in that order; production has no #226 wrappers, so the repo files apply unchanged). |
| Commit / PR Link | PR #317 (branch `ccr-d4b9d0d6-ew88w5`, mirrored on `claude/hk-final-02-testing-release-3w2hso`) |
| Deployment Status | **🔄 2026-12-09 sync:** Staging: applied 2026-12-02. Production: applied 2026-12-02. |
| Blockers | Owner approval; real Android phone check (emulator only). |
| Next Action | **🔄 2026-12-09 sync:** Check the production roster per hub (read-only) and get each hub manager to set it; real phone check; close Issue #316. |

### HK-A02 — Hub register foundation fix (2026-12-01, Asia/Dhaka)
| Field | Value |
|---|---|
| Module | Hub registers: global switch, pickup book in the main archive, day closing and day state (`hk4_*`, `hk_*`, `wf_pending_*`, `att_*` guards) |
| Category | Hub registers · Backend + small frontend wording |
| Requirement | HK-A01 master audit, Release 1 (F-01, F-03, F-06) and the Owner instruction of 2026-12-01: complete HK-A02 with real code and test proof of Backend Write Protection, Pickup Archive Connection, Auto Posting and Incomplete Day Status; prepare CI, migration and staging release; no production deploy. |
| Business Objective | A switched-off register cannot be written by any road; the main register shows the approved HK-04 numbers; a day is never called final while somebody is missing; approval is posting. |
| Priority | P0 |
| Assigned AI | Claude |
| Dependencies | #227, HK-01 (#254, #256), HK-02 (#266), HK-04 (#280), #288, #294. |
| Current Status | **🔄 2026-12-09 sync:** **RELEASED.** Web live with PR #300 (`e54f1eb`). `20261201090000_hk_a02_register_foundation` applied on staging and production on 2026-12-01. |
| Acceptance Criteria | (1) Switch off = the database refuses every write to that register's tables (12 tables, statement trigger, errcode 55000); reading and settings keep working; the two server jobs skip it. (2) Archive, day view and dashboard of the pickup book read `hk4_entries`, approved numbers only; older dates with only `wf_daily_ops` still show (source = legacy). (3) Closed day with somebody missing = incomplete, never final; month cards count calendar days with no register. (4) No separate final submit: approval or the manager's own save puts the numbers on the register; an old day closes by its writing window; the zonal manager reopens with a reason. (5) No table created or altered, nothing deleted, draft attendance sheets and waiting marks untouched. |
| Test Evidence | TEST_REPORT "HK-A02". |
| Owner Approval | ⏳ pending: (a) the connector confirmation for the staging apply, (b) merge of PR #300, (c) production apply of the one migration. |
| Commit / PR Link | PR #300; PR #298 is superseded by it (close on the Owner's word). |
| Deployment Status | **🔄 2026-12-09 sync:** Staging: applied 2026-12-01. Production: applied 2026-12-01. |
| Blockers | Staging apply needs a person to answer the Supabase confirmation prompt. Live and staging sites are not reachable from the AI's network; no real Android device. |
| Next Action | **🔄 2026-12-09 sync:** None besides the real phone check. Mark CLOSED after it. |

### RR-01 — Immediate Release & Recovery: attendance register usable on phone (2026-12-01, Asia/Dhaka)
| Field | Value |
|---|---|
| Module | `/app/hub-registers/attendance` (HK-02), `/app/attendance` final and month sheet; test suites; CI |
| Category | Hub registers (হাজিরা খাতা) · Bug fix · Testing |
| Requirement | Owner brief 2026-12-01 (Bangla, "Immediate Release & Recovery"): fix only what blocks use, run Web and Android tests automatically, fix failing tests, do not depend on the Owner's manual DEMO testing. Priority: attendance, the five hub registers, Data Entry, leave and daily accounts, Employee Management. |
| Business Objective | A hub manager on a phone can see and tap Save / Submit on the attendance register. |
| Priority | P0 |
| Assigned AI | Claude |
| Dependencies | HK-02 (#258, #263, #266). No database change. |
| Current Status | **RELEASED 2026-12-01** — PR #300 squash-merged as `e54f1eb`; website live (Owner instruction). No migration. A signed-in phone check by a person is still open. |
| Acceptance Criteria | (1) On a phone and in the Android app the Save / Submit bar of both attendance writing pages is visible above the bottom menu. (2) The full SQL suite passes on any date and hour. (3) The register unit tests run in CI. (4) A page walk reports a pinned bar covered by the bottom menu. |
| Test Evidence | TEST_REPORT "RR-01". |
| Owner Approval | ⏳ pending (merge of PR #300 = production web release) |
| Commit / PR Link | PR #300, branch `claude/xzm-team-release-recovery-g8oe3d` |
| Deployment Status | **🔄 2026-12-09 sync:** Web live (PR #300, `e54f1eb`, 2026-12-01). |
| Blockers | `xzmteam.com` and `staging.xzmteam.com` are blocked by this session's network policy; no DEMO passwords; no real Android device. Staging database has no HK-04 and no #227 / #288 functions, so the hub-register DEMO cannot run there (see AI_HANDOVER). |
| Next Action | Owner: approve the merge of PR #300. After the release: one hub manager submits one day on a phone; production then shows the first `att_day_sheets.status = 'submitted'`. HK-A02 (PR #298) stays a separate decision. |

### EM-01 — Employee Management Master Audit
| Field | Value |
|---|---|
| Module | Employee Management |
| Category | AU — Audit |
| Requirement | Read-only inventory and EM-02–06 implementation plan. |
| Business Objective | Preserve necessary functions and consolidate mobile employee management without an HR section. |
| Priority | P1 |
| Assigned AI | ChatGPT Work |
| Dependencies | main `7fd9edd696`, Supabase catalog, live web metadata, PRs #194, #222–224, #226, #239–240. |
| Current Status | **UNDER_REVIEW** |
| Acceptance Criteria | KEEP/MERGE/IMPROVE/REMOVE/MISSING inventory, role and lifecycle contract, format separation, release verification plan. |
| Test Evidence | [Master audit](audits/EM-01_EMPLOYEE_MANAGEMENT_MASTER_AUDIT.md) and [test evidence](TEST_REPORT.md#em-01--employee-management-read-only-evidence). |
| Owner Approval | EM-01 requested 2026-11-29 Dhaka; implementation approval pending. |
| Commit / PR Link | EM-01 docs-only branch; audited SHA `7fd9edd696`. |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Authenticated role/device acceptance and exact future company templates pending. |
| Next Action | Review EM-01, settle overlap with #194/#226, then begin approved EM-02. |

| Planned task | Status | Owner / scope |
|---|---|---|
| EM-02 | REVIEW (+ EM-02A) | Claude (Owner instruction 2026-11-29) — backend: category, Company Format gate, access contract, prospect target hub, permission floor; staging verified; see entries below |
| EM-03 | PROPOSED (inputs ready after EM-02) | Claude — Mobile First pages and HR navigation cleanup |
| EM-04 | PROPOSED | ChatGPT backend / Claude UI — lifecycle and target-hub referral |
| EM-05 | PROPOSED | Claude UI / ChatGPT access review — Company Format and field collection |
| EM-06 | PROPOSED | ChatGPT independent QA / Owner release decision — live and Android acceptance |

### EM-02 — HR Removal & Employee Management Restructure (Backend)
| Field | Value |
|---|---|
| Module | Employee Management (ex-HR) |
| Category | DS — Database & Security |
| Requirement | Remove HR as a separate department; move needed HR functions under Employee Management; Staff/Official classification; Staff self profile; Manager ×2 and Zonal ×2 employee pages' backend; keep "আমার লোক" for all hubs; keep Add New / Active / Inactive / Transfer / Delete; safe DB/RPC/RLS/permission migration; keep attendance, routes, Data Entry, sorting, accounts connected. |
| Business Objective | One employee-management surface under Zonal Management; Company Format only for zonal management. |
| Priority | P1 |
| Assigned AI | Claude (per Owner EM-02 instruction 2026-11-29; EM-01 had planned ChatGPT) |
| Dependencies | EM-01 (PR #241) |
| Current Status | **🔄 2026-12-09 sync:** **DEPLOYED.** Shipped with PR #242 (merged 2026-11-29). `em02_employee_management` is on production. |
| Acceptance Criteria | (a) no HR table/RPC/permission removed; (b) `positions.employee_category`; (c) Staff/Manager cannot read or export company formats; (d) `employee_mgmt_access()` contract; (e) prospect `target_hub_id`; (f) full SQL suite green; (g) migration idempotent and applied to a prod-shaped rehearsal DB; (h) no production write. |
| Test Evidence | [TEST_REPORT § EM-02](TEST_REPORT.md#em-02--hr-removal--employee-management-backend--2026-11-29); [audit](audits/EM-02_HR_REMOVAL_EMPLOYEE_MANAGEMENT_BACKEND.md). 99 files, 2,927 assertions, 0 failing (baseline 98 / 2,879). |
| Owner Approval | ⏳ pending — migration apply to staging/production requires explicit approval |
| Commit / PR Link | branch `claude/hr-removal-employee-restructure-1xrw3x` (draft PR) |
| GitHub Issue # | — |
| Deployment Status | **🔄 2026-12-09 sync:** Staging and production: applied. |
| Blockers | None for code. (Hub CC = Official confirmed 2026-11-29. Role baseline drift is addressed by EM-02A's add-only permission floor; production apply needs approval.) |
| Next Action | Review → Owner approves staging apply → signed-in role tests → EM-03. |

### EM-02A — Permission Fix & Staging Verification
| Field | Value |
|---|---|
| Module | Employee Management (ex-HR) |
| Category | DS — Database & Security |
| Requirement | Verify and safely correct Manager / Zonal Manager employee permissions (Manager = own hub, Zonal = own zone); keep আমার লোক for all hubs; keep Staff and Manager out of Company Format; no unnecessary permission; migrate on staging and test with DEMO Staff, Manager, Zonal; confirm existing functions. |
| Business Objective | The new Employee Management pages can show data and act, with exactly the rights each role needs. |
| Priority | P1 |
| Assigned AI | Claude (Owner instruction 2026-11-29) |
| Dependencies | EM-02 (PR #242) |
| Current Status | **🔄 2026-12-09 sync:** **DEPLOYED.** PR #242 merged 2026-11-29; `em02a_employee_permissions` on production. Note: `em02a_manpower_scope_and_zonal_request_create` exists on staging only — check whether production needs it. |
| Acceptance Criteria | (a) add-only role floor with per-permission justification; (b) fail-closed Company Format check; (c) staging migration applied; (d) DEMO Staff/Manager/Zonal tests incl. cross-hub and cross-zone denials; (e) existing module connections checked; (f) SQL suite green. |
| Test Evidence | [Audit](audits/EM-02A_PERMISSION_FIX_STAGING_VERIFICATION.md); [TEST_REPORT § EM-02A](TEST_REPORT.md#em-02a--permission-fix--staging-verification--2026-11-29). Local 100 files / 2,971 assertions, 0 failing. Staging versions `20261129035334`, `20261129035344`. |
| Owner Approval | Staging apply/test: instructed 2026-11-29. Production apply: ⏳ pending, explicit approval required. |
| Commit / PR Link | PR #242 (branch `claude/hr-removal-employee-restructure-1xrw3x`) |
| GitHub Issue # | — |
| Deployment Status | **🔄 2026-12-09 sync:** Staging and production: applied (see note in status). |
| Blockers | Owner production approval. (Hub CC = Official confirmed by Owner 2026-11-29.) |
| Next Action | Review PR #242 → Owner approval → apply both migrations to production → sign-in check → EM-03. |

### EM-04 — Company Format & Employee Action Management (backend)
| Field | Value |
|---|---|
| Module | Employee Management — Company Format |
| Category | DS — Database & Security |
| Requirement | Zonal manager makes a real change, a company format, or both (A / B / C) for Add New, Active, Inactive, Transfer; reuse existing formats and RPCs; Format Only changes nothing; Company Format zonal-only; zone isolation. |
| Business Objective | Mobile-easy company files without touching employee records unless asked. |
| Priority | P1 |
| Assigned AI | Claude (backend + contract); frontend with ChatGPT Work (EM-03) |
| Dependencies | PR #242 (EM-02/02A); PR #243 (frontend) |
| Current Status | **🔄 2026-12-09 sync:** **DB ON PRODUCTION.** PR #244 was closed unmerged, but `20261129000300_em04_company_format_actions.sql` is in `main` and applied on production. Follow-up #354 (separate company-format downloads) merged 2026-12-09. |
| Acceptance Criteria | (a) no new write path for Format Only, proven by state comparison; (b) Company Format closed to Staff/Manager on RPC, RLS and direct table reads; (c) zone isolation; (d) Manager's new-staff form keeps its boxes; (e) staging apply + DEMO sessions; (f) docs and contract. |
| Test Evidence | [Audit](audits/EM-04_COMPANY_FORMAT_ACTIONS.md); local suite 101 files / 3,027 assertions, 0 failing; CI green on PR #244. Staging not yet verified. |
| Owner Approval | Design of the Manager page approved 2026-11-29. Staging apply/production: pending. |
| Commit / PR Link | PR #244, branch `claude/em-04-company-format-actions` |
| Deployment Status | **🔄 2026-12-09 sync:** Staging and production: applied. |
| Blockers | Supabase confirmation on staging apply; company sample files for Active/Inactive layouts; frontend adoption of `hr_join_form`. |
| Next Action | Verify staging state read-only → apply → DEMO sessions → finish docs → Owner review. |

### EM-04B — Dynamic Employee Profile & Universal Company Format (backend)
| Field | Value |
|---|---|
| Module | Employee Management — Profile, Company Format, Data Collection |
| Category | DS — Database & Security |
| Requirement | One Employee Profile, many Company Formats: dynamic formats (no hardcode), dynamic profile fields (Staff/Official, no duplicates), smart data collection through Pulse, permanent vs current vs action-specific data, Universal Auto Fill; Zonal controls it from mobile; Staff/Manager never see a Company Format; adding any of this needs no code, migration or app update. |
| Priority | P1 |
| Assigned AI | Claude (backend + contract); frontend ChatGPT Work (EM-03) |
| Dependencies | PR #242, #244 |
| Current Status | **🔄 2026-12-09 sync:** **DB ON PRODUCTION.** PR #246 was closed unmerged, but `20261129000400_em04b_dynamic_profile_formats.sql` is in `main` and applied on production. `em04b_access_contract_manage_flags` is on staging only — check whether production needs it. |
| Test Evidence | [Audit](audits/EM-04B_DYNAMIC_PROFILE_UNIVERSAL_FORMAT.md) §7 (29 DEMO checks, 124-check regression, Format Only state comparison) and §8 (final frontend contract); local suite 102 files / 3,082 assertions, 0 failing. |
| Owner Approval | Staging migration approved 2026-11-29. Production: pending. |
| Deployment Status | **🔄 2026-12-09 sync:** Staging and production: `em04b` applied; `em04b_access_contract_manage_flags` staging only. |
| Blockers | Frontend adoption of audit §8 (PR #243 is `dirty`, ChatGPT Work's branch); production approval. |
| Next Action | Owner review of PR #246 → ChatGPT Work builds the UI on §8 → Owner approves production apply. |

### EM-05 — Dynamic Employee Profile & Universal Company Format (frontend, mobile first)
| Field | Value |
|---|---|
| Module | Employee Management — Frontend |
| Category | FE — Frontend & Integration |
| Requirement | Build the complete mobile-first UI on the final contract (EM-04B audit §8): Format Studio (Excel sample → profile match → typed inputs → versions → default per action), Universal Company Format file maker (Add New / Active / Inactive / Transfer / Employee list / any format; modes A real / B Format Only / C both; missing-data marks; Excel / Text / PDF), Dynamic Profile boxes manager (Staff/Official, no duplicates), Smart Data Collection (Pulse field + staff popup), dynamic boxes in the profile fill, Manager page (owner-approved design), Zonal "লোক সেট". Reuse existing code; no hard-coded format. |
| Priority | P1 |
| Assigned AI | Claude (owner assigned the frontend to Claude on 2026-11-29; ChatGPT Work's EM-03 pages are the base) |
| Dependencies | PR #243 (EM-03, conflict resolved by merging #242), PR #244, PR #246 |
| Current Status | **REVIEW** — branch `claude/em-05-dynamic-profile-company-format-ui` (draft PR). Deployed to STAGING and tested as DEMO Zonal / Manager / Staff on a 390 px phone. |
| Test Evidence | TEST_REPORT.md "EM-05". `tsc -b` clean, `vite build` ok, `npm run test:nav` 17/17, parser/routes/plan/checkin tests pass. |
| Owner Approval | Development + staging test approved 2026-11-29. Production: **not approved, not deployed**. |
| Deployment Status | STAGING only (Cloudflare Pages `xzm-team-staging-web`, alias `claude-em-05-dynamic-profile`). Production: not deployed. |
| Blockers | Production approval. Active / Inactive company layouts still need the company's sample Excel (the Zonal Manager uploads it in Format Studio — no code). |
| Next Action | Owner review → merge order #242 → #243 → #244 → #246 → EM-05 → production approval. |

### EM-03 — Frontend Integration (PREPARED, not started)
| Field | Value |
|---|---|
| Status | **PROPOSED → READY after EM-02 merge** |
| Inputs ready (verified on staging with DEMO roles) | `employee_mgmt_access()`, `positions.employee_category` embed filter, `target_hub_id`, Company Format denial behaviour; handoff list in audit §5. |
| Scope | Mobile-first Staff self / Manager ×2 / Zonal ×2 pages; **Owner notes 2026-11-29:** small employee cards show the position (পদবি); no "আমার লোক" button/menu on the Team page (it stays in the personal menu); explain/keep the "অপেক্ষমাণ আবেদন" tab (requests sent by the Manager and waiting for the Zonal Manager); remove "এইচআর" labels, `/app/hr/*` menu entries and aliases (keep redirects with query/hash); no Company Format for Staff/Manager. Coordinate with ChatGPT Work's Mobile UI/UX and open PRs #194 #222 #224 #226. |

### DE-01 — Data Entry inventory and main integration
| Field | Value |
|---|---|
| Module | Data Entry |
| Category | AU — Audit |
| Requirement | Review PR #207 and current main, preserve existing behavior, integrate main into the draft, and run build and regression checks. |
| Business Objective | Establish a verified baseline for Staff and Zonal Data Entry workflows. |
| Priority | P1 |
| Assigned AI | ChatGPT Work |
| Dependencies | PR #207, project-control rules, current main at `6831f29`. |
| Current Status | **🔄 2026-12-09 sync:** **RELEASED.** PR #207 merged 2026-11-28; Data Entry migrations on production. |
| Acceptance Criteria | Feature and RPC inventory, conflict check, build, regression evidence and handover. |
| Test Evidence | [DE-01 inventory](audits/DE-01_DATA_ENTRY_INVENTORY.md) and [Test Report](TEST_REPORT.md#de-01--data-entry-integration--2026-11-28). |
| Owner Approval | ✅ DE-01 only, 2026-11-28 (Asia/Dhaka). |
| Commit / PR Link | [Draft PR #207](https://github.com/mizanurnatoresfc-bit/xzm-team/pull/207), tested code tree `61a7859`. |
| GitHub Issue # | — |
| Deployment Status | **🔄 2026-12-09 sync:** Production. |
| Blockers | Hosted DEMO sign-in, staging scheduler and Android-device evidence remain release checks outside DE-01. |
| Next Action | **🔄 2026-12-09 sync:** None. Mark CLOSED. |

### XZM-001 — ChatGPT Workspace Setup (historical)
| Field | Value |
|---|---|
| Module | Workspace / Documentation |
| Category | AU — Audit |
| Requirement | ChatGPT (Director/Architect/Auditor) side workspace attach, project context seed, Director role setup |
| Business Objective | ChatGPT-এর জন্য reliable project context + independent review authority |
| Priority | P1 |
| Assigned AI | ChatGPT |
| Dependencies | — |
| Current Status | **CLOSED** |
| Acceptance Criteria | ChatGPT attached to project context; authority split confirmed; initial review workflow established |
| Test Evidence | Prior conversation seed; no PR |
| Owner Approval | ✅ (pre-tracker) |
| Commit / PR Link | — (no code change) |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | none |
| Next Action | — closed |

### XZM-002 — Claude Workspace Setup
| Field | Value |
|---|---|
| Module | Workspace / Documentation |
| Category | AU — Audit |
| Requirement | Claude (Implementation Engineer) side workspace attach, 12-point workspace verification report in Bengali; কোনো code/DB change নয় |
| Business Objective | Setup verification, ChatGPT Independent Review trigger |
| Priority | P1 |
| Assigned AI | Claude |
| Dependencies | XZM-001 |
| Current Status | **CLOSED** |
| Acceptance Criteria | 12 items VERIFIED/UNVERIFIED/ACCESS_REQUIRED labeled; final report in Bengali; Claude attached to CLAUD.txt flow |
| Test Evidence | Conversation turn (pre-PR workflow) |
| Owner Approval | ✅ — owner replied with XZM-003 next |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | none |
| Next Action | — closed |

### XZM-003 — Project Connection Verification
| Field | Value |
|---|---|
| Module | Integrations (GitHub, Supabase, Netlify, Cloudflare, Figma, Subframe) |
| Category | AU — Audit |
| Requirement | ৬টি connector + GitHub central doc প্ল্যান; প্রকৃত tool call দিয়ে verify |
| Business Objective | Integration health baseline, ChatGPT shared view |
| Priority | P1 |
| Assigned AI | Claude |
| Dependencies | XZM-002 |
| Current Status | **IN_PROGRESS** (partial) |
| Acceptance Criteria | GitHub ✅, Supabase ✅, Netlify ✅, Cloudflare ✅, Figma ✅, Subframe ✅ — সব VERIFIED |
| Test Evidence | GitHub (`list_repos`) + Supabase (`list_projects`) results in conversation; Netlify name `xzm-team-erp` partly VERIFIED via bot comment on PR #211 |
| Owner Approval | ✅ for continuation; final CLOSE pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Netlify (site ID/branch), Cloudflare, Figma/Subframe tool calls বাকি |
| Next Action | Run `netlify-project-services-reader`, `cloudflare whoami`, `Figma whoami`, Subframe `list_projects` — back-fill `PROJECT_CONNECTIONS.md` |

### XZM-004 — Central Project Documentation Setup
| Field | Value |
|---|---|
| Module | docs/project-control |
| Category | AU — Audit / Documentation |
| Requirement | 14টি standard doc + README index, Draft PR flow, no secrets |
| Business Objective | Single source of truth for ChatGPT ↔ Claude coordination |
| Priority | P1 |
| Assigned AI | Claude |
| Dependencies | XZM-003 (partial) |
| Current Status | **🔄 2026-12-09 sync:** **MERGED** — PR #211 merged 2026-11-27. |
| Acceptance Criteria | 14 files + README created; existing `docs/*.md` untouched; no secrets; Draft PR open |
| Test Evidence | PR #211, commit `fae8218`, TEST_REPORT.md entry (PASS, docs-only) |
| Owner Approval | ⏳ pending (awaiting ChatGPT independent review then owner approval) |
| Commit / PR Link | `fae8218927270ad17068b3d20c6636de41da63d1` / [#211](https://github.com/mizanurnatoresfc-bit/xzm-team/pull/211) |
| GitHub Issue # | — (PR #211 itself) |
| Deployment Status | N/A (docs-only) |
| Blockers | ChatGPT review not yet received |
| Next Action | **🔄 2026-12-09 sync:** None. Mark CLOSED. |

### XZM-005 — Shared Task Tracker Setup (this task)
| Field | Value |
|---|---|
| Module | docs/project-control/TASK_TRACKER.md + AI_HANDOVER.md |
| Category | AU — Audit / Documentation |
| Requirement | 15-field schema, 14 categories, record XZM-001…004, GitHub Issues coordination |
| Business Objective | Zero-duplicate shared task management for both AIs |
| Priority | P1 |
| Assigned AI | Claude |
| Dependencies | XZM-004 (branched from `docs/project-control-init`) |
| Current Status | **🔄 2026-12-09 sync:** **MERGED** — tracker in `main` (with #211/#213, 2026-11-27). |
| Acceptance Criteria | New TASK_TRACKER schema in place; XZM-001…004 recorded; AI_HANDOVER updated; Draft PR open |
| Test Evidence | This PR + commit |
| Owner Approval | ⏳ pending |
| Commit / PR Link | (to be filled by commit result) |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | none |
| Next Action | **🔄 2026-12-09 sync:** None. Mark CLOSED. |

*(XZM-006 initial PROPOSED stub consolidated into the single master record below — see "XZM-006 — Backup & Recovery Verification (UNDER_REVIEW)")*

### XZM-007 — Full Web, Android & Database Audit *(planned)*
| Field | Value |
|---|---|
| Module | web/, Android source, Supabase schema |
| Category | AU — Audit |
| Requirement | সম্পূর্ণ route inventory, table inventory, RLS summary, Android version & build config |
| Business Objective | Accurate CURRENT_SYSTEM_MAP for future planning |
| Priority | P1 |
| Assigned AI | Claude (web + DB) + separate Android pass |
| Dependencies | XZM-004, XZM-006 (so rollback is safe to rely on) |
| Current Status | **PROPOSED** |
| Acceptance Criteria | CURRENT_SYSTEM_MAP.md fully populated; PENDING markers removed; code-grep-backed route list |
| Test Evidence | future |
| Owner Approval | ⏳ pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | none |
| Next Action | Approval → start with route grep |

### XZM-008 — Business Requirements Mapping *(planned)*
| Field | Value |
|---|---|
| Module | COMPANY_RULES.md + REPORT_FORMATS.md + REQUIREMENTS.md |
| Category | CR — Company Reporting / ZM |
| Requirement | কোম্পানির নির্ধারিত Excel report format-এর চূড়ান্ত column list; প্রতিটি business rule-কে code module-এর সাথে map |
| Business Objective | Report consumer satisfaction, implementation gap visibility |
| Priority | P1 |
| Assigned AI | ChatGPT (business analyst) + Claude (code mapping) |
| Dependencies | XZM-007 |
| Current Status | **PROPOSED** |
| Acceptance Criteria | REPORT_FORMATS.md-এ প্রতিটি report-এর final column list; REQUIREMENTS.md-এ gap analysis |
| Test Evidence | future |
| Owner Approval | ⏳ pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Needs owner-provided Excel samples |
| Next Action | Owner provides sample reports |

### XZM-009 — Master Development Roadmap *(planned)*
| Field | Value |
|---|---|
| Module | docs/project-control/REQUIREMENTS.md + new ROADMAP.md (optional) |
| Category | FD — Future Development |
| Requirement | 3–6 মাসের phased roadmap; XZM-### IDs with target weeks |
| Business Objective | Shared delivery plan, capacity visibility |
| Priority | P2 |
| Assigned AI | ChatGPT (product) + Claude (technical) + Owner (priority) |
| Dependencies | XZM-006, XZM-007, XZM-008 |
| Current Status | **PROPOSED** |
| Acceptance Criteria | Phased roadmap approved by owner + ChatGPT; linked to task IDs |
| Test Evidence | future |
| Owner Approval | ⏳ pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Needs XZM-008 output |
| Next Action | Complete XZM-006 → 007 → 008 → start |

### XZM-006 — Backup & Recovery Verification
| Field | Value |
|---|---|
| Module | Infrastructure / Documentation (Supabase PITR, Netlify rollback, GitHub branch protection, Android signing, Cloudflare DNS) |
| Category | AU — Audit (Database & Security scope) |
| Requirement | Read-only audit of backup, disaster recovery and rollback readiness across GitHub, Supabase, Netlify, Cloudflare, Android signing; RPO/RTO documented |
| Business Objective | Known-good recovery posture before any production task; disaster recovery readiness |
| Priority | P1 |
| Assigned AI | Claude (verification) + Owner (dashboard access where needed) |
| Dependencies | XZM-003, XZM-004 |
| Current Status | **UNDER_REVIEW** |
| Acceptance Criteria | 18-asset matrix + drift findings + 7 recovery scenarios + 9 action items + 10 verification items + XZM-006A..I sub-tasks documented in central audit file; 6-point correction pass applied (Free-plan PITR, Edge Function download feasibility, version-wise migration drift, preview/prod binding split, personal path redaction, XZM-006I added) |
| Test Evidence | `docs/project-control/audits/XZM-006_BACKUP_RECOVERY.md` (full deep verification + 6-point correction pass, 2026-11-27) |
| Owner Approval | ⏳ pending |
| Commit / PR Link | Initial: XZM-004R PR #213 (merged `24b348d`). Deep verification: XZM-006-Deep PR (this PR) |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Awaiting ChatGPT Independent Second Review on deep verification |
| Next Action | ChatGPT Second Review of 6-point correction pass → Owner approves XZM-006A..I → open each as separate PR |

### XZM-006A — Android Signing Key: Original Backup + Match Verification + Encrypted Storage
| Field | Value |
|---|---|
| Module | Android signing / CI secrets |
| Category | DS — Database & Security |
| Requirement | Three-part procedure delivered in `docs/project-control/audits/XZM-006A_ANDROID_SIGNING_KEY.md`: (a) six-location Owner checklist for finding the original keystore; (b) `apksigner verify --print-certs` fingerprint extraction from the live APK + `keytool -list -v` match verification against any found `.jks`; (c) GPG-AES256 encrypted bundle (keystore + keystore.properties + README) stored in two independent locations (password-manager vault + offline media), passphrase kept separately |
| Business Objective | Remove CRITICAL single-point-of-failure on Android update channel |
| Priority | P0 (CRITICAL) |
| Assigned AI | Claude (procedure doc — done) + Owner (locate file + encrypt + store) |
| Dependencies | XZM-006 §3.3 Owner verification |
| Current Status | **UNDER_REVIEW** — audit doc complete; awaiting ChatGPT review + Owner execution |
| Acceptance Criteria | Owner locates matching `.jks`; `apksigner`/`keytool` SHA-256 verification passes; two encrypted off-GitHub copies in independent locations; public fingerprint recorded in PROJECT_CONNECTIONS.md §11; R-001 moves OPEN → MITIGATED |
| Test Evidence | `docs/project-control/audits/XZM-006A_ANDROID_SIGNING_KEY.md` + workflow line-item citations into `.github/workflows/android-apk.yml` (lines 115–140, 171–196) |
| Owner Approval | ⏳ pending |
| Commit / PR Link | PR `docs/xzm-006ab-critical-backup-recovery` (this PR) |
| GitHub Issue # | — |
| Deployment Status | N/A (docs-only + Owner-executed manual steps) |
| Blockers | Owner performs §2 checks 1–6 on their machine |
| Next Action | Owner runs §2 (locate) → §3.1 Method A (extract fingerprint) → §4 (verify match) → §5 (encrypted backup) |
| Follow-up impl PR | **XZM-006A-impl** — `scripts/verify-apk-signer.sh` + `scripts/verify-local-keystore.sh` + PROJECT_CONNECTIONS.md §11 fingerprint record + RISK_REGISTER R-001 → MITIGATED (opened after Owner steps 1–3 complete) |
| Conflict check | No XZM-006A elsewhere — SAFE |

### XZM-006B — Supabase Backup Plan: Production Identification + DB/Schema/Auth/RLS/RPC/Storage + Daily Automation + Retention/Cost/Recovery
| Field | Value |
|---|---|
| Module | Supabase (DB, Auth, RLS, RPC, Storage, Edge Function secrets, Realtime) + production-binding documentation |
| Category | DS — Database & Security |
| Requirement | Owner approved staying on Supabase Free with encrypted database and separate Storage backups to private Cloudflare R2. Retain 14 daily, 12 weekly and 12 monthly copies. See the audit plan for dashboard-only configuration coverage. Confirm the effective published Supabase URL before targeting production. |
| Business Objective | Known-good recovery posture for every Supabase sub-system; no ambiguity about which project is production; measurable RPO/RTO |
| Priority | P1 (HIGH) |
| Assigned AI | ChatGPT Work (implementation and verification) + Claude (audit plan in #215) + Owner (R2 checkout and production authorization) |
| Dependencies | XZM-006 §6.2, §5.2 |
| Current Status | **IN_PROGRESS** — approach approved and issue opened. Backup activation and first run pending. |
| Acceptance Criteria | Plan decision recorded in DECISION_LOG; backup workflow green on first run; first encrypted dump landed on primary target; `supabase-config/` folder seeded; `VITE_SUPABASE_URL` + production annotation in PROJECT_CONNECTIONS.md; R-010 + R-011 → MITIGATED |
| Verified in this PR (read-only) | Production project ref = `ndgnhvbpmtxrpplgsslz` (8 signals cross-match); 181 tables (all RLS-enabled) + 1 view + 468 RPCs + 255 policies + 7 private Storage buckets + 85 auth users + ~200 MB DB + ~5.5 MB storage; API URL `https://ndgnhvbpmtxrpplgsslz.supabase.co` |
| Test Evidence | — |
| Owner Approval | Approved 2026-11-27 (Asia/Dhaka) — keep Free and use private R2. |
| Commit / PR Link | Audit plan [#215](https://github.com/mizanurnatoresfc-bit/xzm-team/pull/215) |
| GitHub Issue # | [#216](https://github.com/mizanurnatoresfc-bit/xzm-team/issues/216) |
| Deployment Status | N/A |
| Blockers | R2 active and Standard bucket verified private. Backup credentials and effective Supabase URL in the published build still pending. |
| Next Action | Owner confirms `VITE_SUPABASE_URL` from Netlify Site Settings → records in PROJECT_CONNECTIONS.md §10; picks plan option; provisions R2 bucket + API token |
| Follow-up impl PR | **XZM-006B-impl** — `.github/workflows/supabase-daily-backup.yml` + `docs/project-control/supabase-config/*.md` + PROJECT_CONNECTIONS.md §10 + BACKUP_LOG.md (opened after Owner decisions) |
| Conflict check | No XZM-006B elsewhere — SAFE |

### XZM-006C — Supabase Migration Drift Reconciliation (structural, per-migration) *(proposed)*
| Field | Value |
|---|---|
| Module | `supabase/migrations/` |
| Category | DS |
| Requirement | Per-migration decision pass across **29 names present in live but missing from repo** (`probe_delete`, `probe_alter`, `vehicle_ops_index`, `vehicle_ops_a`..`_d`, `vehicle_ops_b1a`, `vehicle_ops_b2`, `vehicle_ops_fix_log_list`, `hub_issues_a..e_*`, `workforce_attendance_a`/`_b1`/`_b2`, `workforce_manager_book_a..d`, `work_focus_and_zonal_hub_transfer`, `staff_self_employee_scope`, `role_based_menus`, `role_sidebar_menu_system`, `add_ai_plan_to_route_day_plans`, `fleet_office_kinds`, `hub_registers_pending_release`, `manager_hub_registers`) **and 16 names present in repo but missing from live** (`hub_issues`, `workforce_attendance`, `workforce_manager_book`, `vehicle_ops`, `work_focus`, `zonal_hub_transfer`, `att_versions_windows`, `daily_register_own_month`, `list_tools_permission`, `pending_manager_review`, `pending_month_report`, `route_places`, `route_settings`, `staff_pending_snapshots`, `staff_work_profile`, `zone_group_and_contact`). For each: either adopt live version into repo, retire repo version, or write a bridge migration. Also note 124 timestamp mismatches across 2026-11-15…2026-11-27 (repo uses pseudo-sequential; live uses real clock) and decide whether to re-timestamp the repo files to match live. See XZM-006 audit §3.1 |
| Business Objective | Repo = authoritative recovery source for schema; clean restore from repo reproduces live |
| Priority | P1 (HIGH) |
| Assigned AI | ChatGPT Backend Team (intent review per migration) + Claude (file commit after approval) |
| Dependencies | XZM-006 §3.1 |
| Current Status | **PROPOSED** |
| Acceptance Criteria | Every 29 live-only + 16 repo-only name resolved (reconciled, bridged, or formally discarded); timestamp convention decision recorded in DECISION_LOG; clean restore from repo into the staging project produces live schema (verified by XZM-006I) |
| Test Evidence | — |
| Owner Approval | ⏳ pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | ChatGPT Backend Team scope decision per orphan |
| Next Action | ChatGPT Backend Team reviews orphan list |
| Conflict check | No XZM-006C elsewhere — SAFE |

### XZM-006D — Cloudflare DNS + Workers + Netlify Rollback Runbook *(proposed)*
| Field | Value |
|---|---|
| Module | Cloudflare DNS, Cloudflare Workers, Netlify |
| Category | DS + DP |
| Requirement | Export `xzmteam.com` zone file (Owner); commit redacted zone inventory; write rollback runbooks for Cloudflare Workers deployments + Netlify deploys; document DNS audit-log retention |
| Business Objective | Known-good DNS + edge rollback procedures |
| Priority | P1 (HIGH) |
| Assigned AI | Owner (zone export) + Claude (runbook) |
| Dependencies | XZM-006 §6.5 |
| Current Status | **PROPOSED** |
| Acceptance Criteria | Zone file exported off-GitHub; rollback runbooks committed; R-005 moves from OPEN → MITIGATED |
| Test Evidence | — |
| Owner Approval | ⏳ pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Owner Cloudflare dashboard access |
| Next Action | Owner exports zone file |
| Conflict check | No XZM-006D elsewhere — SAFE |

### XZM-006E — Missing Edge Functions Source Recovery *(proposed, re-scoped)*
| Field | Value |
|---|---|
| Module | `supabase/functions/nodi-route-plan`, `supabase/functions/osm-fetch-places` |
| Category | DS |
| Requirement | **Retrieve** deployed source from live via `supabase functions download nodi-route-plan --project-ref ndgnhvbpmtxrpplgsslz` and `supabase functions download osm-fetch-places --project-ref ndgnhvbpmtxrpplgsslz` (CLI; Dashboard Download button is an equivalent manual path). Review retrieved source against call sites in `web/` + migrations for correctness and missing imports. Commit to repo under Owner approval + ChatGPT Backend Team contract. Earlier "re-author from scratch" fallback is retained only if the download fails for a specific function. |
| Business Objective | Redeployability of all 6 live edge functions from the repo |
| Priority | P1 (HIGH) |
| Assigned AI | Claude (download + review) + ChatGPT Backend Team (contract & approval) |
| Dependencies | XZM-006 §3.2 |
| Current Status | **PROPOSED** |
| Acceptance Criteria | Source for both functions committed to `supabase/functions/`; redeploy dry-run succeeds in a non-production target (optionally inside XZM-006I); R-004 moves from OPEN → MITIGATED |
| Test Evidence | — |
| Owner Approval | ⏳ pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Owner approval + ChatGPT Backend Team contract |
| Next Action | ChatGPT Backend Team contracts the retrieval + commit plan |
| Conflict check | No XZM-006E elsewhere — SAFE |

### XZM-006F — Git Tag Policy + First Live Tag *(proposed)*
| Field | Value |
|---|---|
| Module | Git tags / releases |
| Category | DP — Deployment |
| Requirement | Adopt per-release tagging policy; tag the current live commit (`24b348d` or next post-approval live SHA) as `v2026.11.27-live` (or appropriate date) |
| Business Objective | Named "last known good" for rollback audit |
| Priority | P2 (MEDIUM) |
| Assigned AI | Claude |
| Dependencies | XZM-006 §3.5 |
| Current Status | **PROPOSED** |
| Acceptance Criteria | First tag pushed; policy documented in CHANGELOG + DEPLOYMENT_LOG; R-006 moves from OPEN → MITIGATED |
| Test Evidence | — |
| Owner Approval | ⏳ pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Owner approval |
| Next Action | Owner approves tag strategy |
| Conflict check | No XZM-006F elsewhere — SAFE |

### XZM-006G — RPO/RTO Owner Questionnaire + Target Definition *(proposed)*
| Field | Value |
|---|---|
| Module | Documentation (Business inputs → DR targets) |
| Category | AU — Audit |
| Requirement | Collect Owner's max tolerable data-loss window (RPO) + restore-time window (RTO) per system tier (DB, Netlify, Cloudflare DNS, Android signing, Edge Functions); record in RISK_REGISTER + AUDIT_REPORT |
| Business Objective | Measurable DR targets to test against drills |
| Priority | P2 (MEDIUM) |
| Assigned AI | Owner (business inputs) + ChatGPT (DR target review) + Claude (doc) |
| Dependencies | XZM-006 §6.7 |
| Current Status | **PROPOSED** |
| Acceptance Criteria | RPO + RTO numbers filled for each tier; drill success criteria defined |
| Test Evidence | — |
| Owner Approval | ⏳ pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Owner business inputs |
| Next Action | Questionnaire delivered to Owner |
| Conflict check | No XZM-006G elsewhere — SAFE |

### XZM-006H — Supabase Security Advisors Remediation (7 findings) *(proposed)*
| Field | Value |
|---|---|
| Module | Supabase RLS + security_definer views/functions + extensions |
| Category | DS |
| Requirement | Fix 1 ERROR (`rls_enabled_no_policy` on `v_user_sidebar`) + 5 WARN categories + 1 INFO (`auth_leaked_password_protection`) — one migration per logical category |
| Business Objective | Clean security posture; reduce latent privilege-escalation risk |
| Priority | P2 (MEDIUM) |
| Assigned AI | ChatGPT Backend Team (fix migrations) + Claude (verification) |
| Dependencies | XZM-006 §3.4 |
| Current Status | **PROPOSED** |
| Acceptance Criteria | `get_advisors` returns 0 ERROR; WARN count reduced to known-accepted; R-007 moves from OPEN → MITIGATED |
| Test Evidence | — |
| Owner Approval | ⏳ pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | ChatGPT Backend Team scope |
| Next Action | ChatGPT Backend Team scopes fix migrations per category |
| Conflict check | No XZM-006H elsewhere — SAFE |

### XZM-006I — Isolated Backup Restore Test *(proposed)*
| Field | Value |
|---|---|
| Module | Supabase (DB restore drill) + Netlify (preview site) + Edge Functions deployment (staging) |
| Category | DS + AU |
| Requirement | One end-to-end drill in isolation: (a) take a `supabase db dump` of production (`ndgnhvbpmtxrpplgsslz`); (b) restore it into the staging project (`mbpjvqeizwjjsvnbjerb`, `xzm-team-staging`); (c) apply the repo's edge-function source + `supabase functions deploy` into the staging project; (d) deploy the current `web/dist` to a preview Netlify site bound exclusively to staging (separate build env; **no production secrets, domains or env vars reused**); (e) run a documented smoke sequence (login, one read, one write, one edge-function call); (f) measure wall-clock RPO and RTO; (g) tear down the preview site and reset staging. |
| Business Objective | First measured end-to-end DR validation; feeds RPO/RTO numbers into XZM-006G |
| Priority | P2 (MEDIUM) |
| Assigned AI | ChatGPT Backend Team (plan) + Owner (approval + secrets provisioning for staging) + Claude (runbook + execution log) |
| Dependencies | XZM-006B (dump mechanism available) + XZM-006E (edge sources committed) + Owner approval |
| Current Status | **PROPOSED** |
| Acceptance Criteria | Drill executed in a session scheduled specifically for it; RPO + RTO numbers recorded; staging reset to empty; drill report committed under `docs/project-control/audits/XZM-006I_RESTORE_DRILL.md`; R-002 moves from OPEN → MITIGATED |
| Test Evidence | — |
| Owner Approval | ⏳ pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | XZM-006B + XZM-006E completion; dedicated drill window; isolated-staging secret set |
| Next Action | ChatGPT Backend Team drafts drill plan + hard-constraint checklist (no shared bindings) |
| Conflict check | No XZM-006I elsewhere in TASK_TRACKER — SAFE (new namespace letter) |

### XZM-007A/B-1 — Audit Batch 1 *(evidence gap)*
| Field | Value |
|---|---|
| Module | Audit |
| Category | AU |
| Requirement | First-batch audit of XZM TEAM subsystems (originally planned) |
| Business Objective | Historical coverage; input to CURRENT_SYSTEM_MAP |
| Priority | P2 |
| Assigned AI | Claude |
| Dependencies | — |
| Current Status | **EVIDENCE_NOT_ON_FILE** (re-audit pending Owner decision) |
| Acceptance Criteria | Re-audit report under new task `XZM-007A/B-1R` upon Owner approval |
| Test Evidence | None — searched 164 remote branches + Project docs + GitHub API on 2026-11-27, no artefact found |
| Owner Approval | ⏳ pending (decide: re-audit vs cancel) |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Owner decision |
| Next Action | Owner decision |

### XZM-007A/B-2 — Accounts Audit (Batch 2) *(evidence gap)*
| Field | Value |
|---|---|
| Module | Accounts |
| Category | AU |
| Requirement | Accounts module audit (originally planned) |
| Business Objective | Historical coverage; input to CURRENT_SYSTEM_MAP |
| Priority | P2 |
| Assigned AI | Claude |
| Dependencies | — |
| Current Status | **EVIDENCE_NOT_ON_FILE** (re-audit pending Owner decision) |
| Acceptance Criteria | Re-audit report under new task `XZM-007A/B-2R` upon Owner approval |
| Test Evidence | None — same search as Batch 1 |
| Owner Approval | ⏳ pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Owner decision |
| Next Action | Owner decision |

### XZM-007A/B-3 — Zonal Management & Employee Duty Audit (Batch 3) *(under review)*
| Field | Value |
|---|---|
| Module | Zonal Management + Employee & Duty Management + Planning & Control |
| Category | AU — Audit |
| Requirement | Read-only Batch 3 feature audit at HEAD `2836a07` |
| Business Objective | Feature coverage evidence for ChatGPT independent review |
| Priority | P1 |
| Assigned AI | Claude |
| Dependencies | XZM-006 |
| Current Status | **UNDER_REVIEW** |
| Acceptance Criteria | 29-item matrix (23 SOURCE VERIFIED / 6 PARTIAL / 0 NOT FOUND / 0 RUNTIME VERIFIED / 5 ACCESS REQUIRED); 5 gap items (G-1..G-5) + 3 new findings (G-6..G-8) + 3 folder-hygiene findings (G-A7-1..3) |
| Test Evidence | `docs/project-control/audits/XZM-007AB-3_BATCH3_ZONAL_DUTY_AUDIT.md` + `XZM-007AB-3_BATCH3_CORRECTION.md` |
| Owner Approval | ⏳ pending |
| Commit / PR Link | XZM-004R consolidation (this PR) |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Awaiting ChatGPT independent review |
| Next Action | ChatGPT review → open G-1..G-8 as task IDs (XZM-010..016 already proposed below) |

### XZM-007A/B-4 — Courier Operations & Planning Audit (Batch 4)
| Field | Value |
|---|---|
| Module | Courier Operations & Planning |
| Category | AU — Audit |
| Requirement | Read-only Batch 4 audit at HEAD `2836a07` covering Merchant Pickup, Data Entry, Route Management, Rider Assignment, Backup Rider, Morning Attendance, Zonal Route Approval, Published Route Plan, Pickup/Delivery Return, Sorting Center, Big Parcel, Vehicle Load, Hub-wise Operations Report, Zonal Manager Control, Web ↔ Android Sync |
| Business Objective | Feature coverage evidence for ChatGPT independent review |
| Priority | P1 |
| Assigned AI | Claude |
| Dependencies | XZM-007A/B-3 |
| Current Status | **UNDER_REVIEW** |
| Acceptance Criteria | 42-item matrix (35 SOURCE VERIFIED / 4 SOURCE PARTIAL / 3 NOT FOUND / 0 RUNTIME VERIFIED / 0 ACCESS REQUIRED); Fair Work Distribution analysis (§6); 5 Batch-4 findings (B4-G-1..B4-G-5) mapped to proposed XZM-011/014/015/016 |
| Test Evidence | `docs/project-control/audits/XZM-007AB-4_BATCH4_COURIER_OPS_AUDIT.md` (ported to central folder in XZM-004R Review-Response) |
| Owner Approval | ⏳ pending |
| Commit / PR Link | XZM-004R consolidation (PR #213) |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Awaiting ChatGPT independent review |
| Next Action | ChatGPT review → Owner approval on B4-G findings → open XZM-011/014/015/016 as separate approved PRs |

### XZM-010 — Problem Center Enhancement *(proposed)*
| Field | Value |
|---|---|
| Module | Issues / Hub Problem Center |
| Category | ZM + UX |
| Requirement | Auto-routing hub problem → zonal → hub-manager/call-center + per-rider tag + hub-wise leaderboard |
| Business Objective | Faster rider problem resolution; accountability |
| Priority | P2 |
| Assigned AI | TBD (ChatGPT scope + Claude UI, pending approval) |
| Dependencies | XZM-007A/B-3 Finding G-1 |
| Current Status | **PROPOSED** |
| Acceptance Criteria | Clarified scope vs existing `Issues.tsx`; implementation plan; owner approval |
| Test Evidence | — (none yet; task not approved) |
| Owner Approval | ⏳ pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Owner clarification whether existing `Issues.tsx` is intended target |
| Next Action | Clarify scope with Owner |

### XZM-011 — Smart Route & Backup Manpower Planning *(proposed)*
| Field | Value |
|---|---|
| Module | zonal.plan RPC + RoutePlan.tsx |
| Category | COP + ZM |
| Requirement | Capacity-surge logic (less-busy routes first → spare pool); backup rider suggestion engine; confirmation vs auto-dispatch |
| Business Objective | Handle parcel-count spikes without manual re-shuffling by zonal/hub manager |
| Priority | P1 |
| Assigned AI | ChatGPT Backend Team (RPC) + Claude (UI) |
| Dependencies | XZM-007A/B-3 Finding G-2, XZM-007A/B-4 B4-G-2 |
| Current Status | **PROPOSED** |
| Acceptance Criteria | Backend audit of `zonal.plan` SQL + UI confirmation flow approved |
| Test Evidence | — |
| Owner Approval | ⏳ pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Awaiting Owner approval |
| Next Action | Owner approval → backend contract to ChatGPT Backend Team |

### XZM-012 — Hub Switching Development
| Field | Value |
|---|---|
| Module | Global working hub |
| Category | UX |
| Requirement | Move the existing working hub selector into the shared header and verify hub-scoped pages and backend boundaries |
| Business Objective | Keep the selected working hub consistent and prevent saving an open form under a different hub |
| Priority | P1 |
| Assigned AI | ChatGPT |
| Dependencies | XZM-007A/B-3 Finding G-3 |
| Current Status | **🔄 2026-12-09 sync:** **MERGED** — PR #219 merged 2026-11-28 (hub switching in the global header). |
| Acceptance Criteria | Shared header, per-user persistence, safe switching, server-enforced access and verified web/Android module coverage |
| Test Evidence | TEST_REPORT.md, XZM-012 |
| Owner Approval | ✅ Development approved in the XZM-012 request |
| Commit / PR Link | `6506ef3` / [Draft #219](https://github.com/mizanurnatoresfc-bit/xzm-team/pull/219) |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Data Entry depends on open draft #207 and its route/RPC contracts. Physical Android WebView and production authorization parity remain unverified. Existing offline route SQL fixture can fail across Dhaka midnight. |
| Next Action | Review draft, coordinate open PR overlap and complete the remaining module and role checks before requesting deployment approval. |

### XZM-013 — Employee Duty Evidence *(proposed)*
| Field | Value |
|---|---|
| Module | hubApi.taskComplete + EvidencePicker |
| Category | EDM + UX |
| Requirement | Policy: whether duty completion requires evidence (photo/file) attach via EvidencePicker |
| Business Objective | Compliance proof for duty completion when demanded by ops/HR |
| Priority | P3 |
| Assigned AI | TBD (Owner policy → Claude UI) |
| Dependencies | XZM-007A/B-3 Finding G-4 |
| Current Status | **PROPOSED** |
| Acceptance Criteria | Owner policy decision documented + (if yes) implementation plan |
| Test Evidence | — |
| Owner Approval | ⏳ pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Awaiting Owner policy decision |
| Next Action | Owner policy decision |

### XZM-014 — Fair Workload & Performance Evaluation *(proposed)*
| Field | Value |
|---|---|
| Module | wf_daily_ops + zonal dashboard + StaffWorkProfile |
| Category | EDM + CR |
| Requirement | Fairness index for staff data entries — detect when parcel distribution skews peer ranking; peer-average comparison strip; evaluation safeguard flag |
| Business Objective | Prevent mis-ranking of staff when route planner (not staff) assigned the parcel load; address Owner's self-reinforcing-bias concern (B4-G-4) |
| Priority | P2 |
| Assigned AI | ChatGPT Backend Team (fairness RPC) + Claude (UI) |
| Dependencies | XZM-007A/B-3 Correction Finding G-6 + XZM-007A/B-4 Finding B4-G-4 |
| Current Status | **PROPOSED** |
| Acceptance Criteria | Peer-average comparison + fairness badge in StaffWorkProfile + consecutive-under-average flag |
| Test Evidence | — |
| Owner Approval | ⏳ pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Awaiting Owner approval |
| Next Action | Owner approval → scope confirmation |
| Conflict check | No XZM-014 elsewhere — SAFE |

### XZM-015 — Daily Three-Slot Operations Reporting *(proposed)*
| Field | Value |
|---|---|
| Module | hub_ops_reports + OperationsCollection |
| Category | CR + COP |
| Requirement | Add `report_slot` / `shift` field to `hub_ops_reports`; enforce morning/mid/night submissions |
| Business Objective | Match business rule of 3-times-daily hub ops reporting (B4-G-5) |
| Priority | P2 |
| Assigned AI | ChatGPT Backend Team (schema) + Claude (UI) |
| Dependencies | XZM-007A/B-3 Correction Finding G-7 + XZM-007A/B-4 Finding B4-G-5 |
| Current Status | **PROPOSED** |
| Acceptance Criteria | Migration adds slot column + UI prompts for missed slots |
| Test Evidence | — |
| Owner Approval | ⏳ pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Awaiting Owner approval |
| Next Action | Owner approval → backend contract |
| Conflict check | No XZM-015 elsewhere — SAFE |

### XZM-016 — Route Approval Push Notification *(proposed)*
| Field | Value |
|---|---|
| Module | route_plan_decide + push-send edge function |
| Category | COP + WA |
| Requirement | On route plan approval, automatically push notification to each assigned rider (currently manual "আবার পাঠান") |
| Business Objective | Rider gets today's assignment without hub manager re-sending (B4-G-3) |
| Priority | P2 |
| Assigned AI | ChatGPT Backend Team (RPC hook) + Claude (test) |
| Dependencies | XZM-007A/B-3 Correction Finding G-8 + XZM-007A/B-4 Finding B4-G-3 |
| Current Status | **PROPOSED** |
| Acceptance Criteria | Approval triggers `private.notify()` for every rider on the plan |
| Test Evidence | — |
| Owner Approval | ⏳ pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Awaiting Owner approval |
| Next Action | Owner approval → backend contract |
| Conflict check | No XZM-016 elsewhere — SAFE |

### XZM-017 — Operations Report Export *(proposed)*
| Field | Value |
|---|---|
| Module | OperationsCollection + wf_daily_ops |
| Category | CR |
| Requirement | Explicit Excel export pathway for daily ops (pickup / delivery / returns), zonal-configurable column layout |
| Business Objective | Match courier company report format consumption |
| Priority | P2 |
| Assigned AI | Claude |
| Dependencies | XZM-007A/B-3 Correction Q.3.11 (PARTIAL) + XZM-008 column spec |
| Current Status | **PROPOSED** |
| Acceptance Criteria | Downloadable XLSX from Operations Collection respecting Zonal column config |
| Test Evidence | — |
| Owner Approval | ⏳ pending |
| Commit / PR Link | — |
| GitHub Issue # | — |
| Deployment Status | N/A |
| Blockers | Awaiting Owner approval + XZM-008 column spec |
| Next Action | Owner approval → design XLSX export |
| Conflict check | No XZM-017 elsewhere — SAFE |

### XZM-018 — Operation Center Phase 1 (independent-review corrections of PR #222)
| Field | Value |
|---|---|
| Module | AppShell (ROUTES group) + HubOps (OperationCenterDashboard) |
| Category | ZM + UX |
| Requirement | Central Operation Dashboard tab on `/app/zonal/hub-ops` (default `tab=center`), 12 KPI tiles, drill-down to existing pages, zonal manager quick-link grid. Additive, read-only; no new RPC/table. Independent-review corrections: (a) missing-data vs actual-zero, (b) preserve zone/hub/date on drill-down, (c) per-tile and per-quick-link permission check, (d) "অসম্পূর্ণ কাজ" tile opens the pending-tasks list, (e) Approval count and Approval details share the same source, (f) Hub filter, (g) zone change hides stale data. |
| Business Objective | Zonal manager starts the day on one central page; separate Task ID from XZM-014 Fair Workload so the two don't contend. |
| Priority | P2 |
| Assigned AI | Claude (frontend) |
| Dependencies | — (uses existing `hub_ops_summary` + `zm_dashboard` RPCs) |
| Current Status | **🔄 2026-12-09 sync:** **SHIPPED via Quick Release** — PR #222 was closed unmerged; its content went to `main` with PR #249 (merged 2026-11-29). |
| Acceptance Criteria | (1) Missing data shows "—", actual zero shows "০". (2) KPI and quick-link drill-downs carry `zone`, `hub`, `date` query params. (3) Every KPI tile and quick link is gated by the same permissions as its destination page. (4) "অসম্পূর্ণ কাজ" tile links to `/app/zonal?tab=tasks` (the pending-tasks list). (5) "অনুমোদনের অপেক্ষায়" tile and its drill-down both use `claims_pending + awaiting_confirmation`, destination `/app/zonal/requests`. (6) Hub filter added; picking a hub scopes KPIs to that hub. (7) Changing the zone hides stale summary (`sum.data.zone_id !== zone`) and the component is remounted via `key={zone}`. (8) `npm run test:nav`, `test:parser`, `test:routes`, `test:plan`, `test:checkin` all pass. |
| Test Evidence | See TEST_REPORT.md section 20 (XZM-018). |
| Owner Approval | ⏳ pending (post review-fix) |
| Commit / PR Link | PR #222 (branch `feat/xzm-014-operation-center-phase-1`; keep branch name for history, but task ID is **XZM-018** — XZM-014 Fair Workload Task ID is intact and separate) |
| GitHub Issue # | — |
| Deployment Status | N/A (not yet merged) |
| Blockers | None |
| Next Action | ChatGPT independent re-review → owner approval → merge |
| Conflict check | XZM-014 (Fair Workload) retains its own Task ID and scope; XZM-018 is the Operation Center work. SAFE. |

### HK-04 — Pickup & Merchant Return Register (পিকআপ ও মার্চেন্ট রিটার্ন খাতা)
| Field | Value |
|---|---|
| Module | `/app/hub-registers/pickup-return` — rider, hub-manager and zonal-manager panels, main register (day / month / older days) |
| Category | Hub registers (পিকআপ ও মার্চেন্ট ফেরত খাতা) |
| Requirement | Owner brief 2026-11-30 (Bangla): four rider inputs (pickup parcels, pickup merchants, return parcels, return merchants) + optional note, zero accepted, empty is not zero, rider name automatic; manager approves / corrects / sends back with a reason / writes for a rider, and approval or the manager's own save puts the numbers on the main register — no separate Final Submit; smart dashboard of six numbers with names; day, month, older-day register with per-person and per-date totals and four separate totals (monthly merchants = sum of the daily numbers); zonal manager assigns / removes duty, sets the report time, watches every hub, the day closes by itself at the time and opens again only with a reason; Bangladesh time; mobile first, small yellow hub chip in the header, no hub/zone selector inside the page; no connection to Data Entry; HK-01 and HK-02 unchanged. |
| Business Objective | A rider on a phone reports the day's pickups and merchant returns in one tap; the hub manager reviews on a phone; the zonal manager sees every hub and controls the cut-off. |
| Priority | P1 |
| Assigned AI | Claude |
| Dependencies | HK-01 (#254, #256), HK-02 (#258, #263, #266), the duty list `wf_register_duty` (#227), existing permissions `ops.staff_daily.view/edit`, `hr.attendance.configure`. PR #225 (ChatGPT draft) reviewed, not reused. |
| Current Status | **🔄 2026-12-09 sync:** **RELEASED.** PR #280 merged 2026-11-30; the three `hk04_pickup_return_register` migrations are on production. Follow-up kind split (pickup / return): PR #326 merged 2026-12-03, but its migrations (`20261202210000`–`20261202210600`) are on **staging only**; production-readiness PR #356 (rollback + CI rehearsal) is a draft. |
| Acceptance Criteria | (1) Four boxes; zero accepted; an empty box refused by the page and the database. (2) Merchants cannot exceed parcels and parcels need a merchant. (3) One row per person per date (duplicate = same row, revision +1; stale revision refused). (4) Manager: approve, correct, send back (reason), write for a rider; manager cannot approve his own entry. (5) Only approved / manager-written rows are on the register totals. (6) Dashboard: assigned, wrote himself, not sent, manager wrote, approved, sent back — names behind each. (7) Month: per person and per date, four totals apart, merchants summed. (8) Report time per hub (06:00–23:59, Dhaka), closes by itself, reopened only by the zonal manager with a reason, closes again when the hours end. (9) RLS: tables closed to direct access; cross-hub and cross-zone refused. (10) HK-01, HK-02, Accounts, Data Entry and `wf_daily_ops` untouched. |
| Test Evidence | Local PostgreSQL 16: full suite 3,445 assertions, 0 failing files (144 new). Web: `test:hk04` 13, nav 17, registers 14, hk02 20, routes 24, plan 16, checkin 19, parser 11; TypeScript and build clean. Real browser workflow (`scripts/role-demo/hk04.mjs`, Rider + Hub Manager + Zonal Manager; phone, PC, Android-sized with a Capacitor stand-in): 159 checks, 0 failed. Details: TEST_REPORT “HK-04”. |
| Owner Approval | ⏳ pending |
| Commit / PR Link | PR #280 |
| Deployment Status | **🔄 2026-12-09 sync:** Register: production. Kind split: staging only. |
| Blockers | Real Android WebView and hosted staging / production runs are not possible from this environment. |
| Design decision to confirm | HK-04 keeps its own rows (`hk4_entries`) instead of writing into `wf_daily_ops`, because the old row has no merchant counts and cannot tell "empty" from "zero", and writing through would put a false approved zero into the pending / return register. Consequence: the HK-01 archive card for this book still reads the old `wf_daily_ops` data; pointing it at HK-04 is a one-function change in HK-01 that was not made because HK-01 must stay unchanged. |
| Next Action | **🔄 2026-12-09 sync:** Review #356 → Owner approval → apply the kind-split migrations on production. |

### HK-02 — Attendance Register writing page (mobile-first, single-submit = final)
| Field | Value |
|---|---|
| Module | `/app/hub-registers/attendance` — new mobile-first writing page |
| Category | Hub registers (হাজিরা খাতা) |
| Requirement | Owner directive 2026-11-29 (Bangla): all assigned hub staff auto-appear; manager can approve, write themselves, correct, and (via unlock) return; one submit is the final submit — no separate Final Submit; outside-company leave application date retained on absent lines; no new Leave system; daily / monthly / archive still work; mobile-first. |
| Business Objective | A hub manager on a phone can write the day's attendance in one page and submit it as the final register in one tap; HK-01 archive immediately reflects it as চূড়ান্ত (final). |
| Priority | P1 |
| Assigned AI | Claude (full ownership from 2026-11-29; was previously ChatGPT) |
| Dependencies | HK-01 PR #254 (shipped), HK-01 Dashboard PR #256 (shipped), existing att_* RPCs from 20261122000800_att_final_sheet.sql (with 20261124000200_att_versions_windows.sql updates). |
| Current Status | **RELEASED (HK-02 Complete, PR #263, main `9ed79cf`, production DB migration applied 2026-11-29)** — first page released as PR #258 (`9bedcc2`). The completion adds: send a staff member's own attendance back with a reason, zonal reopen and manager-own-line confirmation on the page, submitted-by/version/due, monthly register tab, older-days tab (14 days + archive link), assigned staff = every active hub staff in the HK-01 dashboard, dashboard 'returned' for attendance, outside-company application date cannot be after today. One additive migration `20261129180000_hk02_attendance_register.sql` (no table, no column). |
| Acceptance Criteria | (1) Auto-populate from att_sheet_people (every active staff of the hub). (2) Manager actions available: approve self-mark, write/correct per line, (via unlock) return. (3) ONE Submit button that calls att_sheet_submit — sets `att_day_sheets.status='submitted'` → HK-01 shows 'final'. (4) Outside-company leave date exposed as `absence_app_date` input on absent lines; no new Leave system. (5) Daily navigation via date picker; monthly + archive via links to existing /app/attendance?tab=month and /app/registers?book=attendance. (6) Mobile-first CSS (2-col at phone, 3-col ≥720px; 44px+ tap targets). (7) HK-01 `/app/registers` and `hk_register_*` untouched. |
| Test Evidence | `npm run test:hk02` 9/9 green; `test:nav` 17/17; `test:registers` 14/14; Cloudflare Website CI green (TypeScript, build, Browser smoke, Offline check-in). Live DEMO Hub workflow (staging, rolled back): sheet auto-populated 3 staff, manager submit took `status='submitted'`, HK-01 `hk_register_day` returned `state='final'` with `present=2, absent=1`, HK-01 dashboard `submitted=3 approved=2 manager_wrote=2 returned=0`. |
| Owner Approval | Owner instructed the release (2026-11-29). Signed-in check of the live page by a person still advised. |
| Commit / PR Link | PR #258 (`9bedcc2`, first page) and PR #263 (`9ed79cf`, completion) |
| Deployment Status | Frontend: Cloudflare Worker build of `9ed79cf`. Database: migration `hk02_attendance_register` applied to staging and production; definitions equal the repo (md5). See DEPLOYMENT_LOG. |
| Blockers | None. |
| Conflict check | HK-01 contract preserved: `hk_` prefix untouched, `/app/registers` untouched, `att_*` tables read by HK-01 and written only through existing `att_sheet_*` RPCs. Open ChatGPT drafts #197/#210/#225 not touched. |
| Follow-up (owner, 2026-11-29) — Steadfast Courier questions | **RELEASED with HK-02 Final (PR #266, main `9d13da6`).** Manager's register asks per line: present / late / half day → "Steadfast Courier-এ অনলাইন হাজিরা দিয়েছেন? হ্যাঁ/না", না → the application date is compulsory; absent → "অনলাইনে আবেদন করেছেন? হ্যাঁ/না", হ্যাঁ → the application date, না → "আবেদন করতে হবে": that day's date is chosen and the staff member is asked (reason `no_application`) and replies in the staff panel; late → "আগে জানিয়েছেন? হ্যাঁ/না", না → the staff member is asked and replies. One additive column `att_day_lines.late_informed`; the reason list of `att_explanations` gains `no_application`. |
| HK-02 Final Live Release (owner brief 2026-11-30) | **RELEASED — PR #266 squash-merged as `9d13da6`; production and staging database migrations applied 2026-11-30.** Day register: every assigned hub staff on the register by themselves; under the name "হাবে এসেছেন — সকাল ৯:০২ মিনিটে" (server time of the person's own online mark, Bangladesh clock); present / late pre-filled from the online mark by the hub's time and corrected / approved by the manager; three main buttons উপস্থিত · দেরিতে · অনুপস্থিত, inside absent: জানিয়ে অনুপস্থিত, পেইড ছুটি, না জানিয়ে অনুপস্থিতি, সাধারণ ছুটি, সাপ্তাহিক ছুটি; the company leave-application date (kept for a paid leave too); comment optional; ONE submit = final + main register. Time control: new `att_hub_times` (start + extra minutes per hub, kept with its first day; a day reads the setting in force on that day, so older days and submitted registers are never recalculated), zonal manager's "সময়" tab (`att_hub_time_save`, `hr.attendance.configure` at zone scope), minute precision, no time set = nothing changes. Morning cut-off (zone, `wf_att_policy`) and late limit are two different clocks: both shown with the gap, a late limit before the morning cut-off is a warning (assumption, not a refusal). Month: a total for every kind (present, late, half day, absent, absent without telling, paid leave, general holiday, weekly off, unchecked) per person and for the hub, colour day cells and a colour hub calendar, older months/days via the month picker, the older tab and the HK-01 archive. HK-01 menu and archive unchanged. Migrations: `20261129190000_hk02_steadfast_questions.sql`, `20261130100000_hk02_hub_times_month.sql` (additive; applied to both databases in seven smaller parts, see DEPLOYMENT_LOG). Not verified: a signed-in session on the live site (no DEMO passwords, `xzmteam.com` is blocked from the AI's network), real Android WebView. |

### HK-01D — Main Register Dashboard (follow-up to HK-01)
| Field | Value |
|---|---|
| Module | `/app/registers` Landing dashboard + `hk_register_dashboard` RPC |
| Category | UX + Hub registers |
| Requirement | Owner directive 2026-11-29 (Bangla): "হাবের খাতার মূল Dashboard সম্পূর্ণ করো" — show 6 KPIs per খাতা for a picked date (মোট দায়িত্বপ্রাপ্ত · জমা দিয়েছে · জমা বাকি · ম্যানেজার নিজে লিখেছেন · অনুমোদন · সংশোধনে ফেরত); each number opens the staff-name list behind it; mobile-first; role permission respected; DEMO Hub tested. |
| Business Objective | A manager opens one page and sees, at a glance, who did what on today's registers and who still owes work. |
| Priority | P1 |
| Assigned AI | Claude |
| Dependencies | HK-01 (shipped as PR #254). HK-02 attendance workflow is OWNED BY ChatGPT — not touched. |
| Current Status | **RELEASED** — PR #256 squash-merged to `main`; migration `hk01_register_dashboard` applied on staging (`mbpjvqeizwjjsvnbjerb`) and production (`ndgnhvbpmtxrpplgsslz`); Cloudflare Pages deployed `xzmteam.com`. Add-only role grants applied to production: `manager` += `da.sheet.view`; `zonal_manager` += `hr.attendance.view`, `ops.staff_daily.view`, `da.sheet.view`. |
| Acceptance Criteria | (1) Six KPI tiles per book, Bangla labels exactly as owner spec. (2) Each tile is a button; clicking it toggles the name list. (3) Zero-count tiles are disabled, not clickable. (4) `can_view=false` books show "অনুমতি নেই" line, not KPIs. (5) RPC is `STABLE SECURITY DEFINER` and executes `private.hk_can` per book. (6) Mobile-first grid (2 columns at phone width). (7) No schema change, no touch of att_* / wf_* writing paths. (8) `npm run test:registers` and `npm run test:nav` green. |
| Test Evidence | `web/tests/registerBooks.test.mjs` cases 12–14. See TEST_REPORT "HK-01 Dashboard" section. |
| Owner Approval | ⏳ pending |
| Commit / PR Link | **🔄 2026-12-09 sync:** PR #256 (squash-merged). |
| GitHub Issue # | — |
| Deployment Status | **🔄 2026-12-09 sync:** Staging and production: applied (see Current Status). |
| Blockers | None. |
| Next Action | ChatGPT independent review → owner approval → merge → apply migration to staging then production. |
| Conflict check | SAFE for HK-02: `hk_` prefix reserved for HK-01; `/app/registers` route owned by HK-01; attendance tables READ only inside the RPC, never written. |

### HK-01 — Main Register Menu & Archive (XZM-018 slice)
| Field | Value |
|---|---|
| Module | AppShell sidebar + `/app/registers` archive + `hk_register_*` read functions |
| Category | UX + Hub registers |
| Requirement | Five main registers named in the sidebar; opening one navigates old registers by year → month → date from existing data; an incomplete register is never shown complete; an archive that is not working/empty is never shown live; the manager's writing page (`/app/hub-registers`, now "খাতা লেখা") stays separate from the main registers; Accounts behaviour untouched. |
| Business Objective | The owner and managers can open any past day of each of the five hub registers and trust what each day's mark says. |
| Priority | P1 |
| Assigned AI | Claude (HK-01 only; HK-02 is another AI's task) |
| Dependencies | #227 (merged: day lock, queue, duties). #225, #210, #197 are open drafts and **not** relied on (see audit §1). |
| Current Status | **RELEASED** (merged 2026-11-29 05:43 UTC as `96d4f3b`, PR #254; migration applied to staging and production) |
| Acceptance Criteria | (1) Sidebar lists the 5 names, only to people holding the book's permission. (2) Archive by year/month/date, each level a bookmarkable address. (3) Day states final/approved/review/draft; no "complete". (4) Empty/no-access books are not called live. (5) Read-only; no schema change; Accounts untouched. (6) Phone-size layout with no sideways scroll. (7) Permission scope per hub proven in SQL. |
| Test Evidence | TEST_REPORT.md "HK-01" section. |
| Owner Approval | ⏳ pending |
| Commit / PR Link | PR #254, main `96d4f3b` |
| GitHub Issue # | — |
| Deployment Status | Staging: migration applied and verified. Production: Worker build of `96d4f3b` succeeded and is at 100%; DB migration `hk01_register_archive` applied, 7 function definitions identical to the repo. See DEPLOYMENT_LOG. |
| Blockers | None for HK-01. Production role baseline: the `zonal_manager` role holds none of `hr.attendance.view`, `ops.staff_daily.view`, `da.sheet.view`, and `manager` lacks `da.sheet.view` — see Next Action. |
| Next Action | Owner decision: add-only grant of the three book permissions to production `zonal_manager` (zone scope) and `da.sheet.view` to the roles that should read the two Accounts books; a signed-in check on the live site by a person (this session's network cannot reach xzmteam.com). |
| Conflict check | HK-02 contract in `audits/HK-01_MAIN_REGISTER_ARCHIVE.md` §1. #225 (Codex's five-register rewrite) is dirty and overlaps in concept (locked final submissions) — not merged, not reused; reconcile separately. SAFE for HK-02 as long as it keeps `/app/registers` and the `hk_` prefix out of its changes. |

### XZM-004R — Central Documentation Recovery & Synchronization *(this task)*
| Field | Value |
|---|---|
| Module | docs/project-control + RISK_REGISTER + audits/ |
| Category | AU — Audit / Documentation |
| Requirement | Consolidate both `docs/project-control-init` and `docs/xzm-005-task-tracker` branches, port durable `claude/*` reports to `docs/project-control/audits/`, record XZM-006..017, seed RISK_REGISTER |
| Business Objective | Single Central Documentation Knowledge Base per Owner decision (2026-11-27) |
| Priority | P1 |
| Assigned AI | Claude |
| Dependencies | XZM-004, XZM-005 |
| Current Status | **🔄 2026-12-09 sync:** **MERGED** — PR #213 merged 2026-11-27. |
| Acceptance Criteria | (a) no file deleted; (b) updated central docs (TASK_TRACKER, AI_HANDOVER, CHANGELOG, DECISION_LOG, TEST_REPORT, RISK_REGISTER, PROJECT_CONNECTIONS); (c) new `audits/XZM-006`, `audits/XZM-007AB-3*`, `audits/XZM-007AB-4*` files; (d) new `RISK_REGISTER.md`; (e) no secrets; (f) zero trigger of repo-local path-scoped CI workflows (`website.yml`, `android-apk.yml`, `tests.yml` — all paths are code-dir scoped, PR touches only `docs/project-control/`); Netlify Deploy Preview + Cloudflare Workers preview builds **do** run per their respective Git integrations, producing isolated preview URLs — production domain untouched; (g) Draft PR open |
| Test Evidence | This PR (docs-only diff) |
| Owner Approval | ⏳ pending (ChatGPT Independent Review → Owner approval) |
| Commit / PR Link | Branch `docs/xzm-004r-consolidated` (this PR) |
| Deployment Status | N/A (docs-only) |
| Blockers | None |
| Next Action | ChatGPT review → Owner approval → merge → `claude/` becomes scratch-only |

### EM-03 — Mobile-first Employee Management

| Item | Status |
|---|---|
| State | REVIEW on stacked branch `em-03-mobile-employee-management`, based on backend PR #242 at `12432d430`. |
| Scope | Two category pages for Manager and Zonal Manager, Staff self-service, mobile cards, scoped hub filters, lifecycle actions, referrals and Company Format. |
| Data contract | `employee_mgmt_access()`, `positions.employee_category`, existing lifecycle RPCs and `referral_prospects.target_hub_id`. |
| Verification | See EM-03 in TEST_REPORT. Android device and connected frontend acceptance remain open. |
| Release | Owner approval required before production. Recheck overlapping draft PRs #194, #222, #224 and #226 before merge. |

## 5. Historical PRs (pre-tracker, for reference only)

| Ref | Title | Status | Note |
|---|---|---|---|
| PR #177 | Route setup — OSM load + Draw area | MERGED | Owner-tested per memory; no formal XZM-ID |
| PR #178 | Sidebar personal-row follows role menu | **OPEN (draft)** | Corrected 2026-12-09: the PR is not merged. |
| PR #208 | Rename sorting dashboard to সর্টিং সেন্টার | MERGED | Branding consistency (merged 2026-11-27) |

### DE-SET-01 — Existing Data Entry simplification & mobile UX (2026-12-02)
| Field | Value |
|---|---|
| Module | Data Entry (existing; no new module, engine, RPC or migration) |
| Category | EDM — Employee Duty Management |
| Requirement | Owner brief "XZM TEAM — DE-SET-01" on PR #319 base: four pages (আজকের কার্যক্রম · আমার টিম · পারফরম্যান্স · সেটিং ও মোড); employee-centric team list; compact report pop-up; dashboard without repeated numbers; inventory, screenshots, tests. |
| Priority | P1 |
| Assigned AI | Claude |
| Current Status | **🔄 2026-12-09 sync:** **MERGED 2026-12-02** — PR #322 (Release Gate green on staging). No new migration. Follow-up: draft PR #347 (report form bound to its work day). |
| Commit / PR Link | **🔄 2026-12-09 sync:** PR #322 (branch `ccr-429b2c01-yl1msg`). |
| What changed | (1) Routes/nav: `/settings` added; `/work`, `/reports`, `/updates` → `/live`; `/targets` → `/settings`. (2) Settings and modes: hub/zone picker on top, nine folded blocks (Smart Pickup, Smart Performance, attendance source, office start, shift + departure, report count/times/reminders with normal ↔ dynamic mode, forecast + target rules, performance rules, advanced). (3) My team: name rows; a name opens hubs, level/rank, three targets, personal duties (person fixed), Head + permissions, extra duty, history, remove/re-add. (4) One report pop-up for all worker entry points; previous totals, two current totals, worked-out new entries, folded note, one Submit kept above keyboard/nav bar, no minutes box, double-tap lock. (5) Staff dashboard: hero carries avatar/progress/target/done/left/timeline; duplicate metric rows and the second checkpoint list removed; history folded. (6) Live: Smart tiles are the one set of numbers. |
| Acceptance Criteria | See TEST_REPORT DE-SET-01. |
| Test Evidence | [TEST_REPORT](TEST_REPORT.md) DE-SET-01; [inventory](../DE_SET_01_SETTINGS_INVENTORY.md); `docs/screenshots/de-set-01/`. |
| Owner Approval | Development: the brief. Merge / production deploy: **pending Final Audit + Owner approval**. |
| Rollback | Revert the merge commit (frontend only, no migration, no data change). |
| Remaining / not claimed | Staging DEMO Hub E2E + Release Gate (web + Android) run; real Android keyboard check; update `scripts/role-demo/der01.mjs` / `des01.mjs` / `des03.mjs` / `de03.mjs` to the new page layout. |
| Next Action | ChatGPT Final Audit → Release Gate run on the PR → Owner approval. |

### DE-FINAL-01 — Smart Data Entry 2.0 final integration and production readiness (2026-12-01)
| Field | Value |
|---|---|
| Module | Data Entry (existing; no new module, no new function) + release-test harness |
| Category | EDM — Employee Duty Management |
| Requirement | Owner brief "XZM TEAM — DE-FINAL-01": integrate #279/#291/#292/#299, #318 + #313, keep #302/#311/#312; recover staging (timeout, 546/503) without a compute upgrade; full functional, UI, five-role web + Android, security tests; production release after the Owner's final approval; reports. |
| Priority | P1 |
| Assigned AI | Claude |
| Current Status | **🔄 2026-12-09 sync:** **MERGED 2026-12-02** — PR #319. |
| Commit / PR Link | PR #319, branch `ccr-e7544b1a-2jlrkv`, head `e297650`. Contains #318 (= #302 + #311 + #312), #313 (Extra Work), #299 (DE-S03 docs). #279, #291, #292 already on `main`. |
| What changed | (1) Integration; one CHANGELOG conflict. (2) `auth-login`: 25 s deadline → 503 busy; fail closed if the lock state cannot be read; Login page "server busy" message. (3) `wait-staging.sh`: fail instead of going on into a busy staging; health probe before any sign-in. (4) Android harness: per-failed-account screen dump + WebView console errors in the job log. (5) Data Entry: the self-opening due-report pop-up no longer focuses its number box (keyboard hid the bottom bar); Maestro sign-in closes due pop-ups as a worker would; post-Back checks wait for the page. (6) Auth: a failed or hung permission load is retried (root cause of the HK-04 desktop "manager pickup page shows the people" failure). |
| Acceptance Criteria | See TEST_REPORT DE-FINAL-01. |
| Test Evidence | [TEST_REPORT](TEST_REPORT.md) DE-FINAL-01. |
| Owner Approval | Development: the brief. Staging `auth-login` deploy: ✅ 2026-12-01 ("Staging auth-login fix deploy করার অনুমোদন দিলাম"). Merge to `main`, production deploy, production `auth-login`: **pending**. |
| Rollback | Website: revert the merge commit. Staging `auth-login`: redeploy `docs/DE_FINAL_01_ROLLBACK_staging_auth_login_v4.ts` (staging v4 as it was). No migration in this PR. |
| Remaining / not claimed | Real Android phone; signed-in live-site check; production `auth-login` (production keeps its own origin list — deploy production's v11 + the same two changes, not the repo file); Natore: enter the day's real total so the allocation runs; R-DE-1 advisory-lock deadlock (once, logged); override audit row has empty reason; staging push not testable (no Firebase secret). |
| Next Action | Owner: final approval → squash-merge #319 → website deploys from `main` → Zonal Manager enters Natore's real total and watches Live Control. |

### DE-V2-R1 — Senior Rank 1–8 (Data Entry V2 · Release 1)
| Field | Value |
|---|---|
| Module | Data Entry |
| Category | EDM — Employee Duty Management |
| Requirement | Add zone-scoped Senior Ranks 1–8 with editable percentages; make rank assignable per team member. Keep Phase 1 target-split behavior unchanged in R1. |
| Business Objective | Foundation for owner-requested Rank/Percentage system (paste 2026-11-28, Phase 02 item 3) and later Smart Setup Center Rank Builder. |
| Priority | P1 |
| Assigned AI | Claude |
| Dependencies | PR #207 (Data Entry Phase 1 — merged) |
| Current Status | **🔄 2026-12-09 sync:** **RELEASED** — the `data_entry_senior_ranks` migrations are on production; later rank work shipped as DE-UI-04 (#272). |
| Acceptance Criteria | Migration applies cleanly; seeding creates ranks 1–8 per zone; frontend lets Zonal Manager edit name_bn/multiplier/active and assign a rank to a member; existing Phase 1 flows unchanged; `target_split` calculation NOT modified in R1. |
| Test Evidence | Pending — draft PR, no CI run yet; `npm install` blocked by offline network in session. |
| Owner Approval | ⏳ pending (DE-V2 full-ownership handover 2026-11-28) |
| Commit / PR Link | branch `claude/de-v2-r1-senior-ranks` |
| Deployment Status | **🔄 2026-12-09 sync:** Production. |
| Blockers | none |
| Next Action | Owner review + staging apply + prod apply per DE-V2 direct-to-prod instruction. R1.5 (apply rank multiplier to target_split) follows after R1 merges. |

### DE-UI-02 — Data Entry employee add & remove control (2026-11-29)
| Field | Value |
|---|---|
| Module | Data Entry (Team and duties page only) |
| Category | EDM — Employee Duty Management |
| Requirement | Zonal Manager adds, assigns (hub, rank), removes and re-adds Data Entry staff from a compact mobile-first roster. A ⋮ menu per person: change hub, change duty/rank, remove. Remove asks for confirmation and cancels only the Data Entry duty. |
| Business Objective | Make team management fully usable without SQL: see who is active and who was removed, and bring a removed person back. |
| Priority | P1 |
| Assigned AI | Claude |
| Dependencies | PR #259 (`data_entry_team_save` + default rules), #260/#261/#265 (Data Entry UI, Live Control) — all merged |
| Current Status | **RELEASED (PR #267, main `f2567eb`, 2026-11-29)** — frontend only: `DataEntryTeam.tsx` + `data-entry.css`. Reuses the existing `data_entry_team_save` (remove = `p_is_active=false` with the member's revision; re-add = same call with `true`); no migration, no new RPC, no new page. Active/removed counts and names; removed staff folded under "সরানো কর্মী" with an Add-back button (one tap when the old hub is still available, else the hub form). Hub form and rank dialog open as sheets; the menu opens upwards near the bottom bar. |
| Acceptance Criteria | Remove keeps employee account, attendance, old reports and rank; target split recomputes without the removed person and includes them again after re-add; hub manager, another zone's manager and anonymous are refused; 360px has no horizontal scroll. |
| Test Evidence | New SQL test `99zzzzzzzzzzzzzzz_data_entry_team_remove_readd.sql` (17 assertions: add, assign rank + extra hub, permission denials, remove, target re-split, record preservation, re-add without duplicate, audit log). Full DB suite 3187 assertions green before the new file. UI: scripted 360px run against mocked RPCs (add → assign → cancel → remove → removed list → re-add, revision numbers advance correctly). `tsc`, node tests, browser smoke pass. Not done: a signed-in run on the real DEMO Hub (no app login in the AI session). |
| Owner Approval | Owner instructed the work (2026-11-29). Signed-in check of the live page still advised. |
| Commit / PR Link | PR #267, main `f2567eb` |
| Deployment Status | Live: Cloudflare Worker deployment `347f3fbe` (13:21 UTC, 100%) after merge; deploy workflow run 46266821992 success. No database change. The page was not opened signed-in by the AI. |
| Blockers | none |
| Next Action | Owner/Zonal Manager (signed in): on DEMO Hub, remove a worker and re-add; confirm the Live Control target splits as expected. |

### DE-01-F — Data Entry Final Employee Assignment & Access (2026-11-29)
| Field | Value |
|---|---|
| Module | Data Entry (Team and duties page + staff own panel) |
| Category | EDM — Employee Duty Management |
| Requirement | Make the Data Entry employee lifecycle fully usable end-to-end: Add, Assign (hub + rank), Correct, Remove, Re-add. Remove must preserve employee profile, attendance and past reports. DE-assigned staff must see the DE card on their own panel; removal must revoke that access. Zonal Manager keeps full control; web and Android stay in sync (same React code, same RPCs). |
| Business Objective | Zonal Managers can take people on and off Data Entry duty without SQL, and the staff panel reflects the change the next time the worker opens the app. |
| Priority | P1 |
| Assigned AI | Claude |
| Dependencies | DE-UI-02 (PR #267 `f2567eb`) ships the roster UI; DE-V2 R1/R2 already in production supply `data_entry_team_save`, `data_entry_team_snapshot`, `data_entry_shift_mine`. No new RPC needed. |
| Current Status | **RELEASED — live DEMO Hub verification + regression test added.** No backend / frontend / permission change — all ten owner requirements were already met by DE-UI-02 and the earlier DE-V2 ship; DE-01-F closed the "we never actually proved access flips" gap. |
| Acceptance Criteria | 1–5 add/assign/correct/remove/preserve (DE-UI-02 scope). 6 the DE-assigned staff's `/app/staff` shows the DE card (`data_entry_shift_mine` returns their hub). 7 removing drops the card the next time they open the app. 8 only the Zone Manager of the zone can toggle; hub manager + cross-zone refused. 9 web and Android behave the same (same React app, same RPCs). 10 add → assign → login → see → remove → login → gone → re-add → see, on DEMO Hub. |
| Test Evidence | **Live staging DEMO Hub end-to-end (2026-11-29 Asia/Dhaka, rolled back, 0 rows leaked) — 11/11 PASS:** staff 4@ sees DEMO Hub before remove; zonal 2@ remove succeeds (member inactive, revision 1→2); staff 4@ `shift_mine.hubs` empty after remove; zonal 2@ re-add succeeds; staff 4@ sees DEMO Hub again; employee row still active; attendance rows unchanged; past shift report preserved; hub manager 3@ refused with "Data entry team permission required"; staff 4@ refused cross-zone. **New DB regression** `supabase/tests/99zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz_de01_access_revoke.sql` (10 assertions) wraps the same remove/re-add/correct flow around `data_entry_shift_mine` (the own-panel RPC the DE-UI-02 test did not cover) so the access flip is protected forever. |
| Owner Approval | Owner-directed 2026-11-29 ("DE-01 Final Employee Assignment & Access Fix"). |
| Commit / PR Link | PR #TBD once opened. |
| Deployment Status | Regression test + docs only — no migration, no code change. |
| Blockers | none |
| Next Action | Owner (optional): sign in on live DEMO Hub via https://xzmteam.com and spot-check once more. |

### DE-UI-03 — Per-hub office start for Data Entry attendance (2026-11-29)
| Field | Value |
|---|---|
| Module | Data Entry (shift timing, target attendance) |
| Category | EDM — Employee Duty Management |
| Requirement | Owner: office start 10:00, pickup vehicle arrival 17:00, loading finished 23:00. The shift runs 17:00–23:00 (existing Shift start + length 360 min, settable today); 10:00 is only the start of attendance counting. Attendance given before it is not counted; present / late / half-day count, absent and leave do not. Setting is per hub. |
| Priority | P1 |
| Assigned AI | Claude |
| Current Status | **RELEASED (PR #269, main `c074d59`, 2026-11-29; migration applied to production, owner chose to skip staging). Staging NOT applied — it is 11 Data Entry migrations behind production (no `data_entry_ranks`, `data_entry_shift_departures`, `data_entry_shift_start`), so this migration cannot be applied there until those are.** New nullable `private.data_entry_shift_settings.office_start` (null = no cut-off = today's behaviour, so nothing changes until a Zone Manager sets it). `private.data_entry_office_started()` helper. `public.data_entry_shift_office_start(hub, time)` — Zone Manager only, 05:00–16:00, null clears, refreshes the day's target; audited by the existing settings trigger. `data_entry_shift_timing` also returns `office_start`. `data_entry_target_snapshot` = the 20261128260000 body with three filters. Cut applies only to present/late/half_day and only to timed sources: morning submission `submitted_at`, register row `updated_at` (when the manager recorded it), self-mark `marked_at`. Not cut: leave, evening availability decided by the Zone Manager, absent/holiday rows, submitted shift reports. UI: Live Control → "অফিস শুরু ও হাজিরা গণনা" (owner only). |
| Commit / PR Link | PR #269, main `c074d59` |
| Deployment Status | Live: Cloudflare Worker deployment `93a100a4` (14:38 UTC, 100%); deploy workflow run 46273863547 success. Production DB migration applied (see DEPLOYMENT_LOG). Not opened signed-in by the AI; no hub has an office start set yet. |
| Test Evidence | New SQL test `99zzzzzzzzzzzzzzzz_data_entry_office_start.sql` (18 assertions). Full DB suite 3222 assertions, 0 failing files (local throwaway PG16). 360px browser run on mocked RPCs (open section, set 10:00, shows "এখন: ১০:০০", clear sends null, no horizontal scroll); tsc, node tests, smoke pass. |
| Owner Approval | Owner chose: shift 17:00–23:00 with 10:00 as attendance start only; present/late/half-day count; before 10:00 not counted; per-hub setting. Owner approved applying to production directly ("2"), without staging. |
| Rollback | `alter table private.data_entry_shift_settings drop column office_start;` then restore the previous bodies of `data_entry_target_snapshot` (20261128260000) and `data_entry_shift_timing` (20261128290000); drop `data_entry_shift_office_start` and `data_entry_office_started`. |
| Next Action | Owner (signed in), per hub in Live Control: Schedule form 17:00 / 360 min, and "অফিস শুরু ও হাজিরা গণনা" 10:00. Staging catch-up (11 older Data Entry migrations) is a separate decision. |

### DE-UI-04 — Compact Senior Rank Settings (2026-11-29)
| Field | Value |
|---|---|
| Module | Data Entry (Team and duties page, Senior ranks 1–8 panel only) |
| Category | EDM — Employee Duty Management |
| Requirement | Task title from the owner: "Compact Senior Rank Settings" (no further text). Interpreted as a mobile-first compaction of the existing Senior ranks panel; no new function. |
| Priority | P2 |
| Assigned AI | Claude |
| Current Status | **RELEASED (PR #272, main `984bc9c`, 2026-11-29)** — frontend only (`DataEntryTeam.tsx` `RankPanel`, `data-entry.css`). The panel is folded by default (summary: "N চালু · অসংরক্ষিত N"). Inside, one line per rank: `#`, name, `%`, on/off (the old card per rank with its own Save is gone). Edited rows are marked; **one Save** sends every edited rank (each with its own revision; a rank that fails keeps its edit and the error names the rank); Discard; % outside 0–300 is refused before any call. Same `data_entry_rank_save` / `data_entry_rank_seed_defaults` calls — no migration, RPC or page. The old note "percentages are not yet applied to target distribution" was out of date (the rank percentage already scales a person's share in `data_entry_target_snapshot`) and is replaced by "100% = a normal share; higher gives a larger share". |
| Test Evidence | 360px run on mocked RPCs (8 ranks): folded 73px, open 665px (was ≈1500px); one Save sent exactly 2 updates for 2 edited ranks; out-of-range % refused with no call; summary counts correct; no horizontal scroll. `tsc`, node tests and browser smoke pass. Not done: a signed-in run on the real DEMO Hub. |
| Owner Approval | Owner instructed the task (2026-11-29). |
| Deployment Status | Live: Cloudflare Worker deployment `d6471126` (18:12 UTC, 100%); deploy workflow run 46293736467 success. No database change. Not opened signed-in by the AI. |
| Next Action | Owner: tell me if "compact" meant something else (for example hiding rank percentages from some roles). |

### DE-02 — Attendance, Shift Timing & Target Integration (2026-11-30)
| Field | Value |
|---|---|
| Module | Data Entry (target engine, staff panel, report gate) |
| Category | EDM — Employee Duty Management |
| Requirement | Office start counting; online attendance and valid reports show as presence; absent and leave excluded; forecast and actual targets; fair split by rank, capacity and duties; forecast/target showing zero fixed; DEMO Hub end-to-end; Web and Android consistent. Owner rule: **pending counts in the forecast, actual targets follow confirmed attendance only**. |
| Priority | P1 |
| Assigned AI | Claude |
| Current Status | **RELEASED (PR #274, main `7a0df39`, 2026-11-30; migration applied to staging and production).** Root cause of the zero target: all workers `pending` were treated like absent (production: forecast 580, 6 workers, 0 assigned). Migration `20261130090000` = four `create or replace function`: the snapshot (forecast uses `planned_minutes`, actual uses confirmed `entry_minutes`), the report gate (only approved leave blocks a due report, brought in from the staging-only hotfix), and the live staff reads `data_entry_shift_mine` and `data_entry_target_mine`. UI: one explanatory line and planned minutes on the Targets page. No new function. |
| Commit / PR Link | PR #274, main `7a0df39` |
| Deployment Status | Production DB applied (see DEPLOYMENT_LOG); staging caught up (14 migrations). Frontend deploys from `main` through the Cloudflare build. |
| Test Evidence | DB suite 3254 assertions, 0 failing files (22 new; the new test fails on the old code); staging DEMO Hub end-to-end 9 of 9 (rolled back, 0 rows left); `tsc` 0 errors, node tests, browser smoke; CI green on `57ad4e2`. Production read check: forecast 580 all assigned, 6 of 6 workers with a forecast. Not done: a signed-in browser run on the DEMO Hub. |
| Owner Approval | Owner approved staging ("apply to staging"), confirmed the pending rule, and answered "ওকে" to the production approval question. |
| Rollback | `docs/DE02_ROLLBACK.sql` (restores the four previous bodies; tested). |
| Next Action | Owner: set the office start per hub in Live Control (no hub has one yet). Reports: `docs/DE02_ATTENDANCE_TARGET_REPORT.md`, `docs/DE02_FINAL_RELEASE_REPORT.md`. |

### DE-R01 — F1 fix, global Hub/Zone selector, assignment rules (2026-11-30)
| Field | Value |
|---|---|
| Module | Data Entry (header selector, four Data Entry pages, staff panel Head box) |
| Category | EDM — Employee Duty Management |
| Requirement | Owner approval R-01 (audit reference PR #279). (1) F1: a worker whose attendance is still pending can give the due report. (2) Hub and Zone selector in the main app header only; no duplicate selector inside any daily Data Entry page; a hub change in the header changes every related page; the current hub is marked with a small yellow mark; mobile first. (3) Assignment rules: Hub + Person + Permission assigned and removed with the existing functions; only an assigned worker gets Data Entry for the assigned hub; a Manager post alone gives no Data Entry permission. New permission architecture is R-05. |
| Priority | P1 |
| Assigned AI | Claude |
| Current Status | **RELEASED (PR #279 squash-merged to `main` `73bb815`, 2026-11-30; owner approved the production release).** Frontend only: no migration, no new function, no new table. (1) F1: the same one-line change as draft #278 (reviewed, CI green there) is on this branch; `de03.mjs` now submits as the pending worker. (2) `WorkHubSelector` (app header) now also shows a Zone selector when the person can see two or more zones; the zone is the zone of the working hub (nothing new is stored); the current hub is marked 🟡 inside the control and in its list. The Zone/Hub selectors in `DataEntryTeam`, `DataEntryShiftHub` and `DataEntryTargetSettings` are removed; each page shows a plain line "🟡 Hub: name" taken from the header hub (with a note if the saved hub is not in the page's zone). `lib/zoneHubMemory.ts` (separate storage) is deleted; pure logic is in `lib/workScope.ts`. Phones: with two zones the selectors take their own row (≤640 px), with one zone the hub selector stays in the header row (own row only ≤359 px); sticky bars under the header move down by that row. (3) No code change was needed for the rules: the existing `data_entry_team_save` and `appoint_head` / `revoke_head` already enforce them; a regression test now proves it. |
| Acceptance Criteria | One selector in the header and none in the page on all six Data Entry pages; header hub change updates every page and persists across reload; yellow mark on the current hub; no sideways scrolling and a usable header at 320, 360, 390 and 430 px; Hub Manager not appointed has no Data Entry menu, page, Head box or database access; an appointed Head has only the appointed hub and the given flags; revoke / remove take effect at once; pending worker can submit the due report. |
| Test Evidence | See [TEST_REPORT](TEST_REPORT.md#de-r01--f1-fix-global-hubzone-selector-assignment-rules--2026-11-30-asia-dhaka). New: `web/tests/workScope.test.mjs` (6), `supabase/tests/…_de_r01_assignment_rules.sql` (18), `scripts/role-demo/der01.mjs` (70 browser checks; against the old build it reports the in-page selectors and the missing yellow mark). Full DB suite 3,319 assertions, 0 failing files; smoke 1,036; `de03.mjs` 48/48. Staging DEMO role test (rolled back, 0 rows left). |
| Owner Approval | R-01 development approved by the owner (2026-11-30). Production release approved by the owner (2026-11-30) and PR #279 merged on that approval. |
| Commit / PR Link | PR #279, main `73bb815` (it also holds the DE-F01 audit report). Draft #278 holds only the F1 line and is now redundant; it is left open until the owner says to close it. |
| Deployment Status | Live: all checks on `73bb815` succeeded — Cloudflare Pages `xzm-team` (production), Workers Builds, Cloudflare Pages `xzm-team-staging-web`, `database`, `apk`. The Android app loads the same site, so no APK is needed. No database step. Not opened signed-in on the live site by the AI (`xzmteam.com` is not reachable from the session). |
| Rollback | Revert the merge commit (frontend only). Nothing in the database changes. |
| Limits | Not run on a hosted staging web build or the live site (no DEMO passwords; `xzmteam.com` not reachable from the AI session): the browser tests ran on the local demo database with real RLS. Android was imitated with a mobile user agent and touch, not a physical device or the real WebView. A Zone Manager still gets `data_entry.team.edit` through the `zonal_manager` role (migration `20261129160000`); changing that is the R-05 permission work, not R-01. |
| Next Action | Owner (signed in, phone): open Data Entry and check the header selector and the hub switch once on the live site; say whether to close draft #278. Then R-02 per the owner's plan. |

### DE-S01 — Smart Data Entry 2.0 · Part 01: Independent Smart Operations (2026-11-30)
| Field | Value |
|---|---|
| Module | Data Entry (existing module upgraded; no new module, no new page) |
| Category | EDM — Employee Duty Management |
| Requirement | Owner brief "Smart Data Entry 2.0 — Part 01/03" (reference PR #279 and `main` `1724782`): Data Entry independent under the Zonal Manager; own hub attendance; automatic shift opening at the hub's time; Asia/Dhaka; Hub + Person + Permission assignment and removal; 1–2 responsible workers per hub (reuse Head appointment); junior / senior / team leader / person Basic Target; a team leader may do data entry but never verifies own work, the Zonal Manager verifies the team leader; keep the header Hub/Zone selector; old targets and reports keep working. Part 02 / 03 features not started. |
| Priority | P1 |
| Assigned AI | Claude |
| Current Status | **RELEASED (PR #285, main `a833e56`, 2026-11-30; migration applied to staging and production on the Owner's go-live; the independent audit was not run and remains open).** The new attendance mode is OFF on every hub until the Zonal Manager switches it. Migration `20261130120000_data_entry_s01_independent_operations.sql` (additive); rollback `docs/DE_S01_ROLLBACK.sql` (tested: restores byte-identical function bodies, old suites pass). |
| What already existed | Team + hub assignment (`data_entry_team_save`), one Head per hub (`appoint_head`), per-hub schedule in Asia/Dhaka, three-slot reports, target engine (equal/smart, ranks 1–8, per-person rule), office start, header Hub/Zone selector (DE-R01). The engine read the general attendance register, the morning register, online self-marks and HR leave. |
| What changed | (1) **Own attendance**: per-hub switch (default off = unchanged); in own mode the engine and the report gate ignore the general register, morning register, self-marks and HR leave; states present/late/half_day/absent/leave/off from worker self-mark (present within the hub grace, late after), Head or Zonal Manager; applies from the switch day, history untouched, the switch day is carried over. (2) **Automatic shift opening**: one record per hub and day, opened by the existing one-minute tick at the hub's start time, first worker action as fallback. (3) **1–2 Heads** per hub, each with own flags; third refused. (4) **Levels** junior/senior/team_leader and **Basic Target** per level with person override and clear. (5) **Team leader rule**: no self-verification (reports and duties); a Head cannot verify a team leader. (6) **Own volume** entry (Zonal Manager or Head) used before the pickup register. UI inside existing pages only: staff panel "আমার হাজিরা", Live Control (attendance, source switch, volume, shift-opened), Team page (levels, Basic Target panel, Heads 1–2), reports (team leader marking). |
| Acceptance Criteria | See TEST_REPORT DE-S01. |
| Test Evidence | [TEST_REPORT](TEST_REPORT.md#de-s01--smart-data-entry-20-part-01--2026-11-30-asiadhaka). |
| Owner Approval | Development approved by the Owner's brief. Go-live approved by the Owner (2026-11-30). Independent audit still open. |
| Rollback | `docs/DE_S01_ROLLBACK.sql`; or per hub, switch back to the general register from Live Control (own attendance is kept). |
| Remaining / not claimed | Staging apply and DEMO Hub run on the hosted staging; real Android device; `pg_cron` job check on staging/production (shift opening needs the existing `data-entry-smart-targets` job; without cron the first worker action opens it); pickup register is still read as a fallback when no own volume is entered (Part 02 decides); Zonal Manager still gets `data_entry.team.edit` through the role (R-05 permission split); Notifications and report return/correction (audit items 3–4) are Part 02/03; no hub has an office start set; hubs must be switched to own attendance by the Zonal Manager. |
| Next Action | Owner: check Live Control on a phone, switch the DEMO hub to own attendance first, then real hubs; set office start per hub. Independent audit. |

### DE-S03 — Smart Data Entry 2.0 · Part 03: Smart Performance & Final Release (2026-11-30)
| Field | Value |
|---|---|
| Module | Data Entry (existing module upgraded; no new module; four pages instead of six) |
| Category | EDM — Employee Duty Management |
| Requirement | Owner brief "Smart Data Entry 2.0 — Part 03/03": Smart Performance Engine (nine verified factors, rules/weights/rewards/penalties set by the Zonal Manager); next-day Dynamic Target (Basic Target permanent, Daily Weight within min/max and a daily step, reasons shown; no penalty for low hub volume, for a smaller share received because of someone else, for approved extra work or for pending verification); Fairness verification (auto flag, Zonal Manager decides, team leader never verifies own work, correction recomputes, one incident one penalty, audit history); Daily duty completion (Zonal Manager rule, vehicle load/departure verification, pending vs incomplete); one monthly duty-day number in the existing hub monthly register; four-page Zonal panel, staff performance card, team-leader/Head panel; full audit; production release. |
| Priority | P1 |
| Assigned AI | Claude |
| Current Status | **DEPLOYED 2026-11-30** — PR #292 squash-merged to `main` as `04f6e5b`; migration applied to staging and production (seven parts `de_s03_part01…07`, verified by signature against the tested build). **Smart Performance is switched off for every zone** until the Zonal Manager turns it on (Team and settings → Performance rules); it then applies from that day. Rollback `docs/DE_S03_ROLLBACK.sql` (tested locally).
| What already existed | Team, levels, Basic Target, own attendance, shift opening, reports (3 slots) and review, extra duties with approval, target engine with forecast, actual split, live rebalancing, `under_assigned` / `protected_from_negative_eval` markers, departure time, notifications helper, audit trigger, HK-02 monthly register. All reused. |
| What changed | (0) **Switch, off by default**: `data_entry_perf_settings.enabled` / `enabled_since` per zone — nothing is calculated, no target moves and nobody is notified until the Zonal Manager switches the zone on; it applies from the switch day. (1) `private.data_entry_daily_performance` built from verified facts by `private.data_entry_perf_compute` (tick `data_entry-performance` + lazy on overview); status running / incomplete / final / excused; pending never finalises or punishes. (2) `private.data_entry_target_weights` (+ append-only log): next working day's Daily Weight = prior ± reward/penalty, capped by the zone's daily step and min/max; Basic Target untouched; the engine multiplies capacity by the weight (smart mode; equal mode intentionally ignores it). (3) `private.data_entry_fairness_flags`: flag only when someone entered far above the assignment while a colleague ended far below it; only the Zonal Manager decides; unique per (hub, day, worker, kind). (4) Duty days: `private.data_entry_duty_days` (one per worker and day), Zonal Manager rule (min verified reports, attendance, duties approved, vehicle), vehicle load/departure checks by the Zonal Manager or a Head (never own, team leader only by the Zonal Manager). (5) `att_month_sheet` returns one extra number `de_duty_days` per person; the page shows it. (6) UI: Live Control · Team and settings · Work and verification · Performance and history (old Targets/Reports/Updates links redirect); staff "আমার পারফরম্যান্স ও টার্গেট" card (medal, streak, duty days, weight and reasons, 7-day bars); Head/team-leader panel gets vehicle verification. |
| Acceptance Criteria | See TEST_REPORT DE-S03. |
| Test Evidence | [TEST_REPORT](TEST_REPORT.md#de-s03--smart-data-entry-20-part-03--2026-11-30-asiadhaka). |
| Owner Approval | ✅ 2026-11-30 — "ওয়েবসাইট আমার লাইভ করার জন্য যেটা করা লাগে সেইটা করে লাইভ করো". The independent audit was not done before the release (Owner's choice).
| Rollback | `docs/DE_S03_ROLLBACK.sql` (restores the two function bodies byte-identically, drops every new object, unschedules `data-entry-performance`); frontend: revert the merge commit. |
| Remaining / not claimed | Independent audit; a signed-in browser check on the live site and a real Android device/WebView (`xzmteam.com` is not reachable from the AI session; the staging DEMO Hub run was at the database/API level with the real DEMO accounts); no zone has Smart Performance switched on yet. Design limits: the Daily Weight affects Smart mode only (Equal mode treats everyone as 1); "assigned work" is the Part 02 ledger's entitlement, or for a hub that is not on Part 02 the first calculation after the day's real volume was entered, so a day without volume is not judged; a Part 02 hub's extra work is decided in Part 02's queue (one mechanism: Part 03 reads the ledger, `rule_break` and the queue; its own flags only run for hubs not on Part 02); Part 02 duties count in the daily-duties factor and the duty day by status (verified / submitted / open); notifications only for target weight changes.
| Next Action | Owner (signed in, phone and Android app): open Data Entry, check the four pages; when ready, switch Smart Performance on for the zone and watch one day. Independent audit of #292. Because the Owner switched the Natore hub to Smart Pickup at 21:06 on 2026-11-30, enter the day's real total in Live Control so the allocation is not empty.
### DE-S02 — Smart Data Entry 2.0 · Part 02: Smart Duty, Parcel & Report Engine (2026-11-30)
| Field | Value |
|---|---|
| Module | Data Entry (existing module upgraded; no new module, no new page, no header selector in a page) |
| Category | EDM — Employee Duty Management |
| Requirement | Owner brief "Smart Data Entry 2.0 — Part 02/03" (reference: Part 01 code, PR, contract and test report): (1) Dynamic Duty Engine; (2) Smart Pickup Forecast; (3) Smart Parcel Distribution (three separate targets, benefit counted once); (4) Live Parcel Balancing; (5) Fair Distribution & Target Protection; (6) Dynamic Report Engine; (7) Smart Live Control; (8) Testing & Release. Preserve production data; no production release without a staging test and the Owner's approval; prepare verified data and an API contract for the Part 03 Performance Engine. |
| Priority | P1 |
| Assigned AI | Claude |
| Current Status | **🔄 2026-12-09 sync:** **RELEASED** — PR #291 merged 2026-11-30; the eleven `de_s02_part*` migrations are on staging and production. |
| Commit / PR Link | Draft PR #291 (branch `claude/smart-duty-parcel-report-yn5pd8`, base `main` after DE-S01 `a833e56`). |
| What changed | Migration `20261130180000_data_entry_s02_smart_duty_parcel_report.sql` (additive; 14 private tables, 53 functions; replaces 9 Part 01 function bodies by their previous text plus small guarded changes, listed in the rollback). Per-hub **Smart Pickup switch (default off = exactly Part 01)**. Duties, forecast and real total, allocation ledger, transfers, Verification Queue, report plan / rounds / correction / return, notices, `data_entry_live_overview`, `data_entry_ops_mine`, `data_entry_performance_feed` (Part 03). Frontend inside the existing pages: `SmartLive.tsx`, `Duties.tsx`, `OwnOps.tsx`, `part2Shared.tsx`, `lib/dataEntryPart2.ts`, the timeline now draws any number of rounds (also fixes a latent crash for slot ≥ 4), Targets page shows the three targets apart, Reports page shows returned / corrected state. |
| Acceptance Criteria | See TEST_REPORT DE-S02 (sections A–G of the SQL file map to brief items 1–8). |
| Test Evidence | [TEST_REPORT](TEST_REPORT.md#de-s02--smart-data-entry-20-part-02--2026-11-30-asiadhaka). |
| Owner Approval | Development approved by the Owner's brief; staging apply + DEMO Hub run requested by the Owner ("demo hub e chalao"). Production database apply: **done 2026-11-30 on the Owner's answer "প্রোডাকশনে প্রয়োগ"** (switch off for every hub). Web merge + switching a hub on: pending the Owner. |
| Rollback | `docs/DE_S02_ROLLBACK.sql` (restores the Part 01 function bodies byte for byte, drops everything added; tested). Per hub, the Zonal Manager can switch Smart Pickup off. |
| Remaining / not claimed | Signed-in browser on the staging web build (not opened); real Android device / WebView; `pg_cron`: confirmed active on staging and production (last production run succeeded); the `push-send` edge function needs its Firebase secret to deliver phone push (notices are written regardless); independent audit; R-05 permission split. |
| Next Action | Owner: review PR #291 and approve the web merge → Zonal Manager switches **one** hub to Smart Pickup and watches Live Control → then widen. |

### Quick Release — pending work completion (2026-11-29)

| Item | PR | Status | Evidence |
|---|---|---|---|
| Data Entry departure time | #239 | **DONE / LIVE** | squash `e73f6b8`, migration applied, DEPLOYMENT_LOG |
| Data Entry Equal/attendance/refresh/staff panel/mode label | #240 | **DONE / LIVE** | squash `84aaebe`, 3 migrations applied |
| Sorting staff picker UI | #132 → #248 | **DONE / LIVE** | `89738ac`; #132 closed (no merge base) |
| PDF split headings | #195 | **DONE / LIVE** | `96e0a37` |
| PDF Naldanga import + clean install | #198 | **DONE / LIVE** | `2698559` |
| Hub & Rider PDFs | #199 | **DONE / LIVE** | landed via release PR #249, squash `6ee83e7`; integrated-tree CI green; Cloudflare Pages `xzm-team` success |
| Operations Center Phase 1 | #222 | **DONE / LIVE** | landed via release PR #249, squash `6ee83e7`; integrated-tree CI green; Cloudflare Pages `xzm-team` success |
| Role permission | #178 | **BLOCKED — Owner decision** | `inMenu()` would hide personal rows, hub registers, references and notices for roles with a page list; `main`'s smoke test expects them shown. Pick one rule, then adjust either the PR or the test. |
| Hub Registers fix pack | #227 | **DONE / LIVE** | squash `1828408`; its 14 `wf_*` RPCs on prod equal the repo migration after whitespace/comment normalization (verified by hash); its own CI green; merged-tree `tsc`/build/unit tests pass |
| Hub Registers workflow | #225 | **HELD — DB risk** | own CI green and 2949 DB assertions pass with main, but the migration installs row triggers on live `att_day_lines`, `att_day_sheets`, `attendance_self_marks`, `wf_daily_ops`, `wf_pending_*`, `da_rider_lines`, `da_expenses`, `da_expense_claims` that raise when a register is locked, and it adds a second lock system beside #227's `wf_register_day_lock`. Needs staging apply, a decision on one lock model, then resolve `HubRegisters.tsx`/`hub-registers.css` (kept both blocks in a trial merge). Migration not applied on prod. |
| Master Module Control Center | #226 | **HELD — release gates open** | PR states its own open gates (no staging app tables for DEMO acceptance, backend mapping incomplete, Android device run outstanding); 12 migrations, guards 8 Nodi/route-plan RPCs and route-plan RLS in production. Docs conflicts only (`BUG_REGISTER`, `DEPLOYMENT_LOG`). |
| Employee Management EM-01..04B | #241–#246 | PENDING | stacked draft PRs, backend WIP; EM-02 (#242) is the base |
| System Control Center #204 | #204 | docs only | not release work |

## 6. GitHub Issues Coordination

- **Live board:** https://github.com/mizanurnatoresfc-bit/xzm-team/issues
- 26 open issues as of 2026-11-27।
- Recommended convention: এই tracker-এর কোনো task যদি Owner বা ChatGPT GitHub Issue হিসেবে খুলতে চান, issue title prefix-এ **`[XZM-###]`** দেবেন; সেই issue number এখানে `GitHub Issue #` row-এ যোগ হবে।
- Custom labels suggestion (future task): `xzm-task`, `zm`, `cop`, `edm`, `cr`, `hm`, `ac`, `tr`, `wa`, `ux`, `ds`, `au`, `bf`, `dp`, `fd` — সম্মতি পেলে XZM-### task-এ setup।
- এই markdown tracker ও GitHub Issues-এর মধ্যে conflict হলে **GitHub Issues** = live state, এই markdown = durable context।

### Priority 01 — Master Module Control Center

- **Status** — REVIEW, draft implementation in PR #226. Production release remains gated.
- **Scope** — Route registry, Super Admin controls, restrictive role and hub rollout, Android and web navigation, release evidence, audit and rollback.
- **Evidence** — See the Priority 01 entry in TEST_REPORT and the migration and tests in [PR #226](https://github.com/mizanurnatoresfc-bit/xzm-team/pull/226).
- **Release gate** — Complete the API and in-page function inventory, hosted DEMO acceptance, native Android verification, and integration checks against the final working-hub changes.
- **2026-11-28 Claude follow-up (handover from Codex limit exhaustion)** — Added Shared Hub Selector coordination in `releaseAccess.tsx`: hub for a release decision follows URL route params → any `?hub=` query → `useWorkHub` store → null (Super Admin role previews stay unscoped). Test `shared hub detection follows URL first, then workHub, and unscopes under Super Admin preview` added in `web/tests/moduleRelease.test.mjs`. Node suite 88/88 green locally.
- **Backend Release-Guard first expansion batch** — new migration `20261128070000_module_release_expansion.sql` wraps four more UI-facing RPCs (`fleet_board`, `fleet_waiting`, `att_sheet_save`, `hub_feed`) in the same guard pattern as the Codex eight, with matching assertions in `supabase/tests/99_release_control_expansion.sql` (published default, forward-flip blocking, rollback restoration, DEMO opt-in). Picks RPCs with zero internal callers in the migration tree so a future config flip can't silently break cross-RPC traffic.
- **Backend Release-Guard second expansion batch** — new migration `20261128070100_module_release_expansion_batch_2.sql` wraps 14 more vetted RPCs: `att_sheet_submit`, `att_days_save`, `att_month_get`, `att_month_sheet`, `att_month_submit`, `att_reopen_list`, `att_reopen_open`, `att_self_list` (module `attendance`); `da_accounts_history`, `da_assign_accountant`, `da_import_save` (module `accounts`); `wf_pending_hub_today`, `wf_pending_month` (module `workforce`); `hr_staff_join_request` (module `hr`). Same vet (p_hub first arg → resource-derived hub, no lookup; zero real internal callers in the migration tree; scalar/jsonb returns only — table returns deferred to a separate batch). Assertions in `supabase/tests/99_release_control_expansion_batch_2.sql` cover attendance disable, accounts testing + DEMO opt-in, workforce development, hr disable. Guarded count is now **26 RPCs** + the restrictive RLS on `public.route_day_plans`.
- **Open gates still carried (not closed in this session)** — remaining ~517 `public.*` RPCs for the full backend mapping (ChatGPT Backend Team Contract report pattern, batch-by-family to keep diffs reviewable; next tranches: table-returning RPCs like `att_days_list`, `hub_login_list`, `da_hub_employees`, `da_lookup_merchant`, `da_match_payment`; session-id-first RPCs that need a hub lookup like the `da_sheet_*`, `da_close_*` and `da_report_*` families; the `operation_*` Research Center RPCs once an `operation` module is seeded); Chromium + Capacitor Android fixtures and the Vite production build (session's outbound package allowlist refuses `npm ci`); Android device/emulator run; hosted UI DEMO acceptance (five role login → menu → dashboard → direct URL). PR #226 stays **DRAFT**; no merge, no production deploy performed from this session.
- **2026-11-28 Final Completion pass on staging** — `xzm-team-staging` is now fully seeded (150 modules, 3 DEMO hubs, five DEMO accounts: Super Admin, Zonal Manager, Hub Manager, Staff, Rider). Suites T1–T9 ran against staging through Supabase MCP as each DEMO account — **63 PASS / 0 FAIL / 0 regressions**. Covered: Super Admin gating (T1), write/history/preview gating (T2), snapshot visibility (T3), 7-stage lifecycle + publish/unpublish + rollback + stale-rev + unknown-key (T4), guard effect end-to-end with DEMO opt-in (T5), direct-URL / restrictive RLS on `route_day_plans` (T6), wrapper coverage on batch-1+2 RPCs (T7 — 18/18), audit history + service-role evidence + check-constraint rejection (T8 — 6/6), batch-3 table-returning wrapper applied + published-default reachable (T9.1-T9.6 — 6/6; T9.7-T9.14 equivalent to T7 by shared body).
- **Backend Release-Guard third expansion batch (table returns)** — new migration `20261128074000_module_release_expansion_batch_3.sql` wraps seven table-returning RPCs: `att_days_list` → `attendance`; `hub_login_list` → `hub.logins`; `da_hub_employees`, `da_hub_access`, `da_lookup_employee`, `da_lookup_merchant`, `da_match_payment` → `accounts`. Uses `returns table (…) … return query select * from private.X(…)` pattern instead of scalar `return`. Applied to staging; verified reachable at published default. Coverage with `supabase/tests/99_release_control_expansion_batch_3.sql`. Guarded count is now **33 `public.*` RPCs** + restrictive RLS on `public.route_day_plans`.
- **Module Dependency, Mandatory Registration, Platform gating, Rollback chain — all verified on staging** — second-pass suites T10/T11/T12 ran 22/22 PASS against all three DEMO hubs and the five DEMO accounts: parent disable cascades four levels down (T10.9), unknown-module fail-closed at every layer (T11.2 server, T11.3 config-save, T11.5 snapshot), web-only / android-only / both-platforms selectable per module (T12.1-T12.4), rollback-then-republish chain preserves audit (T12.5-T12.8). Full-session grand total: **85 PASS / 0 FAIL / 0 regressions** against staging.
- **Mandatory registration enforcement in CI** — new node-level test `web/tests/moduleReleaseRegistry.test.mjs` scans every migration for `module_release_require('<id>', …)` static calls and fails CI if `<id>` is not in `moduleRegistry`; also enforces id format, parent-child format, and `routeModules → moduleRegistry` consistency. Wired into `npm run test:release` and the Website CI workflow so every PR must pass before merge; 5/5 PASS locally.
- **Coverage audit doc shipped** — `docs/project-control/audits/PRIORITY_01_COVERAGE_AUDIT.md` enumerates the 33-wrapper / 34-entry-point inventory from staging `pg_proc`, the six enforcement layers, and the remaining Contract-report batches (session-id-first `da_*`, `operation_*` after module seed, etc.).
- **CI feedback loop closed** — `Tests` workflow on `f2dce372` caught a real test-file bug: `99_release_control_expansion_batch_3.sql` ran the "reachable at published default" line for `da_hub_access` as the fixture `hub_manager` user, but `private.da_hub_access` requires the inner `da.settings.configure` permission that the fixture role doesn't hold. The guard wrapper itself passed cleanly; the error came from the pre-existing permission layer. Fix: rewrote the batch 3 test file to run reachability checks as `tests.id('super')` (which bypasses inner permission checks), while keeping the "blocked by guard (42501)" checks as `hub_mgr` because 42501 is the guard's own refusal and precedes the inner permission. `Website` workflow on `89f9960` was fully green (Vite build, type-check, 5 node test suites including `moduleReleaseRegistry`, Playwright smoke).
- **UI/UX finalisation + Backend Contract Report (ninth Claude pass, 2026-11-28)**: added the "জরুরি বন্ধ · Emergency Disable" button to the System Control Center page (danger-styled, confirmation dialog, flips `stage` to `disabled` + `enabled:false` in one click); per-stage help line under the Status drop-down (`stageHelp[]`); bilingual Bangla + English stage labels; proper `<fieldset legend="Platforms · প্ল্যাটফর্ম">` wrapper; yellow warning banner shown whenever the admin has selected only one platform, pointing readers to `docs/project-control/audits/PRIORITY_01_PLATFORM_COUPLING_CONTRACT.md`. Styles added to `web/src/accounts.css` (`.da-warn`, `.hint`, `.btn.danger`). **No backend change in this pass** — the platform-coupling issue is logged as **B-002 OPEN** for ChatGPT Backend Team with A/B/C/D options enumerated in the Contract Report. **DEMO acceptance runbook** (section-by-section browser + Android test plan tied to the five DEMO accounts and the real DEMO-HUB codes) shipped as `docs/project-control/audits/PRIORITY_01_DEMO_ACCEPTANCE_RUNBOOK.md` so a human tester can run the two steps this chat session can't (browser login flow for five roles; Android device/emulator install of the APK the CI workflow builds).
- **Batch 3 disable/restore completed on staging** — T9.7-T9.14 that timed out earlier ran green this pass: `attendance` disable blocks `att_days_list`; `accounts` disable blocks all 5 `da_*` table returns; `hub.logins` disable blocks `hub_login_list`; final restore smoke `da_hub_employees` returns 3 rows as Super Admin.
- **Staging frontend deployment verified live** at `https://staging.xzmteam.com/` — Cloudflare Workers Git-integration auto-built on push, HTML title `XZM TEAM`, theme color `#16A34A` (Brand Green).
- **B-001 fix shipped in the same session** — DEMO-hub detection in `release_context` and `module_release_save` now matches both bare `demo` and prefixed `demo-%` codes. Migration `supabase/migrations/20261128073000_module_release_demo_hub_fix.sql`; applied to staging via Supabase MCP; production untouched (will apply through normal main-merge CI).

## Priority 01 — ChatGPT Work backend continuation — 2026-11-28 (Asia/Dhaka)

IN_PROGRESS on draft PR #226. Staging has the session-to-hub helper, two Accounts guards and the Operations registry with six guarded RPCs. Remaining backend families and native acceptance are open. Production release is held.

Accounts follow-up: report-ID and deposit save guards implemented and verified on staging. Remaining Accounts RPCs and other release gates stay open.

### SCC-FINAL-01 — System Control Center final release (2026-12-02)

| Field | Value |
|---|---|
| Status | REVIEW — draft PR from `claude/scc-final-release-dwzglc` (supersedes #226 for merge). No production change. |
| Requirement | Owner brief SCC-FINAL-01: audit #226 + latest main + Supabase + Web + Android; finish module ON/OFF, Web/Android-only, role/hub/zone security, direct URL/API/RPC/RLS enforcement, session-to-hub validation, backend enforcement for existing modules, mobile-first Super Admin UI, audit history + health, 5 DEMO-role Playwright + Maestro, staging migration, regression, CI green, TEST_REPORT + AI_HANDOVER. No new modules; production only with owner approval. |
| Done | Merge with main; B-SCC-01..06 fixed (TEST_REPORT); 87 more RPCs guarded; 11 registry rows for live modules; System Health RPC + mobile-first UI; snapshot retry; SCC in 5-role matrix + Maestro; rollback script `docs/SCC_FINAL_01_ROLLBACK.sql`. |
| Open | Staging migration (MCP confirmation timed out — needs owner OK); release-tests.yml run on staging (add `release-candidate` label for Android/Maestro); production after owner approval. Remaining unguarded families from the #226 inventory (session-id-first `da_*`, other modules' RPCs) are listed in `audits/PRIORITY_01_COVERAGE_AUDIT.md`. |
| Test Evidence | [TEST_REPORT](TEST_REPORT.md) SCC-FINAL-01. |
