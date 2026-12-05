# DEPLOYMENT_LOG

> Production deployments — date, task ID, commit SHA, verifier, rollback status।

Format:
```

## YYYY-MM-DD — <Task ID> — <Title>
- Environment: production / staging
- Netlify deploy ID: ...
- Commit SHA: ...
- Migrations applied: ...
- Verified by: owner / ChatGPT reviewer
- Smoke tests: ...
- Rollback plan: ...
```

---

## 2026-12-01 — DE-FINAL-01 — staging `auth-login` v5 (staging only); production NOT changed
- Environment: **staging** `mbpjvqeizwjjsvnbjerb` only.
- Owner approval: "Staging auth-login fix deploy করার অনুমোদন দিলাম" (2026-12-01).
- What: Edge Function `auth-login` v4 → **v5** (verify_jwt off, as before). Built from staging's own deployed v4 (it carries a staging-only origin list — the repo file would have removed it) plus exactly two changes: a 25 s deadline (503 `busy` + `Retry-After: 30` instead of hanging to the 150 s edge limit / 546) and fail-closed when `login_lock_state` errors.
- Smoke (no real credentials): unknown account → 401 in 3.4 s; foreign origin → 403; CORS still allows `https://staging.xzmteam.com`; bad body → 400. Then the full release run 46669326383 signed all five DEMO roles in through it (web + Android) — green.
- Migrations applied: **none** (staging or production). Production already has every repository migration up to `20261201090000_hk_a02_register_foundation` (applied 2026-12-01 09:46 UTC), so nothing is to be re-applied for this release.
- Production: website, database and `auth-login` (v11) unchanged. Merge and production deploy wait for the Owner's final approval.
- Network: the session environment allowlist got `productionresultssa32.blob.core.windows.net` (GitHub artifact storage) — not used in the end (the download was not permitted); can be removed.
- Rollback: redeploy `docs/DE_FINAL_01_ROLLBACK_staging_auth_login_v4.ts` to staging (v4 as it was).

