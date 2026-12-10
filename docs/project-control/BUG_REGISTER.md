# BUG_REGISTER

> Open bugs with reproduction, impact, owner, fix status।

Format:
```
### B-###: <title>
- Reported: YYYY-MM-DD
- Severity: critical / high / medium / low
- Area: web / android / db / integration
- Repro: ...
- Expected: ...
- Actual: ...
- Owner: ...
- Status: OPEN / IN_PROGRESS / FIXED / CLOSED
- Fix PR: ...
```

---

## Open

### B-003 — Attendance Save / Submit bar hidden behind the phone bottom menu
- Reported: 2026-12-01 (found by RR-01 in a real browser at 390 px and a Pixel 7 profile; HK-A01 F-10 had it as a guess)
- Severity: critical
- Area: web / android
- Repro: sign in as a hub manager on a phone, open খাতা লেখা → হাজিরা খাতা (or হাজিরা খাতা → হাব → ফাইনাল খাতা). Fill the lines.
- Expected: "খসড়া সংরক্ষণ" and "জমা দিন — চূড়ান্ত" stay visible while filling.
- Actual: the bar is `position: sticky; bottom: 0` and the bottom menu is `position: fixed` with a higher z-index, so the bar sits behind the menu until the page is scrolled to its very end. Production: 48 daily sheets, 0 submitted (read-only query, 2026-12-01).
- Owner: Claude
- Status: FIXED in PR #300 (not released yet)
- Fix PR: #300

### B-004 — Three SQL tests fail by date or hour (CI red on the 1st of a month / before 10:00 Dhaka)
- Reported: 2026-12-01
- Severity: medium (test only; no product fault)
- Area: db tests
- Repro: run `scripts/test-db.sh` on the 1st of a month, or between 00:00 and 10:00 Bangladesh time.
- Actual: `50_hr_pay_leave.sql` updated "yesterday" (previous month, no row, so the lock was never tested); `…de_s01_independent_operations.sql` stamped marks with the real clock while the test clock said 10:30; `…de_s03_smart_performance.sql` compared this month's duty days with all duty days.
- Owner: Claude
- Status: FIXED in PR #300
- Fix PR: #300

