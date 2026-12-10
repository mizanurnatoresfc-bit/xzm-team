# CHANGELOG

> Human-readable change log, reverse chronological। Follows task IDs।

---

## 2026-12-09 — TASK_TRACKER status sync (docs only)

- TASK_TRACKER records brought in line with `main` (`ca4ee2f`), GitHub PR states and the staging / production Supabase migration lists.
- Records that said "open / not applied" but are merged and on production: RA-FINAL-01 (#328), RP-FINAL-01 (#315), HK-FINAL-02 (#317), HK-A02, EM-02/02A/04/04B, HK-04 (#280), DE-SET-01 (#322), DE-FINAL-01 (#319), DE-S02, DE-V2-R1, XZM-004/004R/005/012/018.
- New snapshot section lists merged work with no entry (#349, #351, #353, #354), migrations in `main` but not on production (HK-04 kind split), open PRs and not-started items.
- No code, migration or database change.

## 2026-12-02 — SCC-FINAL-01 System Control Center final release (draft PR, not released)

- PR #226 brought up to date with `main` (170 commits) and finished.
- **Security:** restored three release guards that later main migrations had overwritten (live on staging); 87 Data Entry / HK-02 / HK-04 / register RPCs now refuse at the API when their module is OFF, limited to other hubs, or single-platform.
- **Pages:** 23 pages main added were unknown to the control center and would have been closed for everyone; registered. Route Centre PDF tab back.
- **Super Admin:** mobile-first System Control Center with System Health, recent changes, one-tap ON/OFF, Web-only/Android-only choice, correct stage help.
- **Reliability:** a failed release check is retried in seconds instead of closing pages for a minute.
- **Tests:** new SQL suite (29), coverage/unit/browser checks, SCC in the 5-role Playwright matrix and the Super Admin Maestro flow; fixed a main test that failed on every 2nd of the month.

---
## 2026-12-02 — DE-SET-01 Data Entry simplification & mobile UX (draft PR, not released)

- Data Entry pages are now **আজকের কার্যক্রম · আমার টিম · পারফরম্যান্স · সেটিং ও মোড**. Old links redirect.
- **Settings and modes:** zone/hub picker on top; Smart Pickup, Smart Performance, attendance source, office start, shift + departure, report count/times/reminders (normal three check-ins ↔ dynamic plan shown by mode), forecast + target rules, performance rules, advanced (ranks, Heads, daily max, opening pickups) — each folded with its current value.
- **My team:** a compact name list; a name opens hubs, level/rank, Basic/Planned/Live target, personal duties (no second person picker), Head + permissions, extra duty, performance history, remove/re-add.
- **Report pop-up:** report number/time, previous totals, current parcels + merchants, new entries worked out, folded note, one Submit that stays above the keyboard and Android navigation; no minutes box; double tap sends once. Every worker entry point opens the same pop-up.
- **Dashboards:** staff hero is the one place for progress, target/done/left and the report timeline; the live page shows its numbers once (Smart tiles open the names).
- No backend, migration, RPC or permission change.

## 2026-12-02 — HK-FINAL-02 Hub registers final testing (PR #317, on staging, not released)

- **Pending & return monthly report counts by duty:** each day shows who was on duty, on leave, reported, approved, sent back and missing, and whether the day is complete or locked. A day without a duty list is never "complete".
- **Delivery & cash / hub expense registers:** a sheet sent back for correction is now counted (it was always 0); a hub expense still waiting for the zonal approver no longer lets the day show as final. The two cards open their register archive.
- **Duty page:** explains who counts for the pending register, warns when nobody is on main duty, asks before removing someone.
- Staging migration now applies without the connector's confirmation question (no DROP in the file). Test-calendar bug fixed (attendance versions test failed on the 1st and 2nd of a month).
- New release-test module `hkfinal` (five DEMO roles, phone 320/360/390 px, read-only).

## 2026-12-01 — DE-FINAL-01 Smart Data Entry 2.0 final integration (draft PR #319, Release Gate green, not released)

- One branch: #318 (rider "আজকের সারাংশ" #302, Data Entry staff hero #311, release harness #312) + #313's Extra Work card + #299's DE-S03 release docs.
- **Data Entry:** the due-report pop-up that opens by itself no longer puts focus in its number box. On a phone that opened the keyboard at once, covered the form and hid the bottom bar (`kb-open`) — the Android staff flows never saw "আরও". Focus goes to the dialog; the worker taps the box to type. New browser check.
- **Permissions after sign-in:** a failed or hung permission load is tried twice more instead of leaving the person with no menu and no manager pages until a reload (root cause of the last HK-04 desktop failure). Offline start unchanged. New browser test.
- **Sign-in:** `auth-login` answers 503 "busy" after 25 s instead of hanging to the 150 s limit (546), and refuses (instead of skipping the lockout) when the lock state cannot be read. Login page: "সার্ভার এখন ব্যস্ত" message. Deployed to staging (v5); production unchanged.
- **Release tests:** fail instead of going on when staging stays busy; staging health probe before any sign-in; on an Android failure the job log shows each failed account's own screen and the WebView console errors. Maestro sign-in closes due report pop-ups as a worker would.
- Cause of the 2026-12-01 staging outage: about 25 overlapping release runs from three branches on the Free-plan staging project. No compute upgrade.

## 2026-12-01 — Staff & Rider Smart UI/UX final release candidate (#302 + #311 + #312, draft PR, not released)

- One branch carries the rider "আজকের সারাংশ" block (#302), the Data Entry staff hero (#311) and the release-test harness with Android emulator + Release Gate (#312). The only merge conflict was the `test:*` script list in `web/package.json` (all kept).
- **Fix:** `web/src/pages/data-entry/data-entry.css` had an unclosed `@media (max-width: 480px)` block (since main), so every Data Entry rule after it (XZM-020 stepped settings and later) applied only on phones. Closed it; the build's `css-syntax-error` warning is gone.
- **Test matrix** (`web/tests/e2e/matrix.mjs`): the 5 staff/rider cells that disagreed with the app now follow the current rules in `lib/navAccess.ts`: `/app/registers` and `/app/hub-registers/attendance` closed for staff and rider (no register-book / `hr.attendance.view` permission), `/app/hub-registers/pickup-return` open for staff (always-open page, own hub only). No permission or app behaviour was changed. Granting staff or rider these pages is still the owner's decision.

## 2026-12-01 — SMART-ANDROID-RELEASE-03 Phase 3: Data Entry staff panel — Smart Native hero (draft PR, not released)

- New hero on top of "আজকের ডাটা এন্ট্রি" in the staff panel, one per hub: avatar and greeting (Asia/Dhaka), shift / attendance / level chips, an **animated progress ring** of verified parcels against today's allocation, 25/50/75/100% steps, **badges earned only from real events** (first report, every report in, all verified, no correction, target done, extra work, all duties done) and a day-stage XP bar (encouragement only, never changes target, score or pay).
- **Parcel distribution** of the hub (my done · my remaining · colleagues' share · not allocated), **duty glance** (verified / handed in / to do / returned / overdue, next duty with time), and a **dynamic report timeline** (shift opened, each report submitted / verified / returned, rounds due now or later, duties due) with a "now" marker and a whole-day toggle.
- Reads only what the panel already loads from the Smart Engine (`data_entry_shift_mine`, `data_entry_ops_mine`, `data_entry_duty_mine`). No new RPC, no write, no migration, no backend change.
- Tests: `npm run test:dataentry3` (9 unit tests, in CI), `tests/dataEntryPart2.browser.mjs` gains 9 hero checks at 390 px and 320 px. Screenshots: `docs/screenshots/de-staff-hero/`.

## 2026-12-01 — HK-A02 Hub register foundation fix (PR #300, website released 2026-12-01 as `e54f1eb`)

- **Switch enforced by the database:** a register set to "শীঘ্রই" refuses every write (attendance, pickup, pending — 12 tables), whatever page or call tries it. Reading old registers and preparing duty / times still work.
- **Pickup book in the main register:** the archive, the day and the dashboard read the pickup and merchant return register (HK-04); only approved numbers count.
- **No false "final":** a closed day that somebody never wrote is "অসম্পূর্ণ" and names the person; month cards show days with no register.
- **Approval is posting:** no separate final submit; an old day closes by itself and the zonal manager can reopen it with a reason.
- Migration `20261201090000_hk_a02_register_foundation.sql` (no table created or altered, nothing deleted), rollback `docs/HK_A02_ROLLBACK.sql`, staging runbook `docs/HK_A02_STAGING_RELEASE.md`. Not applied to staging or production.

## 2026-12-01 — RR-01 Immediate Release & Recovery: attendance register usable on phone (PR #300, website released 2026-12-01 as `e54f1eb`)

- **Fixed:** on a phone and in the Android app the Save / Submit bar of the attendance register (new page and the old final / month sheet) was hidden behind the bottom menu. It now sits just above the menu.
- **Tests:** three SQL tests no longer depend on the date or the hour; the attendance browser workflow handles days 1–17 (staff give attendance in the book); the page walk reports a pinned bar covered by the bottom menu.
- **CI:** `test:nav`, `test:registers`, `test:hk02`, `test:hk04` run on every pull request.
- Frontend and tests only. No migration, no production change.

## 2026-11-30 — DE-S03 Smart Data Entry 2.0 · Part 03: Smart Performance & Final Release (PR #292, released; switched off until the Zonal Manager turns it on)

- **Off by default.** The Zonal Manager switches Smart Performance on per zone (Team and settings → Performance rules); it applies from that day.
- Daily performance from verified facts (nine factors; weight, reward and penalty set by the Zonal Manager); a day stays "verification pending" until everything is verified — no penalty and no target change meanwhile.
- Next working day's Daily Weight moves within the Zonal Manager's minimum/maximum and a daily step, with the reasons shown to the worker and the manager; Basic Target stays permanent.
- Fairness: suspicious distribution is flagged, only the Zonal Manager decides, one incident = one penalty, a corrected decision recomputes performance, target and duty days; low hub volume and a smaller share received because of someone else never reduce performance or target.
- Daily duty completion by a Zonal Manager rule, vehicle load/departure verification; the existing hub monthly register shows one number: the worker's data entry duty days.
- Zonal Manager panel is four pages (Live control · Team and settings · Work and verification · Performance and history); old links redirect. Staff panel gets "আমার পারফরম্যান্স ও টার্গেট".
- Migration `20261130210000_data_entry_s03_performance.sql` (additive; not applied anywhere) and `docs/DE_S03_ROLLBACK.sql`. Built on Part 02 (PR #291): reads its allocation ledger, queue and duties; merge #291 first.
## 2026-11-30 — DE-S02 Smart Data Entry 2.0 · Part 02: Smart Duty, Parcel & Report Engine (draft PR #291, not released)

- **Dynamic duties:** the Zonal Manager creates daily / weekday / one-time duties for the whole team, hubs, levels (junior, senior, team leader) or named people, with a due time, minutes, importance and performance impact. Workers see them in their panel, report and add proof; a Head or the Zonal Manager verifies or sends back. Nobody verifies their own work; a team leader's work is the Zonal Manager's.
- **Smart Pickup (per hub, off by default):** first estimate by the Zonal Manager, then the average of the last 7 verified days (never zero when unknown); day override with reason; the responsible worker updates the real total (revision, verification, history). No pickup register, no other module.
- **Live parcel balancing:** every person's allocation (completed + remaining) is kept and re-split on new parcels, fewer parcels, absence, late arrival, new duties; completed work is never lost; unassigned work is shown; manual override with a reason; every change in a history.
- **Fair distribution:** approved transfers, extra-work detection into the Zonal Manager Verification Queue, protected workers, rank benefit counted once.
- **Dynamic reports:** 1–8 scheduled reports per hub, extra reports (manual or automatic triggers) with a minimum interval, a final report before vehicle loading, cumulative totals, optional minutes and note, duplicate prevention, correction and return, reminders and push without repeats; the animated timeline shows any number of rounds.
- **Smart Live Control:** one screen for the Zonal Manager; every number opens its list.
- **Part 03 feed:** `data_entry_performance_feed` (read only).
- Migration `20261130180000_data_entry_s02_smart_duty_parcel_report.sql` (additive; **applied to production 2026-11-30 with the Smart Pickup switch off for every hub**; web screens still in draft PR #291), rollback `docs/DE_S02_ROLLBACK.sql`. No new page.

## 2026-11-30 — DE-S01 Smart Data Entry 2.0 · Part 01: Independent Smart Operations (PR #285, released)

- Data Entry attendance can run on its own, per hub, switched by the Zonal Manager: worker "আমি উপস্থিত" (present, or late after the hub's grace), Head or Zonal Manager decisions (present, late, half day, absent, leave, off). In own mode the general attendance register, morning register, online self-mark and HR leave are not read. Earlier days keep their old sources.
- The shift opens by itself at the hub's own Asia/Dhaka start time (one record per hub and day).
- One or two responsible workers (Heads) per hub, each with their own permission flags.
- Team levels junior / senior / team leader; Basic Target per level with a personal override; a team leader does data entry but never verifies own work, and the Zonal Manager verifies the team leader.
- Zonal Manager or a Head can enter the hub's own pickup volume; it is used before the pickup register.
- Migration `20261130120000_data_entry_s01_independent_operations.sql` (additive; applied to staging and production, new mode off until switched) and `docs/DE_S01_ROLLBACK.sql`. No new page. Part 02 / 03 not started.

## 2026-11-30 — HK-04 Pickup & Merchant Return Register (draft PR #280)

- New page `/app/hub-registers/pickup-return` (পিকআপ ও মার্চেন্ট রিটার্ন খাতা): the rider writes four numbers (pickup parcels / merchants, return parcels / merchants) and a note in one tap (zero accepted, empty refused); the hub manager approves, corrects, sends back with a reason or writes for a rider — that is what reaches the register, there is no separate Final Submit; a dashboard of six numbers with the names behind each; the day, month (per person and per date, four separate totals, merchants summed) and older days; the zonal manager assigns duty, sets each hub's report time, sees every hub, and opens a closed day again only with a reason. The day closes by itself at the report time. Bangladesh time throughout. Small yellow hub chip in the header; no hub / zone selector in the page.
- Migration `20261130110000_hk04_pickup_return_register.sql` (additive; not applied to any live database). HK-01, HK-02, Accounts and Data Entry unchanged.

## 2026-11-29 — EM-05 Dynamic Employee Profile & Universal Company Format (frontend)

- New: `CompanyFormatDialog` (people → company format → modes A/B/C → typed inputs → missing-data marks → preview → Excel / Text / PDF), `FormatEditor` + `/app/employee/formats` (Format Studio, versions, default per action, profile match), `CollectDataDialog` (Pulse data collection), `BoxInput` (any profile box), profile boxes manager with Staff/Official and a duplicate guard, dynamic boxes in the profile fill / "আরও তথ্য", staff popup for a data question.
- Manager page = owner-approved design (hub card with লোক লাগবে / আবেদন counts, position chips, position badge). Zonal "লোক সেট" (asks and approves in one step). "আমার লোক" removed from the Team page (stays in the personal menu). New-staff form reads `hr_join_form`.
- Removed: `lib/idCreateFile.ts` (hard-coded ID Create layout) and `components/ExportByFormat.tsx` (superseded). Format choice is by `action` + `is_default`, never by name.
- Staging only. `auth-login` (staging) now accepts any `*.xzm-team-staging-web.pages.dev` preview origin. Production not touched.

## 2026-11-29 — EM-04B Dynamic Employee Profile & Universal Company Format (backend)

- Migration `20261129000400`: zone-owned, versioned company sheets (`action`, `is_default`, restore, typed `input:<key>` columns); profile boxes with Staff/Official applicability and a duplicate guard; `hr_hub_profile_save` saves any active box (it saved two hard-coded ones); Pulse data collection whose answer is stored once in the profile; role floor for zonal (profile fields, pulse) and managers (fill the own hub's profiles). No new profile or format system.
- Applied to **staging** with Owner approval (2026-11-29) and verified end to end with DEMO Staff/Manager/Zonal; 124-check regression clean. `employee_mgmt_access()` gains `manage_formats`, `manage_fields`, `collect_data`. Final frontend contract in the audit §8. Suite: 102 files, 3,082 assertions. Production not touched. See [EM-04B audit](audits/EM-04B_DYNAMIC_PROFILE_UNIVERSAL_FORMAT.md).

## 2026-11-29 — EM-04 Company Format & Employee Actions (backend, WIP)

- Migration `20261129000300`: `hr_join_form(hub)` (fixes the Manager's new-staff form after EM-02), zone-aware `employee_formats` read, `hr_record_files` and `hr_change_register` limited to Company Format holders, profile-privacy rule applied to company files.
- Format Only proven read-only by a before/after state comparison. Contract for A / B / C in [EM-04 audit](audits/EM-04_COMPANY_FORMAT_ACTIONS.md). Approved Manager page design recorded for EM-03. Not applied to staging or production.

## 2026-11-29 — EM-02A Permission fix & staging verification

- Addendum: Zonal Manager also gets `hr.request.create` (sets a hub's "লোক লাগবে" himself); `mp_submit` hub check fixed so a login without a hub-bearing employee row can no longer ask for any hub (found by test; present on production, fixed on staging only).

- Migration `20261129000200_em02a_employee_permissions.sql` (add-only): Manager (`hub_manager`, `manager`) +5 employee permissions for own-hub control; Zonal Manager +12 for own-zone control (Add New, Active/Inactive, Transfer, Delete, request decisions, আমার লোক approval, Company Format). Staff none. Migration aborts if a Staff/Rider/Manager role holds a Company Format permission.
- Applied to **staging only** with EM-02; verified with DEMO Staff, Manager and Zonal sessions. Production untouched. See [EM-02A audit](audits/EM-02A_PERMISSION_FIX_STAGING_VERIFICATION.md).

## 2026-11-29 — EM-02 HR Removal & Employee Management restructure (backend)

- Migration `20261129000100_em02_employee_management.sql`: `positions.employee_category` (staff/official), `hr.company_format.view` + gate on company layouts and `hr_export_rows` / `hr_sheet_people` (Staff and Manager lose access; Zonal/admin roles keep it), `employee_mgmt_access()` contract for the five surfaces, `referral_prospects.target_hub_id` (আমার লোক for any hub), HR label removed from the role name, new request numbers (`EM-`) and six user-visible messages.
- Nothing dropped: `hr_*` functions, `hr.*` permission keys, tables and history stay as internal compatibility. Existing tests updated only where Manager access to company layouts was asserted (now denied by Owner rule).
- No frontend, APK or production change. See [EM-02 audit](audits/EM-02_HR_REMOVAL_EMPLOYEE_MANAGEMENT_BACKEND.md).

## 2026-11-29 — EM-01 Employee Management Master Audit

- Recorded employee surface and dependency inventory, production/staging catalog comparison, live web and APK metadata, conflict pointers, and planned EM-02–06.
- Project-control documentation only. No application, APK, or database change.
## 2026-11-29 — Quick Release (pending-work completion)

- **DE-V2 #240:** Equal mode now splits every parcel; attendance order is leave, availability, morning, register, self-mark, report; a failing refresh no longer blocks attendance or reports; Data Entry staff keep the full staff panel; Targets page shows the saved mode.
- **DE-V2 #239:** Zone Manager sets the vehicle departure time; shift clock, check-ins and staff panel count from it.
- **PDF #195/#198/#199:** split-heading Steadfast PDFs, Naldanga import and clean installs, Hub & Rider PDFs page in Route Centre.
- **#132 (via #248):** Sorting staff picker checkbox and name on one row.
- **XZM-014 #222:** Operations Center menu and central dashboard.
- **Held:** #178 (role menu vs main's limited-menu expectations), #225/#227/#226 (see TASK_TRACKER "Quick Release").

## 2026-11-28 — DE-V2-R2.C Smart/Equal distribution-mode UI toggle

- `DataEntryTargets.tsx` `HubTargetSettings` gains a small mode toggle (Smart ↔ Equal) wired to the R2.B public RPC `data_entry_distribution_mode_set`. Reads the current mode from `data.latest.distribution_mode` (snapshot root), shows the human label in Bangla/English, and offers the "switch to the other" button. When the snapshot carries `fair_equal_share_parcels`, it is shown as a hint next to the toggle.
- Minimal CSS additions in `data-entry.css` (one flex row).
- No type change beyond extending the `Summary` type with the two additive fields R2.B already exposed.
- Backend unchanged; owner directive "Smart ও Equal UI Control সচল করো" met without any new RPC.

## 2026-11-28 — DE-V2-R2.B Equal distribution mode + fair-share protection flags

- New column `private.data_entry_target_hubs.distribution_mode text` (`'smart'`|`'equal'`, default `'smart'`) + new public RPC `data_entry_distribution_mode_set(p_hub uuid, p_mode text)` (zone-owner only; also triggers a target refresh so the new mode takes effect immediately).
- `private.data_entry_target_snapshot` rewritten:
  - honours the hub's `distribution_mode` — in `'equal'` every eligible active member (positive `forecast_capacity`) contributes capacity 1 to `data_entry_target_split`, so shares are exactly equal via largest-remainder rounding. Rank is ignored in equal mode, by design.
  - adds `fair_equal_share_parcels` at the snapshot root (`forecast_pickups / eligible_count`).
  - adds per-worker `distribution_mode`, `under_assigned` (forecast parcels below the fair equal share), and `protected_from_negative_eval` (under-assigned OR completed every parcel actually given today). Owner's "কম কাজ পেয়ে নেতিবাচক মূল্যায়ন নয়" rule now has first-class backend support.
  - `rule` key bumped to `smart_or_equal_v1`.
- Backend-only; chatgpt/de-v2-frontend branch unaffected.

## 2026-11-28 — DE-V2-R2.A Staff weekly RPC + Phase 1 surface documented

- New public RPC `data_entry_staff_week(p_days integer default 7)` — self-scoped, returns per-day `{work_date, hub_id, hub_name, target, assigned, submitted, verified}` for the trailing N days (1–90). Days with no engine run / report / observation are omitted so the UI draws a sparse series rather than misleading zeros. Owner-requested for ChatGPT's staff-dashboard charts.
- `docs/project-control/RPC_CONTRACTS.md` extended with the full Phase 1 shift-popup schedule + three-slot cumulative report flow, the complete extra-duty assignment flow with kind ↔ owner-category mapping, and the zonal override surface (`limit`, `availability`, `seed_pickups`, `appoint_head`/`revoke_head`, `schedule`). Equal-distribution mode flagged as R2.B.
- Backend-only. Zero frontend touch — ChatGPT's `chatgpt/de-v2-frontend` branch unaffected.

## 2026-11-28 — DE-V2-R1.1 Rank system correctness hotfix (post-merge)

- Addresses ChatGPT's independent SQL review of PR #228 (real correctness items):
  - `data_entry_rank_assign` 3-arg overload: `CREATE OR REPLACE` with null-safe `is distinct from` zone comparison.
  - New 4-arg overload `data_entry_rank_assign(…, p_version integer)` adds optimistic concurrency matching `data_entry_team_save`. SQLSTATE `40001` on stale revision. Frontend may migrate at its own pace — the 3-arg overload still works.
  - New BEFORE-trigger `data_entry_team_members_rank_zone` enforces the same-zone invariant between a member and its rank at the DB level, independent of the RPC layer.
- `docs/project-control/RPC_CONTRACTS.md` published as the coordination spec between the backend branch (Claude) and the frontend branch (ChatGPT), per owner-approved ownership split 2026-11-28.
- Applied to production Supabase before this commit.

## 2026-11-28 — DE-V2-R1.5 Rank wired into target-split engine

- New migration `20261128200000_data_entry_rank_wire_split.sql`: `CREATE OR REPLACE private.data_entry_target_snapshot` so each worker's `capacity` passed to `data_entry_target_split` is multiplied by `rank_multiplier_pct / 100`.
- Unranked members and inactive ranks fall back to `1.0` — full Phase 1 backward compatibility.
- Snapshot's per-worker output gains `rank_multiplier_pct` and `effective_forecast_capacity` for transparency. The `rule` key is bumped from `smart_auto_v1` to `smart_auto_v1_rank`.
- No table/column/signature change; no new permission; no frontend change.

## 2026-11-28 — Hosting architecture verified (docs-only)

- `PROJECT_CONNECTIONS.md` §3 (Netlify) marked NOT PRODUCTION; §4 (Cloudflare) fully populated with the verified account/zone/Pages projects/DNS/Workers inventory; §8 "Live Website Deployment Source" rewritten to the verified GitHub → Cloudflare Pages `xzm-team` → `xzmteam.com` chain.
- `DEPLOYMENT_LOG.md` gained a "Hosting architecture (verified 2026-11-28)" preamble and a full DE-V2-R1 production-deploy entry (PR #228 merge, Cloudflare Pages deployment stages, Supabase migration apply, smoke test).
- Earlier "PENDING VERIFICATION" and Netlify-auto-deploy lines corrected.

## 2026-11-28 — DE-V2-R1 Senior Rank 1–8 (Data Entry V2 · Release 1)

- New migration `20261128190000_data_entry_senior_ranks.sql`: adds `public.data_entry_ranks` (zone-scoped, rank 1–8, editable `name_bn` and `target_multiplier_pct` default 100), adds nullable `rank_id` on `data_entry_team_members`, four RPCs (`data_entry_rank_list`, `data_entry_rank_seed_defaults`, `data_entry_rank_save`, `data_entry_rank_assign`), and extends `data_entry_team_snapshot` with `rank_id` + `rank_number` member fields. Permission reused: `data_entry.team.edit`.
- Frontend `DataEntryTeam.tsx` grows a Senior Rank panel (seed defaults 1–8 if empty, inline name + percent + active edit) and an inline rank selector on each team member.
- `target-split` engine deliberately unchanged in R1 — rank multiplier readable but not yet applied to distribution; wiring deferred to R1.5 for a separate safe release.
- Opens as draft PR; direct production deploy decided by Owner per `AI_HANDOVER` revision for DE-V2 full ownership.

## 2026-11-28 — DE-01 Data Entry integration

- Verified the Data Entry draft against current main, recorded the panel, database and RPC inventory, and added regression evidence to the draft PR.

## 2026-11-27 (XZM-012 Hub Switching Development)

- Moved the user-keyed working hub selector to the shared header and synchronized tabs.
- Protected active hub-dependent editors during switches, and suppressed attendance and staff responses from the previous hub.
- Kept report filters, comparison views and explicit record references available.

## 2026-11-27 (XZM-006A + XZM-006B Critical Backup Recovery — docs + read-only verification)

- **XZM-006A — Android Signing Key** audit doc added: `docs/project-control/audits/XZM-006A_ANDROID_SIGNING_KEY.md`. Covers (a) six-location Owner checklist for finding the original keystore; (b) `apksigner verify --print-certs` fingerprint extraction from the public live APK + `keytool -list -v` match verification against any found `.jks`; (c) GPG-AES256 encrypted bundle (keystore + keystore.properties + README) stored in two independent locations (password-manager vault + offline media), with passphrase kept separately. Cites `.github/workflows/android-apk.yml` lines 115–140 and 171–196 for the production signer-match logic. XZM-006A status → UNDER_REVIEW; follow-up XZM-006A-impl opens helper scripts + PROJECT_CONNECTIONS.md §11 fingerprint record.

- **XZM-006B — Supabase Backup Plan** audit doc added: `docs/project-control/audits/XZM-006B_SUPABASE_BACKUP_PLAN.md`. Production project identified as `ndgnhvbpmtxrpplgsslz` via 8 cross-matched read-only MCP signals (181 tables all RLS-enabled, 1 view, 468 RPC functions, 255 policies, 7 private Storage buckets, 40 objects ~5.5 MB, 85 auth users, ~200 MB DB, Edge Function set matches `web/` call sites). Three-layer backup plan: (A) daily GitHub Actions `supabase db dump` → GPG-AES256 → Cloudflare R2 (primary) + GitHub Releases (secondary); (B) parallel Storage object snapshot per bucket; (C) Owner's weekly doc snapshot of Auth/SMTP/providers/hooks/Edge Function secret names/Realtime config under `docs/project-control/supabase-config/`. Plan options compared: Free + Layer A/B/C ($0), Pro ($25/mo), Pro + PITR 7d ($125/mo); recommendation at today's scale is Free + A/B/C, with Pro recommended once DB > 500 MB. Retention: 14 daily / 12 weekly / 12 monthly. XZM-006B status → UNDER_REVIEW; follow-up XZM-006B-impl opens the workflow + supabase-config/ folder + PROJECT_CONNECTIONS.md §10.

- **Scope kept constant:** docs-only inside `docs/project-control/`. Read-only MCP SELECT queries against production for sizing only; no `apply_migration`, no `execute_sql` writes, no Storage object bytes read, no Edge Function deploy, no secret rotation, no GitHub Actions secret read, no production change.

- **Status:** Draft PR `docs/xzm-006ab-critical-backup-recovery`, awaiting ChatGPT Independent Review → Owner approval of §7 action items in each audit doc, then follow-up implementation PRs (XZM-006A-impl, XZM-006B-impl).

---

## 2026-11-27 (XZM-006 Deep Verification + 6-Point Correction Pass, post-merge)

- **XZM-006 — Backup & Recovery Deep Verification (Draft PR):** Per ChatGPT Independent Review (PARTIAL — EVIDENCE REQUIRED), the central audit `docs/project-control/audits/XZM-006_BACKUP_RECOVERY.md` is rewritten from a 5-section summary into a full 11-section deep-verification document carrying: 18-asset matrix with 5-tier status (BACKUP AVAILABLE / RESTORE TESTED / UNVERIFIED / MISSING / ACCESS REQUIRED); 7 disaster-recovery procedures in full; Android signing-key reverification acknowledging GitHub Actions secrets are write-only after creation (not directly exportable); Supabase PITR/Auth/Storage coverage gap-analysis; live-vs-repo migration drift; missing edge functions recovery feasibility (`nodi-route-plan`, `osm-fetch-places`); Cloudflare + Netlify rollback; Preview↔Production isolation (VERIFIED read-only); per-system RPO/RTO gap-analysis. Introduces proposed sub-tasks **XZM-006A..I** (letter-suffix namespace, no conflict with XZM-### numeric IDs). Updates TASK_TRACKER, RISK_REGISTER (R-001 clarification on GitHub secret write-only + Risk→Sub-task mapping table), AUDIT_REPORT, AI_HANDOVER.

- **6-Point Correction Pass (same PR, following Owner review):** The deep-verification document is corrected on six factual / scope points:
  1. **Supabase Free-plan PITR claim withdrawn.** Per <https://supabase.com/pricing> and <https://supabase.com/docs/guides/platform/backups>, the Free plan has **neither PITR nor automatic daily backups**. PITR is a paid add-on on Pro/Team/Enterprise only. §2 row 6, §4.2, §6.2 and §6.7 of the audit are rewritten to reflect this. Mitigation path changed from "confirm 7-day PITR window" to "scheduled `pg_dump` + plan-upgrade decision" (XZM-006B re-scoped).
  2. **Missing Edge Functions — recovery feasibility re-verified.** Per <https://supabase.com/docs/guides/troubleshooting/transfer-edge-function-from-one-project-to-another> and <https://supabase.com/docs/guides/functions/quickstart-dashboard#download-edge-functions>, `supabase functions download` (CLI) and the Dashboard Download button can retrieve deployed source. §3.2 / §6.4 upgraded from "impossible to redeploy from GitHub" to **BACKUP AVAILABLE via CLI**. XZM-006E re-scoped from "re-author from scratch" to "retrieve → review → commit".
  3. **Migration drift re-computed version-by-version** (replaces simple `155 − 141 = 14` arithmetic). Live has 154 unique timestamps / 154 names; repo has 138 unique timestamps / 141 names. 124 live timestamps are absent from repo; 108 repo timestamps are absent from live; only the first 30 share version IDs. By name: 29 live-only + 16 repo-only. XZM-006C re-scoped as a per-migration decision pass owned by ChatGPT Backend Team.
  4. **Preview isolation and actual production DB binding split into §5.1 and §5.2.** Preview isolation remains VERIFIED. Production-binding verification is only PARTIALLY VERIFIED — the audit's mechanical check that `VITE_SUPABASE_URL` in Netlify Site Settings points to `ndgnhvbpmtxrpplgsslz` remains ACCESS REQUIRED; added as XZM-006B sub-items along with an explicit "production despite its name" annotation for `xzm-team-erp-dev`.
  5. **Owner-identifiable local path redacted** from §3.3 keystore table, §4.7 GitHub-unavailable scenario, and §10 evidence index, per the XZM-004R-Final redaction policy. The path now lives only in Owner's private records / `PROJECT_CONNECTIONS.md`.
  6. **New sub-task XZM-006I — Isolated Backup Restore Test** added to §7 and §8. Scope: one end-to-end drill (dump → restore to staging → deploy edge functions → preview Netlify bound exclusively to staging → smoke test → tear down), with the hard constraint that no step shares secrets, domains or env vars with production. Depends on XZM-006B + XZM-006E.

- **Status:** Draft PR, docs-only. No application code, database, DNS, production config or secret changed. No restore drill performed. No live Edge Function source downloaded in this pass. Awaiting ChatGPT Independent Second Review → Owner approval for XZM-006A..I as separate PRs.

## 2026-11-27 (XZM-004R-Final, after Second Review)

- **XZM-004R-Final — Second ChatGPT Independent Review Response:** PR #213 Draft-এ 5-point corrections applied —
  (1) Owner email removed from AI_HANDOVER §5; Cloudflare numeric account ID removed; PROJECT_CONNECTIONS §10 rewritten as a redaction policy + kept-identifier justification list.
  (2) Netlify Deploy Preview verified **DISABLED** (`netlify.toml` `ignore = "exit 0"`); Cloudflare Workers Git integration verified **NOT USED** (deploy via `android-apk.yml` only); Supabase preview branches = **none** (`list_branches` returned `[]`); binding isolation verified read-only without reading any secret values (items that required dashboard access marked UNVERIFIED).
  (3) TASK_TRACKER Section 1.2 allowed-status set expanded to match actual records (`UNDER_REVIEW`, `EVIDENCE_NOT_ON_FILE` now explicit); Section 3 schema line synced; XZM-007A/B-1/-2 status strings normalized to `EVIDENCE_NOT_ON_FILE`.
  (4) PR description rewritten to match GitHub-reported counts (4 commits / 20 files before Final commit; 5 / 21 after).
  (5) Merge-to-main impact documented in TEST_REPORT: zero production build/deploy trigger expected (workflow paths miss docs-only PRs; Netlify + Cloudflare deploy flow is inside `android-apk.yml`, which does not fire).
- **Status:** PR #213 remains Draft। No application code / database / production config changed। Awaiting Owner approval.

## 2026-11-27 (Review-Response, evening)

- **XZM-004R — ChatGPT Independent Review Response:** PR #213 Draft-এ 12-point corrections applied (no application code, no DB, no production config change) —
  (1) PR description-এ actual 19 changed files + 3 commits উল্লেখ।
  (2) XZM-006 duplicate record consolidated to one master.
  (3) XZM-001 = **ChatGPT Workspace Setup**; XZM-002 = **Claude Workspace Setup** — properly labelled.
  (4) `AI_HANDOVER.md` duplicate section numbers (5–8 twice) merged; new numbering 1–13 continuous.
  (5) Batch 4 report ported to `docs/project-control/audits/XZM-007AB-4_BATCH4_COURIER_OPS_AUDIT.md` with COMPLETE status (not "preliminary").
  (6) TASK_TRACKER-এর সব records 15-field schema-এ aligned; status ভাষা consistent (PROPOSED / UNDER_REVIEW / REVIEW / CLOSED).
  (7) "Zero Deployment Trigger Risk" dubbed down to "Zero trigger for repo-local CI workflows" and Netlify + Cloudflare Workers preview build-এর isolation acknowledged as a separate category.
  (8) Netlify Deploy Preview SUCCESS from PR #213 noted (ChatGPT verified); Cloudflare Workers preview URL also builds on push — docs-only PR expected safe but build run confirmed.
  (9) PROJECT_CONNECTIONS §10 added: operational identifiers (Supabase project ref, Netlify site ID, Cloudflare account ID, owner email) listed with Owner-review recommendation (not secrets, but public-repo exposure flagged).
  (10) `RISK_REGISTER.md` R-008 status changed from RESOLVED → **IN_PROGRESS — pending merge + both-AI read verification**.
  (11) `TEST_REPORT.md`, `DECISION_LOG.md`, `TASK_TRACKER.md`, `AI_HANDOVER.md`, `CHANGELOG.md` cross-synchronized with XZM-004R Review-Response entries.
  (12) XZM-010..017 all verified as PROPOSED.
- **Status:** PR #213 remains Draft. Awaiting Second ChatGPT Independent Review.

## 2026-11-30 — HK-02 Final

- **HK-02 (final):** হাজিরা খাতা — কর্মীর নামের নিচে "হাবে এসেছেন — সকাল ৯:০২ মিনিটে"; অনলাইন হাজিরা অনুযায়ী উপস্থিত/দেরিতে অটো মার্ক (হাবের শুরুর সময় + অতিরিক্ত মিনিট, বাংলাদেশ সময়); তিনটি বাটন উপস্থিত · দেরিতে · অনুপস্থিত, অনুপস্থিতির ভিতরে পেইড ছুটি, না জানিয়ে অনুপস্থিতি, সাধারণ ছুটি, সাপ্তাহিক ছুটি; কোম্পানিতে ছুটির আবেদনের তারিখ; মন্তব্য ঐচ্ছিক; জোনাল ম্যানেজারের "সময়" ট্যাব (পুরোনো দিনের হিসাব বদলায় না); মাসিক খাতায় প্রতিটি ধরনের মোট সংখ্যা ও রঙিন ক্যালেন্ডার। Steadfast Courier প্রশ্নগুলোও এই রিলিজে। দুটি additive migration।

## 2026-11-29 — HK-02

- **HK-02 (completion):** হাজিরা খাতা — ফেরত দেওয়া (কারণসহ), জোনাল খোলা ও ম্যানেজারের নিজের লাইন চূড়ান্ত পাতা থেকেই, মাসিক ও পুরোনো ট্যাব; HK-01 ড্যাশবোর্ডে হাজিরার "দায়িত্বপ্রাপ্ত" = হাবের সব সক্রিয় কর্মী এবং "ফেরত" গোনা; বাইরের কোম্পানির আবেদনের তারিখ আজকের পরে নয়। একটি additive migration, নতুন table/column বা Leave সিস্টেম নেই।

## 2026-11-29 — HK-01

- **HK-01:** Main Register Menu & Archive — sidebar "মূল খাতা" with the five registers; `/app/registers` archive by year → month → date (read only, existing data); honest day states (final / approved / review / draft — never "complete"); empty or closed books are not shown as live. New read-only functions `hk_register_overview|months|days|day` (migration not yet applied to live). Writing page renamed "খাতা লেখা", paths unchanged. Accounts untouched.

## 2026-11-27

- **XZM-004R:** Central Documentation Recovery & Synchronization — consolidated `docs/project-control-init` + `docs/xzm-005-task-tracker` + durable `claude/*` reports। নতুন ফাইল: `RISK_REGISTER.md`, `audits/XZM-006_BACKUP_RECOVERY.md`, `audits/XZM-007AB-3_BATCH3_ZONAL_DUTY_AUDIT.md`, `audits/XZM-007AB-3_BATCH3_CORRECTION.md`। `TASK_TRACKER.md`-এ XZM-006..017 যোগ। `AI_HANDOVER.md` verified-environment snapshot + risks + in-flight tasks। Owner decision: `docs/project-control/` = single source of truth; `claude/` = scratch। Draft PR, docs-only (web/**, supabase/** CI trigger নয়)।
- **XZM-007A/B-3:** Batch 3 Zonal Management & Employee Duty Audit (read-only at HEAD `2836a07`) — 29-item matrix, 5 gap items, 3 new findings, 3 folder-hygiene findings। Correction report after ChatGPT review।
- **XZM-006:** Backup & Recovery Verification (read-only) — 18-asset matrix, 14-migration drift, 7 recovery scenarios, 8 action items। CRITICAL: Android signing key single-point-of-failure flagged।
- **XZM-005:** `TASK_TRACKER.md` 15-field schema + 14 categories + XZM-001…009 records; `AI_HANDOVER.md` section 4.1 (Shared Task Tracker) added। Separate branch + Draft PR।
- **XZM-004:** `docs/project-control/` ফোল্ডার তৈরি — PROJECT_MASTER, PROJECT_CONNECTIONS, CURRENT_SYSTEM_MAP, COMPANY_RULES, REPORT_FORMATS, REQUIREMENTS, TASK_TRACKER, DECISION_LOG, AUDIT_REPORT, BUG_REGISTER, TEST_REPORT, CHANGELOG, DEPLOYMENT_LOG, AI_HANDOVER — 14 ফাইল seed। Existing `docs/` অপরিবর্তিত।
- **XZM-003 (partial):** GitHub + Supabase connection verified; Netlify / Cloudflare / Figma+Subframe pending।
- **Supabase:** New project `xzm-team-staging` (`mbpjvqeizwjjsvnbjerb`, ap-southeast-1) spotted — ownership confirmation PENDING।

## 2026-11-26

- Sidebar personal-rows rule shipped (PR #178)।

## 2026-11 (earlier)

- Route setup OSM load + draw area (PR #177)।
- HR page cleanup — `/app/hr/applications`, `/app/hr/leave`, `/app/hr` deleted; redirects to `/app/staff/list`, `/app/zonal/requests`, `/app/staff`।
- Staff consolidation → `/app/staff/list`।
- Attendance consolidation → `/app/workforce/hub`; old URLs redirect।
- NODI AI chat UI + edge functions `nodi-ai`, `nodi-route-plan`, `osm-fetch-places` deployed।

## 2026-11-28 — Priority 01, Master Module Control Center (draft)

- Classified the existing 101 React Router routes and registered concrete subroutes, route tabs and dashboard panels. Existing permissions and role menu limits still apply.
- Added Super Admin controls for stage, enablement, rollout scope, platforms, menu and dashboard order, saved role preview, verification evidence and audited rollback.
- Added private Supabase configuration and verified-evidence storage, authorized RPCs, and server-side enforcement for selected Nodi and route planning APIs. Production release is pending broader API mapping and hosted and native acceptance.
- **2026-11-28 follow-up (Claude session on PR #226)** — Shared Hub Selector coordination added in `web/src/lib/releaseAccess.tsx`: release hub detection now follows URL route params → `?hub=` query → `useWorkHub` store → null, with Super Admin role previews still unscoped. New standalone contract test in `web/tests/moduleRelease.test.mjs`. Node test suite 88/88 PASS locally. PR remains DRAFT; no merge, no production deploy.
- **2026-11-28 second Claude pass** — First backend Release-Guard expansion batch landed: `supabase/migrations/20261128070000_module_release_expansion.sql` wraps `fleet_board(uuid)`, `fleet_waiting(uuid)`, `att_sheet_save(uuid, date, jsonb)` and `hub_feed(uuid, timestamptz, integer)` in the same guard pattern as the Codex eight, with coverage in `supabase/tests/99_release_control_expansion.sql`. Guarded count is now 12 `public.*` RPCs + the restrictive `route_day_plans` RLS; ~531 remain for per-family Contract report batches. Chat environment couldn't rerun SQL assertions (no isolated Postgres; staging empty) — CI run on push carries that leg.
- **2026-11-28 third Claude pass** — Second backend expansion batch: `supabase/migrations/20261128070100_module_release_expansion_batch_2.sql` wraps 14 more vetted RPCs across `attendance`, `accounts`, `workforce` and `hr` modules (`att_sheet_submit`, `att_days_save`, `att_month_get`, `att_month_sheet`, `att_month_submit`, `att_reopen_list`, `att_reopen_open`, `att_self_list`, `da_accounts_history`, `da_assign_accountant`, `da_import_save`, `wf_pending_hub_today`, `wf_pending_month`, `hr_staff_join_request`), with coverage in `supabase/tests/99_release_control_expansion_batch_2.sql`. Guarded count is now **26 `public.*` RPCs**. Table-returning, session-id-first and `operation_*` RPCs deferred to their own careful batches.
- **2026-11-28 Final Completion pass on staging** — `xzm-team-staging` now fully seeded (150 modules, 3 DEMO hubs, five DEMO accounts). Ran suites T1–T9 end-to-end as each DEMO account through Supabase MCP — **63 PASS / 0 FAIL / 0 regressions**. Found and fixed one bug: **B-001** (DEMO detection missed real staging hub codes `DEMO-HUB…`) — hotfix migration `supabase/migrations/20261128073000_module_release_demo_hub_fix.sql` applied to staging and committed to repo for the main-merge path to production.
- **2026-11-28 batch 3 (table-returning RPCs)** — `supabase/migrations/20261128074000_module_release_expansion_batch_3.sql` wraps seven table-returning RPCs: `att_days_list` → `attendance`, `hub_login_list` → `hub.logins`, `da_hub_employees`, `da_hub_access`, `da_lookup_employee`, `da_lookup_merchant`, `da_match_payment` → `accounts`. Uses `returns table (…) … return query select * from private.X(…)` pattern. Applied to staging and verified. Coverage in `supabase/tests/99_release_control_expansion_batch_3.sql`. **Guarded count is now 33 `public.*` RPCs** + restrictive RLS on `public.route_day_plans`.
- **2026-11-28 Dependency + Mandatory Registration + Platform + Rollback verified on staging** — second-pass suites T10/T11/T12 ran 22/22 PASS. Parent disable cascades four levels down (zonal → .hub-ops → .hub → .hub → .d); unknown modules fail-closed at snapshot / `module_release_require` / `module_release_save`; new non-legacy modules refuse publish without verified evidence; web-only / android-only / both-platforms platform gates verified; rollback chain preserves audit with `rollback_of` pointer; `fleet` history reached 18 entries. New CI-level test `web/tests/moduleReleaseRegistry.test.mjs` wired into `npm run test:release` and `website.yml` — a future wrapper that forgets to seed its module can never reach main. Coverage audit in `docs/project-control/audits/PRIORITY_01_COVERAGE_AUDIT.md`. **Full-session grand total on staging: 85 PASS / 0 FAIL / 0 regressions.** PR #226 still Draft; production not touched.
- **2026-11-28 CI gap closed + batch 3 disable/restore + staging frontend verified** — `Tests` workflow on `f2dce37` caught a real test bug: `99_release_control_expansion_batch_3.sql` ran the `da_hub_access` reachability check as the fixture `hub_manager` user, but `private.da_hub_access` requires the inner `da.settings.configure` permission that the fixture role doesn't hold. The guard wrapper passed; the error came from the pre-existing permission layer. Fix: batch 3 test rewritten so reachability checks run as Super Admin (bypasses inner permission checks), isolating the Release-Guard outcome. T9.7-T9.14 completed on staging (8/8 PASS). `https://staging.xzmteam.com/` confirmed serving the live XZM TEAM app (title `XZM TEAM`, Brand Green `#16A34A`). `Website` workflow on `89f9960` passed end-to-end (Vite build, type-check, 5 node suites, Playwright smoke). PR #226 still Draft; production not touched.
- **2026-11-28 UI rename — Module Control Center → System Control Center.** Owner-directed rename of the user-facing label only. `web/src/pages/Dashboard.tsx` dashboard shortcut and `web/src/pages/users/ModuleControl.tsx` AppShell title now read "সিস্টেম নিয়ন্ত্রণ কেন্দ্র" / "System Control Center". URL (`/app/module-control`), React component (`ModuleControl`), module id (`core`), DB (`private.release_*`), and RPC names (`public.module_release_*`) stay as-is so ChatGPT Backend Team's audit surface and Codex's test suite remain stable. **GitHub CI on commit `d7f2808` is fully green for the first time on PR #226** (both `Tests` and `Website` workflows SUCCESS). Local regression 93/93 PASS. Staging DEMO environment at clean baseline (5 accounts, 3 DEMO hubs, 150 modules, 9 configs all published, 38 audit entries) ready for ChatGPT independent audit.
- **2026-11-28 System Control Center UI/UX finalisation + Backend Contract Report.** `web/src/pages/users/ModuleControl.tsx` grows bilingual stage labels (Bangla + English), a one-line help text under the Status drop-down (`stageHelp[]`), a proper `<fieldset legend="Platforms · প্ল্যাটফর্ম">` wrapper, a yellow warning banner shown whenever the admin has selected only one platform (pointing to the Contract Report file by path), and a red "জরুরি বন্ধ · Emergency Disable" danger button with a Bangla confirmation dialog that flips a module to `stage=disabled, enabled=false` in one click. `web/src/accounts.css` gains `.da-warn`, `.hint`, and `.btn.danger` styles. Backend-side issue "`module_release_require` refuses both platforms when restricted to one" opened as **B-002** with Backend Team ownership; full A/B/C/D options are enumerated in `docs/project-control/audits/PRIORITY_01_PLATFORM_COUPLING_CONTRACT.md`. **DEMO acceptance runbook** shipped as `docs/project-control/audits/PRIORITY_01_DEMO_ACCEPTANCE_RUNBOOK.md` — tied to the five DEMO account UUIDs and hub codes, ready for a human tester to run the browser + Android steps this session can't. No backend write in this pass; local regression 93/93 PASS; PR #226 stays Draft.

## Priority 01 — ChatGPT Work backend continuation — 2026-11-28 (Asia/Dhaka)

Staging: added private Accounts session-to-hub lookup, guarded bank confirmation and custom cell editing, and registered Operations Data Collection and its employee inbox with six server-side release checks.
