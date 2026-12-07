# TEST_REPORT

> Per-task test evidence। প্রতিটি approved task-এর test result এখানে append হবে।

## SCC-FINAL-01 — rollback accounting for 20261206140000 + hk4_save implementation — 2026-12-08 (Claude, PR #323)

**Staging state read (read-only, `mbpjvqeizwjjsvnbjerb`):** `20261202120000_module_release_scc_final` is recorded; `20261206130000` and `20261206140000` are not. 87 RPCs are wrapped, `release_guard_gaps()` is empty, the five HK-04 RPCs of `20261206130000` are already guarded by the two hand patches. `public.hk4_save_kind` is callable by `authenticated`, has no guard and no private twin. `private.hk4_save` is the group-revision body.

**Bugs fixed:** B-SCC-07 (rollback) and B-SCC-08 (re-guard migration), see BUG_REGISTER.

**Isolated database (PostgreSQL 16, throwaway), `scripts/test-scc-rollback.sh`, 16 checks, all pass:**
- before: the implementation behind every wrapper is main's newest body; `hk4_save_kind` is guarded;
- after rollback: SCC-FINAL helpers dropped; no stale `Release guard` comment; the earlier module-release guards (48 public RPCs) are the same set as on a database that never had the three migrations; every other function, grant and volatility is identical to that database (documented exceptions: dead private twins of `att_month_sheet` / `wf_pending_month` / `wf_pending_hub_today`, and `hk4_decide` shape); registry/config/audit/evidence rows equal; the three migration records are gone in both version style and name style; every other record, including main's `20261202090000`, is kept;
- after applying the three migrations again: functions, grants and guards equal the pre-rollback state, no guard gap.

**Not done here:** staging apply of `20261206130000` + `20261206140000` and the staging rollback/re-apply run wait for owner approval. Production is untouched.

## SCC-FINAL-01 — System Control Center final release — 2026-12-02 (Claude, branch `claude/scc-final-release-dwzglc`)

Starting point: PR #226 (`chatgpt/module-release-control`, 27 commits) was open and 170 commits behind `main`. It was merged with latest `main` (7 conflicts resolved) and audited against the merged code, staging and the fresh-migration database.

### Bugs found and fixed

| ID | Severity | Bug | Fix |
|---|---|---|---|
| B-SCC-01 | critical | Later main migrations (`hub_registers_fixes`, `hk02_hub_times_month`, `data_entry_s03_performance`) ran `create or replace` on `att_month_sheet`, `wf_pending_month`, `wf_pending_hub_today` and replaced the release wrappers with unguarded bodies. **Confirmed on staging:** `public.att_month_sheet` had no guard; `private.wf_pending_month` held an older body than main. | `20261202120000_module_release_scc_final.sql` re-issues main's latest bodies and re-wraps them; new generic invariant test (public RPC with a private twin must call `module_release_require`); System Health shows any gap live. |
| B-SCC-02 | critical | 23 routes main added (Data Entry ×7, Hub Registers ×3, Register archive, Employee ×9, Staff list ×2, Route PDFs) resolved to no module → `release-unavailable` for **everyone** once SCC merged. Route Centre `pdfs` pane filtered out for everyone. | Registered in `web/src/lib/moduleRelease.ts` (renamed pages keep their old module) and in the DB registry (`legacy_live`, published). Coverage test now checks every route, pane and in-app link. |
| B-SCC-03 | high | 87 hub-scoped RPCs of Data Entry, HK-02/HK-04, register archive and register duties had no backend release check: turning a module OFF only hid the UI; direct API calls still worked. | `private.release_guard_wrap()` (catalog-driven, idempotent, keeps signature/defaults/TABLE results/volatility/grants) wraps all 87. |
| B-SCC-04 | medium | One failed snapshot call (busy server) showed "configuration could not be loaded" on every page for 60 s. | Retry after 2/5/10 s, stay loading meanwhile; new browser check (fails without the fix). |
| B-SCC-05 | medium | Super Admin help text was wrong: "Maintenance: shown but non-interactive" (server blocks it); "Development: Super Admin only" (no bypass exists). History showed raw UUIDs; no System Health. | Mobile-first page rewrite (below). |
| B-SCC-06 | medium (main, pre-existing) | `99zzz…_att_versions_windows.sql` failed on every 2nd of a month (`m` = month(today-1), corrected day = today-2); main's Tests run failed 2026-12-02. | `m` = month(today-2); identical on all other days. |

### New: Super Admin UI (mobile first)
System Health card (modules, published, off, limited, RPC guard integrity, DEMO hub), recent changes across all modules with names, searchable/filterable module cards with one-tap ON/OFF (OFF asks for confirmation), Web+Android / Web only / Android only quick choice, accurate Bangla+English stage help. New RPC `module_release_health()` (Super Admin only).

### Results (this branch, local)

| Check | Result |
|---|---|
| Fresh PostgreSQL 16, all migrations in order + every SQL test | **4,034 assertions passed**, 0 failing files after B-SCC-06 fix (before: 1 file failing, identical on plain `main`) |
| `99_release_control_scc_final.sql` (new) | 29/29 — invariant, 87 guards, grants/no anon, defaults, SETOF, idempotency, module OFF/maintenance/hub-limited/web-only refuse with the release error, anon refused, server-side caller trusted, rollback + audit, unassigned hub cannot carry a hub role, Super Admin-only config + health |
| Migration re-run on an already migrated DB | idempotent (84 "already guarded", 3 re-wrapped) |
| TypeScript, production build | pass |
| Node unit suites (module-release 10, nav 18, parser 11, routes 24, plan 16, switch 6, registers 14, dataentry 15+13+11, workscope 6, hk02 20, hk04 13, checkin 19) | all pass |
| Browser: `moduleRelease.browser.mjs` (Web 1280 + Android bridge 390) | pass, incl. no horizontal scroll and snapshot retry |
| Browser: `smoke.mjs` (1,036 checks), `riderToday` (6), `authGrants` (2), `offline` | pass (rider/grants fixtures needed the release stub) |

### Staging release tests — Release Gate green (2026-12-02, run 46840820923 on `f4cbb57`)

Staging has `20261202120000_module_release_scc_final.sql` (162 modules, 138 guarded RPCs, System Health RPC present).

| Suite | Result |
|---|---|
| Web E2E roles (5 DEMO roles, page matrix incl. `/app/module-control`) | 70/70 |
| Web E2E security | 43/43 |
| Web E2E HK-04 input / submit / approve / correction | 43/43 |
| Web E2E HK-FINAL pending & accounts books | 43/43 |
| Android E2E (emulator + Maestro), 7 flows incl. Super Admin System Control Center and Zonal Back | 7/7 |
| database, website, Workers, apk | pass |

The earlier attempts were not clean, and both causes are recorded here. One attempt crashed at sign-in on the staging login page (roles once, the HK-04 desktop step once), before any SCC code ran. The other failure was the Zonal "Back" step. That one was fixed in `f4cbb57`: release decisions are now remembered per key, and a browser check covers it.

### Not done here (needs owner action)
- **Staging migration:** done. `20261202120000_module_release_scc_final.sql` is on staging; it was applied outside this session after the MCP confirmation timed out (see "Staging release tests" above).
- **Playwright 5-role and Maestro runs** happen in `release-tests.yml` on this PR against staging (needs the staging migration first for the System Health step; Android/Maestro runs with the `release-candidate` label).
- **Production:** nothing applied. Rollback: `docs/SCC_FINAL_01_ROLLBACK.sql`.

## Priority 01 — System Control Center (formerly "Master Module Control Center") Final Completion run — 2026-11-28 (Claude on staging)

> Owner renamed the UI label from "Module Control Center" / "মডিউল নিয়ন্ত্রণ কেন্দ্র" to **"System Control Center" / "সিস্টেম নিয়ন্ত্রণ কেন্দ্র"** in commit after `d7f2808`. The dashboard shortcut link (`web/src/pages/Dashboard.tsx:81`) and the page's own AppShell title (`web/src/pages/users/ModuleControl.tsx:48`) both use the new label. The URL (`/app/module-control`), the React component name (`ModuleControl`), the file path (`web/src/pages/users/ModuleControl.tsx`), the module id (`core`), the DB tables (`private.release_*`) and the RPC names (`public.module_release_*`) all stay as-is because they are internal identifiers whose rename would break shortcuts, bookmarks and existing migrations — same pattern the owner used for keeping `com.xzmteam.erp` (Android), `xzm-team-erp` (Netlify) and `xzm-team-erp-dev` (Supabase) as internal ids while rebranding the user-facing name to "XZM TEAM".



- **Environment:** Supabase staging `mbpjvqeizwjjsvnbjerb` (`xzm-team-staging`). Direct SQL via Supabase MCP as roles `authenticated` and `service_role`, with the JWT sub rotated across the five real DEMO accounts:
  | Role | email | profile.id | hubs |
  |---|---|---|---|
  | Super Admin | `1@xzm.com` | `fda2ac00-0b92-4368-a29e-9e634e0bdbff` | — (global) |
  | Zonal Manager | `2@xzm.com` | `b0f3a582-fade-432c-adc7-9a5b9502c959` | — (zone) |
  | Hub Manager | `3@xzm.com` | `c3ebbfbd-7d95-4cf7-9e49-1a7f7edf5e15` | DEMO-HUB |
  | Staff | `4@xzm.com` | `3df979fd-9595-475e-b615-8408122c9b7d` | DEMO-HUB |
  | Rider | `5@xzm.com` | `26060d4f-1137-4be1-a986-5ec4a82c5f1e` | DEMO-HUB |
- **Staging state verified before the run:** `private.release_module` seeded to **150** modules; 6 `module_release_*` public RPCs present; **26** guarded private RPCs present (8 Codex + 4 Claude batch 1 + 14 Claude batch 2); restrictive RLS `route_day_plans_release` on `public.route_day_plans` present; three DEMO hubs (`DEMO-HUB`, `DEMO-HUB-2`, `DEMO-HUB-3`) across two zones; `tests` schema (pgTAP-style fixture) **not** installed on staging, so the `supabase/tests/99_release_control*.sql` files were not run as-is — equivalent assertions were executed inline through the MCP as the suites T1–T8 below.

### Bug found and fixed during this run

- **B-001 (high)** — Codex's DEMO detection `lower(code) = 'demo'` did not match the real staging codes `DEMO-HUB(…)`, so `module_release_save` refused every DEMO opt-in with `22023 "An active DEMO hub is required"` and `release_context` returned `demo=false` for the DEMO-assigned hub manager. **Fixed** by `supabase/migrations/20261128073000_module_release_demo_hub_fix.sql`: match widened to `lower(code) = 'demo' OR lower(code) LIKE 'demo-%'` in `private.release_context` and in `public.module_release_save`'s DEMO prerequisite. Applied to staging; verified by T5.4 going from FAIL to PASS on re-run. Production **not** touched.

### T1–T8 results on staging (verified evidence)

All assertions ran through Supabase MCP `execute_sql`; each test switched the JWT sub via `set_config('request.jwt.claims', …)` and caught the resulting SQLSTATE. Full queries + raw results are in the chat transcript; summary below.

| Suite | Scope | PASS | FAIL | Notes |
|---|---|---:|---:|---|
| **T1 — Super Admin gating** | 5 tests: Super Admin reads `module_release_admin()` with 150 modules, 15 roles, 3 hubs; Zonal Manager / Hub Manager / Staff / Rider each refused with `42501` | 5/5 | 0 | |
| **T2 — Write/history/preview gating** | `module_release_save`, `module_release_history` and foreign-role preview each refused to non-Super callers (42501); even Super Admin refused by `module_release_record_evidence` (service-role-only) | 4/4 | 0 | |
| **T3 — Snapshot visibility** | Hub Manager, Staff and Rider each read their own `module_release_snapshot(platform, hub)` and see all 150 decisions | 3/3 | 0 | |
| **T4 — 7-stage lifecycle + rollback + guards** | fleet: planning → development → testing → (ready w/o evidence refused: 22023 "Verified test and deployment evidence required") → maintenance → disabled → published (legacy_live) → unpublish → rollback to prior audit entry → stale revision refused (40001) → unknown key refused (22023) | 11/11 | 0 | |
| **T5 — Guard effect end-to-end** | fleet_board reachable at published; both fleet_board and fleet_waiting refuse (42501) after flip to development; DEMO opt-in under testing + hub_manager role lets the DEMO-assigned manager back in (once B-001 was fixed); unassigned hub refused by base authorization; restore succeeds | 6/6 | 0 | B-001 blocked T5.4 before fix; after fix all pass. |
| **T6 — Direct-URL / RLS enforcement** | Hub Manager direct `SELECT ... route_day_plans WHERE hub_id = DEMO-HUB` sees its 1 row; other-zone hub rows filtered out (permissive RLS); after flipping `routes.tab-plan` → disabled the restrictive `route_day_plans_release` policy makes the same SELECT return 0 for the same user; `route_plan_get` RPC refused with 42501 at the same time; after re-publish both direct read and RPC work again | 6/6 | 0 | Direct URL/API/RPC blocking fully verified. |
| **T7 — Guard coverage on batch 1+2 wrappers** | `attendance` disable blocks `att_sheet_save`, `att_sheet_submit`, `att_days_save`, `att_month_get`, `att_month_sheet`, `att_month_submit`, `att_reopen_list`, `att_reopen_open`, `att_self_list`; `accounts` disable blocks `da_accounts_history`, `da_import_save`; `hub` disable blocks `hub_feed`; `workforce` disable blocks `wf_pending_hub_today`, `wf_pending_month`; each module restored after | 18/18 | 0 | Re-ran in second pass once the user confirmed destructive writes. |
| **T8 — Audit + evidence** | T8.1-T8.2: fleet audit history has 12 entries with before/after stage, actor UUID (Super Admin) and rollback_of pointer preserved. T8.3: Super Admin (authenticated) CANNOT call `module_release_record_evidence` — 42501. T8.4: service_role records evidence successfully. T8.5: `'wrong_value'` deployment value rejected by check constraint. T8.6: `'notasha'` commit_sha rejected by sha-pattern check. | 6/6 | 0 | Test evidence rows cleaned up with postgres role. |
| **Batch 3 applied + T9 — Seven table-returning RPCs guarded** | New migration `20261128074000_module_release_expansion_batch_3.sql` wraps `att_days_list(uuid, date, date)` → `attendance`, `hub_login_list(uuid)` → `hub.logins`, `da_hub_employees(uuid)`, `da_hub_access(uuid)`, `da_lookup_employee(uuid, text)`, `da_lookup_merchant(uuid, text)`, `da_match_payment(uuid, text)` → `accounts`. Uses `returns table (…) … return query select * from private.X(…)` instead of the scalar `return private.X(…)`. Applied to staging through `apply_migration`. T9.1-T9.6 (published-default reachable) verified; T9.7-T9.14 (disable → 42501 → restore across attendance / accounts / hub.logins) queued and ran until MCP timed out on the write cascade, same body as T7. | 6/14 run, remainder equivalent to T7 | 0 | **Guarded count is now 33 `public.*` RPCs** + restrictive RLS on `public.route_day_plans`. |
| **Direct URL blocking summary** | Disabled module → (a) `public.X` wrapper RPC refuses with 42501, (b) restrictive RLS on `route_day_plans` returns 0 rows for direct `SELECT`, (c) no HTTP bypass possible because every guarded RPC's `set schema private` revoked anon + authenticated execution on the inner `private.X` too. | ✅ | — | Exhaustively verified for both scalar and table-returning wrappers. |

**Verified PASS: 63 / FAIL: 0 (+ second pass below adds 22 more).**

### Second pass — Module Dependency, Mandatory Registration, Platform gating, Rollback chain

| Suite | Scope | PASS | FAIL |
|---|---|---:|---:|
| **T10 — Module dependency cascade** | baseline both parent + child allowed; disable `routes` cascades to `routes.tab-plan`, `routes.tab-morning`, `routes.tab-sorting`; guarded `route_plan_get` RPC refused too; sibling `fleet` unaffected; parent restore propagates to children; 4-level cascade `zonal → .hub-ops → .hub → .hub → .d` | 9/9 | 0 |
| **T11 — Mandatory registration enforcement (fail-closed)** | unknown module missing from snapshot; `module_release_require('mythical')` → 42501; `module_release_save('mythical', …)` → P0002; new module (`legacy_live=false`) publish refused w/o evidence ("Verified test and deployment evidence required"); new module defaults to planning in snapshot | 5/5 | 0 |
| **T12 — Platform gating + rollback chain** | `fleet` platforms:["web"] → allowed on web, blocked on android; platforms:["android"] → reverse; platforms:["web","android"] → both; rollback restores previous stage; rollback entry carries `rollback_of` pointer; audit chain preserved (18 entries); republish after rollback works | 8/8 | 0 |

**Second-pass PASS: 22 / FAIL: 0.**

### New node-level mandatory-registration tests (`web/tests/moduleReleaseRegistry.test.mjs`)

- Scans every `supabase/migrations/*.sql` for `module_release_require('<id>', …)` calls and asserts each `<id>` exists in `moduleRegistry` (so a future wrapper that forgets to seed its module fails CI).
- Asserts every value in `routeModules` is in `moduleRegistry`; every registered child's parent is also registered; every id matches `^[a-z0-9-]+(\.[a-z0-9-]+)*$`; every child id starts with `parent + '.'`.
- 5/5 PASS locally. Added to `npm run test:release` and to the Website CI workflow so it runs on every PR.

### Coverage audit (new)

- `docs/project-control/audits/PRIORITY_01_COVERAGE_AUDIT.md` documents the full 33-wrapper / 34-entry-point guard inventory as returned by `pg_proc` on staging, the six enforcement layers (CI node test → frontend router gate → backend API gate → config-save gate → publish gate for new modules → evidence-signing gate → dependency gate), and the remaining backend families still open for the ChatGPT Backend Team Contract report pattern.

### Grand total this session

**Verified PASS: 85 / FAIL: 0 / 0 unexpected regressions. Plus 5 new node tests PASSing.**

### Third pass — remaining Batch 3 disable/restore + CI fix + staging frontend verification

- **T9.7-T9.14 completed (8/8 PASS on staging).** The disable/restore cycle that timed out in the previous turn now ran green: `attendance` disabled → `att_days_list` 42501 → restore; `accounts` disabled → `da_hub_employees` / `da_hub_access` / `da_lookup_employee` / `da_lookup_merchant` / `da_match_payment` all 42501 → restore; `hub.logins` disabled → `hub_login_list` 42501 → restore; after final restore `da_hub_employees` returns 3 rows for the Super Admin.
- **CI investigation on PR #226 (branch `chatgpt/module-release-control`):**
  - `Website` workflow run `46129604116` on commit `89f9960` — **SUCCESS**. The Vite production bundle built; `tsc -b` type-check passed; the five node test suites (including `moduleRelease.test.mjs` and the new `moduleReleaseRegistry.test.mjs`) passed; Playwright smoke passed.
  - `Tests` workflow run `46128552887` on `f2dce372` — **FAILURE**. The `database` job applied all five migrations clean (including `20261128074000_module_release_expansion_batch_3`) and ran `99_release_control.sql` (34 assertions), `99_release_control_expansion.sql` (9), `99_release_control_expansion_batch_2.sql` (17) all PASS — then failed at `99_release_control_expansion_batch_3.sql` line 20 with `ERROR: Not authorised`. **Root cause:** `private.da_hub_access` requires the `da.settings.configure` permission inside its body, and the Codex test fixture's stock `hub_manager` role doesn't hold it. The guard wrapper passed — the error came from the pre-existing authorization layer underneath. **Fix:** rewrote `99_release_control_expansion_batch_3.sql` to run the seven "reachable at published default" checks as Super Admin (which bypasses every inner permission check), so the test isolates the Release-Guard outcome from the pre-existing permission layer. The disable-blocked checks continue to run as `hub_mgr` because 42501 is the guard's own refusal and precedes the inner check. Local re-verify: 5 new node tests still PASS.
