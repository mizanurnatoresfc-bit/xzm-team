# DECISION_LOG

> Architectural & product decisions, chronological। Each entry: date, decision, rationale, impact।

---

## 2026-11-29 — D-013: EM-02 keeps `hr.*` keys and `hr_*` functions as internal compatibility; HR disappears at the surface

- **Decision:** Remove HR as a department, role label, request-number prefix and user-visible message, but do not rename or drop `hr.*` permissions, `hr_*` RPCs, tables or `system_settings` keys. Company Format becomes zonal-only through one new permission `hr.company_format.view` and one helper `private.can_company_format()`. Staff/Official comes from `positions.employee_category`, never from a role name. One access-contract RPC (`employee_mgmt_access`) replaces front-end permission guessing.
- **Rationale:** hundreds of RLS policies, RPCs and downstream modules (attendance, routes, Data Entry, sorting, accounts) key on these names; renaming adds risk without user benefit. Rules 2 and 4 forbid losing or dropping unverified objects.
- **Impact:** EM-03 does the UI/route/menu rename. Production role baseline drift (Manager/Zonal lack `hr.employee.view` etc.) is surfaced, not silently patched — Owner decision.

---

## 2026-11-27 (late night) — D-012: XZM-006A + XZM-006B scope docs (docs + read-only verification)

- **Decision:** Open the XZM-006A and XZM-006B audit docs under new PR `docs/xzm-006ab-critical-backup-recovery` with Owner-executable procedures and three read-only verification signals:
  - XZM-006A identifies (via workflow citation, not secret read) the current production signer-match logic and specifies the three-part procedure Owner will execute to locate, verify, and encrypt-backup the original keystore.
  - XZM-006B names `ndgnhvbpmtxrpplgsslz` as the production project on the strength of 8 cross-matched read-only MCP signals (DB size, table/RPC/policy/bucket counts, auth-user count, Edge Function set, API URL, ACTIVE_HEALTHY status) and proposes a three-layer backup (daily DB dump + daily Storage snapshot + weekly dashboard-config doc snapshot) with R2 as primary target and GitHub Releases as secondary.
- **Rationale:** Deep verification (D-010/D-011) identified these two as the top-priority sub-tasks (CRITICAL + HIGH); turning them from PROPOSED into UNDER_REVIEW with concrete executable procedures unblocks Owner action. Plan choice is parked on Owner (Free $0 / Pro $25 / Pro+PITR $125) — the audit lays out all three with honest cost/coverage trade-offs rather than pushing one.
- **Scope kept constant:** No live change. No secret read, written or rotated. MCP queries against production were SELECT-only. No GitHub Actions workflow added in this PR; both the helper scripts (XZM-006A-impl) and the backup workflow (XZM-006B-impl) are explicitly deferred to follow-up PRs after Owner approvals.

---

## 2026-11-27 (post-merge evening) — D-010: XZM-006 Deep Verification + 9 sub-tasks XZM-006A..I
- **Decision:** XZM-006 central audit rewritten into full 11-section deep-verification document; **9** proposed sub-tasks opened (XZM-006A Android signing export, XZM-006B Supabase recovery coverage + production-binding documentation, XZM-006C migration drift reconciliation (structural, per-migration), XZM-006D Cloudflare/Netlify rollback + zone export, XZM-006E missing edge functions source via `supabase functions download`, XZM-006F git tag policy, XZM-006G RPO/RTO Owner questionnaire, XZM-006H 7 security advisors remediation, **XZM-006I Isolated Backup Restore Test** (new)). Risk→Sub-task mapping updated in RISK_REGISTER.
- **Rationale:** ChatGPT Independent Review on first XZM-006 summary returned PARTIAL — EVIDENCE REQUIRED. Owner Second Review accepted the direction; a subsequent 6-point correction pass fixed inaccurate claims (Free-plan PITR, Edge Function download feasibility, migration-drift arithmetic, Preview/Production conflation) and added XZM-006I as an explicit isolated restore drill.

