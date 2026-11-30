# TEST_REPORT

> Per-task test evidence। প্রতিটি approved task-এর test result এখানে append হবে।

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

## HK-04 Pickup & Merchant Return Register — 2026-11-30 (Asia/Dhaka)
- **SQL (local PostgreSQL 16):** 3,445 assertions, 0 failing files (new `…hk04_pickup_return_register.sql`, 144). Covers: duty (rider, other-hub manager and other-zone zonal manager refused 42501; a person of another hub cannot be assigned; assigning twice gives one duty on the existing list); rider panel (name from the login, unassigned person and other-hub rider refused); **zero entry** (each of the four empty boxes refused 22023 with the box named in Bangla; negative, above 100000, merchants above parcels, parcels without a merchant and the return twins refused; tomorrow refused; four written zeros are stored as zeros); **duplicate entry** (same row, revision +1, a write without the revision or with a stale one refused 40001, the database itself refuses a second row 23505 and merchants above parcels 23514); dashboard six numbers and the names behind them; waiting rows are not in the register totals; approve (stale revision refused, twice refused), send back (reason needed), rider sees the reason and writes again, an approved entry cannot be changed by the rider, manager writes for a rider and corrects, a manager-written entry cannot be sent back, history keeps every step and only the rider himself or a viewer can read it; notifications to the rider; a manager cannot approve his own entry, the zonal manager can; **RLS / permission** (a rider and a manager cannot read, write or delete the five tables directly, the log cannot be rewritten, the owner cannot delete an entry, a visitor cannot call anything, every public `hk4_*` function is signed-in only, security definer with an empty search path, private helpers not callable from the API, other hub / other zone refused on day, range and months); zonal overview (zone A manager sees two hubs, hub manager one and cannot set the time, super admin all, a rider none); report time (hub manager, rider and other zone refused, 05:00 and a wrong time refused, a time ahead counts from today, empty clears it, a time already past counts from tomorrow); **auto close** (yesterday closed by the clock with a waiting entry → state "review"; rider, manager approve and manager write all refused in a closed book; hub manager and other zone cannot open it; a reason is required; an open day cannot be "opened"; more than 72 hours refused; the zonal manager opens it for 6 hours with a reason, the hub manager is told, the manager approves while open; when the hours are over it is closed again; the minute job writes it down once and is idempotent; the log keeps both); two days back is past the writing window; leave (a rider on approved leave is not "not sent", removing a duty takes him off the day and he cannot write); **monthly total** (per date, per person and register totals; each of the four totals is its own sum; the month's merchant number equals the sum of the daily merchant numbers); HK-01 still answers, the old daily numbers, attendance sheets and Accounts sheets are unchanged (row counts), the HK-02 sheet still opens.
- **Node:** `test:hk04` 13 (the four boxes and their Bangla names, empty is not zero, Bangla digits, merchants against parcels, the six dashboard numbers, the report-time and month-span rules, route and "always open" for a rider, only `hk4_*` calls and no direct table access, no hub / zone selector in the page, one send button and no Final Submit, HK-01 and HK-02 files unchanged), `test:nav` 17, `test:registers` 14, `test:hk02` 20, `test:routes` 24, `test:plan` 16, `test:checkin` 19, `test:parser` 11. **TypeScript** clean, **production build** passes.
- **Real workflow in a real browser** (`scripts/role-demo/hk04.mjs`; real build, real RLS and functions on a local demo database; Rider, Hub Manager, Zonal Manager on the demo hub; phone 390, PC 1366 and an Android-sized browser 360 with the Capacitor bridge stand-in): 159 checks, 0 failed, 0 failed database calls, 0 browser errors. Zonal manager assigns three people and saves 23:59; rider panel shows the name, empty and three-zeros-and-one-empty stay unsent, four zeros can be sent, merchants above parcels is stopped, a second send changes the same row; manager dashboard 3 / 1 / 2 / 0 / 0 / 0, tapping "জমা বাকি" lists Jamal and Kamal, send back with a reason, rider sees it and sends again, approve, write for Jamal (8/3/1/1) and Kamal (an explicit zero) → 3 approved · 2 manager wrote; day totals 21 / 8 / 4 / 3; no Final Submit button; history of six steps; month tab with the same totals and three person rows; older days (14 + months); a closed day: manager cannot approve or open, rider has no button, zonal manager needs a reason, opens it, manager approves, it closes again by itself; no page scrolls sideways; the header shows the small yellow hub chip and the page has no hub / zone selector.
- **PR #280 CI on commit `cd75710`:** `database` passed, `website` passed (TypeScript, build, browser smoke, offline check-in), Cloudflare Workers build and branch preview succeeded. (The Netlify deploy-preview bot reports "canceled"; it is not part of the serving path.)
- **Not run / not claimed:** a real Android WebView or device (this machine has none; the "Android" run is an Android-sized browser with a Capacitor stand-in); hosted staging and production (no migration was applied, no DEMO passwords); a signed-in session on the live site; `hk4_autoclose` under the real `pg_cron` (the local database has no cron; the function was run directly).

## DE-R02 — Cumulative merchant count — 2026-11-30 (Asia/Dhaka)
- **Code:** `main` `1724782` plus `supabase/migrations/20261130150000_data_entry_merchants_cumulative.sql` (one `create or replace function`, the DE-02 body of `data_entry_shift_action` plus one check) and `docs/DE_R02_ROLLBACK.sql`. No frontend change.
- **SQL (local PostgreSQL 16, all migrations):** 3,472 assertions, 0 failing files (3,319 + 9 new in `…_de_r02_merchants_cumulative.sql` + 144 from HK-04 that arrived on `main`). The new test: fewer merchants than the first check-in refused and nothing stored; equal accepted; fewer than the second at the closing check-in refused; growing 10, 10, 12 accepted; an earlier check-in submitted late with more merchants than the closing one refused; an empty count accepted and stays empty; entries rule unchanged. Red/green: **fails on the old function** (first assertion "statement succeeded but should have failed"), passes with the migration, fails again after `DE_R02_ROLLBACK.sql`, passes after re-applying; after all of this `anon` has no execute and `authenticated` has.
- **Read-only pre-flight, production `ndgnhvbpmtxrpplgsslz` and staging `mbpjvqeizwjjsvnbjerb`:** the body of `data_entry_shift_action` (whitespace-stripped md5 `17be941feaabf992d44d46431801e0e6`) equals the DE-02 body in the repo on both; grants identical (anon no, authenticated yes). Latest migration: production `20261130105121`, staging `20261130104644`.
- **Not run:** staging DEMO Hub test and production application — approval requested, nothing applied. No browser test (no screen changed; a refused report shows the server's message).
- **Outcome:** PASS locally; waiting for the owner's approval for staging and then production.