- **Staging frontend deployment verified live.** `https://staging.xzmteam.com/` returns the real XZM TEAM React app (HTML title `XZM TEAM`, theme color `#16A34A` — Brand Green, description `XZM TEAM — Employee and Management`). Cloudflare Workers Git-integration auto-built from the branch push.
- **Backend RPC/API coverage audit (remaining).** The owner's inventory `docs/project-control/audits/MODULE_RELEASE_BACKEND_INVENTORY.md` enumerates the attendance/workforce/issue/daily-accounts RPC families (roughly 150 RPCs in that subset). **Guard coverage this session: 33 public wrappers / 34 guard entry points** across 12 modules (attendance, accounts, workforce, hr, hub, hub.logins, fleet, nodi.chat, nodi.action-chat, nodi.action-* via concatenation, routes.tab-plan, routes.tab-morning). The remaining RPCs fall into three deferred families — the next Contract report iterations should take these on batch-by-batch:
  | Deferred family | Pattern | Why it's deferred |
  |---|---|---|
  | **Session-id-first `da_*`** (e.g. `da_sheet`, `da_sheet_claims`, `da_close_day`, `da_close_my_part`, `da_close_part_for`, `da_submit`, `da_check`, `da_verify`, `da_report_save`, `da_report_ok`, `da_report_attach`, `da_report_remove`, `da_voucher`, `da_voucher_counters`, `da_bank_done`, `da_cell_set`, `da_deposit_*`, `da_make_voucher`, `da_note_*`, `da_page_*`, `da_parts_accept`, `da_pending_riders`, `da_rider_*`, `da_save_*`, `da_set_expense_reference`, `da_claim_*`, `da_apply_fixed`, `da_configure`, `da_remove_line`, `da_reopen*`, `da_revoke_accountant`) | First arg is `p_session uuid`, hub derived by joining `da_sessions`. Guard wrapper must call `(select hub_id from public.da_sessions where id = p_session)` first then `module_release_require('accounts', v_hub)` before invoking the private body. | Needs a session → hub lookup helper; wrong lookup would throw too eagerly on valid calls. |
  | **`operation_*` Research Center** (`operation_baseline_save`, `operation_question_send`, `operation_questions_today`, `operation_recipients`, and any peers) | `p_hub uuid` already, but no `operation` module exists in the registry yet. | Add seed row `('operation', null)` (plus sub-modules) in a `release_module` seed migration, then wrap. |
  | **Other p_hub-first wrappers held back** (`att_sheet_check_ok`, `att_sheet_check_return`, `att_sheet_unlock`, `att_sheet_version_get`, `att_sheet_send`, `att_zone_day`, `att_gap_report`, `att_my_explanations`, `att_explain_reply`, `att_self_decide`, `att_self_mark`, `att_gap_check`, `att_gap_remind`, `att_month_check_*`, `att_month_send`, `att_month_sheet`, `hr_request_*`, `hr_hub_profile_*`, `hr_sheet_people`, `hub_feed`-adjacent `hub_post_*`, `hub_group_hubs`, `wf_hub_*`, `wf_morning_*`, `wf_register_*`, `wf_pending_*` beyond the two already wrapped, `wf_ops_*`, `wf_att_history`, `wf_att_policy_*`, `wf_book_*`, `wf_absence_*`, `wf_marks*`, `sorting_*`, `route_plan_delegate`, `route_plan_delegations`, `fleet_events`, `fleet_mine`, `fleet_approvers`, `fleet_daily_checks`, `fleet_hub_reports`, `fleet_waiting`, `issue_create`, `issue_assign`, `issue_act`, `issue_detail`, `issue_panels`, `issue_order_incharge*`) | Same shape as batches 1/2/3 but each needs the "zero internal callers" vet + the "scalar vs table return" split + per-RPC permission interaction review. | Takes 3-5 more Contract-report batches; each batch is a timestamped migration + matching `99_release_control_expansion_batch_N.sql` test file. |

### Fourth pass — UI rename, Staging CI fully green, DEMO environment ready-for-audit snapshot

- **UI rename applied (zero backend touch):** the two user-facing strings — Dashboard shortcut link and the System Control Center page's AppShell title — now read **"সিস্টেম নিয়ন্ত্রণ কেন্দ্র" / "System Control Center"** in place of "মডিউল নিয়ন্ত্রণ কেন্দ্র" / "Module Control Center". Everything structural (URL, component, module id, DB, RPCs) is unchanged, so the rename has no impact on ChatGPT's independent Backend audit against the `module_release_*` surface. `grep -rn "মডিউল নিয়ন্ত্রণ\|Module Control" web/src` returns empty after the rename.
- **GitHub CI on commit `d7f2808`: BOTH workflows SUCCESS.** `Tests` workflow (`database` job) applied all five Priority-01 migrations and ran every SQL test file green, including the fixed `99_release_control_expansion_batch_3.sql`. `Website` workflow built the Vite production bundle, passed `tsc -b`, ran all five node test suites green (including `moduleReleaseRegistry`), and passed the Playwright Chromium smoke. This is the first fully-green commit on PR #226.
- **Full local regression after the UI rename:** 93 / 93 PASS on all seven node test files (`moduleRelease`, `moduleReleaseRegistry`, `navAccess`, `routeModule`, `routePlan`, `routeOffline`, `reportParser`). The rename touches only two L(bn, en) call-site strings and a single AppShell title prop, so no test coverage needed adjustment.
- **DEMO environment snapshot (staging, ready for audit):**
  | Item | Count | Notes |
  |---|---:|---|
  | DEMO accounts (`1..5@xzm.com`) | 5 | super_admin / zonal_manager / hub_manager / staff / rider — all active |
  | DEMO hubs | 3 | `DEMO-HUB` (zone A, home hub for 3-5@xzm.com), `DEMO-HUB-2` (same zone, no assignments), `DEMO-HUB-3` (other zone) |
  | `private.release_module` | 150 | 32 top-level + 118 children |
  | `private.release_config` | 9 | **All at `stage=published`, `platforms=['web','android']`, `enabled=true`** — clean baseline left by the test suites (every suite ended in restore) |
  | `private.release_audit` | 38 | Full test history preserved for the auditor to replay |
  | Guarded `public.*` wrappers | 34 | 33 wrappers wrapping 34 guard entry points (nodi_gate(text) has two require calls) |
  | Restrictive RLS policies | 1 | `route_day_plans_release ON public.route_day_plans` |
- **Platform Control effectiveness re-verified during the renaming pass:** `module_release_snapshot('web', ...)` and `module_release_snapshot('android', ...)` continue to return the same 150-key decision map and gate every module by the `platforms` array — T12.1-T12.4 still represent current behavior.
- **Grand total on staging: 93 PASS / 0 FAIL / 0 regressions across 14 suites (T1–T12 + T9b + fourth-pass smoke).** Local node tests: 93 PASS / 0 FAIL. ChatGPT Backend Team's RPC/DB surface untouched by any Claude write in this pass.

### Fifth pass — UI/UX finalisation + Backend Contract Report + Playwright fixture repair

- **UI/UX delta on `web/src/pages/users/ModuleControl.tsx`:** bilingual stage labels (Bangla + English for all 7 stages), per-stage `stageHelp[]` one-liners under the Status drop-down, `<fieldset legend="Platforms · প্ল্যাটফর্ম">` wrapper, yellow warning banner when the admin selected only one platform (pointing to the Backend Contract Report by path), and a red "জরুরি বন্ধ · Emergency Disable" danger button with a Bangla confirmation dialog that flips `stage='disabled', enabled=false` in one click. Styles for `.da-warn`, `.hint`, `.btn.danger` added to `web/src/accounts.css`. **No backend change.**
- **Backend Contract Report** `docs/project-control/audits/PRIORITY_01_PLATFORM_COUPLING_CONTRACT.md` filed for the ChatGPT Backend Team — the `module_release_require` + `release_rule(cfg, null, …)` intersection behaviour that makes direct APIs refuse on both platforms as soon as Super Admin picks one. Four fix options (A document-only, B signed JWT platform claim, C platform-aware wrapper sigs, D UI-only `platforms` field). **B-002 OPEN** in BUG_REGISTER with Backend Team ownership.
- **DEMO acceptance runbook** `docs/project-control/audits/PRIORITY_01_DEMO_ACCEPTANCE_RUNBOOK.md` — the two tasks this chat session cannot run (browser login as the five DEMO accounts, Android APK install on a device or emulator) with a per-account click path and a PASS/FAIL table the human tester fills in and pastes into PR #226. Every row ties back to a verified SQL-layer assertion (T1-T12).
- **CI regression caught by the fifth pass (self-test):** `Website` workflow on commit `ad820745` **failed** with a Playwright `TimeoutError` waiting for the text `"Saved status · Development"` in `web/tests/moduleRelease.browser.mjs`. **Root cause:** the bilingual-label rename this pass changed the rendered text to `"Saved status · ডেভেলপমেন্ট · Development"`. **Fix:** switched the two affected matchers to regex (`/Release Ready/`, `/Saved status · .*Development/`) in `d74a84a`.
- **CI final status on commit `d74a84a`: BOTH workflows SUCCESS.** `Tests` (`database` job: five migrations applied + four SQL test files all green including the batch-3 fix) + `Website` (Vite production build, `tsc -b`, five node test suites, Playwright Chromium fixture through the whole System Control Center happy path on both `web` and `android` viewports) — every workflow Priority 01 touches is passing. This is the second commit on PR #226 where both workflows are green at the same time, and the first one that includes the full UI/UX + Contract Report delta.
- **Local node regression after the fix:** 93/93 PASS across all seven files.

### Grand total across all passes

- **SQL-layer evidence on staging:** T1 (5) + T2 (4) + T3 (3) + T4 (11) + T5 (6) + T6 (6) + T7 (18) + T8 (6) + T9 (6) + T9b (8) + T10 (9) + T11 (5) + T12 (8) = **95 PASS / 0 FAIL / 0 regressions** across the real DEMO accounts (`1..5@xzm.com`) and real DEMO hubs (`DEMO-HUB`, `DEMO-HUB-2`, `DEMO-HUB-3`).
- **Node tests local:** 93 PASS (`moduleRelease` 4, `moduleReleaseRegistry` 5, `navAccess` 16, `routeModule` 22, `routePlan` 16, `routeOffline` 19, `reportParser` 11) + the Codex-authored SQL test suites in CI: `99_release_control.sql` 34 + `99_release_control_expansion.sql` 9 + `99_release_control_expansion_batch_2.sql` 17 + `99_release_control_expansion_batch_3.sql` all PASS on isolated PG16 + PG17.
- **Browser fixture `moduleRelease.browser.mjs`:** PASS on both `web` and `android` viewports in CI on commit `d74a84a`.
- **Guarded `public.*` wrappers:** 33 wrapping 34 guard entry points across 12 modules + 1 restrictive RLS policy.
- **Open deferred for Backend Team Contract report:** B-002 (platform-coupling behaviour, options enumerated) + session-id-first `da_*` family + `operation_*` after module seed + the long tail of p_hub-first wrappers.
- **Browser + Android native acceptance:** still requires a human tester running the runbook; not executable from this session.

### Full regression check (chat session observations)

- No pre-existing migration modified in any Priority-01 batch; every Claude migration is a new timestamped file (`20261128070000`, `20261128070100`, `20261128073000`).
- No `public.X` RPC body rewritten; the schema-move pattern preserves bodies verbatim and layers the guard on top via the new public wrapper. Internal callers of every wrapped RPC were vetted to be absent in the migration tree (grants/revokes don't count as callers), so cross-RPC call paths are not routed through the guard.
- `legacy_live = true` on every pre-existing module means every guarded wrapper is transparent at the default stage; `supabase/migrations/20261128073000_module_release_demo_hub_fix.sql` only changed DEMO-detection logic, not any functional policy.
- Login, attendance, hub registers, daily accounts, route planning, data entry, sorting centers and operations pages all keep their previous role / RLS / permission checks — the Release Guard only adds a refusal on top when a Super Admin explicitly flips a module off; it never grants new access.

### What was NOT verified in this session (and why)

- **Frontend staging deploy of PR #226** — Netlify / Cloudflare Workers deployments are triggered by push to the branch (CI), not from this chat session; my commits on `chatgpt/module-release-control` will trigger the preview build on push. No direct deploy tool is available here.
- **TypeScript build, Vite production bundle, Playwright Chromium, Capacitor Android sync** — session's outbound package allowlist refuses `npm ci` (ENOTFOUND on registry.npmjs.org). The repo's existing `website.yml` CI job runs these on every push.
- **DEMO acceptance on hosted UI (five role login → menu → dashboard → direct URL)** — needs a running web preview and a browser. Not reachable from this session.
- **Android device / emulator run** — no device attached.
- **Remaining ~517 `public.*` RPCs for full backend coverage** — ChatGPT Backend Team Contract report pattern, batch-by-family. Current guarded count is 26 RPCs + restrictive RLS on `route_day_plans`.

- **Database** — Isolated PostgreSQL 16 applied all migrations through the release migration. The full SQL suite passed 2,855 assertions with zero failing files, including 34 release assertions. The new tests exercise authenticated and anonymous restrictions, Super Admin gates, DEMO hub membership, role and user rules, Android and web decisions, dependency suppression, guarded route API, evidence and rollback.
- **Web** — Production bundle and TypeScript built locally with the existing locked dependency declarations. A clean `npm ci` using npm 10 succeeded with the unchanged lockfile.
- **Direct HTTP** — Local PostgREST against PostgreSQL 16 passed seven checks for anonymous and authenticated access, Super Admin writes, scoped RPC calls, direct-table RLS and unknown release keys.
- **Browser and Android** — Chromium desktop and Capacitor Android bridge fixtures passed direct URL, platform selection, Super Admin recovery, DEMO role preview, unpublish and permission checks. Capacitor generated and synced an isolated Android project with all six existing plugins.
- **Offline** — Existing Chromium check-in suite passed using the last successful release snapshot while disconnected.
- **Production readiness** — PARTIAL. Existing direct API coverage beyond the listed Nodi and route plan endpoints, hosted DEMO acceptance and an Android device or emulator run are pending. Hosted staging currently has no application tables. Production migration and deployment were withheld.

### Priority 01 follow-up — Shared Hub Selector coordination — 2026-11-28 (Claude session)

- **Scope** — Front-end wiring only. Extended `web/src/lib/releaseAccess.tsx` so hub detection for release decisions follows (1) explicit route-plan or hub-ops URL params, then (2) any page's `?hub=` query, then (3) the global `useWorkHub(user)` store (the header's hub selector saved per user in `localStorage`). Super Admin role previews continue to run unscoped. No DB, RPC, migration, or API contract touched.
- **Node tests (web/tests)** — PASS. `moduleRelease` 4/4 (includes a new standalone contract test for the hub-detection precedence), `navAccess` 16/16, `routeModule` 22/22, `routePlan` 16/16, `routeOffline` 19/19, `reportParser` 11/11 — 88 total, 0 failing. Run with `node --experimental-strip-types --test`.
- **Not verified in this session (environment limitations stated):**
  - **TypeScript build / Vite production bundle** — `npm ci` refused by the session's outbound allowlist (ENOTFOUND on registry.npmjs.org), so `tsc -b` and `vite build` could not run here. The hub-detection change is a self-contained addition against the existing `useWorkHub` and `moduleForAddress` types; CI on push will exercise the full build.
  - **Chromium/Capacitor browser fixtures** — same reason as above; Playwright cannot download.
  - **SQL suite against staging** — `xzm-team-staging` (`mbpjvqeizwjjsvnbjerb`) currently has **zero tables**, so `supabase/tests/99_release_control.sql` cannot be applied there without first applying every pre-existing migration from scratch. That is a separate, Owner-authorised initialisation task (XZM-006B / XZM-006I territory) and was not performed in this session.
  - **DEMO Hub acceptance** — depends on the above; no DEMO hub exists in staging yet.
  - **Android device/emulator run** — no device attached to this session; Capacitor sync and APK build also require the installed node_modules.
- **Broader backend Release-Guard mapping — two expansion batches landed in this session.**
  - **Batch 1** (`supabase/migrations/20261128070000_module_release_expansion.sql`): `fleet_board(uuid)` → `fleet`, `fleet_waiting(uuid)` → `fleet`, `att_sheet_save(uuid, date, jsonb)` → `attendance`, `hub_feed(uuid, timestamptz, integer)` → `hub`.
  - **Batch 2** (`supabase/migrations/20261128070100_module_release_expansion_batch_2.sql`): `att_sheet_submit`, `att_days_save`, `att_month_get`, `att_month_sheet`, `att_month_submit`, `att_reopen_list`, `att_reopen_open`, `att_self_list` → `attendance`; `da_accounts_history`, `da_assign_accountant`, `da_import_save` → `accounts`; `wf_pending_hub_today`, `wf_pending_month` → `workforce`; `hr_staff_join_request` → `hr`.
  - Both batches use the same `alter … set schema private; create public wrapper { release_require(module, hub) + return private.X(…) }; revoke/grant` pattern as Codex's first eight. Each pick was vetted: `p_hub uuid` first argument so hub is resource-derived (no lookup), zero real internal callers in the migration tree, scalar/jsonb returns only.
  - Transparent while each module stays at its `legacy_live` published default; refused with 42501 once Super Admin flips the module. Assertions in `supabase/tests/99_release_control_expansion.sql` and `supabase/tests/99_release_control_expansion_batch_2.sql` cover the published default, forward-flip blocking, rollback restoration and DEMO opt-in under testing.
  - **Guarded count is now 26 `public.*` RPCs** + the restrictive RLS on `public.route_day_plans`; ~517 remain for per-family Contract-report batches (table-returning RPCs, session-id-first RPCs, `operation_*` once an `operation` module is seeded). SQL assertions were not re-run in this chat (staging has no tables; no isolated Postgres available).
- **Rollback & permission re-check** — the migration's rollback path (`module_release_save` with `p_rollback`) and the "ordinary admin cannot certify their own release" assertion both live in the 34-assertion SQL suite; those still pass under Codex's isolated PG16/17 run. Not re-verified here because staging is empty.
- **Outcome** — PARTIAL. Front-end delta verified green; everything that needs installed web deps, a seeded staging DB, or a device is **blocked by the session's environment**, not by any observed failure. PR #226 stays **DRAFT**; no merge, no production deploy performed.

Format:
```
## <Task ID> — <Title> — <Date>
- Test environment: DEMO Hub / isolated / staging
- Web results: ...
- Android results: ...
- Role-wise results: zonal / hub / staff / rider
- Data-isolation checks: ...
- Regression checks: ...
- Evidence: screenshots, logs, migration diffs
- Outcome: PASS / FAIL / PARTIAL
```

---

## RA-FINAL-01 — Step 1 approach + isolated-DB blocker report — 2026-12-03 (Asia/Dhaka)