## 2026-11-27 (late evening) — D-011: XZM-006 6-Point Correction Pass
- **Decision:** Apply six corrections to the deep-verification document in the same PR:
  (1) Withdraw the "Supabase Free-plan 7-day PITR" claim and align §2 / §4.2 / §6.2 / §6.7 with the Supabase pricing and backups docs (Free plan has neither PITR nor automatic daily backups).
  (2) Correct the "Supabase does not expose deployed Edge Function source" claim in §3.2 / §6.4: `supabase functions download` (CLI) and the Dashboard Download button do expose source; re-scope XZM-006E accordingly.
  (3) Replace the `155 − 141 = 14 orphan` arithmetic with a version-wise and name-wise set-diff; re-scope XZM-006C as a per-migration decision pass.
  (4) Split §5 into §5.1 Preview isolation (VERIFIED) and §5.2 Actual production DB binding (PARTIALLY VERIFIED); fold the `VITE_SUPABASE_URL` capture and the `xzm-team-erp-dev` production-annotation into XZM-006B.
  (5) Redact the Owner-identifiable local path from §3.3 / §4.7 / §10 under the XZM-004R-Final redaction policy.
  (6) Open XZM-006I — Isolated Backup Restore Test — with the hard constraint that no drill step shares production secrets, domains or env vars.
- **Rationale:** Owner-directed factual correction after live source checks; brings the audit to docs-accurate, drill-ready state before the ChatGPT Second Review.
- **Scope kept constant:** no code, DB, DNS, production config or secret change; no restore drill run; no Edge Function source downloaded in this pass.
- **Impact:** docs-only. New Draft PR opened; no code, DB, DNS, production config, restore drill or secret export performed.

## 2026-11-27 (late) — D-009: XZM-004R-Final (Second Review Response) — redaction policy + preview binding verification
- **Decision:** Owner email + Cloudflare numeric account ID redacted from AI_HANDOVER §5; PROJECT_CONNECTIONS §10 reorganized as a redaction policy; TASK_TRACKER allowed-status set expanded to match actual records; merge-to-main impact documented as zero production build/deploy trigger expected (workflow paths miss docs-only PRs; Netlify + Cloudflare deploys live only inside `android-apk.yml`).
- **Rationale:** ChatGPT Second Independent Review accepted major corrections; final cleanup covers avoidable PII/identifier exposure, status taxonomy drift, and PR-description accuracy.
- **Impact:** docs-only। PR #213 stays Draft। Zero production impact expected on merge.

## 2026-11-27 (evening) — D-008: XZM-004R Review-Response, 12-point corrections on PR #213 (Draft)
- **Decision:** ChatGPT Independent Review (REQUEST CHANGES — HOLD) গৃহীত; PR #213-এর একই branch `docs/xzm-004r-consolidated`-এ 12-point corrections। নতুন PR খোলা হয়নি।
- **Key changes:** XZM-001/002 (ChatGPT/Claude workspace setup) relabeled; XZM-006 duplicate consolidated; AI_HANDOVER section numbering repaired; Batch 4 report ported to central `audits/` folder; "Zero Deployment Trigger Risk" claim softened to repo-local CI workflows only (Netlify + Cloudflare Workers preview builds acknowledged separately); R-008 status rolled back to IN_PROGRESS; operational-identifier review added to PROJECT_CONNECTIONS §10.
- **Rationale:** Accuracy, auditability, and alignment with ChatGPT Review feedback; keep PR Draft until Second Independent Review.
- **Impact:** docs-only। No code, DB, or production change. Still awaiting ChatGPT Second Review → Owner approval → merge.

## 2026-11-27 — D-007: Central Project Documentation under `docs/project-control/`
- **Decision:** `docs/project-control/` ফোল্ডারে 14টি standard documentation ফাইল — PROJECT_MASTER, PROJECT_CONNECTIONS, CURRENT_SYSTEM_MAP, COMPANY_RULES, REPORT_FORMATS, REQUIREMENTS, TASK_TRACKER, DECISION_LOG, AUDIT_REPORT, BUG_REGISTER, TEST_REPORT, CHANGELOG, DEPLOYMENT_LOG, AI_HANDOVER।
- **Rationale:** ChatGPT ও Claude উভয়ের জন্য single source of truth; existing `docs/` অপরিবর্তিত থাকবে।
- **Impact:** কোনো code/db change নয়; শুধু documentation branch।

