# Backend Release Readiness — 2026-12-07 (Asia/Dhaka)

Owner brief: "XZM TEAM — Backend Finalization & Release Readiness" (Priorities 01–05).
Role: Backend Lead / Database / Security. **No production write, merge or deploy was made.** Production was only read
(aggregate counts, function list). Staging scripts all end with a `raise`, so the whole transaction is rolled back.

Builds on `audits/OPEN_PR_AUDIT_2026-12-06.md` (PR #346); work already done there is not repeated.

## 1. Evidence summary

| Check | Where | Result |
|---|---|---|
| All open backend PRs **together** (main + #343/#346 + #323 + #330/#340 + #333/#334 + #338) — every migration in order, full SQL suite | Local PostgreSQL 16, `scripts/test-db.sh` | **4,373 assertions, 0 failing files**, exit 0. No migration-order or function clash between the PRs. Only doc conflicts (AI_HANDOVER, CHANGELOG). |
| Employee = User role gap — dry run of the production shape | Staging, DEMO Hub, rolled back — `scripts/role-demo/role_sync_staging_dry_run.sql` | **9/9** (below) |
| HK-04 per-kind approval (#326 unchecked test plan) | Staging, DEMO Hub, rolled back — `scripts/role-demo/hk04_kind_staging_e2e.sql` | **12/12** (below) |
| Role gap on production today | Production, read-only aggregate | 18 Commission Rider + 20 Sorting + Loader (+1 Data Entry, see §2) |
| Staging ↔ production schema | Function list + md5 of definitions, both projects | Drift found (§4) |
| CI on every PR head | GitHub checks | All green (incl. #345 on recheck) except #330 (Web E2E *cancelled* by a concurrent staging run; its fix-PR #340 is green) |

## 2. Priority 01 — Role & Permission (#343, #346)

**Production, read-only (2026-12-07):** active logins missing their post's default role

| Post | Expected role | Holds now | Count | Hubs |
|---|---|---|---|---|
| Commission Rider | `rider` | `staff` | 17 | 1 |
| Commission Rider | `rider` | `manager` | **1** | 1 |
| Sorting + Loader | `loader` | `staff` | 20 | 2 |
| Data Entry | `staff` | `data_entry` | 1 | 1 |

* **Owner attention:** one *Commission Rider* login holds `manager` (and not `rider`). The add-only sync would add `rider`
  and keep `manager`. Decide whether that person should keep manager rights — the sync never removes a role.
* The Data Entry row: the post's default is `staff`, the person holds `data_entry`. A blanket sync would add `staff`.
  Either set the Data Entry post's default to `data_entry` first (#343 decision 3), or skip that row (run per hub/employee).

**Staging dry run (production shape rebuilt on the DEMO Hub, all rolled back) — 9/9**

| # | Step | Result |
|---|---|---|
| 01 | Super Admin report shows 38 gaps (18 rider + 20 loader) | ✅ |
| 02 | Dry run: each grant in a sub-transaction that is undone → 38 would_grant, 0 refused, 0 kept | ✅ |
| 03 | Hub Manager: **sees** the 38 gaps but grant is refused (`42501 Not authorised to assign this role at this scope`) | ℹ️ by design (escalation check) — the rollout must be run by the Super Admin |
| 04 | Rider: sees no gaps, grant refused `42501` | ✅ |
| 05 | Apply as Super Admin → 38 grants, 0 gaps left | ✅ |
| 06 | Add-only: all 38 still hold `staff` | ✅ |
| 07 | Grants are at the DEMO-hub scope only | ✅ |
| 08 | Second run is a no-op | ✅ |
| 09 | Anonymous refused | ✅ |

The staging transaction created the two posts and a `loader` role with **0 permissions** (as on production), because staging has neither.

**Role matrix:** the proposal is `ROLE_PERMISSION_MATRIX.md` (PR #346). Production facts for the Owner's sign-off:

| Role | Permissions on production | Holders | Default role of posts |
|---|---|---|---|
| `staff` | 1 | 59 | Auto Driver, Driver, Helper, Security Guard, Hub CC, Data Entry |
| `rider` | 1 | 11 | Commission Rider |
| `loader` | 0 | 3 | Sorting + Loader |
| `manager` | 6 | 10 | Manager, Assistant Manager |
| `zonal_manager` | 7 | 1 | — |
| `data_entry` | 1 | 5 | — |
| `driver`, `helper` | 0 | 0 | — |
| `super_admin` | 2 | 1 | — |

Day-to-day access on production comes mostly from always-open pages + assignment checks, not role permissions, so adding
`rider`/`loader` changes little today (rider +1 permission, loader +0). Staging roles are much richer (`hub_manager` 124,
`rider` 14) — staging is **not** a faithful copy of production permissions.

**Web ↔ Android:** one source (`web/`, Capacitor), the same RPCs, RLS and roles — permissions cannot differ by platform.
The only per-platform switch is SCC module release (`platforms: web/android`); direct API calls apply the
**intersection** (a module off on Android is also closed at the API), so Android can never get more than Web.

## 3. Priority 02 — Release blockers

### #326 HK-04 approval — resolved as a contract issue, not a data bug
#326's body says "`hk4_decide` is unchanged — it approves / sends back one side". That stopped being true with migration
`20261202210500_hk04_legacy_decision.sql` (same PR): **`hk4_decide` is now the one-card legacy action and decides
both sides together**, guarded by the group revision token from `20261202210600` (`hk4_group_revision`). The per-side
action is **`hk4_decide_kind`**. The first staging run, following the PR text, sent back both sides — that is the
"approval problem". Both contracts now have staging proof:

| # | Step (DEMO Hub, rider 5@, manager 3@, staff 4@) | Result |
|---|---|---|
| 01–02 | Rider cannot decide own row; staff cannot decide another person (`42501`) | ✅ |
| 03 | Stale revision refused (`40001`) | ✅ |
| 04 | `hk4_decide_kind` sends back **pickup only**; return stays approved | ✅ |
| 05 | Approved return is read-only for the rider (`42501`) | ✅ |
| 06 | Rider corrects pickup → waiting again; return untouched; no cross-side numbers | ✅ |
| 07 | Manager approves corrected pickup; both approved | ✅ |
| 08 | Entry log keeps every step | ✅ |
| 08b | Legacy `hk4_decide` (today's one-card Web/Android) sends back **both** sides | ✅ |
| 09 | `hk4_range` has per-kind totals; sent-back rows drop out (approved only) | ✅ |
| 10–11 | `hk4_day` answers the manager; anonymous refused | ✅ |

**Rule for the two-card UI (PR-UI-01 PR-2, frontend):** call `hk4_save_kind` + `hk4_decide_kind` per card; keep
`hk4_decide` only for the old one-card view and pass the card's `revision` (group token), never a row revision.

**Production gap:** #326 is merged to `main`, but **none of its 7 migrations (`20261202210000` … `210600`) are on
production.** Today's production frontend uses only `hk4_my/day/decide/range/months`, which exist there, so nothing is
broken now — but any frontend that calls `hk4_save_kind`/`hk4_decide_kind` must not deploy before these migrations.
Owner approval needed to apply them.

### #323 SCC, #338 release follow-ups
Both clean against `main`, CI fully green (incl. Android E2E), and they merge cleanly together with every other backend
PR (integration run above). No backend fix was needed. Open item from #343: the two new `rbac_*` RPCs have no SCC
module guard — decision for SCC (they already require `system.user.*` permission).

## 4. Staging ↔ production schema difference

Functions in `public`/`private`: production 998, staging 1,186.

**Only on production (no migration file on `main` — drift risk R-003):**
`public.wf_hub_register_status`, `public.wf_hub_register_submit`, `private.wf_hub_register_source`,
`public.wf_pending_hub_on`, `public.is_menu_admin`, `public.log_position_menu_change`.
They come from production-only migrations `manager_hub_registers`, `role_based_menus`, `role_sidebar_menu_system`
(#210 and hand-applied menu work). Recommend: export them into a repo migration (`create or replace`, no behaviour
change) so a rebuild from `main` reproduces production.

**Only on staging (public API):** SCC `module_release_*` (#323), `hk4_save_kind`/`hk4_decide_kind` (#326),
`hk_expense_*` (#330/#340), `hr_account_invite_*` (#333/#334), `rbac_designation_role_gaps/sync` (#343) — expected,
all waiting for production approval — plus `wf_mb_*` (workforce manager book) that **production dropped** on 2026-11-22
(`drop_workforce_manager_book`) but staging re-created on 2026-11-28. Recommend dropping `wf_mb_*` on staging so it
matches production (Owner to approve; staging-only).

**Same name, different body:** 273 functions, mostly the SCC guard wrappers (public → private) and DE/HK hand-applied
variants on staging. Not individually reviewed here.

**Roles:** production has `loader`, `driver`, `helper`, `data_entry`, `manager`; staging has `hub_manager` etc. and none
of those five.

## 5. Priority 03 — ChatGPT frontend PRs, backend check (no frontend file changed)

| PR | Backend it uses | Verdict |
|---|---|---|
| #345 Rider refresh | `da` rider line send/withdraw (#328, on production) — no new RPC | ✅ backend ready |
| #347 Data Entry report day | `data_entry_shift_action('report')` → `private.data_entry_report_save` | ✅ server binds the report to the caller's own team row, a 90-day window, the due round (`data_entry_report_due`), leave, cumulative order, and locks verified reports — a wrong client day cannot write another day/person |
| #341 Staff reminder | `wf_ops_mine` (existing) | ✅ no backend change |
| #337 Driver/Helper | `fleet_mine`, `fleet_hub_report`, `fleet_request`, `vehicle_log_save` | ✅ `fleet_hub_report` allows only the vehicle's own driver/helper, same-zone hub, last 3 days, own-vehicle photo path; covered by `99zzzzz_fleet.sql` |
| #342 / #344 Sorting | `sorting_dispatch_start/step/board`, `sorting_receive_with_location` | ✅ #344 adds 7 SQL assertions (five-person flow), CI `database` green |

## 6. Priority 04 — pending backend PRs

| PR | State |
|---|---|
| #330 + #340 Expense Khata | Green (#340); #330 needs one Web E2E re-run (cancelled, not failed). Merge order #340 → #330 → main. In the integration run. |
| #328 Rider Accounts | Merged; migration on production (`rider_own_lines_edit_withdraw`). Done. |
| #333 + #334 Account Invitation | Green; merge #334 → #333 → main. In the integration run. Invite functions on staging only. |
| Security | Previous probe (#346): 0 tables without RLS, 0 definer functions without fixed `search_path`, no anon writes, no public bucket. Still open (low): revoke `private.write_audit` / `private.bootstrap_super_admin` from `authenticated`. |

## 7. Production Release Ready?

| Item | Ready | Owner approval needed |
|---|---|---|
| #343 + #346 role sync | **Yes** (code + tests + staging dry run) | Merge; decide the 1 rider-with-manager and the Data Entry default; then Super Admin runs dry run → pilot hub → rest |
| #326 HK-04 kind split | **Yes for DB**, frontend PR-2 must use `*_kind` | Apply the 7 migrations to production before any two-card frontend |
| #323 SCC | Yes (CI green, rollback file) | Production apply + merge |
| #338 | Yes | Merge |
| #330/#340, #333/#334 | Yes after #330 E2E re-run | Merge order + production apply |
| Schema drift (§4) | — | Approve back-filling the 6 production-only functions into a repo migration; approve dropping `wf_mb_*` on staging |
