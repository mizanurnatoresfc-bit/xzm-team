# Open PR audit — 2026-12-06 (backend, database, security)

Read-only review. No PR was closed, merged or force-pushed. "Close?" is a recommendation for the owner.

## Today's list

| # | Item | State | CI (head) | Verdict |
|---|---|---|---|---|
| #343 | Employee = User, designation role report + add-only sync | open, clean | all green (database ✅, Web E2E ✅, Release Gate ✅) | Done. Full local suite on its head: **4098 assertions, 0 failing files**. Part 2 (batch dry-run / apply / undo) stacked on it in this branch. |
| #323 | SCC-FINAL-01 System Control Center + release guards | open, clean, not draft | all green incl. Android E2E | Backend + guards complete per its body; waits for owner production approval (`docs/SCC_FINAL_01_ROLLBACK.sql`). |
| #330 | HK-Expense-01 hub expense register | open, behind main | database ✅, Release Gate ❌ | Release Gate failed only because staging Web E2E was **cancelled** (concurrent staging run), not a test failure. |
| #340 | fix into #330: admin keeps role assignment + expense SQL tests | open into `hk-expense-01` | all green | Merge #340 → #330 first, then #330 → main. Its large diff is main merged into the branch, not new work. |
| #326 | HK-04 pickup/return kind split | **merged** 2026-12-03 | green | Done. Staging carries hand-applied `hk04_*` variants (see "staging drift"). |
| #328 | Rider own lines edit/withdraw | **merged** 2026-12-03 | green | Done. |
| #333 | REF-01a invite (prepare) | open, clean | all green | Done in code; staging apply was blocked on an isolated DB (Supabase branching needs Pro). |
| #334 | REF-01a claim + #333 CI fixes, into #333 | open, clean | all green | Merge #334 → #333, then #333 → main. |
| #344 | Sorting dispatch role regression test (test-only) | open | database ✅, Release Gate ❌ (E2E cancelled) | Its 7 SQL assertions pass in CI `database`. Cancelled E2E re-run requested today. Companion of #342 (UI), not a duplicate. |

## Security review notes

* **#330 expense permissions:** `hk.expense.view` goes to `staff`, `rider`, `driver`. Checked: a holder can submit and read **only their own** entries (`private.hk_expense_can_read`: author = me, or `approve`/`configure`); vouchers bucket is private with the same check. OK.
* **#343 RPCs on staging:** `rbac_designation_role_gaps` / `_sync` are `SECURITY DEFINER`, `search_path=''`, not executable by `anon`. OK.
* **Staging probe:** 0 public tables without RLS; 0 `SECURITY DEFINER` functions without a fixed `search_path`; only `public.branding()` callable by `anon`; no anon table writes; no public storage bucket. Advisor: 0 ERROR; WARN = leaked-password protection off, `pg_net` in `public`.
* **Defence in depth (low):** every `private.*` function is executable by `authenticated` (by design, `grant execute on all functions in schema private`, so RLS helpers work). Safe only while `private` is not an exposed API schema. Two of them write: `private.write_audit` (any audit row) and `private.bootstrap_super_admin` (refuses once a Super Admin exists). Recommend revoking both from `authenticated` in a later migration; not done here (other functions may call them as the definer, which a revoke does not affect, but it needs its own test run).

## Staging drift

Staging holds migrations of PRs not on `main` (#323, #330/#340, #333/#334, #343) and hand-named variants of #326. Staging also **lacks** the `loader`, `driver`, `helper`, `data_entry` roles that exist on production. Staging is therefore not a faithful copy of production for role tests; local PostgreSQL with all migrations is the reliable gate.

## Older open PRs — duplicate / no longer needed (owner to close)

| # | Title | Why |
|---|---|---|
| #147 | Release 01: Super Admin foundation preview | Superseded by #323 (SCC-FINAL-01, which itself supersedes #226). Conflicting. |
| #197 | Fix hub register pending review gaps | Superseded by merged HK-01/HK-02/HK-A02/HK-FINAL register work. Conflicting. |
| #210 | Manager hub register review and submission | Same area as #197; superseded by merged HK registers. Conflicting. |
| #223 / #224 | XZM-013 recurring duty phase 2A/2B | Duty work shipped as HK-FINAL-01/02 (`hk_final01_duty_lock_history`, `hk_final02_pending_month_duty`). #223 is only a draft doc. Conflicting. |
| #178 | sidebar respects role page list for ALWAYS-open pages | `navAccess.ts` on main now owns this rule (`ALWAYS`, `pageState`). Conflicting. |
| #253 | List tool control step 1 | `system.list_tools.*` permissions already on main (`list_tool_permissions`, `list_tools_permission`) and on staging. Re-check the remaining UI part, else close. |
| #151 | Morning attendance / route publication / auto-submit | Overlaps merged `morning_input`, `route_morning_window`; conflicting since 2026-11-24. |
| #136 / #137 / #138 | Old duplicate-audit / UI check / smoke fixes | Conflicting since 2026-11-23; smoke tests have since been rewritten. |
| #142, #145 | WIP planning doc / collaboration doc | Docs only; merge or close, no code risk. |

Still relevant, not duplicates: #337 (fleet driver/helper panel, ties to the Driver/Helper matrix), #338 (release follow-ups), #314 / #308 / #175 / #134 (Android release pipeline), #220 (Problem Center), #295 (role audits; read together with `ROLE_PERMISSION_MATRIX.md`).