## 2026-11-26 — D-006: Sidebar personal-rows follow role menu (PR #178)
- **Decision:** `/app/staff`, `/app/accounts/mine`, `/app/fleet/mine`, `/app/references`, `/app/notices` সব role-এর জন্য auto-show হবে না — role-এর menu list অনুসরণ করবে।
- **Rationale:** cleaner sidebar; URL access অপরিবর্তিত।
- **Impact:** `/app` dashboard সবসময় visible; typing URL কাজ করে।

## 2026-11 — D-005: Menu system — extend `role_dashboards`, don't add parallel tables
- **Decision:** position-based menu জন্য existing `role_dashboards.menu` jsonb-কে extend করা হবে; `menu_items` + `position_menu_access` + `v_user_sidebar` + `is_menu_admin` প্রথম attempt drop হবে।
- **Rationale:** avoid parallel schema; destructive drop awaiting Supabase confirmation।

## 2026-11 — D-004: Claude ↔ ChatGPT Backend split
- **Decision:** Claude = Frontend/UI-UX/integration; backend changes = ChatGPT Backend Team-এর Contract/Requirement Report দিয়ে।
- **Rationale:** parallel work, clear ownership।

## 2026-11 — D-003: Zonal Command Center = closed-loop research center
- **Decision:** Commission/capacity numbers auto-push হবে না daily accounts, rider hisab, হিসাব কেন্দ্র-এ।
- **Rationale:** avoid double-counting; keep business ledger pristine।

## 2026-11 — D-002: Brand name = "XZM TEAM" only (no ERP suffix)
- **Decision:** Displayed brand XZM TEAM; internal IDs (`com.xzmteam.erp`, `xzm-team-erp`, `xzm-team-erp-dev`) অপরিবর্তিত।
- **Rationale:** rename breaks dependent features।

## 2026-11 — D-001: NODI AI data policy
- **Decision:** XZM TEAM নিজের system/data-এ grounded, no separate training; write actions = draft-then-confirm, never auto-execute।
- **Rationale:** safety + accountability।