### B-001 — Problem Center mobile UI review
- Reported: 2026-11-27
- Severity: low
- Area: web / android
- Follow-up: Review report filters and history drawer layout on real Android WebView after backend rollout. The current browser fixture covers only its tested viewport.
- Owner: Problem Center module
- Status: OPEN
- Reference: [PR #220](https://github.com/mizanurnatoresfc-bit/xzm-team/pull/220)

### B-002 — Problem Center optional reporting and metadata
- Reported: 2026-11-27
- Severity: low
- Area: web / integration
- Follow-up: Review extra report formats and richer category/reference fields in a module-specific update after the basic workflow is verified.
- Owner: Problem Center module
- Status: OPEN
- Reference: [PR #220](https://github.com/mizanurnatoresfc-bit/xzm-team/pull/220)
### B-002: `module_release_require` refuses direct APIs on both platforms when a module is restricted to one

- Reported: 2026-11-28 (Asia/Dhaka)
- Severity: **medium** (feature correct for the UI; incorrect for direct-API callers once a Super Admin picks a single platform)
- Area: db (Supabase private function `release_rule` + public `module_release_require`)
- Repro: in the System Control Center set any module's `platforms` to `["web"]` (or `["android"]`). The UI gates correctly for the chosen platform. But every guarded `public.X(hub)` RPC for that module refuses with 42501 on **both** platforms, including the one the admin left enabled.
- Expected: the chosen platform keeps working end-to-end (menu AND API); the other platform is gated off.
- Actual: Codex's `release_rule(cfg, p_platform text, …)` intersects `['web','android']` when `p_platform` is NULL, and `module_release_require` always passes NULL (direct APIs have no verified Android-vs-Web identity), so both platforms refuse.
- Owner: ChatGPT Backend Team
- Status: OPEN (documented; UI warning banner added by Claude in the same commit that landed this entry)
- Fix PR: pending — options A/B/C/D enumerated in `docs/project-control/audits/PRIORITY_01_PLATFORM_COUPLING_CONTRACT.md`. Recommendation: Option A (document + warn — shipped now) for Priority 01 release, Option B (signed `platform` claim in the Supabase JWT) as a follow-up.

_No further bugs registered in this initialization pass. New bugs to be appended here with ID `B-00N`._

## Closed

### B-001: DEMO hub detection in release_context / module_release_save missed the real staging hub codes

- Reported: 2026-11-28
- Severity: **high** (Release Ready / Testing DEMO opt-in would not work against the real staging DB; feature-blocking for Priority 01)
- Area: db (Supabase private functions)
- Repro: staging `mbpjvqeizwjjsvnbjerb` seeds the DEMO hubs with codes `DEMO-HUB`, `DEMO-HUB-2`, `DEMO-HUB-3`. Codex's first migration (`20261128062647_module_release_control.sql`) matched the DEMO hub with `lower(h.code::text) = 'demo'` only. Calling `module_release_save('fleet', 0, '{"demo": true}')` therefore raised `An active DEMO hub is required (22023)`, and `release_context` returned `demo=false` for the DEMO-HUB-assigned manager, so Testing stage never admitted them.
- Expected: `DEMO-HUB` (and any `DEMO-...` hub) counts as a DEMO hub; non-DEMO hubs still do not.
- Actual: only a bare `DEMO` code matched; every real staging hub was treated as non-DEMO.
- Owner: Claude (identified while running T5 on staging on 2026-11-28)
- Status: FIXED
- Fix PR: #226 commit implementing `supabase/migrations/20261128073000_module_release_demo_hub_fix.sql` — DEMO match widened to `lower(code) = 'demo' OR lower(code) LIKE 'demo-%'` in `private.release_context` and in `public.module_release_save`'s DEMO-hub prerequisite. Applied against staging via Supabase MCP `apply_migration`; verified by test T5.4 ("DEMO opt-in lets DEMO hub mgr see fleet_board") which went from FAIL to PASS once the fix landed. Staging-only; production untouched (same migration will apply on next full database CI run against production).

### B-SCC-01: Release guards overwritten by later migrations (att_month_sheet, wf_pending_month, wf_pending_hub_today)
- Reported: 2026-12-02 · Severity: critical · Area: db
- Repro: staging `public.att_month_sheet` body has no `module_release_require`; attendance OFF still serves the month sheet.
- Status: FIXED on branch `claude/scc-final-release-dwzglc` (migration 20261202090000), staging pending owner approval.

### B-SCC-02: Pages added after SCC resolve to no module (closed for everyone)
- Reported: 2026-12-02 · Severity: critical · Area: web
- Repro: merge #226 into main → /app/data-entry/live, /app/registers, /app/hub-registers/* show "এই মডিউলটি এখন চালু নেই".
- Status: FIXED on the same branch.

### B-SCC-03: Data Entry / HK registers RPCs ignore module OFF
- Reported: 2026-12-02 · Severity: high · Area: db
- Status: FIXED on the same branch (87 RPCs guarded).

### B-SCC-06: att_versions_windows SQL test fails on the 2nd of each month
- Reported: 2026-12-02 · Severity: medium · Area: tests (main Tests run 46798749423)
- Status: FIXED on the same branch.

### B-SCC-07: Rollback SQL did not account for 20261206140000 (hk4_save_kind guard)
- Reported: 2026-12-08 · Severity: high · Area: db / release (docs/SCC_FINAL_01_ROLLBACK.sql)
- The rollback unwrapped `hk4_save_kind` but left the `20261206140000` migration record, so a later `db push` would skip it and leave `hk4_save_kind` unguarded while the migration table said "applied". It also chose what to drop by the `Release guard (...)` comment alone; `create or replace` keeps comments, so an unguarded newest body could be dropped in favour of an older private twin. Restored functions kept stale `Release guard` comments.
- Status: FIXED on the same branch. Wrappers are recognised by body, stale comments are cleared, all three migration records are removed (version style and name style). Proven by `scripts/test-scc-rollback.sh` in the database CI job.

### B-SCC-08: Re-guard migration replaced hk4_save's newest implementation with the older shim (file order only)
- Reported: 2026-12-08 · Severity: high · Area: db (20261206130000_module_release_reguard_after_main.sql)
- On a database built in file order, `20261202210600_hk04_group_revision` writes the group-revision `hk4_save` to `private.hk4_save` (it is guard-aware) while `public.hk4_save` is still the older `20261202210300` shim. `release_guard_wrap` then dropped the private body and kept the shim. Staging (hand-patched) and production (main's migrations ran first) are not affected; a fresh build or CI database was.
- Status: FIXED on the same branch. The migration promotes the newest body before wrapping; `99_release_control_scc_final.sql` asserts it.
