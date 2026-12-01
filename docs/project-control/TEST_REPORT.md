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

## HK-A02 — Production release verification — 2026-12-01 09:46–09:48 (Asia/Dhaka)

- Production `ndgnhvbpmtxrpplgsslz`, after the Owner-approved merge (`e54f1eb`) and file 4 migration. Read-only checks.
- **Passed:** 12/12 guards; 3/3 new functions; 10/10 replaced or new function bodies identical to Staging (md5); data snapshot unchanged
  (48 draft sheets, 744 lines, 1,016 waiting marks, 0 HK-04, 0 pending, 0 locks; migrations +1); switches on; `anon` revoke on
  `private.wf_day_locked`; both cron jobs succeeded on their first run after the migration (09:47); no database error or switch refusal
  in the Production log; Workers production build of `e54f1eb` success; CI on the merged head: website, database, Workers, apk ✅.
- **Not run (blocked / Owner):** signed-in check on xzmteam.com (network-blocked here); real Android phone (guide + Staging APK ready).
- **Outcome:** PASS (database and build); live UI check pending (Owner).

- Independent read-only catalog verification: migration recorded as 20261201094603, 12 guard triggers and three named private functions found; no new functional test run.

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

- Independent read-only catalog verification: seven public DE-S03 RPC names exist; functional acceptance remains pending.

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