## 2026-11-30 — D-DE-S02: Smart Data Entry 2.0 · Part 02 design decisions (Claude, Task DE-S02)
- **One switch per hub, default off.** `shift_settings.smart_pickup` (+ `smart_pickup_since`). With it off nothing changes (snapshot byte-identical to Part 01), so production data and behaviour are preserved until the Zonal Manager switches a hub. With it on the engine reads only Data Entry's own forecast and real total (the pickup register and every other module are not read). Alternative rejected: replacing the register read for everyone at once (no safe rollout).
- **Forecast is never zero when nothing is known.** First estimate → average of the last 7 days that have a verified Data Entry total (at least `min_history_days`, default 3) → Zonal Manager day override. `parcels = null` with a reason otherwise.
- **"Verified" real pickup:** a Head's figure waits for a second person; the Zonal Manager's counts at once. Opening history the Zonal Manager entered in Data Entry also counts. Any change to a total drops its verification.
- **Allocation ledger instead of a stateless split.** Needed for history, protection and transfers. Entitlement = completed + remaining; completed (verified) work is never reduced; the total can never be set below it; allocated + unassigned = real total always.
- **Unauthorized taking is a queue item, not a penalty.** Verified work beyond the entitlement (more than max(2, 2 %)) freezes that person at their entitlement, protects everyone else (`shortfall_by_others`), and goes to the Zonal Manager Verification Queue. The Zonal Manager approves (extra work is authorised), rejects (recorded as `rule_break` for Part 03; no automatic penalty) or dismisses. Total entries alone never count as a violation.
- **Benefit counted once.** In a Smart hub the rank multiplier is applied only when no person/level Basic Target exists; otherwise the Basic Target already carries the level benefit. (Owner brief: "type and Basic Target must not count the same benefit twice".) Not applied to hubs that are not switched.
- **Report rounds are numbered in time order when they open** (1–12), so extra rounds never renumber submitted reports; the last round once all scheduled rounds exist is the closing round (writes the day's observation). A hub without a plan keeps its three checkpoints.
- **Duplicate report = accepted once; changed figures on an unverified report = logged correction; verified = final.** This replaces the old unique-key error for a resent report (one existing Part 01 test updated accordingly).
- **Minutes optional.** A verified day without minutes is stored with 0 minutes and is simply left out of the learned rate.
- **Nobody decides their own work; a team leader's work is decided by the Zonal Manager** (reports, duties, transfers). "Approved employees" a team leader verifies = the Head appointment (existing, Owner-approved), not a new permission.
- **Notices through the existing `notifications` table** (the push function already delivers it). One per person and reference, quiet gap per person (default 15 min), never to absent / leave / off workers.
- **Not decided here:** permission split R-05 (the Zonal Manager still holds `data_entry.team.edit` through the role); whether to retire `pickup_consolidations` as a fallback after all hubs are switched.

## 2026-12-01 — D-UI-STD: Continuous Smart Android UI/UX Upgrade Policy (Owner directive)
- **Decision:** `UI_UX_ANDROID_STANDARD.md` is the permanent UI/UX and Android standard for Web and the Android app. It is applied release by release with each module, not as a separate redesign project; no module release waits for another module's UI upgrade.
- **Rules:** existing Backend/RPC/Permission unchanged without cause; shared AppShell/Navigation changes go in a separate coordinated PR; no direct push to `main`; no production change without Owner approval; Mock and Real Staging tests reported separately.
- **Running work:** current running tasks are not cancelled or restarted; the standard is applied within each release's safe scope.

## 2026-12-01 — D-UI-STD-FINAL: UI_UX_ANDROID_STANDARD ও RELEASE_CHECKLIST v1.0 চূড়ান্ত

- **Decision:** PR #303-এর খসড়া Standard চূড়ান্ত (v1.0)। Automated Release Gate (Standard §10) Module Release-এর বাধ্যতামূলক অংশ; Android E2E সবসময় Release Candidate-এর নিজের পাতা (APK bundle mode) পরীক্ষা করে।
- **Rationale:** Staging সাইট `main` দেখায়, তাই আগের Android test RC-এর নতুন UI ধরত না। স্থায়ী token/component নিয়ম (§11) না থাকলে সমান্তরাল AI কাজ ভিন্ন ভিন্ন design বানায়।
- **Impact:** Docs only। Standard পরিবর্তন এখন শুধু §12-এর নিয়মে (আলাদা docs PR + Owner অনুমোদন)। কোনো code, backend বা production পরিবর্তন নেই।

## 2026-12-01 — D-UI-STD-GATE: Standard-কে স্বয়ংক্রিয় Gate দিয়ে সারা অ্যাপে প্রয়োগ (PR #314)

- **Decision:** প্রতিটি PR-এর নতুন `web/src` লাইনে `UI_UX_ANDROID_STANDARD` check চলবে (Standard §13)। পুরোনো কোড একবারে নয়; যে পাতা ছোঁয়া হয়, সেটি Standard-এ আসে।
- **Rationale:** লিখিত Standard সমান্তরাল AI কাজে মানা হচ্ছে কি না, PR-এ সঙ্গে সঙ্গে দেখা যায়। পুরো অ্যাপ একবারে বদলানো (big-bang) ঝুঁকিপূর্ণ এবং নতুন Master Audit নিষেধ।
- **Impact:** CI-তে একটি ছোট job (~১০ সেকেন্ড, কোনো install নেই)। App code, backend বা production-এ কোনো পরিবর্তন নেই। Required check করা Owner-এর সিদ্ধান্ত।