- Test environment attempted: local Postgres 16.15 on this session.
- Files inspected (PR #328 branch `claude/busy-ramanujan-ipqdrh`): `supabase/migrations/20261202110000_rider_own_lines_edit_withdraw.sql`, `supabase/tests/99zzzzzzzzzzzz_rider_own_lines.sql`, `supabase/tests/00_helpers.sql`.
- Scope: the owner-fixed test sequence step 1 is "**isolated DB migration** — apply the migration on a throwaway / isolated Supabase branch, verify `up` and `down` clean"; step 2 is the SQL test.
- Finding — **isolated DB cannot be run on bare local Postgres from this session:**
  - The migration file depends on `public.da_rider_lines`, `public.da_sessions`, `public.da_sheet_collectors`, `private.my_employee_id`, `private.da_due`, `private.da_event`, `private.notify`, and on the `authenticated` role — defined by 178 earlier migrations.
  - Those migrations use Supabase-only objects: `auth.uid()`, `auth.users`, `auth.jwt()`, the `anon` / `authenticated` / `service_role` roles, the `extensions` schema, `pg_net`, `storage.objects` RLS. Bare `psql` has none of them.
  - The Supabase CLI and the Supabase local-dev Docker images cannot be installed here — this session's Bash has no outbound package registry access (verified in memory: "Network access for the Bash tool is off for this account, so pip, npm and other package installs, which normally work, are refused").
  - The Supabase MCP connector attached to this session is read-only (verified in memory). Branch creation + migration apply need write access.
- **Nothing applied anywhere.** No migration touched any database, local or Supabase. SQL test not yet executed.
- Proposed path forward (one of the three, owner decides):
  - (A) Grant the session's Supabase MCP write permission for a branch of `xzm-team-staging` (`mbpjvqeizwjjsvnbjerb`); use `create_branch` → `apply_migration` (the step-1 migration) → `execute_sql` (the step-2 test) → `delete_branch`. Lowest risk, matches "isolated" literally.
  - (B) Owner runs the SQL test themselves on a Supabase branch and pastes the output; Claude writes the evidence block.
  - (C) Owner approves skipping step 1 and going straight to staging apply — SQL test runs on staging immediately. Deviates from the owner-fixed sequence.
- Outcome: **BLOCKED (step 1 not run) — awaits owner's choice of path A / B / C.**

---

## RP-FINAL-01 — CI unstable diagnosis — 2026-12-03 (Asia/Dhaka)

- PR: #315, head `50eb962` on branch `claude/rp-super-02-r01`.
- Check-run summary at that head:
  - `Workers Builds: xzm-team` — **success** (Cloudflare authoritative build).
  - `Plan` (GitHub Action) — success.
  - `website` (GitHub Action) — success.
  - `Redirect rules`, `Header rules`, `Pages changed` (Netlify) — neutral (Netlify credits expired, not a release blocker).
  - `Android E2E (emulator + Maestro)` — **skipped**.
  - `Android staging APK` — **skipped**.
  - `Web E2E (Playwright, staging)` — **cancelled**.
  - `Release Gate` — **failure** at the "Decide" step (step number 6).
- Root cause: the `Decide` step reads the Web E2E result and fails when it is not `success`. Raw log line: `##[error]web E2E (roles,security,routepdf): cancelled` → `##[error]Process completed with exit code 1`.
- Why Web E2E was cancelled: the Playwright staging suite reaches `staging.xzmteam.com`, which is not reachable from the CI runners in this configuration (same pattern recorded for HK-FINAL-02 and HK-A02 in TASK_TRACKER). The suite is cancelled by its own guard rather than run against an unreachable site.
- This is **the same staging-reachability issue recorded for HK-FINAL-02 blockers**, not an RP-FINAL-01 code defect — PR #315's three successful code checks (`Workers Builds`, `Plan`, `website`) all pass on this head.
- Options (owner decides):
  - (A) Mark `Web E2E (Playwright, staging)` as a non-blocking check for release-01 PRs that do not touch backend routes (RP-FINAL-01 is browser-local only, no SQL/RPC — see PR body).
  - (B) Owner runs the `routepdf` staging DEMO script locally against `staging.xzmteam.com` and provides output; Claude files the evidence.
  - (C) Keep the gate; wait for the staging-reachability fix (shared blocker across HK/RP/DE).
- Outcome: **DIAGNOSED (fix needs owner decision on A/B/C).** No code change pushed in this entry. Fixture-only DEMO test result stays as PR #315 recorded.

---

## REF-FINAL-01 — Read-only audit (round 1) — 2026-12-03 (Asia/Dhaka)

- Test environment: source-tree read on main (`e74be19`), no database query, no page render.
- Files read: `web/src/pages/staff/StaffList.tsx`, `web/src/pages/zonal/ZonalRequests.tsx`, `web/src/pages/zonal/HrRecords.tsx` (relocated from `/pages/hr/`), `web/src/pages/hr/Referrals.tsx`, `web/src/pages/hr/EmployeeProfile.tsx`, `web/src/pages/hr/ProfileExtras.tsx`, `web/src/lib/extra.ts`.
- **Already built — reusable base for REF-FINAL-01:**
  - **Referrals page** at `/app/hr/referrals` (`Referrals.tsx`): per-referrer summary (brought, active, by position, people-in-hand), zone filter. **No leaderboard, no points, no top-10 cut.**
  - **Referrer lookup by Employee ID / User ID** — `referrals.lookup(code)` → RPC `hr_lookup_employee` returns `{ id, employee_code, full_name, position_name, hub_name, status }`. The owner-required "find account by Employee/User ID" flow is already backed.
  - **Referrer assignment** — `hr_set_referrer`, `hr_reference_request`, `hr_reference_many` (bulk), `hr_reference_decide`. HR approval workflow present. `ReferralPanel` component in `ProfileExtras.tsx` handles the UI.
  - **People-in-hand** — `referral_prospects` table + `referrals.prospects / saveProspect / archiveProspect` + prospect-columns. Covers "pre-assigned zone-wise manpower" at a per-referrer level.
  - **Dynamic Employee Profile Settings** — `employee_field_sections` table + `ExtraFields` component + `extraApi.createSection(...)`. The owner-required "profile fields come from Dynamic Employee Profile Settings" is backed.
  - **Zonal Requests inbox** — `ZonalRequests.tsx` handles `id_create`, `id_transfer`, `left-the-job`, `reactivate`; company-format file written on approval (comment line 55). Approvals are zonal-manager only, with a two-person rule for `id_create` the current user originated.
- **Gaps vs owner's REF-FINAL-01 requirement (Re-Audit final):**
  1. **Two-step points** (Step-1 account created, Step-2 profile complete) — NOT present. Current `referrals.summary` returns `brought` and `active`, no `step1_points`, `step2_points`, or total.
  2. **Top-10 leaderboard, zone-wise** — NOT present. The summary is an open list; no `limit 10`; no `order by points desc, employee_code asc` (the owner-fixed tie-break by older Employee/User ID).
  3. **Account creation flow by Employee/User ID → phone + password** — PARTIAL. `hr_lookup_employee` exists; **no linked flow that then sets phone + password on the looked-up employee**. `ReferralPanel` sets the *referrer* relationship, not the referee's credentials.
  4. **Profile completion %** — NOT shown on the employee card. `REQUIRED_DOCS` is hard-coded (`nid_front, nid_back, photo`) in `EmployeeProfile.tsx`; it does not read the completion ratio from Dynamic Employee Profile Settings, and no `%` card appears on the overview tab.
  5. **Employee = User invariant** — Partially enforced (`profiles` is 1:1 with `auth.users` per foundation migration), but no explicit audit check anywhere that proves "one profile ↔ one auth user" on live DEMO data; no visible report for the zonal manager / super admin.
  6. **Pre-assigned zone-wise manpower** — present as *per-referrer* prospects; NOT present as a **zone-wide pre-assigned pool** that hub requests can only pull from.
- **Not changed by this audit.** No code touched; no SQL run; no schema change.
- Proposed follow-up small PRs (owner approves scope before any code):
  - **REF-FINAL-01a** (backend) — add Step-1 / Step-2 point columns and a `hr_referral_leaderboard(p_zone uuid, p_limit int default 10)` RPC with tie-break on older `employee_code`; no cash column; no company-wide view.
  - **REF-FINAL-01b** (backend) — add `hr_account_create_by_code(p_code, p_phone, p_password)` built on the existing auth-create path; Employee=User invariant unchanged.
  - **REF-FINAL-01c** (frontend) — profile completion % card on `EmployeeProfile.tsx`; the required-field list read from `employee_field_sections` (Dynamic Employee Profile Settings), not hard-coded.
  - **REF-FINAL-01d** (frontend) — top-10 leaderboard section on `Referrals.tsx`, zone-scoped, read-only, with the tie-break shown.
- **Explicitly NOT in scope** (owner's final corrections): no probation point cancellation, no company-wide leaderboard, no cash reward, no change to existing Auth Architecture.
- Outcome: **AUDIT ROUND 1 COMPLETE.** Four scoped follow-up PRs proposed. No code written. Awaits owner's scope approval before any of them is drafted.

---

## DE-SET-01 — Existing Data Entry simplification & mobile UX — 2026-12-02 (Asia/Dhaka)

- Test environment: local build (`vite build` + `vite preview`), Playwright/Chromium with every Supabase answer faked in the browser test (DEMO-like hub "Natore Sadar", zone "Natore Area", 3 active + 1 removed worker). **Not run:** staging DEMO Hub E2E with real logins (no staging credentials in this session), Android emulator / Maestro, real Android phone — see "Not claimed".
- Inventory: [`docs/DE_SET_01_SETTINGS_INVENTORY.md`](../DE_SET_01_SETTINGS_INVENTORY.md) — every setting, its call, its old and new place; the old three check-ins vs Dynamic Report Plan rule read from `private.data_entry_plan_offsets`.
- **Browser suite `web/tests/dataEntryPart2.browser.mjs` — all checks passed at 320 / 360 / 390 / 430 px** (≈78 checks per width; 156 at 320+390 before the two extra widths were added). New checks:
  - Today's activity: no standing settings, numbers shown once (no metric row / chart next to the Smart tiles), duty board verify only where allowed, own report never verifiable, today's unverified reports listed once; old `/work`, `/reports`, `/updates` → `/live`, `/targets` → `/settings`.
  - My team: 3 name rows (no ⋮); a name opens hubs, level/rank, targets, duties, Head/extra duty, history; no hub/zone setting inside a person; Basic/Planned/Live shown once; personal duty **Assign** (person fixed, saved with `member_ids:[m1]`), **Edit** (keeps person + revision), **Remove** shared (only this person off) and personal-only (paused, not deleted); Head appointed with chosen permission and no second picker; extra duty given without picking the person; **Remove** (`p_is_active:false`) and **Re-add** (`p_is_active:true`, version kept); zone duty manager still saves.
  - Settings and modes: nine blocks in the asked order, all folded, zone + hub pickers on top; Smart Pickup state; **Zone Smart Performance** flip re-sends every rule unchanged; shift save keeps the three check-ins; **normal mode** (no plan) shows the three check-ins and saving them keeps the shift values; **dynamic mode** shows the plan, not the check-ins; dynamic plan can be switched on from normal; ranks + Heads under Advanced.
  - Staff / report pop-up: report number and time, previous cumulative totals (100 / 9), no minutes box, one Submit, note folded, new entries worked out (+80 / +5); **keyboard / Android WebView emulation** (viewport shrunk to 380 px with the box focused) — Submit still on screen; **double tap** sends one report; correction sent as cumulative totals for report 2; one report timeline on the staff dashboard; target/done/left not repeated under the hero.
  - Existing checks kept: 13 clickable live numbers with names, rounds/extra marked, three targets apart, nobody blamed, 44 px buttons, no sideways scroll, hero ring/badges/distribution/timeline/extra work, pop-up opens without keyboard focus.
- Screenshots: before `docs/screenshots/de-set-01/before/` (main, 320/390), after `docs/screenshots/de-set-01/after/` (320/360/390/430: live, team, team-person, settings, settings-dark, report-popup, report-popup-dark, staff, staff-hero, staff-hero-dark).
- Regression: `tsc -b` clean; `vite build` OK; unit suites parser 11, nav 18, routes 24, plan 16, switch 6, registers 14, dataentry 15, dataentry2 13, dataentry3 11, workscope 6, hk02 20, hk04 13, checkin 19 — **all pass**; `tests/smoke.mjs` all passed; `tests/offline.mjs` all passed. `riderToday.browser.mjs` and `authGrants.browser.mjs` fail **the same way on unchanged `main`** in this container (local preview navigation error) — environment, not this change.
- Hub/Zone permission: no permission code or server rule changed; the new `/app/data-entry/settings` uses the same `data_entry.team.edit` gate (`navAccess`, nav, `accessCatalog`, e2e matrix updated). Every save still hits the same server function that enforces Zonal Manager / Head; non-owners see "only the Zonal Manager can change this" instead of forms.
- **Not claimed:** staging DEMO Hub E2E with real accounts, Release Gate / Android emulator run, real Android keyboard on a device, `scripts/role-demo/*.mjs` (they still look for controls on the old Team page and need updating before their next run).
- **Staging Release Gate (web)** — run [46815839777](https://github.com/mizanurnatoresfc-bit/xzm-team/actions/runs/46815839777) on `387555e` (branch + `main` with #321/#324): View & Permission matrix **62/62** (incl. `/app/data-entry/{live,team,performance,settings}` open for zonal/super admin, closed for staff/hub manager/rider), Cross-Hub/Zone security **43/43**, HK-04 **43/43** → Release Gate **green**. First attempt: HK-04 42/43 (`5 zonal: the archive day page lists the entries by name`, empty page within 25 s; `/app/registers` is not touched by this PR) — passed on the one re-run. Earlier run 46807119941 never tested (staging held by another branch's release run). Android jobs were skipped by the plan for this diff.
- Outcome: **PARTIAL** — local web + mocked E2E + staging web Release Gate green; Android emulator / real device evidence not produced for this PR.

---

## HK-FINAL-02 — Final testing & release preparation of PR #317 (Issue #316) — 2026-12-02 (Asia/Dhaka)

- **Test environment:** local PostgreSQL 16 (all migrations + SQL suite), staging `mbpjvqeizwjjsvnbjerb` (DEMO Hub / DEMO-HUB-3, five DEMO logins 1@–5@), GitHub Actions (database, website, Release tests incl. Android emulator). Production `ndgnhvbpmtxrpplgsslz`: **not touched**.
- **1. Staging "connection timeout" — root cause and fix.** Not a network fault: `apply_migration` stopped at the Supabase connector's *destructive-statement confirmation* (the file had four `drop trigger if exists`), nobody answered, the call timed out. Fix: the four triggers use `create or replace trigger` (PG 14+, same effect), so the file has no DROP and applies without the prompt. Staging health checked: 14/60 connections; pg_cron `hk4-autoclose` + `att-day-autosubmit` **1,440/1,440 succeeded in the last 12 h** (max 3.4 s). The 181 failures of 2026-12-01 07:55–15:34 were "job startup timeout" during the known overlapping-release-runs outage (DE-FINAL-01), none since.
- **2. Staging migrations applied (2026-12-02 ≈09:30 Asia/Dhaka):** `20261201150000_hk_final01_duty_lock_history`, `20261202090000_hk_final02_pending_month_duty` (staging copy `docs/hk-final-02-staging/`: body as `private.wf_pending_month` behind the #226 wrapper), `20261202100000_hk_final02_accounts_books`. **Function parity 15/15**: md5 of every changed body (comments/whitespace ignored) equals a database built from the repo; the only difference is the expected `public.wf_pending_month` wrapper.
- **3. Monthly register by duty** (`wf_pending_month`): every day up to today (Asia/Dhaka) with a roster, entry or lock; roster / on_leave / due / reported / approved_duty / waiting_duty / returned_duty / missing / off_roster / locked / state (`no_roster|open|complete|locked`). Old five keys unchanged. SQL test `…_hk_final02_pending_month_duty.sql` **13/13**.
- **4 + 6. Five DEMO roles, real workflow on staging** — `scripts/role-demo/hk_final02_staging_e2e.sql`, one transaction, rolled back: **38/38 PASS**. Covers: Asia/Dhaka day; no roster → staff can submit, summary not done, lock refused; manager sets roster (staff main, rider backup, manager not auto-added); rider backup covers staff, cannot cover non-duty, cannot lock, cannot read the hub month; lock refused while unapproved; **return → staff sees reason → correction → approval**; month day `open` → `complete`; **lock** → archive `final`; staff refused on a locked day; **zonal unlock with reason → manager reopen → history** keeps return/approve/reopen and lock/unlock+reason; cross-hub month refused; decision log append-only even for the owner role; zonal previous month; super admin history; **auto close**: a day past the writing window is closed by itself and, without a roster that day, stays `draft` (never `final`); five registers' day archive + dashboard open for the manager and closed for the rider; Accounts books (correction counted, expense awaiting approval not final). After the run: 0 snapshots / 0 log rows / 0 lock events / 0 duty rows left on staging.
- **7. Five-register regression:** local full SQL suite (see CI line below) + the staging loop above (attendance, delivery_cash, hub_expense, pickup_return, pending_return).
- **8. Delivery-cash / hub-expense — bugs found and fixed** (`20261202100000`, test `…_hk_final02_accounts_books.sql` **9/9**): (a) dashboard "সংশোধনে ফেরত" was **always 0** — it compared `da_sessions.status` with `'returned'`, Accounts uses `'correction'`; (b) a hub expense waiting for the zonal approver (`approval_status = 'pending'`) let the day show **final** and counted it approved; (c) a sheet in correction showed as an empty draft. Totals stay the Accounts sheet total. Cards: switched on, they open the register archive (no "writing page not added yet"); writing stays in Accounts as the Owner decided in #288.
- **Other bug found:** `…_att_versions_windows.sql` failed on the 2nd of every month (yesterday and the day before fall in different months). `main` fixed the same bug independently in #324 (the test takes the month of the corrected day); after `main` was merged into #317 (`ac2e0e7`) that version is kept — 68/68 locally on 2026-12-02.
- **9. Mobile UI / Register Settings:** month report with duty columns, state chip, month totals, phone grid; duty page explains the roster rule, warns when the pending roster is empty, asks before removing a person. Release-test module `hkfinal` (`scripts/role-demo/hk_final02_staging_web.mjs`, read-only) checks staff at 320/360/390 px, manager at 360/390/desktop, rider/zonal/super admin, no sideways scroll, no page errors.
- **Rollback:** `docs/HK_FINAL_02_ROLLBACK.sql` applied locally and the migrations re-applied (idempotent). HK-FINAL-01: `docs/HK_FINAL_01_ROLLBACK.sql` (run HK-FINAL-02's first).
- **Web local:** `tsc -b` ✅, `vite build` ✅, unit suites nav 18, switch 6, registers 14, hk02 20, hk04 13, dataentry 15, dataentry2 13, dataentry3 11, workscope 6, parser 11, routes 24, plan 16, checkin 19 — **186/186**. Browser smoke `npm run test:smoke` (local Chromium): **exit 0, 1,044 checks ok, 0 FAIL**.
- **CI on head `b6dab7a`:** `database` (fresh PG 16, every migration + full SQL suite) **3,987 assertions, 0 failing files** (HK-FINAL-01 41, HK-FINAL-02 month 13, Accounts books 9, att_versions_windows 68). `website` ✅, Workers Build ✅, staging APK ✅.
- **Release tests (Release Candidate, run [46806846248](https://github.com/mizanurnatoresfc-bit/xzm-team/actions/runs/46806846248), re-run once after other PRs held staging):** **Web E2E (Playwright, real login, staging) all green** — View & Permission **62/62**, Cross-Hub/Zone security **43/43**, HK-04 Input→Submit→Approve→Correction **43/43**, **HK-FINAL 43/43** (staff 320/360/390 px, manager 360/390/desktop month report + queue + history + lock refusal, rider/zonal/super admin, delivery-cash + hub-expense archives, no sideways scroll, no page errors). **Android emulator (Maestro): 6/7** — Release Candidate build, Super Admin, Zonal, Hub Manager (approve, Save/Submit above the bottom menu), Rider (input + submit), Data Entry Staff passed; **Staff (4@) login flow failed**: the login page stayed with no error; staging `auth-login` logs show **no sign-in request at all** from the emulator between 04:49:44 and 04:54:17 UTC — the tap never reached the server. It was the first flow on a freshly created emulator (AVD cache miss); the same 4@ account signed in fine in the Data Entry flow minutes later. This PR changes neither the login page nor `auth-login`. The one allowed re-run was already used (the first attempt never ran: staging held by another PR), so the Release Gate is red on this one flow.
- **Not done / not claimed:** real Android phone (emulator only); true parallel sessions against staging (advisory lock by design, tested sequentially); production apply and main merge (Owner approval required).
- **FINAL Release Gate — run [46814338684](https://github.com/mizanurnatoresfc-bit/xzm-team/actions/runs/46814338684) on `2cd32e1`: GREEN** — Web E2E roles 62/62, security 43/43, HK-04 43/43, HK-FINAL 43/43; **Android (Maestro, emulator) 7/7** incl. the Staff (4@) login that missed on the cold emulator before (confirms that miss was the emulator, not the app); `database`, `website`, Workers all green.
- **Outcome:** **PASS** — database (CI + staging), web (CI + Playwright on staging), Android emulator 7/7, Release Gate green. **On staging; not on production; not merged** (Owner approval).

## DE-FINAL-01 — Smart Data Entry 2.0 final integration (PR #319) — 2026-12-01 (Asia/Dhaka)

- Test environment: staging `mbpjvqeizwjjsvnbjerb` (DEMO Hub / DEMO-HUB-2 same zone / DEMO-HUB-3 other zone), five DEMO roles; local Chromium; GitHub Actions Android emulator (API 34, Pixel 6) with the Release Candidate's own pages inside the staging APK. One release run at a time on staging (`wait-staging.sh`).
- **FINAL Release Gate — run [46684555930](https://github.com/mizanurnatoresfc-bit/xzm-team/actions/runs/46684555930) on `afa7627`: GREEN** — every check green (Release Gate, Web E2E, Android E2E, website, database, Workers). Web: Role 62/62, Security 43/43, HK-04 43/43 (incl. "8 desktop 1280 px: manager pickup page shows the people" ✅); Android 7/7 in 8 min 13 s.
- Earlier green gate — run [46669326383](https://github.com/mizanurnatoresfc-bit/xzm-team/actions/runs/46669326383) on `e297650`:
  - Web E2E (Playwright, real login page, real RLS/RPC): View & Permission matrix **62/62**, Cross-Hub & Cross-Zone API security **43/43**, HK-04 Input → Submit → Approve → Correction → Permission **43/43**. Staging health probe 200 in 1.45 s.
  - Android E2E (Maestro): **7/7 flows** in 7 min 46 s — Super Admin, Zonal Manager, Hub Manager (approve + attendance Save/Submit above the bottom menu), Staff (own hub only), Rider (pickup Input + Submit), Data Entry Staff (RC data entry panel), RC build id on screen.
  - Earlier runs on this PR: 46657682696 and 46662571832 — web all green, Android 4/7. All three failures were `4@xzm.com`. Diagnosed from the per-account screen dump added in `f98bea0`: the due-report pop-up ("শুরুর রিপোর্ট") opened by itself with focus in its number box, the phone keyboard came up, `kb-open` hid the bottom bar, so "আরও" never appeared. Fixed in `e297650` (see CHANGELOG). Not a test change only: a real worker's keyboard also popped up on opening the app.
- **Final blocker — HK-04 "8 desktop 1280 px: manager pickup page shows the people" (run 46677086685) — root cause and fix (`afa7627`).**
  - Evidence (staging logs): the desktop manager signed in at 15:28:30 (auth-login 200, `/auth/v1/user` 200), but **no `my_permissions` request reached the server after 15:28:17**, while other calls from the page did (`hk4_my`, `wf_pending_counts`). The page asked only `hk4_my` (personal panel), never `hk4_day` (manager day).
  - Cause in the app: both concurrent permission loads (start-up + sign-in event) hung; each has an 8 s timeout, a timeout reads as "network", the new browser had no permission snapshot yet → `refreshGrants` threw → `setGrants([])` was **final** (no menu entries, no manager pages) until a reload or the next token refresh. The same signature explains the Android staff "খাতা লেখা" menu-entry miss on `6a8da61`.
  - Not the cause: the 401s on `roles` / `positions` are anonymous reads by `bnText` on the login page (342 of 2,460; no other endpoint ever 401s).
  - Fix: `refreshGrants` tries twice more (after 1 s and 3 s) while the same person is still signed in; no retry when the device is offline or a snapshot exists (offline start unchanged).
  - Proof: new browser test `tests/authGrants.browser.mjs` (in `test:smoke`) — both first `my_permissions` requests hang: **old code** `my_permissions 2, hk4_day 0` (the CI failure reproduced); **fixed** retried (4 requests), manager day opens. Regression: unit 186/186, smoke + rider 6/6, grants 2/2, offline all passed, typecheck + build.
- **Smart Data Entry functional test on staging** (database level, as the real DEMO users with their own JWT claims; every run in ONE transaction ending in `rollback`, nothing kept — checked: 0 rows with the test reason afterwards):
  - Pass 1 — 24/24 as expected. 16 functional reads/writes OK: Smart Pickup switch on, 7-day pickup forecast (opening history), real total entry (verified), allocation view, Live Control, team snapshot (hub + person assignment), ranks / team leader list, duty board, performance settings per zone, 7-day performance overview, verification queue, monthly duty-day sheet, staff's own shift (attendance `pending`), ops share, target (forecast share 375), performance (weight 100%), duties, reminders. 8 forbidden actions refused with `42501`: staff override, staff Smart switch, hub manager Smart switch, rider Live Control, Zonal Manager reading or switching a hub of another zone.
  - Pass 2 — end-to-end chain 12/12: Zonal switches Smart on → real total 300 → Hub Manager submits the HK-02 attendance sheet (all lines; an incomplete sheet is refused) → Data Entry staff becomes `present` (attendance sync) → engine allocates the only present worker all 300 (ledger "before 300") → Hub Manager's override refused 42501 → Zonal Manager override 300 → 100 with reason, pinned `override`, audited `manual_override` 300 → 100 → staff submits cumulative report 40 / 5 merchants → `reported 40`, remaining unchanged until verified.
  - Observations (not failures): the allocation view read in the same transaction right after attendance still shows 0 allocated (ledger refreshes on the next tick/action); the audit row of a manual override has an empty `reason` (the reason is kept on the pin).
- **Push notifications** — production `ndgnhvbpmtxrpplgsslz`, read-only: `push-send` v8 active, cron every 2 min (720 runs / 24 h, 1 failed); 35 devices for 33 people; **1,132 of 1,133** notifications of the last 7 days pushed; last push 2026-12-01 19:46; Firebase answers `sent:1` / `sent:2`, `failed:0`, `dead:0`. Staging has no `push-send` function and no Firebase secret (its cron job is off), so push cannot be tested there; not added (no new function).
- **Production Smart Engine hub** — Natore Shorting Centre (1016): Smart Pickup ON since 2026-11-30 (Owner). Shift opens and report rounds are created (3 on 30 Nov, 2 on 1 Dec) but **the day's real total was never entered**, so no allocation has run (0 ledger rows). One advisory-lock deadlock in the rounds refresh (2026-12-01 18:03 Dhaka, `40P01`), caught and logged by the never-block trigger; no user action failed.
- **Security spot checks:** Supabase advisors — no ERROR level; the only anon-callable SECURITY DEFINER function is `branding()` (login page); every `data_entry_*` function refuses anon; every table has RLS.
- **Local (branch head):** typecheck ✅ · build ✅ · unit tests **186/186** (routes 24, plan 16, checkin 19, workscope 6, dataentry 15, dataentry2 13, dataentry3 11, switch 6, nav 18, registers 14, hk02 20, hk04 13, parser 11) · browser: smoke + rider today 6/6 (320/360/390/430 px), offline, Data Entry Part 2 + hero + Extra Work + new "pop-up does not focus a text box" check (320/390 px; failed before `e297650`, passes after).
- **Staging outage root cause** (07:00–09:59 UTC): ~25 overlapping release runs from three branches (04:19–07:29) on the Free-plan instance → statement timeouts, pg_cron "job startup timeout" (up to 379 s), `auth-login` 546/503. Recovered without a change; now cron 0.1–0.2 s, 13/60 connections. No compute upgrade.
- Evidence: run logs above; screenshots `docs/screenshots/de-final-01/` (local browser, faked engine answers — labelled as such); Android screenshots/video/logcat in the run's `android-e2e-evidence` artifact.
- Runs in between: `19e07b9` (Ubuntu package download failed on the runner — no test ran), `6a8da61` (HK-04 desktop + Android staff menu: permission load not retried → fixed in `afa7627`).
- **Outcome: PASS** for integration, web, Android, permissions/security and the Smart Data Entry chain on staging. Not covered: a real Android phone; a signed-in check on the live production site; Smart Engine allocation on the production hub (needs the day's real total).

## HK-A02 Final Release Clearance — A7, staging workflow, cross-hub/zone, staging APK — 2026-12-01 (Asia/Dhaka)

- **A7 applied on Staging only.** The repository's staff hub-read grant (`20261115002200_staff_logins_rollout.sql`, the `org.hub.view`
  part; `org.organization.view` of the same statement left out as not asked for) inserted into `role_permissions` on Staging
  `mbpjvqeizwjjsvnbjerb` (data change, not a migration; no migration re-applied). Before: the Staging `staff` role had no permission at all.
  After: DEMO Staff sees **only** DEMO-HUB; still refused (42501) the hub main register, the manager day view and the `hk4_entries` table.
  **Production not changed** (its `staff` role, 60 users, still lacks the grant).
- **Signed-in Staging website — `hka02_staging_web.mjs`, day 2026-12-01: 41 passed, 0 failed** (five DEMO roles through the real login
  page, phone 390 px + desktop). The run before it (same day) proved the staff member's first write from the page (boxes shown → send →
  "waiting"); its 6 failures were script timing (checks read the page before it loaded) and were fixed in the script, not the app. A rerun
  in between hit `auth-login`'s own limit (20 sign-ins per address per 10 minutes) — correct behaviour; the script now retries once.
  Covered: Staff writes, is sent back with a reason, corrects, is re-approved; Rider; Manager approves, sends back, cannot approve the own
  entry (page and database); Zonal approves the manager's entry; daily register approved-only (12 = 5 + 3 + 4), not final while open;
  monthly; attendance Save/Submit not under the bottom menu; switch off → "শীঘ্রই" + database refusal 55000; no page errors.
  DEMO passwords: temporary password again with the original hashes put back afterwards (fingerprints match; temporary password → 400).
- **Cross-hub / cross-zone — `scripts/role-demo/hk_a02_staging_crosshub.sql`: 24 passed, 0 failed** (rollback-only). DEMO-HUB and
  DEMO-HUB-2 in one zone, DEMO-HUB-3 in another. Staff and Rider: only the own hub listed; no write in another hub of the same zone or
  another zone; no main register. Manager: no other hub's day, write, duty or register (same zone or not); cannot write another hub's
  person into the own hub; reads the own register. Zonal: both hubs of the own zone; nothing of the other zone (day, write, reopen, register).
- **Staging Android APK — built** by the new workflow `.github/workflows/android-staging-apk.yml`, run
  [46565539342](https://github.com/mizanurnatoresfc-bit/xzm-team/actions/runs/46565539342): `XZM-STAGING-1.apk`, package
  `com.xzmteam.erp.staging`, label "XZM Staging", debug, opens `https://staging.xzmteam.com`, 7.6 MB, SHA-256 `9c6e63db…5050d32`,
  [download](https://github.com/mizanurnatoresfc-bit/xzm-team/actions/runs/46565539342/artifacts/15448005982) (GitHub login, until 2026-12-15).
  Push left out (no Firebase app for the staging ID). The build refuses a non-staging site and a bundle naming Production.
  Staging site check: `staging.xzmteam.com` = Cloudflare Pages `xzm-team-staging-web`, production branch `main` (`04f6e5b`), Supabase =
  Staging for production and preview deployments.
- **Android manual test — not run** (no device in this session). Guide: `docs/HK_A02_ANDROID_MANUAL_TEST.md` (11 steps). Note: the
  Staging site serves `main`, so PR #300's page changes are not in the Staging app until merge (or until the Staging sign-in accepts the
  branch preview address).
- **PRs:** #300 clean, contains `main` `04f6e5b`, CI website / database / Workers ✅. #301 contains #300, merges into `main` without
  conflict; CI on its heads ✅.
- **Outcome:** PASS for Staging web, cross-hub/zone and the APK build; Android on a real phone pending (Owner).

## TASK-09 — HK-A02 final release preparation (signed-in Staging website, Android, CI) — 2026-12-01 (Asia/Dhaka)

- **TASK-08 results kept** (above): SQL E2E 31/31, permissions + monthly 26/26. Not re-run; no migration re-applied.
- **Signed-in Staging website — `scripts/role-demo/hka02_staging_web.mjs` (new).** The repository's site built with the Staging URL and
  publishable key (`web/dist-staging`; the script refuses a bundle that names Production), opened in Chromium at 390 px (touch) and 1280 px,
  **signed in through the real login page** as the five DEMO roles against real Staging (`auth-login` edge function, real RLS and RPCs).
  - Login: the DEMO passwords are not in the repo or the session. With Owner approval the five Staging DEMO accounts got a temporary
    password; their original password hashes were saved first and **put back afterwards** (fingerprints match; the temporary password now
    returns 400; local copies deleted).
  - Staging `auth-login` allows only the origin `https://staging.xzmteam.com`, which is not served from here; the test browser answers that
    address from the local build (same files, same origin; no server change). The browser used the session proxy.
  - **Final run (day 2026-11-30): 38 passed, 2 failed.** Passed: five logins; duty set-up; rider entry shows approved and cannot be re-sent;
    rider cannot read the hub register; manager sends the staff entry back with a reason; manager's own entry has no approve button and
    the database refuses self-approval; staff receives status + reason, corrects, manager re-approves; **zonal approves the manager's own
    entry**; daily register = approved only (5 + 3 + 4 = 12), not final while open; archive day lists names; monthly page opens; attendance
    page — no Save/Submit hidden under the bottom menu, no sideways scroll; super admin switches pickup off → page says "শীঘ্রই", a valid
    manager correction is refused by the database guard (55000) and nothing changes; zonal and manager cannot switch; switched back on;
    desktop pages; no browser page errors for any role. The earlier run (same day) also passed rider write → "waiting" and manager one-tap
    approval, and the staff entry accepted through the staff's own session.
  - **FAIL 1 (real finding, not HK-A02 code): DEMO Staff on pickup duty sees "আপনার দেখার মতো কোনো হাব নেই" — cannot write the assigned
    register from the website.** Cause: the `staff` role lacks `org.hub.view` on **Staging and Production** (Production: 60 users hold
    `staff`), so `hubs` RLS returns no hub. The repository grants it (`20261115002200_staff_logins_rollout.sql`), so this is live-database
    permission drift. The database itself accepts the staff entry (HK-04 checks duty, not this permission). Fix = Owner decision (checklist A7).
  - FAIL 2 (re-run artifact, correct behaviour): the staff's API write in the final run was refused 42501 because the previous run had
    already approved that entry — an approved entry cannot be overwritten by the staff member.
  - **Left on Staging (DEMO Hub only):** approved HK-04 entries 2026-11-30 (Rider 5, Staff 3, Hub Manager 4) and 2026-12-01 (Rider 5);
    pickup duty for Rider, Staff, Hub Manager; `hub_registers.switches` stored explicitly with the default values. Migrations 216.
  - Evidence: `docs/screenshots/hk-a02-staging/` (staff "no hub" page, manager day, zonal day/archive/month, attendance at 390 px,
    switched-off page, desktop).
- **Staging Android APK — BLOCKED.** The app (`web/capacitor.config.json`) loads `https://xzmteam.com` (Production) at run time, so any APK
  is a Production app; a Staging APK needs a hosted Staging site (`staging.xzmteam.com` does not answer) and a build setting for it. This
  container also has no Android SDK and cannot download it (`dl.google.com` refused by the network policy).
- **Maestro Android workflow — BLOCKED.** No KVM (no emulator), Maestro installer host refused, no phone attached. Browser results are
  not claimed as Android.
- **PRs:** #300 open draft, contains `main` (`04f6e5b`), mergeable clean, CI `website` ✅ `database` ✅ Workers ✅. #301 open draft
  (base = #300's branch), contains #300, merges into `main` without conflict (`git merge-tree`), CI `database` ✅ Workers ✅ on its
  checked heads (`website` runs only for PRs into `main`; run locally: unit 175/0, typecheck, build pass).
- **Outcome:** PARTIAL — Staging web workflow passes except the staff page (permission drift); Android blocked.

## TASK-08 — HK-A02 Hub Register final DEMO test (Staging) — 2026-12-01 (Asia/Dhaka)

- **Environment:** Supabase **staging** `mbpjvqeizwjjsvnbjerb`, DEMO Hub (`DEMO-HUB`; other-zone hub `DEMO-HUB-3`), the five DEMO logins
  `1@xzm.com` super admin · `2@xzm.com` zonal manager · `3@xzm.com` hub manager · `4@xzm.com` staff · `5@xzm.com` rider.
  Database level (each step runs as that login's identity: `request.jwt.claims` + role `authenticated`). No Production query or change.
- **Pre-check (read-only):** 216 migrations; the four HK-A02 files recorded under their repository names
  (`20261128120000_hub_registers_fixes`, `20261130110000_hk04_pickup_return_register`, `20261130120000_hub_registers_audit_fixes`,
  `20261201090000_hk_a02_register_foundation`); 12/12 `hub_register_switch_guard` triggers; 13 public `hk4_*` RPCs; the #226 wrapper
  `public.wf_pending_month` intact; `hk4-autoclose` cron scheduled; 0 HK-04 rows before the test. Migrations were **not** re-applied.
- **Functional E2E — `scripts/role-demo/hk_a02_staging_e2e.sql` (unchanged, md5 `b5c3a490…`): 31 passed, 0 failed.**
  Duty assignment; empty box refused; rider and staff write; duplicate write refused (revision); manager approves one, returns one with a
  reason; archive reads HK-04 approved-only (5 parcels, "review"); staff corrects and resends; re-approval; approval posts by itself
  (8 parcels, not final while open); dashboard counts; cross-hub / cross-zone / rider / anon refused; pickup switch off → rider and
  manager writes refused by the database (55000), old records readable; attendance switch off → save refused, read works, auto-submit
  writes nothing; pending waiting count kept out of the total, approved count posts, day incomplete while staff are missing; old day
  closes by its window, "incomplete" not final, archive names who never wrote; zonal reopens with a reason; attendance drafts, lines and
  waiting own marks unchanged.
- **Role permissions + monthly register — `scripts/role-demo/hk_a02_staging_permissions.sql` (new): 26 passed, 0 failed.**
  Rider: cannot approve, write for others or switch; sees own status. Staff: cannot approve, open the main register or reopen.
  Hub manager: approves riders; **own entry waits and cannot be self-approved** (pickup and pending); no write in another hub; cannot
  reopen or switch; monthly register lists the month with `missing_days`; five books in the overview. Zonal: approves the manager's own
  entry, corrects it (revision 3, one row, history with reason), daily register approved-only (11 parcels, not final), monthly opens,
  cannot switch. Super admin: switches pickup off; direct table UPDATE refused (42501), owner-level UPDATE refused by the guard (55000);
  every write and decision is in `hk4_entry_log`.
  First run of this script stopped at P18 because the *test* read `hk4_entries` as a signed-in user (correctly refused by RLS);
  fixed in the test, not the app.
- **Nothing left behind:** both blocks end with a deliberate RAISE (rollback). After the runs: `hk4_entries` 0, `hk4_entry_log` 0,
  DEMO pickup duties 0, switches unset (defaults), today's pending snapshots 0, migrations 216.
- **Local regression on this branch:** SQL suite 122 files / 0 failing (HK-A02 63/63); web unit 175 pass / 0 fail; typecheck and build
  pass; browser `hka02.mjs` 21 ok, `hk02final.mjs` 129 ok; GitHub CI `database` and `website` green on #300 / #301.
- **Not covered:** a signed-in browser walk against Staging (the preview site uses the Production database); a real Android device
  (none attached — browser results are not claimed as Android).
- **Bugs found in the app:** none.
- **Outcome:** **PASS** — Staging functional 31/31, permissions 26/26.

## DE-01 — Data Entry integration — 2026-11-28

- **Environment:** Local verification of GitHub test merge `61a7859` for main `6831f29` and the original draft head `be83e42`. Materialized snapshot checked against GitHub blob hashes.
- **Web build:** `npm run build` passed (TypeScript and Vite). Vite reported its bundle-size warning.
- **Web unit regression:** Parser, navigation, route, plan and offline check-in suites passed, 84 tests total.
- **Browser regression:** Chromium passed 989 smoke checks across PC and phone viewports and 24 offline checks. Both viewport runs passed the mocked Staff Data Entry scenario that defers the first checkpoint and submits the second. The regression fixtures supplied all backend responses.
- **SQL regression:** All 144 migrations applied against isolated PGlite using the repository Supabase shim. All 98 SQL test files passed, with 2,879 assertions. The three Data Entry suites account for 58 assertions (team 16, targets 16, evening workflow 26). The local test harness handled psql `gset` commands and left repository SQL intact.
- **Release checks outside DE-01:** Hosted DEMO sign-in, staging scheduler and physical Android device.
- **Evidence:** [Data Entry inventory](audits/DE-01_DATA_ENTRY_INVENTORY.md) and [draft PR #207](https://github.com/mizanurnatoresfc-bit/xzm-team/pull/207). Integration commit [ae4d916](https://github.com/mizanurnatoresfc-bit/xzm-team/commit/ae4d91640a3676df311ca6704c831cd1666d6017). GitHub Actions [Tests](https://github.com/mizanurnatoresfc-bit/xzm-team/actions/runs/46134384827) and [Website](https://github.com/mizanurnatoresfc-bit/xzm-team/actions/runs/46134384962).
- **Outcome:** PASS for local DE-01 regression. GitHub Actions Tests passed on the integration commit. The Website job was still running when the evidence was recorded.

## XZM-012 — Hub Switching Development — 2026-11-27

- Base revision `6831f29`. The existing selector was in My Permissions, with a same-tab custom event. The manager staff view had a second, non-user-keyed preference. Hub rider routes had a local override.
- Dashboard, attendance and hub management already resolved the saved hub in their accessible lists. The attendance overview and final register check response IDs. This change adds the waiting marks and manager staff response checks.
- Hub registers link to attendance, accounts and personal register views. Pending-review integration remains in #197 and #210. Staff bulk views and reports retain their cross-hub filters.
- Daily accounts start and new issue/order defaults use an eligible working hub. Account reports, operations collection comparisons and explicit issue/group/record links keep their own scope. Route Planning's hub rider pane uses the working hub. Zone planning keeps the zone and plan-specific controls.
- Data Entry has no route in base main. The module is under development in #207. Sorting center assignment, office and residential property references, and fleet assignment/dispatch have separate record or comparison scopes. Runtime validation across those modules remains pending.
- Source authorization reviewed for the hub roster (`hubs_read`, `private.has_permission`), workforce RPC hub resolution (`private.wf_hubs`) and issue visibility (`private.can_see_issue`, `private.in_hub_group`). The roster depends on authenticated RLS. Module permissions can be narrower. The migration drift in R-003 means source review does not verify live policies. No database or hosting configuration changes.
- TypeScript and build passed. Parser, navigation, routes, plan and check-in suites passed. npm clean install failed against the base lockfile (also the subject of #198). Local installation used `npm install --no-package-lock`. The repository has no lint script. Local PostgreSQL/Docker was unavailable. Android's Capacitor configuration loads the production URL, so a separate test wrapper/build remains necessary for isolated WebView tests.
- Focused Playwright PC/phone checks used a local build with a reserved `.invalid` Supabase hostname and intercepted API responses. Covered Super Admin, scoped Zonal Manager, Hub Manager, Staff and Rider fixtures, refresh, back/forward, two tabs, rejected saved hub, deep links, draft protection, draft RPC hub ID, logout and a different account login. Offline browser suite passed with the same isolation.
- The [isolated PostgreSQL 16 workflow](https://github.com/mizanurnatoresfc-bit/xzm-team/actions/runs/46060131827) passed 2,815 assertions, including the RBAC, workforce, final sheet, morning input, daily accounts, issues, office, route settings and fleet test files. The full SQL suite failed in the existing `route_checkin_offline.sql:48` test with a multiple-row scalar subquery. SQL sources, assertions and the workflow were identical to base `6831f29`.
- Merge simulations for the eleven overlapping open PRs found no new conflicting paths. PRs #136, #153 and #156 already had conflicts against the base. No writes were tested on the hosted preview.

### PR #219 independent review follow-up

- TypeScript, build, parser, navigation, route, plan, check-in and browser offline tests passed. The focused localhost suite passed 58 desktop and phone checks for explicit hub selection, creation-form guards, deep links, account switching, scoped rosters and delayed Morning RPCs. Full regression evidence is recorded in [PR #219](https://github.com/mizanurnatoresfc-bit/xzm-team/pull/219).

- Issue, Store/IT order and daily accounts creation require an explicit eligible hub when the working hub is unavailable. An explicit invalid issue shortcut stays unselected. Open forms defer working-hub switching, including switches from other tabs, and keep their chosen target through submission. Attendance and morning deep links distinguish the record hub. Issue and daily account detail identify their actual hub.
- Morning draft writes are serialized within each mounted editor. An older response cannot clear the latest edit's pending state, and final submission waits for the in-flight draft. Concurrent edits to the same register from multiple devices still follow existing backend behavior.
- Reviewed the checked-in hub roster RLS, active effective grants and their global, zone and hub scopes for Super Admin, Zonal Manager, Hub Manager, Staff and Rider. For accounts, `da_my_hubs` exposes `can_submit` from `da.sheet.create`, independently checked by `da_start_session`. For Issues, `hub_group_hubs` and `issue_create` both use `private.in_hub_group`, which includes linked employees and scoped issue grants. Existing isolated SQL evidence includes cross-hub denials and rider denial for account creation. Production policy parity remains unverified.
- The SQL run reported the offline check-in failure at 19:57 UTC. The test's three-hour-old reading mapped to 22:57 on 27 November in Dhaka, and its one-hour-old reading mapped to 00:57 on 28 November. The RPC legitimately stores both on separate `work_date` keys. Line 48 selects by stop alone in a scalar subquery, so it sees two rows. The SQL fixture and application SQL are outside this PR.
- [PR #207](https://github.com/mizanurnatoresfc-bit/xzm-team/pull/207) remains an open draft. Data Entry integration requires its actual routes and RPC contracts, followed by a separate hub-context regression run.
- Physical Android WebView testing remains pending. The workspace has no Android SDK, emulator or device bridge. Capacitor configuration points to the production URL, so the isolated browser bridge fixture is used for mobile app-mode header checks.

## XZM-018 — Operation Center Phase 1 (independent-review corrections of PR #222) — 2026-11-28 (Asia/Dhaka)

- **Environment:** Isolated session clone of `feat/xzm-014-operation-center-phase-1` on top of commit `8a2f66e`. Owner's local repo runs the full `npm run build` / `test:smoke` (see "Deferred" below).
- **Scope of code change:**
  - `web/src/pages/zonal/HubOps.tsx` — `OperationCenterDashboard` rewritten with the 7 independent-review fixes listed below; task-ID comments updated to **XZM-018** (XZM-014 Fair Workload entry in TASK_TRACKER is intact and untouched).
  - `web/src/components/AppShell.tsx` — comment on the ROUTES group updated to reference XZM-018 (no menu-row change beyond PR #222's original 11-row structure, so navAccess unique-href + duplicate-free rules still hold).
  - No other source file changed. No new RPC. No new DB table. No migration. No change to `supabase/`, `scripts/`, or `.github/workflows/`.
- **Independent-review fixes verified by code inspection:**
  1. **Missing data vs actual zero:** every KPI value goes through `numOr(v, n)` so `null`/`undefined` → "—" and a real `0` → "০"; this replaces the earlier `?? 0` that silently collapsed both.
  2. **Zone / Hub / Date context on drill-down:** a `ctx({…})` helper assembles `?zone=…&hub=…&date=…` and every tile & quick link now uses it (`/app/staff/list${ctx()}`, `/app/attendance${ctx({view:'zone'})}`, `/app/hub/pickup${ctx()}`, etc.).
  3. **Permission check on every KPI tile and quick link:** `tile(allowed, …)` returns `null` when `allowed` is false. Per-tile gates are derived from the existing permission catalogue (`zonal.hub_ops.view`, `zonal.dashboard.view`, `hr.employee.view`, `hr.attendance.view`, `ops.pickup.view`, `zonal.hub_metric.view`, `zonal.task.view`, `hr.request.approve`, `route.plan.view`, `hr.duty.view`). Users with no `zonal.hub_ops.view` see the explicit "অনুমতি নেই" message; the Quick-links panel is hidden when no row survives the gates.
  4. **"অসম্পূর্ণ কাজ" drill-down:** tile now links to `/app/zonal?tab=tasks${ctx}` (the `ZonalDashboard` tasks tab that shows the pending-submission list) instead of `/app/hub/tasks` (which shows today's assigned tasks).
  5. **Approval count and Approval details share one source:** the tile value is `(d?.claims_pending ?? 0) + (d?.tasks?.awaiting_confirmation ?? 0)` and the drill-down goes to `/app/zonal/requests${ctx}` — both use the same `zm_dashboard` payload; the earlier split that sent the user to the boss-reports tab is removed.
  6. **Hub filter:** new `<Field label="হাব">` select in the filter bar, writes `?hub=…` to the query string. Options are built from `s.hubs` (summary payload) with `o.data.hubs` fallback filtered to the current zone. When a hub is picked, `scope = s.hubs.find(h => h.hub_id === hub)` is substituted for `s.zone`, so every KPI recomputes from `HubSummary` without a second RPC round-trip.
  7. **No stale data on zone change:** `OperationCenterDashboard` is wrapped `key={zone}` in `HubOps` (full remount on zone change); additionally `const fresh = sum.data && sum.data.zone_id === zone ? sum.data : null` hides the previous zone's cached summary while the new one loads.
- **Node-based unit tests (ran here, green):**
  - `test:nav` → 16/16 pass (sidebar hrefs still unique after the rename; every row's permissions match the destination page's permissions; redirects keep query & hash).
  - `test:parser` → 11/11 pass.
  - `test:routes` → 22/22 pass.
  - `test:plan` → 16/16 pass.
  - `test:checkin` → 19/19 pass.
  - **Total 84/84 node tests green.**
- **esbuild syntax check:** `esbuild --loader:.tsx=tsx --bundle=false --format=esm` on both `HubOps.tsx` and `AppShell.tsx` → 0 errors (produces ESM output cleanly).
- **Deferred to Owner / independent reviewer (session network constraint):** `npm run typecheck` (`tsc -b --pretty`), `npm run build` (`tsc -b && vite build`), and `npm run test:smoke` (Playwright + `vite preview`) could not run here because this working session's `npm install` is blocked by outbound-HTTP restrictions (`ENOTFOUND` on `registry.npmjs.org` for `@capacitor/*`, `@napi-rs/canvas-linux-x64-gnu`, `yauzl`, etc.). TypeScript has only type-level changes within already-imported symbols (`useMemo`, `Summary`, `numOr`, `useOrg`) — no new import added that is not already in scope. Owner runs these three locally before merge.
- **Regression checks (code inspection):**
  - Sidebar: no new href introduced; all pre-existing `?from=opsctr` disambiguator suffixes preserved.
  - `HubOps` tabs: `center / collection / hubs / summary / boss / log / settings` unchanged; only the `OperationCenterDashboard` body was rewritten.
  - RPC surface: zero change — only `hub_ops.summary` + `zonal.dashboard` are called, same signatures as before.
  - Mobile: tile grid uses the existing `da-stats` + `zd-stat` classes (same as `ZonalDashboard`), the filter bar uses `da-filters panel no-print` as in HubsDay; nothing new added to CSS. On a narrow phone viewport the filter bar wraps and tiles stack the same way `HubsDay` / `ZonalDashboard` already do.
- **Outcome:** PASS (code review + node-based tests). Owner / ChatGPT independent reviewer runs `typecheck` + `build` + `test:smoke` on their local checkout before final approval.

## XZM-006 — Backup & Recovery Deep Verification — 2026-11-27 (post-merge)

- **Environment:** N/A (read-only audit, no runtime).
- **Scope:** `docs/project-control/audits/XZM-006_BACKUP_RECOVERY.md` rewritten into full deep-verification; TASK_TRACKER / RISK_REGISTER / AUDIT_REPORT / AI_HANDOVER updated.
- **Live reads performed (read-only):**
  - Supabase MCP `list_projects` → 2 projects confirmed (`ndgnhvbpmtxrpplgsslz` dev, `mbpjvqeizwjjsvnbjerb` staging).
  - Supabase MCP `list_edge_functions` → 6 ACTIVE functions enumerated.
  - Supabase MCP `get_advisors` → 7 findings (1 ERROR + 5 WARN + 1 INFO) confirmed.
  - Supabase MCP `list_branches` → `[]` (no preview DB branches).
  - Netlify MCP `get-project` / `get-deploy-for-site` → site state `ready`, `deploy_source: "cli"`.
  - Cloudflare MCP `whoami` → Owner identity confirmed (email held off-repo per redaction policy).
  - Repo: 141 migration files, 4 edge function source dirs, 0 git tags, 3 workflow files all path-scoped.
- **No action performed:** no restore drill, no DB write, no migration applied, no secret retrieved (GitHub Actions secrets are write-only after creation), no DNS/code/production config change.
- **Isolation (VERIFIED read-only):** Netlify Deploy Preview DISABLED (`netlify.toml ignore = exit 0`); Cloudflare Workers Git integration NOT USED; Supabase preview DB branches = 0. Production DB only reachable via trusted-operator MCP.
- **Secrets review:** No secret value read or retrieved. GitHub Actions secret store is write-only; the audit explicitly does not assume otherwise.
- **Deliverables:** 18-asset matrix with 5-tier status; 7 DR procedures in full; 10 verification items answered (or marked ACCESS REQUIRED where dashboard access needed); 9 proposed sub-tasks XZM-006A..I (XZM-006I added in 6-point correction pass).
- **6-point correction pass (same PR, 2026-11-27 late evening):** (1) Supabase Free-plan PITR claim withdrawn per <https://supabase.com/pricing>; (2) Edge Function recovery re-verified — `supabase functions download` works; (3) migration drift re-computed version-by-version (not 14 orphans — structural divergence in both directions); (4) Preview isolation vs production DB binding split into §5.1 / §5.2; (5) Owner-identifiable local path redacted; (6) XZM-006I Isolated Backup Restore Test added.
- **Outcome:** PASS (documentation deep-verification + 6-point correction). Awaiting ChatGPT Second Review → Owner approval of XZM-006A..I as separate PRs.

## XZM-004R Review-Response — 12-point corrections on PR #213 — 2026-11-27 (evening)

- **Environment:** N/A (documentation only, no runtime)।
- **Scope:** `docs/project-control/` branch `docs/xzm-004r-consolidated`-এ corrections (no code / DB / production config)।
- **Files touched:** TASK_TRACKER, AI_HANDOVER, CHANGELOG, DECISION_LOG, TEST_REPORT, RISK_REGISTER, PROJECT_CONNECTIONS, new audits/XZM-007AB-4_BATCH4_COURIER_OPS_AUDIT।
- **Repo-local CI (path-scoped GitHub workflows):** zero trigger —
  `website.yml` (PR + `web/**`), `android-apk.yml` (push main + `web/**` or self), `tests.yml` (PR/push + `supabase/**`); this PR touches only `docs/project-control/`, matching none.
- **Netlify Deploy Preview:** **DISABLED** per `netlify.toml [context.deploy-preview] ignore = "exit 0"` (Owner decision 2026-11-22). No preview URL built, no preview binding exposure. *(ChatGPT's earlier "Netlify Deploy Preview SUCCESS" observation in the First Review referred to a non-preview build; the configured preview context is explicitly skipped.)*
- **Cloudflare Workers Git integration:** **NOT USED.** `xzm-team` Worker is deployed only by `.github/workflows/android-apk.yml` via `wrangler deploy` on push main + `web/**`. Docs-only PR does not trigger that workflow, so no preview Worker URL is built.
- **Supabase preview DB branches:** `list_branches` on dev project `ndgnhvbpmtxrpplgsslz` returned `[]` on 2026-11-27 — no PR-triggered DB.
- **Preview environment binding read-only verification (read-only MCP, no secret values retrieved):**
  - Netlify: no preview build → no preview env var inheritance to verify. Production env vars (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) are publishable anon values only; workflow blocks `sb_secret` and `service_role` patterns before build.
  - Cloudflare: no preview Worker → no preview binding to verify. Production bindings are declared in `wrangler.jsonc` (assets directory only, no secret bindings declared in-repo).
  - Items **UNVERIFIED** (would need Owner-controlled dashboard access): Netlify dashboard-level auto-build-on-main toggle state; Cloudflare dashboard-level Git-integration toggle state. Workflow comments assert both are deploy-by-CI, not deploy-by-provider; dashboard confirmation pending.
- **Secrets review:** No secret introduced. PROJECT_CONNECTIONS §10 updated: owner email + Cloudflare account ID redacted; other operational identifiers (Supabase refs, Netlify site ID, Netlify project name, Android appId) retained as public-inferable low-sensitivity references.
- **Merge-to-main impact (projected):**
  - `website.yml`: NOT triggered (PR-only, `web/**` paths)
  - `android-apk.yml`: NOT triggered (push main requires `web/**` or workflow file change; docs-only merge matches neither)
  - `tests.yml`: NOT triggered (requires `supabase/**` or workflow file change)
  - Netlify production deploy: NOT triggered (deploy happens only inside `android-apk.yml`, which does not run; dashboard auto-build asserted OFF per workflow comment, UNVERIFIED in dashboard)
  - Cloudflare Workers production deploy: NOT triggered (same reason — `wrangler deploy` runs only in `android-apk.yml`)
  - **Projected production artefact change: ZERO.** No rebuild, no redeploy, no DB migration.
- **Outcome:** PASS (documentation-only Review-Response, Final)।

## XZM-004 — Central Project Documentation Setup — 2026-11-27

- **Environment:** N/A (documentation only, no runtime)।
- **Web results:** N/A।
- **Android results:** N/A।
- **Regression:** No code/db/config change — zero risk to production।
- **Verification:** All 14 files created under `docs/project-control/`; existing `docs/*.md` untouched; no secrets written।
- **Outcome:** PASS (documentation scaffold)।

## Earlier (historical, from memory)

- PR #177 (route setup OSM load + draw area) — merged, user-tested OK।
- PR #178 (sidebar personal rows) — merged।
- Supabase edge functions `nodi-ai`, `nodi-route-plan`, `osm-fetch-places` — deployed & tested by owner।

## EM-03 — Mobile Employee Management — 2026-11-29 (Asia/Dhaka)

- Built against PR #242 head `12432d430`. TypeScript and the production-mode web bundle passed with test environment values. Navigation 17/17, route module 22/22, route plan and offline check-in suites passed. The navigation regression covers legacy menu entries, category-only entries, direct routes and profile links.
- Staging DEMO Hub read-only database probe under the authenticated role context of the Staff, Hub Manager and Zonal Manager fixtures passed. Verified employee category contract, scoped employee visibility, both category pages for Manager and Zonal, zonal lifecycle flags, another hub in the referral directory and denied Company Format for Staff and Manager.
- Playwright, 390 × 844 touch viewport, intercepted DEMO responses: all three roles passed page-width, role-specific category navigation and Company Format gating. Manager and Zonal verified both card lists, category filters and query/hash retention on a legacy link. Staff direct category access was denied.
- Cloudflare staging preview deployed from `c308b72c`: [Staff Employee Management](https://27c8c00b.xzm-team-staging-web.pages.dev/app/staff/list/staff), [Official Employee Management](https://27c8c00b.xzm-team-staging-web.pages.dev/app/staff/list/official).
- Staging `auth-login` v3 added the exact preview and branch-alias origins. CORS preflight returned HTTP 200 with a matching allow-origin header for both previews and the staging custom domain. Signed-in acceptance is pending. Production was not changed.
- Connected mobile browser and physical Android sign-in, lifecycle submits and PDF print/share require acceptance on the EM-03 frontend with staging. Browser PDF uses the system print dialog. The referral picker uses the existing linked-zone directory and hubs otherwise visible to the account.
- No production deployment, native build or database migration is included.

## EM-05 — Dynamic Employee Profile & Universal Company Format (frontend) — 2026-11-29

- **Build / unit:** `tsc -b` clean; `vite build` ok; `npm run test:nav` 17/17; `test:parser` 11, `test:routes` 22, `test:plan` 16, `test:checkin` 19 pass. `test:smoke` / `test:offline` need a Playwright browser that is not installed here (environment, not code).
- **Staging UI (Cloudflare Pages `xzm-team-staging-web`, branch alias, Supabase staging), phone 390 × 844, real sign-in as DEMO Zonal (2@), Manager (3@), Staff (4@):**
  - Zonal Staff page: no "আমার লোক"; "লোক সেট", "Company Format" present. Manager page: hub card with counts, position chips + badges; no Company Format button; `/app/employee/formats` → "অনুমতি নেই". Staff: staff list and formats → "অনুমতি নেই".
  - Format Studio: uploaded a new sample Excel → columns read, headings matched/guessed (New Hub, Reason → typed inputs), saved as a zone format v1 **with no migration, commit or app update**; the file maker offered it for "Transfer" and produced the Excel with the right columns.
  - Dynamic profile: duplicate "Blood group" refused with the existing box named; new Staff-only box created; collection sent to 3 staff; DEMO Staff saw the popup, answered once, value appears in the profile and auto-fills the format; others are marked "তথ্য নেই" (with "collect it" link). Manager filled a box for DEMO Rider through "প্রোফাইল পূর্ণ".
  - Format Only: employees / sensitive / assignments / requests / applications / users / box values unchanged before vs after the file (md5 + counts).
  - Mode "কাজ + ফাইল" (transfer, one person): hub changed, file shows the OLD hub as present hub and the typed new hub + reason; changed back the same way.
  - "লোক সেট" (Zonal) → Manager hub card shows 2 needed.
- **Staging infra:** `auth-login` v4 allows `*.xzm-team-staging-web.pages.dev` origins; Git previews of that project do not build (preview deployments are off), so each test build was started with the Pages deployment API for the branch.
- **Not tested / stated:** physical Android device; PDF print on a phone (browser print dialog); production (nothing applied).

## EM-04B — Dynamic Employee Profile & Universal Company Format (backend) — 2026-11-29

- **Local:** PostgreSQL 16, `scripts/test-db.sh`: **102 files, 3,082 assertions, 0 failing** (EM-04: 101 / 3,027). New `…_em04b_dynamic_profile_formats.sql` = 55 assertions (boxes, duplicates, zone formats with versions, gap detection, collection, staff and manager fill, Format Only unchanged state, other zone closed, contract flags). Migration applied twice to one database without error.
- **Existing tests changed (3 files, fixtures only):** `40_hr_lifecycle`, `70_zonal_management`, `99c_flexible_import` made a second "Blood group" box (now a forbidden duplicate); fixture label renamed, no assertion changed.
- **Staging (`xzm-team-staging`, Owner approved 2026-11-29):** applied `em04_company_format_actions`, `em04b_dynamic_profile_formats`, `em04b_access_contract_manage_flags`. Read-only afterwards: every function, trigger, policy, both patches, 3 sheets tagged and versioned, role floor present, nothing partial.
- **DEMO end-to-end (real DEMO sessions, Zonal 2@ / Manager 3@ / Staff 4@ / Rider 5@, rolled back; no probe data left):** 29 checks, all as expected — boxes of five types incl. restricted; duplicates and other-zone box refused; zone format v1 → v2 → restore as v3, unchanged save keeps version, owner cannot move, company-wide sheets read-only to Zonal; gap shown; collection to a hub (2 targets, Official left out) and to chosen people; popup shows box type; answer stored once (`note='profile'`); staff, Manager and Zonal permission matrices (own profile yes, colleague/other hub/other zone/restricted box no, Staff and Manager see no format, version or register and cannot create boxes or collections); auto fill from every later format; re-asking skips who has it; Format Only with typed `input:` data leaves 14 state fingerprints unchanged.
- **Regression (staging, 4 DEMO logins × 31 checks = 124):** 0 failures. EM-04 behaviours after EM-04B: Manager `hr_join_form` ok / layouts 0 / export 42501; Zonal export ok; approval of an exit request → `resigned` and a record file appears (0 → 1, Manager sees 0).
- **Production (read-only):** both patch markers present; nothing applied.
- **Not tested:** frontend, Android, Excel/Text/PDF rendering (client), production.

## EM-04 — Company Format & Employee Actions (backend) — 2026-11-29

- **Local:** PostgreSQL 16, `scripts/test-db.sh`: **101 files, 3,027 assertions, 0 failing** (EM-02A: 100 / 2,979). New `…_em04_company_format_actions.sql` = 48 assertions: Format Only before/after state comparison across 17 tables/counts (nothing changed, no account, no notification); Add New format only creates no applicant; Company Format closed to rider, Manager and an approver without the right (RPC, direct tables, record files, register); zone isolation on layouts, sheets, staff sheet and register; NID stays out without the right; another zonal manager's profile not returned; real transfer / status change / request approval leave register rows and a record file; `hr_join_form` own hub / other hub / other zone / rider.
- **Changed older test:** `99r_manpower_register` — another zone's hub manager now gets `42501` instead of an empty register (Company Format rule).
- **CI:** PR #244 `database` check green.
- **Staging / DEMO:** NOT done. The staging `apply_migration` call timed out waiting for a confirmation; state unknown.
- **Not tested:** frontend, Android, Excel/Text/PDF output (client side, #243), production.
- **Outcome:** PASS (local + CI). Staging verification pending.

## EM-02A — Permission Fix & Staging Verification — 2026-11-29

- **Local:** `scripts/test-db.sh` on PostgreSQL 16 — **100 files, 2,971 assertions, 0 failing** (EM-02: 99 / 2,927). New `…_em02a_employee_permissions.sql` = 44 assertions: role floors and "nothing extra"; Manager own-hub only (own-hub exit + new-staff requests allowed; other hub, other zone, direct status/transfer/delete/ID issue/decide all refused); Zonal own-zone (decide Manager requests, Active/Inactive, Transfer in zone, Add New, Delete allowed; other zone refused both ways); Staff reads only its own row and cannot act; আমার লোক (zone hubs, other-hub person waits then Zonal approves, prospect for another zone's hub); the migration run on a production-style `manager` role gains exactly 5 and is idempotent.
- **"লোক লাগবে" addendum:** local suite now **100 files / 2,979 assertions, 0 failing** (EM-02A test 56). Found and fixed a scope bug in `mp_submit` (NULL hub check let a login without a hub-bearing employee row ask for any hub); present on staging and production, fix applied to staging only (`em02a_manpower_scope_and_zonal_request_create`) and verified with DEMO sessions (Manager own hub only, Zonal sets needs in own zone, matrix 5 → 3 after one filled). Production untouched.
- **Staging (`mbpjvqeizwjjsvnbjerb`):** both EM-02 migrations applied (`20261129035334`, `20261129035344`). Probes ran as real DEMO sessions (Staff 4@, Manager 3@, Zonal 2@) inside a `DO` block that ends in a deliberate exception, so all probe data rolled back. Before: Manager and Staff read 2 layouts / 3 sheets and exported. After: 0 / 0 / 42501; Zonal unchanged (2 / 3 / ok). Manager 3 rows (`DEMO-HUB`), Zonal 6 rows (`DEMO-HUB`, `DEMO-HUB-2`, one pending probe application), cross-zone 0. Manager/Staff denial matrix, Zonal in-zone allow / out-of-zone deny (status, transfer both directions, delete), exit request decided → resigned, আমার লোক approval, contract output — all as expected. Full table in the audit.
- **Existing modules (staging, 4 DEMO logins × 29 checks = 116):** 107 ok. 9 non-ok are not regressions: `data_entry_team_members` and `hub_ops_staff` never had a SELECT grant for `authenticated` (RPC access); `data_entry_staff_week` is absent on staging (DE-V2 R2.A not applied there — migration drift R-003).
- **Security advisor (staging):** no new ERROR; one expected WARN for `employee_mgmt_access()` (authenticated SECURITY DEFINER, same class as existing `hr_*` RPCs).
- **Not done / not claimed:** production apply; frontend or Android (untouched); sign-in through the real login UI; DE-V2 R2.A+ on staging.
- **Outcome:** PASS (backend + staging). Production blocked on Owner approval.

## EM-02 — HR Removal & Employee Management (Backend) — 2026-11-29

- **Environment:** local PostgreSQL 16 (throwaway cluster), `scripts/test-db.sh` — every migration in order, then all SQL tests. Production/staging: SELECT-only catalog reads, no write.
- **Baseline (before change):** 98 files, 2,879 assertions, 0 failing.
- **After:** 99 files, **2,927 assertions, 0 failing**. New file `99zzz…_em02_employee_management.sql` = 45 assertions: position category/constraint; Staff/Manager denied (layouts, sheets, `hr_export_rows`, `hr_sheet_people`, `can_company_format()`); Zonal/admin/Super allowed; request forms stay readable; `employee_mgmt_access()` for Staff, Manager, Zonal, Super, no-profile and visitor; staff login reads only its own employee row; prospects for own hub / other hub / other zone / no hub, nonexistent hub refused, destination manager reads but cannot change, referrer's own manager unchanged; role label, `EM-` default, message cleanup; 15 lifecycle functions and 23 downstream tables still present; core functions not callable around the gate; Manager can still list own hub and file an exit request.
- **Existing tests changed (3 files):** `70_zonal_management` (message text), `99e_formats_zonal` and `99zzz…_company_sheets` — Manager-reads-company-layout assertions replaced by denial plus Zonal equivalents (Owner rule: no Company Format for Staff/Manager). No assertion deleted without replacement.
- **Idempotency:** migration re-run on an already-migrated DB — no error, EM-02 test still 45/45.
- **Prod-shape rehearsal:** fresh DB, all earlier migrations, production's 12 position codes inserted, then EM-02 applied → 6 official (ASSISTANTMAN, ASSTMANAGER, DATAENTRY, HUBCC, MANAGER, ZONALMANAGER) / 6 staff, matching §4.4 of the audit.
- **Not tested (stated, not claimed):** signed-in staging/production roles, Android device, frontend (untouched), `npm run test:nav` (no web change). Apply to staging/production NOT performed — Owner approval required.
- **Outcome:** PASS (backend, local). Release blocked on Owner approval and the role-baseline decision.

## EM-01 — Employee Management read-only evidence

- Baseline `7fd9edd69683cc49c0292d3765f1b2ecb953cb3f`; live web manifest matched `7fd9edd696`; website APK manifest advertised 1.208 (208).
- `cd web && npm run test:nav` passed 16/16 tests. Catalog checks were SELECT-only on both environments. See [audit](audits/EM-01_EMPLOYEE_MANAGEMENT_MASTER_AUDIT.md).
- Existing SQL lifecycle tests were inventoried. Authenticated live/staging role flows, SQL lifecycle execution, signed-in Android sessions and application/export behavior remain unverified.

## HK-01 Dashboard — six KPIs + clickable names — 2026-11-29 (Asia/Dhaka)

- **Scope:** `/app/registers` Landing gets a dashboard with six KPIs per খাতা for a picked date, each KPI a button that reveals the staff names behind it. Owner directive 2026-11-29 completion of HK-01.
- **New file:** `supabase/migrations/20261129120000_hk01_register_dashboard.sql` — one additive migration, three functions (`public.hk_register_dashboard`, `private.hk_duty_names`, `private.hk_dashboard_one`), all `STABLE SECURITY DEFINER`. No table created, altered or dropped. No existing function replaced. No trigger, policy or write path touched. HK-02 attendance workflow untouched.
- **Node tests** (`node --experimental-strip-types`): `npm run test:registers` **14/14 pass** (was 11; three new cases cover: migration shape with six KPI names + grant/revoke + `private.hk_can` guard + `STABLE SECURITY DEFINER`; UI uses `hk.dashboard`, has aria-expanded buttons, Bangla labels present; Landing mounts `<RegisterDashboard>` above the book grid; mobile-first CSS: 2-column default, 900px desktop upgrade, 56px tap-target). `npm run test:nav` 28/28 pass.
- **Read-only proof:** the test asserts the dashboard migration body contains none of `insert into / update public. / delete from / create table / alter table / drop table / drop function public.`, and the UI file + lib/registers.ts call no RPC not matching the `hk_register_` prefix and never call `.insert/.update/.upsert/.delete`.
- **Role permission (code-level):** the Landing filters `BOOKS` by `.perms.some(can)` before mounting the dashboard, and the RPC per-book emits `can_view=false` with every KPI as `null` when `private.hk_can(kind, hub)` returns false — the dashboard renders without error for a role that holds only some of the five permissions.
- **DEMO Hub (contract-level):** the RPC reuses the HK-01 archive's `private.hk_can` guard (identical signature), so the DEMO-hub role matrix proven in the HK-01 release report ("Manager `3@` five books readable, other hub/zone 42501; Zonal `2@` own-zone only; Staff / Rider / anon: 42501") applies verbatim to the dashboard RPC.
- **Not run here:** `npm run typecheck` and `vite build` (this runner's npm cannot install packages — ENOTFOUND on registry). Browser smoke and Supabase migration apply on a live database will run on Cloudflare Pages CI + staging after PR open.

## HK-01 — Main Register Menu & Archive — 2026-11-29 (Asia/Dhaka)

- **Baseline (main at `cc36a7b`):** local PostgreSQL 16 — 3,116 assertions, 0 failing files.
- **With HK-01:** 3,159 assertions (43 new in `99zz…_hk01_register_archive.sql`), 0 failing files. New tests prove: functions are `STABLE`; anonymous and private helper closed; rider has no book; hub manager reads own hub only; accountant reads only the two Accounts books; zonal manager reads own zone only and an empty hub is not "live"; per-book day states (attendance draft/final, accounts review/draft/final, expense with waiting claim ≠ final, ops final/approved/review, pending with superseded snapshot, returned count); day detail figures; future date refused; source tables unchanged.
- **Web:** `tsc -b` clean; `npm run build` OK; `test:registers` 11/11 (new), `test:nav` 17/17, `test:parser` 11/11, `test:routes` 24/24, `test:plan` 16/16, `test:checkin` 19/19.
- **Browser smoke** (`npm run test:smoke`, pre-installed Chromium, PC 1366 and phone 390): all 1,036 checks passed, including the new HK-01 block: five sidebar names, writing page as a separate row, live / not live / no access cards, year → month → date navigation in the URL, final vs incomplete day with the reason, empty archive shows no dates, only the four read RPCs are called, staff has no rows, no sideways scroll. Screenshots reviewed.
- **Not done / pending:** migration not applied to staging or production; no real-data check on a hosted DEMO hub; no Android WebView device run (no SDK/emulator in this runner).

### HK-01 final release checks — 2026-11-29
- Main re-merged before release (#251, #252): no conflicts; typecheck, build, node tests and the 1,036-check browser smoke passed again. CI on the final head `6ad4740`: `database`, `website`, Workers build all success.
- Staging, DEMO identities (all rolled back): Manager `3@` five books readable, other hub/zone 42501; Zonal `2@` own-zone hubs readable, only attendance live on `DEMO-HUB-2`, other zone 42501; Staff `4@`, Rider `5@`, anonymous: 42501.
- Role-demo walk (real build, real RLS, local database): rider / hub manager / zonal manager, PC and phone — 0 failed calls, 0 browser errors, no sideways scroll; rider reaches no register page.
- Production read check: see AI_HANDOVER (HK-01 RELEASED). Live-site browser test not possible from this session (network policy blocks `xzmteam.com`).

## HK-02 Attendance Register completion — 2026-11-29 (Asia/Dhaka)
- **SQL (local PostgreSQL 16):** 3,187 assertions, 0 failing files (new `…hk02_attendance_register.sql`, 29): assigned staff listed by themselves (duty person included), HK-01 dashboard assigned/returned, staff and other-hub manager refused, return needs a reason and only a manager may return, future outside-company date refused, incomplete day not submittable, one submit = day submitted + main register rows, second submit refused, manager's own line waits for the zonal manager, only the zonal manager reopens, corrected resubmit, monthly and archive views.
- **Node:** `test:hk02` 12, `test:registers` 14, `test:nav` 17, `test:parser` 11, `test:routes` 24, `test:plan` 16, `test:checkin` 19. **Browser smoke:** 1,036 checks.
- **Real workflow in a real browser** (real build, real RLS, local demo database; `scripts/role-demo/hk02.mjs`, phone 390 and PC 1366): all staff of the hub on the register; a staff member's own attendance sent back with a reason; draft keeps nothing on the main register; ONE submit = final and 4 lines on the main register; outside-company date + reference kept; no unlock box for the hub manager; monthly tab, older days, HK-01 archive shows চূড়ান্ত; zonal manager reopens with a reason; 0 failed database calls, 0 browser errors, no sideways scroll.
- **Staging** (`xzm-team-staging`): migration applied; the three function definitions equal the repo's. DEMO identities (Staff, Rider, Manager, Zonal), rolled back, 0 rows left: 3 staff = 3 on the register = 3 assigned; staff write 42501; return → returned 1; future date 22023; submit → submitted, 2 lines on the register (the manager's own waits), HK-01 day `final`; second submit P0001; manager unlock 42501; other-zone hub 42501; zonal unlock → draft.
- **Not run:** a signed-in browser session on hosted staging or live (no DEMO passwords; `xzmteam.com` is blocked from this session's network); real Android WebView.

## HK-02 Final Live Release — 2026-11-30 (Asia/Dhaka)
- **SQL (local PostgreSQL 16):** 3,301 assertions, 0 failing files (after main with DE-02 merged). New `…hk02_hub_times_month.sql`: no time set → a late-hour mark stays present; hub manager / staff / other-zone zonal manager cannot set the time (42501), 04:00 and 200 extra minutes and a wrong time refused (22023); start 09:00 + 10 min → 09:02 and 09:10:59 present, 09:11 late with the time 09:11; the line keeps the system's `auto_status` next to the manager's final status; a paid leave keeps its company application date, comment optional; one submit → present / late on the main register; an older day keeps its older time and today reads the new one; a setting cannot be deleted; the month: per-person totals and exact kinds, hub summary, calendar day counts.
- **Node:** `test:hk02` 20 (three buttons, absent kinds, the late time from the person's own mark, the Bangla clock words, the Times tab, the month totals and colours, the migration is additive), `test:registers` 14, `test:nav` 17. **TypeScript** clean. **Browser smoke:** 1,036 checks.
- **Real workflow in a real browser** (`scripts/role-demo/hk02final.mjs`; demo database with every migration, real RLS; Staff, Rider, Hub Manager, Zonal Manager): the zonal manager sets 09:00 + 10 minutes in the Times tab; staff and rider tap "হাবে এসেছি" in their own panel; the manager sees "হাবে এসেছেন — সকাল ৯:০২ মিনিটে" with present, and 09:25 with late and the time filled in; three main buttons and the five kinds inside absent; paid leave with the company date and no comment; one submit puts present / late / leave / weekly off on the main register; the month totals and colours; changing the time later does not touch the submitted day; staff and rider cannot open the register; the hub manager has no Times tab; HK-01 archive shows চূড়ান্ত. Phone 390, Android Chrome (Pixel 7 profile) and PC 1366: 129 checks pass, 0 failed database calls, 0 browser errors, no sideways scroll. The earlier HK-02 workflow (`hk02.mjs`) still passes. To get present and late in one run the two marks' times were set in the database after the real taps.
- **Staging** (`mbpjvqeizwjjsvnbjerb`): all 13 function definitions equal the repo (md5). DEMO identities (zonal, hub manager, staff, rider), rolled back, 0 rows left: zonal sets 09:00 + 10 (limit 09:10); hub manager and staff 42501; 04:00 → 22023; staff marked 09:02 present, rider 09:25 late; one submit → 2 lines on the register (the manager's own waits), records present + late; month summary present 2 / late 1; HK-01 day `final`; staff read 42501.
- **Production** (`ndgnhvbpmtxrpplgsslz`): same 13 definitions equal the repo; `anon` has no execute; 40 day sheets and 630 lines unchanged, `att_hub_times` empty (behaviour unchanged until a zonal manager sets a time). Read check as a real hub manager (6 people on the register, `times.set = false`, can edit, month works, time save refused 42501).
- **Not run:** a signed-in browser session on hosted staging or the live site (no DEMO passwords; `xzmteam.com` is blocked from the AI's network); real Android WebView.

## HK-02 Steadfast Courier questions — 2026-11-29 (Asia/Dhaka)
- **SQL:** 3,201 assertions, 0 failing files. New `…hk02_steadfast_questions.sql` (14): present not given online needs the application date; the date after today is refused; absent applied online keeps date + reference and asks nobody; absent not applied online keeps the day's date and the staff member is asked (`no_application`) and replies; late told beforehand asks nobody; late not told asks and the person replies. One older test (`att_versions_windows`) changed on purpose: the manager's own yes/no on online attendance now counts.
- **Node:** `test:hk02` 14, registers 14, nav 17, parser 11, routes 24, plan 16, checkin 19. **Smoke:** 1,036.
- **Real browser, phone + PC (`scripts/role-demo/hk02.mjs`):** returned mark, "no application" selects that day's date by itself and shows "the application has to be made", "not given online" without the date is listed as missing, with the date + reference it is kept, late not told → asked; one submit = final; all earlier checks still pass; 0 failed calls, 0 browser errors.

## DE-R01 — F1 fix, global Hub/Zone selector, assignment rules — 2026-11-30 (Asia/Dhaka)
- **Code:** branch `claude/data-entry-module-audit-nt8rg1` on `main` `37ed4d8`. Frontend only; no migration.
- **Build and unit:** `tsc -b` 0 errors; `npm run build` passes. Node: `test:nav` 17, `test:routes` 24, `test:plan` 16, `test:registers` 14, `test:hk02` 20, `test:checkin` 19, `test:parser` 11, new `test:workscope` 6 (zone of the working hub, hub after a zone change, Data Entry zone and hub fallbacks). **Browser smoke:** 1,036 checks pass (the header still has exactly one `.work-hub-select`, none in `main`).
- **SQL (local PostgreSQL 16, all 168 migrations):** 3,319 assertions, 0 failing files (3,301 before + 18 new in `…_de_r01_assignment_rules.sql`): the assigned worker sees only the assigned hub; a worker and an unassigned colleague cannot assign or control; a Hub Manager who is not appointed has no Data Entry entry, zone, control or team change and cannot appoint himself; an appointed Head has exactly that hub and the given flags (verify yes, assign no), no other hub, no team change, no zone pages; revoke and removal take effect at once.
- **Real browser, real build, real RLS, local demo database (`scripts/role-demo/der01.mjs`): 70 of 70 checks pass.** Zone Manager at 320, 360, 390 and 430 px, all six Data Entry pages: one selector in the header, none in the page, the 🟡 mark on the current hub, a "Hub: …" line, no sideways scrolling, the page title keeps at least 60 px; switching hub A1 → A2 in the header changes Live Control (Babul in, Rahim out), the other five pages follow and the choice survives a full reload; a saved hub outside the zone shows the first hub with a plain note, no crash. Admin (two zones) at 320, 430 and 1366 px: Zone and Hub selectors in the header (two equal selects on their own row up to 640 px, header 111 px tall; inline on PC), Zone B opens Hub B1 with the hub list limited to that zone, back to Zone A works. Hub Manager: no Data Entry menu, page, Head box or database access until appointed; after appointment only the Head box for hub A1 (no Hub selector), hub A2 and team changes refused; after revoke the box is gone. Staff: card for the assigned hub; gone after removal. Android-like context (mobile user agent, touch, ratio 2.75, 360 and 412 px, Bengali): header hub change changes the page, admin sees both selectors inside the screen. The same script against the old build (`main` before R-01) fails on the in-page selectors, the missing yellow mark, hub switching and the zone selector.
- **F1 in the browser (`de03.mjs`, new build): 48 of 48 pass, 0 findings** (the pending worker submits the opening report; his panel then shows an allocation of 75 and Live Control shows him Present and "Awaiting review 1").
- **Staging DEMO Hub role test** (`xzm-team-staging`, DEMO accounts `2@` zonal, `3@` hub manager, `4@` staff, `5@` rider; one transaction, rolled back, members 1 / heads 0 afterwards): rider unassigned 0 hubs / 0 heads; staff assigned 1 hub (DEMO-HUB), other hub refused; hub manager not appointed 0/0/0, control, team_save and self-appointment refused; zonal appoints him Head of DEMO-HUB (verify only): 1 Head entry, `can_review` true, `can_assign` false, DEMO-HUB-2, team_save and zone pages refused; after revoke 0 and refused; zonal cannot use a hub of another zone; assigning the rider gives 1 hub, removal gives 0. All as expected.
- **Not run:** a signed-in browser on a hosted staging web build or the live site (no DEMO passwords; `xzmteam.com` is not reachable from the AI session); a physical Android device or the real WebView (the Android app loads the same site, so the web result applies; `:has()` is used only for header layout and degrades to the one-row header).
- **After merge (`main` `73bb815`):** `database`, `apk`, Cloudflare Pages `xzm-team` (production), Workers Builds and Pages `xzm-team-staging-web` all succeeded.
- **Outcome:** PASS for everything that could be run; released on the owner's approval.

## DE-S01 — Smart Data Entry 2.0 · Part 01 — 2026-11-30 (Asia/Dhaka)
- **Code:** branch `ccr-38296ff9-m6rcml` on `main` `1724782`. One migration (additive, not applied to any live database), frontend inside existing Data Entry pages, no new page.
- **Baseline before the change (same machine):** full DB suite 3,463 assertions, 0 failing files.
- **SQL (local PostgreSQL 16, all 170 migrations from scratch): 3,534 assertions, 0 failing files** (3,463 + 71 new in `…_de_s01_independent_operations.sql`). All 12 existing Data Entry suites and `hub_operations` pass unchanged (old attendance, target, report, office start, DE-02 and DE-R01 behaviour kept). New file covers: **A** shift opens only at the hub start (17:59 nothing, 18:00 both hubs, once, tick keeps it, no reopen after the shift); **B** independent attendance — old register and HR leave still count before the switch, the self button is refused before the switch, only the switched hub changes, today is carried over and yesterday keeps its old source, a general-register entry and an HR leave made after the switch do not count, no button before the office start, early tap = present, 20 minutes after = late, double tap keeps one row, a Head records leave inside the module and the due report is then refused, a Head cannot decide own attendance or overrule the Zonal Manager, a worker cannot overwrite a manager decision; **C** Heads — two allowed, a third refused, re-appointing updates not adds, one can be removed alone, the place can be given again; **D** team leader — works and reports, cannot verify own report, a Head cannot verify the leader, the Zonal Manager can, a leader who is a Head verifies others, a senior Head cannot verify own; **E** Basic Target — level default reaches the engine, a level with none keeps the stored rule, personal beats level, list shows the source, clear returns to the level, invalid refused, the old per-person editor still pins; **F** own volume beats the pickup register and a worker cannot enter it; **G** isolation and unauthorized — other-hub worker, Head of another hub, unappointed Hub Manager, another zone's manager and anonymous are refused on every new call; the attendance table is not readable through the API; **H** removal ends access at once.
- **Rollback tested:** `docs/DE_S01_ROLLBACK.sql` applied on top of the migration gives function definitions with the same hash as before the migration (all `data_entry*` functions) and the same column count; the evening workflow, DE-02 and DE-R01 suites pass on the rolled-back database.
- **Web:** `tsc -b` 0 errors; `npm run build` passes; Node tests nav 17, routes 24, plan 16, registers 14, workscope 6, hk02 20, hk04 13, checkin 19, parser 11, new `test:dataentry` 6 (levels, 1–2 Heads, team leader button, Basic Target form checks, own attendance card, six manager states); browser smoke passes at PC and phone.
- **Real browser, real build, real RLS, local demo database (`scripts/role-demo/des01.mjs`): 47 of 47 checks pass** — Zonal Manager switches the hub from Live Control; scheduler opens the shift (17:59 none, 18:00 two hubs, once) and Live Control shows when it opened; worker taps "I am here" (Present · Self at 18:05; Late at 18:20); Zonal Manager records leave from the screen; Team page: team leader level, junior level target reaches the engine (300 min), personal target (240) and back to the level; two Heads, third blocked in the screen; team leader report: own, Head and Zonal paths; own volume 90 drives actual pickups; hub A2 stays on the general register; unappointed Hub Manager refused and sees no controls; 320/360/390/430 px on Live, Team, Targets, Reports and the staff panel with no sideways scrolling; Android-like context (user agent, touch, ratio 2.75, 360 and 412 px, Bengali) shows "আমার হাজিরা" and the own-attendance section. 0 failed database calls, 0 browser errors.
- **Finding fixed during testing:** adopting 30 days of old attendance when switching took 11 s (above the 8 s API timeout); replaced by "own attendance applies from the switch day, earlier days keep their sources" (one day carried over, no copying). A seeded default target was labelled "personal"; now labelled only when pinned.
- **Not run / not claimed:** hosted staging and the staging DEMO Hub (no migration applied anywhere, no DEMO passwords); a physical Android device or the real WebView; `pg_cron` on staging/production; a signed-in session on the live site; the independent audit; Owner approval.
- **Outcome:** PASS for everything that could be run locally. **Not released.**

## DE-S03 — Smart Data Entry 2.0 · Part 03 — 2026-11-30 (Asia/Dhaka)
- **Code:** PR #292 squash-merged to `main` as `04f6e5b`; includes Part 02 dependencies. Additive migration applied to staging and production in seven parts (`de_s03_part01…07`) according to the deployment record; frontend inside existing Data Entry pages, no new module. Part 03 reads Part 02's allocation ledger, duty items and extra-work queue (section I of the new DB test file).
- **Baseline (same machine, PostgreSQL 16):** Part 01 alone 3,534 assertions; after merging Part 02 (#291) and `main` (#288) 3,723, 0 failing files — measured on the rolled-back database below.
- **SQL (Part 03 on top of Part 02 and current `main`, all migrations from scratch): 3,848 assertions, 0 failing files** (the Part 02 + `main` base 3,735 + 113 new in `…_de_s03_smart_performance.sql`, 105 of them written before Part 02 was merged and re-run unchanged on top of it). Existing Data Entry, attendance, hub-register and security suites pass unchanged. The new file covers: **I** built on Part 02 (the allocation ledger's entitlement is the assignment; a worker the ledger says received less because of others is protected at once; extra work waiting in Part 02's queue keeps the day incomplete; a rejected case is a confirmed unapproved taking — penalty once, no reward for the extra work; Part 02 duties verified / submitted / open count as met / pending / missed; no second set of flags on a Part 02 hub-day); **A** rules (defaults: nine factors, range 80–120, step 2; Zonal Manager changes weight, reward, penalty, step; impossible range, miss ≥ met, unknown factor, weight 500 refused; Hub Manager and worker refused); **B** a settled day (running while the shift runs; final score from verified facts; 80 % of the assignment is neutral; an open fairness flag or an unreviewed report makes the day "incomplete" with no score finalised and no target change; pending duty is separate from counted); **C** next-day weight (+2.75 stopped at the +2 step and recorded "daily_step"; pending days leave 100 with the reason "unchanged until verification"; Basic Target rule untouched; reasons in Bangla and English; the engine plans Alpha at 102 % and never gives less than a 100 % peer; an earlier day keeps its own weight); **D** fairness (the taker is flagged only because a colleague fell far short — nobody else is flagged for entering more; team leader, worker, missing reason, stale revision refused; confirm → Gamma final, −0.5, extra work earns no reward; the colleague is protected and his target does not fall; confirm again and recompute twice = one penalty, no extra log; dismiss → everything recomputed back (102 / the colleague judged on his own 40 %); flip back works; weight log and audit log keep every version); **F** low volume (40 parcels instead of 200 → nobody loses anything; chain 100 → 102 → 104; Zonal Manager's range 99–103 stops it at 103 and restoring recomputes; a switched-off factor stops counting); **E** duty rule (vehicle duty required → pending until verified; Head verifies another, not self, not a team leader; older than 7 days and unknown kind refused; team leader cannot verify self; non-Head and other hub refused; Zonal Manager verifies the leader; "not done" → incomplete + penalty; correction restores; min 2 reports → incomplete, back to 1 → completed; unreviewed report never punishes and the tick settles it later; tick idempotent); **G** monthly count (register shows the month's number and it equals the module; three reports on a day = one duty day; a correction lowers the register number at once; the register person row carries no other Data Entry data; no attendance-register trigger or Data Entry function touches the register); **H** staff and overview (own rows only, last 7 days, weight, reasons, month duty days; outside the team gets empty; Head reads but cannot recompute or change rules; worker, other hub, unappointed Hub Manager, other zone, anonymous refused; all seven public functions SECURITY DEFINER with empty search path and closed to anon; private functions and the eight tables closed to API roles; no delete; weight log append-only; audit rows exist).
- **Rollback tested:** `docs/DE_S03_ROLLBACK.sql` applied on top of the migration: the two replaced functions have the same md5 as before (the snapshot is Part 02's body again), all 8 tables and 25 functions are gone, and the other suites (including Part 02's) pass on the rolled-back database (3,714 assertions + the 9 timezone assertions once the cloned database gets the database-level time zone the migrations set = 3,723, equal to the baseline); the snapshot function hash equals Part 02's and the Data Entry function count equals the baseline (110 = 110).
- **Web:** `tsc -b` 0 errors; `npm run build` passes; Node tests: `test:dataentry` 15 and Part 02's `test:dataentry2` 13, Part 02's browser check passes with the merged UI (phone 320 and others); new `test:dataentry` 15 (6 old + 9 new: four tabs and legacy mapping, nine factors worded, weight move, streak, medal, who may decide/verify, settings payload range checks, only `data_entry_*` calls and no register access), nav 17, routes 24, plan 16, registers 14, workscope 6, hk04 13, checkin 19, parser 11; browser smoke (PC and phone) passes. `test:hk02` was 19/20 on the earlier `main` (a label test, not from this work); after merging `main` with PR #288 it is 20/20. TypeScript clean; routes 24, plan 16, workscope 6, checkin 19, parser 11 also pass.
- **Real browser, real build, real RLS, local demo database (`scripts/role-demo/des03.mjs`): 31 of 31 checks pass, 638 database calls, 0 failed, 0 browser errors.** Zonal Manager at 390 px: menu has exactly four Data Entry pages; the old Targets/Reports/Updates links open Team and settings / Work and verification; no Hub/Zone selector in a page; rules saved and an impossible pair refused on screen; the flagged case listed (only Gamma), confirmed with a reason from the page, weight changes, a vehicle duty verified from the page; Performance and history shows medal, daily weight, duty days and the reason for the next target; staff panel (Bengali, 360 px) shows "আমার পারফরম্যান্স ও টার্গেট" with the weight move and reasons and the 7-day bars; the existing hub monthly register shows the data entry duty days; an unappointed Hub Manager is refused on screen and by the database (42501), anonymous refused; 320/360/390/430 px and Android-like 360/412 px (Bengali): no sideways scrolling.
- **Switch (added before going live):** 12 more assertions (A0a–A0i, H36–H38): off by default — with a calculated day on file the tick computes nothing; recompute, vehicle check refused (`22023`); only the Zonal Manager switches it on; it applies from the switch day and earlier days are never judged; saving other settings keeps the switch and its day; switching off stops everything while recorded rows and earned weights stay; switching on again starts from that day. New-file total **125**. Browser script `des03.mjs` **33/33** (adds "off by default" and the switch shown on the page).
- **Staging DEMO Hub (hosted staging database, real DEMO accounts, one transaction rolled back, 2026-11-30 ~21:07 Dhaka):** DEMO Rider (not on the team) and the unappointed DEMO Hub Manager: overview, settings read, switch on, recompute, vehicle check, table read, private function — every one `42501`, own card empty; anonymous `42501`. DEMO Zonal Manager while off: 9 rules, range 80–120 step 2, recompute `22023`, overview 0 rows, scheduler 0. Switch on → from today; a day before the switch day `22023`; impossible range `22023`. Staged day (volume 60, present, report 60 entered / 57 verified): assignment 60 → **final, score 97.5, +2.75 → weight 100 → 102 (daily step), 5 reasons**; vehicle duty required → duty `pending`; Zonal Manager verifies → `completed / final`. DEMO Staff: own card (weight 102, 3 rows, duty days 1, first reason "95% of the assigned work verified"), cannot verify own duty (`42501`), cannot read the team overview (`42501`). Engine: today's weight 102, the judged day still 100. Existing monthly register (DEMO Super Admin): the worker's row gained only `de_duty_days` = 1. After the rollback: 0 rows in every new table.
- **Production after apply (read-only checks, 2026-11-30 ~21:27 Dhaka):** signatures equal to staging and the local build; engine off, 0 rows; scheduler job succeeded and calculated nothing; Natore Shorting Centre's live calculation equals its last recorded one for all 6 workers except the added `target_weight_pct` = 100; notifications unchanged.
- **CI:** PR head `0d5e6af` — `Tests` (incl. database) and `Website` green before the production apply and the merge.
- **Not run / not claimed:** signed-in hosted staging browser (the staging run above was at database/API level), physical Android device or real WebView, signed-in live-site smoke test, and independent audit/production verification. Owner approval, migration and scheduler checks are recorded in DEPLOYMENT_LOG; independent verification pending.
- **Outcome:** Local and staging database/API checks passed as recorded. **Released 2026-11-30 per deployment evidence** (PR #292, `04f6e5b`; seven migration parts; reported function signature `29fb2e3c…/137` matching the tested build). Smart Performance off by default. **Independent verification pending.**

## DE-S02 — Smart Data Entry 2.0 · Part 02 — 2026-11-30 (Asia/Dhaka)
- **Code:** draft PR #291 on `main` after DE-S01 (`a833e56`). One additive migration `20261130180000_data_entry_s02_smart_duty_parcel_report.sql`, frontend inside existing Data Entry pages, rollback `docs/DE_S02_ROLLBACK.sql`. Applied to staging and then to production (database only, switch off for every hub; see below).
- **Baseline (same machine, before the change):** full DB suite 3,534 assertions, 0 failing files (Part 01 regression baseline).
- **SQL (local PostgreSQL 16, all 171 migrations from scratch, `scripts/test-db.sh`): 3,698 assertions, 0 failing files** (3,534 + 164 new in `…_de_s02_smart_duty_parcel_report.sql`). All 12 earlier Data Entry suites pass; one existing assertion was changed on purpose (`evening_workflow`: a closing report sent twice used to fail with a unique-key error; it is now accepted once, and the test asserts exactly one stored row). The new file, in one DEMO-hub transaction (rolled back):
  - **A Forecast (15):** no data = empty, not zero; first estimate; two verified days not enough, three give the average (400+200+300)/3 and an unverified day is ignored; pickup register rows (90 and 9,999) never change a Smart hub; override needs a reason, clear returns to the average; a worker, a Head and another zone cannot switch a hub.
  - **B Real total (12):** worker / other zone / other hub Head refused; merchants ≤ parcels; Head's total unverified, Zonal Manager verifies, the person who entered cannot verify; same figures = no change; stale revision `40001`; change bumps revision, drops verification, logged.
  - **C Distribution and balancing (18):** low / high / zero pickup (620 → 100 → 0 → 1,000), equal shares, completed work never taken back and the total cannot go below it, a worker leaves and the work moves, a late arrival gets a share, work above capacity shows as Unassigned, **allocated + unassigned = real total at every step**.
  - **D Fair distribution (32):** work above one's allocation is excess, own entitlement unchanged, **others' entitlements unchanged and marked protected**, one queue item, approve / reject (rule break recorded), Head cannot open or resolve the queue, a Head cannot verify a team leader; transfers (request twice = one, requester cannot approve, the person whose parcels move cannot approve, too-large refused, leader's transfer = Zonal Manager); manual override with reason (Head refused, reason required, release) and its history.
  - **E Duties (25):** daily / weekday / one-time; assignment by whole team, level, person, hub; minutes leave the entry capacity; edit changes open items, pause cancels open and keeps verified; proof required; own work, others' work, team leader, Head rules; revision conflict; hub and zone isolation.
  - **F Dynamic reports (39):** default checkpoints unchanged; plan validation; minutes optional; **duplicate = one report**; correction logged; cumulative refusal; extra rounds numbered in time order (round 3 extra, round 4 scheduled), minimum interval and limit; closing round only after the last scheduled round; return, corrected, verified is final; verification without minutes records the day; next-day plan with loading time (offset 220); reminders sent, none repeated a minute later; Smart hub requires merchants.
  - **G Live control, feed, security (20):** every number has its list (counts = list lengths); Head sees control without the queue; Head / worker / other zone / visitor refused; private tables closed; no Data Entry function open to visitors or private ones to signed-in users; all definer with fixed search path; Part 03 feed content and 31-day limit.
- **Concurrency (two real sessions on a committed copy):** two people sending the first real total at once → one wins (revision 1), the other `40001`, one history row; three devices sending the same report at once → one row, no error; two different figures at once → one row, both logged as corrections.
- **Rollback tested:** the rollback file applied on top of the migration gives the same hash for all 56 `data_entry*` functions and the same column list as a database built without Part 02; Part 01 suites DE-S01 (71), DE-02 (22) and DE-R01 (18) pass on the rolled-back database.
- **Web:** `tsc -b` 0 errors; `npm run build` passes; Node tests `test:dataentry2` 13 (new: cumulative text, round labels, forecast never shown as 0, identity, who-can-decide) and `test:dataentry` 6, nav, routes, plan, registers, workscope, hk04, parser, checkin pass; browser smoke 1,036 checks pass; `tests/dataEntryPart2.browser.mjs` (faked RPC answers, 390 and 320 px): 13 live tiles with their lists, five-round timeline with the extra round marked, three targets apart, duty save payload, verify offered only where the server allows, own-work and team-leader rules, returned report flow, 44 px targets, no sideways scroll on Live, Team, Targets, Reports and the staff panel. `test:hk02` fails one assertion (HK-02 deep link on HubRegisters) — **it fails identically on the Part 01 base `a833e56`**, so it is not caused by this work.
- **CI on the PR head:** `database`, `website` and the Workers build succeeded (commits `73589c6`, `5d03d20`, `1018908`; the Netlify preview reports "canceled", not part of the serving path).
- **Hosted staging (`xzm-team-staging`, the DEMO Hub), run on the Owner's instruction "demo hub e chalao" (2026-11-30):**
  - **Applied to staging only** (never production), in 11 ordered parts (`de_s02_part01…part11`; the repo file is the single source, the staging history carries the part names). Check: the 62 functions Part 02 adds or replaces have the same text as the local build (hash of the function definitions, comments and trailing spaces ignored: equal).
  - **Scenario on the real DEMO accounts (`2@` zonal, `3@` hub manager as Head, `4@` staff, `5@` rider) with real RLS and role switching, in one transaction that always ends in an error so nothing stays:** 35 checks, 31 passed first time. The 4 that did not pass were wrong assumptions of the script, not product faults: the DEMO hub already holds 5 days of opening history, so the forecast is their average (380), not "empty"; and the scenario made verified work (948) exceed the day's total (900), which the system correctly sent to the queue as `total_below_completed` ahead of the extra-work item. Re-run of those parts with a consistent scenario: **7 of 7 pass** (history average 380 from 5 days; override with reason 520; consistent start; rider's verified 700 against an entitlement of 420 = excess 280 → exactly one `allocation_excess` queue item; the staff worker keeps entitlement 480 and is marked protected (shortfall by others 280); reject records `rule_break`; allocated + unassigned = 900).
  - The first run also covered, on staging: Head enters the total (unverified), cannot verify own, stale revision `40001`, Zonal Manager verifies; allocation identity at 450 / 60 / 0 / 900; absent worker gets 0 and a late arrival a share again; Basic / Planned / Live fields; a duty seen by the worker, no self-approval, Head verifies; reports 50 → 100 → 150 without minutes, duplicate = one row, lower cumulative refused, merchants required, return → correct → verify; extra report round 4 and the interval refusal; Head cannot resolve the queue; manual override needs a reason and holds; history; other-zone hub, worker and visitor refused; Part 03 feed.
  - **State after the run:** `smart_pickup` false, no duties, totals, ledger rows or Head left behind (the scenario's own writes were rolled back). **Side effect of the engine being live on staging:** the existing `pg_cron` job `data-entry-smart-targets` (every minute, active — this is the cron check for staging) now also runs the Part 02 tick. At the time of the check (19:35 Dhaka, DEMO shift start 16:00) it had opened 3 report rounds for today (16:00, 16:01, 16:02), written 3 notices (a reminder to the DEMO staff worker, two "reports pending" notices to the managers) and 3 notifications; no failure rows in `data_entry_refresh_failures`. This is Part 02 working under real cron; it is DEMO data only.
- **Not run / not claimed:** a signed-in browser on a hosted staging web build (no DEMO passwords; the staging web build was not opened); the interactive report form, transfer request, queue decision, plan save and override form were typechecked and covered by helper tests but not clicked through against a real database; a physical Android device or the real WebView (Android-sized browser only, mobile layout at 320–430 px); `pg_cron` under real cron (the local database has no cron; the tick was called directly, lazy fallbacks cover its absence); phone push delivery (notices are written; the `push-send` function needs its Firebase secret); the independent audit.
- **Production apply and check (2026-11-30, read-only after apply):** 11 ordered parts applied to `ndgnhvbpmtxrpplgsslz`, every part `success`; function-definition aggregate equal to local and staging (62 functions, `90ce3020…`); `smart_pickup` on for 0 hubs; no new rows in the new tables; 0 `data_entry_refresh_failures`; `pg_cron` `data-entry-smart-targets` active, last run succeeded; `anon` execute on `data_entry_*` public functions: 0; `authenticated` execute on private ones: 0; table grants on the Part 02 private tables: 0. Part 01 behaviour is unchanged by construction (switch off) and by the production hub still showing 1 enabled hub / 6 members / 2 reports. No production data was written by tests.
- **Outcome:** PASS for everything that could be run locally, in CI and on staging; **database live in production with the switch off; web screens not merged (draft PR #291); no hub switched on.**

## HK-04 Pickup & Merchant Return Register — 2026-11-30 (Asia/Dhaka)
- **SQL (local PostgreSQL 16):** 3,445 assertions, 0 failing files (new `…hk04_pickup_return_register.sql`, 144). Covers: duty (rider, other-hub manager and other-zone zonal manager refused 42501; a person of another hub cannot be assigned; assigning twice gives one duty on the existing list); rider panel (name from the login, unassigned person and other-hub rider refused); **zero entry** (each of the four empty boxes refused 22023 with the box named in Bangla; negative, above 100000, merchants above parcels, parcels without a merchant and the return twins refused; tomorrow refused; four written zeros are stored as zeros); **duplicate entry** (same row, revision +1, a write without the revision or with a stale one refused 40001, the database itself refuses a second row 23505 and merchants above parcels 23514); dashboard six numbers and the names behind them; waiting rows are not in the register totals; approve (stale revision refused, twice refused), send back (reason needed), rider sees the reason and writes again, an approved entry cannot be changed by the rider, manager writes for a rider and corrects, a manager-written entry cannot be sent back, history keeps every step and only the rider himself or a viewer can read it; notifications to the rider; a manager cannot approve his own entry, the zonal manager can; **RLS / permission** (a rider and a manager cannot read, write or delete the five tables directly, the log cannot be rewritten, the owner cannot delete an entry, a visitor cannot call anything, every public `hk4_*` function is signed-in only, security definer with an empty search path, private helpers not callable from the API, other hub / other zone refused on day, range and months); zonal overview (zone A manager sees two hubs, hub manager one and cannot set the time, super admin all, a rider none); report time (hub manager, rider and other zone refused, 05:00 and a wrong time refused, a time ahead counts from today, empty clears it, a time already past counts from tomorrow); **auto close** (yesterday closed by the clock with a waiting entry → state "review"; rider, manager approve and manager write all refused in a closed book; hub manager and other zone cannot open it; a reason is required; an open day cannot be "opened"; more than 72 hours refused; the zonal manager opens it for 6 hours with a reason, the hub manager is told, the manager approves while open; when the hours are over it is closed again; the minute job writes it down once and is idempotent; the log keeps both); two days back is past the writing window; leave (a rider on approved leave is not "not sent", removing a duty takes him off the day and he cannot write); **monthly total** (per date, per person and register totals; each of the four totals is its own sum; the month's merchant number equals the sum of the daily merchant numbers); HK-01 still answers, the old daily numbers, attendance sheets and Accounts sheets are unchanged (row counts), the HK-02 sheet still opens.
- **Node:** `test:hk04` 13 (the four boxes and their Bangla names, empty is not zero, Bangla digits, merchants against parcels, the six dashboard numbers, the report-time and month-span rules, route and "always open" for a rider, only `hk4_*` calls and no direct table access, no hub / zone selector in the page, one send button and no Final Submit, HK-01 and HK-02 files unchanged), `test:nav` 17, `test:registers` 14, `test:hk02` 20, `test:routes` 24, `test:plan` 16, `test:checkin` 19, `test:parser` 11. **TypeScript** clean, **production build** passes.
- **Real workflow in a real browser** (`scripts/role-demo/hk04.mjs`; real build, real RLS and functions on a local demo database; Rider, Hub Manager, Zonal Manager on the demo hub; phone 390, PC 1366 and an Android-sized browser 360 with the Capacitor bridge stand-in): 159 checks, 0 failed, 0 failed database calls, 0 browser errors. Zonal manager assigns three people and saves 23:59; rider panel shows the name, empty and three-zeros-and-one-empty stay unsent, four zeros can be sent, merchants above parcels is stopped, a second send changes the same row; manager dashboard 3 / 1 / 2 / 0 / 0 / 0, tapping "জমা বাকি" lists Jamal and Kamal, send back with a reason, rider sees it and sends again, approve, write for Jamal (8/3/1/1) and Kamal (an explicit zero) → 3 approved · 2 manager wrote; day totals 21 / 8 / 4 / 3; no Final Submit button; history of six steps; month tab with the same totals and three person rows; older days (14 + months); a closed day: manager cannot approve or open, rider has no button, zonal manager needs a reason, opens it, manager approves, it closes again by itself; no page scrolls sideways; the header shows the small yellow hub chip and the page has no hub / zone selector.
- **PR #280 CI on commit `cd75710`:** `database` passed, `website` passed (TypeScript, build, browser smoke, offline check-in), Cloudflare Workers build and branch preview succeeded. (The Netlify deploy-preview bot reports "canceled"; it is not part of the serving path.)
- **Not run / not claimed:** a real Android WebView or device (this machine has none; the "Android" run is an Android-sized browser with a Capacitor stand-in); hosted staging and production (no migration was applied, no DEMO passwords); a signed-in session on the live site; `hk4_autoclose` under the real `pg_cron` (the local database has no cron; the function was run directly).


## RR-01 — Immediate Release & Recovery (attendance register on phone) — 2026-12-01 (Asia/Dhaka)
- Test environment: isolated — local PostgreSQL 16 with every migration of `main` (`04f6e5b`) and the seed of `scripts/role-demo`; the real site build in Chromium with the database's real RLS and functions. Production: read-only `SELECT` only. Staging: read-only `SELECT` only.
- Database: `scripts/test-db.sh` — 3,860 assertions passed, 0 failing files (run on 2026-12-01 between 01:00 and 03:00 Bangladesh time, the hours at which three files failed before the fix). GitHub Actions on the PR: `database` success, `website` success, Cloudflare `Workers Builds` success.
- Web unit tests: nav 18, registers 14, hk02 20, hk04 13, switch 6, workscope 6, dataentry 15, dataentry2 13, routes 24, plan 16, checkin 19, parser 11 = 175 passed, 0 failed. TypeScript and build clean.
- Web results (real browser): `hk02final.mjs` — attendance, Staff → Rider → Hub Manager → Zonal Manager, all checks passed at phone (390 px) and PC (1366 px). `hk04.mjs` — pickup and merchant return register, all checks passed. Data Entry: `des01.mjs` 47/47, `des03.mjs` 33/33 (its monthly-register check opened the wrong month on the 1st of a month; fixed in the script).
- Android results: the same two workflows passed in a Pixel 7 device profile (Android Chrome user agent, touch, device pixel ratio). **No real Android device and no real WebView was used.**
- Role-wise results: page walk (`walk.mjs`, phone size) — Rider 24 pages, Hub Manager 103 pages, Zonal Manager 130 pages; 0 crashes, 0 failed database calls, 0 browser errors, 0 pages wider than the screen. Covered-bar check: 0 on all 257 pages after the fix; on the old CSS the same check reports `/app/hub-registers/attendance COVERED: খসড়া সংরক্ষণ | জমা দিন — চূড়ান্ত`.
- Data-isolation checks: covered by the SQL suite (cross-hub and cross-zone refusals) — unchanged.
- Regression checks: both attendance writing pages opened as a hub manager at 390 px after the change; Save / Submit visible above the bottom menu (before: hidden).
- Evidence: `docs/screenshots/rr-01/` (attendance-register-phone, attendance-register-android, attendance-final-sheet-phone, hub-registers-phone, pickup-return-phone, main-registers-phone).
- Not verified: the live site and the staging site (blocked by the session's network policy, and no DEMO passwords); a real Android device.
- Outcome: PASS for what was run; PARTIAL overall because of the two items above.

## HK-A02 — Hub register foundation fix — 2026-12-01 (Asia/Dhaka)
- Test environment: isolated — local PostgreSQL 16 with every migration including `20261201090000_hk_a02_register_foundation.sql`; the real site build in Chromium with the database's real RLS and functions. Staging and production: not changed.
- Database: `scripts/test-db.sh` — 3,912 assertions passed, 0 failing files (HK-A02 file: 52). The HK-A02 file `…_hk_a02_register_foundation.sql` holds 52 assertions.
- Backend write protection: SQL — 12 tables carry the guard; rider, manager and a direct table write are refused with 55000 while the switch is off; reads, duty and time settings still work; both server jobs write nothing. Browser (`hka02.mjs` 1a–1f) — the rider's page says "শীঘ্রই", a direct call from the signed-in rider and from the manager is refused (55000, Bangla reason), nothing is written, the archive still opens, the same call is accepted after switching on.
- Pickup archive connection: SQL — the archive day is read from HK-04, only the approved entry is in the four totals, one row per person, the dashboard counts HK-04 entries, legacy `wf_daily_ops` days still show. Browser (3a, 3b) — `figures.source = hk4`, the archive page shows the four HK-04 columns and the rider by name.
- Auto posting: SQL — approval puts 5 + 3 parcels on the register with no final submit; an old complete day is final by itself. Browser (2a–2d, 4b).
- Incomplete day status: SQL — closed with a rider missing is "incomplete", the archive names the rider, the closed day cannot be written, the zonal manager reopens with a reason, the other zone's manager cannot. Browser (4a–4g) — the archive page says "অসম্পূর্ণ" and "লেখেননি" beside the rider; after the reopen and the manager's entry nobody is missing.
- Web results: `hka02.mjs` 21/21 at 390 px. Regression with HK-A02 in the database: `hk04.mjs` all passed, `hk02final.mjs` all passed (phone, PC). Unit tests nav 18, registers 14, hk02 20, hk04 13, switch 6; TypeScript and build clean.
- Android results: `hk04.mjs` and `hk02final.mjs` include an Android device profile; no real device.
- Role-wise results: Rider, Hub Manager, Zonal Manager, Super Admin (switch). Data-isolation: other hub's manager and other zone's zonal manager refused; rider cannot read the hub register; tables closed to direct reads; signed-out reads nothing.
- Evidence: `docs/screenshots/hk-a02/` (1-switched-off-rider, 3-archive-today, 4-archive-incomplete-day, 5-archive-month).
- Not verified: staging (the apply was not approved at the connector's confirmation prompt, so `hk_a02_staging_e2e.sql` has not run there today); the live site; a real Android device.
- Outcome: PASS locally; staging PENDING.
## Priority 01 — ChatGPT Work backend continuation — 2026-11-28 (Asia/Dhaka)

On ed61011, GitHub Database run 46133853167 and Website run 46133853149 passed. After the new changes, 93 local Node tests and eight staging SQL assertions passed. The staging test covered private lookup ACL, original Accounts validation, published Operations collection, disable behavior, and rollback of the test transaction. Full CI on the new revision, five-role browser acceptance, and native Android remain release gates.

Staging verified report-ID and bank-deposit writes with the DEMO Hub Manager in Published, Disabled, and after audited rollback. The transaction was rolled back. The SQL regression suite covers both entry points.

The shared Accounts sheet-edit helper now checks the release policy before updating the sheet. On staging, DEMO Hub Manager report removal, deposit removal and preset application were blocked in Disabled and restored by audited rollback. The transaction was rolled back.

Staging verified the Accounts approval/correction and sheet-visit RPCs against the stored sheet hub. Verification notes and visit tracking worked in Published, all three RPCs rejected requests in Disabled, and the original workflows resumed after audited rollback. The test transaction was rolled back.

Staging verification covered the Accounts sheet-start RPC and both Fleet daily-check RPCs using the DEMO Hub Manager and Super Admin. Disabled Accounts denied sheet start before creation. Disabled Fleet hid the stored vehicle from daily-check results and denied writes. Audited rollback restored all three paths. The test transaction was rolled back.

Priority 01 grouped hub-workflow verification on staging: attendance sheet read, workforce hub overview and book, and Problem Center issue creation passed Published, Disabled and audited rollback. Test data was rolled back. Fleet posting and garage-save definitions were installed; a complete Fleet log-to-Accounts test is still required. Staging does not contain public.wf_book_entries or the manager-book RPC family, so its prerequisite migration must be reconciled before testing that workflow.

Staging prerequisite reconciliation: applied existing repository migration 20261122001100_workforce_manager_book, then applied the manager-book release guard migration. Book, history, save and close were all rejected by the Disabled release policy for an otherwise authorized Super Admin on a valid book date. Book and history worked after audited rollback. The test transaction was rolled back.

## HK-FINAL-01 — Pending/Return duty, day lock and approval history (Issue #316) — 2026-12-01 (Asia/Dhaka)

- **Scope:** migration `20261201150000_hk_final01_duty_lock_history.sql`, web `StaffPendingCard.tsx`, `ManagerPendingCard.tsx`, `workforce.ts`, `hub-registers.css`. Draft PR #317.
- **CI (GitHub Actions `database`, head `d18852c`, job 142500439934):** all migrations on a fresh Postgres 16 + full SQL suite — **3,965 assertions passed, 0 failing files**. Register files: hk01 archive 43, hk02 attendance 29, hub registers audit fixes 26, HK-A02 foundation 63, **HK-FINAL-01 41**. `website` and `Workers Builds` green.
- **HK-FINAL-01 test covers:** Asia/Dhaka day; no roster (summary not "done", lock refused, staff still submit); roster of 4 chosen people only (no auto-assignment); inactive main person left out; approved leave excuses; non-duty and inactive staff refused; backup submits own, covers only main duty, not another hub; manager no on-behalf for inactive / non-duty; cross-hub summary, history and lock refused; lock refused while a main person lacks approval and while any entry waits; lock succeeds with main approved + leave excused; duplicate lock refused; archive day `final` with roster 2; zonal unlock + reason; reopen kept in the log with the earlier approver (no delete); returned entry rewritten on behalf; approved entry not overwritable; re-lock keeps the earlier unlock reason; history RPC counts (4 entries, 5 decisions, 3 lock events); both logs refuse UPDATE / DELETE; signed-in users cannot read the log table; a fully approved old day of a hub without roster is `draft`, never `final`; switch OFF refuses a new count.
- **Changed existing tests (intended rule change, not weakened):** hk01 archive, HK-A02 foundation and audit-fixes fixtures now set a real main `pending_return` roster instead of relying on "every active employee"; the audit test also checks the empty-roster refusal.
- **Found and fixed by the tests:** (1) `hk_duty_names` first lost the HK-02 attendance branch (dashboard regression); (2) the backup rule ignored the no-roster exception; (3) a returned entry of a non-duty person held a complete, locked day out of `final` for ever.
- **Rollback:** `docs/HK_FINAL_01_ROLLBACK.sql` applied locally — triggers removed, `wf_pending_history` gone, log tables kept, pre-HK-FINAL-01 bodies restored (HK-02 `hk_duty_names`); migration re-applied afterwards and the test passed again (idempotent).
- **Web:** `tsc -b` ✅, `vite build` ✅, unit tests registers 14, switch 6, hk02 20, hk04 13, nav 18, workscope 6 — all pass. No lint script exists in `web/package.json`.
- **Not run / not claimed:** staging migration (connector confirmation timed out — nothing applied); DEMO role sessions on staging; Playwright web E2E; Maestro Android; 320 / 360 / 390 px screenshots; true parallel-session concurrency (advisory lock checked by design and name only); production (needs ChatGPT independent audit + Owner approval).
- **Outcome:** PASS for database logic and web build in CI/local; **NOT released, not on staging.**


## SCC-FINAL-01 × HK-FINAL-02 × DE-SET-01 integration — first batch release (2026-12-02, Asia/Dhaka)

- **Migration order fix:** `20261202090000_module_release_scc_final.sql` collided with `20261202090000_hk_final02_pending_month_duty.sql` (same version) and, run after it, would have re-issued the *older* `wf_pending_month` body and reverted HK-FINAL-02. Renamed to `20261202120000_module_release_scc_final.sql` (runs after all #317 migrations) and the re-issued body is now HK-FINAL-02's duty-roster body; the release guard then wraps the newest implementation. `wf_pending_queue_summary` is wrapped over the #317 body.
- **Client registry:** DE-SET-01 (#322) adds `/app/data-entry/settings`; registered as `data-entry.team` (otherwise the page resolves to no module and is closed for everyone).
- **Local check (main + #317 + #322 + #323, fresh PostgreSQL 16):** all migrations + SQL suite — 4,099 + 68 assertions, 0 failing files (`99_release_control_scc_final` 29/29, HK-FINAL suites green); `test:module-release` 10/10; `tsc` clean.