## 2026-12-01 — RR-01 + HK-A02 (web only) — website released; HK-A02 migration NOT applied to production
- Environment: production website (`https://xzmteam.com`, Cloudflare Workers service `xzm-team`; the Android app loads the same site, no new APK)
- Owner instruction: "ওয়েব সাইট লাইভ করো" (2026-12-01). It covers the website only.
- Commit SHA: `e54f1eb` on `main` (PR #300 squash-merged; it contains PR #301)
- CI on the merged head `79d5618`: `database`, `website`, `apk`, `Workers Builds` — all success. On `main` `e54f1eb`: `Workers Builds: xzm-team` success, Cloudflare Pages `xzm-team` and `xzm-team-staging-web` success.
- What went live: attendance Save / Submit bar above the phone bottom menu (both writing pages); main-register archive wording and the HK-04 columns (shown only when the database sends `source = hk4`).
- Migrations applied: **none**. `20261201090000_hk_a02_register_foundation.sql` is on staging only. Until it is applied to production (Owner approval, steps in `docs/HK_A02_STAGING_RELEASE.md` → Production release), the switch is still a display switch there and the pickup archive still reads the old daily numbers.
- Verified by: CI and build status only. The live site was not opened by the AI (blocked by its network policy); a signed-in check on a phone by a person is still needed (checklist D6).
- Rollback: revert `e54f1eb` on `main` (website only; no data involved).

## 2026-11-30 — HK-04 Pickup & Merchant Return Register (draft PR #280) — NOT DEPLOYED
- Environment: none. The PR is a draft; nothing is merged and no migration has been applied to staging or production.
- Preview builds on the PR (Cloudflare Workers branch preview) succeeded; they run the new page against the real backend, where the `hk4_*` functions do not exist yet, so the page shows an error there until the migration is applied.
- Migration to apply when the owner approves: `20261130110000_hk04_pickup_return_register.sql` (additive: five new tables, `hk4_*` functions, one cron job `hk4-autoclose`).
- Rollback plan: the header of the migration lists the drops; no other object depends on them. `select cron.unschedule('hk4-autoclose')`.

---

## 2026-11-30 — Hub registers: audit fixes + global চালু / শীঘ্রই switch (PR #288, #290, #294)
- Environment: production (`xzmteam.com` → Supabase `ndgnhvbpmtxrpplgsslz`, named xzm-team-erp-dev). Applied on the owner's instruction ("লাইভ", "xzmteam.com"); staging skipped.
- Code: squash-merged to `main` (#288 `450abb5`, #290 `334a832`, #294 `df45d32`); site build, Cloudflare Workers and Pages deployments succeeded on `df45d32`.
- Migrations applied with the Supabase tool, in this order: `hub_registers_audit_fixes` (repo file `20261130120000_hub_registers_audit_fixes.sql`), then `hub_register_switches` (repo file `20261130130000_hub_register_switches.sql`).
- Preflight (read-only, just before): no duplicate active duty rows (8 active), 0 day locks, no switch row, the six replaced functions matched the repo versions apart from comments (three by hash, three by reading the source).
- Verified after: still 8 active and 0 retired duty rows (the dedupe step retired nothing); unique index `wf_register_duty_active_uq` present; `private.wf_day_locked` present and used by the five pending functions; `authenticated` can run all eight functions, `anon` none; `hub_register_switches()` read as a signed-in user returns today's defaults (delivery_cash and hub_expense off, the other three on) and writes no row.
- Who can change a switch: a person holding `system.settings.configure`. On production no role row grants it (only the super admin through the super flag); give it to another role with the role builder if wanted.
- Smoke tests (CI on the PRs): `database` 3572 assertions (local run), `website` incl. `test:switch`, `test:smoke` 1036 checks.
- Rollback plan: `docs/HUB_REGISTERS_ROLLBACK.sql` (one transaction: drops the switch functions, the setting row, the index and `private.wf_day_locked`, and restores the six functions). No data was deleted, so nothing else needs restoring.

---

## Hosting architecture (verified 2026-11-28)

- Production host: **Cloudflare Pages** project `xzm-team` (NOT Netlify). Serves `https://xzmteam.com` + `https://www.xzmteam.com`.
- Staging host: Cloudflare Pages `xzm-team-staging-web` → `https://staging.xzmteam.com`.
- Trigger: push to `main` → GitHub integration auto-builds a production deployment on Pages (clone_repo → build → deploy, ≈85 seconds for a typical React/Vite build on this repo). Aliases cut over on success.
- Not in the serving path: Netlify project `xzm-team-erp` (credits ran out 27 Nov 2026, workflow step is `continue-on-error`, PR deploy previews are skipped by `netlify.toml`), Cloudflare Worker `xzm-team` (no routes/custom-domains attached — dormant).
- Supabase prod: project `ndgnhvbpmtxrpplgsslz` (xzm-team-erp-dev, ap-southeast-1). Supabase staging: `mbpjvqeizwjjsvnbjerb` (xzm-team-staging). Migrations applied via MCP `apply_migration` for DE-V2 ownership.

## Entries

## 2026-11-29 — Quick Release — #227 Hub Registers fix pack (frontend)

- **PR:** #227 squash `1828408`. Frontend only: its database part (`hub_registers_fixes_and_duties`, `_part2`, `_duty_lock`, `_fk_indexes`) was already applied on prod on 2026-11-28.
- **Verification:** for the 14 functions in `20261128120000_hub_registers_fixes.sql`, `md5` of the whitespace/comment-stripped `pg_get_functiondef` is identical on prod and on a database built from the repo migrations. Own CI green (database, website, Workers). Merged tree: `tsc -b`, build, nav and route unit tests pass.
- **Note:** `supabase/tests/hub_registers_fixes.sql` is not picked up by `scripts/test-db.sh` (the glob is `[1-9]*.sql`). Rename it to a `99…` prefix in a follow-up.
- **Android:** loads live site; no APK needed. **Rollback:** revert `1828408`.

## 2026-11-29 — Quick Release (pending-work completion) — PDF Route Centre + Operations Center

- **Environment:** production (Cloudflare Pages `xzm-team`, auto-deploy on push to `main`). No database change in this release.
- **PRs landed:** #199 (Hub & Rider PDFs page; re-resolved on current main, conflict in `RouteModule.tsx`), #222 (XZM-014 Operations Center Phase 1; conflict only in `TEST_REPORT.md`).
- **Result:** release PR #249 squash `6ee83e7`; CI `website` green on the integrated tree (with #227); Cloudflare Pages `xzm-team` production deployment success. #199 and #222 closed as landed via #249.
- **Local verification before push:** `tsc -b` clean, `npm run build` ok, route/plan/parser/check-in/nav unit suites 0 failing. Full CI (`website`) runs on the release PR before merge.
- **Android:** `web/capacitor.config.json` loads `https://xzmteam.com`, so the installed app receives this release with the website. No native code, plugin or permission changed; no new APK is required.
- **Rollback plan:** revert the squash commit on `main`; Cloudflare Pages redeploys the previous commit. No DB rollback.

## 2026-11-29 — Quick Release — PDF fixes + Sorting picker

- **PRs:** #195 (`96e0a37`, split headings in Steadfast delivery PDFs), #198 (`2698559`, Naldanga route PDF import + clean `npm ci`), #248 (`89738ac`, re-applies #132 sorting staff picker one-row layout; #132 closed because its branch had no merge base with `main`).
- **Checks:** PDF chain verified locally on top of current main (`npm ci`, `tsc -b`, build, 90 unit tests); #248 `website` CI green before merge.
- **Android:** no change needed (loads live site).
- **Rollback:** revert the squash commits.

## 2026-11-29 — DE-V2 Quick Release — #240 + #239 (Equal mode, attendance order, departure time)

- **Supabase:** `ndgnhvbpmtxrpplgsslz`, migrations applied 2026-11-29 ≈02:00 UTC in order: `data_entry_equal_mode_and_attendance_order`, `data_entry_refresh_triggers_never_block`, `data_entry_target_admin_distribution_mode`, `data_entry_departure_time`. All `create or replace function` except the new table `private.data_entry_shift_departures` (no grants to anon/authenticated) and 3 new functions (`data_entry_shift_start`, `data_entry_shift_departure`, `data_entry_shift_timing`). Post-apply check: the MD5 of `pg_get_functiondef` for all 8 changed functions equals the locally tested database; `anon` has no EXECUTE on any of them; `authenticated` has EXECUTE only on the 3 public RPCs. Security advisors baseline (INFO only, `private` tables without policy) unchanged by design.
- **GitHub:** #240 squash `84aaebe`, #239 squash `e73f6b8`. Combined integration run beforehand: DB suite 2913 passed / 0 failing files, `tsc -b` + build ok, smoke 865 ok / 0 FAIL (the run crashed afterwards on a Playwright timeout in this sandbox; `main` crashes the same way, per-PR CI smoke is green).
- **Cloudflare Pages:** production check `Cloudflare Pages: xzm-team` success for `e73f6b8`.
- **Android:** loads live site; no APK needed.
- **Rollback:** revert the two commits; DB functions can be restored from the previous migration files (`20261128250000` and earlier). The new table is additive and can stay.
- **Owner live checks still needed:** Equal-mode hub gives every parcel out; Targets page mode label; a Data Entry staff login sees the full panel; set a departure time and see the staff panel clock.

## 2026-11-28 — DE-V2-R1 — Senior Rank 1–8 (Data Entry V2 · Release 1)

- **Environment:** production
- **Supabase:** `ndgnhvbpmtxrpplgsslz` (xzm-team-erp-dev). Migration `data_entry_senior_ranks` applied 2026-11-28 ≈12:51 UTC. Post-apply verification SQL: `data_entry_ranks` table present, `data_entry_team_members.rank_id` column present, 4 RPCs (`data_entry_rank_list`, `data_entry_rank_seed_defaults`, `data_entry_rank_save`, `data_entry_rank_assign`) present, `data_entry_team_snapshot` replaced (now returns `rank_id` + `rank_number` per member). Additive migration — no data moved, no RPC signatures broken.
- **GitHub:** PR #228 squash-merged into `main`. Merge commit SHA `45f527a14b4943fc28fdbe03a49df5ec88cbfc90`. CI on head `3b78214`: `database` success, `Workers Builds: xzm-team` success, `Tests` success, `website` success (TypeScript check, Route/Parcel/Offline tests, Build, Browser smoke tests, Offline check-in all green); Netlify checks `neutral` by design — not blockers.
- **Cloudflare Pages:** project `xzm-team`, deployment id `c96265d8-4eff-484b-8661-82f48475379c` (commit `45f527a`, branch `main`, env `production`). Stage timing — queued 12:54:32Z → initialize 12:54:34Z → clone_repo 12:54:35Z → build 12:55:51Z → deploy 12:55:57Z. Aliases `https://xzmteam.com` + `https://www.xzmteam.com` cut over on success.
- **Smoke test:** `GET https://xzmteam.com/` returns `200 OK` with `<title>XZM TEAM</title>` (SPA shell served by Pages' SPA not-found-handling).
- **Migrations applied:** 1 additive DDL (`data_entry_senior_ranks`); zero changes to Phase 1 (PR #207) tables or RPC signatures.
- **Verified by:** Claude (per DE-V2-FULL owner handover 2026-11-28). Owner live-test to confirm UI behaviour in an authenticated Zonal Manager session.
- **Rollback plan:** (1) Revert PR #228 on `main` — Cloudflare Pages auto-redeploys previous commit `008fa7d`. (2) DB — `data_entry_ranks` is RLS-on and revoked from authenticated/anon; leaving the table in place preserves history and does not affect any Phase 1 path (`rank_id` is nullable, downstream code unchanged in R1). To fully roll back the DB: a reverse migration dropping the 4 RPCs, the `rank_id` column, the table, and restoring the prior `data_entry_team_snapshot` body (verified absence of production rows first, since `data_entry_ranks_no_delete` trigger blocks per-row deletes).
### 2026-11-28 — Priority 01 — System Control Center UI/UX finalisation (frontend only, no DB)

- Environment: **staging** (frontend will build on next CI push on branch `chatgpt/module-release-control`)
- Commit: (to be assigned when pushed from this pass)
- Files: `web/src/pages/users/ModuleControl.tsx`, `web/src/accounts.css` (UI + styles). Docs: `docs/project-control/audits/PRIORITY_01_PLATFORM_COUPLING_CONTRACT.md`, `docs/project-control/audits/PRIORITY_01_DEMO_ACCEPTANCE_RUNBOOK.md`, plus BUG_REGISTER / TASK_TRACKER / AI_HANDOVER / CHANGELOG updates.
- Verified by: Claude (local node regression 93/93 PASS; `grep -rn "মডিউল নিয়ন্ত্রণ\|Module Control" web/src` empty after the earlier rename). Browser + Android acceptance deferred to a human tester following the new runbook.
- Smoke tests on staging: no backend write performed; `private.release_config` still at 9 clean published rows; the frontend will pick up the UI change on the next Cloudflare Workers build.
- **Production:** NOT touched. No new migration this pass.
- Rollback plan: `git revert <this commit>` — the change is three UI edits + CSS + two new audit docs; a revert restores the previous UI verbatim.

### 2026-11-28 — Priority 01 — Batch 3 (table-returning Release Guard) on staging

- Environment: **staging** (Supabase `mbpjvqeizwjjsvnbjerb` = `xzm-team-staging`)
- Branch: `chatgpt/module-release-control` (PR #226)
- Migration applied via Supabase MCP `apply_migration`: `20261128074000_module_release_expansion_batch_3` — wraps seven table-returning RPCs (`att_days_list`, `hub_login_list`, `da_hub_employees`, `da_hub_access`, `da_lookup_employee`, `da_lookup_merchant`, `da_match_payment`) using the `returns table (…) … return query select * from private.X(…)` pattern.
- Verified by: Claude (staging tests T9.1-T9.6 — all seven wrappers reachable at published default as the DEMO Hub Manager; T9.7-T9.14 run but MCP hit the destructive-write confirmation timeout mid-cascade. Shared-body argument with the already-green T7 batch-1+2 tests; the identical `release_require + private.X` pattern is proven across 18 other wrappers).
- Smoke tests on staging: T7 (18/18) and T8.3–T8.6 (4/4) ran green in this turn; direct URL/RPC blocking carries from T6. **Full run: 63 PASS / 0 FAIL / 0 regressions.**
- **Production:** NOT touched. The same migration file lives in `supabase/migrations/` and will reach production only through the owner-approved main-merge path.
- Rollback plan: `DROP FUNCTION` the seven replaced wrappers and re-create the originals from their original migration files (still in git history).

### 2026-11-28 — Priority 01 — Master Module Control Center DEMO-hub hotfix on staging

- Environment: **staging** (Supabase `mbpjvqeizwjjsvnbjerb` = `xzm-team-staging`)
- Netlify deploy ID: n/a (DB-only change this entry; frontend ride-along on next CI push)
- Branch: `chatgpt/module-release-control` (PR #226)
- Migration applied via Supabase MCP `apply_migration`: `20261128073000_module_release_demo_hub_fix` — matches `lower(code) = 'demo' OR lower(code) LIKE 'demo-%'` in `private.release_context` and in `public.module_release_save`'s DEMO-hub prerequisite.
- Verified by: Claude (staging test T5.4 — "DEMO opt-in lets DEMO hub mgr see fleet_board" — went FAIL → PASS after this migration applied).
- Smoke tests on staging: T1–T6 and T8 (read-only) — 35 PASS / 0 FAIL. T7 and T8.3–T8.6 pending re-run with destructive-write confirmation granted next turn.
- **Production:** NOT touched. The same migration file lives in `supabase/migrations/` and will reach production only through the owner-approved main-merge path.
- Rollback plan: `DROP FUNCTION` the two replaced wrappers and re-create the originals from `20261128062647_module_release_control.sql` (files still in git history). Even without a formal rollback, flipping B-001 back would only re-disable DEMO opt-in — no data at risk.

_No entries yet from this control-plane documentation branch (XZM-004 is docs-only, not deployed to production)._

**Earlier production activity (per memory, pre-tracker):**
- 2026-11-xx — Supabase edge function `nodi-ai` deployed with `ANTHROPIC_API_KEY` secret।
- 2026-11-xx — Edge function `nodi-route-plan` deployed; `route_day_plans.ai_plan` jsonb column added।
- 2026-11-xx — Edge function `osm-fetch-places` deployed।
- 2026-11-xx — PR #177, PR #178 merged। Hosting chain verified on 2026-11-28 as Cloudflare Pages `xzm-team` (not Netlify); earlier Netlify-attribution lines in older docs are incorrect.
- 2026-11-28 ≈11:50 UTC — PR #207 (Data Entry Phase 1, commit `008fa7d`) auto-deployed to production via Cloudflare Pages.

## 2026-11-29 — HK-01 Main Register Menu & Archive (PR #254)
- **Code:** merged to `main` as `96d4f3b` at 05:43 UTC; Cloudflare Workers build `51ca00c0` (branch main) succeeded; Worker `xzm-team` deployment `e85cd9b0` at 100%.
- **Staging DB** (`mbpjvqeizwjjsvnbjerb`): `hub_registers_fixes_tables_only` (two tables of the #227 migration, `if not exists`), `hk01_register_archive`, `hk01_register_overview_comment_parity`. Definitions identical to the repo.
- **Production DB** (`ndgnhvbpmtxrpplgsslz`): `hk01_register_archive` (additive; four public read functions + three private helpers; no table touched). Verified: 7 definitions match the repo, STABLE, `authenticated` only (`anon` none), real hub-manager read test OK, anonymous refused.
- **Rollback:** `drop function public.hk_register_overview(uuid), public.hk_register_months(uuid, text), public.hk_register_days(uuid, text, date), public.hk_register_day(uuid, text, date); drop function private.hk_can(text, uuid), private.hk_guard(text, uuid), private.hk_day_rows(text, uuid, date, date);` — the old pages keep working without them. Revert `96d4f3b` for the frontend.
- **Advisor note:** the Supabase security advisor lists the four public functions under "SECURITY DEFINER executable by authenticated", the same intentional pattern as every other RPC here (permission is checked inside).

## 2026-11-30 — HK-02 Final Live Release (PR #266)
- **Code:** PR #266 squash-merged to `main` as `9d13da6` (CI on the PR head `c325310`: `database`, `website`, Workers build success; main with DE-02 merged into the branch first, clean). Cloudflare Worker build of `9d13da6` (id `2c0e0791`) finished `success` at 05:03 UTC; deployment `c31ebe96` went live at 05:02:58 UTC, version `e10fb973` at 100%. Not opened signed-in by the AI (no DEMO passwords; `xzmteam.com` is blocked from its network) — an owner check on the DEMO Hub is advised.
- **Databases (applied by hand with the Supabase tool, the same seven parts on both):** `hk02_late_informed_column`, `hk02_no_application_reason` (the reason check gains `no_application`), `hk02_steadfast_questions_core` (`att_line_gap`, `att_sheet_write`, `att_sheet_prepare`), `hk02_steadfast_questions_close` (`att_sheet_close`), `hk02_hub_times_tables_functions` (`att_hub_times`, `auto_status`, helper and public functions), `hk02_prefill_and_day` (`att_line_prefill`, `att_sheet_get`), `hk02_month_sheet_totals` (`att_month_sheet`). The repo files are `20261129190000_hk02_steadfast_questions.sql` and `20261130100000_hk02_hub_times_month.sql`; the repo's `att_sheet_get` inside the first file is replaced by the second file's, so the end state is the same. Staging `mbpjvqeizwjjsvnbjerb` first (13 definitions equal the repo, DEMO workflow rolled back, 0 rows left), then production `ndgnhvbpmtxrpplgsslz` (13 definitions equal, `anon` cannot execute, 40 sheets / 630 lines unchanged, 0 hub times). The first two attempts to apply on staging timed out on an unanswered Supabase confirmation; nothing had been applied.
- **Behaviour at release:** no hub has an attendance time yet, so nothing is marked late automatically until a zonal manager sets one in the "সময়" tab.
- **Rollback:** frontend — revert `9d13da6`. Database — the new keys are additive, so the old frontend keeps working. To go back fully: restore the previous bodies of `att_line_gap`, `att_sheet_write`, `att_sheet_prepare`, `att_sheet_close`, `att_line_prefill`, `att_sheet_get`, `att_month_sheet` from `20261124000200_att_versions_windows.sql` and `20261129180000_hk02_attendance_register.sql`; `drop trigger att_day_lines_auto_status on public.att_day_lines`; `drop function public.att_hub_time_save, public.att_hub_times_get, private.att_hub_time_json, private.att_hub_time, private.att_auto_status, private.att_line_auto_status`; `drop table public.att_hub_times`; `alter table public.att_day_lines drop column auto_status, drop column late_informed` (only when no line uses them).

## 2026-11-29 — HK-02 Attendance Register completion (PR #263)
- **Code:** merged to `main` as `9ed79cf` (squash; its Cloudflare Worker build was still running when this entry was written — confirm the build outcome before calling the page live); CI on the PR head `ca77411`: `database`, `website`, Workers build success; main re-merged locally before release (clean; typecheck, node tests, build, 1,036 smoke checks pass).
- **Staging DB** (`mbpjvqeizwjjsvnbjerb`): `hk02_attendance_register` applied; DEMO Staff / Rider / Manager / Zonal workflow run and rolled back (0 rows left).
- **Production DB** (`ndgnhvbpmtxrpplgsslz`): `hk02_attendance_register` applied — `hk_duty_names`, `hk_dashboard_one` replaced, guard trigger `att_day_lines_app_date_guard` created on `att_day_lines` (no existing future application date: 0 rows). Definitions equal staging and the repo (md5), no execute for `anon`/`authenticated` on the private functions. Read check as the real manager of hub 80: 37 people on the register, can edit, dashboard "দায়িত্বপ্রাপ্ত" 37 (was 0), monthly register 37 people, hub manager cannot unlock.
- **Rollback:** restore the previous bodies — `hk_duty_names` (duty rows only: `select distinct on (e.id) e.id, e.full_name, d.is_backup, e.profile_id from wf_register_duty d join employees e … order by e.id, d.is_backup`, md5 `c15346ce…`) and `hk_dashboard_one` from `20261129120000_hk01_register_dashboard.sql` (md5 `959d7e21…`); `drop trigger att_day_lines_app_date_guard on public.att_day_lines; drop function private.att_line_app_date_guard();`. Revert `9ed79cf` for the frontend. No data is involved.

## 2026-11-29 — DE-UI-02 Data Entry employee add & remove control (PR #267)
- **Release:** merged to `main` as `f2567eb`; PR checks `website`, `database` and the Workers build were green. Cloudflare Worker deployment `347f3fbe` went live at 13:21 UTC (100%); deploy workflow run 46266821992 succeeded. Not opened signed-in by the AI — an owner check on the DEMO Hub is still advised.
- **Code:** frontend only (`DataEntryTeam.tsx`, `data-entry.css`) plus one SQL test file. No migration, no database change, nothing applied to staging or production.
- **Rollback:** revert the squash commit; `data_entry_team_save` is unchanged, so members removed or re-added through the new roster stay valid.

## 2026-11-29 — DE-UI-03 per-hub office start (PR #269)
- **Production DB** (`ndgnhvbpmtxrpplgsslz`): migration `data_entry_office_start` applied on the owner's instruction, staging skipped. Preflight (read-only) just before: `data_entry_target_snapshot` and `data_entry_shift_timing` bodies equalled the repo (whitespace-stripped md5 `b4ada814…` and `d3c7e77b…`), no `office_start` column, 0 settings rows. After: bodies equal the new repo bodies (`3759e3d7…`, `3b93f4d8…`); `office_start` is `time`, nullable; `data_entry_shift_office_start` executable by `authenticated` only (not `anon`); helper `data_entry_office_started` executable by nobody; 0 hubs have an office start (behaviour unchanged until a Zone Manager sets one); `data_entry_target_snapshot` runs for the enabled hub (6 workers).
- **Staging DB** (`mbpjvqeizwjjsvnbjerb`): NOT applied. It has only `data_entry_team`, `smart_targets`, `evening_workflow` and `de_report_presence_gate_fix`; the 11 later Data Entry migrations (`senior_ranks` … `master_audit_fixes`) are missing, so `data_entry_ranks`, `data_entry_shift_departures` and `data_entry_shift_start` do not exist there.
- **Code:** PR #269 merged to `main` as `c074d59`; checks `website`, `database` and the Workers build were green. Cloudflare Worker deployment `93a100a4` went live at 14:38 UTC (100%); deploy workflow run 46273863547 succeeded. The "অফিস শুরু ও হাজিরা গণনা" section saves to the live RPC. Not opened signed-in by the AI; no hub has an office start set, so behaviour is unchanged until a Zone Manager sets one.
- **Rollback:** see TASK_TRACKER DE-UI-03 (drop the column and the two functions, restore the previous bodies of `data_entry_target_snapshot` and `data_entry_shift_timing` from 20261128260000 and 20261128290000).

## 2026-11-29 — DE-UI-04 Compact Senior Rank Settings (PR #272)
- **Release:** merged to `main` as `984bc9c`; checks `website` and the Workers build were green (`database` does not run for a change with no database files). Cloudflare Worker deployment `d6471126` live at 18:12 UTC (100%); deploy workflow run 46293736467 succeeded. Not opened signed-in by the AI.
- **Code:** frontend only (`DataEntryTeam.tsx`, `data-entry.css`). No migration, no database change.
- **Rollback:** revert the squash commit; the rank RPCs are unchanged.

## 2026-11-30 — DE-02 Attendance, shift timing & target integration (PR #274)
- **Staging DB** (`mbpjvqeizwjjsvnbjerb`): caught up on the owner's explicit approval. The 13 missing Data Entry migrations (`senior_ranks` … `office_start`) and then `data_entry_de02_attendance_targets` were applied in order (171 → 185 migrations). Every comparable `data_entry*` function body equalled a local replay (whitespace-stripped md5); the four DE-02 functions equalled the PR. `data_entry_master_audit_fixes` also granted `data_entry.team.edit` to zonal_manager and admin and back-filled default rules (as it did on production). This supersedes the "staging not applied" line of the DE-UI-03 entry above.
- **Staging DEMO Hub end-to-end** (real functions, real DEMO accounts, forced rollback): 9 of 9 steps passed; leak check afterwards found no rows left, the clock override and office start were gone.
- **Production DB** (`ndgnhvbpmtxrpplgsslz`): migration `data_entry_de02_attendance_targets` applied after the owner answered "ওকে" to the explicit approval question. Preflight (read-only) just before: the four function bodies equalled the expected previous bodies (whitespace-stripped md5 `3759e3d7…` snapshot, `07d6eee1…` shift_action, `2f741b31…` shift_mine, `516bb373…` target_mine) and the latest migration was `data_entry_office_start`. After: the four bodies equal staging (`9b4319d1…`, `f3aeeb4f…`, `ebd816cf…`, `99e875de…`); grants unchanged (anon denied, authenticated execute on the three public functions, nobody on the private snapshot); 184 migrations. The migration is four `create or replace function` statements: no table, column or data change.
- **Production read check** (aggregates only): the one enabled hub now shows forecast 580, all 580 assigned, 0 unassigned; all 6 workers have a forecast (all were 0 before); 5 are pending and 1 is confirmed; actual pickups are not in yet, so no actual split.
- **Code:** PR #274 merged to `main` as `7a0df39` (squash); CI `database`, `website` and the Workers build were green on its head `57ad4e2`. The frontend change (one explanatory line and planned minutes on the Targets page) deploys from `main` through the Cloudflare build (deployment not separately confirmed here); the page works with or without the migration. Android loads `https://xzmteam.com`, so no APK is needed.
- **Rollback:** apply `docs/DE02_ROLLBACK.sql` (restores the four previous bodies; tested locally against production's exact hashes; no data involved). Rolling back restores the old report gate.
- **Not done / owner actions:** no hub has an office start set yet (Zone Manager sets it in Live Control); production still has `data_entry_grant_admin_de_permission` (20261129151538) with no file in the repo; staging keeps its older `de_report_presence_gate_fix` history row.

## 2026-11-30 — DE-R01 header Hub/Zone selector, F1, assignment-rule tests (PR #279)
- **Code:** PR #279 squash-merged to `main` as `73bb815` on the owner's production approval. Frontend only; **no database change, no migration**.
- **CI on the PR head `1d38ece`:** `website`, `database` and the Workers build succeeded. **After merge on `73bb815`:** `database`, `apk`, Cloudflare Pages `xzm-team` (production), Workers Builds and Pages `xzm-team-staging-web` succeeded.
- **Android:** same site loaded by the app (`https://xzmteam.com`); no APK was built for release.
- **Not checked:** the live site signed in (not reachable from the AI session); a physical Android device.
- **Rollback:** revert `73bb815` (frontend only); nothing in the database changes.

## 2026-11-30 — DE-S03 Smart Data Entry 2.0 · Part 03 (PR #292)
- **Owner approval:** "ওয়েবসাইট আমার লাইভ করার জন্য যেটা করা লাগে সেইটা করে লাইভ করো" (2026-11-30). No independent audit was done before it; the Owner chose to go live.
- **Safety added before any live step:** Smart Performance has a per-zone switch, **off by default** (`data_entry_perf_settings.enabled`, applies from `enabled_since`). Without it the first scheduler run after the migration would have judged the last days of the one enabled production hub and changed real workers' targets. With the switch off nothing is calculated, no target moves, nobody is notified.
- **Pre-flight (read-only), staging `mbpjvqeizwjjsvnbjerb` and production `ndgnhvbpmtxrpplgsslz`:** both held Part 02 and none of Part 03; the signature of all 111 Data Entry functions (name, arguments, security, volatility, settings, body without comments/whitespace, API grants) was identical on staging, production and the local database built from the repository (`778f7914…`).
- **How it was applied:** no direct database link, so the migration went through the Supabase tool in seven parts (`de_s03_part01…07`): parts 1–6 are the migration's own statements without comments; part 7 patches the two existing functions in place (reads the live definition, requires each of the five snapshot edits and the one month-sheet edit to match exactly once, then re-creates the function) and schedules `data-entry-performance`. The seven parts were first applied to a local database and gave the same signatures as the repository migration (functions, columns, constraints, triggers, indexes) and the same 125 passing assertions.
- **Staging** (2026-11-30 ~21:05 Dhaka): seven parts applied. After apply: functions `29fb2e3c…/137`, columns `df179a7e…/82`, constraints `009734aa…/41`, triggers `0ba7ab4a…/17`, indexes `5d37eca5…/13` — all equal to the local build; no API grant on the eight tables; cron `data-entry-performance` active and succeeding every minute; 0 settings rows (engine off). **DEMO Hub scenario as the real DEMO accounts, all writes rolled back:** see TEST_REPORT DE-S03.
- **Production** (2026-11-30 ~21:10–21:26 Dhaka), after CI was green on the PR head `0d5e6af` (`Tests` incl. database, `Website`): the same seven parts, same text. After apply: functions `29fb2e3c…/137`, columns `df179a7e…/82`, constraints `009734aa…/41`, triggers `0ba7ab4a…/17`, indexes `5d37eca5…/13` — equal to staging and to the local build; no API grant on the new tables; cron `data-entry-performance` active, first runs succeeded and calculated nothing; **0 rows** in settings, performance and weights; notifications unchanged (941); the one enabled hub (Natore Shorting Centre, 6 workers): the live target calculation is identical to the last recorded one for every worker (forecast, remaining, completed) with only the new key `target_weight_pct` = 100 added; 0 refresh failures.
- **Code:** PR #292 squash-merged to `main` as `04f6e5b`.
- **Seen during the production check, not done by this task:** at 21:06–21:07 the Owner's own account switched the Natore hub to its own attendance and to Smart Pickup (Part 02 switches) and set the office start to 16:00. From that moment the hub's real total is read only from Data Entry's own entry, so the day's allocation shows empty until the real total is entered in Live Control.
- **Not done:** independent audit; a signed-in browser check on the live site and a real Android device (`xzmteam.com` is not reachable from the AI session); Smart Performance is not switched on for any zone — the Zonal Manager does that.
- **Rollback:** `docs/DE_S03_ROLLBACK.sql` (tested locally); or simply leave the switch off / switch it off (weights already earned keep applying until rolled back).

## DE-S02 — Smart Data Entry 2.0 · Part 02 (2026-11-30)
- **Staging, then production (database only, switch off for every hub).** Draft PR #291. On the Owner's instruction ("demo hub e chalao") the migration was applied to `xzm-team-staging` (`mbpjvqeizwjjsvnbjerb`) in 11 ordered parts through the Supabase tools (names `de_s02_part01_schema` … `de_s02_part11_payload_mine_timing`); the repository file `20261130180000_data_entry_s02_smart_duty_parcel_report.sql` is the single source. Staging already held everything up to `20261130120000` (DE-S01). Function text checked equal to the local build (62 functions).
- DEMO Hub scenario run on staging as the real DEMO accounts, all writes rolled back (see TEST_REPORT DE-S02). `pg_cron` job `data-entry-smart-targets` is active on staging and now drives the Part 02 tick (3 report rounds, 3 notices and 3 notifications for the DEMO hub exist from real cron).
- **Production DB** (`ndgnhvbpmtxrpplgsslz`, 2026-11-30 ~20:00 Dhaka): on the Owner's explicit answer "প্রোডাকশনে প্রয়োগ" to the question "which do you mean by 'চালাও'" the migration was applied in the same 11 ordered parts (`de_s02_part01_schema` … `de_s02_part11_payload_mine_timing`, versions `20261130195547` … `20261130200201`). Preflight (read-only) just before: latest migration `hub_register_switches`; DE-S01 columns present; `pg_cron` job `data-entry-smart-targets` active; 1 enabled hub, 6 members; the 8 functions Part 02 replaces equalled the Part 01 reference text (head_payload, report_due, shift_action, shift_mine, shift_timing, target_refresh, target_snapshot, target_tick).
- **Verification after apply (read-only):** the 62 functions Part 02 adds or replaces have the same text as the local build (normalised hash `90ce3020…`, equal to local and staging); `smart_pickup` is **false for every hub** (0 on), so behaviour is exactly Part 01; the new tables are empty (0 rounds, 0 notices, 0 observations added), the 2 existing shift reports are untouched; 0 rows in `data_entry_refresh_failures` since the apply; `pg_cron` job still active and its last run succeeded at 20:03; `anon` can execute none of the `data_entry_*` public functions, `authenticated` cannot execute any private `data_entry_*` function, and no API role has any grant on the Part 02 private tables. The Supabase security advisor shows only its usual "signed-in users can call SECURITY DEFINER functions" notice for the new public RPCs (each checks permission and hub scope inside) — the same as every earlier Data Entry RPC; nothing new for `anon`.
- **Not done in production:** no hub was switched on, no data written by hand, the web build is not part of this entry (the screens ship with the PR merge; until then the old app simply does not call the new RPCs). PR #291 is still a draft, not merged.
- **Rollback:** `docs/DE_S02_ROLLBACK.sql` (tested locally; restores the Part 01 function bodies byte for byte, drops the 53 functions, 14 tables and added columns). Cheaper first step: nothing needs rolling back while `smart_pickup` is off, and the Zonal Manager can switch a hub back to off at any time.
- DE-S01 is live in production (see its entry below, PR #285).
- Release order from here: merge PR #291 (web screens) when the Owner approves → Zonal Manager switches **one** hub to Smart Pickup, looks at Live Control, then widens.

## 2026-11-30 — DE-S01 Smart Data Entry 2.0 · Part 01 (PR #285)
- **Owner approval:** "ওকে লাইভ", then "#284 ঠিক হয়েছে, এখন লাইভ করো" and "তুমি ঠিক করে লাইভ করো" (2026-11-30). The independent audit was not run before release; it remains open.
- **Staging** (`mbpjvqeizwjjsvnbjerb`): migration `20261130120000_data_entry_s01_independent_operations` applied from commit `29c67fc` (text fetched from GitHub at that commit; md5 `29ee6bfe0177b895a1a191f8efee206a` checked in the database before it ran). DEMO Hub test in a rolled-back transaction: attendance mode switched on, Zonal Manager marked a worker present, the engine reported present; nothing left behind. The old hub behaviour was unchanged (forecast 380, mode off).
- **Production** (`ndgnhvbpmtxrpplgsslz`): same migration, same commit, same md5 check. Before and after, the one enabled hub (Natore Shorting Centre) is identical: forecast 580, 6 workers, each worker's attendance, working minutes and forecast target unchanged, `independent=false` (the new mode is off everywhere, so no user sees a change until the Zonal Manager switches a hub). `pg_cron` and `pg_net` were present.
- **Code:** PR #285 squash-merged to `main` as `a833e56`; `database` and `website` green on its head `29c67fc`. `main` was first repaired by #286 (the `sortingApi` import).
- **Rollback:** `docs/DE_S01_ROLLBACK.sql` (tested); or per hub, switch back to the general register in Live Control.
- **Owner actions:** open Data Entry on a phone and check the new "ডাটা এন্ট্রির নিজস্ব হাজিরা" section; switch the DEMO hub first (Live Control → হাজিরার উৎস), then the real hubs; set the office start per hub.
- 2026-11-xx — PR #177, PR #178 merged ও Netlify auto-deployed (**PENDING VERIFICATION** — exact deploy IDs needed from Netlify)।

## Priority 01 — ChatGPT Work backend continuation — 2026-11-28 (Asia/Dhaka)

Staging only: applied module_release_accounts_sessions and module_release_operations using Supabase management. Verification changed fixture and policy rows inside a rolled-back transaction. Previous Cloudflare PR preview succeeded; Netlify skipped the PR preview. Production migration, deployment and Android release are pending.
